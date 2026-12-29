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

/** A stay of two nights with a start and an end time. */
const booking = (day: number, hour: number): SelectionValue => ({
  dates: [],
  range: { start: sep(day), end: sep(day + 2) },
  times: { start: plainTime(hour, 0), end: plainTime(hour + 2, 0) },
});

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

  it('keeps a time chosen before for the end a preset leaves out', () => {
    const picker = engine({ mode: 'range', presets: [stay({ start: TWO, end: null })] });
    picker.setTime('end', TEN);
    picker.applyPreset('stay');
    expect(timesOf(picker)).toEqual({ start: TWO, end: TEN });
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

describe('default times: taking a date out of a list', () => {
  const dates = [sep(10), sep(12)];

  it('adds no time to the dates that stay', () => {
    const onChange = vi.fn<OnChange>();
    const picker = engine({ mode: 'multiple', defaultValue: dates, onChange });
    picker.select(sep(12));
    expect(onChange.mock.calls[0]?.[1].reason).toBe('deselect');
    expect(onChange.mock.calls[0]?.[0].dates).toEqual([sep(10)]);
    expect(timesOf(picker)).toBeUndefined();
  });

  it('keeps a chosen time and does not bring back a removed one', () => {
    const picker = engine({ mode: 'multiple', defaultValue: [...dates, sep(14)] });
    picker.setTime('start', TWO);
    picker.select(sep(12));
    expect(timesOf(picker)?.start).toEqual(TWO);
    picker.setTime('start', null);
    picker.select(sep(14));
    expect(timesOf(picker)?.start).toBeNull();
  });
});

describe('times: a host that stores only the date', () => {
  /** Passes every reported date back as ISO text, as a form field would. */
  function hosted(options: EngineOptions = {}, time: TimeOptions = {}): DatePickerEngineApi {
    const picker: DatePickerEngineApi = engine(
      {
        mode: 'single',
        value: null,
        onChange: (value) => {
          const date = value.dates[0];
          picker.setOptions({ value: date ? toISODate(date) : null });
        },
        ...options,
      },
      time,
    );
    return picker;
  }

  it('shows the default once the host passes the picked date back', () => {
    const picker = hosted();
    picker.select(sep(10));
    expect(picker.getSnapshot().value.dates).toEqual([sep(10)]);
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  // The ISO text stays the same when only the time changes, so the host passes nothing new.
  it('shows a time that is changed and keeps it for the next date', () => {
    const picker = hosted();
    picker.select(sep(10));
    picker.setTime('start', TWO);
    expect(timesOf(picker)?.start).toEqual(TWO);
    picker.select(sep(12));
    expect(picker.getSnapshot().value.dates).toEqual([sep(12)]);
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('shows a time that is chosen before the date', () => {
    const picker = hosted();
    picker.setTime('start', TWO);
    expect(timesOf(picker)?.start).toEqual(TWO);
    picker.select(sep(10));
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('gives a range its times when the host passes both ends back', () => {
    const picker: DatePickerEngineApi = engine({
      mode: 'range',
      value: { start: null, end: null },
      onChange: ({ range }) => {
        picker.setOptions({ value: { start: range.start, end: range.end } });
      },
    });
    picker.setTime('end', TWO);
    // A host that builds the object while it draws passes a new empty one each time.
    picker.setOptions({ value: { start: null, end: null } });
    expect(timesOf(picker)).toEqual({ start: null, end: TWO });
    picker.select(sep(10));
    picker.select(sep(14));
    expect(timesOf(picker)).toEqual({ start: TEN, end: TWO });
  });

  it('drops the times when the host empties the selection', () => {
    const picker = hosted();
    picker.select(sep(10));
    picker.setTime('start', TWO);
    picker.setOptions({ value: null });
    expect(timesOf(picker)).toBeUndefined();
    picker.setOptions({ value: '2026-09-10' });
    expect(timesOf(picker)).toBeUndefined();
    picker.select(sep(12));
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('gives a date the host sets later no default from an earlier pick', () => {
    const picker = hosted();
    picker.select(sep(10));
    picker.setOptions({ value: null });
    picker.setOptions({ value: '2026-09-10' });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('keeps a chosen time when the user takes the date out', () => {
    const picker = hosted();
    picker.select(sep(10));
    picker.setTime('start', TWO);
    picker.select(sep(10));
    expect(picker.getSnapshot().isEmpty).toBe(true);
    picker.select(sep(12));
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('drops the times on a clear', () => {
    const picker = hosted();
    picker.select(sep(10));
    picker.clear();
    expect(picker.getSnapshot().isEmpty).toBe(true);
    expect(timesOf(picker)).toBeUndefined();
  });
});

describe('times: a host that refuses a pick', () => {
  const stay = { start: sep(10), end: sep(14) };

  it('leaves no default behind for the time that is chosen next', () => {
    const onChange = vi.fn<OnChange>();
    const picker = engine({ mode: 'range', value: stay, onChange });
    picker.select(sep(20));
    expect(onChange.mock.calls[0]?.[0].times).toEqual({ start: TEN, end: null });
    expect(timesOf(picker)).toBeUndefined();

    picker.setTime('end', TWO);
    expect(onChange.mock.calls[1]?.[0].range).toEqual(stay);
    expect(onChange.mock.calls[1]?.[0].times).toEqual({ start: null, end: TWO });
  });

  it('leaves no default behind for another value of the host', () => {
    const picker = engine({ mode: 'range', value: stay });
    picker.select(sep(20));
    picker.setOptions({ value: { start: sep(1), end: sep(3) } });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('gives the default when the host accepts the pick later', () => {
    const picker = engine({ mode: 'single', value: sep(1) });
    picker.select(sep(20));
    // The host draws the picker again before it has decided.
    picker.setOptions({ value: sep(1) });
    expect(timesOf(picker)).toBeUndefined();
    picker.setOptions({ value: sep(20) });
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('leaves no default of a preset behind for another value of the host', () => {
    const next = { id: 'next', label: 'Next', getValue: () => sep(8) };
    const picker = engine({ mode: 'single', value: sep(1), presets: [next] });
    picker.applyPreset('next');
    picker.setOptions({ value: sep(2) });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('leaves no default behind once the host moved on', () => {
    const picker = engine({ mode: 'single', value: sep(1) });
    picker.select(sep(20));
    picker.setOptions({ value: sep(2) });
    picker.setOptions({ value: sep(20) });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('gives each pick its times when the host answers late and in order', () => {
    const picker = engine({ mode: 'range', value: null });
    picker.parseInput('Sep 10 to Sep 14');
    picker.setOptions({ value: { start: sep(10), end: null } });
    expect(timesOf(picker)).toEqual({ start: TEN, end: null });
    picker.setOptions({ value: { start: sep(10), end: sep(14) } });
    expect(timesOf(picker)).toEqual({ start: TEN, end: NOON });
  });

  it('remembers the last picks of a host that refuses them all', () => {
    const picker = engine({ mode: 'single', value: sep(1) });
    for (let date = 2; date <= 30; date += 1) picker.select(sep(date));
    picker.setOptions({ value: sep(2) });
    expect(timesOf(picker)).toBeUndefined();
    for (let date = 3; date <= 30; date += 1) picker.select(sep(date));
    picker.setOptions({ value: sep(30) });
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('keeps the time that is chosen before the host accepts', () => {
    const picker = engine({ mode: 'single', value: sep(1) });
    picker.select(sep(20));
    picker.setTime('start', TWO);
    picker.setOptions({ value: sep(20) });
    expect(timesOf(picker)?.start).toEqual(TWO);
  });
});

describe('times: a host that stores the times', () => {
  const stay: DatePreset = {
    id: 'stay',
    label: 'Stay',
    getValue: () => ({ dates: [], range: { start: sep(20), end: sep(24) } }),
  };

  it('decides about a changed time', () => {
    const onChange = vi.fn<OnChange>();
    const picker = engine({ mode: 'range', value: booking(1, 14), onChange });
    picker.setTime('start', NOON);
    expect(onChange.mock.calls[0]?.[0].times?.start).toEqual(NOON);
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('decides about the times as soon as its value carries them, and only then', () => {
    const picker = engine({ mode: 'range', value: null });
    picker.setOptions({ value: booking(1, 14) });
    picker.setTime('start', NOON);
    expect(timesOf(picker)?.start).toEqual(TWO);
    picker.setOptions({ value: { start: sep(5), end: sep(7) } });
    picker.setTime('start', NOON);
    expect(timesOf(picker)?.start).toEqual(NOON);
  });

  // Another record that has no time must not show the time of the record before it.
  it('takes its times along when it moves on to a value without any', () => {
    const picker = engine({ mode: 'range', value: booking(1, 14) });
    picker.setOptions({ value: { start: sep(5), end: sep(7) } });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('forgets the times of a pick once it answered with its own', () => {
    const picker = engine({ mode: 'range', value: booking(1, 14) });
    const picked = { start: sep(20), end: null };
    picker.select(sep(20));
    picker.setOptions({ value: { ...booking(20, 8), range: picked } });
    expect(timesOf(picker)?.start).toEqual(plainTime(8, 0));
    picker.setOptions({ value: picked });
    expect(timesOf(picker)).toBeUndefined();
  });

  // The first value has no time, so the picker stores the chosen time before it is answered.
  it.each([1, 2])('takes a time away again after %i accepted changes', (changes) => {
    const day = { dates: [sep(5)], range: { start: null, end: null } };
    const picker = engine({ mode: 'single', value: day });
    picker.setOptions({
      onChange: (value) => {
        picker.setOptions({ value });
      },
    });
    for (let hour = 14; hour < 14 + changes; hour += 1) picker.setTime('start', plainTime(hour, 0));
    expect(timesOf(picker)?.start).toEqual(plainTime(13 + changes, 0));
    picker.setOptions({ value: { ...day } });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('gives a preset the time on screen after a preset with a time was refused', () => {
    const evening = { id: 'evening', label: 'Evening', getValue: () => booking(6, 20) };
    const next = { id: 'next', label: 'Next', getValue: () => ({ start: sep(8), end: sep(9) }) };
    const onChange = vi.fn<OnChange>();
    const presets = [evening, next];
    const picker = engine({ mode: 'range', value: booking(1, 14), presets, onChange });
    picker.applyPreset('evening');
    picker.applyPreset('next');
    expect(onChange.mock.lastCall?.[0].times?.start).toEqual(TWO);
  });

  it('keeps the last time while it answers earlier changes one by one', () => {
    const day = { dates: [sep(5)], range: { start: null, end: null } };
    const told: SelectionValue[] = [];
    const onChange: OnChange = (value) => told.push(value);
    const picker = engine({ mode: 'single', value: day, onChange });
    picker.setTime('start', TWO);
    picker.setValue({ ...day, dates: [sep(6)], times: { start: NOON, end: null } });
    picker.setValue({ ...day, dates: [sep(7)], times: { start: TEN, end: null } });
    picker.setOptions({ value: told[0]! });
    picker.setOptions({ value: told[1]! });
    picker.setValue(sep(8));
    expect(told.at(-1)?.times?.start).toEqual(TEN);
  });

  it('forgets a report once it was answered', () => {
    const picker = engine({ mode: 'range', value: booking(1, 14) });
    const picked = { start: sep(20), end: null };
    picker.select(sep(20));
    picker.setOptions({ value: { ...booking(20, 14), range: picked } });
    picker.setOptions({ value: picked });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('keeps the times when it passes back only the dates of a pick', () => {
    const picker = engine({ mode: 'range', value: booking(1, 14) });
    picker.select(sep(20));
    picker.setOptions({ value: { start: sep(20), end: null } });
    expect(timesOf(picker)).toEqual({ start: TWO, end: plainTime(16, 0) });
  });

  it('keeps the times on screen for a preset, not those of an earlier value', () => {
    const onChange = vi.fn<OnChange>();
    const picker = engine({ mode: 'range', value: null, presets: [stay], onChange });
    picker.setTime('start', NOON);
    picker.setOptions({ value: booking(1, 14) });
    picker.applyPreset('stay');
    expect(onChange.mock.calls.at(-1)?.[0].times).toEqual({ start: TWO, end: plainTime(16, 0) });
  });
});

describe('times: two calls before the host answers', () => {
  it('keeps a time that was set just before the value', () => {
    const picker = engine({ mode: 'range', value: booking(1, 14) });
    picker.setTime('start', TEN);
    picker.setValue({ start: sep(20), end: sep(22) });
    picker.setOptions({ value: { start: sep(20), end: sep(22) } });
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('takes over a time that the host changed itself', () => {
    const picker = engine({ mode: 'range', value: booking(1, 14) });
    picker.setOptions({ value: booking(1, 10) });
    picker.setValue({ start: sep(20), end: sep(22) });
    picker.setOptions({ value: { start: sep(20), end: sep(22) } });
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('keeps an accepted default after the same preset was applied twice', () => {
    const next = { id: 'next', label: 'Next', getValue: () => sep(8) };
    const picker = engine({ mode: 'single', value: '2026-09-01', presets: [next] });
    picker.applyPreset('next');
    picker.applyPreset('next');
    picker.setOptions({ value: '2026-09-08' });
    picker.setValue('2026-09-20');
    picker.setOptions({ value: '2026-09-20' });
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('keeps the time of a value for the next value', () => {
    const picker = engine({ mode: 'range', value: { start: sep(1), end: sep(3) } });
    picker.setValue(booking(8, 14));
    picker.setValue({ start: sep(20), end: sep(22) });
    picker.setOptions({ value: { start: sep(20), end: sep(22) } });
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('drops the time for each preset that follows clear', () => {
    const presetFor = (day: number): DatePreset => ({
      id: String(day),
      label: String(day),
      getValue: () => sep(day),
    });
    const presets = [presetFor(8), presetFor(9)];
    const picker = createDatePicker({ mode: 'single', today: TODAY, value: '2026-09-01', presets });
    picker.setTime('start', TWO);
    picker.clear();
    picker.applyPreset('8');
    picker.applyPreset('9');
    picker.setOptions({ value: '2026-09-09' });
    expect(timesOf(picker)?.start ?? null).toBeNull();
  });

  it('brings the time back when the host answers clear and the old value late', () => {
    const old = { start: sep(1), end: sep(3) };
    const picker = engine({ mode: 'range', value: old });
    picker.setTime('start', TWO);
    const { value } = picker.getSnapshot();
    picker.clear();
    picker.setValue(value);
    picker.setOptions({ value: null });
    picker.setOptions({ value: { ...old } });
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('drops the time for a value that follows clear', () => {
    const picker = engine({ mode: 'single', value: '2026-09-01' });
    picker.setTime('start', TWO);
    picker.clear();
    picker.setValue('2026-09-08');
    picker.setOptions({ value: '2026-09-08' });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('drops the time when the host clears and then sets its own value', () => {
    const picker = engine({ mode: 'single', value: '2026-09-01' });
    picker.setTime('start', TWO);
    picker.clear();
    picker.setOptions({ value: '2026-09-08' });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('keeps the time when the host draws the old value instead of the cleared one', () => {
    const picker = engine({ mode: 'single', value: '2026-09-01' });
    picker.setTime('start', TWO);
    picker.clear();
    picker.setOptions({ value: sep(1) });
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('gives a preset that follows clear the default', () => {
    const next = { id: 'next', label: 'Next', getValue: () => sep(8) };
    const picker = engine({ mode: 'single', value: '2026-09-01', presets: [next] });
    picker.setTime('start', TWO);
    picker.clear();
    picker.applyPreset('next');
    picker.setOptions({ value: '2026-09-08' });
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('gives a preset the time on screen, not one the host refused', () => {
    const next = {
      id: 'next',
      label: 'Next',
      getValue: () => ({ start: sep(8), end: sep(10) }),
    };
    const picker = engine({ mode: 'range', value: booking(1, 14), presets: [next] });
    picker.setTime('start', TEN);
    picker.applyPreset('next');
    picker.setOptions({ value: { start: sep(8), end: sep(10) } });
    expect(timesOf(picker)?.start).toEqual(TWO);
  });
});

describe('times: a host that stops controlling the value for a while', () => {
  it('keeps a time that was chosen in between', () => {
    const picker = engine({ mode: 'range', value: booking(1, 14) });
    picker.setOptions({ value: undefined });
    picker.setTime('start', TEN);
    picker.setOptions({ value: { start: sep(1), end: sep(3) } });
    expect(timesOf(picker)?.start).toEqual(TEN);
  });

  it('forgets what waited for an answer', () => {
    const picker = engine({ mode: 'single', value: '2026-09-01' });
    picker.select(sep(20));
    picker.setOptions({ value: undefined });
    picker.setOptions({ value: '2026-09-20' });
    expect(timesOf(picker)).toBeUndefined();
  });

  it('goes back to the time on screen when a value with another time waited', () => {
    const picker = engine({ mode: 'range', value: booking(1, 14) });
    picker.setValue(booking(8, 9));
    picker.setOptions({ value: undefined });
    picker.setValue({ start: sep(20), end: sep(22) });
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('drops the times of the last value when nothing was chosen in between', () => {
    const picker = engine({ mode: 'range', value: booking(1, 14) });
    picker.setOptions({ value: undefined });
    picker.setOptions({ value: { start: sep(20), end: sep(22) } });
    expect(timesOf(picker)).toBeUndefined();
  });
});

describe('times: values that carry none', () => {
  it('keeps the times of the picker for a new date', () => {
    const picker = engine({ mode: 'single' });
    picker.select(sep(10));
    picker.setValue(sep(20));
    expect(timesOf(picker)?.start).toEqual(TEN);
    picker.setValue({
      dates: [sep(21)],
      range: { start: null, end: null },
      times: { start: null, end: null },
    });
    expect(timesOf(picker)?.start).toBeNull();
  });

  it('drops the times when the value is emptied', () => {
    const picker = engine({ mode: 'single' });
    picker.select(sep(10));
    picker.setValue(null);
    expect(timesOf(picker)).toBeUndefined();
  });

  it('keeps the times of `defaultValue` for `setValue`', () => {
    const picker = engine({ mode: 'range', defaultValue: booking(1, 14) });
    picker.setValue({ start: sep(20), end: sep(22) });
    expect(timesOf(picker)?.start).toEqual(TWO);
  });

  it('drops a time that has no date when the value is emptied', () => {
    const picker = engine({ mode: 'single' });
    picker.setTime('start', TWO);
    picker.setValue(null);
    expect(timesOf(picker)).toBeUndefined();
  });

  it('reads a minute and a second that a host leaves out as 0', () => {
    const picker = engine({ mode: 'single' });
    picker.setTime('start', Object.freeze({ hour: 14 }) as PlainTime);
    expect(timesOf(picker)?.start).toEqual(TWO);
    polluting('second', 42, () => {
      picker.setTime('end', { hour: 12, minute: 0 } as PlainTime);
    });
    expect(timesOf(picker)?.end).toEqual(NOON);
  });

  it('compares a time or a bound with parts left out as if they were 0', () => {
    const time = { minTime: { hour: 10 }, maxTime: { hour: 14 } } as TimeOptions;
    const picker = engine({ mode: 'single' }, time);
    const set = (hour: number): PlainTime | null | undefined => {
      picker.setTime('start', { hour } as PlainTime);
      return timesOf(picker)?.start;
    };
    expect([set(9), set(12), set(15)]).toEqual([TEN, NOON, TWO]);
  });
});

describe('valueToRestore', () => {
  const plain: SelectionValue = { dates: [sep(10)], range: { start: null, end: null } };
  const timed: SelectionValue = { ...plain, times: { start: TEN, end: null } };
  const none = { start: null, end: null };

  it('returns a value with times of its own as it is', () => {
    expect(valueToRestore(timed, plain, { enabled: true })).toBe(timed);
  });

  it('says that a value has no times when some were chosen since', () => {
    expect(valueToRestore(plain, timed, undefined).times).toEqual(none);
  });

  // The host refused a preset that brought a time, so nothing on screen shows that time.
  it('says that a value has no times whenever the time selection is on', () => {
    const late = { id: 'late', label: 'Late', getValue: () => ({ ...timed, dates: [sep(8)] }) };
    const picker = engine({ mode: 'single', value: '2026-09-01', presets: [late] });
    const { value } = picker.getSnapshot();
    picker.applyPreset('late');
    picker.setValue(valueToRestore(value, picker.getSnapshot().value, { enabled: true }));
    expect(timesOf(picker)).toEqual(none);
  });

  it('returns the value as it is when no time is involved', () => {
    expect(valueToRestore(plain, plain, undefined)).toBe(plain);
    expect(valueToRestore(plain, plain, { enabled: false })).toBe(plain);
  });
});
