/**
 * The honey-guard tool group: `honey_mark`, `honey_restore`, `honey_stats`,
 * `honey_log`.
 *
 * DSH has no slash-command registry, so the guard's operator surface is a set
 * of model-callable tools. The user asks in natural language ("把 X 标记为敏
 * 感", "把刚才的蜜罐还原回来", "看看脱敏统计"), and the model routes the
 * request to the right tool. This keeps every interaction value-safe and gives
 * the guard a self-contained control plane inside the agent loop.
 *
 * ## Value safety
 *
 * - `honey_mark` returns only a count; the marked value lives only in the
 *   engine's in-memory mapping table.
 * - `honey_restore` returns only a count. The restored real text is delivered
 *   through `exec.deferContext()` as a user-role message, so the **user** sees
 *   the real values in the transcript while the model's next request re-sanitizes
 *   them at `agent/pre-step` — the same "explicit restore" contract as
 *   `ctx.provide('honeyGuard')`.
 * - `honey_stats` returns aggregate counters only.
 *
 * @module dsh-honey-guard/honey-tools
 */

import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'
import type { HoneyEngine } from './honey-engine.ts'
import type { CanaryTracker } from './canary.ts'
import type { HoneyCategory } from './types.ts'
import { createHoneyLogTool, type HoneyLogDeps } from './honey-log.ts'
import { defaultSubLogPath } from './sub-log.ts'
import { createHoneyQueryTool } from './honey-query.ts'
import type { FeedbackStore, FeedbackType } from './feedback.ts'
import type { CoverageStats } from './coverage.ts'
import type { CanaryEventStore } from './canary-events.ts'

/** Dependency surface the tools need from the plugin activation. */
export interface HoneyToolsDeps extends HoneyLogDeps {
  /** The mapping engine (the same instance that sanitizes outbound). */
  engine: HoneyEngine
  /** Resolve the mapping scope for an agent handle. */
  scopeKeyFor: (agent: unknown) => string | undefined
  /** The canary tracker, only needed by `honey_stats`. */
  canaries?: CanaryTracker
  /** P1: feedback sink for false-positive/negative reports. */
  feedback?: FeedbackStore
  /** P2: coverage counters, used to compute false-positive rates. */
  coverage?: CoverageStats
  /** P1: hit counts per detector, denominator for false-positive rates. */
  sessionStats?: import('./session-stats.ts').SessionStats
  /** P3: canary-event timeline sink. */
  canaryEvents?: CanaryEventStore
  /** P3: sessions currently isolated after a canary hit. */
  isolatedSessions?: ReadonlySet<string>
}

/** Tool names registered with the tool registry. */
export const HONEY_MARK_NAME = 'honey_mark'
export const HONEY_RESTORE_NAME = 'honey_restore'
export const HONEY_STATS_NAME = 'honey_stats'
export const HONEY_FEEDBACK_NAME = 'honey_feedback'

/**
 * The host registry only accepts type/oneOf/properties/required/additionalProperties/
 * items/enum/const + annotations; any other keyword (`minimum`, `minItems`) fails the
 * whole plugin at activation, so range checks live in `execute()` instead.
 */
/** Shared JSON Schema for the `values` argument used by mark/restore. */
const VALUES_ARGUMENT = {
  type: 'array',
  items: { type: 'string' },
  description: 'One or more literal values',
} as const

/** JSON Schema for the arguments of `honey_mark`. */
const MARK_ARGUMENTS_SCHEMA = {
  type: 'object',
  properties: { values: VALUES_ARGUMENT },
  required: ['values'],
  additionalProperties: false,
} as const

/** JSON Schema for the arguments of `honey_restore`. */
const RESTORE_ARGUMENTS_SCHEMA = {
  type: 'object',
  properties: { values: VALUES_ARGUMENT },
  required: ['values'],
  additionalProperties: false,
} as const

/** Canonical output of `honey_mark`: a value-free count. */
const MARK_OUTPUT_SCHEMA = {
  type: 'object',
  properties: { marked: { type: 'integer' } },
  required: ['marked'],
} as const

/** Canonical output of `honey_restore`: a value-free count. */
const RESTORE_OUTPUT_SCHEMA = {
  type: 'object',
  properties: { restored: { type: 'integer' } },
  required: ['restored'],
} as const

/** Canonical output of `honey_stats`: aggregate counters only. */
const STATS_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    mapped: { type: 'integer' },
    substituted: { type: 'integer' },
    restored: { type: 'integer' },
    canaries: { type: 'integer' },
    canaryHits: { type: 'integer' },
  },
  required: ['mapped', 'substituted', 'restored', 'canaries', 'canaryHits'],
} as const

/** Read `values` from lossless-snapshotted tool arguments, leniently. */
function readValues(args: unknown): string[] {
  const raw = (args as { values?: unknown } | undefined)?.values
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : []
}

/** Build the `honey_mark` tool definition bound to one plugin activation. */
export function createHoneyMarkTool(deps: HoneyToolsDeps): ToolDefinition {
  return {
    name: HONEY_MARK_NAME,
    host: 'independent',
    description:
      'Mark one or more literal values as sensitive. From now on, every occurrence ' +
      'of these values in messages or tool output is replaced with a fake honey ' +
      'token before it reaches the model. Returns how many values were marked.',
    parameters: MARK_ARGUMENTS_SCHEMA as unknown as Record<string, unknown>,
    output: {
      schema: MARK_OUTPUT_SCHEMA as never,
      render: (_args, value) => {
        const marked = typeof value === 'object' && value !== null && 'marked' in value
          ? Number((value as { marked: unknown }).marked)
          : 0
        const noun = marked === 1 ? 'value' : 'values'
        return [{ type: 'text', text: `Marked ${marked} ${noun} as sensitive.` }] as ContentBlock[]
      },
    },
    async execute(args: unknown, exec: ToolRunContext): Promise<{ marked: number }> {
      const scopeKey = deps.scopeKeyFor(exec.agent)
      const scope = deps.engine.scope(scopeKey)
      let marked = 0
      for (const value of readValues(args)) {
        if (value.length === 0) continue
        // Dedup: honeyFor returns the identical entry for a repeated value, and
        // count is the outbound-reference tally, so this also refuses to double-count.
        const entry = deps.engine.honeyFor(scope, value, 'custom')
        if (entry.count === 0) {
          entry.count += 1
          marked += 1
        }
      }
      return { marked }
    },
  }
}

/**
 * Build the `honey_restore` tool definition.
 *
 * The model passes the Honey-Tokens it currently sees; the tool turns them back
 * into the real values and delivers those values to the **user** via
 * `deferContext`, not to the model. The count goes to the model; the restored
 * transcript text goes to the session, where the next `agent/pre-step` pass
 * re-sanitizes it before the model ever sees it again.
 */
export function createHoneyRestoreTool(deps: HoneyToolsDeps): ToolDefinition {
  return {
    name: HONEY_RESTORE_NAME,
    host: 'independent',
    description:
      'Restore the real values behind the given honey tokens for the current ' +
      'session. The restored values are written into the transcript for the ' +
      'user; the model keeps seeing sanitized honey tokens. Returns how many ' +
      'tokens were restored.',
    parameters: RESTORE_ARGUMENTS_SCHEMA as unknown as Record<string, unknown>,
    output: {
      schema: RESTORE_OUTPUT_SCHEMA as never,
      render: (_args, value) => {
        const restored = typeof value === 'object' && value !== null && 'restored' in value
          ? Number((value as { restored: unknown }).restored)
          : 0
        const noun = restored === 1 ? 'token' : 'tokens'
        return [{ type: 'text', text: `Restored ${restored} ${noun}.` }] as ContentBlock[]
      },
    },
    async execute(args: unknown, exec: ToolRunContext): Promise<{ restored: number }> {
      const scopeKey = deps.scopeKeyFor(exec.agent)
      const scope = deps.engine.scope(scopeKey)
      const honeys = readValues(args)
      const restoredText: string[] = []
      let restored = 0
      for (const honey of honeys) {
        if (honey.length === 0) continue
        const real = deps.engine.realFor(scope, honey)
        if (real === undefined) continue
        restoredText.push(real)
        deps.engine.emitRestoration(scopeKey, scopeCategory(scope, honey), 1)
        restored += 1
      }
      if (restoredText.length > 0) {
        // Deliver the real values to the user's transcript, not to the model.
        exec.deferContext(
          createUserMessage({
            content: [{ type: 'text', text: `[honey-guard] 已还原的敏感值：\n${restoredText.join('\n')}` }],
            // `ptc-mode` is the source kind DSH itself uses for deferred,
            // tool-produced user context. The bare dsh-llm declaration does not
            // merge that kind (another package owns it), so the cast keeps the
            // runtime value while satisfying the narrower compile-time union.
            source: { kind: 'ptc-mode' } as never,
          }),
        )
      }
      return { restored }
    },
  }
}

/** The category a honey token belongs to, or `custom` when unknown. */
function scopeCategory(scope: SessionHoneyMapLike, honey: string): HoneyCategory {
  const entry = scope.byHoney.get(honey)
  return entry?.category ?? 'custom'
}

/** Minimal shape of a scope bucket, enough for the restore category lookup. */
interface SessionHoneyMapLike {
  byHoney: Map<string, { category: HoneyCategory }>
}

/** Build the `honey_stats` tool definition. */
export function createHoneyStatsTool(deps: HoneyToolsDeps): ToolDefinition {
  return {
    name: HONEY_STATS_NAME,
    host: 'independent',
    description:
      'Report aggregate, value-free statistics of the honey guard: how many ' +
      'values are mapped, how many substitutions and restorations happened ' +
      'process-wide, and canary status. Never returns actual values.',
    parameters: { type: 'object', properties: {}, additionalProperties: false } as unknown as Record<string, unknown>,
    output: {
      schema: STATS_OUTPUT_SCHEMA as never,
      render: (_args, value) => {
        const v = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
        const text = [
          `Mapped: ${String(v.mapped ?? 0)}`,
          `Substituted: ${String(v.substituted ?? 0)}`,
          `Restored: ${String(v.restored ?? 0)}`,
          `Canaries armed: ${String(v.canaries ?? 0)}`,
          `Canary hits: ${String(v.canaryHits ?? 0)}`,
        ].join(', ')
        return [{ type: 'text', text: `[honey-guard] ${text}` }] as ContentBlock[]
      },
    },
    async execute(): Promise<{
      mapped: number
      substituted: number
      restored: number
      canaries: number
      canaryHits: number
    }> {
      const s = deps.engine.stats()
      const c = deps.canaries?.stats()
      return {
        mapped: s.mapped,
        substituted: s.substituted,
        restored: s.restored,
        canaries: c?.canaries ?? 0,
        canaryHits: c?.hits ?? 0,
      }
    },
  }
}

/** JSON Schema for `honey_feedback` arguments. */
const FEEDBACK_ARGUMENTS_SCHEMA = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: ['false_positive', 'false_negative'] },
    detector: { type: 'string' },
    contextSummary: { type: 'string' },
    sample: { type: 'string' },
    confirm: { type: 'boolean' },
  },
  required: ['type'],
  additionalProperties: false,
} as const

/** Canonical output of `honey_feedback`: a value-free acknowledgement. */
const FEEDBACK_OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    recorded: { type: 'boolean' },
    requiresConfirmation: { type: 'boolean' },
  },
  required: ['recorded', 'requiresConfirmation'],
} as const

/**
 * Build the `honey_feedback` tool (P1).
 *
 * False positives are recorded with only a detector name and a value-free
 * context summary. False negatives may carry a real sample, but only after the
 * caller passes `confirm: true`; otherwise the sample is withheld and the tool
 * asks for confirmation instead of writing it. The sink itself also strips
 * unconfirmed samples as a second line of defence.
 */
export function createHoneyFeedbackTool(deps: HoneyToolsDeps): ToolDefinition {
  return {
    name: HONEY_FEEDBACK_NAME,
    host: 'independent',
    description:
      'Report a false positive (safe text was redacted) or a false negative ' +
      '(a real secret slipped through). False positives record only the ' +
      'detector name and a value-free context summary. False negatives may ' +
      'include a real sample, but ONLY when confirm=true — otherwise the ' +
      'sample is withheld and confirmation is requested. Returns whether the ' +
      'feedback was recorded.',
    parameters: FEEDBACK_ARGUMENTS_SCHEMA as unknown as Record<string, unknown>,
    output: {
      schema: FEEDBACK_OUTPUT_SCHEMA as never,
      render: (_args, value) => {
        const recorded = typeof value === 'object' && value !== null && 'recorded' in value
          ? Boolean((value as { recorded: unknown }).recorded)
          : false
        return [{
          type: 'text',
          text: recorded ? 'Feedback recorded.' : 'Confirmation required before storing a real sample.',
        }] as ContentBlock[]
      },
    },
    async execute(args: unknown): Promise<{ recorded: boolean; requiresConfirmation: boolean }> {
      const a = (args === undefined || args === null ? {} : args) as Record<string, unknown>
      const type: FeedbackType = a.type === 'false_negative' ? 'false_negative' : 'false_positive'
      const detector = typeof a.detector === 'string' && a.detector.length > 0 ? a.detector : undefined
      // Cap the summary: it must never become a raw-value dump.
      const rawSummary = typeof a.contextSummary === 'string' ? a.contextSummary : ''
      const contextSummary = rawSummary.length > 0 ? rawSummary.slice(0, 280) : undefined
      const confirmed = a.confirm === true
      if (type === 'false_negative' && !confirmed && typeof a.sample === 'string' && a.sample.length > 0) {
        return { recorded: false, requiresConfirmation: true }
      }
      const record = {
        time: new Date().toISOString(),
        type,
        ...(detector === undefined ? {} : { detector }),
        ...(contextSummary === undefined ? {} : { contextSummary }),
        ...(typeof a.sample === 'string' && a.sample.length > 0 ? { sample: a.sample } : {}),
        ...(type === 'false_negative' && confirmed ? { confirmed: true } : {}),
      }
      deps.feedback?.write(record)
      return { recorded: true, requiresConfirmation: false }
    },
  }
}

/** Register the full tool group with the registry; returns the disposer. */
export function registerHoneyTools(ctx: ToolsRegistry, deps: HoneyToolsDeps): () => void {
  const disposers = [
    ctx.tools.register(createHoneyMarkTool(deps)),
    ctx.tools.register(createHoneyRestoreTool(deps)),
    ctx.tools.register(createHoneyStatsTool(deps)),
    ctx.tools.register(createHoneyLogTool(deps)),
    ctx.tools.register(createHoneyFeedbackTool(deps)),
    ctx.tools.register(createHoneyQueryTool({
      subLogPath: deps.subLogPath ?? defaultSubLogPath(),
      logFileEnabled: deps.logFileEnabled === true,
    })),
  ]
  return () => {
    for (const dispose of disposers) dispose()
  }
}

/** The minimal tool-registry surface the plugin touches. */
export interface ToolsRegistry {
  tools: { register(def: ToolDefinition): () => void }
}
