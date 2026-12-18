/**
 * Desensitization coverage accounting (P2).
 *
 * Coverage is deliberately coarse — total scanned characters versus total
 * replaced characters — because it is a *opacity signal*, not a security
 * guarantee. A high rate does not mean every secret was found, and a zero-rate
 * pass over a large text is exactly the case worth warning about. Counters are
 * value-free: no text, real or honey, is ever retained here.
 *
 * @module dsh-honey-guard/coverage
 */

import { NO_SESSION } from './honey-engine.ts'

/** Coverage counts for one scope or for the whole process. */
export interface CoverageCounts {
  /** Total characters submitted to the scanner. */
  scanned: number
  /** Total characters replaced by honey tokens (sum of matched span lengths). */
  replaced: number
}

const EMPTY: Readonly<CoverageCounts> = { scanned: 0, replaced: 0 }

/** Aggregate coverage view exposed to the panel. */
export interface CoverageView {
  totalScanned: number
  totalReplaced: number
  /** `replaced / scanned`, or 0 when nothing was scanned. */
  rate: number
  /** Number of scopes that have contributed at least one scanned character. */
  sessions: number
}

/**
 * A value-safe blind-spot observation: an outbound surface that did not pass
 * through a known mount point, or a large pass that triggered no detector.
 * Contains only the surface label and a reason — never message text, real or
 * honey values.
 */
export interface UnscannedEvent {
  time: string
  surface: string
  reason: string
}

/** Bound on retained blind-spot events, so a long session cannot grow forever. */
const MAX_UNSCANNED_EVENTS = 100

/**
 * Tracks scanned/replaced character counts per scope and globally, plus
 * value-safe blind-spot observations.
 */
export class CoverageStats {
  private readonly byScope = new Map<string, CoverageCounts>()
  private readonly global: CoverageCounts = { scanned: 0, replaced: 0 }
  private readonly unscannedEvents: UnscannedEvent[] = []

  /** Record one scan pass. `replaced` must not exceed `scanned` in normal use. */
  add(scopeKey: string | undefined, scanned: number, replaced: number): void {
    if (scanned <= 0) return
    const key = scopeKey ?? NO_SESSION
    let bucket = this.byScope.get(key)
    if (bucket === undefined) {
      bucket = { scanned: 0, replaced: 0 }
      this.byScope.set(key, bucket)
    }
    bucket.scanned += scanned
    bucket.replaced += replaced
    this.global.scanned += scanned
    this.global.replaced += replaced
  }

  /** Counters for one scope; zeros for unknown scopes. */
  read(scopeKey: string | undefined): Readonly<CoverageCounts> {
    return this.byScope.get(scopeKey ?? NO_SESSION) ?? EMPTY
  }

  /** Rate for one scope (`0` when unscanned), useful on the session panel. */
  rateFor(scopeKey: string | undefined): number {
    const counts = this.read(scopeKey)
    return counts.scanned > 0 ? counts.replaced / counts.scanned : 0
  }

  /** Record one blind-spot observation (a secret reached the wire unscanned). */
  addUnscanned(surface: string, reason: string, time: string = new Date().toISOString()): void {
    this.unscannedEvents.push({ time, surface, reason })
    if (this.unscannedEvents.length > MAX_UNSCANNED_EVENTS) {
      this.unscannedEvents.splice(0, this.unscannedEvents.length - MAX_UNSCANNED_EVENTS)
    }
  }

  /** Global unscanned-event count. */
  unscannedCount(): number {
    return this.unscannedEvents.length
  }

  /** Most-recent-first blind-spot events, for the panel's recent-events view. */
  recentUnscanned(limit = 20): UnscannedEvent[] {
    const n = Math.max(0, Math.min(limit, this.unscannedEvents.length))
    const out: UnscannedEvent[] = []
    for (let i = 0; i < n; i += 1) {
      const event = this.unscannedEvents[this.unscannedEvents.length - 1 - i]
      if (event !== undefined) out.push(event)
    }
    return out
  }

  /** Process-wide aggregate for the stats route. */
  view(): CoverageView {
    return {
      totalScanned: this.global.scanned,
      totalReplaced: this.global.replaced,
      rate: this.global.scanned > 0 ? this.global.replaced / this.global.scanned : 0,
      sessions: this.byScope.size,
    }
  }
}
