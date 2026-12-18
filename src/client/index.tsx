/**
 * Browser half of the guard.
 *
 * Three surfaces, each independent of the others:
 *
 *   - the settings card (`plugins.bundle.config`) showing the substitution log;
 *   - the text-selection action (DSH 0.3.0 `conversation.chat.text-interaction`
 *     + `uiConversation.interactions`) that marks selected text sensitive;
 *   - the Session panel activity (DSH 0.3.0 `sessionPanelActivities`) showing
 *     per-conversation counters and raising a canary alarm.
 *
 * The 0.3.0-only surfaces activate through cordis service injection: on a 0.2.x
 * host those services never appear, the callbacks never run, and the settings
 * card keeps working unchanged. Slot registrations wait for their slot
 * declarations, so page load order does not matter.
 */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-session-panel/client'
import type {} from '@deepseek-ai/dsh-client-ui-slots'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import { HoneyGuardCard } from './HoneyGuardCard.tsx'
import { HoneyGuardSection } from './HoneyGuardSection.tsx'
import { SelectionSurface } from './SelectionSurface.tsx'
import { createGuardActivity } from './panel.ts'
import { setPickedSelection } from './selection.ts'
import { en, zh, type HoneyGuardSettingsKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    'settings.honey-guard': HoneyGuardSettingsKey
  }
  interface SlotMap {
    'plugins.bundle.config': {
      kind: 'keyed'
      scope: 'root'
      owner: { children?: never }
    }
    'settings.section': {
      kind: 'list'
      scope: 'root'
      owner: { close: () => void }
    }
  }
}

export const name = 'dsh-honey-guard-client'
export const inject = ['slots', 'locale']

const NAMESPACE = 'settings.honey-guard'

export function apply(ctx: ClientContext): void {
  try {
    ctx.effect(() => ctx.locale.register(NAMESPACE, { zh, en }), 'honey-guard: settings copy')

    // Settings card: the substitution log.
    ctx.slots.inject('plugins.bundle.config', () =>
      ctx.slots.register(
        {
          name: 'plugins.bundle.config',
          key: 'dsh-honey-guard',
          locale: NAMESPACE,
        },
        () => <HoneyGuardCard />,
      ),
    )

    // Settings nav entry: a dedicated「蜜罐守卫」page so the guard is reachable
    // straight from Settings, not only through 设置 → 插件 → dsh-honey-guard.
    const sectionT = ctx.locale.bind(NAMESPACE)
    ctx.slots.inject('settings.section', () =>
      ctx.slots.register(
        {
          name: 'settings.section',
          id: 'honey-guard',
          order: 45,
          label: () => sectionT('panelTitle'),
          locale: NAMESPACE,
        },
        (props) => <HoneyGuardSection t={props.t} />,
      ),
    )
  } catch (error: unknown) {
    // A card that fails to load must never take the host settings page down.
    console.error('[dsh-honey-guard] client card failed to load (guard unaffected):', error)
  }

  // Text selection → mark the selected text sensitive (DSH 0.3.0+).
  try {
    ctx.inject(['uiConversation'], (conversationCtx) => {
      try {
        conversationCtx.effect(
          () =>
            conversationCtx.slots.inject('conversation.chat.text-interaction', () =>
              conversationCtx.slots.register(
                {
                  name: 'conversation.chat.text-interaction',
                  key: 'honey-guard',
                  locale: NAMESPACE,
                  inject: (sessionId) => ({ sessionId }),
                },
                (props) => <SelectionSurface {...props} />,
              ),
            ),
          'honey-guard:selection-surface',
        )
        conversationCtx.effect(
          () =>
            conversationCtx.uiConversation.interactions.register({
              id: 'honey-guard',
              onInteraction: (request) => {
                if (!request.hasSelection) return
                const text = request.readText()
                if (text === null || text.trim().length === 0) return
                setPickedSelection({ sessionId: String(request.sessionId), text })
                request.open()
              },
            }),
          'honey-guard:selection-handler',
        )
      } catch (error: unknown) {
        console.error('[dsh-honey-guard] selection action failed to load (guard unaffected):', error)
      }
    })
  } catch (error: unknown) {
    console.error('[dsh-honey-guard] selection action unavailable:', error)
  }

  // Session panel activity: per-conversation counters and canary alarm (DSH 0.3.0+).
  try {
    ctx.inject(['sessionPanelActivities'], (panelCtx) => {
      try {
        const t = panelCtx.locale.bind(NAMESPACE)
        panelCtx.effect(
          () => panelCtx.sessionPanelActivities.register(createGuardActivity(t)),
          'honey-guard:session-activity',
        )
      } catch (error: unknown) {
        console.error('[dsh-honey-guard] session panel activity failed to load (guard unaffected):', error)
      }
    })
  } catch (error: unknown) {
    console.error('[dsh-honey-guard] session panel unavailable:', error)
  }
}
