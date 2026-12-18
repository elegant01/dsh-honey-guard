import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  HONEY_CANARY_EVENTS_ROUTE,
  HONEY_LOG_ROUTE,
  HONEY_MARK_ROUTE,
  HONEY_SESSION_ROUTE,
  HONEY_STATS_ROUTE,
  honeyAuthRule,
  registerHoneyRoutes,
  type HoneyRouteDeps,
} from '../src/web-log.ts'
import { HoneyEngine } from '../src/honey-engine.ts'
import { SessionStats } from '../src/session-stats.ts'
import { CanaryTracker } from '../src/canary.ts'
import type { Context } from '@deepseek-ai/cordis'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { WebAuthRequest } from '@deepseek-ai/dsh-host-webserver'

const dir = join(tmpdir(), `honey-weblog-${process.pid}`)
const target = join(dir, 'substitutions.jsonl')

interface CapturedResponse {
  status: number
  body: unknown
}

type Handler = (req: unknown, res: unknown, peer?: unknown) => unknown

/** The smallest cordis surface registerHoneyRoutes touches. */
function createHarness(overrides: Partial<HoneyRouteDeps> = {}) {
  const routes: Array<{ kind: string; path: string; handler: Handler; auth?: unknown }> = []
  const ctx = {
    inject(_services: string[], cb: (webCtx: unknown) => void) {
      cb(ctx)
    },
    effect(fn: () => unknown) {
      return fn()
    },
    webServer: {
      register(route: (typeof routes)[number]) {
        routes.push(route)
        return () => {}
      },
    },
  }
  const deps: HoneyRouteDeps = {
    path: target,
    logFileEnabled: true,
    enabled: true,
    engine: new HoneyEngine(),
    stats: new SessionStats(),
    canaries: new CanaryTracker(),
    ...overrides,
  }
  registerHoneyRoutes(ctx as unknown as Context, deps)
  const route = (path: string): (typeof routes)[number] => routes.find((r) => r.path === path)!
  return { ctx: ctx as unknown as Context, routes, route, deps }
}

async function call(
  route: { handler: Handler },
  request: { method?: string; url?: string; headers?: Record<string, string>; body?: string; peer?: unknown },
): Promise<CapturedResponse> {
  const res: CapturedResponse = { status: 0, body: undefined }
  const body = request.body
  const req = {
    method: request.method ?? 'GET',
    url: request.url,
    headers: { host: '127.0.0.1:8080', ...request.headers },
    async *[Symbol.asyncIterator]() {
      if (body !== undefined) yield Buffer.from(body)
    },
  }
  await route.handler(
    req as unknown as IncomingMessage,
    {
      writeHead(status: number) {
        res.status = status
      },
      end(payload: string) {
        res.body = JSON.parse(payload)
      },
    } as unknown as ServerResponse,
    request.peer,
  )
  return res
}

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

describe('route registration', () => {
  it('registers all five exact routes carrying the shared auth rule', () => {
    const { routes } = createHarness()
    expect(routes.map((r) => r.path).sort()).toEqual(
      [HONEY_LOG_ROUTE, HONEY_MARK_ROUTE, HONEY_SESSION_ROUTE, HONEY_STATS_ROUTE, HONEY_CANARY_EVENTS_ROUTE].sort(),
    )
    for (const r of routes) {
      expect(r.kind).toBe('exact')
      expect(r.auth).toBe(honeyAuthRule)
    }
  })

  it('auth rule: loopback anonymous, everything else requires a peer', () => {
    const ask = (headers: Record<string, string>): string =>
      honeyAuthRule({ headers, url: new URL('http://x/'), transport: 'http' } as unknown as WebAuthRequest)
    expect(ask({ host: '127.0.0.1:59591' })).toBe('anonymous')
    expect(ask({ host: 'localhost:3000', origin: 'http://localhost:3000' })).toBe('anonymous')
    expect(ask({ host: 'evil.example.com' })).toBe('required')
    expect(ask({ host: '127.0.0.1:8080', origin: 'https://evil.example.com' })).toBe('required')
  })
})

describe('GET /api/honey-guard/log', () => {
  it('rejects non-GET and non-loopback requests', async () => {
    const { route } = createHarness()
    const log = route(HONEY_LOG_ROUTE)
    expect((await call(log, { method: 'POST' })).status).toBe(405)
    expect((await call(log, { headers: { host: 'evil.example.com' } })).status).toBe(403)
    expect((await call(log, { headers: { host: '127.0.0.1:8080', origin: 'https://evil.example.com' } })).status).toBe(403)
    expect((await call(log, { headers: { host: 'localhost:3000', origin: 'http://localhost:3000' } })).status).toBe(200)
  })

  it('admits an authenticated peer from a non-loopback host', async () => {
    const { route } = createHarness()
    const res = await call(route(HONEY_LOG_ROUTE), { headers: { host: 'remote.example.com' }, peer: { id: 'peer' } })
    expect(res.status).toBe(200)
  })

  it('serves newest-first records with file-wide total', async () => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      target,
      [
        { time: '2026-10-27T01:00:00.000Z', surface: 'activate' },
        { time: '2026-10-28T01:00:00.000Z', surface: 'pre-step', total: 2, hits: { openai_key: 1, custom: 1 } },
      ]
        .map((r) => JSON.stringify(r))
        .join('\n') + '\n',
    )
    const { route } = createHarness()
    const res = await call(route(HONEY_LOG_ROUTE), {})
    expect(res.status).toBe(200)
    const body = res.body as { total: number; records: Array<{ surface: string }>; fileExists: boolean }
    expect(body.fileExists).toBe(true)
    expect(body.total).toBe(2)
    expect(body.records.map((r) => r.surface)).toEqual(['pre-step', 'activate'])
  })

  it('reports a missing file instead of failing', async () => {
    const { route } = createHarness({ path: join(dir, 'missing.jsonl'), logFileEnabled: false })
    const res = await call(route(HONEY_LOG_ROUTE), {})
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ ok: true, fileExists: false, total: 0, records: [], logFileEnabled: false })
  })
})

describe('GET /api/honey-guard/session', () => {
  it('requires a sessionId', async () => {
    const { route } = createHarness()
    expect((await call(route(HONEY_SESSION_ROUTE), {})).status).toBe(400)
  })

  it('reports zeroes for an unseen session', async () => {
    const { route } = createHarness()
    const res = await call(route(HONEY_SESSION_ROUTE), { url: `${HONEY_SESSION_ROUTE}?sessionId=s1` })
    expect(res.body).toMatchObject({ ok: true, enabled: true, substituted: 0, restored: 0, canaryHits: 0 })
  })

  it('reports counters attributed to the session scope and the canary state', async () => {
    const { route, deps } = createHarness()
    deps.stats.addSubstitutions('session:s1', 3)
    deps.stats.addRestorations('session:s1', 1)
    deps.stats.addCanaryHits('session:s1', 2)
    deps.canaries.register('session:s1')
    const res = await call(route(HONEY_SESSION_ROUTE), { url: `${HONEY_SESSION_ROUTE}?sessionId=s1` })
    expect(res.body).toMatchObject({ substituted: 3, restored: 1, canaryHits: 2, canaryArmed: true })
  })
})

describe('POST /api/honey-guard/mark', () => {
  const body = (sessionId: unknown, values: unknown): string => JSON.stringify({ sessionId, values })

  it('marks values into the session scope and dedups repeats', async () => {
    const { route, deps } = createHarness()
    const first = await call(route(HONEY_MARK_ROUTE), { method: 'POST', body: body('s1', ['tok-a', 'tok-b', '']) })
    expect(first.status).toBe(200)
    expect(first.body).toMatchObject({ ok: true, marked: 2 })
    const again = await call(route(HONEY_MARK_ROUTE), { method: 'POST', body: body('s1', ['tok-a']) })
    expect(again.body).toMatchObject({ marked: 0 })
    const scope = deps.engine.scope('session:s1')
    expect([...deps.engine.entriesIn(scope)].map((e) => e.category)).toEqual(['custom', 'custom'])
  })

  it('rejects malformed bodies and non-POST methods', async () => {
    const { route } = createHarness()
    const mark = route(HONEY_MARK_ROUTE)
    expect((await call(mark, { method: 'GET' })).status).toBe(405)
    expect((await call(mark, { method: 'POST', body: 'not json' })).status).toBe(400)
    expect((await call(mark, { method: 'POST', body: body('', ['x']) })).status).toBe(400)
    expect((await call(mark, { method: 'POST', body: body('s1', 'nope') })).status).toBe(400)
  })

  it('rejects non-loopback callers without a peer', async () => {
    const { route } = createHarness()
    const res = await call(route(HONEY_MARK_ROUTE), {
      method: 'POST',
      headers: { host: 'evil.example.com' },
      body: body('s1', ['tok']),
    })
    expect(res.status).toBe(403)
  })
})
