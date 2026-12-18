/**
 * The honey-guard settings card: an in-app view of the substitution log and
 * the guard's coverage / false-positive / canary statistics.
 *
 * Mounted on the `plugins.bundle.config` slot (设置 → 插件 → dsh-honey-guard).
 * Data comes from `GET /api/honey-guard/log`, `GET /api/honey-guard/stats` and
 * `GET /api/honey-guard/canary-events`, which serve value-safe records —
 * surfaces, category counts, detector names and canary ids only — so rendering
 * them here leaks nothing.
 *
 * The layout mirrors the in-chat timeline: day groups, one row per event,
 * newest first. Inline styles keep the client bundle dependency-free (the
 * host's __ModuleLoader__ has no CSS channel of its own).
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Button, StateDot } from '@deepseek-ai/dsh-client-ui-primitives'
import { zh, type HoneyGuardSettingsKey } from './locales.ts'

/** Locale seat injected by the slot framework; the zh dictionary is the fallback. */
type T = (key: HoneyGuardSettingsKey, params?: Record<string, unknown>) => string

export interface HoneyGuardCardProps {
  t?: T
}

/** Resolve a key through the injected locale, falling back to the zh dictionary. */
function tr(t: T | undefined, key: HoneyGuardSettingsKey, params?: Record<string, unknown>): string {
  const template = t === undefined ? zh[key] : t(key, params)
  if (params === undefined) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

/** One record of `GET /api/honey-guard/log`; mirrors SubLogRecord server-side. */
interface LogRecord {
  time: string
  surface: string
  total?: number
  hits?: Record<string, number>
  /** Fake values the pass emitted; present only under the logHoneys opt-in. */
  honeys?: string[]
  canary?: string
  sourceScope?: string
  currentScope?: string
  /** Optional scan-size hint emitted by recent passes with nothing to replace. */
  scanned?: number
}

interface LogResponse {
  ok?: boolean
  path?: string
  logFileEnabled?: boolean
  total?: number
  records?: LogRecord[]
  fileExists?: boolean
}

interface Coverage {
  totalScanned: number
  totalReplaced: number
  rate: number
  sessions: number
}

interface FalsePositiveRate {
  detector: string
  falsePositives: number
  hits: number
  rate: number
}

interface CanaryEvent {
  time: string
  canary: string
  sourceScope: string
  currentScope?: string
}

/** `GET /api/honey-guard/stats`. */
interface StatsResponse {
  ok?: boolean
  logFileEnabled?: boolean
  coverage?: Coverage
  unscanned?: number
  falsePositiveRates?: FalsePositiveRate[]
  isolatedSessions?: string[]
  canaryEvents?: CanaryEvent[]
}

/** `GET /api/honey-guard/canary-events`. */
interface CanaryEventsResponse {
  ok?: boolean
  events?: CanaryEvent[]
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** A `rate` is a 0..1 fraction on the wire; tolerate 0..100 as well. */
function percent(rate: number): string {
  return `${(rate <= 1 ? rate * 100 : rate).toFixed(1)}%`
}

function dayLabel(time: string): string {
  const d = new Date(time)
  if (Number.isNaN(d.getTime())) return '未知时间'
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function timeLabel(time: string): string {
  const d = new Date(time)
  if (Number.isNaN(d.getTime())) return time
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

function hitsText(hits: Record<string, number> | undefined): string {
  return Object.entries(hits ?? {})
    .map(([category, count]) => `${category} ×${count}`)
    .join('，')
}

/** A no-replacement pass that still scanned many values is worth a hint. */
const LARGE_SCAN = 100

function findScanHint(records: LogRecord[]): number | undefined {
  for (const record of records) {
    if (record.total === 0 && typeof record.scanned === 'number' && record.scanned >= LARGE_SCAN) {
      return record.scanned
    }
  }
  return undefined
}

const styles = {
  card: {
    border: '1px solid rgba(127, 127, 127, 0.25)',
    borderRadius: 8,
    padding: '12px 14px',
    background: 'rgba(127, 127, 127, 0.06)',
    fontSize: 13,
    lineHeight: 1.6,
  },
  header: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 },
  title: { fontWeight: 600, flex: 1 },
  dim: { opacity: 0.65 },
  timeline: { maxHeight: 260, overflowY: 'auto' as const },
  day: { fontWeight: 600, margin: '10px 0 4px', fontSize: 12, opacity: 0.8 },
  row: { display: 'flex', gap: 8, alignItems: 'baseline', padding: '2px 0' },
  time: { fontFamily: 'monospace', opacity: 0.6, flexShrink: 0, fontSize: 12 },
  canary: { color: '#d97706' },
  code: {
    fontFamily: 'monospace',
    fontSize: 12,
    background: 'rgba(127, 127, 127, 0.12)',
    borderRadius: 4,
    padding: '1px 4px',
  },
  notice: {
    marginTop: 8,
    padding: '6px 8px',
    borderRadius: 6,
    background: 'rgba(217, 119, 6, 0.12)',
    fontSize: 12,
  },
  section: {
    marginTop: 12,
    borderTop: '1px solid rgba(127, 127, 127, 0.18)',
    paddingTop: 8,
  },
  sectionTitle: { fontWeight: 600, marginBottom: 4 },
  coverage: { display: 'flex', gap: 4, flexWrap: 'wrap' as const },
  warnText: { color: '#d97706' },
  warnRow: { background: 'rgba(217, 119, 6, 0.10)' },
  table: { width: '100%', borderCollapse: 'collapse' as const, fontSize: 12 },
  cell: {
    padding: '2px 6px',
    borderBottom: '1px solid rgba(127, 127, 127, 0.15)',
    textAlign: 'left' as const,
  },
  filters: { display: 'flex', gap: 6, margin: '8px 0' },
  input: {
    flex: 1,
    minWidth: 0,
    padding: '4px 6px',
    borderRadius: 4,
    border: '1px solid rgba(127, 127, 127, 0.3)',
    background: 'transparent',
    color: 'inherit',
    fontSize: 12,
    fontFamily: 'inherit',
  },
}

/** One timeline row for a log record. */
function RecordRow({ record }: { record: LogRecord & { run?: number } }) {
  if (record.canary !== undefined) {
    return (
      <div style={styles.row}>
        <span style={styles.time}>{timeLabel(record.time)}</span>
        <span>🚨</span>
        <span style={styles.canary}>
          <strong>金丝雀告警</strong>
          <span style={styles.dim}> · {record.surface} · </span>
          <span style={styles.code}>{record.canary}</span>
          <span style={styles.dim}>
            {' '}
            {record.sourceScope ?? '未知来源'} → {record.currentScope ?? '未分组的扫描'}
          </span>
        </span>
      </div>
    )
  }
  if (record.surface === 'activate') {
    return (
      <div style={styles.row}>
        <span style={styles.time}>{timeLabel(record.time)}</span>
        <span>✅</span>
        <span>
          <strong>插件装配</strong>
          {record.run !== undefined && <span style={styles.dim}>（本轮共装配 {record.run} 次）</span>}
        </span>
      </div>
    )
  }
  const hits = hitsText(record.hits)
  return (
    <div style={styles.row}>
      <span style={styles.time}>{timeLabel(record.time)}</span>
      <span>🔁</span>
      <span>
        <strong>替换 ×{record.total ?? 0}</strong>
        <span style={styles.dim}>
          {' '}
          · {record.surface}
          {hits === '' ? '' : ` · ${hits}`}
        </span>
        {(record.honeys ?? []).map((honey) => (
          <span key={honey} style={{ ...styles.code, marginLeft: 6 }}>
            🔑 {honey}
          </span>
        ))}
      </span>
    </div>
  )
}

/**
 * Collapse runs of consecutive `activate` records into one row — every app
 * launch writes one, and they flood the timeline otherwise. Input is
 * newest-first; the newest timestamp is kept and the run length shown.
 */
function collapseActivates(records: LogRecord[]): Array<LogRecord & { run?: number }> {
  const out: Array<LogRecord & { run?: number }> = []
  for (const record of records) {
    const last = out[out.length - 1]
    if (record.surface === 'activate' && last !== undefined && last.surface === 'activate') {
      last.run = (last.run ?? 1) + 1
      continue
    }
    out.push({ ...record })
  }
  return out
}

/** Group records by local day; input is already newest-first. */
function DayGroups({ records }: { records: LogRecord[] }) {
  const groups: Array<{ day: string; items: Array<LogRecord & { run?: number }> }> = []
  for (const record of collapseActivates(records)) {
    const day = dayLabel(record.time)
    const last = groups[groups.length - 1]
    if (last !== undefined && last.day === day) {
      last.items.push(record)
    } else {
      groups.push({ day, items: [record] })
    }
  }
  return (
    <div style={styles.timeline}>
      {groups.map((group) => (
        <div key={group.day}>
          <div style={styles.day}>{group.day}</div>
          {group.items.map((record, i) => (
            <RecordRow key={`${record.time}-${i}`} record={record} />
          ))}
        </div>
      ))}
    </div>
  )
}

/** Fetch one JSON route; throws on a non-OK response. */
async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as T
}

/** The settings card body: stats panels + filters + timeline + empty-state hints. */
export function HoneyGuardCard(props: HoneyGuardCardProps) {
  const { t } = props
  const [state, setState] = useState<{ status: 'loading' | 'ok' | 'error'; body?: LogResponse }>({
    status: 'loading',
  })
  const [stats, setStats] = useState<StatsResponse | undefined>(undefined)
  const [canaryEvents, setCanaryEvents] = useState<CanaryEvent[] | undefined>(undefined)
  const [textFilter, setTextFilter] = useState('')
  const [category, setCategory] = useState('all')

  const refresh = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading' }))
    // The three routes are independent: one failing must not hide the others.
    const [logResult, statsResult, canaryResult] = await Promise.allSettled([
      fetchJson<LogResponse>('/api/honey-guard/log?limit=50'),
      fetchJson<StatsResponse>('/api/honey-guard/stats'),
      fetchJson<CanaryEventsResponse>('/api/honey-guard/canary-events?limit=50'),
    ])
    if (logResult.status === 'fulfilled') {
      setState({ status: 'ok', body: logResult.value })
    } else {
      setState({ status: 'error' })
    }
    setStats(statsResult.status === 'fulfilled' ? statsResult.value : undefined)
    setCanaryEvents(canaryResult.status === 'fulfilled' ? canaryResult.value.events : undefined)
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const body = state.body
  const records = body?.records ?? []
  const enabled = body?.logFileEnabled === true

  const coverage = stats?.coverage
  const fpRates = stats?.falsePositiveRates ?? []
  const isolated = stats?.isolatedSessions ?? []
  const canaryList = canaryEvents ?? stats?.canaryEvents ?? []
  const scanHint = findScanHint(records)

  // Options are the union of every hits key across the fetched records.
  const categories = useMemo(() => {
    const keys = new Set<string>()
    for (const record of records) {
      for (const key of Object.keys(record.hits ?? {})) keys.add(key)
    }
    return [...keys].sort()
  }, [records])

  const filtered = useMemo(() => {
    const query = textFilter.trim().toLowerCase()
    return records.filter((record) => {
      if (category !== 'all' && record.hits?.[category] === undefined) return false
      if (query === '') return true
      if (record.surface.toLowerCase().includes(query)) return true
      return Object.keys(record.hits ?? {}).some((key) => key.toLowerCase().includes(query))
    })
  }, [records, textFilter, category])

  const highFpRates = fpRates
    .filter((row) => row.rate >= 0.3)
    .sort((a, b) => b.rate - a.rate)

  return (
    <div style={styles.card}>
      <div style={styles.header}>
        <StateDot
          state={state.status === 'error' ? 'error' : state.status === 'loading' ? 'ongoing' : enabled ? 'done' : 'idle'}
        />
        <span style={styles.title}>🍯 脱敏日志</span>
        {body !== undefined && (
          <span style={styles.dim}>
            共 {body.total ?? 0} 条{records.length < (body.total ?? 0) ? `，显示最近 ${records.length} 条` : ''}
          </span>
        )}
        <Button variant="ghost" size="sm" onClick={() => void refresh()}>
          刷新
        </Button>
      </div>

      {state.status === 'error' && (
        <div style={styles.dim}>日志接口不可达——当前 profile 可能没有 web 服务，或插件未装配。</div>
      )}

      {state.status !== 'error' && body !== undefined && !body.fileExists && !enabled && (
        <div>
          <div style={styles.dim}>还没有日志文件——落盘日志默认关闭。在 cordis.patch.yml 里开启：</div>
          <pre style={{ ...styles.code, display: 'block', padding: 8, margin: '6px 0 0' }}>
            {'config:\n  logFile: true'}
          </pre>
        </div>
      )}

      {state.status !== 'error' && body !== undefined && !body.fileExists && enabled && (
        <div style={styles.dim}>日志已开启，还没有记录——发生替换后会出现在这里。</div>
      )}

      {/* Coverage strip. */}
      {coverage !== undefined && (
        <div style={styles.section}>
          <div style={styles.sectionTitle}>{tr(t, 'coverageTitle')}</div>
          <div style={styles.coverage}>
            <strong>{tr(t, 'coverageRate', { rate: percent(coverage.rate) })}</strong>
            <span style={styles.dim}>
              {' · '}
              {tr(t, 'coverageCounts', {
                scanned: coverage.totalScanned,
                replaced: coverage.totalReplaced,
              })}
            </span>
            <span style={styles.dim}> · {tr(t, 'coverageSessions', { sessions: coverage.sessions })}</span>
          </div>
          <div style={styles.dim}>{tr(t, 'coverageTrend')}</div>
          {scanHint !== undefined && (
            <div style={styles.notice}>{tr(t, 'coverageHint', { scanned: scanHint })}</div>
          )}
        </div>
      )}

      {/* False-positive ranking. */}
      {fpRates.length > 0 && (
        <div style={styles.section}>
          <div style={styles.sectionTitle}>{tr(t, 'fpTitle')}</div>
          <table style={styles.table}>
            <thead>
              <tr>
                <th style={styles.cell}>{tr(t, 'fpDetector')}</th>
                <th style={styles.cell}>{tr(t, 'fpFalsePositives')}</th>
                <th style={styles.cell}>{tr(t, 'fpHits')}</th>
                <th style={styles.cell}>{tr(t, 'fpRate')}</th>
              </tr>
            </thead>
            <tbody>
              {[...fpRates]
                .sort((a, b) => b.rate - a.rate)
                .map((row) => (
                  <tr key={row.detector} style={row.rate >= 0.3 ? styles.warnRow : undefined}>
                    <td style={styles.cell}>{row.detector}</td>
                    <td style={styles.cell}>{row.falsePositives}</td>
                    <td style={styles.cell}>{row.hits}</td>
                    <td style={row.rate >= 0.3 ? { ...styles.cell, ...styles.warnText } : styles.cell}>
                      {percent(row.rate)}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
          {highFpRates.length > 0 && (
            <div style={styles.notice}>
              {highFpRates.map((row) => tr(t, 'fpWarning', { detector: row.detector })).join('；')}
            </div>
          )}
        </div>
      )}

      {/* Unscanned values and isolated sessions. */}
      {stats?.unscanned !== undefined && (
        <div style={styles.section}>
          <div style={styles.row}>
            <span>{tr(t, 'unscannedTitle')}：</span>
            <strong style={styles.warnText}>{tr(t, 'unscannedCount', { n: stats.unscanned })}</strong>
          </div>
          {isolated.length > 0 && (
            <div>
              <div style={styles.row}>
                <span>{tr(t, 'isolatedTitle')}：</span>
                <strong style={styles.warnText}>{tr(t, 'isolatedCount', { n: isolated.length })}</strong>
              </div>
              <div style={styles.code}>{isolated.join('，')}</div>
            </div>
          )}
        </div>
      )}

      {/* Canary traps: what they are, then the event timeline. */}
      {(stats !== undefined || canaryList.length > 0) && (
        <div style={styles.section}>
          <div style={styles.sectionTitle}>{tr(t, 'canaryTitle')}</div>
          <div style={styles.dim}>{tr(t, 'canaryHint')}</div>
          {canaryList.length === 0 ? (
            <div style={{ ...styles.dim, marginTop: 4 }}>{tr(t, 'canaryNone')}</div>
          ) : (
            <div style={{ ...styles.timeline, marginTop: 4 }}>
              {canaryList.map((event, i) => (
                <div key={`${event.time}-${i}`} style={styles.row}>
                  <span style={styles.time}>{timeLabel(event.time)}</span>
                  <span style={styles.canary}>
                    <span style={styles.code}>{event.canary}</span>
                    <span style={styles.dim}>
                      {' · '}
                      {event.sourceScope === '' ? tr(t, 'canaryUnknownSource') : event.sourceScope} →{' '}
                      {event.currentScope ?? tr(t, 'canaryUnscoped')}
                    </span>
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Log filters + timeline. */}
      {records.length > 0 && (
        <div style={styles.filters}>
          <input
            style={styles.input}
            value={textFilter}
            onChange={(event) => setTextFilter(event.target.value)}
            placeholder={tr(t, 'filterPlaceholder')}
            aria-label={tr(t, 'filterPlaceholder')}
          />
          <select
            style={{ ...styles.input, flex: '0 0 150px' }}
            value={category}
            onChange={(event) => setCategory(event.target.value)}
            aria-label={tr(t, 'categoryAll')}
          >
            <option value="all">{tr(t, 'categoryAll')}</option>
            {categories.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </div>
      )}

      {filtered.length > 0 ? (
        <DayGroups records={filtered} />
      ) : (
        records.length > 0 && <div style={styles.dim}>{tr(t, 'filterEmpty')}</div>
      )}

      {records.length > 0 && !enabled && (
        <div style={styles.notice}>当前 logFile 未开启——以上是历史记录，新的替换不会再写入。</div>
      )}

      {body?.path !== undefined && body.path !== '' && (
        <div style={{ ...styles.dim, marginTop: 8, fontSize: 12 }}>
          日志文件：<span style={styles.code}>{body.path}</span>（只含类别与计数，不含真实值）
        </div>
      )}
    </div>
  )
}
