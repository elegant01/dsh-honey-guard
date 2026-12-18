/**
 * Shared vocabulary for the honey-token guard.
 *
 * Nothing in here touches DSH runtime types: the guard reasons about plain
 * text spans and values, so the engine stays unit-testable without a harness.
 *
 * @module dsh-honey-guard/types
 */

/** The kinds of secret the guard knows how to fake plausibly. */
export type HoneyCategory =
  | 'aws_key'
  | 'openai_key'
  | 'github_token'
  | 'github_pat'
  | 'bearer'
  | 'pem'
  | 'custom'
  /** GCP service account JSON (matched on the `"type": "service_account"` marker). */
  | 'gcp_service_account'
  /** Azure Storage connection string (`DefaultEndpointsProtocol=`). */
  | 'azure_connection'
  /** Slack bot / user token (`xoxb-` / `xoxp-`). */
  | 'slack_token'
  /** Stripe live secret / restricted key (`sk_live_` / `rk_live_`). */
  | 'stripe_key'
  /** npm automation token (`npm_`). */
  | 'npm_token'
  /** JSON Web Token (three base64url segments). */
  | 'jwt'

/**
 * One accepted span of real secret text inside a larger string.
 *
 * `start`/`end` are UTF-16 code-unit offsets into the source string, matching
 * `String.prototype.slice`, so callers can splice without re-searching.
 */
export interface Detection {
  category: HoneyCategory
  /** The exact real text that must never leave the machine. */
  value: string
  start: number
  end: number
  /** Name of the custom rule that matched, when applicable. */
  ruleName?: string
}

/** A single real↔honey pairing. Lives in memory for the session's lifetime. */
export interface HoneyEntry {
  /** The structurally valid fake that goes on the wire. */
  honey: string
  /** The original value. Never logged, never serialized. */
  real: string
  category: HoneyCategory
  createdAt: number
  /** How many times the fake has been substituted outbound. */
  count: number
}

/** Per-scope bidirectional index, kept as two maps for O(1) lookups both ways. */
export interface SessionHoneyMap {
  /** real → entry, for outbound de-duplication. */
  byReal: Map<string, HoneyEntry>
  /** honey → entry, for inbound restoration. */
  byHoney: Map<string, HoneyEntry>
}

/** Aggregate counters safe to log — they never contain real values. */
export interface GuardStats {
  /** Distinct real values mapped during the process lifetime. */
  mapped: number
  /** Outbound substitutions performed. */
  substituted: number
  /** Inbound honey occurrences restored to real values. */
  restored: number
  /** Number of active scope buckets. */
  scopes: number
}