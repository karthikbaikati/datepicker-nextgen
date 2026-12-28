/**
 * The constraint engine — the correctness heart of the library.
 *
 * Every convenience option a consumer can pass (`disablePast`, `disableWeekends`,
 * arrays of dates, arrays of ranges, predicates, …) is normalized **once** by
 * {@link resolveConstraints} into a small set of fast predicates. Everything after
 * that runs in the render hot path: {@link evaluateDate} is called for every visible
 * cell on every render, so it allocates nothing for the common answers — the
 * `DayEvaluation` objects it returns are shared frozen constants.
 *
 * Nothing here constructs a `Date`; all arithmetic goes through `plain-date`.
 */
import { MAX_YEAR, MIN_YEAR, clampYear, reportHostError } from './intl';
import {
  addDays,
  clampDate,
  diffInDays,
  fromEpochDay,
  fromObjectPrototype,
  getWeekday,
  isAfter,
  isBefore,
  isSameOrBefore,
  maxOf,
  minOf,
  normalizeRange,
  subDays,
  toEpochDay,
  toISODate,
  toPlainDate,
} from './plain-date';
import type {
  ActiveField,
  CompleteDateRange,
  ConstraintContext,
  DateConstraints,
  DateInput,
  DateRange,
  DateRangeInput,
  DayEvaluation,
  DisabledReason,
  PlainDate,
  RangeSemantics,
  SelectionMode,
  SelectionValue,
} from './types';

/* -------------------------------------------------------------------------- */
/*                                Public shape                                */
/* -------------------------------------------------------------------------- */

export interface ResolvedConstraints {
  minDate: PlainDate | null;
  maxDate: PlainDate | null;
  /** Blocklist ∪ disabled weekdays ∪ past/future window. Bounds are *not* included. */
  isDisabled: (date: PlainDate) => boolean;
  /** Allowlist membership — always `true` when no allowlist is configured. */
  isAllowed: (date: PlainDate) => boolean;
  blockedRanges: readonly CompleteDateRange[];
  disabledDaysOfWeek: readonly number[];
  minNights: number | null;
  maxNights: number | null;
  minSelections: number | null;
  maxSelections: number | null;
  rollingSelection: boolean;
  preventCrossingBlocked: boolean;
  /**
   * The user's `isDateUnavailable` escape hatch, evaluated last.
   * Returning `true` marks the day unavailable; returning a {@link DayEvaluation}
   * is honoured literally (its `selectable` flag decides, its `reason`/`message` win).
   * Any other truthy result marks the day unavailable too.
   */
  custom?: (date: PlainDate, ctx: ConstraintContext) => boolean | DayEvaluation;
  rangeSemantics: RangeSemantics;
}

/** Max days {@link findSelectable} / {@link nextBlockedAfter} will walk before giving up. */
const DEFAULT_WALK = 366;

/**
 * The longest stretch any walker here probes one day at a time, and so the longest
 * range the crossing check can vouch for. A range value arrives from host data with
 * nothing limiting how far apart its ends are, and the check repeats on every
 * snapshot. Ten thousand days is about 27 years, which is past any real stay. It is
 * the cap `eachDayOfInterval` already applies.
 */
export const MAX_SPAN_DAYS = 10_000;

/** The representable span as epoch days — spans are clipped to it, so no stored range can leave it. */
const LOWEST_DAY = toEpochDay({ year: MIN_YEAR, month: 1, day: 1 });
const HIGHEST_DAY = toEpochDay({ year: MAX_YEAR, month: 12, day: 31 });

/* -------------------------------------------------------------------------- */
/*                            Shared evaluations                              */
/* -------------------------------------------------------------------------- */

function evaluation(reason: DisabledReason, message: string): DayEvaluation {
  return Object.freeze({ selectable: false, reason, message });
}

const SELECTABLE: DayEvaluation = Object.freeze({ selectable: true });
const EVAL_BEFORE_MIN = evaluation('before-min', 'Before the earliest available date');
const EVAL_AFTER_MAX = evaluation('after-max', 'After the latest available date');
const EVAL_NOT_ALLOWED = evaluation('not-in-allowlist', 'Not available');
const EVAL_DISABLED_WEEKDAY = evaluation('disabled-weekday', 'Not available on this day');
const EVAL_BLOCKED_RANGE = evaluation('blocked-range', 'Not available');
const EVAL_DISABLED_DATE = evaluation('disabled-date', 'Not available');
const EVAL_CROSSES_BLOCKED = evaluation('crosses-blocked', 'Includes unavailable dates');
const EVAL_MAX_SPAN = evaluation('max-span', 'Range is too long');
const EVAL_MAX_SELECTIONS = evaluation('max-selections', 'Too many dates selected');
const EVAL_CUSTOM = evaluation('custom', 'Not available');

const EMPTY_NUMBERS: readonly number[] = Object.freeze([]);
const EMPTY_RANGES: readonly CompleteDateRange[] = Object.freeze([]);
const EMPTY_SPANS: readonly number[] = Object.freeze([]);

const NEVER = (): boolean => false;
const ALWAYS = (): boolean => true;

function stayMessage(
  kind: 'Minimum' | 'Maximum',
  count: number,
  semantics: RangeSemantics,
): string {
  const unit = semantics === 'nights' ? 'night' : 'day';
  return `${kind} stay is ${count} ${unit}${count === 1 ? '' : 's'}`;
}

/* -------------------------------------------------------------------------- */
/*                              ISO key memoing                               */
/* -------------------------------------------------------------------------- */

let keyYear = Number.NaN;
let keyMonth = Number.NaN;
let keyDay = Number.NaN;
let keyValue = '';

/**
 * `toISODate` allocates a string; a day is frequently probed twice in a row
 * (blocklist then allowlist), so remember the last one.
 */
function isoKey(date: PlainDate): string {
  if (date.year === keyYear && date.month === keyMonth && date.day === keyDay) return keyValue;
  keyValue = toISODate(date);
  keyYear = date.year;
  keyMonth = date.month;
  keyDay = date.day;
  return keyValue;
}

/* -------------------------------------------------------------------------- */
/*                          Span (interval) matching                          */
/* -------------------------------------------------------------------------- */

/**
 * Ranges are stored as a flat, sorted, merged `[lo, hi, lo, hi, …]` array of
 * inclusive epoch days so membership is a branch-free binary search with no
 * per-lookup allocation — a blocklist of a thousand booked spans stays O(log n).
 */
function mergeSpans(pairs: [number, number][]): readonly number[] {
  // Sort before reading the first pair. The first one listed is not always the earliest.
  pairs.sort((a, b) => a[0] - b[0]);
  const first = pairs[0];
  if (!first) return EMPTY_SPANS;
  const out: number[] = [];
  let lo = first[0];
  let hi = first[1];
  for (let index = 1; index < pairs.length; index += 1) {
    const pair = pairs[index];
    if (!pair) continue;
    // `<= hi + 1` also merges spans that merely touch, which keeps the list minimal.
    if (pair[0] <= hi + 1) {
      if (pair[1] > hi) hi = pair[1];
    } else {
      out.push(lo, hi);
      lo = pair[0];
      hi = pair[1];
    }
  }
  out.push(lo, hi);
  return out;
}

function spansContain(spans: readonly number[], day: number): boolean {
  let low = 0;
  let high = spans.length / 2 - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const lo = spans[mid * 2];
    const hi = spans[mid * 2 + 1];
    if (lo === undefined || hi === undefined) return false;
    if (day < lo) high = mid - 1;
    else if (day > hi) low = mid + 1;
    else return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/*                              Option parsing                                */
/* -------------------------------------------------------------------------- */

/**
 * `key in value`, unless the value does not carry the key itself and a polluted
 * `Object.prototype` does. Without this a planted `start` or `end` would turn every
 * plain date in a list into a range.
 */
function hasRangeKey(value: object, key: 'start' | 'end'): boolean {
  return key in value && !fromObjectPrototype(value, key);
}

/** Range objects are detected structurally — by the presence of a `start`/`end` key. */
function isRangeInput(value: unknown): value is DateRangeInput {
  return (
    typeof value === 'object' &&
    value !== null &&
    !(value instanceof Date) &&
    (hasRangeKey(value, 'start') || hasRangeKey(value, 'end'))
  );
}

/**
 * One end of a range object. An end the object does not carry itself, and that a
 * polluted `Object.prototype` supplies, reads as missing.
 */
function rangeEdge(input: object, key: 'start' | 'end'): DateInput {
  return fromObjectPrototype(input, key) ? null : (input as Partial<DateRangeInput>)[key];
}

/**
 * A one-sided range (`{ start: X }`) is treated as the single day `X` rather than an
 * open-ended span — silently blocking every day to the horizon is never what a
 * half-filled object meant.
 */
function toSpan(input: unknown): [number, number] | null {
  // Host data can hold a null or a primitive where a range object belongs.
  if (typeof input !== 'object' || input === null) return null;
  const start = toPlainDate(rangeEdge(input, 'start'));
  const end = toPlainDate(rangeEdge(input, 'end'));
  if (!start && !end) return null;
  const a = toEpochDay(start ?? (end as PlainDate));
  const b = toEpochDay(end ?? (start as PlainDate));
  const lo = a <= b ? a : b;
  const hi = a <= b ? b : a;
  if (hi < LOWEST_DAY || lo > HIGHEST_DAY) return null;
  return [Math.max(lo, LOWEST_DAY), Math.min(hi, HIGHEST_DAY)];
}

function toCompleteRange(input: unknown): CompleteDateRange | null {
  const span = toSpan(input);
  if (!span) return null;
  return { start: fromEpochDay(span[0]), end: fromEpochDay(span[1]) };
}

interface CompiledList {
  /** `false` when the option was absent — an *empty* array is a configured, empty list. */
  readonly configured: boolean;
  /** `true` when the compiled list can never match, so callers can skip it entirely. */
  readonly never: boolean;
  readonly test: (date: PlainDate) => boolean;
}

const NOT_CONFIGURED: CompiledList = { configured: false, never: true, test: NEVER };

/**
 * Normalizes a date list into a single predicate: individual dates become a `Set`
 * of ISO keys, `{start,end}` objects become merged epoch-day spans, and a mixed
 * array yields both. A predicate is wrapped, so a throw from host code cannot escape
 * the render hot path. `onThrow` is the answer the list gives in its place.
 */
function compileList(
  input: DateInput[] | DateRangeInput[] | ((date: PlainDate) => boolean) | undefined,
  member: 'disabledDates' | 'enabledDates',
  onThrow: boolean,
): CompiledList {
  if (input == null) return NOT_CONFIGURED;
  if (typeof input === 'function') {
    const predicate = input;
    return {
      configured: true,
      never: false,
      test: (date) => {
        try {
          return !!predicate(date);
        } catch (error) {
          // Fail closed. A rule that cannot run cannot vouch for the day.
          reportHostError(member, error, predicate);
          return onThrow;
        }
      },
    };
  }
  if (!Array.isArray(input)) return NOT_CONFIGURED;

  const keys = new Set<string>();
  const pairs: [number, number][] = [];
  for (const entry of input as readonly unknown[]) {
    if (isRangeInput(entry)) {
      const span = toSpan(entry);
      if (span) pairs.push(span);
    } else {
      const date = toPlainDate(entry as DateInput);
      if (date) keys.add(toISODate(date));
    }
  }
  const spans = mergeSpans(pairs);

  if (keys.size === 0 && spans.length === 0) return { configured: true, never: true, test: NEVER };
  if (spans.length === 0)
    return { configured: true, never: false, test: (date) => keys.has(isoKey(date)) };
  if (keys.size === 0) {
    return {
      configured: true,
      never: false,
      test: (date) => spansContain(spans, toEpochDay(date)),
    };
  }
  return {
    configured: true,
    never: false,
    test: (date) => keys.has(isoKey(date)) || spansContain(spans, toEpochDay(date)),
  };
}

function weekdayMask(days: readonly number[] | undefined, includeWeekends: boolean): number {
  let mask = includeWeekends ? (1 << 0) | (1 << 6) : 0;
  // Only a real array can be walked. A number or a plain object here is host data
  // in the wrong shape, and it is ignored.
  if (Array.isArray(days)) {
    for (const day of days as readonly unknown[]) {
      if (typeof day !== 'number' || !Number.isFinite(day)) continue;
      const normalized = ((Math.trunc(day) % 7) + 7) % 7;
      mask |= 1 << normalized;
    }
  }
  return mask;
}

function maskToDays(mask: number): readonly number[] {
  if (mask === 0) return EMPTY_NUMBERS;
  const out: number[] = [];
  for (let weekday = 0; weekday < 7; weekday += 1) {
    if ((mask & (1 << weekday)) !== 0) out.push(weekday);
  }
  return out;
}

/** `undefined`/invalid → `null`; anything else is coerced to a non-negative integer. */
function positiveInt(value: number | undefined): number | null {
  if (value == null || !Number.isFinite(value)) return null;
  return Math.max(0, Math.trunc(value));
}

/* -------------------------------------------------------------------------- */
/*                          Internals (fast lookups)                          */
/* -------------------------------------------------------------------------- */

interface Internals {
  readonly dowMask: number;
  readonly isBlockedRange: (date: PlainDate) => boolean;
  /** Blocklist ∪ past/future window — everything `isDisabled` covers except weekdays/blocked ranges. */
  readonly isBlocklisted: (date: PlainDate) => boolean;
  /** `false` when nothing except `minDate`/`maxDate` can reject a day — lets the walkers skip entirely. */
  readonly hasDayRules: boolean;
  /**
   * Pre-built so the hot path never formats a message. Unread when the matching
   * bound is `null`, since `evaluateSpan` checks the bound before reaching for it.
   */
  readonly minNightsEval: DayEvaluation;
  readonly maxNightsEval: DayEvaluation;
}

const INTERNALS = new WeakMap<ResolvedConstraints, Internals>();

/**
 * Rebuilds the fast lookups for a `ResolvedConstraints` this module did not create
 * (hand-written objects, structured clones). Conservative: it cannot tell whether the
 * supplied predicates are trivial, so it assumes they can reject.
 */
function deriveInternals(c: ResolvedConstraints): Internals {
  const pairs: [number, number][] = [];
  for (const range of c.blockedRanges) {
    const span = toSpan(range);
    if (span) pairs.push(span);
  }
  const spans = mergeSpans(pairs);
  return {
    dowMask: weekdayMask(c.disabledDaysOfWeek, false),
    isBlockedRange: spans.length === 0 ? NEVER : (date) => spansContain(spans, toEpochDay(date)),
    // A superset (it also covers weekdays and blocked ranges), which is harmless:
    // evaluateBase checks those first, so the reported reason stays correct.
    isBlocklisted: c.isDisabled,
    hasDayRules: true,
    minNightsEval:
      c.minNights === null
        ? EVAL_CUSTOM
        : evaluation('min-nights', stayMessage('Minimum', c.minNights, c.rangeSemantics)),
    maxNightsEval:
      c.maxNights === null
        ? EVAL_CUSTOM
        : evaluation('max-nights', stayMessage('Maximum', c.maxNights, c.rangeSemantics)),
  };
}

function internalsFor(c: ResolvedConstraints): Internals {
  let internals = INTERNALS.get(c);
  if (!internals) {
    internals = deriveInternals(c);
    INTERNALS.set(c, internals);
  }
  return internals;
}

/* -------------------------------------------------------------------------- */
/*                             resolveConstraints                             */
/* -------------------------------------------------------------------------- */

/**
 * Compiles user-facing options into render-hot-path predicates. Call it once per
 * options change, never per cell.
 *
 * `disablePast`/`disableFuture` are resolved against the supplied `today` (never
 * `new Date()`, so tests and server rendering stay deterministic) and are inclusive:
 * today itself remains selectable. Both fold into `minDate`/`maxDate` so every walker
 * can early-exit on a numeric bound instead of probing predicates.
 */
export function resolveConstraints(
  input: DateConstraints & { rangeSemantics?: RangeSemantics },
  today: PlainDate,
): ResolvedConstraints {
  // Every option is read from a copy that has no prototype. A key the host never
  // set must read as absent, not as whatever a polluted `Object.prototype` holds.
  const options = Object.assign(Object.create(null) as typeof input, input);
  const rangeSemantics: RangeSemantics = options.rangeSemantics === 'days' ? 'days' : 'nights';

  const rawMin = toPlainDate(options.minDate);
  const rawMax = toPlainDate(options.maxDate);
  let minDate = rawMin ? clampYear(rawMin) : null;
  let maxDate = rawMax ? clampYear(rawMax) : null;
  const pastCutoff = options.disablePast ? today : null;
  const futureCutoff = options.disableFuture ? today : null;
  if (pastCutoff) minDate = maxOf(minDate, pastCutoff);
  if (futureCutoff) maxDate = minOf(maxDate, futureCutoff);

  const dowMask = weekdayMask(options.disabledDaysOfWeek, options.disableWeekends === true);

  const blockedPairs: [number, number][] = [];
  const blockedRanges: CompleteDateRange[] = [];
  // Anything but an array is host data in the wrong shape and is ignored, the way
  // `disabledDates` ignores it. `toSpan` checks the entries one by one.
  if (Array.isArray(options.blockedRanges)) {
    for (const entry of options.blockedRanges as readonly unknown[]) {
      const range = toCompleteRange(entry);
      if (!range) continue;
      blockedRanges.push(range);
      blockedPairs.push([toEpochDay(range.start), toEpochDay(range.end)]);
    }
    blockedRanges.sort((a, b) => toEpochDay(a.start) - toEpochDay(b.start));
  }
  const blockedSpans = mergeSpans(blockedPairs);
  const isBlockedRange =
    blockedSpans.length === 0
      ? NEVER
      : (date: PlainDate) => spansContain(blockedSpans, toEpochDay(date));

  // A throwing blocklist disables the day and a throwing allowlist does not allow it.
  const blocklist = compileList(options.disabledDates, 'disabledDates', true);
  const allowlist = compileList(options.enabledDates, 'enabledDates', false);

  const isBlocklisted: (date: PlainDate) => boolean =
    pastCutoff || futureCutoff
      ? (date) =>
          (pastCutoff !== null && isBefore(date, pastCutoff)) ||
          (futureCutoff !== null && isAfter(date, futureCutoff)) ||
          blocklist.test(date)
      : blocklist.test;

  const isDisabled = (date: PlainDate): boolean => {
    if (dowMask !== 0 && (dowMask & (1 << getWeekday(date))) !== 0) return true;
    if (isBlockedRange(date)) return true;
    return isBlocklisted(date);
  };

  const isAllowed: (date: PlainDate) => boolean = allowlist.configured ? allowlist.test : ALWAYS;

  const minNights = positiveInt(options.minNights);
  const maxNights = positiveInt(options.maxNights);

  const resolved: ResolvedConstraints = {
    minDate,
    maxDate,
    isDisabled,
    isAllowed,
    blockedRanges: blockedRanges.length === 0 ? EMPTY_RANGES : blockedRanges,
    disabledDaysOfWeek: maskToDays(dowMask),
    minNights,
    maxNights,
    minSelections: positiveInt(options.minSelections),
    maxSelections: positiveInt(options.maxSelections),
    rollingSelection: options.rollingSelection === true,
    preventCrossingBlocked: options.preventCrossingBlocked !== false,
    custom: typeof options.isDateUnavailable === 'function' ? options.isDateUnavailable : undefined,
    rangeSemantics,
  };

  INTERNALS.set(resolved, {
    dowMask,
    isBlockedRange,
    isBlocklisted,
    // An empty `disabledDates: []` (a list that has not loaded yet) must not force the
    // walkers onto their slow path; an empty *allowlist* still rejects every day.
    hasDayRules:
      dowMask !== 0 ||
      blockedSpans.length > 0 ||
      (blocklist.configured && !blocklist.never) ||
      allowlist.configured,
    minNightsEval:
      minNights === null
        ? EVAL_CUSTOM
        : evaluation('min-nights', stayMessage('Minimum', minNights, rangeSemantics)),
    maxNightsEval:
      maxNights === null
        ? EVAL_CUSTOM
        : evaluation('max-nights', stayMessage('Maximum', maxNights, rangeSemantics)),
  });

  return resolved;
}

/** Permissive default used before any options are resolved. Selects everything. */
export const alwaysSelectable: ResolvedConstraints = Object.freeze({
  minDate: null,
  maxDate: null,
  isDisabled: NEVER,
  isAllowed: ALWAYS,
  blockedRanges: EMPTY_RANGES,
  disabledDaysOfWeek: EMPTY_NUMBERS,
  minNights: null,
  maxNights: null,
  minSelections: null,
  maxSelections: null,
  rollingSelection: false,
  preventCrossingBlocked: true,
  // An own key, so the lookup can never fall through to a polluted `Object.prototype`.
  custom: undefined,
  rangeSemantics: 'nights',
});

INTERNALS.set(alwaysSelectable, {
  dowMask: 0,
  isBlockedRange: NEVER,
  isBlocklisted: NEVER,
  hasDayRules: false,
  minNightsEval: EVAL_CUSTOM,
  maxNightsEval: EVAL_CUSTOM,
});

/* -------------------------------------------------------------------------- */
/*                                Evaluation                                  */
/* -------------------------------------------------------------------------- */

const RANGE_MODES: readonly SelectionMode[] = ['range', 'week', 'month', 'quarter', 'year'];

function isRangeLikeMode(mode: SelectionMode): boolean {
  return RANGE_MODES.indexOf(mode) !== -1;
}

function spanOf(start: PlainDate, end: PlainDate, semantics: RangeSemantics): number {
  const nights = diffInDays(start, end);
  return semantics === 'days' ? nights + 1 : nights;
}

/** Day rules only — bounds, allowlist, weekday, blocked ranges, blocklist. `null` = passes. */
function evaluateBase(date: PlainDate, c: ResolvedConstraints, i: Internals): DayEvaluation | null {
  const { minDate, maxDate } = c;
  if (minDate && isBefore(date, minDate)) return EVAL_BEFORE_MIN;
  if (maxDate && isAfter(date, maxDate)) return EVAL_AFTER_MAX;
  if (!c.isAllowed(date)) return EVAL_NOT_ALLOWED;
  if (i.dowMask !== 0 && (i.dowMask & (1 << getWeekday(date))) !== 0) return EVAL_DISABLED_WEEKDAY;
  if (i.isBlockedRange(date)) return EVAL_BLOCKED_RANGE;
  if (i.isBlocklisted(date)) return EVAL_DISABLED_DATE;
  return null;
}

/** Same as {@link evaluateBase} minus the bounds — the walkers handle those numerically. */
function isDayRuleBlocked(date: PlainDate, c: ResolvedConstraints, i: Internals): boolean {
  if (!c.isAllowed(date)) return true;
  if (i.dowMask !== 0 && (i.dowMask & (1 << getWeekday(date))) !== 0) return true;
  return i.isBlockedRange(date) || i.isBlocklisted(date);
}

function evaluateCustom(
  date: PlainDate,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
): DayEvaluation | null {
  const custom = c.custom;
  if (!custom) return null;
  try {
    const result = custom(date, ctx);
    if (result == null) return null;
    // Any truthy answer blocks the day, the way a `disabledDates` predicate reads.
    // A count or a booking id from untyped data must not pass as available.
    if (typeof result !== 'object') return result ? EVAL_CUSTOM : null;
    // A field counts only when the answer supplies it. A polluted
    // `Object.prototype.selectable` must not open every day the rule blocks.
    const selectable = fromObjectPrototype(result, 'selectable') ? undefined : result.selectable;
    const reason = fromObjectPrototype(result, 'reason') ? undefined : result.reason;
    const ownMessage = fromObjectPrototype(result, 'message') ? undefined : result.message;
    // The message is joined into the label of the day and written as text. One that is
    // not a string cannot be shown, so it reads as absent.
    const message = typeof ownMessage === 'string' ? ownMessage : undefined;
    if (selectable) return null;
    // The host object goes back as it is only when it says `selectable: false`
    // itself. Callers read that field again, and a missing one can be planted.
    if (selectable === false && reason && message) return result;
    return {
      selectable: false,
      reason: reason ?? 'custom',
      message: message ?? EVAL_CUSTOM.message,
    };
  } catch (error) {
    // Fail closed: a rule that cannot run cannot vouch for the day, and an
    // availability check that is down must not let bookings through.
    reportHostError('isDateUnavailable', error, custom);
    return EVAL_CUSTOM;
  }
}

/**
 * The context of the pick that sets one end of a range. A start is picked with no
 * anchor. An end is picked against the start, which is its anchor.
 *
 * The context the engine holds describes the next pick. Once a range is complete it
 * names the start again, so a host rule that treats check-in and check-out days
 * differently would read the stored end as a check-in. The ends of a stored range
 * are put to the host rule under this context instead.
 */
function pickContext(
  ctx: ConstraintContext,
  field: ActiveField,
  anchor: PlainDate | null,
): ConstraintContext {
  return { ...ctx, activeField: field, anchor };
}

/**
 * The rules that only exist relative to a pending anchor: minimum/maximum stay and
 * "don't book across someone else's booking".
 *
 * The span is measured in whichever direction it actually runs, so a reverse pick
 * (`allowReverseRange`) is judged on the range it will become, not on a negative length.
 */
function evaluateSpan(
  anchor: PlainDate,
  candidate: PlainDate,
  c: ResolvedConstraints,
  i: Internals,
): DayEvaluation | null {
  const forward = !isBefore(candidate, anchor);
  const lo = forward ? anchor : candidate;
  const hi = forward ? candidate : anchor;
  const nights = diffInDays(lo, hi);

  if (c.minNights !== null || c.maxNights !== null) {
    const span = c.rangeSemantics === 'days' ? nights + 1 : nights;
    if (c.minNights !== null && span < c.minNights) return i.minNightsEval;
    if (c.maxNights !== null && span > c.maxNights) return i.maxNightsEval;
  }

  // Only the days *strictly* between the two ends can be "crossed"; a blocked
  // endpoint is already reported by the base rules with its own reason.
  if (c.preventCrossingBlocked && i.hasDayRules && nights > 1) {
    // Fail closed before walking. A span this long cannot be checked day by day
    // without stalling the page, and a span nobody checked must not pass as clear.
    if (nights > MAX_SPAN_DAYS) return EVAL_MAX_SPAN;
    if (nextBlockedAfter(lo, c, nights - 1)) return EVAL_CROSSES_BLOCKED;
  }
  return null;
}

/**
 * Full evaluation of one day, including the range-relative rules. Called for every
 * rendered cell — the returned objects are shared constants, so a full month costs
 * zero allocations.
 *
 * Check order (first failure wins): `before-min`, `after-max`, `not-in-allowlist`,
 * `disabled-weekday`, `blocked-range`, `disabled-date`, `min-nights`, `max-nights`,
 * `max-span`, `crosses-blocked`, `custom`.
 *
 * `max-span` is the answer for a span longer than {@link MAX_SPAN_DAYS} whose days
 * would have to be probed for the crossing check. It is refused without being walked.
 */
export function evaluateDate(
  date: PlainDate,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
): DayEvaluation {
  const internals = internalsFor(c);
  const base = evaluateBase(date, c, internals);
  if (base) return base;

  const anchor = ctx.anchor;
  if (anchor && ctx.activeField === 'end' && isRangeLikeMode(ctx.mode)) {
    const span = evaluateSpan(anchor, date, c, internals);
    if (span) return span;
  }

  return evaluateCustom(date, c, ctx) ?? SELECTABLE;
}

/** Cheap boolean form of {@link evaluateDate}. */
export function isSelectable(
  date: PlainDate,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
): boolean {
  return evaluateDate(date, c, ctx).selectable === true;
}

/**
 * Validates a whole range: both ends must be selectable days, the length must satisfy
 * the stay bounds and — when `preventCrossingBlocked` is on — nothing unavailable may
 * sit inside it. An incomplete range has nothing to validate yet and passes.
 *
 * `isDateUnavailable` is asked about both ends under `ctx` as it is given. The engine
 * judges the range it stores by role instead. See {@link evaluateSelection}.
 */
export function evaluateRange(
  range: DateRange,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
): DayEvaluation {
  return judgeRange(range, c, ctx, false);
}

/**
 * Both ends of a range, then its span. The first failure wins: the start by the day
 * rules and the host rule, the end by the same two, then the span rules.
 *
 * `byRole` decides the context the host rule is asked under. When it is off, both
 * ends are asked under `ctx` as it is. When it is on, the start is asked as a start
 * pick and the end as an end pick with the start as its anchor.
 */
function judgeRange(
  range: DateRange,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
  byRole: boolean,
): DayEvaluation {
  const { start, end } = normalizeRange(range);
  if (!start || !end) return SELECTABLE;

  // Only the host rule reads the context. Without one, nothing is built here: a
  // range is judged on every snapshot rebuild.
  const split = byRole && c.custom !== undefined;
  const startCtx = split ? pickContext(ctx, 'start', null) : ctx;
  const endCtx = split ? pickContext(ctx, 'end', start) : ctx;

  const internals = internalsFor(c);
  const startEval = evaluateBase(start, c, internals) ?? evaluateCustom(start, c, startCtx);
  if (startEval) return startEval;
  const endEval = evaluateBase(end, c, internals) ?? evaluateCustom(end, c, endCtx);
  if (endEval) return endEval;

  return evaluateSpan(start, end, c, internals) ?? SELECTABLE;
}

/**
 * The span rules alone for a complete range: stay length and crossing. `null` means
 * the span is allowed, or the range has only one end so far.
 *
 * The engine runs this on the range a pick is about to produce. The picked day has
 * passed the day rules by then, and the other end was accepted under the context of
 * its own pick. Asking either of them again under this pick's context could reject a
 * valid range, for example with a host rule that treats check-in and check-out days
 * differently.
 */
export function evaluateRangeSpan(range: DateRange, c: ResolvedConstraints): DayEvaluation | null {
  const { start, end } = normalizeRange(range);
  return start && end ? evaluateSpan(start, end, c, internalsFor(c)) : null;
}

/**
 * Verdict on a whole selection in any mode. It exists for values that did not come
 * through a pick, such as `value`, `defaultValue` and `setValue`. Returns the first
 * failure, or `null` when the selection is valid.
 *
 * A complete range answers to the rules of {@link evaluateRange}, in the same order.
 * In `range` mode the host rule is asked about each end in its own role: the start as
 * a start pick with no anchor, and the end as an end pick with the start as its
 * anchor. The `activeField` and `anchor` of `ctx` are not read for it, so the verdict
 * on a stored range does not change when the active field does.
 *
 * In the unit modes one pick sets both ends, and it is judged under one context. A
 * complete range there is asked about under `ctx` as it is given.
 *
 * A range with one end answers to the day rules for that end. The span rules need
 * both ends, so a half-picked range is never reported as too short. A date list
 * fails on its first unavailable date, then on its count against `maxSelections` in
 * `multiple` mode.
 */
export function evaluateSelection(
  value: SelectionValue,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
): DayEvaluation | null {
  if (isRangeLikeMode(ctx.mode)) {
    const { start, end } = value.range;
    if (start && end) {
      const verdict = judgeRange(value.range, c, ctx, ctx.mode === 'range');
      return verdict.selectable ? null : verdict;
    }
    const lone = start ?? end;
    if (!lone) return null;
    // Judge a lone end as the pick that would set it. The live context of a pending
    // start already names `end` as the active field, and a host rule keyed on the
    // field would read the start as a check-out.
    const loneCtx = pickContext(ctx, start ? 'start' : 'end', null);
    return evaluateBase(lone, c, internalsFor(c)) ?? evaluateCustom(lone, c, loneCtx);
  }

  const internals = internalsFor(c);
  for (const date of value.dates) {
    const verdict = evaluateBase(date, c, internals) ?? evaluateCustom(date, c, ctx);
    if (verdict) return verdict;
  }
  const max = c.maxSelections;
  if (ctx.mode === 'multiple' && max !== null && value.dates.length > max) {
    return EVAL_MAX_SELECTIONS;
  }
  return null;
}

/**
 * Nearest selectable date walking `direction`. When `from` sits outside the bounds the
 * walk starts at the bound itself, so a focus landing far outside the allowed window
 * still finds the first real candidate instead of exhausting the step budget.
 */
export function findSelectable(
  from: PlainDate,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
  direction: 1 | -1,
): PlainDate | null {
  const step = direction < 0 ? -1 : 1;
  let cursor = from;
  if (step === 1 && c.minDate && isBefore(cursor, c.minDate)) cursor = c.minDate;
  if (step === -1 && c.maxDate && isAfter(cursor, c.maxDate)) cursor = c.maxDate;

  for (let taken = 0; taken <= DEFAULT_WALK; taken += 1) {
    if (step === 1 && c.maxDate && isAfter(cursor, c.maxDate)) return null;
    if (step === -1 && c.minDate && isBefore(cursor, c.minDate)) return null;
    if (isSelectable(cursor, c, ctx)) return cursor;
    cursor = addDays(cursor, step);
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*                              Blocked walkers                               */
/* -------------------------------------------------------------------------- */

/**
 * First unavailable date strictly after `from`, within `limit` days — this is what caps
 * a hover preview so the highlighted range never runs through an unavailable night.
 *
 * Only the base day rules are considered (never `minNights`/`maxNights`, which are
 * properties of the span rather than of a day, and never `custom`, which needs a
 * `ConstraintContext` describing a *pick* — put predicate blocklists in `disabledDates`
 * so preview capping can see them).
 *
 * When a day rule has to be probed, at most {@link MAX_SPAN_DAYS} days are walked
 * whatever the `limit`. A limit taken from untrusted input cannot stall the page that
 * way. Past that many days `null` means "not looked at", not "clear".
 */
export function nextBlockedAfter(
  from: PlainDate,
  c: ResolvedConstraints,
  limit: number = DEFAULT_WALK,
): PlainDate | null {
  const steps = Math.trunc(limit);
  if (!Number.isFinite(steps) || steps < 1) return null;

  const internals = internalsFor(c);
  const start = toEpochDay(from);
  const minDay = c.minDate ? toEpochDay(c.minDate) : null;
  const maxDay = c.maxDate ? toEpochDay(c.maxDate) : null;

  // The bounds are the one rule answerable arithmetically: the first out-of-bounds day
  // after `from` is either the very next day (still before `minDate`) or `maxDate + 1`.
  let boundHit: number | null = null;
  if (minDay !== null && start + 1 < minDay) boundHit = start + 1;
  else if (maxDay !== null) boundHit = maxDay >= start ? maxDay + 1 : start + 1;

  if (!internals.hasDayRules) {
    return boundHit !== null && boundHit - start <= steps ? fromEpochDay(boundHit) : null;
  }

  const cap = start + Math.min(steps, MAX_SPAN_DAYS);
  const last = boundHit !== null ? Math.min(cap, boundHit) : cap;
  for (let day = start + 1; day <= last; day += 1) {
    const date = fromEpochDay(day);
    if (day === boundHit || isDayRuleBlocked(date, c, internals)) return date;
  }
  return null;
}

/** Mirror of {@link nextBlockedAfter}, walking backwards. The same cap applies. */
export function previousBlockedBefore(
  from: PlainDate,
  c: ResolvedConstraints,
  limit: number = DEFAULT_WALK,
): PlainDate | null {
  const steps = Math.trunc(limit);
  if (!Number.isFinite(steps) || steps < 1) return null;

  const internals = internalsFor(c);
  const start = toEpochDay(from);
  const minDay = c.minDate ? toEpochDay(c.minDate) : null;
  const maxDay = c.maxDate ? toEpochDay(c.maxDate) : null;

  let boundHit: number | null = null;
  if (maxDay !== null && start - 1 > maxDay) boundHit = start - 1;
  else if (minDay !== null) boundHit = minDay <= start ? minDay - 1 : start - 1;

  if (!internals.hasDayRules) {
    return boundHit !== null && start - boundHit <= steps ? fromEpochDay(boundHit) : null;
  }

  const cap = start - Math.min(steps, MAX_SPAN_DAYS);
  const last = boundHit !== null ? Math.max(cap, boundHit) : cap;
  for (let day = start - 1; day >= last; day -= 1) {
    const date = fromEpochDay(day);
    if (day === boundHit || isDayRuleBlocked(date, c, internals)) return date;
  }
  return null;
}

/* -------------------------------------------------------------------------- */
/*                              clampSelection                                */
/* -------------------------------------------------------------------------- */

function clampDates(
  dates: readonly PlainDate[],
  c: ResolvedConstraints,
  ctx: ConstraintContext,
  i: Internals,
): readonly PlainDate[] {
  const kept: PlainDate[] = [];
  for (const date of dates) {
    if (evaluateBase(date, c, i)) continue;
    if (evaluateCustom(date, c, ctx)) continue;
    kept.push(date);
  }
  const max = c.maxSelections;
  if (max !== null && kept.length > max) {
    // Rolling selections evict the oldest picks; otherwise the earliest ones stand.
    return c.rollingSelection ? kept.slice(kept.length - max) : kept.slice(0, max);
  }
  return kept;
}

/** Pulls `end` back to the last day that keeps the range valid. `null` = unsalvageable. */
function shrinkEnd(
  start: PlainDate,
  end: PlainDate,
  c: ResolvedConstraints,
  i: Internals,
): PlainDate | null {
  if (!i.hasDayRules) return end;
  const span = diffInDays(start, end);
  if (span <= 0) return end;

  if (c.preventCrossingBlocked) {
    // The crossing check refuses any range longer than the cap, so the longest
    // range worth keeping ends at the cap. Only that much is walked.
    const reach = Math.min(span, MAX_SPAN_DAYS);
    const furthest = reach === span ? end : addDays(start, reach);
    const blocked = nextBlockedAfter(start, c, reach);
    return blocked && isSameOrBefore(blocked, furthest) ? subDays(blocked, 1) : furthest;
  }

  // Crossing is explicitly allowed, but the end itself still has to be selectable.
  let cursor = end;
  let taken = 0;
  while (isAfter(cursor, start) && isDayRuleBlocked(cursor, c, i)) {
    // An end with this many unavailable days behind it is given up on. Walking
    // back without limit would stall the page on a far-apart range.
    if (taken === MAX_SPAN_DAYS) return null;
    cursor = subDays(cursor, 1);
    taken += 1;
  }
  return cursor;
}

function clampRange(
  range: DateRange,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
  i: Internals,
  byRole: boolean,
): DateRange | null {
  const normalized = normalizeRange(range);
  const rawStart = normalized.start;
  const rawEnd = normalized.end;
  if (!rawStart && !rawEnd) return null;

  const { minDate: min, maxDate: max } = c;
  if (rawStart && rawEnd) {
    // A span lying wholly outside the window would collapse onto the bound — that is a
    // different selection than the one asked for, so report "impossible" instead.
    if (min && isBefore(rawEnd, min)) return null;
    if (max && isAfter(rawStart, max)) return null;
  }

  const start = rawStart ? clampDate(rawStart, min, max) : null;
  let end = rawEnd ? clampDate(rawEnd, min, max) : null;

  if (start && end) {
    if (c.maxNights !== null) {
      const maxSpanDays = c.rangeSemantics === 'days' ? c.maxNights - 1 : c.maxNights;
      if (maxSpanDays >= 0 && diffInDays(start, end) > maxSpanDays)
        end = addDays(start, maxSpanDays);
    }
    const shrunk = shrinkEnd(start, end, c, i);
    if (!shrunk) return null;
    end = shrunk;
  }

  // By role, each end is put to the host rule as the pick that sets it. A start and
  // a lone end are picked with no anchor. The end of a complete range is picked
  // against its start. Presets are clamped on every snapshot rebuild, so a context
  // is built only when there is a host rule to read it.
  const split = byRole && c.custom !== undefined;
  const anchor = start ?? end;
  const anchorCtx = split ? pickContext(ctx, start ? 'start' : 'end', null) : ctx;
  if (anchor && (evaluateBase(anchor, c, i) || evaluateCustom(anchor, c, anchorCtx))) return null;

  if (start && end) {
    const endCtx = split ? pickContext(ctx, 'end', start) : ctx;
    if (evaluateBase(end, c, i) || evaluateCustom(end, c, endCtx)) return null;
    if (c.minNights !== null && spanOf(start, end, c.rangeSemantics) < c.minNights) return null;
  }
  if (start && end && isAfter(start, end)) return null;

  return { start, end };
}

function sameDates(a: readonly PlainDate[], b: readonly PlainDate[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false;
  }
  return true;
}

function buildValue(
  dates: readonly PlainDate[],
  range: DateRange,
  times: SelectionValue['times'],
): SelectionValue {
  return times ? { dates, range, times } : { dates, range };
}

/**
 * Forces a candidate value inside the constraints — used by presets, which produce
 * "ideal" values ("last 30 days", "1 week") that may not fit the configured window.
 *
 * Range ends are clamped into `[minDate, maxDate]`, a range that would cross an
 * unavailable date is shortened to end the day before it, individual dates that fail
 * the day rules are dropped, and `null` comes back when nothing valid survives.
 * The input is never mutated; an untouched value is returned by reference.
 *
 * `isDateUnavailable` is asked about every date under `ctx` as it is given.
 */
export function clampSelection(
  value: SelectionValue,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
): SelectionValue | null {
  return clampValue(value, c, ctx, false);
}

/**
 * {@link clampSelection} for a value the engine is about to store. In `range` mode the
 * host rule is asked about each end in its own role, as {@link evaluateSelection} asks
 * it. A preset is then offered or refused by the same reading that judges its range
 * once it is stored. The other modes ask under `ctx` as it is given.
 */
export function clampSelectionByRole(
  value: SelectionValue,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
): SelectionValue | null {
  return clampValue(value, c, ctx, ctx.mode === 'range');
}

/** The body of both clamps. `byRole` is passed on to the range clamp. */
function clampValue(
  value: SelectionValue,
  c: ResolvedConstraints,
  ctx: ConstraintContext,
  byRole: boolean,
): SelectionValue | null {
  const internals = internalsFor(c);
  const dates = clampDates(value.dates, c, ctx, internals);
  // Most values carry no times. A plain read would then be answered by whatever a
  // polluted `Object.prototype` holds, and the engine would store and freeze it.
  const times = fromObjectPrototype(value, 'times') ? undefined : value.times;

  if (isRangeLikeMode(ctx.mode)) {
    const range = clampRange(value.range, c, ctx, internals, byRole);
    if (!range || (!range.start && !range.end)) return null;
    if (
      range.start === value.range.start &&
      range.end === value.range.end &&
      sameDates(dates, value.dates)
    ) {
      return value;
    }
    return buildValue(dates, range, times);
  }

  if (dates.length === 0) return null;
  if (sameDates(dates, value.dates)) return value;
  return buildValue(dates, value.range, times);
}
