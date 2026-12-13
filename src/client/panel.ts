/**
 * The guard's entry in the Session panel (DSH 0.3.0 `sessionPanelActivities`).
 *
 * One activity per conversation, fed by the host's value-safe counters:
 * a canary hit turns it into an `attention` item so a leak alarm is visible
 * without opening any settings surface. The activity polls while a panel or
 * island holds it and stops when released.
 *
 * @module dsh-honey-guard/client-panel
 */

import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionPanelActivity, SessionPanelActivityItem } from '@deepseek-ai/dsh-client-ui-session-panel/client'
import { fetchSessionCounters } from './api.ts'
import type { HoneyGuardSettingsKey } from './locales.ts'

type T = (key: HoneyGuardSettingsKey, params?: Record<string, unknown>) => string

/** How often a held panel re-reads the host counters. */
const POLL_MS = 5000

function buildItems(
  counters: { enabled?: boolean; substituted?: number; restored?: number; canaryHits?: number; canaryArmed?: boolean },
  t: T,
): readonly SessionPanelActivityItem[] {
  const substituted = counters.substituted ?? 0
  const restored = counters.restored ?? 0
  const canaryHits = counters.canaryHits ?? 0
  const disabled = counters.enabled === false

  const status = canaryHits > 0 ? 'attention' : disabled ? 'inactive' : 'done'
  const text =
    canaryHits > 0
      ? t('panelCanary', { n: canaryHits })
      : disabled
        ? t('panelDisabled')
        : substituted > 0
          ? t('panelSubstituted', { n: substituted })
          : t('panelIdle')

  const description: string[] = []
  if (restored > 0) description.push(t('panelRestored', { n: restored }))
  if (counters.canaryArmed === true && canaryHits === 0) description.push(t('panelArmed'))

  return [
    {
      id: 'guard',
      status,
      text,
      time: null,
      ...(description.length > 0 ? { details: { description } } : {}),
    },
  ]
}

const INITIAL: readonly SessionPanelActivityItem[] = []

/**
 * Build the live activity-item source for one conversation.
 *
 * The snapshot keeps one stable array reference until the numbers change, so
 * subscribing React trees re-render only on real transitions.
 */
export function createSessionActivity(sessionId: string, t: T): ObservableSnapshot<readonly SessionPanelActivityItem[]> {
  let items: readonly SessionPanelActivityItem[] = INITIAL
  let itemsKey = ''
  const listeners = new Set<() => void>()
  let timer: ReturnType<typeof setInterval> | undefined
  let inflight = false

  const publish = (next: readonly SessionPanelActivityItem[]): void => {
    const key = JSON.stringify(next)
    if (key === itemsKey) return
    itemsKey = key
    items = next
    for (const listener of listeners) listener()
  }

  const refresh = async (): Promise<void> => {
    if (inflight) return
    inflight = true
    try {
      const counters = await fetchSessionCounters(sessionId)
      publish(buildItems(counters, t))
    } catch {
      // Transient: keep the last published counters rather than flapping.
    } finally {
      inflight = false
    }
  }

  return {
    getSnapshot: () => items,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        void refresh()
        timer = setInterval(() => void refresh(), POLL_MS)
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && timer !== undefined) {
          clearInterval(timer)
          timer = undefined
        }
      }
    },
  }
}

/** The activity definition registered with the client hub. */
export function createGuardActivity(t: T): SessionPanelActivity {
  return {
    id: 'honey-guard',
    title: () => t('panelTitle'),
    order: 150,
    observe: (sessionId) => createSessionActivity(String(sessionId), t),
  }
}
