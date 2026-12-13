/**
 * Browser-side calls into the guard's host routes.
 *
 * Relative URLs ride whatever origin serves the app (desktop shell, web
 * remote connection); the host's admission rule decides whether the caller
 * may see the value-safe counters or mark values.
 *
 * @module dsh-honey-guard/client-api
 */

import { HONEY_MARK_ROUTE, HONEY_SESSION_ROUTE } from '../routes.ts'

/** `GET /api/honey-guard/session` — value-safe counters for one conversation. */
export interface SessionCounters {
  ok?: boolean
  enabled?: boolean
  sessionId?: string
  substituted?: number
  restored?: number
  canaryHits?: number
  canaryArmed?: boolean
}

/** `POST /api/honey-guard/mark` — how many values entered the mapping. */
export interface MarkResult {
  ok?: boolean
  marked?: number
}

/** Fetch one conversation's counters; throws on a non-OK response. */
export async function fetchSessionCounters(sessionId: string, signal?: AbortSignal): Promise<SessionCounters> {
  const res = await fetch(`${HONEY_SESSION_ROUTE}?sessionId=${encodeURIComponent(sessionId)}`, {
    signal,
    headers: { accept: 'application/json' },
  })
  if (!res.ok) throw new Error(`honey-guard: session counters rejected with HTTP ${res.status}`)
  return (await res.json()) as SessionCounters
}

/** Mark one or more literal values sensitive in a conversation; returns the count. */
export async function markValues(sessionId: string, values: string[]): Promise<number> {
  const res = await fetch(HONEY_MARK_ROUTE, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ sessionId, values }),
  })
  if (!res.ok) throw new Error(`honey-guard: mark rejected with HTTP ${res.status}`)
  const body = (await res.json()) as MarkResult
  return typeof body.marked === 'number' ? body.marked : 0
}
