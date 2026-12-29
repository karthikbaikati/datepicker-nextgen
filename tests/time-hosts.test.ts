/**
 * The times of a controlled picker, for hosts that answer in different ways.
 *
 * One rule covers every order of calls: a host that accepts each change ends with the same
 * dates and times as a picker without a host that gets the same calls. It makes no
 * difference whether the host answers inside `onChange`, once after several calls as React
 * does, or late and in order. A second rule covers hosts that refuse a change. The calls
 * are random and the seeds are fixed, so a failure can be repeated.
 */
import { describe, expect, it } from 'vitest';
import { createDatePicker } from '../src/core/engine';
import { plainDate, plainTime, toISODate } from '../src/core/plain-date';
import type {
  DatePickerEngineApi,
  DatePreset,
  EngineOptions,
  PlainTime,
  SelectionValue,
  ValueInput,
} from '../src/core/types';

const SEEDS = 60;
const STEPS = 14;
/** The picker remembers this many changes that the host has not answered. */
const MOST_WAITING = 8;

type Answers = 'at once' | 'once per turn' | 'late and in order';
type Stores = 'the dates' | 'ISO text' | 'the times too';
type Mode = 'single' | 'range';

/** A small generator with a fixed sequence for each seed (mulberry32). */
function randomSource(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) % below;
  };
}

const sep = (day: number) => plainDate(2026, 9, day);

/** A date, or a range of two nights from it. With an hour it has a time for each end. */
function valueOf(mode: Mode, day: number, hour?: number): SelectionValue {
  const isRange = mode === 'range';
  return {
    dates: isRange ? [] : [sep(day)],
    range: isRange ? { start: sep(day), end: sep(day + 2) } : { start: null, end: null },
    ...(hour === undefined
      ? {}
      : { times: { start: plainTime(hour, 0), end: isRange ? plainTime(hour + 2, 0) : null } }),
  };
}

const presetsOf = (mode: Mode): DatePreset[] => [
  { id: 'plain', label: 'Plain', getValue: () => valueOf(mode, 3) },
  { id: 'timed', label: 'Timed', getValue: () => valueOf(mode, 4, 17) },
];

const show = (time: PlainTime | null | undefined): string => (time ? String(time.hour) : 'none');

/** The dates and the times of a picker as short text, such as `2026-09-03 at 17 and none`. */
function read(picker: DatePickerEngineApi): string {
  const { dates, range, times } = picker.getSnapshot().value;
  const days = [...dates, range.start, range.end].map((date) => (date ? toISODate(date) : '-'));
  return `${days.join(' ')} at ${show(times?.start)} and ${show(times?.end)}`;
}

function isEmpty(picker: DatePickerEngineApi): boolean {
  const { dates, range } = picker.getSnapshot().value;
  return dates.length === 0 && range.start === null;
}

/** What the host passes back for a value that `onChange` reported. */
function stored(value: SelectionValue, stores: Stores): ValueInput {
  if (stores === 'the times too') return value;
  const [date] = value.dates;
  const { start, end } = value.range;
  if (stores === 'ISO text') {
    if (date) return toISODate(date);
    return start ? { start: toISODate(start), end: end && toISODate(end) } : null;
  }
  if (date) return { ...date };
  return start ? { start, end } : null;
}

interface Setup {
  answers: Answers;
  stores: Stores;
  mode: Mode;
  defaults: boolean;
}

function run(seed: number, { answers, stores, mode, defaults }: Setup): void {
  const random = randomSource(seed);
  const options: EngineOptions = {
    mode,
    today: sep(1),
    locale: 'en-US',
    presets: presetsOf(mode),
    time: {
      enabled: true,
      ...(defaults ? { defaultStartTime: plainTime(10, 0), defaultEndTime: plainTime(11, 0) } : {}),
    },
  };

  let waiting: SelectionValue[] = [];
  let kept: ValueInput = null;
  const controlled = createDatePicker({
    ...options,
    value: null,
    onChange: (value) => {
      waiting.push(value);
      if (answers === 'at once') answer();
    },
  });
  const free = createDatePicker(options);

  /** The host passes back the next value it was told about, or only the last one. */
  function answer(): void {
    const next = answers === 'late and in order' ? waiting.shift() : waiting.pop();
    if (answers !== 'late and in order') waiting = [];
    if (!next) return;
    kept = stored(next, stores);
    controlled.setOptions({ value: kept });
  }

  const log: string[] = [];
  const both = (name: string, call: (picker: DatePickerEngineApi) => void): void => {
    log.push(name);
    call(controlled);
    call(free);
  };
  /** Set while a change waits that brought a time. A preset leaves that time out. */
  let timeWaits = false;

  for (let step = 0; step < STEPS; step += 1) {
    const idle = waiting.length === 0;
    if (idle) {
      timeWaits = false;
      expect(read(controlled), `seed ${String(seed)}: ${log.join(', ')}`).toBe(read(free));
    }
    const day = 1 + random(4);
    const hour = 13 + random(4);
    if (waiting.length === MOST_WAITING) answer();
    switch (random(10)) {
      case 0:
        // `clear` returns at once for a picker that shows no date.
        if (isEmpty(controlled) || isEmpty(free)) break;
        both('clear()', (picker) => {
          picker.clear();
        });
        break;
      case 1:
        // A default that the host has not accepted yet is not kept for `setValue`.
        if (defaults && !idle) break;
        both(`setValue(${String(day)})`, (picker) => {
          picker.setValue(valueOf(mode, day));
        });
        break;
      case 2:
        timeWaits = true;
        both(`setValue(${String(day)} at ${String(hour)})`, (picker) => {
          picker.setValue(valueOf(mode, day, hour));
        });
        break;
      case 3:
        both('setValue(null)', (picker) => {
          picker.setValue(null);
        });
        break;
      case 4: {
        if (timeWaits) break;
        const id = random(2) === 0 ? 'plain' : 'timed';
        timeWaits = id === 'timed';
        both(`applyPreset(${id})`, (picker) => {
          picker.applyPreset(id);
        });
        break;
      }
      case 5: {
        // A time belongs to the dates on screen, so the user sets it once they are there.
        if (!idle) break;
        const time = random(4) === 0 ? null : plainTime(hour, 0);
        timeWaits = true;
        const field = mode === 'range' && random(2) === 0 ? 'end' : 'start';
        both(`setTime(${field}, ${show(time)})`, (picker) => {
          picker.setTime(field, time);
        });
        break;
      }
      case 6:
        // A click also starts from what is on screen.
        if (!idle) break;
        both(`select(${String(day)})`, (picker) => {
          picker.select(sep(day));
        });
        break;
      case 7:
        // The host draws again before it answers, with an equal value in a new object.
        if (kept === null || typeof kept === 'string') break;
        log.push('draws again');
        controlled.setOptions({ value: { ...(kept as object) } as ValueInput });
        break;
      case 8: {
        // The host sets a value of its own that has no times. The times on screen stay when
        // the picker keeps them, and leave when they came with the last value of the host.
        if (!idle) break;
        // `onChange` never reported this date. A date it did report looks like an answer.
        const next = valueOf(mode, 5 + step);
        kept = stored(next, stores);
        log.push(`host sets ${String(5 + step)}`);
        controlled.setOptions({ value: kept });
        if (stores === 'the times too')
          free.setValue({ ...next, times: { start: null, end: null } });
        else free.setValue(next);
        break;
      }
      default:
        log.push('answers');
        answer();
    }
  }
  while (waiting.length > 0) answer();
  expect(read(controlled), `seed ${String(seed)}: ${log.join(', ')}`).toBe(read(free));
}

const ANSWERS: Answers[] = ['at once', 'once per turn', 'late and in order'];
const STORES: Stores[] = ['the dates', 'ISO text', 'the times too'];

describe.each(ANSWERS)('a host that answers %s', (answers) => {
  describe.each(STORES)('and stores %s', (stores) => {
    describe.each<Mode>(['single', 'range'])('in %s mode', (mode) => {
      it.each([false, true])('ends like a picker without a host (defaults: %s)', (defaults) => {
        for (let seed = 1; seed <= SEEDS; seed += 1) run(seed, { answers, stores, mode, defaults });
      });
    });
  });
});

/**
 * A second rule, for hosts that refuse some changes: a refused change leaves no trace. The
 * next click, preset or time gives the same result as in a picker that never got the
 * refused call.
 */
function runRefusing(seed: number, { stores, mode, defaults }: Omit<Setup, 'answers'>): void {
  const random = randomSource(seed);
  const options: EngineOptions = {
    mode,
    today: sep(1),
    locale: 'en-US',
    presets: presetsOf(mode),
    time: {
      enabled: true,
      ...(defaults ? { defaultStartTime: plainTime(10, 0), defaultEndTime: plainTime(11, 0) } : {}),
    },
  };
  const opening = valueOf(mode, 1, 9);
  let refuses = false;
  let kept = stored(opening, stores);
  const controlled = createDatePicker({
    ...options,
    value: kept,
    onChange: (value) => {
      if (!refuses) kept = stored(value, stores);
      // A host that refuses may draw its old value again, or do nothing.
      else if (random(2) === 0 || kept === null || typeof kept === 'string') return;
      else kept = { ...(kept as object) } as ValueInput;
      controlled.setOptions({ value: kept });
    },
  });
  const free = createDatePicker({
    ...options,
    defaultValue: stores === 'the times too' ? opening : valueOf(mode, 1),
  });

  const log: string[] = [];
  for (let step = 0; step < STEPS; step += 1) {
    const day = 1 + random(4);
    const hour = 13 + random(4);
    const field = mode === 'range' && random(2) === 0 ? 'end' : 'start';
    const id = random(2) === 0 ? 'plain' : 'timed';
    const calls: [string, (picker: DatePickerEngineApi) => void][] = [
      [`applyPreset(${id})`, (picker) => picker.applyPreset(id)],
      [`setTime(${field}, ${String(hour)})`, (picker) => picker.setTime(field, plainTime(hour, 0))],
      [
        `setValue(${String(day)} at ${String(hour)})`,
        (picker) => picker.setValue(valueOf(mode, day, hour)),
      ],
      // A refused click still moves the pending start of a range, so ranges get none.
      [`select(${String(day)})`, (picker) => void (mode === 'single' && picker.select(sep(day)))],
    ];
    const [name, call] = calls[random(calls.length)]!;

    // A host that stores only the dates is not asked about a change of the time alone.
    const before = read(controlled).split(' at ')[0];
    const probe = createDatePicker({ ...options, defaultValue: controlled.getSnapshot().value });
    call(probe);
    const changesDates = read(probe).split(' at ')[0] !== before;
    refuses = random(3) === 0 && (stores === 'the times too' || changesDates);

    log.push(refuses ? `${name} refused` : name);
    call(controlled);
    if (!refuses) call(free);
    expect(read(controlled), `seed ${String(seed)}: ${log.join(', ')}`).toBe(read(free));
  }
}

describe.each(STORES)('a host that refuses some changes and stores %s', (stores) => {
  describe.each<Mode>(['single', 'range'])('in %s mode', (mode) => {
    it.each([false, true])('sees no trace of a refused change (defaults: %s)', (defaults) => {
      for (let seed = 1; seed <= SEEDS; seed += 1) runRefusing(seed, { stores, mode, defaults });
    });
  });
});
