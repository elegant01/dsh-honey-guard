/**
 * The surface shown after the user selects conversation text and the guard
 * claims the gesture (DSH 0.3.0 text-interaction slot).
 *
 * One question, two buttons: mark the selected text as sensitive for this
 * conversation, or dismiss. The selected text itself is never echoed back
 * into the DOM — the user can already see it in the transcript — so the guard
 * body renders only counts.
 */

import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { markValues } from './api.ts'
import { clearPickedSelection, getPickedSelection } from './selection.ts'
import type { HoneyGuardSettingsKey } from './locales.ts'

/** Props the slot framework composes for this surface (owner + inject + locale). */
export interface SelectionSurfaceProps {
  /** How the gesture started; the surface treats both the same. */
  trigger: 'selection' | 'contextmenu'
  /** Close this surface; the Chat view dismisses it without touching the selection. */
  dismiss: () => void
  /** Clear the browser selection that opened this surface. */
  clearSelection: () => void
  /** The conversation the gesture happened in (strict session scope). */
  sessionId: string
  /** Locale seat for the namespace this registration declared. */
  t: (key: HoneyGuardSettingsKey, params?: Record<string, unknown>) => string
}

type Phase = { kind: 'idle' } | { kind: 'marking' } | { kind: 'done'; marked: number } | { kind: 'failed' }

const styles = {
  surface: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: 8,
    minWidth: 200,
    maxWidth: 280,
    padding: '10px 12px',
    border: '1px solid rgba(127, 127, 127, 0.3)',
    borderRadius: 8,
    background: 'rgba(30, 30, 30, 0.92)',
    color: '#f5f5f5',
    fontSize: 12,
    lineHeight: 1.5,
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.25)',
  },
  title: { fontWeight: 600, fontSize: 12.5 },
  hint: { opacity: 0.75 },
  row: { display: 'flex', gap: 6, justifyContent: 'flex-end' },
  done: { color: '#34d399' },
  failed: { color: '#f87171' },
}

export function SelectionSurface(props: SelectionSurfaceProps): ReactElement | null {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const picked = getPickedSelection()
  const sessionId = picked?.sessionId ?? props.sessionId
  const dismissed = useRef(false)

  const close = (): void => {
    if (dismissed.current) return
    dismissed.current = true
    clearPickedSelection()
    props.clearSelection()
    props.dismiss()
  }

  useEffect(() => () => clearPickedSelection(), [])

  useEffect(() => {
    if (phase.kind !== 'done') return
    const timer = setTimeout(() => {
      close()
    }, 1200)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase])

  if (picked === null || picked.text.trim() === '') return null

  const mark = async (): Promise<void> => {
    const current = getPickedSelection()
    if (current === null) return
    setPhase({ kind: 'marking' })
    try {
      const marked = await markValues(sessionId, [current.text])
      setPhase({ kind: 'done', marked })
    } catch {
      setPhase({ kind: 'failed' })
    }
  }

  return (
    <div style={styles.surface} role="dialog" aria-label={props.t('surfaceTitle')}>
      <div style={styles.title}>{props.t('surfaceTitle')}</div>
      {phase.kind === 'done' ? (
        <div style={styles.done}>{props.t('surfaceMarked', { n: phase.marked })}</div>
      ) : (
        <>
          <div style={styles.hint}>{props.t('surfaceHint')}</div>
          {phase.kind === 'failed' && <div style={styles.failed}>{props.t('surfaceFailed')}</div>}
          <div style={styles.row}>
            <Button type="button" size="sm" variant="ghost" onClick={close}>
              {props.t('surfaceCancel')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={phase.kind === 'marking'}
              onClick={() => void mark()}
            >
              {props.t('surfaceMark')}
            </Button>
          </div>
        </>
      )}
    </div>
  )
}
