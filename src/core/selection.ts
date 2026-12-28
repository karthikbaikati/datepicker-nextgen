/**
 * The selection state machine.
 *
 * Every click, Enter press and preset application funnels through
 * {@link applySelection}, a pure reducer: given the current value plus one date,
 * it returns the next value. It deliberately knows nothing about constraints —
 * the engine validates a date *before* calling in here, so this file stays a
 * small, exhaustively testable set of transitions.
 */
import {
  compareDates,
  compareTimes,
  diffInDays,
  eachDayOfInterval,
  endOfMonth,
  endOfQuarter,
  endOfWeek,
  endOfYear,
  fromObjectPrototype,
  isAfter,
  isBefore,
  isPlainDate,
  isSameDay,
  normalizeRange,
  rangeLength,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
  toPlainDate,
} from './plain-date';
import type {
  ActiveField,
  ChangeReason,
  DateInput,
  DateRange,
  PlainDate,
  PlainTime,
  RangeSemantics,
  SelectionMode,
  SelectionValue,
  ValueInput,
} from './types';

/* -------------------------------------------------------------------------- */
/*                                   basics                                   */
/* -------------------------------------------------------------------------- */

/** A fresh empty selection. Always a new object — snapshots are compared by value, never by identity. */
export function emptySelection(): SelectionValue {
  return { dates: [], range: { start: null, end: null } };
}

/** Modes whose value lives in `range` rather than in `dates`. */
function isRangeMode(mode: SelectionMode): boolean {
  return mode === 'range' || isUnitMode(mode);
}

/** Modes where one click selects a whole calendar unit. */
function isUnitMode(mode: SelectionMode): mode is 'week' | 'month' | 'quarter' | 'year' {
  return mode === 'week' || mode === 'month' || mode === 'quarter' || mode === 'year';
}

export function isSelectionEmpty(value: SelectionValue): boolean {
  return value.dates.length === 0 && !value.range.start && !value.range.end;
}

/**
 * "Complete" means the mode has everything it needs: both ends of a range, one
 * date in `single`, and in `multiple` at least `minSelections` dates (one when
 * the picker sets no minimum).
 */
export function isSelectionComplete(
  value: SelectionValue,
  mode: SelectionMode,
  minSelections: number | null = null,
): boolean {
  if (isRangeMode(mode)) return !!value.range.start && !!value.range.end;
  if (mode !== 'multiple') return value.dates.length > 0;
  // Anything that is not a count above one, `NaN` included, asks for one date.
  const needed = typeof minSelections === 'number' && minSelections > 1 ? minSelections : 1;
  return value.dates.length >= needed;
}

/**
 * Value equality. `times` participate only when *both* sides carry them, so a
 * value that has not yet been through the time plugin still matches one that has.
 */
export function selectionEquals(a: SelectionValue, b: SelectionValue): boolean {
  if (a === b) return true;
  if (!sameDates(a, b)) return false;
  // Only times a value carries itself take part, never ones a polluted prototype supplies.
  const aTimes = readField(a, 'times') as SelectionValue['times'];
  const bTimes = readField(b, 'times') as SelectionValue['times'];
  if (aTimes && bTimes) {
    return sameTime(aTimes.start, bTimes.start) && sameTime(aTimes.end, bTimes.end);
  }
  return true;
}

/** Whether two values name the same dates, whatever their times are. */
export function sameDates(a: SelectionValue, b: SelectionValue): boolean {
  if (a.dates.length !== b.dates.length) return false;
  for (let i = 0; i < a.dates.length; i += 1) {
    const left = a.dates[i];
    const right = b.dates[i];
    if (!left || !right || compareDates(left, right) !== 0) return false;
  }
  return sameDate(a.range.start, b.range.start) && sameDate(a.range.end, b.range.end);
}

function sameDate(a: PlainDate | null, b: PlainDate | null): boolean {
  if (a === b) return true;
  return !!a && !!b && compareDates(a, b) === 0;
}

function sameTime(a: PlainTime | null, b: PlainTime | null): boolean {
  if (a === b) return true;
  return !!a && !!b && compareTimes(a, b) === 0;
}

/** Nights/days for range modes, number of picked dates otherwise. Drives the duration badge. */
export function selectionDuration(
  value: SelectionValue,
  mode: SelectionMode,
  semantics: RangeSemantics,
): number {
  if (isRangeMode(mode)) return rangeLength(value.range, semantics);
  return value.dates.length;
}

/**
 * The discrete dates a selection refers to. Range modes return their *endpoints*
 * (one entry for a same-day range), not every day in between — expand with
 * `eachDayOfInterval` when you need the full span.
 */
export function selectionDates(value: SelectionValue, mode: SelectionMode): PlainDate[] {
  if (isRangeMode(mode)) {
    const { start, end } = value.range;
    if (start && end) return isSameDay(start, end) ? [start] : [start, end];
    if (start) return [start];
    if (end) return [end];
    return [];
  }
  return [...value.dates];
}

/** Attach (or drop, when `times` is nullish) wall-clock times without touching the dates. */
export function withTimes(value: SelectionValue, times: SelectionValue['times']): SelectionValue {
  if (!times) return { dates: value.dates, range: { ...value.range } };
  return { dates: value.dates, range: { ...value.range }, times: copyTimes(times) };
}

/**
 * Reads `key` from a host object. A key that only `Object.prototype` answers was
 * planted by another script, not set by the host, so it reads as absent.
 */
function readField(source: object, key: string): unknown {
  if (fromObjectPrototype(source, key)) return undefined;
  return (source as Record<string, unknown>)[key];
}

type Times = NonNullable<SelectionValue['times']>;

/** A fresh `times` pair, so the selection never shares the container it was handed. */
function copyTimes(times: Times): Times {
  return {
    start: (readField(times, 'start') as PlainTime | null | undefined) ?? null,
    end: (readField(times, 'end') as PlainTime | null | undefined) ?? null,
  };
}

/* -------------------------------------------------------------------------- */
/*                              value normalization                           */
/* -------------------------------------------------------------------------- */

interface RawInput {
  dates: PlainDate[];
  range: DateRange;
  times?: SelectionValue['times'];
}

/**
 * Accepts every shape a host app might hand us — a date, a list, `{start,end}`,
 * a full {@link SelectionValue} or `null` — and produces the canonical value for
 * `mode`. Reversed ranges are righted and date lists are sorted and de-duplicated,
 * so downstream code never has to re-check either.
 */
export function normalizeValueInput(input: ValueInput, mode: SelectionMode): SelectionValue {
  const raw = readValueInput(input);
  const dates = sortUnique(raw.dates);
  // Most shapes carry no times, and `raw` then has no `times` of its own to read.
  const times = readField(raw, 'times') as SelectionValue['times'];

  if (isRangeMode(mode)) {
    let range = normalizeRange(raw.range);
    if (!range.start && !range.end && dates.length > 0) {
      const first = dates[0] ?? null;
      const last = dates.length > 1 ? (dates[dates.length - 1] ?? null) : null;
      range = { start: first, end: last };
    }
    return attachTimes({ dates: [], range }, times);
  }

  if (mode === 'single') {
    const date = dates[0] ?? raw.range.start ?? raw.range.end ?? null;
    return attachTimes({ dates: date ? [date] : [], range: { start: null, end: null } }, times);
  }

  let list = dates;
  if (list.length === 0) {
    // A range handed to `multiple` mode means "every day inside it"; the helper
    // caps absurd spans at 10 000 days so a bad input cannot lock the UI.
    const { start, end } = normalizeRange(raw.range);
    if (start && end) list = eachDayOfInterval(start, end);
    else if (start) list = [start];
    else if (end) list = [end];
  }
  return attachTimes({ dates: list, range: { start: null, end: null } }, times);
}

function attachTimes(value: SelectionValue, times: SelectionValue['times']): SelectionValue {
  if (!times) return value;
  return { ...value, times: copyTimes(times) };
}

/** Whether a host object carries `key` itself or through its own class. */
function hasField(source: object, key: string): boolean {
  return key in source && !fromObjectPrototype(source, key);
}

function isList(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/** Reads the `start` and `end` of a host object as dates. */
function readEnds(source: object): DateRange {
  return {
    start: toPlainDate((readField(source, 'start') ?? null) as DateInput),
    end: toPlainDate((readField(source, 'end') ?? null) as DateInput),
  };
}

function readValueInput(input: ValueInput): RawInput {
  if (input == null || input === '') return { dates: [], range: { start: null, end: null } };

  if (Array.isArray(input)) {
    return { dates: coerceAll(input), range: { start: null, end: null } };
  }

  if (typeof input === 'object' && !(input instanceof Date)) {
    if (isPlainDate(input)) {
      const date = toPlainDate(input);
      return { dates: date ? [date] : [], range: { start: null, end: null } };
    }
    // A polluted `Object.prototype` must not hand every value a `dates`, a `range`
    // or a `start`, so each field counts only when the host object carries it.
    const dates = readField(input, 'dates');
    const range = readField(input, 'range');
    if (isList(dates) || isObject(range)) {
      return {
        dates: isList(dates) ? coerceAll(dates) : [],
        range: isObject(range) ? readEnds(range) : { start: null, end: null },
        times: readField(input, 'times') as SelectionValue['times'],
      };
    }
    if (hasField(input, 'start') || hasField(input, 'end')) {
      return { dates: [], range: readEnds(input) };
    }
    return { dates: [], range: { start: null, end: null } };
  }

  const single = toPlainDate(input);
  return { dates: single ? [single] : [], range: { start: null, end: null } };
}

function coerceAll(list: readonly unknown[]): PlainDate[] {
  const out: PlainDate[] = [];
  for (const item of list) {
    const date = toPlainDate(item as DateInput);
    if (date) out.push(date);
  }
  return out;
}

function sortUnique(dates: readonly PlainDate[]): PlainDate[] {
  const sorted = [...dates].sort(compareDates);
  const out: PlainDate[] = [];
  for (const date of sorted) {
    const previous = out[out.length - 1];
    if (!previous || compareDates(previous, date) !== 0) out.push(date);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*                                  reducer                                   */
/* -------------------------------------------------------------------------- */

export interface SelectionRequest {
  mode: SelectionMode;
  value: SelectionValue;
  date: PlainDate;
  activeField: ActiveField;
  anchor: PlainDate | null;
  firstDayOfWeek: number;
  options: {
    allowReverseRange: boolean;
    toggleOnReselect: boolean;
    resetOnComplete: boolean;
    autoAdvance: boolean;
    maxSelections: number | null;
    /** `multiple`: dates needed before the result counts as complete. Leave it out for one. */
    minSelections?: number | null;
    rollingSelection: boolean;
    rangeSemantics: RangeSemantics;
  };
}

export interface SelectionResult {
  value: SelectionValue;
  reason: ChangeReason;
  isComplete: boolean;
  activeField: ActiveField;
  anchor: PlainDate | null;
  changed: boolean;
}

/**
 * Pure state transition for one click/Enter on `date`. Constraint checks happen
 * in the engine BEFORE this: a request that reaches here is always legal.
 */
export function applySelection(request: SelectionRequest): SelectionResult {
  switch (request.mode) {
    case 'single':
      return applySingle(request);
    case 'multiple':
      return applyMultiple(request);
    case 'range':
      return applyRange(request);
    default:
      return applyUnit(request);
  }
}

/** Builds the result and derives `changed` from value equality, so no branch can lie about it. */
function finish(
  request: SelectionRequest,
  next: SelectionValue,
  reason: ChangeReason,
  activeField: ActiveField,
  anchor: PlainDate | null,
): SelectionResult {
  return {
    value: next,
    reason,
    isComplete: isSelectionComplete(next, request.mode, request.options.minSelections ?? null),
    activeField,
    anchor,
    changed: !selectionEquals(request.value, next),
  };
}

/** Times survive every transition — re-picking a date should never silently reset the user's hours. */
function carryTimes(next: SelectionValue, from: SelectionValue): SelectionValue {
  const times = readField(from, 'times') as SelectionValue['times'];
  return times ? { ...next, times } : next;
}

function applySingle(request: SelectionRequest): SelectionResult {
  const { value, date, options } = request;
  const current = value.dates[0];

  if (current && isSameDay(current, date)) {
    if (options.toggleOnReselect) {
      return finish(request, carryTimes(emptySelection(), value), 'deselect', 'start', null);
    }
    // Re-select: the value is untouched, so `changed` resolves to false.
    return finish(request, value, 'select', 'start', null);
  }

  const next = carryTimes({ dates: [date], range: { start: null, end: null } }, value);
  return finish(request, next, 'select', 'start', null);
}

function applyMultiple(request: SelectionRequest): SelectionResult {
  const { value, date, options } = request;
  const index = value.dates.findIndex((d) => isSameDay(d, date));

  if (index >= 0) {
    // `toggleOnReselect` is documented as covering single *and* multiple; turning
    // it off makes picks additive-only.
    if (!options.toggleOnReselect) return finish(request, value, 'select', 'start', null);
    const remaining = value.dates.filter((_, i) => i !== index);
    const next = carryTimes({ dates: remaining, range: { start: null, end: null } }, value);
    return finish(request, next, 'deselect', 'start', null);
  }

  const max = options.maxSelections;
  if (max !== null && max <= 0) return finish(request, value, 'select', 'start', null);

  let kept: PlainDate[] = [...value.dates];
  if (max !== null && kept.length >= max) {
    if (!options.rollingSelection) return finish(request, value, 'select', 'start', null);
    // Room for the new pick: one fewer than the cap stays.
    kept = keepNearest(kept, date, Math.ceil(max) - 1);
  }

  const next = carryTimes(
    { dates: sortUnique([...kept, date]), range: { start: null, end: null } },
    value,
  );
  return finish(request, next, 'select', 'start', null);
}

/**
 * Rolling eviction without extra state.
 *
 * True insertion order would need a side channel the reducer does not own, so we
 * evict the entries furthest (in days) from the new pick instead. For the
 * calendar-local picking people actually do, those are the same entries an
 * insertion-order queue would have dropped, and it keeps `applySelection` pure.
 * `dates` is kept sorted ascending, so equal distances drop the earlier date.
 *
 * Every distance is measured once and the `keep` nearest entries stay, in their
 * original order. Dropping one entry per scan cost a full pass per dropped date
 * on a long host-supplied list, and never ended when a distance was not a number.
 */
function keepNearest(dates: readonly PlainDate[], from: PlainDate, keep: number): PlainDate[] {
  if (keep <= 0) return [];
  const distances = dates.map((date) => {
    const distance = Math.abs(diffInDays(from, date));
    // A date with a broken field has no distance. It is dropped before any other.
    return Number.isFinite(distance) ? distance : Infinity;
  });
  const order = dates.map((_, index) => index);
  order.sort((a, b) => {
    const left = distances[a] ?? Infinity;
    const right = distances[b] ?? Infinity;
    if (left < right) return -1;
    if (left > right) return 1;
    // Equal distances keep the later date, as one-by-one eviction did.
    return b - a;
  });
  const kept = new Set(order.slice(0, keep));
  return dates.filter((_, index) => kept.has(index));
}

function applyRange(request: SelectionRequest): SelectionResult {
  const { value, date, activeField, anchor, options } = request;
  const { start, end } = value.range;

  if (start && end) {
    // A same-day range is a legitimate day-trip, so only an explicit re-click on
    // a *collapsed* range clears it.
    if (options.toggleOnReselect && isSameDay(start, date) && isSameDay(end, date)) {
      return finish(request, carryTimes(emptySelection(), value), 'deselect', 'start', null);
    }
    if (options.resetOnComplete) return startRange(request, date);
    return moveNearestEdge(request, start, end, date);
  }

  // The anchor is the authority on where a half-drawn range began; fall back to
  // whatever start survived in the value. With `autoAdvance` off the host drives
  // `activeField` manually, but a pending anchor still means this click closes
  // the range — otherwise clicking alone could never complete one.
  const openStart = anchor ?? start;
  const isEndPick = openStart !== null && (activeField === 'end' || !options.autoAdvance);
  if (!isEndPick) return startRange(request, date);

  if (isBefore(date, openStart)) {
    if (!options.allowReverseRange) return startRange(request, date);
    const reversed = carryTimes({ dates: [], range: { start: date, end: openStart } }, value);
    return finish(request, reversed, 'range-end', 'start', null);
  }

  const next = carryTimes({ dates: [], range: { start: openStart, end: date } }, value);
  return finish(request, next, 'range-end', 'start', null);
}

function startRange(request: SelectionRequest, date: PlainDate): SelectionResult {
  const next = carryTimes({ dates: [], range: { start: date, end: null } }, request.value);
  return finish(request, next, 'range-start', request.options.autoAdvance ? 'end' : 'start', date);
}

/**
 * `resetOnComplete: false` behaviour — a click on a finished range nudges the
 * closer edge instead of throwing the range away. Outside the range only one
 * edge can sensibly move; inside it, proximity decides (ties go to the start).
 */
function moveNearestEdge(
  request: SelectionRequest,
  start: PlainDate,
  end: PlainDate,
  date: PlainDate,
): SelectionResult {
  const moveStart = isBefore(date, start)
    ? true
    : isAfter(date, end)
      ? false
      : Math.abs(diffInDays(start, date)) <= Math.abs(diffInDays(end, date));

  const moved = moveStart ? { start: date, end } : { start, end: date };
  const next = carryTimes({ dates: [], range: normalizeRange(moved) }, request.value);
  return finish(
    request,
    next,
    moveStart ? 'range-start' : 'range-end',
    moveStart ? 'start' : 'end',
    null,
  );
}

function applyUnit(request: SelectionRequest): SelectionResult {
  const { mode, value, date, firstDayOfWeek, options } = request;
  const unit = unitRangeFor(date, mode, firstDayOfWeek);
  const current = value.range;
  const sameUnit = isSameDay(current.start, unit.start) && isSameDay(current.end, unit.end);

  if (sameUnit && options.toggleOnReselect) {
    return finish(request, carryTimes(emptySelection(), value), 'deselect', 'start', null);
  }

  const next = carryTimes({ dates: [], range: unit }, value);
  return finish(request, next, 'select', 'start', null);
}

/* -------------------------------------------------------------------------- */
/*                                  preview                                   */
/* -------------------------------------------------------------------------- */

/** The whole calendar unit a click on `date` selects. Non-unit modes collapse to the day itself. */
export function unitRangeFor(
  date: PlainDate,
  mode: SelectionMode,
  firstDayOfWeek: number,
): DateRange {
  switch (mode) {
    case 'week':
      return { start: startOfWeek(date, firstDayOfWeek), end: endOfWeek(date, firstDayOfWeek) };
    case 'month':
      return { start: startOfMonth(date), end: endOfMonth(date) };
    case 'quarter':
      return { start: startOfQuarter(date), end: endOfQuarter(date) };
    case 'year':
      return { start: startOfYear(date), end: endOfYear(date) };
    default:
      return { start: date, end: date };
  }
}

/**
 * The band to highlight under the cursor. Unit modes light up the whole week /
 * month / quarter / year, which is what makes them feel deliberate; range mode
 * only previews while an end pick is pending, and stays dark on a backwards
 * hover that would restart the range rather than reverse it.
 */
export function computePreviewRange(
  anchor: PlainDate | null,
  hovered: PlainDate | null,
  opts: {
    mode: SelectionMode;
    activeField: ActiveField;
    allowReverseRange: boolean;
    firstDayOfWeek: number;
  },
): DateRange | null {
  if (!hovered) return null;
  if (isUnitMode(opts.mode)) return unitRangeFor(hovered, opts.mode, opts.firstDayOfWeek);
  if (opts.mode !== 'range') return null;
  if (!anchor || opts.activeField !== 'end') return null;

  if (isBefore(hovered, anchor)) {
    return opts.allowReverseRange ? { start: hovered, end: anchor } : null;
  }
  return { start: anchor, end: hovered };
}
