import type {Element} from '@appium/types';
import {util} from 'appium/support.js';

/** How atoms start every web element id. Could become an `appium-remote-debugger` export. */
const WEB_ELEMENT_ID_PREFIX = ':wdc:';

/**
 * Checks whether a value looks like an atoms/W3C element wrapper (type guard).
 *
 * @param element - Value to check
 * @returns True if the value has an element ID
 */
export function hasElementId(element: unknown): element is Element {
  if (!util.isPlainObject(element)) {
    return false;
  }
  const unwrapped: unknown = util.unwrapElement(element as unknown as Element);
  return unwrapped !== element;
}

/**
 * Checks whether a value is a *web* element specifically, as opposed to a native one (type guard).
 *
 * A native element is wrapped exactly the same way a web element is - {@linkcode hasElementId}
 * can't tell the two apart by shape alone - so this also checks the format of the id.
 *
 * @param element - Value to check
 * @returns True if the value is a web element
 */
export function hasWebElementId(element: unknown): element is Element {
  if (!hasElementId(element)) {
    return false;
  }
  const id: unknown = util.unwrapElement(element);
  return typeof id === 'string' && id.startsWith(WEB_ELEMENT_ID_PREFIX);
}
