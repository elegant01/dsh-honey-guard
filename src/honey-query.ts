/**
 * The `honey_query` tool: a filterable, value-free query over the JSONL sink.
 *
 * Where `honey_log` renders a fixed tail for the user, this tool lets the model
 * ask targeted questions — "what happened in this session", "which records
 * mention detector X", "everything between two timestamps" — and get back
 * structured, machine-readable results.
 *
 * ## Value safety
 *
 * `SubLogRecord` may carry `honeys` (fake values when `logHoneys` is on) and
 * `canary` ids. `queryRecords`/`replaySession` copy only time, surface, total,
 * hit counts and a boolean canary flag, so no real or honey value ever leaves
 * this module. Range checks that the host registry cannot express in JSON
 * Schema live in `execute()` instead of the schema.
 *
 * @module dsh-honey-guard/honey-query
 */

import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { HONEY_LOG_MAX_LIMIT, readSubLogTail } from './honey-log.ts'
import type { SubLogRecord } from './sub-log.ts'

/** Optional filters for `queryRecords`; all comparisons are case-sensitive. */
export interface HoneyQueryFilters {
  /** Inclusive lower bound on `time`, compared lexicographically (ISO strings). */
  startTime?: string
  /** Inclusive upper bound on `time`, compared lexicographically (ISO strings). */
  endTime?: string
  /** Keep only records whose `hits` has this key. */
  detector?: string
  /** Keep records scoped to `session:<id>` as source or current scope. */
  sessionId?: string
  /** Substring match on the record's `surface`. */
  surface?: string
}

/** A value-free projection of one log record; never carries `honeys` or values. */
export interface QueryResultRecord {
  time: string
  surface: string
  total: number
  hits: Record<string, number>
  canary: boolean
}

/** Whether a record is scoped to the named session, as source or current scope. */
function inSession(record: SubLogRecord, sessionId: string): boolean {
  const marker = `session:${sessionId}`
  return record.currentScope === marker || record.sourceScope === marker
}

/** Normalize `SubLogRecord.hits` (a partial map) into a concrete count map. */
function copyHits(hits: SubLogRecord['hits']): Record<string, number> {
  const out: Record<string, number> = {}
  if (hits !== undefined) {
    for (const [detector, count] of Object.entries(hits)) {
      if (count !== undefined) out[detector] = count
    }
  }
  return out
}

/** Copy only value-free fields; absent `hits`/`total` become `{}`/`0`. */
function project(record: SubLogRecord): QueryResultRecord {
  return {
    time: record.time,
    surface: record.surface,
    total: record.total ?? 0,
    hits: copyHits(record.hits),
    canary: record.canary !== undefined,
  }
}

/**
 * Filter records by the supplied criteria, preserving oldest-first order.
 *
 * Every provided filter must match (AND semantics); an absent filter places no
 * constraint. Time strings are compared lexicographically, which is correct for
 * ISO-8601 timestamps. The returned records are fresh value-free objects.
 */
export function queryRecords(
  records: readonly SubLogRecord[],
  filters: HoneyQueryFilters,
): QueryResultRecord[] {
  const out: QueryResultRecord[] = []
  for (const record of records) {
    if (filters.startTime !== undefined && record.time < filters.startTime) continue
    if (filters.endTime !== undefined && record.time > filters.endTime) continue
    if (filters.detector !== undefined && !(filters.detector in (record.hits ?? {}))) continue
    if (filters.sessionId !== undefined && !inSession(record, filters.sessionId)) continue
    if (filters.surface !== undefined && !record.surface.includes(filters.surface)) continue
    out.push(project(record))
  }
  return out
}

/** A value-free log record from one session's replay. */
export interface ReplayEntry {
  time: string
  surface: string
  hits: Record<string, number>
  total: number
}

/**
 * Return the records belonging to a session, oldest first, value-free.
 *
 * A record matches when its `currentScope`/`sourceScope` is `session:<id>`, or
 * its surface identifies that session (a `surface` containing `session:<id>`).
 */
export function replaySession(records: readonly SubLogRecord[], sessionId: string): ReplayEntry[] {
  const marker = `session:${sessionId}`
  const out: ReplayEntry[] = []
  for (const record of records) {
    if (!inSession(record, sessionId) && !record.surface.includes(marker)) continue
    out.push({
      time: record.time,
      surface: record.surface,
      hits: copyHits(record.hits),
      total: record.total ?? 0,
    })
  }
  return out
}

/** Tool name registered with the tool registry. */
export const HONEY_QUERY_NAME = 'honey_query'

/** What `honey_query` needs from the plugin activation. */
export interface HoneyQueryDeps {
  /** Where the JSONL sink writes. */
  subLogPath: string
  /** Whether the sink is currently on; read is attempted regardless. */
  logFileEnabled: boolean
}

/** JSON Schema for the arguments of `honey_query` (range checked in execute). */
const QUERY_ARGUMENTS_SCHEMA = {
  type: 'object',
  properties: {
    startTime: { type: 'string', description: 'Inclusive lower bound on ISO time (lexicographic)' },
    endTime: { type: 'string', description: 'Inclusive upper bound on ISO time (lexicographic)' },
    detector: { type: 'string', description: 'Keep records whose hits contain this detector key' },
    sessionId: { type: 'string', description: 'Keep records scoped to session:<id>' },
    surface: { type: 'string', description: 'Substring match on the surface' },
    replay: { type: 'boolean', description: 'When true with sessionId, replay that session' },
  },
  additionalProperties: false,
} as const

/** Canonical output of `honey_query`: value-free records and/or replay entries. */
const QUERY_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    count: { type: 'integer' },
    records: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          time: { type: 'string' },
          surface: { type: 'string' },
          total: { type: 'integer' },
          hits: { type: 'object' },
          canary: { type: 'boolean' },
        },
        required: ['time', 'surface', 'total', 'hits', 'canary'],
      },
    },
    replay: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          time: { type: 'string' },
          surface: { type: 'string' },
          hits: { type: 'object' },
          total: { type: 'integer' },
        },
        required: ['time', 'surface', 'hits', 'total'],
      },
    },
  },
  required: ['count', 'records', 'replay'],
} as const

/** The canonical value returned by `honey_query`. */
interface HoneyQueryValue {
  count: number
  records: QueryResultRecord[]
  replay: ReplayEntry[]
}

/** Read a string argument, ignoring non-strings. */
function readString(args: { [key: string]: unknown }, key: string): string | undefined {
  const value = args[key]
  return typeof value === 'string' ? value : undefined
}

/** Build the `honey_query` tool definition bound to one plugin activation. */
export function createHoneyQueryTool(deps: HoneyQueryDeps): ToolDefinition {
  return {
    name: HONEY_QUERY_NAME,
    host: 'independent',
    description:
      'Query the honey-guard substitution log with optional filters: ISO ' +
      'startTime/endTime bounds (compared lexicographically), a detector key ' +
      'matching an entry in hits, a sessionId (matching session:<id> in the ' +
      'source or current scope), and a surface substring. With replay=true and ' +
      'a sessionId, return that session\'s records instead. Results are ' +
      'value-safe: times, surfaces, category counts and a canary flag only — ' +
      'never real or honey values. Returns count, records and replay arrays.',
    parameters: QUERY_ARGUMENTS_SCHEMA as unknown as Record<string, unknown>,
    output: {
      schema: QUERY_OUTPUT_SCHEMA as never,
      render: (_args, value) => {
        const count = typeof value === 'object' && value !== null && 'count' in value
          ? Number((value as { count: unknown }).count)
          : 0
        return [{ type: 'text', text: `honey-query: ${count} record(s)` }] as ContentBlock[]
      },
    },
    async execute(args: unknown): Promise<HoneyQueryValue> {
      const empty: HoneyQueryValue = { count: 0, records: [], replay: [] }
      // Even with logFileEnabled === false, a file left from a previous run may exist.
      const tail = readSubLogTail(deps.subLogPath, HONEY_LOG_MAX_LIMIT)
      if (tail === undefined) return empty

      const a = (args === undefined || args === null ? {} : args) as { [key: string]: unknown }
      const sessionId = readString(a, 'sessionId')
      if (a.replay === true && sessionId !== undefined) {
        const replay = replaySession(tail.records, sessionId)
        return { count: replay.length, records: [], replay }
      }

      const filters: HoneyQueryFilters = {}
      const startTime = readString(a, 'startTime')
      const endTime = readString(a, 'endTime')
      const detector = readString(a, 'detector')
      const surface = readString(a, 'surface')
      if (startTime !== undefined) filters.startTime = startTime
      if (endTime !== undefined) filters.endTime = endTime
      if (detector !== undefined) filters.detector = detector
      if (sessionId !== undefined) filters.sessionId = sessionId
      if (surface !== undefined) filters.surface = surface

      const records = queryRecords(tail.records, filters)
      return { count: records.length, records, replay: [] }
    },
  }
}
