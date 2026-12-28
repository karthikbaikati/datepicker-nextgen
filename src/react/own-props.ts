/**
 * Props as the host passed them, with nothing inherited.
 *
 * React hands a component a plain object. A read of a key that object does not
 * carry is answered by `Object.prototype`. On a page where another script has
 * polluted that prototype, a prop the host left out would then read as the
 * planted `className`, `style`, `variant` or `open`. With the shipped stylesheet
 * that is enough to stretch the picker or one of its days over the whole page.
 */

import { fromObjectPrototype } from '../core/plain-date';

/** Copy `props` onto an object with no prototype. A prop the host left out reads as `undefined`. */
export function ownProps<T extends object>(props: T): T {
  return Object.assign(Object.create(null) as T, props);
}

/**
 * Read one optional field of an object that arrived inside a prop, such as
 * `time` or `rootProps`. `ownProps` copies the props themselves and not the
 * objects they hold, so a field the host left out of one would still be answered
 * by a polluted `Object.prototype`. Such a field reads as `undefined`. An own
 * field or a class getter is returned as before.
 */
export function ownField<T extends object, K extends keyof T & string>(
  source: T | null | undefined,
  key: K,
): T[K] | undefined {
  if (source === null || source === undefined) return undefined;
  return fromObjectPrototype(source, key) ? undefined : source[key];
}
