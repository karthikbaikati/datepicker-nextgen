/**
 * The `time` option and the times a selection carries.
 *
 * The engine, both time rows and Cancel read them here, so they agree. Every field
 * is read from the object the host passed. A field the host left out reads as unset,
 * also on a page where another script has polluted `Object.prototype`.
 */

import { clampTime, fromObjectPrototype } from './plain-date';
import { withTimes } from './selection';
import type { PlainTime, SelectionValue, TimeOptions } from './types';

/** One field of the `time` option, or `undefined` when the host did not set it. */
export function timeOption<K extends keyof TimeOptions>(
  options: TimeOptions | null | undefined,
  key: K,
): TimeOptions[K] | undefined {
  if (typeof options !== 'object' || options === null) return undefined;
  return fromObjectPrototype(options, key) ? undefined : options[key];
}

/**
 * The `times` a selection carries itself. Most selections carry none, and a plain
 * read would then be answered by whatever a polluted `Object.prototype` holds.
 */
export function ownTimes(value: SelectionValue): SelectionValue['times'] {
  return fromObjectPrototype(value, 'times') ? undefined : value.times;
}

/** Keeps a time inside `minTime` and `maxTime`. */
export function boundTime(time: PlainTime, options: TimeOptions | null | undefined): PlainTime {
  return clampTime(time, timeOption(options, 'minTime'), timeOption(options, 'maxTime'));
}

function isWholeUpTo(value: unknown, max: number): boolean {
  return Number.isInteger(value) && (value as number) >= 0 && (value as number) <= max;
}

/** Whether every field is a whole number a clock can show. A host without types can pass anything. */
export function isTimeOfDay(time: PlainTime): boolean {
  return isWholeUpTo(time.hour, 23) && isWholeUpTo(time.minute, 59) && isWholeUpTo(time.second, 59);
}

/**
 * The time a picked date gets when it has none, kept inside `minTime` and `maxTime`.
 * A host without types may leave out the minute and the second, which then count as 0.
 * A default that is not a time of day is ignored.
 */
export function defaultTime(
  options: TimeOptions | null | undefined,
  key: 'defaultStartTime' | 'defaultEndTime',
): PlainTime | null {
  const time = timeOption(options, key);
  if (typeof time !== 'object' || time === null) return null;
  const read = (part: keyof PlainTime): number | undefined =>
    fromObjectPrototype(time, part) ? undefined : time[part];
  const picked: PlainTime = {
    hour: read('hour') ?? Number.NaN,
    minute: read('minute') ?? 0,
    second: read('second') ?? 0,
  };
  return isTimeOfDay(picked) ? boundTime(picked, options) : null;
}

/**
 * The value Cancel hands to `setValue`. `setValue` keeps the current times when the
 * value it gets carries none. A value from before any time was chosen therefore has to
 * say that it has no times, or Cancel would keep the ones chosen since.
 */
export function valueToRestore(
  value: SelectionValue,
  current: SelectionValue,
  options: TimeOptions | null | undefined,
): SelectionValue {
  if (ownTimes(value)) return value;
  const hasTimes = timeOption(options, 'enabled') === true || ownTimes(current) !== undefined;
  return hasTimes ? withTimes(value, { start: null, end: null }) : value;
}
