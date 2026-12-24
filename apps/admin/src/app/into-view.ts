/**
 * For the `ref` of a part that opens away from the button that opened it: it comes into view, and its first field, or its
 * first button when it has no field, takes the focus. It jumps there, so nobody who asked for less motion sees any.
 */
export function showOpened(part: HTMLElement | null) {
  if (!part) return;
  part.scrollIntoView({ block: 'start' });
  (part.querySelector<HTMLElement>('input:not([type=hidden]), select, textarea, [role=combobox]') ?? part.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
}
/** For an answer or a question that may be out of sight: the page moves only as far as it needs, and the focus stays where it is. */
export function showPart(part: HTMLElement | null) { part?.scrollIntoView({ block: 'nearest' }); }
