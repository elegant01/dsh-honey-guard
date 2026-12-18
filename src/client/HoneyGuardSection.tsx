/**
 * The honey-guard settings-page entry: a dedicated「蜜罐守卫」section in
 * Settings (设置 → 蜜罐守卫), mounted on the `settings.section` slot so the
 * guard is reachable without hunting through 设置 → 插件 → dsh-honey-guard.
 *
 * It renders the same card as the bundle-config surface (`HoneyGuardCard`) so
 * both entry points stay identical. Data still comes from the value-safe
 * `/api/honey-guard/*` routes.
 */

import type { TranslateNS } from '@deepseek-ai/dsh-client-ui-slots'
import { HoneyGuardCard } from './HoneyGuardCard.tsx'

type T = TranslateNS<'settings.honey-guard'>

export interface HoneyGuardSectionProps {
  t: T
}

export function HoneyGuardSection(props: HoneyGuardSectionProps) {
  const t = props.t
  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        maxWidth: 880,
        padding: '2px 2px 16px',
      }}
    >
      <div>
        <div style={{ fontSize: 16, fontWeight: 600 }}>🍯 {t('panelTitle')}</div>
        <div style={{ fontSize: 12, opacity: 0.66, marginTop: 2 }}>{t('sectionHint')}</div>
      </div>
      <HoneyGuardCard t={t} />
    </div>
  )
}
