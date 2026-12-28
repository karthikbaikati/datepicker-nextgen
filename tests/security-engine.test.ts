/**
 * Regression suite for the hardening of the engine, the selection reducer and
 * the presets.
 *
 * Each block pins one defect: a preview band longer than anything the span
 * rules looked at, a pick that skipped those rules, a refused pick that still
 * changed state, options stored before they were resolved, an eviction loop
 * that cost a pass per dropped date, values that reached the engine without a
 * verdict, state a host could edit in place, and fields read from a polluted
 * `Object.prototype`.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_SPAN_DAYS } from '../src/core/constraints';
import { createDatePicker } from '../src/core/engine';
import {
  addDays,
  isAfter,
  isBefore,
  isSameDay,
  plainDate,
  subDays,
  toISODate,
} from '../src/core/plain-date';
import {
  getPreset,
  normalizePresetResult,
  normalizePresets,
  resolvePresets,
} from '../src/core/presets';
import {
  applySelection,
  isSelectionComplete,
  isSelectionEmpty,
  normalizeValueInput,
  selectionEquals,
} from '../src/core/selection';
import type { SelectionRequest, SelectionResult } from '../src/core/selection';
import type {
  CalendarSnapshot,
  DatePickerEngineApi,
  DatePreset,
  DateRange,
  DateRangeInput,
  DayInfo,
  EngineOptions,
  PlainDate,
  PlainTime,
  PresetContext,
  SelectionValue,
  ValueInput,
} from '../src/core/types';

/** 2026-09-04 is a Friday. September 2026 starts on a Tuesday. */
const TODAY = plainDate(2026, 9, 4);

/** Generous on purpose. The bounded paths below finish in a few milliseconds. */
const BUDGET_MS = 2_000;

/** The first day of the long date lists, well clear of September 2026. */
const LIST_START = plainDate(2027, 1, 1);

/** The reducer options the engine passes when the host sets none. */
const REDUCER_OPTIONS: SelectionRequest['options'] = {
  allowReverseRange: true,
  toggleOnReselect: true,
  resetOnComplete: true,
  autoAdvance: true,
  maxSelections: null,
  rollingSelection: false,
  rangeSemantics: 'nights',
};

function sep(day: number): PlainDate {
  return plainDate(2026, 9, day);
}

function engine(options: EngineOptions = {}): DatePickerEngineApi {
  return createDatePicker({ today: TODAY, locale: 'en-US', ...options });
}

function iso(date: PlainDate | null | undefined): string | null {
  return date ? toISODate(date) : null;
}

function asRange(value: SelectionValue): string {
  return `${iso(value.range.start) ?? ''}..${iso(value.range.end) ?? ''}`;
}

function asDates(value: SelectionValue): string[] {
  return value.dates.map((date) => toISODate(date));
}

function listValue(...dates: PlainDate[]): SelectionValue {
  return { dates, range: { start: null, end: null } };
}

function rangeValue(start: PlainDate | null, end: PlainDate | null): SelectionValue {
  return { dates: [], range: { start, end } };
}

function allDays(snapshot: CalendarSnapshot): DayInfo[] {
  return snapshot.months.flatMap((month) => month.days);
}

/** The cell that shows `date` inside its own month, when that month is on screen. */
function dayCell(snapshot: CalendarSnapshot, date: PlainDate): DayInfo | undefined {
  return allDays(snapshot).find((day) => day.inCurrentMonth && isSameDay(day.date, date));
}

/** One click on `date` in `multiple` mode, through the reducer alone. */
function pickDate(
  value: SelectionValue,
  date: PlainDate,
  options: Partial<SelectionRequest['options']> = {},
): SelectionResult {
  return applySelection({
    mode: 'multiple',
    value,
    date,
    activeField: 'start',
    anchor: null,
    firstDayOfWeek: 0,
    options: { ...REDUCER_OPTIONS, ...options },
  });
}

/** Runs `fn` once and returns its result with the wall-clock time it took. */
function timed<T>(fn: () => T): { result: T; ms: number } {
  const started = performance.now();
  const result = fn();
  return { result, ms: performance.now() - started };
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
/*                       The preview band and the span cap                    */
/* -------------------------------------------------------------------------- */

describe('engine: a range preview stops at the span cap', () => {
  it('ends the band MAX_SPAN_DAYS after the anchor on a far hover', () => {
    const picker = engine({ mode: 'range' });
    picker.select(sep(10));
    const cap = addDays(sep(10), MAX_SPAN_DAYS);

    picker.hover(addDays(cap, 400));
    picker.goToMonth(cap);

    const snapshot = picker.getSnapshot();
    const beyond = allDays(snapshot).filter((day) => isAfter(day.date, cap));
    expect(dayCell(snapshot, cap)?.isPreviewEnd).toBe(true);
    expect(beyond.some((day) => day.isPreview)).toBe(false);
  });

  it('starts the band MAX_SPAN_DAYS before the anchor on a far backwards hover', () => {
    const picker = engine({ mode: 'range' });
    picker.select(sep(10));
    const cap = subDays(sep(10), MAX_SPAN_DAYS);

    picker.hover(subDays(cap, 400));
    picker.goToMonth(cap);

    const snapshot = picker.getSnapshot();
    const beyond = allDays(snapshot).filter((day) => isBefore(day.date, cap));
    expect(dayCell(snapshot, cap)?.isPreviewStart).toBe(true);
    expect(beyond.some((day) => day.isPreview)).toBe(false);
  });

  it('still previews a short range up to the hovered day', () => {
    const picker = engine({ mode: 'range' });
    picker.select(sep(10));
    picker.hover(sep(14));

    const snapshot = picker.getSnapshot();
    const band = allDays(snapshot).filter((day) => day.inCurrentMonth && day.isPreview);
    expect(band).toHaveLength(5);
    expect(iso(band[0]?.date)).toBe('2026-09-10');
    expect(iso(band[4]?.date)).toBe('2026-09-14');
  });

  it('still stops the band at maxNights', () => {
    const picker = engine({ mode: 'range', maxNights: 3 });
    picker.select(sep(10));
    picker.hover(sep(20));

    const snapshot = picker.getSnapshot();
    expect(dayCell(snapshot, sep(13))?.isPreviewEnd).toBe(true);
    expect(dayCell(snapshot, sep(14))?.isPreview).toBe(false);
  });

  it('still accepts a far end when no day rule has to be probed', () => {
    const picker = engine({ mode: 'range' });
    const far = addDays(sep(10), MAX_SPAN_DAYS + 400);
    picker.select(sep(10));
    picker.select(far);
    expect(asRange(picker.getSnapshot().value)).toBe(`2026-09-10..${toISODate(far)}`);
  });
});

/* -------------------------------------------------------------------------- */
/*                 Span rules on the range a pick produces                    */
/* -------------------------------------------------------------------------- */

describe('engine: the range a pick produces answers to the span rules', () => {
  it('refuses a range that is too short when autoAdvance is off', () => {
    const refused: string[] = [];
    const picker = engine({
      mode: 'range',
      autoAdvance: false,
      minNights: 3,
      onInvalidSelection: (_date, evaluation) => refused.push(evaluation.reason ?? 'none'),
    });

    picker.select(sep(10));
    picker.select(sep(11));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..');
    expect(refused).toEqual(['min-nights']);

    picker.select(sep(14));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..2026-09-14');
    expect(refused).toEqual(['min-nights']);
  });

  it('refuses a range across a blocked night when autoAdvance is off', () => {
    const refused: string[] = [];
    const picker = engine({
      mode: 'range',
      autoAdvance: false,
      blockedRanges: [{ start: sep(12), end: sep(12) }],
      onInvalidSelection: (_date, evaluation) => refused.push(evaluation.reason ?? 'none'),
    });

    picker.select(sep(10));
    picker.select(sep(14));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..');
    expect(refused).toEqual(['crosses-blocked']);

    picker.select(sep(11));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..2026-09-11');
  });

  it('refuses a closing pick when autoAdvance and resetOnComplete are both off', () => {
    const refused: string[] = [];
    const picker = engine({
      mode: 'range',
      autoAdvance: false,
      resetOnComplete: false,
      minNights: 3,
      onInvalidSelection: (_date, evaluation) => refused.push(evaluation.reason ?? 'none'),
    });

    // The first range is still open, so this pick closes it. It moves no edge.
    picker.select(sep(10));
    picker.select(sep(11));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..');
    expect(refused).toEqual(['min-nights']);
  });

  it('asks the host rule about an end with the open start as its anchor', () => {
    const changes: string[] = [];
    const refused: string[] = [];
    const picker = engine({
      mode: 'range',
      // The host keeps this value, so the start is still there after a clear.
      value: { start: sep(10), end: null },
      // A check-out needs a check-in.
      isDateUnavailable: (_date, ctx) => ctx.activeField === 'end' && ctx.anchor === null,
      onChange: (value) => changes.push(asRange(value)),
      onInvalidSelection: (_date, evaluation) => refused.push(evaluation.reason ?? 'none'),
    });
    picker.clear();
    expect(picker.getSnapshot().anchor).toBeNull();
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..');

    picker.select(sep(14), { field: 'end' });
    expect(refused).toEqual([]);
    expect(changes).toEqual(['..', '2026-09-10..2026-09-14']);
  });

  it('starts a new range when a moved edge would break a span rule', () => {
    const refused: string[] = [];
    const picker = engine({
      mode: 'range',
      resetOnComplete: false,
      maxNights: 5,
      blockedRanges: [{ start: sep(17), end: sep(17) }],
      onInvalidSelection: (_date, evaluation) => refused.push(evaluation.reason ?? 'none'),
    });
    picker.select(sep(10));
    picker.select(sep(14));

    // An edge that stays inside the rules is still moved.
    picker.select(sep(15));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..2026-09-15');

    // An end on the 20th would make ten nights and cross the blocked 17th.
    picker.select(sep(20));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-20..');
    expect(picker.getSnapshot().activeField).toBe('end');
    expect(refused).toEqual([]);

    picker.select(sep(23));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-20..2026-09-23');
  });

  it('starts a new range past a blocked day when resetOnComplete is off', () => {
    const picker = engine({
      mode: 'range',
      resetOnComplete: false,
      blockedRanges: [{ start: sep(15), end: sep(16) }],
    });
    picker.select(sep(10));
    picker.select(sep(12));

    picker.select(sep(20));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-20..');

    picker.select(sep(22));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-20..2026-09-22');
  });

  it('refuses a named field that would break a span rule when resetOnComplete is off', () => {
    const refused: string[] = [];
    const picker = engine({
      mode: 'range',
      resetOnComplete: false,
      maxNights: 5,
      onInvalidSelection: (_date, evaluation) => refused.push(evaluation.reason ?? 'none'),
    });
    picker.select(sep(10));
    picker.select(sep(14));

    expect(picker.parseInput('Sep 20', 'end')).toBe(false);
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..2026-09-14');
    expect(refused).toEqual(['max-nights']);

    picker.select(sep(20), { field: 'end' });
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..2026-09-14');
    expect(refused).toEqual(['max-nights', 'max-nights']);
  });

  it('refuses a moved edge on a day that cannot start a range either', () => {
    const refused: string[] = [];
    const picker = engine({
      mode: 'range',
      resetOnComplete: false,
      maxNights: 5,
      // The 20th can end a range. It cannot start one.
      isDateUnavailable: (date, ctx) => ctx.activeField === 'start' && isSameDay(date, sep(20)),
      onInvalidSelection: (_date, evaluation) => refused.push(evaluation.reason ?? 'none'),
    });
    picker.select(sep(10));
    picker.select(sep(14));
    // Moving the end leaves the end field active, so the next click is asked about as an end.
    picker.select(sep(15));
    expect(picker.getSnapshot().activeField).toBe('end');

    picker.select(sep(20));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..2026-09-15');
    expect(refused).toEqual(['custom']);
  });

  it('reports a refused end pick once in the default flow', () => {
    const refused: string[] = [];
    const picker = engine({
      mode: 'range',
      minNights: 3,
      onInvalidSelection: (_date, evaluation) => refused.push(evaluation.reason ?? 'none'),
    });
    picker.select(sep(10));
    picker.select(sep(11));
    expect(refused).toEqual(['min-nights']);
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..');
  });
});

/* -------------------------------------------------------------------------- */
/*                    A refused pick changes nothing at all                   */
/* -------------------------------------------------------------------------- */

describe('engine: a refused pick leaves the field and the anchor alone', () => {
  it('keeps the pending start after a refused entry for the start field', () => {
    const refused: string[] = [];
    const picker = engine({
      mode: 'range',
      minNights: 3,
      disabledDates: [sep(20)],
      onInvalidSelection: (_date, evaluation) => refused.push(evaluation.reason ?? 'none'),
    });
    picker.select(sep(10));
    const pending = picker.getSnapshot();

    expect(picker.parseInput('Sep 20', 'start')).toBe(false);
    expect(picker.getSnapshot()).toBe(pending);

    // A hover rebuilds the snapshot, so it shows what the engine really holds.
    picker.hover(sep(15));
    const rebuilt = picker.getSnapshot();
    expect(rebuilt.activeField).toBe('end');
    expect(iso(rebuilt.anchor)).toBe('2026-09-10');
    expect(dayCell(rebuilt, sep(15))?.isPreviewEnd).toBe(true);

    // One night is under the minimum of three, so this end is refused as well.
    expect(picker.parseInput('Sep 11', 'end')).toBe(false);
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..');
    expect(refused).toEqual(['disabled-date', 'min-nights']);
  });

  it('ignores a field that is neither start nor end', () => {
    const picker = engine({ mode: 'range', disabledDates: [sep(20)] });

    picker.select(sep(20), { field: 'middle' as never });
    picker.hover(sep(5));
    expect(picker.getSnapshot().activeField).toBe('start');

    picker.select(sep(10), { field: 'middle' as never });
    expect(picker.getSnapshot().activeField).toBe('end');
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..');

    // The active field decides, so this pick closes the range.
    picker.select(sep(14), { field: 'middle' as never });
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..2026-09-14');
  });

  it('still lets a named field restart or close a range', () => {
    const picker = engine({ mode: 'range' });
    expect(picker.parseInput('Sep 10', 'start')).toBe(true);
    expect(picker.parseInput('Sep 12', 'start')).toBe(true);
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-12..');
    expect(picker.parseInput('Sep 14', 'end')).toBe(true);
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-12..2026-09-14');
  });
});

/* -------------------------------------------------------------------------- */
/*                   Options are resolved before they are stored              */
/* -------------------------------------------------------------------------- */

describe('engine: options are resolved before they are stored', () => {
  it('reads a null options argument as no options', () => {
    const picker = createDatePicker(null as never);
    const snapshot = picker.getSnapshot();
    expect(snapshot.mode).toBe('single');
    expect(snapshot.isEmpty).toBe(true);

    picker.select(snapshot.today);
    expect(picker.getSnapshot().isEmpty).toBe(false);
  });

  it('keeps its old options and its old constraints when resolving throws', () => {
    const picker = engine({ mode: 'single', minDate: sep(5) });
    const broken: DatePreset = {
      get id(): string {
        throw new Error('preset id is not readable');
      },
      label: 'Broken',
      getValue: () => null,
    };
    const update = { minDate: sep(20), presets: [broken] };

    expect(() => picker.setOptions(update)).toThrow('preset id is not readable');
    expect(picker.getOptions().minDate).toEqual(sep(5));
    picker.select(sep(10));
    expect(asDates(picker.getSnapshot().value)).toEqual(['2026-09-10']);

    // Nothing was stored, so the same update is still a change and fails again.
    expect(() => picker.setOptions(update)).toThrow('preset id is not readable');

    picker.setOptions({ minDate: sep(20) });
    picker.select(sep(12));
    expect(asDates(picker.getSnapshot().value)).toEqual(['2026-09-10']);
    picker.select(sep(22));
    expect(asDates(picker.getSnapshot().value)).toEqual(['2026-09-22']);
  });

  it('still reports the options it was given', () => {
    const picker = engine({ mode: 'range', minNights: 2 });
    picker.setOptions({ maxNights: 9 });

    const options = picker.getOptions();
    expect(options.mode).toBe('range');
    expect(options.locale).toBe('en-US');
    expect(options.minNights).toBe(2);
    expect(options.maxNights).toBe(9);
  });
});

/* -------------------------------------------------------------------------- */
/*                         Rolling eviction in one pass                       */
/* -------------------------------------------------------------------------- */

describe('selection: rolling eviction is one pass', () => {
  const rolling = (maxSelections: number): Partial<SelectionRequest['options']> => ({
    maxSelections,
    rollingSelection: true,
  });

  it('returns when no stored date has a distance to the pick', () => {
    const broken: PlainDate[] = [
      { year: Number.NaN, month: 1, day: 1 },
      { year: Number.NaN, month: 1, day: 2 },
    ];
    const result = pickDate(listValue(...broken), sep(20), rolling(1));
    expect(asDates(result.value)).toEqual(['2026-09-20']);
  });

  it('drops a date with a broken field before any other', () => {
    const broken: PlainDate = { year: Number.NaN, month: 1, day: 1 };
    const result = pickDate(listValue(sep(1), broken, sep(3)), sep(20), rolling(3));
    expect(asDates(result.value)).toEqual(['2026-09-01', '2026-09-03', '2026-09-20']);
  });

  it('evicts from a long list within the time budget', () => {
    const dates = Array.from({ length: 50_000 }, (_, index) => addDays(sep(1), index + 30));
    const value: SelectionValue = { dates, range: { start: null, end: null } };
    const { result, ms } = timed(() => pickDate(value, sep(2), rolling(3)));
    expect(asDates(result.value)).toEqual(['2026-09-02', '2026-10-01', '2026-10-02']);
    expect(ms).toBeLessThan(BUDGET_MS);
  });

  it('keeps the dates nearest to the pick', () => {
    const value = listValue(sep(1), sep(5), sep(9), sep(13));
    const result = pickDate(value, sep(8), rolling(3));
    expect(asDates(result.value)).toEqual(['2026-09-05', '2026-09-08', '2026-09-09']);
  });

  it('keeps the later of two dates that are equally far away', () => {
    const result = pickDate(listValue(sep(8), sep(12)), sep(10), rolling(2));
    expect(asDates(result.value)).toEqual(['2026-09-10', '2026-09-12']);
  });

  it('keeps a click cheap on a picker that holds thousands of dates', () => {
    const picker = engine({
      mode: 'multiple',
      maxSelections: 2,
      rollingSelection: true,
      defaultValue: { start: LIST_START, end: addDays(LIST_START, 9_000) },
    });
    expect(picker.getSnapshot().value.dates).toHaveLength(9_001);

    const { ms } = timed(() => picker.select(sep(10)));
    expect(asDates(picker.getSnapshot().value)).toEqual(['2026-09-10', '2027-01-01']);
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});

/* -------------------------------------------------------------------------- */
/*                     minSelections and a complete selection                 */
/* -------------------------------------------------------------------------- */

describe('selection: minSelections decides when a date list is complete', () => {
  it('waits for the minimum in multiple mode', () => {
    expect(isSelectionComplete(listValue(sep(1)), 'multiple', 2)).toBe(false);
    expect(isSelectionComplete(listValue(sep(1), sep(2)), 'multiple', 2)).toBe(true);
    expect(isSelectionComplete(listValue(sep(1), sep(2), sep(3)), 'multiple', 2)).toBe(true);
  });

  it('asks for one date when no usable minimum is given', () => {
    for (const minimum of [undefined, null, 0, 1, -3, Number.NaN]) {
      expect(isSelectionComplete(listValue(), 'multiple', minimum)).toBe(false);
      expect(isSelectionComplete(listValue(sep(1)), 'multiple', minimum)).toBe(true);
    }
  });

  it('leaves the other modes as they were', () => {
    expect(isSelectionComplete(listValue(sep(1)), 'single', 5)).toBe(true);
    expect(isSelectionComplete(rangeValue(sep(1), sep(3)), 'range', 5)).toBe(true);
    expect(isSelectionComplete(rangeValue(sep(1), null), 'range', 5)).toBe(false);
  });

  it('reports a pick as complete only once the minimum is met', () => {
    const first = pickDate(listValue(), sep(1), { minSelections: 2 });
    expect(first.isComplete).toBe(false);
    expect(pickDate(first.value, sep(2), { minSelections: 2 }).isComplete).toBe(true);
    expect(pickDate(listValue(), sep(1)).isComplete).toBe(true);
  });
});

describe('engine: minSelections holds back completion', () => {
  it('fires onComplete once the minimum is reached', () => {
    const onComplete = vi.fn();
    const picker = engine({ mode: 'multiple', minSelections: 2, onComplete });

    picker.select(sep(1));
    expect(picker.getSnapshot().isComplete).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();

    picker.select(sep(2));
    expect(picker.getSnapshot().isComplete).toBe(true);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('applies the minimum to a value set from outside', () => {
    const onComplete = vi.fn();
    const picker = engine({ mode: 'multiple', minSelections: 3, onComplete });

    picker.setValue([sep(1), sep(2)]);
    expect(picker.getSnapshot().isComplete).toBe(false);
    expect(onComplete).not.toHaveBeenCalled();

    picker.setValue([sep(1), sep(2), sep(3)]);
    expect(picker.getSnapshot().isComplete).toBe(true);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('applies the minimum when a time is set', () => {
    const nine: PlainTime = { hour: 9, minute: 0, second: 0 };
    const complete: boolean[] = [];
    const onComplete = vi.fn();
    const picker = engine({
      mode: 'multiple',
      minSelections: 2,
      onChange: (_value, meta) => complete.push(meta.isComplete),
      onComplete,
    });

    picker.select(sep(1));
    picker.setTime('start', nine);
    expect(complete).toEqual([false, false]);
    expect(onComplete).not.toHaveBeenCalled();

    picker.select(sep(2));
    picker.setTime('start', nine);
    expect(complete).toEqual([false, false, true, true]);
    expect(onComplete).toHaveBeenCalledTimes(2);
  });

  it('completes on the first date when no minimum is set', () => {
    const onComplete = vi.fn();
    const picker = engine({ mode: 'multiple', onComplete });
    picker.select(sep(1));
    expect(picker.getSnapshot().isComplete).toBe(true);
    expect(onComplete).toHaveBeenCalledTimes(1);
  });
});

/* -------------------------------------------------------------------------- */
/*                 A verdict on values that did not come from a pick          */
/* -------------------------------------------------------------------------- */

describe('engine: validation covers values that did not come from a pick', () => {
  it('flags a disabled date supplied in single mode', () => {
    const picker = engine({ mode: 'single', disabledDates: [sep(12)], defaultValue: sep(12) });
    const { validation } = picker.getSnapshot();
    expect(validation.valid).toBe(false);
    expect(validation.reason).toBe('disabled-date');
    expect(validation.message).toBe('Not available');
  });

  it('flags a date outside the bounds supplied through setValue', () => {
    const picker = engine({ mode: 'single', maxDate: sep(20) });
    expect(picker.getSnapshot().validation).toEqual({ valid: true });

    picker.setValue(sep(25));
    expect(picker.getSnapshot().validation.reason).toBe('after-max');

    picker.setValue(sep(15));
    expect(picker.getSnapshot().validation).toEqual({ valid: true });
  });

  it('flags a date list longer than maxSelections', () => {
    const picker = engine({
      mode: 'multiple',
      maxSelections: 2,
      defaultValue: [sep(1), sep(2), sep(3)],
    });
    const { validation } = picker.getSnapshot();
    expect(validation.valid).toBe(false);
    expect(validation.reason).toBe('max-selections');
  });

  it('flags the first unavailable date in a list', () => {
    const picker = engine({
      mode: 'multiple',
      disabledDates: [sep(2)],
      defaultValue: [sep(1), sep(2), sep(3)],
    });
    expect(picker.getSnapshot().validation.reason).toBe('disabled-date');
  });

  it('flags an unavailable start while the end is still open', () => {
    const picker = engine({
      mode: 'range',
      disabledDates: [sep(12)],
      defaultValue: { start: sep(12), end: null },
    });
    expect(picker.getSnapshot().validation.reason).toBe('disabled-date');
  });

  it('does not call a pending start too short', () => {
    const picker = engine({ mode: 'range', minNights: 3 });
    picker.select(sep(10));
    expect(picker.getSnapshot().validation).toEqual({ valid: true });
  });

  it('still judges a complete range', () => {
    const picker = engine({
      mode: 'range',
      minNights: 3,
      defaultValue: { start: sep(10), end: sep(11) },
    });
    expect(picker.getSnapshot().validation.reason).toBe('min-nights');
  });

  it('keeps one verdict for a long date list until the list changes', () => {
    const picker = engine({
      mode: 'multiple',
      maxSelections: 1,
      presets: [],
      defaultValue: { start: LIST_START, end: addDays(LIST_START, 200) },
    });
    const first = picker.getSnapshot().validation;
    expect(first.reason).toBe('max-selections');

    picker.hover(sep(20));
    picker.focusDate(sep(21));
    expect(picker.getSnapshot().validation).toBe(first);

    picker.setValue([sep(1)]);
    expect(picker.getSnapshot().validation).toEqual({ valid: true });
  });

  it('judges a long date list again when the rules change', () => {
    const picker = engine({
      mode: 'multiple',
      maxSelections: 1,
      presets: [],
      defaultValue: { start: LIST_START, end: addDays(LIST_START, 200) },
    });
    const { value, validation } = picker.getSnapshot();
    expect(validation.reason).toBe('max-selections');

    picker.setOptions({ maxSelections: 500 });
    expect(picker.getSnapshot().value).toBe(value);
    expect(picker.getSnapshot().validation).toEqual({ valid: true });

    picker.setOptions({ disabledDates: [LIST_START] });
    expect(picker.getSnapshot().value).toBe(value);
    expect(picker.getSnapshot().validation.reason).toBe('disabled-date');
  });

  it('judges a short date list again on every rebuild', () => {
    let open = false;
    const picker = engine({
      mode: 'multiple',
      isDateUnavailable: () => !open,
      defaultValue: [sep(10), sep(12)],
    });
    expect(picker.getSnapshot().validation.reason).toBe('custom');

    // Nothing the engine holds changes here. Only the answer of the host rule does.
    open = true;
    picker.hover(sep(20));
    expect(picker.getSnapshot().validation).toEqual({ valid: true });
  });

  it('judges a list of 100 dates on every rebuild and keeps the verdict on 101', () => {
    const verdictAfterHover = (days: number): [unknown, unknown] => {
      const picker = engine({
        mode: 'multiple',
        maxSelections: 1,
        presets: [],
        defaultValue: { start: LIST_START, end: addDays(LIST_START, days - 1) },
      });
      expect(picker.getSnapshot().value.dates).toHaveLength(days);
      const first = picker.getSnapshot().validation;
      picker.hover(sep(20));
      return [first, picker.getSnapshot().validation];
    };

    const [shortFirst, shortNext] = verdictAfterHover(100);
    expect(shortNext).toEqual(shortFirst);
    expect(shortNext).not.toBe(shortFirst);

    const [longFirst, longNext] = verdictAfterHover(101);
    expect(longNext).toBe(longFirst);
  });

  it('keeps no verdict for a range', () => {
    let open = true;
    const picker = engine({
      mode: 'range',
      isDateUnavailable: () => !open,
      defaultValue: { start: sep(10), end: sep(12) },
    });
    expect(picker.getSnapshot().validation).toEqual({ valid: true });

    // Nothing the engine holds changes here. Only the answer of the host rule does.
    open = false;
    picker.hover(sep(20));
    expect(picker.getSnapshot().validation.reason).toBe('custom');

    open = true;
    picker.hover(sep(21));
    expect(picker.getSnapshot().validation).toEqual({ valid: true });
  });

  it('does not walk a long date list again on every hover', () => {
    let asked = 0;
    const picker = engine({
      mode: 'multiple',
      presets: [],
      disabledDates: () => {
        asked += 1;
        return false;
      },
      defaultValue: { start: LIST_START, end: addDays(LIST_START, 9_000) },
    });
    const listed = picker.getSnapshot().value.dates.length;
    expect(listed).toBe(9_001);

    const before = asked;
    const { ms } = timed(() => {
      for (let step = 0; step < 20; step += 1) {
        picker.hover(sep(1 + (step % 2)));
        picker.getSnapshot();
      }
    });
    expect(asked - before).toBeLessThan(listed);
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});

/* -------------------------------------------------------------------------- */
/*                    State the engine hands out is read-only                 */
/* -------------------------------------------------------------------------- */

describe('engine: stored dates and selections cannot be edited from outside', () => {
  it('hands out a selection that is frozen all the way down', () => {
    const picker = engine({ mode: 'multiple', defaultValue: [sep(3), sep(1)] });
    const { value, today, focusedDate } = picker.getSnapshot();

    expect(value.dates).toHaveLength(2);
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.dates)).toBe(true);
    expect(Object.isFrozen(value.range)).toBe(true);
    expect(value.dates.every((date) => Object.isFrozen(date))).toBe(true);
    expect(picker.getValue<PlainDate[]>().every((date) => Object.isFrozen(date))).toBe(true);
    expect(Object.isFrozen(today)).toBe(true);
    expect(Object.isFrozen(focusedDate)).toBe(true);
  });

  it('refuses a write to a selection it handed out', () => {
    const picker = engine({ mode: 'multiple', defaultValue: [sep(3), sep(1)] });
    const { value } = picker.getSnapshot();
    const first = value.dates[0] as PlainDate;

    expect(() => (value.dates as PlainDate[]).push(sep(9))).toThrow(TypeError);
    expect(() => (value.dates as PlainDate[]).reverse()).toThrow(TypeError);
    expect(() => {
      (first as { day: number }).day = 28;
    }).toThrow(TypeError);
    expect(() => {
      value.range.start = sep(9);
    }).toThrow(TypeError);

    picker.hover(sep(20));
    expect(asDates(picker.getSnapshot().value)).toEqual(['2026-09-01', '2026-09-03']);
  });

  it('hands onChange the stored value and keeps it between changes', () => {
    const seen: SelectionValue[] = [];
    const picker = engine({ mode: 'range', onChange: (value) => seen.push(value) });
    picker.select(sep(10));
    picker.select(sep(14));

    const stored = picker.getSnapshot().value;
    const frozen = seen.every((value) => Object.isFrozen(value) && Object.isFrozen(value.range));
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(stored);
    expect(frozen).toBe(true);
    expect(Object.isFrozen(stored.range.start)).toBe(true);
    expect(Object.isFrozen(stored.range.end)).toBe(true);

    picker.hover(sep(20));
    expect(picker.getSnapshot().value).toBe(stored);
  });

  it('freezes both ends of a supplied range and of a picked week', () => {
    const supplied = engine({ mode: 'range', defaultValue: { start: sep(10), end: sep(14) } });
    const week = engine({ mode: 'week', firstDayOfWeek: 0 });
    week.select(sep(16));
    expect(asRange(supplied.getSnapshot().value)).toBe('2026-09-10..2026-09-14');
    expect(asRange(week.getSnapshot().value)).toBe('2026-09-13..2026-09-19');

    for (const picker of [supplied, week]) {
      const { start, end } = picker.getSnapshot().value.range;
      expect(Object.isFrozen(start)).toBe(true);
      expect(Object.isFrozen(end)).toBe(true);
    }
  });

  it('refuses a write to the empty selection a clear leaves behind', () => {
    const seen: SelectionValue[] = [];
    const picker = engine({
      mode: 'multiple',
      defaultValue: [sep(1)],
      onChange: (value) => seen.push(value),
    });
    picker.clear();
    const { value } = picker.getSnapshot();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(value);

    expect(() => (value.dates as PlainDate[]).push(sep(9))).toThrow(TypeError);
    expect(() => {
      value.range.start = sep(9);
    }).toThrow(TypeError);

    picker.hover(sep(20));
    expect(isSelectionEmpty(picker.getSnapshot().value)).toBe(true);
  });

  it('freezes a controlled value that takes over the stored times', () => {
    const nine: PlainTime = { hour: 9, minute: 0, second: 0 };
    const picker = engine({ mode: 'single', value: sep(10) });
    picker.setTime('start', nine);
    picker.setOptions({ value: sep(12) });

    const { value } = picker.getSnapshot();
    expect(asDates(value)).toEqual(['2026-09-12']);
    expect(value.times).toEqual({ start: nine, end: null });
    expect(Object.isFrozen(value)).toBe(true);
    expect(Object.isFrozen(value.range)).toBe(true);
    expect(Object.isFrozen(value.times)).toBe(true);
  });

  it('freezes the dates it reports through callbacks', () => {
    const months: PlainDate[] = [];
    const focused: PlainDate[] = [];
    const picker = engine({
      mode: 'single',
      onMonthChange: (month) => months.push(month),
      onFocusChange: (date) => focused.push(date),
    });
    picker.focusDate(sep(20));
    picker.nextMonth();

    expect(months.length).toBeGreaterThan(0);
    expect(focused.length).toBeGreaterThan(0);
    expect(months.every((month) => Object.isFrozen(month))).toBe(true);
    expect(focused.every((date) => Object.isFrozen(date))).toBe(true);
  });

  it('freezes the month it reports when navigation is not restricted', () => {
    const months: PlainDate[] = [];
    const picker = engine({
      mode: 'single',
      restrictNavigation: false,
      onMonthChange: (month) => months.push(month),
    });
    picker.nextMonth();
    expect(months).toHaveLength(1);
    expect(() => {
      (months[0] as { month: number }).month = 1;
    }).toThrow(TypeError);

    picker.hover(sep(20));
    expect(picker.getSnapshot().months[0]?.month).toBe(10);
  });

  it('freezes a focused day that was moved onto a bound', () => {
    const picker = engine({ mode: 'single', minDate: sep(10), maxDate: sep(20) });
    const atMin = picker.getSnapshot().focusedDate;
    picker.focusDate(sep(28));
    const atMax = picker.getSnapshot().focusedDate;
    expect([iso(atMin), iso(atMax)]).toEqual(['2026-09-10', '2026-09-20']);

    expect(() => {
      (atMin as { day: number }).day = 1;
    }).toThrow(TypeError);
    expect(() => {
      (atMax as { day: number }).day = 30;
    }).toThrow(TypeError);

    // The bounds are where the host put them.
    picker.select(sep(5));
    picker.select(sep(25));
    expect(isSelectionEmpty(picker.getSnapshot().value)).toBe(true);
  });

  it('freezes today when the host does not set it', () => {
    const local = createDatePicker({ locale: 'en-US' }).getSnapshot();
    const zoned = createDatePicker({ locale: 'en-US', timeZone: 'UTC' }).getSnapshot();
    for (const { today, focusedDate } of [local, zoned]) {
      expect(Object.isFrozen(today)).toBe(true);
      expect(Object.isFrozen(focusedDate)).toBe(true);
    }
  });

  it('freezes a failed validation verdict', () => {
    const picker = engine({ mode: 'single', disabledDates: [sep(12)], defaultValue: sep(12) });
    const { validation } = picker.getSnapshot();
    expect(validation.valid).toBe(false);
    expect(Object.isFrozen(validation)).toBe(true);
  });

  it('stores a copy of a host time and leaves the host object alone', () => {
    const minTime: PlainTime = { hour: 9, minute: 0, second: 0 };
    const early: PlainTime = { hour: 6, minute: 0, second: 0 };
    const late: PlainTime = { hour: 15, minute: 30, second: 0 };
    const picker = engine({ mode: 'range', time: { minTime } });
    picker.select(sep(10));
    picker.select(sep(14));
    picker.setTime('start', early);
    picker.setTime('end', late);

    const { times } = picker.getSnapshot().value;
    expect(times).toEqual({ start: minTime, end: late });
    expect(Object.isFrozen(times)).toBe(true);
    expect(Object.isFrozen(times?.start)).toBe(true);
    expect(Object.isFrozen(times?.end)).toBe(true);
    expect(times?.start).not.toBe(minTime);
    expect(times?.end).not.toBe(late);
    expect(Object.isFrozen(minTime)).toBe(false);
    expect(Object.isFrozen(late)).toBe(false);
  });

  it('keeps the time it was given when the host changes its own object later', () => {
    const time = { hour: 9, minute: 0, second: 0 };
    const picker = engine({ mode: 'single', defaultValue: sep(10) });
    picker.setTime('start', time);
    time.hour = 17;

    // The next value takes the stored time over.
    picker.setValue(sep(12));
    const { value } = picker.getSnapshot();
    expect(asDates(value)).toEqual(['2026-09-12']);
    expect(value.times?.start).toEqual({ hour: 9, minute: 0, second: 0 });
  });

  it('does not adopt the times object a host preset returns', () => {
    const times = { start: { hour: 15, minute: 0, second: 0 }, end: null };
    const stay: DatePreset = {
      id: 'stay',
      label: 'Stay',
      getValue: () => ({ start: sep(10), end: sep(12), times }),
    };
    const picker = engine({ mode: 'range', presets: [stay] });
    picker.applyPreset('stay');

    const stored = picker.getSnapshot().value;
    expect(asRange(stored)).toBe('2026-09-10..2026-09-12');
    expect(stored.times).toEqual(times);
    expect(stored.times).not.toBe(times);
    expect(Object.isFrozen(stored.times)).toBe(true);
    expect(Object.isFrozen(times)).toBe(false);
    expect(Object.isFrozen(times.start)).toBe(false);
  });

  it('never freezes an object the host passed in', () => {
    const dates = [sep(3), sep(1)];
    const minDate = sep(1);
    const month = sep(1);
    const picker = engine({ mode: 'multiple', defaultValue: dates, minDate, defaultMonth: month });
    picker.setValue(dates);
    picker.focusDate(minDate);
    picker.getSnapshot();

    expect(Object.isFrozen(dates)).toBe(false);
    expect(dates.some((date) => Object.isFrozen(date))).toBe(false);
    expect(Object.isFrozen(minDate)).toBe(false);
    expect(Object.isFrozen(month)).toBe(false);
    expect(Object.isFrozen(TODAY)).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*                        A polluted Object.prototype                         */
/* -------------------------------------------------------------------------- */

describe('engine: options planted on Object.prototype are not options', () => {
  it('stays uncontrolled and starts empty with a planted value', () => {
    const picker = withPollution({ value: sep(15), defaultValue: sep(16) }, () => {
      const created = engine({ mode: 'single' });
      created.select(sep(10));
      return created;
    });
    expect(asDates(picker.getSnapshot().value)).toEqual(['2026-09-10']);
  });

  it('keeps auto-advance on with a planted autoAdvance flag', () => {
    const picker = withPollution({ autoAdvance: false }, () => {
      const created = engine({ mode: 'range' });
      created.select(sep(10));
      return created;
    });
    expect(picker.getSnapshot().activeField).toBe('end');
  });

  it('keeps the default mode with a planted mode', () => {
    const picker = withPollution({ mode: 'range' }, () => engine());
    expect(picker.getSnapshot().mode).toBe('single');
  });

  it('takes no planted option when the host updates another one', () => {
    const planted = { mode: 'range', value: sep(15), numberOfMonths: 2 };
    const picker = engine();
    withPollution(planted, () => picker.setOptions({ showWeekNumbers: true }));
    picker.select(sep(10));

    const snapshot = picker.getSnapshot();
    expect(snapshot.mode).toBe('single');
    expect(snapshot.months).toHaveLength(1);
    expect(asDates(snapshot.value)).toEqual(['2026-09-10']);
  });

  it('opens on the month of today with a planted defaultMonth and still navigates', () => {
    const picker = withPollution({ defaultMonth: plainDate(2031, 3, 1) }, () => engine());
    const first = picker.getSnapshot().months[0];
    expect(first?.year).toBe(2026);
    expect(first?.month).toBe(9);

    picker.nextMonth();
    expect(picker.getSnapshot().months[0]?.month).toBe(10);
  });

  it('applies no time bound that only the prototype supplies', () => {
    const nine: PlainTime = { hour: 9, minute: 0, second: 0 };
    const six: PlainTime = { hour: 6, minute: 0, second: 0 };
    const planted = { time: { minTime: nine }, minTime: nine };

    const bare = withPollution(planted, () => {
      const created = engine({ mode: 'single' });
      created.select(sep(10));
      created.setTime('start', six);
      return created;
    });
    const withOwnTime = withPollution(planted, () => {
      const created = engine({ mode: 'single', time: {} });
      created.select(sep(10));
      created.setTime('start', six);
      return created;
    });

    expect(bare.getSnapshot().value.times?.start).toEqual(six);
    expect(withOwnTime.getSnapshot().value.times?.start).toEqual(six);
  });

  it('builds no time on a times pair that only the prototype supplies', () => {
    const planted = { times: { start: { hour: 1, minute: 0, second: 0 }, end: null } };
    const late: PlainTime = { hour: 15, minute: 30, second: 0 };
    const picker = withPollution(planted, () => {
      const created = engine({ mode: 'range' });
      created.select(sep(10));
      created.select(sep(14));
      created.setTime('end', late);
      return created;
    });
    expect(picker.getSnapshot().value.times).toEqual({ start: null, end: late });
  });

  it('still applies the time bound the host set', () => {
    const nine: PlainTime = { hour: 9, minute: 0, second: 0 };
    const picker = engine({ mode: 'single', time: { minTime: nine } });
    picker.select(sep(10));
    picker.setTime('start', { hour: 6, minute: 0, second: 0 });
    expect(picker.getSnapshot().value.times?.start).toEqual(nine);
  });

  it('closes a typed range with a planted field', () => {
    const picker = engine({ mode: 'range' });
    const parsed = withPollution({ field: 'start' }, () => picker.parseInput('Sep 10 to Sep 14'));

    expect(parsed).toBe(true);
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..2026-09-14');
  });

  it('moves an edge with a planted restart flag when resetOnComplete is off', () => {
    const picker = engine({ mode: 'range', resetOnComplete: false });
    picker.select(sep(10));
    picker.select(sep(14));

    withPollution({ restart: true }, () => picker.select(sep(16), { field: 'end' }));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-10..2026-09-16');
  });

  it('reports the reason of the pick itself with a planted reason', () => {
    const reasons: string[] = [];
    const picker = engine({
      mode: 'range',
      onChange: (_value, meta) => reasons.push(meta.reason),
    });
    withPollution({ reason: 'planted' }, () => picker.select(sep(10), { field: 'start' }));

    expect(reasons).toEqual(['range-start']);
  });

  it('sets a value the same with a planted date, preset and jumpToStart', () => {
    const seen: unknown[] = [];
    const picker = engine({
      mode: 'single',
      numberOfMonths: 2,
      onChange: (_value, meta) => seen.push(meta.date, meta.preset),
    });
    const planted = { date: sep(1), preset: { id: 'planted' }, jumpToStart: true };
    withPollution(planted, () => picker.setValue(plainDate(2026, 10, 20)));

    expect(seen).toEqual([undefined, undefined]);
    // October is on screen already, so the view stays on September.
    expect(picker.getSnapshot().months[0]?.month).toBe(9);
  });
});

describe('selection: a value is read from its own fields only', () => {
  it('reads an empty object as no value', () => {
    const planted = {
      start: sep(10),
      end: sep(12),
      dates: [sep(5)],
      range: { start: sep(1), end: sep(2) },
    };
    for (const mode of ['single', 'multiple', 'range'] as const) {
      const value = withPollution(planted, () => normalizeValueInput({} as ValueInput, mode));
      expect(isSelectionEmpty(value)).toBe(true);
    }
  });

  it('reads no times that only the prototype supplies', () => {
    const planted = { times: { start: { hour: 1, minute: 0, second: 0 }, end: null } };
    const own = listValue(sep(10));

    const fromValue = withPollution(planted, () => normalizeValueInput(own, 'single'));
    const fromDate = withPollution(planted, () => normalizeValueInput(sep(10), 'single'));
    const fromNothing = withPollution(planted, () => normalizeValueInput(null, 'range'));
    const picked = withPollution(planted, () => pickDate(listValue(), sep(10)).value);

    expect(fromValue.times).toBeUndefined();
    expect(fromDate.times).toBeUndefined();
    expect(fromNothing.times).toBeUndefined();
    expect(picked.times).toBeUndefined();
  });

  it('leaves a range end open that only the prototype supplies', () => {
    const planted = { start: sep(1), end: sep(20) };
    const read = (input: ValueInput): string =>
      asRange(withPollution(planted, () => normalizeValueInput(input, 'range')));

    expect(read({ start: sep(10) } as DateRangeInput)).toBe('2026-09-10..');
    expect(read({ end: sep(14) } as DateRangeInput)).toBe('..2026-09-14');
    expect(read({ range: { start: sep(10) } } as unknown as ValueInput)).toBe('2026-09-10..');
  });

  it('leaves a time open that only the prototype supplies', () => {
    const nine: PlainTime = { hour: 9, minute: 0, second: 0 };
    const planted = { end: { hour: 23, minute: 0, second: 0 } };
    const input = { ...listValue(sep(10)), times: { start: nine } } as unknown as ValueInput;
    const value = withPollution(planted, () => normalizeValueInput(input, 'single'));

    expect(asDates(value)).toEqual(['2026-09-10']);
    expect(value.times).toEqual({ start: nine, end: null });
  });

  it('compares only the times a value carries itself', () => {
    const planted = { times: { start: { hour: 1, minute: 0, second: 0 }, end: null } };
    const withHours: SelectionValue = {
      ...listValue(sep(10)),
      times: { start: { hour: 9, minute: 0, second: 0 }, end: null },
    };
    const same = withPollution(planted, () => selectionEquals(withHours, listValue(sep(10))));
    expect(same).toBe(true);
  });

  it('still reads the fields a host object carries', () => {
    const value = withPollution({ start: sep(1), end: sep(2) }, () =>
      normalizeValueInput({ start: sep(10), end: sep(14) }, 'range'),
    );
    expect(asRange(value)).toBe('2026-09-10..2026-09-14');
  });

  it('still reads fields a class supplies through getters', () => {
    class Stay {
      get start(): PlainDate {
        return sep(10);
      }

      get end(): PlainDate {
        return sep(14);
      }
    }
    const value = withPollution({ start: sep(1), end: sep(2) }, () =>
      normalizeValueInput(new Stay(), 'range'),
    );
    expect(asRange(value)).toBe('2026-09-10..2026-09-14');
  });
});

describe('presets: a result is read from its own fields only', () => {
  it('reads an empty object as no result', () => {
    const planted = { start: sep(10), end: sep(12) };
    const result = withPollution(planted, () => normalizePresetResult({}, 'range'));
    expect(result).toBeNull();
  });

  it('reads no times that only the prototype supplies', () => {
    const planted = { times: { start: { hour: 1, minute: 0, second: 0 }, end: null } };
    const result = withPollution(planted, () =>
      normalizePresetResult({ start: sep(10), end: sep(12) }, 'range'),
    );
    expect(result ? asRange(result) : null).toBe('2026-09-10..2026-09-12');
    expect(result?.times).toBeUndefined();
  });

  it('leaves a range end open that only the prototype supplies', () => {
    const planted = { start: sep(1), end: sep(20) };
    const read = (result: SelectionValue | DateRange): string | null => {
      const value = withPollution(planted, () => normalizePresetResult(result, 'range'));
      return value ? asRange(value) : null;
    };

    expect(read({ start: sep(10) } as DateRange)).toBe('2026-09-10..');
    expect(read({ end: sep(14) } as DateRange)).toBe('..2026-09-14');
    expect(read({ range: { start: sep(10) } } as unknown as SelectionValue)).toBe('2026-09-10..');
  });

  it('leaves a time open that only the prototype supplies', () => {
    const nine: PlainTime = { hour: 9, minute: 0, second: 0 };
    const planted = { end: { hour: 23, minute: 0, second: 0 } };
    const stay = { start: sep(10), end: sep(12), times: { start: nine } } as unknown as DateRange;
    const result = withPollution(planted, () => normalizePresetResult(stay, 'range'));

    expect(result ? asRange(result) : null).toBe('2026-09-10..2026-09-12');
    expect(result?.times).toEqual({ start: nine, end: null });
  });

  it('gives the result a times pair of its own', () => {
    const times = { start: { hour: 15, minute: 0, second: 0 }, end: null };
    const result = normalizePresetResult({ start: sep(10), end: sep(12), times }, 'range');
    expect(result?.times).toEqual(times);
    expect(result?.times).not.toBe(times);
  });
});

describe('presets: optional fields are read from the preset itself', () => {
  /** A chip with no optional field of its own. It picks 10 September. */
  const bare: DatePreset = { id: 'bare', label: 'Bare', getValue: () => sep(10) };
  /** A chip that never produces a value, so it resolves as disabled. */
  const soldOut: DatePreset = { id: 'sold-out', label: 'Sold out', getValue: () => null };
  /** What a renderer passes to `isActive` on an empty single-date picker. */
  const ctx: PresetContext = {
    today: TODAY,
    mode: 'single',
    value: listValue(),
    anchor: null,
    focusedDate: TODAY,
    firstDayOfWeek: 0,
    rangeSemantics: 'nights',
    clamp: (value) => value,
  };

  it('applies no preset on a shortcut that only the prototype supplies', () => {
    const { picker, handled } = withPollution({ shortcut: 'q' }, () => {
      const created = engine({ presets: [bare] });
      return { picker: created, handled: created.handleKeyDown({ key: 'q' }) };
    });
    expect(handled).toBe(false);
    expect(isSelectionEmpty(picker.getSnapshot().value)).toBe(true);
  });

  it('leaves a shortcut with the preset that sets it', () => {
    const owner: DatePreset = {
      id: 'owner',
      label: 'Owner',
      shortcut: 'q',
      getValue: () => sep(20),
    };
    const picker = engine({ presets: [bare, owner] });
    const handled = withPollution({ shortcut: 'q' }, () => picker.handleKeyDown({ key: 'q' }));
    expect(handled).toBe(true);
    expect(asDates(picker.getSnapshot().value)).toEqual(['2026-09-20']);
  });

  it('keeps the today key when the prototype supplies it as a shortcut', () => {
    const picker = withPollution({ shortcut: 't' }, () => engine({ presets: [bare] }));
    picker.focusDate(sep(20));
    expect(picker.handleKeyDown({ key: 't' })).toBe(true);
    expect(iso(picker.getSnapshot().focusedDate)).toBe('2026-09-04');
  });

  it('shows no hint that only the prototype supplies', () => {
    const chips = withPollution({ hint: 'planted' }, () =>
      resolvePresets([soldOut], ctx, ctx.value, 'en-US'),
    );
    expect(chips).toHaveLength(1);
    expect(chips[0]?.resolvedHint).toBeUndefined();
  });

  it('hides no chip on a flag that only the prototype supplies', () => {
    const chips = withPollution({ hideWhenInvalid: true }, () =>
      resolvePresets([soldOut], ctx, ctx.value, 'en-US'),
    );
    expect(chips.map((chip) => chip.id)).toEqual(['sold-out']);
  });

  it('runs no isActive test that only the prototype supplies', () => {
    const active = withPollution({ isActive: () => true }, () => {
      const [chip] = resolvePresets([bare], ctx, ctx.value, 'en-US');
      return chip?.isActive(ctx.value, ctx);
    });
    expect(active).toBe(false);
  });

  it('still reads the fields a preset sets itself', () => {
    const own: DatePreset = {
      id: 'own',
      label: 'Own',
      hint: 'Fully booked',
      isActive: () => true,
      getValue: () => null,
    };
    const hidden: DatePreset = { ...own, id: 'hidden', hideWhenInvalid: true };
    const planted = { hint: 'planted', hideWhenInvalid: false, isActive: () => false };

    const chips = withPollution(planted, () =>
      resolvePresets([own, hidden], ctx, ctx.value, 'en-US'),
    );
    expect(chips.map((chip) => chip.id)).toEqual(['own']);
    expect(chips[0]?.resolvedHint).toBe('Fully booked');
    expect(chips[0]?.isActive(ctx.value, ctx)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/*                        Built-in presets and their ids                      */
/* -------------------------------------------------------------------------- */

describe('presets: a built-in id is looked up by its own name', () => {
  const INHERITED = ['constructor', '__proto__', 'toString', 'valueOf', 'hasOwnProperty'];

  it.each(INHERITED)('finds no preset called %s', (id) => {
    expect(getPreset(id)).toBeUndefined();
  });

  it('drops inherited names from a preset list', () => {
    const presets = normalizePresets(['constructor', '__proto__', 'today', 'toString']);
    expect(presets.map((preset) => preset.id)).toEqual(['today']);
  });

  it('finds no preset for an id that is not a string', () => {
    expect(getPreset(42 as never)).toBeUndefined();
    expect(getPreset(null as never)).toBeUndefined();
  });

  it('still finds the presets the library ships', () => {
    expect(getPreset('today')?.id).toBe('today');
    expect(getPreset('last-7-days')?.id).toBe('last-7-days');
  });
});
