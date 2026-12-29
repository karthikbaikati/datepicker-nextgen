/**
 * The `time` option and the times a selection carries.
 *
 * The engine, both time rows and Cancel use these functions, so they agree. The React
 * components read single fields of the option with `ownField`, which follows the same rule
 * as `timeOption`: every field is read from the object the host passed. A field the host
 * left out reads as unset, also on a page where another script has polluted
 * `Object.prototype`.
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

/**
 * `time` with 0 for a minute or a second that a host without types left out. A time that
 * has all its fields comes back as it is.
 */
export function completeTime(time: PlainTime): PlainTime {
  const read = (part: keyof PlainTime): number | undefined =>
    fromObjectPrototype(time, part) ? undefined : time[part];
  const hour = read('hour') ?? Number.NaN;
  const minute = read('minute') ?? 0;
  const second = read('second') ?? 0;
  const isComplete = hour === time.hour && minute === time.minute && second === time.second;
  return isComplete ? time : { hour, minute, second };
}

/** Keeps a time inside `minTime` and `maxTime`. One that is inside comes back as it is. */
export function boundTime(time: PlainTime, options: TimeOptions | null | undefined): PlainTime {
  const min = timeOption(options, 'minTime');
  const max = timeOption(options, 'maxTime');
  return clampTime(completeTime(time), min && completeTime(min), max && completeTime(max));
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
 * A default that is not a time of day is ignored.
 */
export function defaultTime(
  options: TimeOptions | null | undefined,
  key: 'defaultStartTime' | 'defaultEndTime',
): PlainTime | null {
  const time = timeOption(options, key);
  if (typeof time !== 'object' || time === null) return null;
  const complete = completeTime(time);
  return isTimeOfDay(complete) ? boundTime(complete, options) : null;
}

/**
 * The value to hand to `setValue` so that the picker goes back to `value`. `setValue`
 * keeps the times the picker holds when the value it gets carries none. A value from
 * before any time was chosen therefore has to say that it has no times. `current` does not
 * show a time that a controlled host has not passed back, so with the time selection on
 * the value always says it.
 */
export function valueToRestore(
  value: SelectionValue,
  current: SelectionValue,
  options: TimeOptions | null | undefined,
): SelectionValue {
  if (ownTimes(value)) return value;
  const mayHoldTimes = ownTimes(current) !== undefined || timeOption(options, 'enabled') === true;
  return mayHoldTimes ? withTimes(value, { start: null, end: null }) : value;
}
