/**
 * Value-safe per-session counters and the session ↔ scope binding the browser
 * half needs.
 *
 * The engine's own statistics are process-wide; the session panel reports per
 * conversation, and the selection action marks values in one conversation's
 * scope. Both need a stable mapping from the Session id the client knows to the
 * scope key the engine keys its map by.
 *
 * Nothing here ever holds a real value — only counts.
 *
 * @module dsh-honey-guard/session-stats
 */

import { NO_SESSION } from './honey-engine.ts'

/** Counters attributed to one scope (and therefore one Session). */
export interface SessionCounters {
  /** Secrets replaced on their way out, outbound passes plus tool results. */
  substituted: number
  /** Honey-Tokens turned back into real values by explicit restore calls. */
  restored: number
  /** Foreign canary occurrences observed in this scope's outbound text. */
  canaryHits: number
}

const EMPTY: Readonly<SessionCounters> = { substituted: 0, restored: 0, canaryHits: 0 }

/**
 * Per-scope counters fed by the plugin's handlers.
 *
 * Keys are scope keys (`session:<id>` or the agent fallback); a Session id maps
 * to its scope through {@link bind}. Counters survive for the process
 * lifetime, bounded by the number of scopes the engine also retains.
 */
export class SessionStats {
  private readonly byScope = new Map<string, SessionCounters>()
  private readonly sessionToScope = new Map<string, string>()

  /** Remember which scope a Session id drives (called on every agent pass). */
  bind(sessionId: string, scopeKey: string): void {
    this.sessionToScope.set(sessionId, scopeKey)
  }

  /** The scope a Session id was bound to, if the guard has seen it. */
  scopeFor(sessionId: string): string | undefined {
    return this.sessionToScope.get(sessionId)
  }

  /** Counters for a scope; zeros for an unknown or unscoped one. Never mutates. */
  read(scopeKey: string | undefined): Readonly<SessionCounters> {
    return this.byScope.get(scopeKey ?? NO_SESSION) ?? EMPTY
  }

  /** Record outbound substitutions attributed to one scope. */
  addSubstitutions(scopeKey: string | undefined, count: number): void {
    if (count <= 0) return
    this.bucket(scopeKey).substituted += count
  }

  /** Record explicit restorations attributed to one scope. */
  addRestorations(scopeKey: string | undefined, count: number): void {
    if (count <= 0) return
    this.bucket(scopeKey).restored += count
  }

  /** Record foreign-canary occurrences observed in one scope's outbound text. */
  addCanaryHits(scopeKey: string | undefined, count: number): void {
    if (count <= 0) return
    this.bucket(scopeKey).canaryHits += count
  }

  private bucket(scopeKey: string | undefined): SessionCounters {
    const key = scopeKey ?? NO_SESSION
    let counters = this.byScope.get(key)
    if (counters === undefined) {
      counters = { substituted: 0, restored: 0, canaryHits: 0 }
      this.byScope.set(key, counters)
    }
    return counters
  }
}
