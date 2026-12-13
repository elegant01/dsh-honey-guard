import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSessionActivity } from '../src/client/panel.ts'
import type { HoneyGuardSettingsKey } from '../src/client/locales.ts'

const t = (key: HoneyGuardSettingsKey, params?: Record<string, unknown>): string =>
  params === undefined ? key : `${key}:${JSON.stringify(params)}`

function counters(body: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ ok: true, ...body }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('session panel activity', () => {
  it('publishes value-safe counters and stops polling when released', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn(async (_input: string) => counters({ enabled: true, substituted: 3, restored: 1, canaryHits: 0, canaryArmed: true }))
    vi.stubGlobal('fetch', fetchMock)

    const activity = createSessionActivity('sess-1', t)
    expect(activity.getSnapshot()).toHaveLength(0)

    const listener = vi.fn()
    const release = activity.subscribe(listener)
    await vi.advanceTimersByTimeAsync(0)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/honey-guard/session?sessionId=sess-1')
    const [item] = activity.getSnapshot()
    expect(item).toMatchObject({ id: 'guard', status: 'done' })
    expect(item?.text).toBe('panelSubstituted:{"n":3}')
    expect(item?.details?.description?.[0]).toBe('panelRestored:{"n":1}')

    // Polls while held.
    await vi.advanceTimersByTimeAsync(5000)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    release()
    await vi.advanceTimersByTimeAsync(15000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('turns a canary hit into an attention item', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async () => counters({ enabled: true, substituted: 5, restored: 0, canaryHits: 2, canaryArmed: true })))
    const activity = createSessionActivity('sess-2', t)
    const release = activity.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(activity.getSnapshot()[0]).toMatchObject({ status: 'attention', text: 'panelCanary:{"n":2}' })
    release()
  })

  it('marks the item inactive when the guard is disabled', async () => {
    vi.useFakeTimers()
    vi.stubGlobal('fetch', vi.fn(async () => counters({ enabled: false, substituted: 0, restored: 0, canaryHits: 0 })))
    const activity = createSessionActivity('sess-3', t)
    const release = activity.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(activity.getSnapshot()[0]).toMatchObject({ status: 'inactive', text: 'panelDisabled' })
    release()
  })

  it('keeps the last snapshot on a transient fetch failure', async () => {
    vi.useFakeTimers()
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(counters({ enabled: true, substituted: 1 }))
      .mockRejectedValue(new Error('offline'))
    vi.stubGlobal('fetch', fetchMock)
    const activity = createSessionActivity('sess-4', t)
    const release = activity.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    const first = activity.getSnapshot()
    expect(first[0]?.text).toBe('panelSubstituted:{"n":1}')
    await vi.advanceTimersByTimeAsync(5000)
    expect(activity.getSnapshot()).toBe(first)
    release()
  })
})
