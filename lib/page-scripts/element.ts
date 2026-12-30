/**
 * Marks an element with a throwaway `aria-label` (WebKit reflects it into the native accessibility
 * label), so it can be looked up unambiguously as a native element.
 *
 * @returns The previous `aria-label` state, or null if the element is inaccessible
 */
export function markElementForNativeTap(
  el: Element | null,
  uuid: string,
): {hadAttribute: boolean; original: string | null} | null {
  if (!el || el.getAttribute('aria-hidden') === 'true') {
    return null;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) {
    return null;
  }
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden') {
    return null;
  }
  const hadAttribute = el.hasAttribute('aria-label');
  const original = hadAttribute ? el.getAttribute('aria-label') : null;
  el.setAttribute('aria-label', uuid);
  return {hadAttribute, original};
}

/** Undoes {@linkcode markElementForNativeTap}. */
export function restoreElementAriaLabel(el: Element | null, hadAttribute: boolean, original: string | null): void {
  if (!el) {
    return;
  }
  if (hadAttribute) {
    el.setAttribute('aria-label', original as string);
  } else {
    el.removeAttribute('aria-label');
  }
}

/**
 * Returns the center of the element's part inside the viewport, or null if it is out of view.
 * Unlike the location atoms, this does not scroll: that could invalidate coordinates which were
 * already resolved for earlier origins of the same W3C action sequence.
 */
export function getInViewCenterPoint(el: Element): {x: number; y: number} | null {
  const rect = el.getBoundingClientRect();
  const clientWidth = document.documentElement.clientWidth;
  const clientHeight = document.documentElement.clientHeight;
  const x0 = Math.max(0, Math.min(rect.left, rect.left + rect.width));
  const x1 = Math.min(clientWidth, Math.max(rect.left, rect.left + rect.width));
  const y0 = Math.max(0, Math.min(rect.top, rect.top + rect.height));
  const y1 = Math.min(clientHeight, Math.max(rect.top, rect.top + rect.height));
  if (x0 >= x1 || y0 >= y1) {
    return null;
  }
  return {x: (x0 + x1) / 2, y: (y0 + y1) / 2};
}

/** Fires an `input` event which frameworks tracking the element value (e.g. React) do not ignore. */
export function triggerInputEvent(input: EventTarget & {_valueTracker?: {setValue(value: string): void}}): void {
  const event = new Event('input', {bubbles: true});
  const tracker = input._valueTracker;
  if (tracker) {
    tracker.setValue('');
  }
  input.dispatchEvent(event);
}
