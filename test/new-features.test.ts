/**
 * Tests for the P0–P4 feature expansion:
 *   P0 built-in detectors + fail-open custom detectors
 *   P1 feedback value safety + false-positive rates
 *   P2 coverage + unscanned blind-spot events
 *   P4 query filtering + session replay
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { scanText } from '../src/detectors/index.ts'
import { compileCustomDetectors } from '../src/custom-detectors.ts'
import { HoneyEngine } from '../src/honey-engine.ts'
import { CoverageStats } from '../src/coverage.ts'
import { FeedbackStore } from '../src/feedback.ts'
import { CanaryEventStore } from '../src/canary-events.ts'
import { createHoneyFeedbackTool } from '../src/honey-tools.ts'
import { queryRecords, replaySession } from '../src/honey-query.ts'
import type { SubLogRecord } from '../src/sub-log.ts'

const dir = mkdtempSync(join(tmpdir(), `honey-newfeat-${process.pid}-`))

afterAll(() => {
  rmSync(dir, { recursive: true, force: true })
})

// --- P0: built-in detector expansion ---------------------------------------

describe('P0 built-in detectors', () => {
  it('detects GCP service account JSON', () => {
    const blob = '{"type":"service_account","project_id":"p","private_key":"x"}'
    expect(scanText(blob)[0]?.category).toBe('gcp_service_account')
  })

  it('detects an Azure connection string', () => {
    const cs = 'DefaultEndpointsProtocol=https;AccountName=myaccount;AccountKey=abc123==;EndpointSuffix=core.windows.net'
    expect(scanText(cs)[0]?.category).toBe('azure_connection')
  })

  it('detects Slack bot and user tokens', () => {
    expect(scanText('xoxb-123456789012-abcdefghijkl')[0]?.category).toBe('slack_token')
    expect(scanText('xoxp-123456789012-abcdefghijkl')[0]?.category).toBe('slack_token')
  })

  it('detects Stripe live keys (secret and restricted)', () => {
    expect(scanText('sk_live_51HxAbCdEfGhIjKlMn')[0]?.category).toBe('stripe_key')
    expect(scanText('rk_live_51HxAbCdEfGhIjKlMn')[0]?.category).toBe('stripe_key')
  })

  it('detects npm tokens', () => {
    expect(scanText(`npm_${'a'.repeat(36)}`)[0]?.category).toBe('npm_token')
  })

  it('detects a three-segment JWT but not a version string', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456ghi789'
    expect(scanText(jwt)[0]?.category).toBe('jwt')
    expect(scanText('1.2.3')).toEqual([])
  })

  it('generates structurally valid honeys for every new category', () => {
    const engine = new HoneyEngine()
    const scope = engine.scope('s')
    const cases: Array<[string, string]> = [
      ['gcp_service_account', '{"type":"service_account","k":"v"}'],
      ['azure_connection', 'DefaultEndpointsProtocol=https;AccountName=abc;AccountKey=xyz=='],
      ['slack_token', 'xoxb-123456789012-abcdefghijkl'],
      ['stripe_key', 'sk_live_51HxAbCdEfGhIjKlMn'],
      ['npm_token', `npm_${'a'.repeat(36)}`],
      ['jwt', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcdefghijklmnop'],
    ]
    for (const [category, value] of cases) {
      const entry = engine.honeyFor(scope, value, category as never)
      // The fake must itself be detected as the same category: structural validity.
      expect(entry.honey).not.toBe(value)
      expect(scanText(entry.honey).map((d) => d.category)).toContain(category)
    }
  })
})

// --- P0: custom detectors ---------------------------------------------------

describe('P0 custom detectors', () => {
  it('compiles valid rules and attributes hits by rule name', () => {
    const warnings: string[] = []
    const compiled = compileCustomDetectors(
      [{ name: 'internal_id', pattern: 'ACME-[0-9]{6}' }],
      (m) => warnings.push(m),
    )
    expect(compiled).toHaveLength(1)
    expect(warnings).toEqual([])
    const found = scanText('ticket ACME-123456 here', compiled)
    expect(found).toHaveLength(1)
    expect(found[0]?.category).toBe('custom')
    expect(found[0]?.ruleName).toBe('internal_id')
    expect(found[0]?.value).toBe('ACME-123456')
  })

  it('fails open on invalid regex and unsafe patterns, with a warning', () => {
    const warnings: string[] = []
    const compiled = compileCustomDetectors(
      [
        { name: 'bad', pattern: '([unclosed' },
        { name: 'redos', pattern: '(a+)+$' },
        { name: 'good', pattern: 'OK-[0-9]+' },
      ],
      (m) => warnings.push(m),
    )
    expect(compiled.map((d) => d.ruleName)).toEqual(['good'])
    expect(warnings.length).toBeGreaterThanOrEqual(2)
    expect(warnings.some((w) => w.includes('bad'))).toBe(true)
    expect(warnings.some((w) => w.includes('redos'))).toBe(true)
  })

  it('treats a non-array config as empty', () => {
    expect(compileCustomDetectors(undefined, () => {})).toEqual([])
    expect(compileCustomDetectors('nope' as never, () => {})).toEqual([])
  })

  it('custom honey is structurally valid and deterministic per scope', () => {
    const engine = new HoneyEngine()
    const scope = engine.scope('s1')
    const a = engine.honeyFor(scope, 'ACME-123456', 'custom')
    const b = engine.honeyFor(scope, 'ACME-123456', 'custom')
    expect(a.honey).toBe(b.honey)
    expect(a.honey).toMatch(/^HNY[A-Z0-9]+$/)
  })
})

// --- P1: feedback -----------------------------------------------------------

describe('P1 feedback', () => {
  it('never persists an unconfirmed sample, strips it from non-negative records', () => {
    const path = join(dir, 'feedback-unsafe.jsonl')
    const store = new FeedbackStore({ path })
    store.write({ time: 't1', type: 'false_negative', sample: 'sk-real-secret', confirmed: false })
    store.write({ time: 't2', type: 'false_positive', sample: 'sk-real-secret', confirmed: true })
    const raw = readFileSync(path, 'utf8')
    expect(raw).not.toContain('sk-real-secret')
    for (const line of raw.trim().split('\n')) {
      expect(JSON.parse(line).sample).toBeUndefined()
    }
  })

  it('persists a confirmed false-negative sample', () => {
    const path = join(dir, 'feedback-confirmed.jsonl')
    new FeedbackStore({ path }).write({
      time: 't', type: 'false_negative', sample: 'REAL_SECRET', confirmed: true,
    })
    expect(readFileSync(path, 'utf8')).toContain('REAL_SECRET')
  })

  it('computes per-detector false-positive rates', () => {
    const path = join(dir, 'feedback-stats.jsonl')
    const store = new FeedbackStore({ path })
    store.write({ time: '1', type: 'false_positive', detector: 'npm_token' })
    store.write({ time: '2', type: 'false_positive', detector: 'npm_token' })
    store.write({ time: '3', type: 'false_positive', detector: 'jwt' })
    const stats = store.stats({ npm_token: 10, jwt: 4, aws_key: 2 })
    expect(stats.byDetector.npm_token).toEqual({ falsePositives: 2, hits: 10, rate: 0.2 })
    expect(stats.byDetector.jwt?.rate).toBeCloseTo(0.25)
    expect(stats.byDetector.aws_key?.rate).toBe(0)
  })

  it('honey_feedback requires a second call before storing a real sample', async () => {
    const path = join(dir, 'feedback-tool.jsonl')
    const runContext = { agent: undefined, signal: new AbortController().signal, deferContext: () => {} } as never
    const tool = createHoneyFeedbackTool({
      engine: new HoneyEngine(),
      scopeKeyFor: () => undefined,
      feedback: new FeedbackStore({ path }),
    })
    const first = await tool.execute({ type: 'false_negative', sample: 'LEAKED_KEY', detector: 'aws_key' }, runContext)
    expect(first).toEqual({ recorded: false, requiresConfirmation: true })
    // No confirmation means nothing was written at all — the sample never lands.
    expect(() => readFileSync(path)).toThrow()

    const second = await tool.execute(
      { type: 'false_negative', sample: 'LEAKED_KEY', detector: 'aws_key', confirm: true },
      runContext,
    )
    expect(second).toEqual({ recorded: true, requiresConfirmation: false })
    expect(readFileSync(path, 'utf8')).toContain('LEAKED_KEY')
  })
})

// --- P2: coverage -----------------------------------------------------------

describe('P2 coverage', () => {
  it('accumulates scanned/replaced counts and computes rate', () => {
    const c = new CoverageStats()
    c.add('session:a', 100, 20)
    c.add('session:a', 100, 0)
    expect(c.read('session:a')).toEqual({ scanned: 200, replaced: 20 })
    expect(c.rateFor('session:a')).toBe(0.1)
    expect(c.view()).toEqual({ totalScanned: 200, totalReplaced: 20, rate: 0.1, sessions: 1 })
  })

  it('records bounded, value-safe unscanned events, newest-first', () => {
    const c = new CoverageStats()
    c.addUnscanned('custom-surface', 'unknown_surface', 't1')
    c.addUnscanned('llm/stream', 'bypassed_mount', 't2')
    expect(c.unscannedCount()).toBe(2)
    expect(c.recentUnscanned(1)).toEqual([{ time: 't2', surface: 'llm/stream', reason: 'bypassed_mount' }])
    for (let i = 0; i < 200; i += 1) c.addUnscanned(`s${i}`, 'r')
    expect(c.unscannedCount()).toBeLessThanOrEqual(100)
  })
})

// --- P3: canary events ------------------------------------------------------

describe('P3 canary events', () => {
  it('persists value-safe cross-session events', () => {
    const path = join(dir, 'canary-events.jsonl')
    const store = new CanaryEventStore({ path })
    store.write({ time: 't', canary: 'AKIAFAKE', sourceScope: 'session:a', currentScope: 'session:b', sessionId: 'b' })
    const raw = readFileSync(path, 'utf8')
    expect(raw).toContain('session:a')
    expect(raw).toContain('session:b')
    expect(store.list(10)).toHaveLength(1)
  })
})

// --- P4: query + replay -----------------------------------------------------

const records: SubLogRecord[] = [
  { time: '2026-01-01T00:00:00Z', surface: 'pre-step', total: 2, hits: { aws_key: 2 }, sourceScope: 'session:a' },
  { time: '2026-01-02T00:00:00Z', surface: 'tool read', total: 1, hits: { npm_token: 1 }, currentScope: 'session:b', honeys: ['HNYFAKE'] },
  { time: '2026-01-03T00:00:00Z', surface: 'pre-step', total: 3, hits: { aws_key: 1, jwt: 2 }, currentScope: 'session:a' },
]

describe('P4 honey_query', () => {
  it('filters by time range and detector, value-free', () => {
    const out = queryRecords(records, {
      startTime: '2026-01-01T00:00:00Z',
      endTime: '2026-01-02T23:59:59Z',
      detector: 'npm_token',
    })
    expect(out).toHaveLength(1)
    expect(out[0]?.surface).toBe('tool read')
    expect(out[0]).not.toHaveProperty('honeys')
    expect(JSON.stringify(out)).not.toContain('HNYFAKE')
  })

  it('filters by surface and session id', () => {
    expect(queryRecords(records, { surface: 'tool' })).toHaveLength(1)
    expect(queryRecords(records, { sessionId: 'a' })).toHaveLength(2)
  })

  it('replays one session oldest-first with category counts', () => {
    const out = replaySession(records, 'a')
    expect(out).toHaveLength(2)
    expect(out[0]?.hits).toEqual({ aws_key: 2 })
    expect(out[1]?.hits).toEqual({ aws_key: 1, jwt: 2 })
    expect(JSON.stringify(out)).not.toContain('HNYFAKE')
  })
})
