/** Host-facing copy for the guard's client surfaces; the card body itself is zh-first. */

/** Dictionary shape; the namespace's key union derives from it. */
export interface HoneyGuardSettingsDict {
  tabLabel: string
  tabsLabel: string
  cardTitle: string
  /** Text-selection surface. */
  surfaceTitle: string
  surfaceHint: string
  surfaceMark: string
  surfaceCancel: string
  surfaceMarked: string
  surfaceFailed: string
  /** Session panel activity. */
  panelTitle: string
  panelIdle: string
  panelSubstituted: string
  panelRestored: string
  panelCanary: string
  panelDisabled: string
  panelArmed: string
  /** Settings-page section intro line. */
  sectionHint: string
  /** Settings-card statistics panels. */
  coverageTitle: string
  coverageRate: string
  coverageCounts: string
  coverageSessions: string
  coverageTrend: string
  coverageHint: string
  fpTitle: string
  fpDetector: string
  fpFalsePositives: string
  fpHits: string
  fpRate: string
  fpWarning: string
  unscannedTitle: string
  unscannedCount: string
  isolatedTitle: string
  isolatedCount: string
  canaryTitle: string
  canaryHint: string
  canaryNone: string
  canaryUnknownSource: string
  canaryUnscoped: string
  filterPlaceholder: string
  categoryAll: string
  filterEmpty: string
}

/** Keys the `settings.honey-guard` namespace declares. */
export type HoneyGuardSettingsKey = keyof HoneyGuardSettingsDict

export const zh: Record<HoneyGuardSettingsKey, string> = {
  tabLabel: 'Honey Guard',
  tabsLabel: 'Honey Guard',
  cardTitle: '脱敏日志',
  surfaceTitle: '标记为敏感',
  surfaceHint: '把选中的内容加入本会话的脱敏名单',
  surfaceMark: '标记',
  surfaceCancel: '取消',
  surfaceMarked: '已标记 {n} 处',
  surfaceFailed: '标记失败，可重试',
  panelTitle: '蜜罐守卫',
  panelIdle: '值守中',
  panelSubstituted: '已替换 {n} 处',
  panelRestored: '已还原 {n} 次',
  panelCanary: '金丝雀告警 {n}',
  panelDisabled: '已停用',
  panelArmed: '陷阱已布防',
  sectionHint: '出站脱敏与泄漏检测：替换日志、覆盖率、误报率与金丝雀事件。',
  coverageTitle: '覆盖率',
  coverageRate: '扫描覆盖率 {rate}',
  coverageCounts: '扫描 {scanned} 处 · 替换 {replaced} 处',
  coverageSessions: '覆盖 {sessions} 个会话',
  coverageTrend: '趋势：覆盖率随每轮扫描累计，替换率越高说明脱敏越充分。',
  coverageHint: '最近一次扫描了 {scanned} 处却未命中替换——建议检查脱敏名单是否覆盖最新值。',
  fpTitle: '误报率排行',
  fpDetector: '检测器',
  fpFalsePositives: '误报',
  fpHits: '命中',
  fpRate: '误报率',
  fpWarning: '检测器 {detector} 近期误报率偏高，建议检查正则边界',
  unscannedTitle: '未扫描值',
  unscannedCount: '{n} 处',
  isolatedTitle: '隔离会话',
  isolatedCount: '{n} 个',
  canaryTitle: '金丝雀事件',
  canaryHint: '金丝雀（canary token）是预先植入的“假密钥”陷阱值。它只应在本地出现；一旦在别的会话或出站内容里冒出来，就说明有东西把本机内容带了出去——这是泄漏信号，不是误报。',
  canaryNone: '暂无金丝雀命中（正常）。',
  canaryUnknownSource: '未知来源',
  canaryUnscoped: '未分组的扫描',
  filterPlaceholder: '按来源或类别筛选…',
  categoryAll: '全部类别',
  filterEmpty: '没有匹配的日志记录。',
}

export const en: Record<HoneyGuardSettingsKey, string> = {
  tabLabel: 'Honey Guard',
  tabsLabel: 'Honey Guard',
  cardTitle: 'Substitution log',
  surfaceTitle: 'Mark as sensitive',
  surfaceHint: 'Treat the selected text as a secret in this conversation',
  surfaceMark: 'Mark',
  surfaceCancel: 'Cancel',
  surfaceMarked: 'Marked {n} value(s)',
  surfaceFailed: 'Mark failed — try again',
  panelTitle: 'Honey Guard',
  panelIdle: 'Standing by',
  panelSubstituted: '{n} secret(s) redacted',
  panelRestored: '{n} restored',
  panelCanary: 'Canary alarm ×{n}',
  panelDisabled: 'Disabled',
  panelArmed: 'Trap armed',
  sectionHint: 'Outbound redaction & leak detection: substitution log, coverage, false-positive rate and canary events.',
  coverageTitle: 'Coverage',
  coverageRate: 'Scan coverage {rate}',
  coverageCounts: '{scanned} scanned · {replaced} replaced',
  coverageSessions: '{sessions} sessions covered',
  coverageTrend: 'Trend: coverage accumulates with every scan; a higher replacement rate means more thorough redaction.',
  coverageHint: 'The latest pass scanned {scanned} values but replaced none — check whether the sensitive list covers the newest values.',
  fpTitle: 'False-positive ranking',
  fpDetector: 'Detector',
  fpFalsePositives: 'False positives',
  fpHits: 'Hits',
  fpRate: 'Rate',
  fpWarning: 'Detector {detector} has a high recent false-positive rate — consider checking its regex boundaries',
  unscannedTitle: 'Unscanned values',
  unscannedCount: '{n}',
  isolatedTitle: 'Isolated sessions',
  isolatedCount: '{n}',
  canaryTitle: 'Canary events',
  canaryHint: 'A canary token is a planted “fake secret” trap value. It should only ever appear locally; if it surfaces in another session or in outbound content, something carried local data out — that is a leak signal, not a false positive.',
  canaryNone: 'No canary hits yet (normal).',
  canaryUnknownSource: 'Unknown source',
  canaryUnscoped: 'Unscoped scan',
  filterPlaceholder: 'Filter by surface or category…',
  categoryAll: 'All categories',
  filterEmpty: 'No log records match the filter.',
}
