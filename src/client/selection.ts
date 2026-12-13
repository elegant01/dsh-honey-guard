/**
 * The single-flight handoff between the text-interaction handler and the
 * surface component.
 *
 * The interaction registry calls our handler with the gesture (selection text
 * and Session id), then the Chat view renders our keyed surface. The slot's
 * owner props carry the live gesture surface, but the handler owns the moment
 * the selection was admitted — capture text there and let the surface pick it
 * up. One selection surface is open at a time, so a module singleton suffices;
 * it never outlives the gesture and never leaves the browser.
 *
 * @module dsh-honey-guard/client-selection
 */

/** The selection admitted for marking. */
export interface PickedSelection {
  /** The conversation the gesture happened in. */
  sessionId: string
  /** The selected text, exactly as the browser reported it. */
  text: string
}

let picked: PickedSelection | null = null

/** Remember the selection a gesture just admitted. */
export function setPickedSelection(next: PickedSelection): void {
  picked = next
}

/** Read the admitted selection; `null` when no gesture is pending. */
export function getPickedSelection(): PickedSelection | null {
  return picked
}

/** Forget the admitted selection (surface dismissed, acted, or unmounted). */
export function clearPickedSelection(): void {
  picked = null
}
