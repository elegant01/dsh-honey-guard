/**
 * User-supplied regex detectors.
 *
 * Custom rules are strictly additive: they join the built-in scan pipeline but
 * never replace it. Compilation is defensive — an invalid, unsafe, or
 * catastrophic pattern is rejected (fail-open) with a warning instead of
 * blocking the outbound message or bringing down the plugin.
 *
 * A custom detector maps to the `custom` honey category, so its replacement is
 * always a structurally valid `HNY…` fake. The rule's `name` is surfaced in the
 * sanitize report so `hits` can attribute which rule fired.
 *
 * @module dsh-honey-guard/custom-detectors
 */

import type { Detection, HoneyCategory } from './types.ts'
import type { Detector } from './detectors/index.ts'

/** One rule as supplied in plugin configuration. */
export interface CustomDetectorRule {
  /** Stable name, recorded in `hits` so triggers can be counted per rule. */
  name: string
  /** Regular-expression source (without surrounding slashes). */
  pattern: string
  /**
   * Optional replacement hint. Custom rules always emit a generated honey
   * token; this field is accepted for forward compatibility and configuration
   * readability but is not used verbatim (it must not become a real value).
   */
  replacement?: string
}

/** A compiled rule ready for the scan pipeline. */
export interface CompiledCustomDetector extends Detector {
  /** The configured rule name, carried onto each Detection. */
  ruleName: string
}

/** Warn callback used for fail-open diagnostics. */
export type WarnFn = (message: string) => void

/** Guardrails: keep custom patterns cheap and free of unbounded nesting. */
const MAX_PATTERN_LENGTH = 1024

/** A quantifier token found at a given position in the regex source. */
interface Quantifier {
  /** Character offset of the quantifier token itself. */
  at: number
  /** Nesting depth of groups it applies to (0 = top level). */
  depth: number
}

/**
 * Reject patterns that could backtrack catastrophically or run unbounded.
 *
 * The classic ReDoS signature is a quantifier applied to a group that itself
 * contains a quantifier at a deeper level — `(a+)+`, `(a*)*`, `(a{2,})+`.
 * Walking every quantifier and asking whether another quantified group sits
 * strictly inside its scope catches every ordering, including a quantifier
 * that appears after the group's closing `)`. Conservative by design: a
 * legitimate rule that trips this still gets the documented fail-open.
 */
function isUnsafePattern(source: string): string | undefined {
  if (source.length === 0) return 'pattern is empty'
  if (source.length > MAX_PATTERN_LENGTH) return `pattern exceeds ${MAX_PATTERN_LENGTH} characters`

  const quantifiers: Quantifier[] = []
  const groupScope: Array<{ open: number; close: number }> = []
  const groupStack: number[] = []
  let depth = 0

  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i]
    if (ch === '\\') { i += 1; continue }
    if (ch === '[') { const close = source.indexOf(']', i + 1); i = close === -1 ? source.length : close; continue }
    if (ch === '(') {
      groupStack.push(depth)
      depth += 1
      // Record the group's closing offset once we reach it; non-capturing and
      // lookaround groups are all treated alike (they can all backtrack).
      const start = i
      let j = i + 1
      let inner = 0
      for (; j < source.length; j += 1) {
        const c = source[j]
        if (c === '\\') { j += 1; continue }
        if (c === '[') { const cc = source.indexOf(']', j + 1); j = cc === -1 ? source.length : cc; continue }
        if (c === '(') inner += 1
        if (c === ')') { if (inner === 0) break; inner -= 1 }
      }
      groupScope.push({ open: start, close: j })
      continue
    }
    if (ch === ')') { depth = Math.max(0, depth - 1); groupStack.pop(); continue }
    if (ch === '*' || ch === '+') {
      quantifiers.push({ at: i, depth })
      continue
    }
    if (ch === '{') {
      const brace = source.indexOf('}', i + 1)
      if (brace !== -1) {
        quantifiers.push({ at: i, depth })
        i = brace
      }
    }
  }

  // A quantifier applies to the innermost group that ends just before it
  // (`(a+)+`), or to the group currently open (`(a+` inside another group).
  // Flag a quantifier whose scope encloses another quantifier at greater depth.
  for (const q of quantifiers) {
    // Find the group this quantifier targets: the nearest group whose close is
    // immediately before q, or the innermost currently-open group.
    const target = groupScope
      .filter((g) => g.close === q.at - 1 || (g.open < q.at && q.at < g.close))
      .sort((a, b) => b.open - a.open)[0]
    if (target === undefined) continue
    const nested = quantifiers.some(
      (other) => other !== q && other.at > target.open && other.at < target.close && other.depth > q.depth,
    )
    if (nested) return 'pattern has nested quantifiers (ReDoS risk)'
  }
  return undefined
}

/**
 * Compile configured rules into detectors, warning and skipping any that fail.
 *
 * @param rules - raw configuration array; a non-array is treated as empty.
 * @param warn - sink for fail-open diagnostics.
 * @returns compiled detectors plus the set of recognized rule names.
 */
export function compileCustomDetectors(
  rules: readonly CustomDetectorRule[] | undefined,
  warn: WarnFn,
): CompiledCustomDetector[] {
  if (!Array.isArray(rules)) return []
  const compiled: CompiledCustomDetector[] = []
  for (const rule of rules) {
    if (rule === null || typeof rule !== 'object') {
      warn('honey-guard: ignoring invalid custom detector (not an object)')
      continue
    }
    const name = typeof rule.name === 'string' && rule.name.length > 0 ? rule.name : undefined
    if (name === undefined) {
      warn('honey-guard: ignoring custom detector with no name')
      continue
    }
    if (typeof rule.pattern !== 'string') {
      warn(`honey-guard: ignoring custom detector "${name}" (pattern is not a string)`)
      continue
    }
    const unsafe = isUnsafePattern(rule.pattern)
    if (unsafe !== undefined) {
      warn(`honey-guard: ignoring custom detector "${name}" (${unsafe})`)
      continue
    }
    try {
      const pattern = new RegExp(rule.pattern, 'g')
      compiled.push({
        category: 'custom',
        pattern,
        ruleName: name,
      })
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      warn(`honey-guard: ignoring custom detector "${name}" (invalid regex: ${reason})`)
    }
  }
  return compiled
}

/**
 * Mark a detection produced by a custom rule so downstream reporting can
 * attribute a `hits` key to the rule name rather than only the coarse category.
 */
export function customHitKey(detection: Detection, detectors: readonly CompiledCustomDetector[]): string | undefined {
  if (detection.category !== 'custom') return undefined
  // Custom detections are emitted by scanText with the custom category; find
  // the rule whose span matches by re-checking the value against each pattern.
  for (const detector of detectors) {
    detector.pattern.lastIndex = 0
    if (detector.pattern.test(detection.value)) return detector.ruleName
  }
  return undefined
}

/** The honey category used for every custom-rule match. */
export const CUSTOM_CATEGORY: HoneyCategory = 'custom'
