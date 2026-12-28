/**
 * Regression suite for the hardening of the constraint engine.
 *
 * Each block pins one defect: day-by-day walks with no bound, host predicates
 * that throw, host data in the wrong shape, a polluted `Object.prototype`,
 * values that reach the engine without going through a pick, and ranges listed
 * out of calendar order. A stalled loop here is a frozen page, so the heavy
 * cases are held to a wall-clock budget as well.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_SPAN_DAYS,
  alwaysSelectable,
  clampSelection,
  evaluateDate,
  evaluateRange,
  evaluateRangeSpan,
  evaluateSelection,
  findSelectable,
  isSelectable,
  nextBlockedAfter,
  previousBlockedBefore,
  resolveConstraints,
} from '../src/core/constraints';
import { emptySelection } from '../src/core/selection';
import { addDays, plainDate, subDays, toISODate } from '../src/core/plain-date';
import type { ResolvedConstraints } from '../src/core/constraints';
import type {
  ConstraintContext,
  DateConstraints,
  DateRangeInput,
  DayEvaluation,
  DisabledReason,
  PlainDate,
  RangeSemantics,
  SelectionValue,
} from '../src/core/types';

/** 2026-09-04 is a Friday. */
const TODAY = plainDate(2026, 9, 4);

/** Generous on purpose. The bounded paths below finish in a few milliseconds. */
const BUDGET_MS = 2_000;

/** A Tuesday, far from every rule the tests set up. */
const FAR_START = plainDate(2030, 1, 1);

/** The last day the library can store. */
const FAR_END = plainDate(274_000, 12, 31);

/** A booking long before `FAR_START`, so nothing between two far dates is blocked. */
const OLD_BOOKING = { start: plainDate(1999, 1, 1), end: plainDate(1999, 1, 3) };

type Options = DateConstraints & { rangeSemantics?: RangeSemantics };

function sep(day: number): PlainDate {
  return plainDate(2026, 9, day);
}

function iso(date: PlainDate | null | undefined): string | null {
  return date ? toISODate(date) : null;
}

function ctx(over: Partial<ConstraintContext> = {}): ConstraintContext {
  return {
    mode: 'range',
    today: TODAY,
    value: emptySelection(),
    activeField: 'start',
    anchor: null,
    ...over,
  };
}

function resolve(options: Options = {}): ResolvedConstraints {
  return resolveConstraints(options, TODAY);
}

function reasonOf(verdict: DayEvaluation | null): DisabledReason | 'selectable' {
  if (!verdict || verdict.selectable) return 'selectable';
  return verdict.reason ?? 'custom';
}

function rangeValue(start: PlainDate | null, end: PlainDate | null): SelectionValue {
  return { dates: [], range: { start, end } };
}

function listValue(...dates: PlainDate[]): SelectionValue {
  return { dates, range: { start: null, end: null } };
}

/** The context of a range whose start is picked and whose end is not. */
function pendingFrom(anchor: PlainDate): ConstraintContext {
  return ctx({ activeField: 'end', anchor, value: rangeValue(anchor, null) });
}

/** Runs `fn` once and returns its result with the wall-clock time it took. */
function timed<T>(fn: () => T): { result: T; ms: number } {
  const started = performance.now();
  const result = fn();
  return { result, ms: performance.now() - started };
}

interface Tripwire {
  readonly constraints: ResolvedConstraints;
  readonly asked: () => number;
}

/**
 * A blocklist that blocks nothing and throws once it is asked more than `allowed`
 * times. A walk that runs past its bound then fails the test at once. A plain
 * predicate would let it grind through a hundred million days first.
 */
function tripwire(allowed: number): Tripwire {
  let asked = 0;
  const constraints = resolve({
    disabledDates: () => {
      asked += 1;
      if (asked > allowed) throw new Error('walked past the bound');
      return false;
    },
  });
  return { constraints, asked: () => asked };
}

const plantedKeys = new Set<string>();

function unplant(): void {
  for (const key of plantedKeys) Reflect.deleteProperty(Object.prototype, key);
  plantedKeys.clear();
}

/**
 * Runs `fn` while `Object.prototype` carries `entries` and removes them before it
 * returns. Assertions belong after the call, where the test runner works on a
 * clean prototype again.
 */
function withPollution<T>(entries: Record<string, unknown>, fn: () => T): T {
  try {
    for (const key of Object.keys(entries)) {
      plantedKeys.add(key);
      Reflect.set(Object.prototype, key, entries[key]);
    }
    return fn();
  } finally {
    unplant();
  }
}

afterEach(() => {
  // A second sweep, so a planted key can never outlive the test that planted it.
  unplant();
  vi.restoreAllMocks();
});

/* -------------------------------------------------------------------------- */
/*                         Bounded day-by-day walks                           */
/* -------------------------------------------------------------------------- */

describe('constraints: a range too long to walk is refused', () => {
  const booked = resolve({ blockedRanges: [OLD_BOOKING] });
  const beyond = addDays(FAR_START, MAX_SPAN_DAYS * 3);
  const widest = { start: FAR_START, end: FAR_END };

  it('reports max-span for the widest range the calendar can hold', () => {
    const wire = tripwire(2);
    const { result, ms } = timed(() => evaluateRange(widest, wire.constraints, ctx()));
    expect(reasonOf(result)).toBe('max-span');
    expect(result.message).toBe('Range is too long');
    // The two ends were judged. Nothing between them was looked at.
    expect(wire.asked()).toBe(2);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it('reports max-span when the day rules are blocked ranges', () => {
    const range = { start: FAR_START, end: beyond };
    const value = rangeValue(FAR_START, beyond);
    expect(reasonOf(evaluateRange(range, booked, ctx()))).toBe('max-span');
    expect(reasonOf(evaluateRangeSpan(range, booked))).toBe('max-span');
    expect(reasonOf(evaluateSelection(value, booked, ctx()))).toBe('max-span');
  });

  it('answers every cell far from a pending start without a walk', () => {
    const pending = pendingFrom(FAR_START);
    const reasons = new Set<string>();
    const { ms } = timed(() => {
      // Two years of month grids, six weeks each.
      for (let cell = 0; cell < 24 * 42; cell += 1) {
        reasons.add(reasonOf(evaluateDate(addDays(beyond, cell), booked, pending)));
      }
    });
    expect([...reasons]).toEqual(['max-span']);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it('measures a reverse pick the same way', () => {
    const before = subDays(FAR_START, MAX_SPAN_DAYS + 1);
    expect(reasonOf(evaluateDate(before, booked, pendingFrom(FAR_START)))).toBe('max-span');
  });

  it('accepts exactly the cap and refuses one night more', () => {
    const atCap = { start: FAR_START, end: addDays(FAR_START, MAX_SPAN_DAYS) };
    const pastCap = { start: FAR_START, end: addDays(FAR_START, MAX_SPAN_DAYS + 1) };
    expect(reasonOf(evaluateRange(atCap, booked, ctx()))).toBe('selectable');
    expect(reasonOf(evaluateRange(pastCap, booked, ctx()))).toBe('max-span');
  });

  it('still finds a blocked night on the last day it walks', () => {
    const last = addDays(FAR_START, MAX_SPAN_DAYS - 1);
    const c = resolve({ blockedRanges: [{ start: last, end: last }] });
    const atCap = { start: FAR_START, end: addDays(FAR_START, MAX_SPAN_DAYS) };
    expect(reasonOf(evaluateRange(atCap, c, ctx()))).toBe('crosses-blocked');
  });

  it('reports max-nights first when the host set a stay limit', () => {
    const c = resolve({ maxNights: 30, blockedRanges: [OLD_BOOKING] });
    expect(reasonOf(evaluateRange(widest, c, ctx()))).toBe('max-nights');
  });

  const windowOnly = resolve({ minDate: plainDate(2000, 1, 1), maxDate: FAR_END });
  const crossingAllowed = resolve({
    preventCrossingBlocked: false,
    blockedRanges: [OLD_BOOKING],
  });
  const UNWALKED: readonly [label: string, constraints: ResolvedConstraints][] = [
    ['no rules at all', resolve()],
    ['only a date window', windowOnly],
    ['crossing allowed', crossingAllowed],
    ['an empty blocklist', resolve({ disabledDates: [] })],
    ['the permissive default', alwaysSelectable],
  ];

  it.each(UNWALKED)('leaves the widest range alone with %s', (_label, c) => {
    const { result, ms } = timed(() => evaluateRange(widest, c, ctx()));
    expect(result.selectable).toBe(true);
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});

describe('constraints: a long stay inside the cap is judged as before', () => {
  const start = plainDate(2027, 1, 1);
  const end = addDays(start, 400);
  const taken = addDays(start, 390);
  const clear = resolve({
    blockedRanges: [
      { start: subDays(start, 30), end: subDays(start, 20) },
      { start: addDays(end, 20), end: addDays(end, 30) },
    ],
  });
  const crossed = resolve({ blockedRanges: [{ start: taken, end: taken }] });

  it('accepts 400 nights with bookings on either side', () => {
    expect(evaluateRange({ start, end }, clear, ctx()).selectable).toBe(true);
    expect(evaluateRangeSpan({ start, end }, clear)).toBeNull();
    expect(evaluateSelection(rangeValue(start, end), clear, ctx())).toBeNull();
    expect(evaluateDate(end, clear, pendingFrom(start)).selectable).toBe(true);
  });

  it('rejects 400 nights that cross a booked night', () => {
    const pending = pendingFrom(start);
    expect(reasonOf(evaluateRange({ start, end }, crossed, ctx()))).toBe('crosses-blocked');
    expect(reasonOf(evaluateDate(end, crossed, pending))).toBe('crosses-blocked');
    expect(reasonOf(evaluateDate(addDays(start, 389), crossed, pending))).toBe('selectable');
  });

  it('clamps 400 nights the way it always did', () => {
    const value = rangeValue(start, end);
    expect(clampSelection(value, clear, ctx())).toBe(value);
    const clamped = clampSelection(value, crossed, ctx());
    expect(iso(clamped?.range.start)).toBe(iso(start));
    expect(iso(clamped?.range.end)).toBe(iso(addDays(start, 389)));
  });
});

describe('constraints: the blocked walkers stop at the cap', () => {
  const ABSURD_LIMITS: readonly number[] = [1e9, Number.MAX_SAFE_INTEGER, Number.MAX_VALUE];

  it.each(ABSURD_LIMITS)('probes no more than the cap for a limit of %s', (limit) => {
    const forward = tripwire(MAX_SPAN_DAYS);
    const backward = tripwire(MAX_SPAN_DAYS);
    const { ms } = timed(() => {
      expect(nextBlockedAfter(FAR_START, forward.constraints, limit)).toBeNull();
      expect(previousBlockedBefore(FAR_START, backward.constraints, limit)).toBeNull();
    });
    expect(forward.asked()).toBe(MAX_SPAN_DAYS);
    expect(backward.asked()).toBe(MAX_SPAN_DAYS);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it('finds a blocked day on the last day the cap allows', () => {
    const limit = MAX_SPAN_DAYS * 3;
    const ahead = addDays(FAR_START, MAX_SPAN_DAYS);
    const behind = subDays(FAR_START, MAX_SPAN_DAYS);
    const c = resolve({ disabledDates: [ahead, behind] });
    expect(iso(nextBlockedAfter(FAR_START, c, limit))).toBe(iso(ahead));
    expect(iso(previousBlockedBefore(FAR_START, c, limit))).toBe(iso(behind));
  });

  it('does not look one day past the cap', () => {
    const limit = MAX_SPAN_DAYS * 3;
    const ahead = addDays(FAR_START, MAX_SPAN_DAYS + 1);
    const behind = subDays(FAR_START, MAX_SPAN_DAYS + 1);
    const c = resolve({ disabledDates: [ahead, behind] });
    expect(nextBlockedAfter(FAR_START, c, limit)).toBeNull();
    expect(previousBlockedBefore(FAR_START, c, limit)).toBeNull();
  });

  it('keeps a limit under the cap as it was', () => {
    const c = resolve({ disabledDates: [sep(20)] });
    expect(iso(nextBlockedAfter(sep(4), c, 16))).toBe('2026-09-20');
    expect(nextBlockedAfter(sep(4), c, 15)).toBeNull();
    expect(iso(previousBlockedBefore(sep(30), c, 10))).toBe('2026-09-20');
    expect(previousBlockedBefore(sep(30), c, 9)).toBeNull();
  });

  it('answers from the date window alone at any distance', () => {
    const limit = MAX_SPAN_DAYS * 3;
    const minDate = subDays(FAR_START, MAX_SPAN_DAYS * 2);
    const maxDate = addDays(FAR_START, MAX_SPAN_DAYS * 2);
    const c = resolve({ minDate, maxDate });
    expect(iso(nextBlockedAfter(FAR_START, c, limit))).toBe(iso(addDays(maxDate, 1)));
    expect(iso(previousBlockedBefore(FAR_START, c, limit))).toBe(iso(subDays(minDate, 1)));
  });
});

describe('constraints: clampSelection on a range too long to walk', () => {
  it('shortens the range to the cap', () => {
    const wire = tripwire(MAX_SPAN_DAYS * 3);
    const value = rangeValue(FAR_START, FAR_END);
    const { result, ms } = timed(() => clampSelection(value, wire.constraints, ctx()));
    expect(iso(result?.range.start)).toBe(iso(FAR_START));
    expect(iso(result?.range.end)).toBe(iso(addDays(FAR_START, MAX_SPAN_DAYS)));
    expect(ms).toBeLessThan(BUDGET_MS);
    // What comes back has to pass the check that refused the original.
    expect(evaluateRange(result!.range, wire.constraints, ctx()).selectable).toBe(true);
  });

  it('ends the range the day before the first blocked day', () => {
    const c = resolve({ disabledDates: [addDays(FAR_START, 500)] });
    const value = rangeValue(FAR_START, addDays(FAR_START, MAX_SPAN_DAYS * 3));
    const clamped = clampSelection(value, c, ctx());
    expect(iso(clamped?.range.end)).toBe(iso(addDays(FAR_START, 499)));
  });

  it('returns a valid range of exactly the cap untouched', () => {
    const booked = resolve({ blockedRanges: [OLD_BOOKING] });
    const value = rangeValue(FAR_START, addDays(FAR_START, MAX_SPAN_DAYS));
    expect(clampSelection(value, booked, ctx())).toBe(value);
  });

  describe('with crossing allowed', () => {
    const only = FAR_START;
    const c = resolve({ enabledDates: [only], preventCrossingBlocked: false });

    it('pulls the end back over as many blocked days as the cap', () => {
      const value = rangeValue(only, addDays(only, MAX_SPAN_DAYS));
      const clamped = clampSelection(value, c, ctx());
      expect(iso(clamped?.range.start)).toBe(iso(only));
      expect(iso(clamped?.range.end)).toBe(iso(only));
    });

    it('gives up on an end with more blocked days behind it than the cap', () => {
      const value = rangeValue(only, addDays(only, MAX_SPAN_DAYS * 3));
      const { result, ms } = timed(() => clampSelection(value, c, ctx()));
      expect(result).toBeNull();
      expect(ms).toBeLessThan(BUDGET_MS);
    });
  });
});

/* -------------------------------------------------------------------------- */
/*                         Span rules without the ends                        */
/* -------------------------------------------------------------------------- */

describe('constraints: evaluateRangeSpan', () => {
  const c = resolve({
    minNights: 2,
    maxNights: 7,
    blockedRanges: [{ start: sep(20), end: sep(21) }],
  });

  it('has nothing to say about an incomplete range', () => {
    expect(evaluateRangeSpan({ start: sep(4), end: null }, c)).toBeNull();
    expect(evaluateRangeSpan({ start: null, end: sep(4) }, c)).toBeNull();
    expect(evaluateRangeSpan({ start: null, end: null }, c)).toBeNull();
  });

  it('returns null for a span the rules allow', () => {
    expect(evaluateRangeSpan({ start: sep(4), end: sep(9) }, c)).toBeNull();
  });

  it('reports the stay bounds and a crossing', () => {
    expect(reasonOf(evaluateRangeSpan({ start: sep(4), end: sep(5) }, c))).toBe('min-nights');
    expect(reasonOf(evaluateRangeSpan({ start: sep(4), end: sep(14) }, c))).toBe('max-nights');
    const crossing = { start: sep(18), end: sep(23) };
    expect(reasonOf(evaluateRangeSpan(crossing, c))).toBe('crosses-blocked');
  });

  it('judges a reversed range on the span it will become', () => {
    const reversed = { start: sep(23), end: sep(18) };
    expect(reasonOf(evaluateRangeSpan(reversed, c))).toBe('crosses-blocked');
  });

  it('leaves the two ends to the day rules', () => {
    const custom = vi.fn(() => true);
    const strict = resolve({ disabledDates: [sep(4), sep(9)], isDateUnavailable: custom });
    const range = { start: sep(4), end: sep(9) };
    expect(evaluateRangeSpan(range, strict)).toBeNull();
    expect(custom).not.toHaveBeenCalled();
    expect(reasonOf(evaluateRange(range, strict, ctx()))).toBe('disabled-date');
  });
});

/* -------------------------------------------------------------------------- */
/*                       Host data in the wrong shape                         */
/* -------------------------------------------------------------------------- */

describe('constraints: host data in the wrong shape', () => {
  const booking = { start: sep(10), end: sep(12) };

  it('skips blockedRanges entries that are not objects', () => {
    const entries = [null, undefined, 5, 'x', true, booking];
    const c = resolve({ blockedRanges: entries as never });
    expect(c.blockedRanges).toEqual([booking]);
    expect(reasonOf(evaluateDate(sep(11), c, ctx()))).toBe('blocked-range');
    expect(reasonOf(evaluateDate(sep(13), c, ctx()))).toBe('selectable');
  });

  const NOT_A_LIST: readonly [label: string, value: unknown][] = [
    ['a plain object', {}],
    ['a number', 6],
    ['a boolean', true],
    ['a function', () => []],
    ['one range object', booking],
  ];

  it.each(NOT_A_LIST)('ignores blockedRanges given as %s', (_label, value) => {
    const c = resolve({ blockedRanges: value as never });
    expect(c.blockedRanges).toEqual([]);
    expect(reasonOf(evaluateDate(sep(11), c, ctx()))).toBe('selectable');
  });

  it.each(NOT_A_LIST)('ignores disabledDaysOfWeek given as %s', (_label, value) => {
    const c = resolve({ disabledDaysOfWeek: value as never, disableWeekends: true });
    expect(c.disabledDaysOfWeek).toEqual([0, 6]);
    expect(reasonOf(evaluateDate(sep(7), c, ctx()))).toBe('selectable');
  });

  it('skips disabledDaysOfWeek entries that are not numbers', () => {
    const days = [null, '3', {}, [2], Number.NaN, 5];
    const c = resolve({ disabledDaysOfWeek: days as never });
    expect(c.disabledDaysOfWeek).toEqual([5]);
  });

  it('reads a hand-written constraints object with a null range in it', () => {
    const c: ResolvedConstraints = {
      ...alwaysSelectable,
      blockedRanges: [null as never, booking],
    };
    expect(reasonOf(evaluateDate(sep(11), c, ctx()))).toBe('blocked-range');
    expect(reasonOf(evaluateDate(sep(13), c, ctx()))).toBe('selectable');
  });

  it('reads missing options as no options', () => {
    const c = resolveConstraints(undefined as never, TODAY);
    expect(c.minDate).toBeNull();
    expect(reasonOf(evaluateDate(sep(11), c, ctx()))).toBe('selectable');
  });
});

/* -------------------------------------------------------------------------- */
/*                          Predicates that throw                             */
/* -------------------------------------------------------------------------- */

describe('constraints: a list predicate that throws', () => {
  it('counts the day as disabled when disabledDates throws', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const c = resolve({
      disabledDates: () => {
        throw new Error('availability service is down');
      },
    });
    expect(reasonOf(evaluateDate(sep(10), c, ctx()))).toBe('disabled-date');
    expect(c.isDisabled(sep(11))).toBe(true);
    // One report for the function, not one for every cell.
    expect(logged).toHaveBeenCalledTimes(1);
    const [message] = logged.mock.calls[0] as [string, unknown];
    expect(message).toContain('disabledDates');
  });

  it('counts the day as not allowed when enabledDates throws', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const c = resolve({
      enabledDates: () => {
        throw new Error('availability service is down');
      },
    });
    expect(reasonOf(evaluateDate(sep(10), c, ctx()))).toBe('not-in-allowlist');
    expect(c.isAllowed(sep(11))).toBe(false);
    expect(logged).toHaveBeenCalledTimes(1);
    const [message] = logged.mock.calls[0] as [string, unknown];
    expect(message).toContain('enabledDates');
  });

  it('keeps judging the days the predicate can answer', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const c = resolve({
      disabledDates: (date) => {
        if (date.day === 13) throw new Error('no data for this day');
        return date.day === 20;
      },
    });
    expect(reasonOf(evaluateDate(sep(12), c, ctx()))).toBe('selectable');
    expect(reasonOf(evaluateDate(sep(13), c, ctx()))).toBe('disabled-date');
    expect(reasonOf(evaluateDate(sep(20), c, ctx()))).toBe('disabled-date');
  });

  it('keeps every entry point from throwing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const c = resolve({
      disabledDates: () => {
        throw new Error('blocklist is down');
      },
      enabledDates: () => {
        throw new Error('allowlist is down');
      },
    });
    const range = { start: sep(4), end: sep(9) };
    const value = rangeValue(sep(4), sep(9));
    expect(() => {
      evaluateDate(sep(4), c, ctx());
      evaluateRange(range, c, ctx());
      evaluateRangeSpan(range, c);
      evaluateSelection(value, c, ctx());
      isSelectable(sep(4), c, ctx());
      findSelectable(sep(4), c, ctx(), 1);
      nextBlockedAfter(sep(4), c, 30);
      previousBlockedBefore(sep(4), c, 30);
      clampSelection(value, c, ctx());
    }).not.toThrow();
  });

  it('reads a truthy answer as true and a falsy one as false', () => {
    const blocklist = (date: PlainDate): unknown => (date.day === 10 ? 'booked' : 0);
    const allowlist = (date: PlainDate): unknown => (date.day === 11 ? null : 1);
    const c = resolve({ disabledDates: blocklist as never, enabledDates: allowlist as never });
    expect(c.isDisabled(sep(10))).toBe(true);
    expect(c.isDisabled(sep(12))).toBe(false);
    expect(c.isAllowed(sep(11))).toBe(false);
    expect(c.isAllowed(sep(12))).toBe(true);
    expect(reasonOf(evaluateDate(sep(10), c, ctx()))).toBe('disabled-date');
    expect(reasonOf(evaluateDate(sep(11), c, ctx()))).toBe('not-in-allowlist');
    expect(reasonOf(evaluateDate(sep(12), c, ctx()))).toBe('selectable');
  });
});

/* -------------------------------------------------------------------------- */
/*                       Verdict on a whole selection                         */
/* -------------------------------------------------------------------------- */

describe('constraints: evaluateSelection', () => {
  const c = resolve({ minDate: sep(5), disabledDates: [sep(20)], maxSelections: 2 });
  const single = ctx({ mode: 'single' });
  const multiple = ctx({ mode: 'multiple' });

  it('passes an empty selection in every mode', () => {
    for (const mode of ['single', 'multiple', 'range', 'week'] as const) {
      expect(evaluateSelection(emptySelection(), c, ctx({ mode }))).toBeNull();
    }
  });

  it('reports a single date the rules reject', () => {
    expect(reasonOf(evaluateSelection(listValue(sep(20)), c, single))).toBe('disabled-date');
    expect(reasonOf(evaluateSelection(listValue(sep(4)), c, single))).toBe('before-min');
    expect(evaluateSelection(listValue(sep(10)), c, single)).toBeNull();
  });

  it('reports the first rejected date of a list', () => {
    const value = listValue(sep(10), sep(4), sep(20));
    expect(reasonOf(evaluateSelection(value, c, multiple))).toBe('before-min');
  });

  it('asks the host rule about the listed dates one by one', () => {
    const asked: (string | null)[] = [];
    const rules = resolve({
      disabledDates: [sep(20)],
      isDateUnavailable: (date) => {
        asked.push(iso(date));
        return date.day === 12;
      },
    });
    const value = listValue(sep(10), sep(12), sep(20));
    expect(reasonOf(evaluateSelection(value, rules, multiple))).toBe('custom');
    // The first failure ends the check, so the 20th is not looked at.
    expect(asked).toEqual(['2026-09-10', '2026-09-12']);

    expect(reasonOf(evaluateSelection(listValue(sep(12)), rules, single))).toBe('custom');
    expect(evaluateSelection(listValue(sep(10), sep(11)), rules, multiple)).toBeNull();
  });

  it('reports more dates than maxSelections allows', () => {
    const verdict = evaluateSelection(listValue(sep(10), sep(11), sep(12)), c, multiple);
    expect(reasonOf(verdict)).toBe('max-selections');
    expect(verdict?.message).toBe('Too many dates selected');
    expect(evaluateSelection(listValue(sep(10), sep(11)), c, multiple)).toBeNull();
  });

  it('puts a rejected date ahead of the count', () => {
    const value = listValue(sep(10), sep(11), sep(20));
    expect(reasonOf(evaluateSelection(value, c, multiple))).toBe('disabled-date');
  });

  it('counts dates in multiple mode only', () => {
    const none = resolve({ maxSelections: 0 });
    expect(reasonOf(evaluateSelection(listValue(sep(10)), none, multiple))).toBe('max-selections');
    expect(evaluateSelection(listValue(sep(10)), none, single)).toBeNull();
  });

  it('judges a complete range by the rules of evaluateRange', () => {
    const rules = resolve({ minNights: 3, blockedRanges: [{ start: sep(15), end: sep(16) }] });
    const short = rangeValue(sep(6), sep(7));
    const crossing = rangeValue(sep(13), sep(18));
    const fine = rangeValue(sep(6), sep(10));
    expect(reasonOf(evaluateSelection(short, rules, ctx()))).toBe('min-nights');
    expect(reasonOf(evaluateSelection(crossing, rules, ctx()))).toBe('crosses-blocked');
    expect(evaluateSelection(fine, rules, ctx())).toBeNull();
  });

  it('reports a half-picked range whose only end is unavailable', () => {
    const pending = rangeValue(sep(20), null);
    expect(reasonOf(evaluateSelection(pending, c, pendingFrom(sep(20))))).toBe('disabled-date');
    const loneEnd = rangeValue(null, sep(4));
    expect(reasonOf(evaluateSelection(loneEnd, c, ctx()))).toBe('before-min');
  });

  it('never calls a half-picked range too short', () => {
    const rules = resolve({ minNights: 3 });
    const pending = rangeValue(sep(10), null);
    expect(evaluateSelection(pending, rules, pendingFrom(sep(10)))).toBeNull();
  });

  it('asks the host rule about a lone start as a start', () => {
    const seen: ConstraintContext[] = [];
    const rules = resolve({
      isDateUnavailable: (_date, context) => {
        seen.push(context);
        return context.activeField === 'end';
      },
    });
    // The live context of a pending start already names the end as active.
    const pending = rangeValue(sep(10), null);
    expect(evaluateSelection(pending, rules, pendingFrom(sep(10)))).toBeNull();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.activeField).toBe('start');
    expect(seen[0]?.anchor).toBeNull();
    expect(seen[0]?.mode).toBe('range');

    const loneEnd = rangeValue(null, sep(10));
    expect(reasonOf(evaluateSelection(loneEnd, rules, ctx()))).toBe('custom');
  });
});

/* -------------------------------------------------------------------------- */
/*                       A polluted Object.prototype                          */
/* -------------------------------------------------------------------------- */

describe('constraints: a polluted Object.prototype', () => {
  const PERMISSIVE: Record<string, unknown> = {
    minDate: null,
    maxDate: null,
    blockedRanges: 0,
    disabledDaysOfWeek: [],
    minNights: null,
    maxNights: null,
    minSelections: null,
    maxSelections: null,
    rollingSelection: false,
    preventCrossingBlocked: true,
    custom: 'undefined',
    rangeSemantics: 'nights',
    days: ['selectable', 'selectable', 'selectable', 'selectable', 'selectable'],
  };

  /** Everything a planted option could change, in a form that compares by value. */
  function shape(c: ResolvedConstraints): Record<string, unknown> {
    return {
      minDate: iso(c.minDate),
      maxDate: iso(c.maxDate),
      blockedRanges: c.blockedRanges.length,
      disabledDaysOfWeek: [...c.disabledDaysOfWeek],
      minNights: c.minNights,
      maxNights: c.maxNights,
      minSelections: c.minSelections,
      maxSelections: c.maxSelections,
      rollingSelection: c.rollingSelection,
      preventCrossingBlocked: c.preventCrossingBlocked,
      custom: typeof c.custom,
      rangeSemantics: c.rangeSemantics,
      // A weekday, a Saturday, a Sunday and two more weekdays.
      days: [1, 5, 6, 10, 25].map((day) => reasonOf(evaluateDate(sep(day), c, ctx()))),
    };
  }

  const PLANTED: readonly [key: string, value: unknown][] = [
    ['minDate', sep(20)],
    ['maxDate', sep(5)],
    ['disabledDates', [sep(10)]],
    ['enabledDates', [sep(1)]],
    ['disabledDaysOfWeek', [0, 1, 2, 3, 4, 5, 6]],
    ['blockedRanges', [{ start: sep(1), end: sep(30) }]],
    ['disablePast', true],
    ['disableFuture', true],
    ['disableWeekends', true],
    ['minNights', 5],
    ['maxNights', 1],
    ['minSelections', 2],
    ['maxSelections', 1],
    ['rollingSelection', true],
    ['preventCrossingBlocked', false],
    ['isDateUnavailable', () => true],
    ['rangeSemantics', 'days'],
  ];

  it('describes clean empty options as permissive', () => {
    expect(shape(resolve({}))).toEqual(PERMISSIVE);
    expect(shape(resolve({ minDate: sep(5) }))).not.toEqual(PERMISSIVE);
  });

  it.each(PLANTED)('resolves empty options the same with a planted %s', (key, value) => {
    const c = withPollution({ [key]: value }, () => resolve({}));
    expect(shape(c)).toEqual(PERMISSIVE);
  });

  it('still reads the options the host did set', () => {
    const junk = { minDate: sep(20), minNights: 5 };
    const c = withPollution(junk, () => resolve({ minDate: sep(2), maxNights: 9 }));
    expect(iso(c.minDate)).toBe('2026-09-02');
    expect(c.minNights).toBeNull();
    expect(c.maxNights).toBe(9);
  });

  it('does not read a plain date in a list as a range', () => {
    const junk = { start: sep(1), end: sep(30) };
    const c = withPollution(junk, () => resolve({ disabledDates: [sep(10)] }));
    expect(reasonOf(evaluateDate(sep(10), c, ctx()))).toBe('disabled-date');
    expect(reasonOf(evaluateDate(sep(11), c, ctx()))).toBe('selectable');
    expect(reasonOf(evaluateDate(sep(1), c, ctx()))).toBe('selectable');
  });

  it('keeps a one-sided range a single day', () => {
    const oneSided = { start: sep(10) } as DateRangeInput;
    const c = withPollution({ end: sep(30) }, () => resolve({ blockedRanges: [oneSided] }));
    expect(c.blockedRanges).toEqual([{ start: sep(10), end: sep(10) }]);
  });

  it('keeps the permissive default permissive with a planted custom rule', () => {
    const junk = { custom: () => true };
    const verdict = withPollution(junk, () => evaluateDate(sep(10), alwaysSelectable, ctx()));
    expect(verdict.selectable).toBe(true);
  });

  const PLANTED_TIMES = { times: { start: { hour: 1, minute: 2, second: 3 }, end: null } };

  it('does not copy planted times onto a clamped range', () => {
    const value = rangeValue(sep(10), sep(25));
    const c = resolve({ maxDate: sep(20) });
    const clamped = withPollution(PLANTED_TIMES, () => clampSelection(value, c, ctx()));
    expect(iso(clamped?.range.end)).toBe('2026-09-20');
    expect(Object.keys(clamped ?? {})).toEqual(['dates', 'range']);
  });

  it('does not copy planted times onto a clamped date list', () => {
    const value = listValue(sep(4), sep(10));
    const c = resolve({ minDate: sep(5) });
    const multiple = ctx({ mode: 'multiple' });
    const clamped = withPollution(PLANTED_TIMES, () => clampSelection(value, c, multiple));
    expect(clamped?.dates.map(iso)).toEqual(['2026-09-10']);
    expect(Object.keys(clamped ?? {})).toEqual(['dates', 'range']);
  });

  it('keeps the times a value carries itself through a clamp', () => {
    const own = { start: { hour: 15, minute: 0, second: 0 }, end: null };
    const value: SelectionValue = { ...rangeValue(sep(10), sep(25)), times: own };
    const c = resolve({ maxDate: sep(20) });
    const clamped = withPollution(PLANTED_TIMES, () => clampSelection(value, c, ctx()));
    expect(iso(clamped?.range.end)).toBe('2026-09-20');
    expect(clamped?.times).toBe(own);
  });
});

/* -------------------------------------------------------------------------- */
/*                   isDateUnavailable answers of any type                    */
/* -------------------------------------------------------------------------- */

describe('constraints: isDateUnavailable answers that are not booleans', () => {
  function answer(value: unknown): DayEvaluation {
    const c = resolve({ isDateUnavailable: () => value as never });
    return evaluateDate(sep(10), c, ctx());
  }

  const TRUTHY: readonly [label: string, value: unknown][] = [
    ['a count', 1],
    ['a negative number', -1],
    ['a booking id', 'booked'],
    ['a bigint', 1n],
    ['a symbol', Symbol('booked')],
    ['a function', () => false],
    ['Infinity', Number.POSITIVE_INFINITY],
  ];

  it.each(TRUTHY)('blocks the day for %s', (_label, value) => {
    const verdict = answer(value);
    expect(reasonOf(verdict)).toBe('custom');
    expect(verdict.message).toBe('Not available');
  });

  const FALSY: readonly [label: string, value: unknown][] = [
    ['zero', 0],
    ['an empty string', ''],
    ['NaN', Number.NaN],
    ['a zero bigint', 0n],
    ['null', null],
    ['undefined', undefined],
    ['false', false],
  ];

  it.each(FALSY)('leaves the day available for %s', (_label, value) => {
    expect(answer(value).selectable).toBe(true);
  });

  it('keeps the documented answers as they were', () => {
    expect(reasonOf(answer(true))).toBe('custom');
    expect(reasonOf(answer({ selectable: true }))).toBe('selectable');
    const own = { selectable: false, reason: 'max-nights', message: 'Sold out' };
    expect(answer(own)).toBe(own);
    expect(reasonOf(answer({ selectable: false }))).toBe('custom');
    expect(reasonOf(answer({}))).toBe('custom');
    expect(reasonOf(answer([]))).toBe('custom');
  });

  it('reads an answer that leaves selectable out as selectable false', () => {
    const verdict = answer({ reason: 'max-nights', message: 'Sold out' });
    expect(verdict).toEqual({ selectable: false, reason: 'max-nights', message: 'Sold out' });
  });

  it('reads a message that is not text as absent', () => {
    const fallback = { selectable: false, reason: 'max-nights', message: 'Not available' };
    const notText: unknown[] = [Symbol('sold out'), Object.create(null), 42, ['a', 'b']];
    for (const message of notText) {
      expect(answer({ selectable: false, reason: 'max-nights', message })).toEqual(fallback);
    }
  });

  describe('on a polluted Object.prototype', () => {
    /** The verdict for one answer, asked for while `planted` sits on `Object.prototype`. */
    function answerWith(planted: Record<string, unknown>, value: unknown): DayEvaluation {
      const c = resolve({ isDateUnavailable: () => value as never });
      return withPollution(planted, () => evaluateDate(sep(10), c, ctx()));
    }

    /** What a blocking answer with no reason and no message of its own comes back as. */
    const PLAIN_BLOCK = { selectable: false, reason: 'custom', message: 'Not available' };

    it('does not open a day whose answer leaves selectable out', () => {
      const partial = { reason: 'blocked-range', message: 'Sold out' };
      const verdict = answerWith({ selectable: true }, partial);
      expect(verdict).toEqual({ selectable: false, ...partial });
      expect(answerWith({ selectable: true }, {})).toEqual(PLAIN_BLOCK);
      expect(answerWith({ selectable: true }, [])).toEqual(PLAIN_BLOCK);
    });

    it('does not copy a planted reason or message into the verdict', () => {
      const blocked = { selectable: false };
      const both = { reason: 'max-span', message: 'Planted' };
      expect(answerWith({ reason: 'max-span' }, blocked)).toEqual(PLAIN_BLOCK);
      expect(answerWith({ message: 'Planted' }, blocked)).toEqual(PLAIN_BLOCK);
      expect(answerWith(both, blocked)).toEqual(PLAIN_BLOCK);
    });

    it('keeps the fields an answer carries itself', () => {
      const planted = { selectable: true, reason: 'custom', message: 'Planted' };
      const own = { selectable: false, reason: 'max-nights', message: 'Sold out' };
      expect(answerWith(planted, own)).toBe(own);
      expect(answerWith({ selectable: false }, { selectable: true }).selectable).toBe(true);
    });

    it('keeps the fields an answer inherits from its own prototype', () => {
      const planted = { selectable: true, reason: 'custom', message: 'Planted' };
      const base = { selectable: false, reason: 'max-nights', message: 'Sold out' };
      const inherited = Object.create(base) as DayEvaluation;
      expect(answerWith(planted, inherited)).toBe(inherited);
    });
  });
});

/* -------------------------------------------------------------------------- */
/*                    Ranges listed out of calendar order                     */
/* -------------------------------------------------------------------------- */

describe('constraints: ranges listed out of calendar order', () => {
  const LATER = { start: sep(18), end: sep(20) };
  const EARLIER = { start: sep(3), end: sep(4) };

  function reasonAt(day: number, c: ResolvedConstraints): DisabledReason | 'selectable' {
    return reasonOf(evaluateDate(sep(day), c, ctx()));
  }

  it('blocks a range listed after a later one', () => {
    const c = resolve({ blockedRanges: [LATER, EARLIER] });
    expect(reasonAt(3, c)).toBe('blocked-range');
    expect(reasonAt(4, c)).toBe('blocked-range');
    expect(reasonAt(5, c)).toBe('selectable');
    expect(reasonAt(19, c)).toBe('blocked-range');
  });

  it('does not let a range cross the one listed last', () => {
    const c = resolve({ blockedRanges: [LATER, EARLIER] });
    const range = { start: sep(1), end: sep(6) };
    expect(reasonOf(evaluateRange(range, c, ctx()))).toBe('crosses-blocked');
    expect(iso(nextBlockedAfter(sep(1), c, 30))).toBe('2026-09-03');
  });

  it('disables a range listed after a later one in disabledDates', () => {
    const c = resolve({ disabledDates: [LATER, EARLIER] });
    expect(reasonAt(3, c)).toBe('disabled-date');
    expect(reasonAt(19, c)).toBe('disabled-date');
    expect(reasonAt(10, c)).toBe('selectable');
  });

  it('allows a range listed after a later one in enabledDates', () => {
    const c = resolve({ enabledDates: [LATER, EARLIER] });
    expect(reasonAt(3, c)).toBe('selectable');
    expect(reasonAt(19, c)).toBe('selectable');
    expect(reasonAt(10, c)).toBe('not-in-allowlist');
  });

  it('reads a hand-written constraints object the same way', () => {
    const c: ResolvedConstraints = { ...alwaysSelectable, blockedRanges: [LATER, EARLIER] };
    expect(reasonAt(3, c)).toBe('blocked-range');
    expect(reasonAt(19, c)).toBe('blocked-range');
    expect(reasonAt(10, c)).toBe('selectable');
  });

  it('merges ranges that touch or overlap whatever order they come in', () => {
    const c = resolve({
      blockedRanges: [
        { start: sep(15), end: sep(16) },
        { start: sep(10), end: sep(12) },
        { start: sep(11), end: sep(14) },
        { start: sep(1), end: sep(2) },
      ],
    });
    for (const day of [1, 2, 10, 11, 12, 13, 14, 15, 16]) {
      expect(reasonAt(day, c)).toBe('blocked-range');
    }
    for (const day of [3, 9, 17]) {
      expect(reasonAt(day, c)).toBe('selectable');
    }
  });
});
