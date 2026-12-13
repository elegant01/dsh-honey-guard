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
}
