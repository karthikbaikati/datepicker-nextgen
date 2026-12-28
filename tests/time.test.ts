/**
 * The times of a selection: the defaults a picked date gets, and what Cancel has to
 * hand back.
 */

import { describe, expect, it, vi } from 'vitest';
import { createDatePicker } from '../src/core/engine';
import { plainDate, plainTime, toISODate } from '../src/core/plain-date';
import { valueToRestore } from '../src/core/time';
import type {
  ChangeMeta,
  DatePickerEngineApi,
  DatePreset,
  EngineOptions,
  PlainDate,
  PlainTime,
  SelectionValue,
  TimeOptions,
} from '../src/core/types';

/** 2026-09-04 is a Friday. September 2026 starts on a Tuesday. */
const TODAY = plainDate(2026, 9, 4);
const TEN = plainTime(10, 0);
const NOON = plainTime(12, 0);
const TWO = plainTime(14, 0);

const sep = (day: number): PlainDate => plainDate(2026, 9, day);

type OnChange = (value: SelectionValue, meta: ChangeMeta) => void;

/** An engine with the time selection on. The start defaults to 10:00, the end to 12:00. */
function engine(options: EngineOptions = {}, time: TimeOptions = {}): DatePickerEngineApi {
  return createDatePicker({
    today: TODAY,
    locale: 'en-US',
    time: { enabled: true, defaultStartTime: TEN, defaultEndTime: NOON, ...time },
    ...options,
  });
}

const timesOf = (picker: DatePickerEngineApi): SelectionValue['times'] =>
  picker.getSnapshot().value.times;

/** Runs `run` while `Object.prototype` carries `key`. */
function polluting<T>(key: string, value: unknown, run: () => T): T {
  Reflect.set(Object.prototype, key, value);
  try {
    return run();
  } finally {
    Reflect.deleteProperty(Object.prototype, key);
  }
}

describe('default times: picking a date', () => {
  it('gives a picked date the default start time and reports it', () => {
    const onChange = vi.fn<OnChange>();
    const onComplete = vi.fn<OnChange>();
    const picker = engine({ mode: 'single', onChange, onComplete });
    picker.select(sep(10));

    expect(timesOf(picker)).toEqual({ start: TEN, end: null });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].times).toEqual({ start: TEN, end: null });
    expect(onChange.mock.calls[0]?.[1].reason).toBe('select');
    expect(onComplete.mock.calls[0]?.[0].times).toEqual({ start: TEN, end: null });
  });

  it('gives each end of a range its default when that end is picked', () => {
    const picker = engine({ mode: 'range' });
    picker.select(sep(10));
    expect(timesOf(picker)).toEqual({ start: TEN, end: null });
    picker.select(sep(14));
    expect(timesOf(picker)).toEqual({ start: TEN, end: NOON });
  });

  it('keeps the defaults with their end when the range is picked backwards', () => {
    const picker = engine({ mode: 'range' });
    picker.select(sep(14));
    picker.select(sep(10));
    expect(toISODate(picker.getSnapshot().value.range.start ?? TODAY)).toBe('2026-09-10');
    expect(timesOf(picker)).toEqual({ start: TEN, end: NOON });
  });

  it.each(['week', 'month', 'quarter', 'year'] as const)(
    'gives both ends their default in %s mode',
    (mode) => {
      const picker = engine({ mode });
      picker.select(sep(10));
      expect(timesOf(picker)).toEqual({ start: TEN, end: NOON });
    },
  );

  it('uses only the start default for a list of dates', () => {
    const picker = engine({ mode: 'multiple' });
    picker.select(sep(10));
    picker.select(sep(12));
    expect(picker.getSnapshot().value.dates).toHaveLength(2);
    expect(timesOf(picker)).toEqual({ start: TEN, end: null });
  });

  it('works with one default and leaves the other end without a time', () => {
    const picker = engine({ mode: 'range' }, { defaultStartTime: undefined });
    picker.select(sep(10));
    expect(timesOf(picker)).toBeUndefined();
    picker.select(sep(14));
    expect(timesOf(picker)).toEqual({ start: null, end: NOON });
  });

  it('gives a date chosen with Enter the default', () => {
    const picker = engine({ mode: 'single' });
    picker.focusDate(sep(10));
    picker.handleKeyDown({ key: 'Enter' });
    expect(timesOf(picker)).toEqual({ start: TEN, end: null });
  });

  it('gives a typed date and both ends of a typed range their defaults', () => {
    const single = engine({ mode: 'single' });
    expect(single.parseInput('Sep 10')).toBe(true);
    expect(timesOf(single)).toEqual({ start: TEN, end: null });

    const range = engine({ mode: 'range' });
    expect(range.parseInput('Sep 10 to Sep 14')).toBe(true);
    expect(timesOf(range)).toEqual({ start: TEN, end: NOON });
  });

  it('adds nothing on a refused date', () => {
    const picker = engine({ mode: 'single', disabledDates: [sep(10)] });
    picker.select(sep(10));
    expect(picker.getSnapshot().isEmpty).toBe(true);
    expect(timesOf(picker)).toBeUndefined();
  });
});

describe('default times: a time that is already there', () => {
  it('keeps a time that was chosen before the date', () => {
    const picker = engine({ mode: 'single' });
    picker.setTime('start', TWO);
    picker.select(sep(10));
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('keeps a chosen time when another date is picked', () => {
    const picker = engine({ mode: 'single' });
    picker.select(sep(10));
    picker.setTime('start', TWO);
    picker.select(sep(12));
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('applies the default again to the next date after the time was removed', () => {
    const picker = engine({ mode: 'single' });
    picker.select(sep(10));
    picker.setTime('start', null);
    expect(timesOf(picker)?.start).toBeNull();
    picker.select(sep(12));
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('applies the default again after a clear', () => {
    const picker = engine({ mode: 'single' });
    picker.select(sep(10));
    picker.setTime('start', TWO);
    picker.clear();
    expect(timesOf(picker)).toBeUndefined();
    picker.select(sep(12));
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('adds no time to a date that is picked again without a change', () => {
    const onChange = vi.fn<OnChange>();
    const picker = engine({
      mode: 'single',
      defaultValue: sep(10),
      toggleOnReselect: false,
      onChange,
    });
    picker.select(sep(10));
    expect(onChange).not.toHaveBeenCalled();
    expect(timesOf(picker)).toBeUndefined();
  });

  // A host that stores only the date hands back a value with no times.
  it('reports a time chosen first to a host that controls the value', () => {
    const onChange = vi.fn<OnChange>();
    const picker = engine({ mode: 'single', value: null, onChange });
    picker.setTime('start', TWO);
    picker.select(sep(10));
    expect(onChange.mock.calls.at(-1)?.[0].times?.start).toEqual(TWO);
    picker.setOptions({ value: sep(10) });
    expect(timesOf(picker)?.start).toEqual(TWO);
  });
});

describe('default times: values that are not picked', () => {
  it('leaves a value the host sets alone', () => {
    const picker = engine({ mode: 'single', defaultValue: sep(10) });
    expect(timesOf(picker)).toBeUndefined();
    picker.setValue(sep(12));
    expect(timesOf(picker)).toBeUndefined();
  });

  it('needs the time selection to be on', () => {
    for (const enabled of [undefined, false]) {
      const picker = engine({ mode: 'single' }, { enabled });
      picker.select(sep(10));
      expect(timesOf(picker)).toBeUndefined();
    }
  });
});

describe('default times: presets', () => {
  const stay = (times?: SelectionValue['times']): DatePreset => ({
    id: 'stay',
    label: 'Stay',
    getValue: () => ({ dates: [], range: { start: sep(10), end: sep(14) }, times }),
  });

  it('gives a preset with no times the defaults', () => {
    const onChange = vi.fn<OnChange>();
    const picker = engine({ mode: 'range', presets: [stay()], onChange });
    picker.applyPreset('stay');
    expect(timesOf(picker)).toEqual({ start: TEN, end: NOON });
    expect(onChange.mock.calls[0]?.[0].times).toEqual({ start: TEN, end: NOON });
  });

  it('keeps the times a preset brings and fills the end it leaves out', () => {
    const picker = engine({ mode: 'range', presets: [stay({ start: TWO, end: null })] });
    picker.applyPreset('stay');
    expect(timesOf(picker)).toEqual({ start: TWO, end: NOON });
  });

  // Before the fix a preset dropped the time from the value, also with no defaults set.
  it('keeps a time that was chosen before the preset', () => {
    const picker = createDatePicker({ today: TODAY, mode: 'range', presets: [stay()] });
    picker.setTime('start', TWO);
    picker.applyPreset('stay');
    expect(timesOf(picker)).toEqual({ start: TWO, end: null });
  });

  it('adds no times where there were none', () => {
    const picker = createDatePicker({ today: TODAY, mode: 'range', presets: [stay()] });
    picker.applyPreset('stay');
    expect(timesOf(picker)).toBeUndefined();
  });
});

describe('default times: the value of the option', () => {
  const bounds: TimeOptions = { minTime: plainTime(9, 0), maxTime: plainTime(17, 0) };

  it.each([
    [plainTime(6, 0), plainTime(9, 0)],
    [plainTime(22, 0), plainTime(17, 0)],
    [plainTime(9, 30, 15), plainTime(9, 30, 15)],
  ])('keeps %o inside the bounds', (defaultStartTime, expected) => {
    const picker = engine({ mode: 'single' }, { ...bounds, defaultStartTime });
    picker.select(sep(10));
    expect(timesOf(picker)?.start).toEqual(expected);
  });

  it.each([
    ['a missing hour', { minute: 30 }],
    ['an hour past the day', { hour: 24, minute: 0, second: 0 }],
    ['a negative hour', { hour: -1, minute: 0, second: 0 }],
    ['a fraction', { hour: 10.5, minute: 0, second: 0 }],
    ['a minute past the hour', { hour: 10, minute: 60, second: 0 }],
    ['NaN', { hour: 10, minute: Number.NaN, second: 0 }],
    ['numbers in text', { hour: '10', minute: '0', second: '0' }],
    ['a big integer', { hour: BigInt(10), minute: 0, second: 0 }],
    ['text', '10:00'],
    ['null', null],
  ])('ignores %s', (_name, value) => {
    const picker = engine({ mode: 'single' }, { defaultStartTime: value as unknown as PlainTime });
    picker.select(sep(10));
    expect(picker.getSnapshot().value.dates).toHaveLength(1);
    expect(timesOf(picker)).toBeUndefined();
  });

  it('reads a minute and a second that are left out as 0', () => {
    const defaultStartTime = { hour: 10 } as PlainTime;
    const picker = engine({ mode: 'single' }, { defaultStartTime });
    picker.select(sep(10));
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('stores a frozen copy and leaves the object of the host alone', () => {
    const defaultStartTime = { hour: 10, minute: 0, second: 0 };
    const picker = engine({ mode: 'single' }, { defaultStartTime });
    picker.select(sep(10));
    expect(Object.isFrozen(timesOf(picker)?.start)).toBe(true);
    expect(Object.isFrozen(defaultStartTime)).toBe(false);
    defaultStartTime.hour = 11;
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('ignores a default that only Object.prototype supplies', () => {
    const picker = createDatePicker({ today: TODAY, mode: 'single', time: { enabled: true } });
    polluting('defaultStartTime', TWO, () => picker.select(sep(10)));
    expect(timesOf(picker)).toBeUndefined();
  });

  it('ignores a switch that only Object.prototype supplies', () => {
    const time: TimeOptions = { defaultStartTime: TEN };
    const picker = createDatePicker({ today: TODAY, mode: 'single', time });
    polluting('enabled', true, () => picker.select(sep(10)));
    expect(timesOf(picker)).toBeUndefined();
  });

  it('ignores a second that only Object.prototype supplies', () => {
    const defaultStartTime = { hour: 10, minute: 0 } as PlainTime;
    const picker = engine({ mode: 'single' }, { defaultStartTime });
    polluting('second', 42, () => picker.select(sep(10)));
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('follows a new option', () => {
    const picker = engine({ mode: 'single' });
    picker.setOptions({ time: { enabled: true, defaultStartTime: TWO } });
    picker.select(sep(10));
    expect(timesOf(picker)?.start).toEqual(TWO);
  });
});

describe('valueToRestore', () => {
  const plain: SelectionValue = { dates: [sep(10)], range: { start: null, end: null } };
  const timed: SelectionValue = { ...plain, times: { start: TEN, end: null } };
  const none = { start: null, end: null };

  it('returns a value with times of its own as it is', () => {
    expect(valueToRestore(timed, plain, { enabled: true })).toBe(timed);
  });

  it('says that a value has no times when some may have been chosen since', () => {
    expect(valueToRestore(plain, timed, undefined).times).toEqual(none);
    expect(valueToRestore(plain, plain, { enabled: true }).times).toEqual(none);
  });

  it('returns the value as it is when no time is involved', () => {
    expect(valueToRestore(plain, plain, undefined)).toBe(plain);
    expect(valueToRestore(plain, plain, { enabled: false })).toBe(plain);
  });
});
