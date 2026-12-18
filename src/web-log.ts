/**
 * The plugin's HTTP surface: the substitution log, per-session counters, and
 * the selection action's mark endpoint.
 *
 * ## Admission
 *
 * DSH 0.3.0 routes take an `auth` policy and admit authenticated remote peers
 * (device pairing / web remote connections); 0.2.x ignores the field. The rule
 * below keeps the guard's own loopback-only posture for anonymous traffic while
 * letting an authenticated Peer in: loopback Host/Origin requests are admitted
 * anonymously, everything else must present a live Peer. The handler repeats
 * the check because a loopback bind alone is not a trust boundary — a
 * DNS-rebinding page can reach 127.0.0.1 too.
 *
 * ## Value safety
 *
 * No response ever carries a real value. The log serves the same value-safe
 * JSONL records the `honey_log` tool reads; session counters are numbers; the
 * mark endpoint only echoes a count.
 *
 * @module dsh-honey-guard/web-log
 */

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
// Type-only import: this package declaration-merges `Context.webServer`.
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebAuthPolicy, WebAuthRequest } from '@deepseek-ai/dsh-host-webserver'
import { HONEY_LOG_DEFAULT_LIMIT, HONEY_LOG_MAX_LIMIT, readSubLogTail } from './honey-log.ts'
import {
  HONEY_CANARY_EVENTS_ROUTE,
  HONEY_LOG_ROUTE,
  HONEY_MARK_ROUTE,
  HONEY_SESSION_ROUTE,
  HONEY_STATS_ROUTE,
} from './routes.ts'
import type { HoneyEngine } from './honey-engine.ts'
import type { CanaryTracker } from './canary.ts'
import type { SessionStats } from './session-stats.ts'
import type { CoverageStats } from './coverage.ts'
import type { FeedbackStore } from './feedback.ts'
import type { CanaryEventStore } from './canary-events.ts'

export {
  HONEY_CANARY_EVENTS_ROUTE,
  HONEY_LOG_ROUTE,
  HONEY_MARK_ROUTE,
  HONEY_SESSION_ROUTE,
  HONEY_STATS_ROUTE,
} from './routes.ts'

/** Largest accepted mark request body. */
const MARK_BODY_LIMIT = 64 * 1024
/** Hard cap on values accepted by one mark request. */
const MARK_MAX_VALUES = 100
/** Hard cap on one marked value's length. */
const MARK_MAX_VALUE_LENGTH = 4096

/** Loopback hostnames a local plugin surface may be addressed by. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]'])

/** Anything with the request's headers; Node's and the auth request's both fit. */
type HeaderCarrier = IncomingMessage['headers'] | Headers | Readonly<Record<string, string | readonly string[] | undefined>>

/** Read one header from either a Node header bag, a Headers instance, or a record. */
function headerValue(headers: HeaderCarrier, name: string): string | undefined {
  if (typeof Headers !== 'undefined' && headers instanceof Headers) return headers.get(name) ?? undefined
  const raw = (headers as Record<string, string | readonly string[] | undefined>)[name]
  if (raw === undefined) return undefined
  return typeof raw === 'string' ? raw : raw.join(', ')
}

/** Strip the optional :port from a Host header value, IPv6-bracket aware. */
function hostnameOfHost(host: string): string {
  let hostname = host.trim().toLowerCase()
  if (hostname.startsWith('[')) {
    const end = hostname.indexOf(']')
    return end === -1 ? hostname : hostname.slice(0, end + 1)
  }
  const colon = hostname.lastIndexOf(':')
  if (colon !== -1 && !hostname.slice(0, colon).includes(':') && /^\d+$/.test(hostname.slice(colon + 1))) {
    hostname = hostname.slice(0, colon)
  }
  return hostname
}

/** A DNS-rebinding page sends its own domain in Host; drop those here. */
function hostIsLoopback(host: string | undefined): boolean {
  if (host === undefined || host.trim() === '') return false
  return LOOPBACK_HOSTS.has(hostnameOfHost(host))
}

/** Browser-sent Origins must be loopback; non-browser clients send none. */
function originIsLoopback(origin: string | undefined): boolean {
  if (origin === undefined || origin.trim() === '') return true
  try {
    const { hostname } = new URL(origin)
    return LOOPBACK_HOSTS.has(hostname) || hostname === '::1'
  } catch {
    return false
  }
}

function loopbackRequest(headers: HeaderCarrier): boolean {
  return hostIsLoopback(headerValue(headers, 'host')) && originIsLoopback(headerValue(headers, 'origin'))
}

/**
 * Route admission rule shared by every route: loopback traffic stays anonymous,
 * anything else must present an authenticated Peer (DSH 0.3.0 admission).
 */
export function honeyAuthRule(request: WebAuthRequest): WebAuthPolicy {
  return loopbackRequest(request.headers) ? 'anonymous' : 'required'
}

/** A request is admitted when an authenticated Peer carried it, or it is loopback. */
function admitted(req: IncomingMessage, peer: unknown): boolean {
  return peer !== undefined || loopbackRequest(req.headers)
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) })
  res.end(payload)
}

/** What the routes need from the plugin activation. */
export interface HoneyRouteDeps {
  /** Where the sink writes; also reported so the card can show it. */
  path: string
  /** Whether the sink is currently on, so the card can explain an empty log. */
  logFileEnabled: boolean
  /** Master switch state, reported to the session panel. */
  enabled: boolean
  /** The mapping engine the mark endpoint writes into. */
  engine: HoneyEngine
  /** Per-session counters the panel reads. */
  stats: SessionStats
  /** Canary registry, so the panel can show whether the trap is armed. */
  canaries: CanaryTracker
  /** P2: coverage counters the panel renders. */
  coverage?: CoverageStats
  /** P1: feedback sink, used to compute false-positive rates. */
  feedback?: FeedbackStore
  /** P3: durable canary-event timeline. */
  canaryEvents?: CanaryEventStore
  /** P3: isolated sessions to highlight. */
  isolatedSessions?: ReadonlySet<string>
}

/** The response body of `GET /api/honey-guard/log`. */
export interface HoneyLogRouteBody {
  ok: true
  path: string
  logFileEnabled: boolean
  /** Well-formed records in the whole file; 0 when there is no file. */
  total: number
  /** Newest-first records; empty when the file is missing or empty. */
  records: unknown[]
  /** False when the log file does not exist yet. */
  fileExists: boolean
}

/** The response body of `GET /api/honey-guard/session`. */
export interface HoneySessionBody {
  ok: true
  enabled: boolean
  sessionId: string
  substituted: number
  restored: number
  canaryHits: number
  canaryArmed: boolean
  /** P2: this session's desensitization rate (replaced / scanned). */
  coverageRate: number
  /** P3: whether this session is isolated after a canary hit. */
  isolated: boolean
}

/** P1: one detector's false-positive ranking row. */
export interface FalsePositiveRateRow {
  detector: string
  falsePositives: number
  hits: number
  rate: number
}

/** The response body of `GET /api/honey-guard/stats`. */
export interface HoneyStatsBody {
  ok: true
  logFileEnabled: boolean
  coverage: {
    totalScanned: number
    totalReplaced: number
    rate: number
    sessions: number
  }
  unscanned: number
  recentUnscanned: Array<{ time: string; surface: string; reason: string }>
  falsePositiveRates: FalsePositiveRateRow[]
  isolatedSessions: string[]
  canaryEvents: Array<{ time: string; canary: string; sourceScope: string; currentScope?: string }>
}

/** The response body of `GET /api/honey-guard/canary-events`. */
export interface HoneyCanaryEventsBody {
  ok: true
  events: Array<{ time: string; canary: string; sourceScope: string; currentScope?: string }>
}

/** The scope key a Session id always drives; the same key `agent/pre-step` derives. */
function scopeKeyOf(sessionId: string): string {
  return `session:${sessionId}`
}

function readLimit(req: IncomingMessage): number {
  try {
    const url = new URL(req.url ?? '', 'http://localhost')
    const n = Number(url.searchParams.get('limit'))
    if (!Number.isFinite(n) || n <= 0) return HONEY_LOG_DEFAULT_LIMIT
    return Math.min(HONEY_LOG_MAX_LIMIT, Math.trunc(n))
  } catch {
    return HONEY_LOG_DEFAULT_LIMIT
  }
}

function logHandler(deps: HoneyRouteDeps) {
  return (req: IncomingMessage, res: ServerResponse, peer?: unknown): void => {
    if (req.method !== 'GET') {
      json(res, 405, { error: 'method not allowed' })
      return
    }
    if (!admitted(req, peer)) {
      json(res, 403, { error: 'request-not-trusted' })
      return
    }
    const tail = readSubLogTail(deps.path, readLimit(req))
    const body: HoneyLogRouteBody = {
      ok: true,
      path: deps.path,
      logFileEnabled: deps.logFileEnabled,
      total: tail?.total ?? 0,
      // The file is oldest-first; the card shows a newest-first timeline.
      records: tail === undefined ? [] : [...tail.records].reverse(),
      fileExists: tail !== undefined,
    }
    json(res, 200, body)
  }
}

function sessionHandler(deps: HoneyRouteDeps) {
  return (req: IncomingMessage, res: ServerResponse, peer?: unknown): void => {
    if (req.method !== 'GET') {
      json(res, 405, { error: 'method not allowed' })
      return
    }
    if (!admitted(req, peer)) {
      json(res, 403, { error: 'request-not-trusted' })
      return
    }
    let sessionId: string | null = null
    try {
      sessionId = new URL(req.url ?? '', 'http://localhost').searchParams.get('sessionId')
    } catch {
      sessionId = null
    }
    if (sessionId === null || sessionId.trim() === '') {
      json(res, 400, { error: 'missing sessionId' })
      return
    }
    const scopeKey = scopeKeyOf(sessionId)
    deps.stats.bind(sessionId, scopeKey)
    const counters = deps.stats.read(scopeKey)
    const body: HoneySessionBody = {
      ok: true,
      enabled: deps.enabled,
      sessionId,
      substituted: counters.substituted,
      restored: counters.restored,
      canaryHits: counters.canaryHits,
      canaryArmed: deps.canaries.canaryFor(scopeKey) !== undefined,
      coverageRate: deps.coverage?.rateFor(scopeKey) ?? 0,
      isolated: deps.isolatedSessions?.has(scopeKey) ?? false,
    }
    json(res, 200, body)
  }
}

/** Aggregate per-detector hit counts from the value-safe substitution log. */
function hitsByDetector(path: string): Record<string, number> {
  const tail = readSubLogTail(path, HONEY_LOG_MAX_LIMIT)
  const out: Record<string, number> = {}
  if (tail === undefined) return out
  for (const record of tail.records) {
    for (const [name, count] of Object.entries(record.hits ?? {})) {
      if (count !== undefined) out[name] = (out[name] ?? 0) + count
    }
  }
  return out
}

function statsHandler(deps: HoneyRouteDeps) {
  return (req: IncomingMessage, res: ServerResponse, peer?: unknown): void => {
    if (req.method !== 'GET') {
      json(res, 405, { error: 'method not allowed' })
      return
    }
    if (!admitted(req, peer)) {
      json(res, 403, { error: 'request-not-trusted' })
      return
    }
    const feedbackStats = deps.feedback?.stats(hitsByDetector(deps.path))
    const byDetector = feedbackStats?.byDetector ?? {}
    const falsePositiveRates: FalsePositiveRateRow[] = Object.entries(byDetector)
      .map(([detector, value]) => ({ detector, ...value }))
      .sort((a, b) => b.rate - a.rate || b.falsePositives - a.falsePositives)
    const coverage = deps.coverage?.view() ?? {
      totalScanned: 0,
      totalReplaced: 0,
      rate: 0,
      sessions: 0,
    }
    const body: HoneyStatsBody = {
      ok: true,
      logFileEnabled: deps.logFileEnabled,
      coverage,
      unscanned: deps.coverage?.unscannedCount() ?? 0,
      recentUnscanned: deps.coverage?.recentUnscanned(20) ?? [],
      falsePositiveRates,
      isolatedSessions: [...(deps.isolatedSessions ?? [])],
      canaryEvents: deps.canaryEvents?.list(HONEY_LOG_MAX_LIMIT) ?? [],
    }
    json(res, 200, body)
  }
}

function canaryEventsHandler(deps: HoneyRouteDeps) {
  return (req: IncomingMessage, res: ServerResponse, peer?: unknown): void => {
    if (req.method !== 'GET') {
      json(res, 405, { error: 'method not allowed' })
      return
    }
    if (!admitted(req, peer)) {
      json(res, 403, { error: 'request-not-trusted' })
      return
    }
    const limit = Math.min(HONEY_LOG_MAX_LIMIT, readLimit(req))
    const body: HoneyCanaryEventsBody = {
      ok: true,
      events: deps.canaryEvents?.list(limit) ?? [],
    }
    json(res, 200, body)
  }
}

/** Read one bounded JSON body; resolves undefined when it is too large or malformed. */
async function readJsonBody(req: IncomingMessage): Promise<unknown | undefined> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string)
    size += buf.length
    if (size > MARK_BODY_LIMIT) return undefined
    chunks.push(buf)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return undefined
  }
}

function markHandler(deps: HoneyRouteDeps) {
  return async (req: IncomingMessage, res: ServerResponse, peer?: unknown): Promise<void> => {
    if (req.method !== 'POST') {
      json(res, 405, { error: 'method not allowed' })
      return
    }
    if (!admitted(req, peer)) {
      json(res, 403, { error: 'request-not-trusted' })
      return
    }
    const body = await readJsonBody(req)
    if (typeof body !== 'object' || body === null) {
      json(res, 400, { error: 'invalid body' })
      return
    }
    const { sessionId, values } = body as { sessionId?: unknown; values?: unknown }
    if (typeof sessionId !== 'string' || sessionId.trim() === '' || !Array.isArray(values)) {
      json(res, 400, { error: 'invalid body' })
      return
    }
    const accepted = values
      .filter((v): v is string => typeof v === 'string' && v.length > 0 && v.length <= MARK_MAX_VALUE_LENGTH)
      .slice(0, MARK_MAX_VALUES)
    const scopeKey = scopeKeyOf(sessionId)
    deps.stats.bind(sessionId, scopeKey)
    const scope = deps.engine.scope(scopeKey)
    let marked = 0
    for (const value of accepted) {
      // Same dedup contract as `honey_mark`: a repeated value updates nothing.
      const entry = deps.engine.honeyFor(scope, value, 'custom')
      if (entry.count === 0) {
        entry.count += 1
        marked += 1
      }
    }
    json(res, 200, { ok: true, marked })
  }
}

/**
 * Mount the guard's routes. Returns without registering when the profile has
 * no web server service.
 */
export function registerHoneyRoutes(ctx: Context, deps: HoneyRouteDeps): void {
  ctx.inject(['webServer'], (webCtx) => {
    const register = (path: string, handler: (req: IncomingMessage, res: ServerResponse, peer?: unknown) => void | Promise<void>, label: string): void => {
      webCtx.effect(
        () =>
          webCtx.webServer.register({
            kind: 'exact',
            path,
            handler: handler as never,
            auth: honeyAuthRule,
          }),
        label,
      )
    }
    register(HONEY_LOG_ROUTE, logHandler(deps), 'honey-guard:log-route')
    register(HONEY_SESSION_ROUTE, sessionHandler(deps), 'honey-guard:session-route')
    register(HONEY_MARK_ROUTE, markHandler(deps), 'honey-guard:mark-route')
    register(HONEY_STATS_ROUTE, statsHandler(deps), 'honey-guard:stats-route')
    register(HONEY_CANARY_EVENTS_ROUTE, canaryEventsHandler(deps), 'honey-guard:canary-events-route')
  })
}
