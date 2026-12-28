/**
 * Regression suite for the presets on a page where another script has added keys
 * to `Object.prototype`.
 *
 * Each block pins one place that took such a key for something the host had set:
 * the options of a preset factory, the presets the library ships, the definition
 * given to `createPreset`, and the shape test that decides whether an entry of a
 * preset list is a preset.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDatePicker } from '../src/core/engine';
import { plainDate, toISODate } from '../src/core/plain-date';
import {
  builtInPresets,
  createPreset,
  daysPreset,
  lastNDaysPreset,
  monthPreset,
  nextNDaysPreset,
  nightsPreset,
  normalizePresetResult,
  normalizePresets,
  quarterPreset,
  resolvePresets,
  weekendPreset,
  yearPreset,
} from '../src/core/presets';
import type { DurationPresetOptions } from '../src/core/presets';
import type { DatePreset, PlainDate, PresetContext, SelectionValue } from '../src/core/types';

/** 2026-09-04 is a Friday. */
const TODAY = plainDate(2026, 9, 4);

/** The naming options of a factory, as another script would plant them. */
const NAMING = { id: 'planted', label: 'Planted', hint: 'planted' };

/** The "1 week" chip the library ships. It is built with no `from` option. */
const ONE_WEEK = builtInPresets['1-week'] as DatePreset;

function sep(day: number): PlainDate {
  return plainDate(2026, 9, day);
}

/** The context of an empty range picker on `TODAY`. Every field is set. */
function context(over: Partial<PresetContext> = {}): PresetContext {
  return {
    today: TODAY,
    mode: 'range',
    value: { dates: [], range: { start: null, end: null } },
    anchor: null,
    focusedDate: TODAY,
    firstDayOfWeek: 0,
    rangeSemantics: 'nights',
    clamp: (value) => value,
    ...over,
  };
}

/** `"2026-09-04..2026-09-11"` for a range, `"2026-09-04.."` for a start alone. */
function asRange(value: SelectionValue | null): string | null {
  if (!value) return null;
  const { start, end } = value.range;
  return `${start ? toISODate(start) : ''}..${end ? toISODate(end) : ''}`;
}

/** The range `preset` produces in `ctx`. */
function run(preset: DatePreset, ctx: PresetContext = context()): string | null {
  return asRange(normalizePresetResult(preset.getValue(ctx), ctx.mode));
}

const plantedKeys = new Set<string>();

function unplant(): void {
  for (const key of plantedKeys) Reflect.deleteProperty(Object.prototype, key);
  plantedKeys.clear();
}

function plant(entries: Record<string, unknown>): void {
  for (const key of Object.keys(entries)) {
    plantedKeys.add(key);
    Reflect.set(Object.prototype, key, entries[key]);
  }
}

/**
 * Runs `fn` while `Object.prototype` carries `entries` and removes them before it
 * returns. Assertions belong after the call, where the test runner works on a
 * clean prototype again.
 */
function withPollution<T>(entries: Record<string, unknown>, fn: () => T): T {
  try {
    plant(entries);
    return fn();
  } finally {
    unplant();
  }
}

afterEach(() => {
  // A second sweep, so a planted key can never outlive the test that planted it.
  unplant();
});

/* -------------------------------------------------------------------------- */
/*                          The options of a factory                          */
/* -------------------------------------------------------------------------- */

describe('presets: a factory reads its options from the options object only', () => {
  /** Every exported factory, called with no naming option. */
  const FACTORIES: readonly [name: string, build: () => DatePreset][] = [
    ['nightsPreset', () => nightsPreset(3)],
    ['daysPreset', () => daysPreset(3)],
    ['lastNDaysPreset', () => lastNDaysPreset(7)],
    ['nextNDaysPreset', () => nextNDaysPreset(7)],
    ['weekendPreset', () => weekendPreset()],
    ['monthPreset', () => monthPreset(-1)],
    ['quarterPreset', () => quarterPreset(0)],
    ['yearPreset', () => yearPreset(1)],
  ];

  it.each(FACTORIES)('%s takes no id, label or hint from the prototype', (_name, build) => {
    const clean = build();
    const built = withPollution(NAMING, build);
    expect(built.id).toBe(clean.id);
    expect(built.label).toBe(clean.label);
    expect(built.hint).toBe(clean.hint);
  });

  it('names a stay by its length with a planted id, label and hint', () => {
    const preset = withPollution(NAMING, () => nightsPreset(3));
    expect(preset.id).toBe('3-nights');
    expect(preset.label).toBe('3 nights');
    expect(preset.hint).toBeUndefined();
  });

  it('gives each preset its own id, so a preset list keeps them all', () => {
    const build = (): DatePreset[] => [nightsPreset(3), daysPreset(3), monthPreset(0)];
    const kept = normalizePresets(withPollution({ id: 'planted' }, build));
    expect(kept.map((preset) => preset.id)).toEqual(['3-nights', '3-days', 'this-month']);
  });

  it('offers the coming weekend with a planted offset', () => {
    const preset = withPollution({ offset: 3 }, () => weekendPreset());
    expect(preset.id).toBe('this-weekend');
    expect(preset.label).toBe('Weekend');
    expect(run(preset)).toBe('2026-09-04..2026-09-06');
  });

  it('keeps the hint of the weekend with a planted hint', () => {
    const preset = withPollution({ hint: 'planted' }, () => weekendPreset());
    expect(preset.hint).toBe(weekendPreset().hint);
  });

  it('keeps today in a rolling window with a planted includeToday flag', () => {
    const last = withPollution({ includeToday: false }, () => lastNDaysPreset(7));
    const next = withPollution({ includeToday: false }, () => nextNDaysPreset(7));
    expect(run(last)).toBe('2026-08-29..2026-09-04');
    expect(run(next)).toBe('2026-09-04..2026-09-10');
  });

  it('starts a stay at the check-in with a planted from option', () => {
    const ctx = context({ anchor: sep(20) });
    const nights = withPollution({ from: 'today' }, () => run(nightsPreset(2), ctx));
    const days = withPollution({ from: 'today' }, () => run(daysPreset(2), ctx));
    const shipped = withPollution({ from: 'today' }, () => run(ONE_WEEK, ctx));
    expect(nights).toBe('2026-09-20..2026-09-22');
    expect(days).toBe('2026-09-20..2026-09-22');
    expect(shipped).toBe('2026-09-20..2026-09-27');
  });

  it('extends a shipped stay from the check-in the user picked', () => {
    const picker = createDatePicker({
      today: TODAY,
      locale: 'en-US',
      mode: 'range',
      presets: [ONE_WEEK],
    });
    picker.select(sep(20));
    withPollution({ from: 'today' }, () => picker.applyPreset('1-week'));
    expect(asRange(picker.getSnapshot().value)).toBe('2026-09-20..2026-09-27');
  });

  it('still reads the options the host did set', () => {
    const planted = { ...NAMING, from: 'today', includeToday: true, offset: 3 };
    const own: DurationPresetOptions = { id: 'own', label: 'Own', hint: 'Mine', from: 'focused' };
    const ctx = context({ anchor: sep(20), focusedDate: sep(2) });

    const stay = withPollution(planted, () => nightsPreset(2, own));
    const range = withPollution(planted, () => run(stay, ctx));
    const weekend = withPollution(planted, () => weekendPreset({ offset: 1 }));
    const rolling = withPollution(planted, () => lastNDaysPreset(7, { includeToday: false }));

    expect(stay.id).toBe('own');
    expect(stay.label).toBe('Own');
    expect(stay.hint).toBe('Mine');
    expect(range).toBe('2026-09-02..2026-09-04');
    expect(run(weekend)).toBe('2026-09-11..2026-09-13');
    expect(run(rolling)).toBe('2026-08-28..2026-09-03');
  });

  it('still reads options a class supplies through getters', () => {
    class Naming {
      get id(): string {
        return 'from-class';
      }

      get label(): string {
        return 'From a class';
      }

      get hint(): string {
        return 'Set by a class';
      }
    }
    const preset = withPollution(NAMING, () => monthPreset(0, new Naming()));
    expect(preset.id).toBe('from-class');
    expect(preset.label).toBe('From a class');
    expect(preset.hint).toBe('Set by a class');
  });
});

/* -------------------------------------------------------------------------- */
/*                         The presets the library ships                      */
/* -------------------------------------------------------------------------- */

describe('presets: the shipped presets are named by the library only', () => {
  /** Every shipped preset with its name in the table, its id, its label and its hint. */
  function named(presets: Record<string, DatePreset>): unknown[] {
    return Object.entries(presets).map(([key, { id, label, hint }]) => [key, id, label, hint]);
  }

  it('builds them the same when the prototype has an id before the library loads', async () => {
    let skipped = 0;
    vi.resetModules();
    vi.doMock('../src/core/plain-date', async (importOriginal) => {
      const original = await importOriginal<typeof import('../src/core/plain-date')>();
      return {
        ...original,
        // The shipped presets are built in one synchronous run, and each of them comes
        // through here. The keys are gone again as soon as that run ends, so the code
        // that loads the modules never meets them.
        fromObjectPrototype: (value: object, key: string): boolean => {
          plant(NAMING);
          queueMicrotask(unplant);
          const planted = original.fromObjectPrototype(value, key);
          if (planted) skipped += 1;
          return planted;
        },
      };
    });
    try {
      const loaded = await import('../src/core/presets');
      expect(skipped).toBeGreaterThan(0);
      expect(named(loaded.builtInPresets)).toEqual(named(builtInPresets));
      expect(loaded.builtInPresets['this-week']?.id).toBe('this-week');
      expect(loaded.builtInPresets['next-week']?.id).toBe('next-week');
    } finally {
      vi.doUnmock('../src/core/plain-date');
      vi.resetModules();
      unplant();
    }
  });
});

/* -------------------------------------------------------------------------- */
/*                      The definition given to createPreset                  */
/* -------------------------------------------------------------------------- */

describe('presets: createPreset reads the definition itself', () => {
  it('falls back to the id when only the prototype supplies a label', () => {
    const def = { id: 'x', getValue: () => null } as unknown as DatePreset;
    const preset = withPollution({ label: 'Planted' }, () => createPreset(def));
    expect(preset.label).toBe('x');
  });

  it('rejects a definition whose id only the prototype supplies', () => {
    const def = { label: 'No id', getValue: () => null } as unknown as DatePreset;
    expect(() => withPollution({ id: 'planted' }, () => createPreset(def))).toThrow(TypeError);
  });

  it('rejects a definition whose getValue only the prototype supplies', () => {
    const def = { id: 'x', label: 'No value' } as unknown as DatePreset;
    const planted = { getValue: () => sep(10) };
    expect(() => withPollution(planted, () => createPreset(def))).toThrow(TypeError);
  });

  it('still reads the fields a definition sets itself', () => {
    const def: DatePreset = { id: 'own', label: 'Own', hint: 'Mine', getValue: () => sep(10) };
    const planted = { ...NAMING, getValue: () => null };
    const preset = withPollution(planted, () => createPreset(def));
    expect(preset.id).toBe('own');
    expect(preset.label).toBe('Own');
    expect(preset.hint).toBe('Mine');
    expect(preset.getValue).toBe(def.getValue);
    expect(Object.isFrozen(preset)).toBe(true);
  });

  it('still reads an id and a label a class supplies through getters', () => {
    class Chip {
      readonly getValue = (): PlainDate => sep(10);

      get id(): string {
        return 'from-class';
      }

      get label(): string {
        return 'From a class';
      }
    }
    const preset = withPollution(NAMING, () => createPreset(new Chip()));
    expect(preset.id).toBe('from-class');
    expect(preset.label).toBe('From a class');
    expect(run(preset)).toBe('2026-09-10..');
  });
});

/* -------------------------------------------------------------------------- */
/*                         What counts as a preset                            */
/* -------------------------------------------------------------------------- */

describe('presets: an entry is a preset only by its own id and getValue', () => {
  const planted = { id: 'planted', getValue: () => sep(10) };

  it('takes no empty object for a preset', () => {
    const entries = [{}] as unknown as DatePreset[];
    const kept = withPollution(planted, () => normalizePresets(entries));
    expect(kept).toEqual([]);
  });

  it('drops an entry with no id of its own', () => {
    const entries = [{ label: 'No id', getValue: () => sep(10) }] as unknown as DatePreset[];
    const kept = withPollution({ id: 'planted' }, () => normalizePresets(entries));
    expect(kept).toEqual([]);
  });

  it('drops an entry with no getValue of its own', () => {
    const entries = [{ id: 'half', label: 'Half' }] as unknown as DatePreset[];
    const kept = withPollution({ getValue: () => sep(10) }, () => normalizePresets(entries));
    expect(kept).toEqual([]);
  });

  it('resolves no chip for an entry that is not a preset', () => {
    const ctx = context({ mode: 'single' });
    const entries = [{}, { id: 'half' }] as unknown as DatePreset[];
    const chips = withPollution(planted, () => resolvePresets(entries, ctx, ctx.value, 'en-US'));
    expect(chips).toEqual([]);
  });

  it('still takes the presets a host lists', () => {
    const own: DatePreset = { id: 'own', label: 'Own', getValue: () => sep(10) };
    const entries = [own, 'today', {}] as unknown as (DatePreset | string)[];
    const kept = withPollution(planted, () => normalizePresets(entries));
    expect(kept.map((preset) => preset.id)).toEqual(['own', 'today']);
  });

  it('still takes a preset whose id and getValue come from a class', () => {
    class Chip {
      get id(): string {
        return 'from-class';
      }

      get label(): string {
        return 'From a class';
      }

      getValue(): PlainDate {
        return sep(10);
      }
    }
    const chip = new Chip();
    const kept = withPollution(planted, () => normalizePresets([chip]));
    expect(kept).toHaveLength(1);
    expect(kept[0]).toBe(chip);
  });
});
