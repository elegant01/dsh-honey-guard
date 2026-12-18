/**
 * Opt-in JSONL sink for user feedback on the guard's classification.
 *
 * Two signals are recorded: a `false_positive` (a safe string was flagged and
 * redacted) and a `false_negative` (a real secret slipped through). Both are
 * value-safe by construction: `contextSummary` is a short description written
 * by the caller, never a raw secret. A `false_negative` may carry a real
 * `sample`, but only after the user explicitly opted in with `confirmed: true`;
 * the sink drops any sample that lacks that confirmation so a stray value can
 * never reach disk by accident.
 *
 * Writes follow the same rolling, fail-silent contract as `sub-log.ts`: one
 * JSON line per record under `~/.dsh/honey-guard/`, rolled to `${path}.1` when
 * the file grows past `maxBytes`, and disabled permanently on filesystem
 * errors so feedback can never break a guard pass.
 *
 * @module dsh-honey-guard/feedback
 */

import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** The kind of misclassification a record reports. */
export type FeedbackType = 'false_positive' | 'false_negative'

/** One line of the feedback log. Value-safe unless a confirmed sample is present. */
export interface FeedbackRecord {
  /** ISO-8601 wall-clock time. */
  time: string
  /** What went wrong. */
  type: FeedbackType
  /** Detector/category that produced the verdict, when known. */
  detector?: string
  /** Short value-free context supplied by the caller — never a real secret. */
  contextSummary?: string
  /**
   * A real sample of the missed secret. Persisted only for a `false_negative`
   * with `confirmed: true`; the writer strips it in every other case.
   */
  sample?: string
  /** Explicit user consent to write `sample` to disk. */
  confirmed?: boolean
}

/** Aggregate false-positive rate per detector, paired with observed hit counts. */
export interface FeedbackStats {
  byDetector: Record<string, { falsePositives: number; hits: number; rate: number }>
}

/** Minimal shape check; torn lines and foreign JSON are skipped. */
function isFeedbackRecord(value: unknown): value is FeedbackRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Partial<FeedbackRecord>
  return (
    typeof record.time === 'string' &&
    (record.type === 'false_positive' || record.type === 'false_negative')
  )
}

/** Read every well-formed record in file order (oldest first). */
function readRecords(path: string): FeedbackRecord[] {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return []
  }
  const records: FeedbackRecord[] = []
  for (const line of raw.split('\n')) {
    if (line.trim() === '') continue
    try {
      const record: unknown = JSON.parse(line)
      if (isFeedbackRecord(record)) records.push(record)
    } catch {
      // A torn final line (crash mid-append) must not hide the rest of the log.
    }
  }
  return records
}

/** Rolling, value-safe feedback sink. */
export class FeedbackStore {
  readonly path: string
  private readonly maxBytes: number
  private disabled = false

  constructor(options: { path?: string; maxBytes?: number } = {}) {
    this.path = options.path ?? join(homedir(), '.dsh', 'honey-guard', 'feedback.jsonl')
    this.maxBytes = options.maxBytes ?? 5 * 1024 * 1024
  }

  /** Append one record; a failing filesystem disables the sink silently. */
  write(record: FeedbackRecord): void {
    if (this.disabled) return
    try {
      mkdirSync(dirname(this.path), { recursive: true })
      try {
        if (statSync(this.path).size >= this.maxBytes) {
          // Windows rename cannot overwrite, so drop the previous generation first.
          try {
            unlinkSync(`${this.path}.1`)
          } catch {
            /* nothing rolled yet */
          }
          renameSync(this.path, `${this.path}.1`)
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
      // An unconfirmed sample is a real secret with no consent to be on disk.
      const safe: FeedbackRecord = { ...record }
      if (safe.type !== 'false_negative' || safe.confirmed !== true) delete safe.sample
      appendFileSync(this.path, `${JSON.stringify(safe)}\n`, 'utf8')
    } catch {
      // A read-only or missing directory must never break the caller.
      this.disabled = true
    }
  }

  /** Newest-first records, bounded by `limit`; malformed lines are skipped. */
  list(limit?: number): FeedbackRecord[] {
    const records = readRecords(this.path)
    const n = typeof limit === 'number' && Number.isFinite(limit)
      ? Math.max(0, Math.trunc(limit))
      : records.length
    return records.slice(records.length - n).reverse()
  }

  /** False-positive rate per detector, using caller-supplied hit counts. */
  stats(hitsByDetector: Record<string, number>): FeedbackStats {
    const falsePositives = new Map<string, number>()
    const detectors = new Set<string>(Object.keys(hitsByDetector))
    for (const record of readRecords(this.path)) {
      if (typeof record.detector !== 'string' || record.detector === '') continue
      detectors.add(record.detector)
      if (record.type === 'false_positive') {
        falsePositives.set(record.detector, (falsePositives.get(record.detector) ?? 0) + 1)
      }
    }
    const byDetector: FeedbackStats['byDetector'] = {}
    for (const detector of detectors) {
      const fp = falsePositives.get(detector) ?? 0
      const hits = hitsByDetector[detector] ?? 0
      byDetector[detector] = { falsePositives: fp, hits, rate: hits > 0 ? fp / hits : 0 }
    }
    return { byDetector }
  }
}
