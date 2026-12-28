/**
 * Hardening tests for the locale services, the memo tables behind them and the
 * plain-date guards. There is one block per defect that was fixed:
 *
 *   1. memo tables keyed by host text had no size limit,
 *   2. `resolveLocale` let any value through as a formatter and cache key,
 *   3. `Intl` option objects inherited from a polluted `Object.prototype`,
 *   4. `isPlainDate` accepted fields that only `Object.prototype` supplied,
 *   5. `eachDayOfInterval` never finished for a step below 1,
 *   6. `today` handed any value to `Intl` as a time zone name,
 *   7. the calendar took the `holiday` flag of a `dayMeta` result from
 *      `Object.prototype`,
 *   8. the library adapter took the `isValid` flag of a value from
 *      `Object.prototype`.
 *
 * Heavy cases are wall-clock budgeted, the same way as in `security.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createLibraryAdapter } from '../src/core/adapters';
import { remember } from '../src/core/bounded-cache';
import { createDatePicker as createEngine } from '../src/core/engine';
import {
  MAX_FORMATTERS,
  MAX_LOCALE_LENGTH,
  MAX_WEEK_INFO_ENTRIES,
  clearIntlCaches,
  defaultFormatters,
  defaultLabels,
  formatDate,
  isRTL,
  localeFirstDayOfWeek,
  localeUses12Hour,
  localeWeekendDays,
  resolveFormatters,
  resolveLabels,
  resolveLocale,
  runtimeLocale,
} from '../src/core/intl';
import {
  MAX_LOCALE_ENTRIES,
  clearParseCaches,
  formatForInput,
  localeDateOrder,
  localeDatePlaceholder,
  parseDateString,
} from '../src/core/parse';
import type { ParseOptions } from '../src/core/parse';
import {
  MAX_TIME_ZONE_FORMATTERS,
  addDays,
  eachDayOfInterval,
  fromObjectPrototype,
  isPlainDate,
  plainDate,
  toISODate,
  toPlainDate,
  today,
  withoutPrototype,
} from '../src/core/plain-date';
import { normalizeValueInput } from '../src/core/selection';
import type { DayMeta, PlainDate, SelectionValue } from '../src/core/types';

/* -------------------------------------------------------------------------- */
/*                                  Fixtures                                  */
/* -------------------------------------------------------------------------- */

/** 2026-09-04 is a Friday. */
const TODAY: PlainDate = plainDate(2026, 9, 4);

const sep = (day: number): PlainDate => plainDate(2026, 9, day);

/** Fields through getters on a class, the way Luxon and Temporal expose them. */
class WallDate {
  get year(): number {
    return 2026;
  }
  get month(): number {
    return 9;
  }
  get day(): number {
    return 4;
  }
}

const parseOptions = (locale: string): ParseOptions => ({
  locale,
  today: TODAY,
  firstDayOfWeek: 0,
});

/** Nothing a host can pass may block the thread this long. */
const BUDGET_MS = 2_000;

const KB = 1_024;

/** One kilobyte of filler, and 512 of them as a hostile locale or zone. */
const RUN = 'x'.repeat(KB);
const HUGE = RUN.repeat(512);

// The flood cases build a few thousand formatters. A slow machine gets room for that.
vi.setConfig({ testTimeout: 60_000 });

/** Wall-clock milliseconds `fn` took. A throw propagates and fails the test on its own. */
function elapsed(fn: () => unknown): number {
  const started = performance.now();
  fn();
  return performance.now() - started;
}

/**
 * Runs `work` while `fields` sit on `Object.prototype`, which is the state a
 * prototype pollution bug elsewhere on the page leaves behind. The fields come
 * off again before this returns, also when `work` throws, so no assertion and
 * no other test ever runs polluted.
 */
function withPollution<T>(fields: Record<string, unknown>, work: () => T): T {
  const prototype = Object.prototype as Record<string, unknown>;
  const keys = Object.keys(fields);
  for (const key of keys) prototype[key] = fields[key];
  try {
    return work();
  } finally {
    for (const key of keys) delete prototype[key];
  }
}

/** The string keys each watched `Map` stored, in the order they arrived. */
type Written = Map<Map<unknown, unknown>, string[]>;

/**
 * Runs `work` and reports every `Map` that stored a string key accepted by
 * `wanted` meanwhile. The memo tables are private to their modules, so watching
 * `Map.prototype.set` is how a test finds them and reads their size. The real
 * method is put back before this returns.
 */
function mapsWritten(wanted: (key: string) => boolean, work: () => void): Written {
  const written: Written = new Map();
  const original = Map.prototype.set;
  Map.prototype.set = function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
    if (typeof key === 'string' && wanted(key)) {
      const keys = written.get(this);
      if (keys) keys.push(key);
      else original.call(written, this, [key]);
    }
    original.call(this, key, value);
    return this;
  };
  try {
    work();
  } finally {
    Map.prototype.set = original;
  }
  return written;
}

/** A key filter for `mapsWritten`. */
function startsWith(prefix: string): (key: string) => boolean {
  return (key) => key.startsWith(prefix);
}

const holdsRun = (key: string): boolean => key.includes(RUN);

/**
 * Splits watched maps by the kind of key they hold. A formatter key carries its
 * options after a bar. The per-locale tables use the bare tag.
 */
function tablesOf(written: Written, kind: 'formatters' | 'per-locale'): Map<unknown, unknown>[] {
  const out: Map<unknown, unknown>[] = [];
  for (const [table, keys] of written) {
    const holdsFormatters = keys.some((key) => key.includes('|'));
    if (holdsFormatters === (kind === 'formatters')) out.push(table);
  }
  return out;
}

const FLOOD_PREFIX = 'en-x-k';

/** A new well-formed locale per index. Private-use subtags have no fixed list. */
const floodLocale = (index: number): string => `${FLOOD_PREFIX}${index}`;

/** More new locales than any per-locale table keeps. */
const PER_LOCALE_FLOOD = Math.max(MAX_LOCALE_ENTRIES, MAX_WEEK_INFO_ENTRIES) + 12;

const ZONE = 'america/new_york';

const isZoneKey = (key: string): boolean => key.toLowerCase() === ZONE;

/** `America/New_York` with the case of each letter taken from the bits of `index`. */
function zoneSpelling(index: number): string {
  let rest = index;
  let out = '';
  for (const char of ZONE) {
    const upper = char.toUpperCase();
    if (upper === char) {
      // The slash and the underscore have no case.
      out += char;
      continue;
    }
    out += rest % 2 === 1 ? upper : char;
    rest = Math.floor(rest / 2);
  }
  return out;
}

/** 23:30 UTC on 2026-09-04. Zones east of UTC are already on the 5th. */
function freezeClock(): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(Date.UTC(2026, 8, 4, 23, 30)));
}

/** The calendar date of the runtime zone, read the way `today()` reads it. */
function localDate(): PlainDate {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

beforeEach(() => {
  // Every test starts cold. A formatter an earlier test built must not hide what
  // the options of this one do.
  clearIntlCaches();
  clearParseCaches();
});

afterEach(() => {
  vi.useRealTimers();
});

/* -------------------------------------------------------------------------- */
/*                             1. Bounded memo tables                         */
/* -------------------------------------------------------------------------- */

describe('remember', () => {
  it('stores the value under the key and returns it', () => {
    const cache = new Map<string, number>();
    expect(remember(cache, 'a', 1, 4)).toBe(1);
    expect(cache.get('a')).toBe(1);
    expect(cache.size).toBe(1);
  });

  it('drops the oldest entry once the table is full', () => {
    const cache = new Map<string, number>();
    remember(cache, 'a', 1, 2);
    remember(cache, 'b', 2, 2);
    remember(cache, 'c', 3, 2);
    expect([...cache.keys()]).toEqual(['b', 'c']);
  });

  it('never grows past the limit', () => {
    const cache = new Map<number, number>();
    for (let i = 0; i < 1_000; i += 1) {
      remember(cache, i, i * 2, 16);
      expect(cache.size).toBeLessThanOrEqual(16);
    }
    expect([...cache.keys()]).toEqual(Array.from({ length: 16 }, (_, i) => 984 + i));
  });
});

describe('memo tables: a new key on every call', () => {
  it('keeps the formatter table at its limit', () => {
    const written = mapsWritten(startsWith(FLOOD_PREFIX), () => {
      for (let i = 0; i < MAX_FORMATTERS + 64; i += 1) {
        formatDate(TODAY, floodLocale(i), { day: 'numeric' });
      }
    });
    const tables = [...written.keys()];
    expect(tables).toHaveLength(1);
    expect(tables[0]?.size).toBe(MAX_FORMATTERS);
  });

  it('keeps the week data table at its limit', () => {
    const written = mapsWritten(startsWith(FLOOD_PREFIX), () => {
      for (let i = 0; i < MAX_WEEK_INFO_ENTRIES + 64; i += 1) {
        localeFirstDayOfWeek(floodLocale(i));
      }
    });
    const tables = [...written.keys()];
    expect(tables).toHaveLength(1);
    expect(tables[0]?.size).toBe(MAX_WEEK_INFO_ENTRIES);
  });

  it('keeps all six parse tables, and the formatters they build, at their limits', () => {
    const parsed: (PlainDate | null)[] = [];
    const written = mapsWritten(startsWith(FLOOD_PREFIX), () => {
      for (let i = 0; i < PER_LOCALE_FLOOD; i += 1) {
        const locale = floodLocale(i);
        parsed.push(parseDateString('Sep 4', parseOptions(locale)));
        formatForInput(TODAY, locale);
      }
    });
    const perLocale = tablesOf(written, 'per-locale');
    const formatters = tablesOf(written, 'formatters');
    expect(perLocale).toHaveLength(6);
    for (const table of perLocale) expect(table.size).toBe(MAX_LOCALE_ENTRIES);
    expect(formatters).toHaveLength(1);
    expect(formatters[0]?.size).toBe(MAX_FORMATTERS);
    expect(parsed).toHaveLength(PER_LOCALE_FLOOD);
    for (const date of parsed) expect(date).toEqual(TODAY);
  });

  it('keeps the time zone table at its limit when one zone comes in many spellings', () => {
    freezeClock();
    const read = (): string[] => [today('Asia/Tokyo'), today('Pacific/Honolulu')].map(toISODate);
    const before = read();
    // The usual spelling is not one of the spellings the loop below makes.
    const expected = today('America/New_York');
    const spelled: PlainDate[] = [];
    const written = mapsWritten(isZoneKey, () => {
      for (let i = 0; i < MAX_TIME_ZONE_FORMATTERS + 64; i += 1) {
        spelled.push(today(zoneSpelling(i)));
      }
    });
    const tables = [...written.keys()];
    expect(tables).toHaveLength(1);
    expect(tables[0]?.size).toBe(MAX_TIME_ZONE_FORMATTERS);
    expect(spelled).toHaveLength(MAX_TIME_ZONE_FORMATTERS + 64);
    for (const date of spelled) expect(date).toEqual(expected);

    // The first two zones were dropped on the way. Asking again rebuilds them.
    let after: string[] = [];
    const rebuilt = mapsWritten(startsWith('Asia/Tokyo'), () => {
      after = read();
    });
    expect(after).toEqual(before);
    expect(rebuilt.size).toBe(1);
  });

  it('rebuilds a dropped entry and gives the same answer', () => {
    const read = (): unknown[] => [
      formatDate(TODAY, 'de-DE', { weekday: 'long', day: 'numeric', month: 'long' }),
      localeFirstDayOfWeek('de-DE'),
      localeWeekendDays('de-DE'),
      localeDatePlaceholder('de-DE'),
      parseDateString('4. September 2026', parseOptions('de-DE')),
    ];
    const before = read();
    for (let i = 0; i < MAX_FORMATTERS + 64; i += 1) {
      formatDate(TODAY, floodLocale(i), { day: 'numeric' });
    }
    for (let i = 0; i < PER_LOCALE_FLOOD; i += 1) {
      const locale = floodLocale(i);
      localeFirstDayOfWeek(locale);
      formatForInput(TODAY, locale);
      parseDateString('Sep 4', parseOptions(locale));
    }
    let after: unknown[] = [];
    const rebuilt = mapsWritten(startsWith('de-DE'), () => {
      after = read();
    });
    expect(after).toEqual(before);
    expect(before[1]).toBe(1);
    expect(before[3]).toBe('DD.MM.YYYY');
    expect(before[4]).toEqual(TODAY);
    // The formatter, week data and layout tables each stored `de-DE` again.
    expect(rebuilt.size).toBeGreaterThanOrEqual(3);
  });

  it('builds one formatter for a month of cells that share a locale and options', () => {
    const labels: string[] = [];
    const written = mapsWritten(startsWith('en-US'), () => {
      for (let day = 1; day <= 30; day += 1) {
        labels.push(formatDate(sep(day), 'en-US', { day: 'numeric' }));
      }
    });
    expect(labels).toEqual(Array.from({ length: 30 }, (_, i) => String(i + 1)));
    expect([...written.values()].flat()).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */
/*                               2. resolveLocale                             */
/* -------------------------------------------------------------------------- */

describe('resolveLocale', () => {
  /** `start`, then `count` private-use subtags of eight letters each. */
  const padTag = (start: string, count: number): string => start + '-abcdefgh'.repeat(count);

  /** Well formed, and longer than any tag the library accepts. */
  const LONG_TAG = padTag('en-x', 20);

  /** Over the limit. `Intl` drops the `-true`, and what is left would fit. */
  const SHRINKING_TAG = padTag('en-u-kn-true-x', 13);

  /** Within the limit. `Intl` writes `sh` and `islamicc` longer, and that does not fit. */
  const GROWING_TAG = padTag('sh-u-ca-islamicc-x', 12);

  const REFUSED: readonly [label: string, locale: unknown][] = [
    ['undefined', undefined],
    ['null', null],
    ['an empty string', ''],
    ['auto', 'auto'],
    ['a number', 123],
    ['an object', {}],
    ['an array', ['en-US']],
    ['a function', () => 'en-US'],
    ['junk', 'x-INVALID-@@'],
    ['a null byte', 'en\0US'],
    ['markup', '<script>alert(1)</script>'],
    ['a well-formed tag over the length limit', LONG_TAG],
    ['a tag over the length limit with a shorter canonical form', SHRINKING_TAG],
    ['512 KiB of text', HUGE],
  ];

  it.each(REFUSED)('resolves %s to the runtime locale', (_label, locale) => {
    expect(resolveLocale(locale)).toBe(runtimeLocale());
  });

  it('takes no tag from an object that wraps a string', () => {
    // Two tags, so at least one of them is not the runtime locale.
    expect(resolveLocale(Object('de-DE'))).toBe(runtimeLocale());
    expect(resolveLocale(Object('ja-JP'))).toBe(runtimeLocale());
  });

  it('returns a well-formed tag in its canonical form', () => {
    expect(resolveLocale('en-US')).toBe('en-US');
    expect(resolveLocale('de')).toBe('de');
    expect(resolveLocale('EN-us')).toBe('en-US');
    expect(resolveLocale('zh-hans-cn')).toBe('zh-Hans-CN');
    expect(resolveLocale(floodLocale(1))).toBe(floodLocale(1));
  });

  it('reads an underscore in a tag as a hyphen', () => {
    expect(resolveLocale('en_GB')).toBe('en-GB');
    expect(resolveLocale('zh_hans_cn')).toBe('zh-Hans-CN');
    expect(resolveLocale('en_US.UTF-8')).toBe(runtimeLocale());
    expect(localeDateOrder('en_GB')).toEqual(['day', 'month', 'year']);
    expect(localeDatePlaceholder('en_GB')).toBe('DD/MM/YYYY');
    expect(parseDateString('04/09/2026', parseOptions('en_GB'))).toEqual(TODAY);
  });

  it('is stable on its own result and never longer than the limit', () => {
    expect(LONG_TAG.length).toBeGreaterThan(MAX_LOCALE_LENGTH);
    expect(SHRINKING_TAG.length).toBeGreaterThan(MAX_LOCALE_LENGTH);
    expect(GROWING_TAG.length).toBeLessThanOrEqual(MAX_LOCALE_LENGTH);
    const wellFormed = ['en-US', 'EN-us', 'sr-latn-rs', floodLocale(1), GROWING_TAG];
    const refused = ['no such tag', LONG_TAG, SHRINKING_TAG, HUGE];
    for (const input of [...wellFormed, ...refused]) {
      const resolved = resolveLocale(input);
      expect(resolved.length).toBeLessThanOrEqual(MAX_LOCALE_LENGTH);
      expect(resolveLocale(resolved)).toBe(resolved);
    }
  });

  it('keeps over-long text out of the keys the exported helpers build', () => {
    let label = '';
    let firstDay = -1;
    const written = mapsWritten(holdsRun, () => {
      label = formatDate(TODAY, HUGE, { month: 'long' });
      firstDay = localeFirstDayOfWeek(HUGE);
    });
    expect(written.size).toBe(0);
    expect(label).toBe(formatDate(TODAY, runtimeLocale(), { month: 'long' }));
    expect(firstDay).toBe(localeFirstDayOfWeek(runtimeLocale()));
  });

  it('reads a list of tags as the runtime locale in the exported helpers', () => {
    const read = (locale: unknown): unknown[] => [
      formatDate(TODAY, locale as string, { weekday: 'long', month: 'long' }),
      localeFirstDayOfWeek(locale as string),
    ];
    const expected = read(runtimeLocale());
    // Two lists, so at least one of them does not name the runtime locale.
    expect(read(['de-DE'])).toEqual(expected);
    expect(read(['ja-JP'])).toEqual(expected);
  });

  it('gives the engine the resolved tag', () => {
    const localeOf = (locale: string): string =>
      createEngine({ today: TODAY, locale }).getSnapshot().locale;
    expect(localeOf('de-DE')).toBe('de-DE');
    expect(localeOf('en-us')).toBe('en-US');
    expect(localeOf('en_US')).toBe('en-US');
  });

  it('renders 24 months for a 512 KiB locale within budget and without a long key', () => {
    let resolved = '';
    let ms = 0;
    const written = mapsWritten(holdsRun, () => {
      ms = elapsed(() => {
        const picker = createEngine({
          today: TODAY,
          mode: 'range',
          locale: HUGE,
          numberOfMonths: 24,
        });
        resolved = picker.getSnapshot().locale;
        picker.select(sep(8));
        for (let day = 10; day <= 15; day += 1) {
          picker.hover(sep(day));
          picker.getSnapshot();
        }
      });
    });
    expect(written.size).toBe(0);
    expect(resolved).toBe(runtimeLocale());
    expect(ms).toBeLessThan(BUDGET_MS);
  });
});

/* -------------------------------------------------------------------------- */
/*                 3. Intl options and a polluted Object.prototype            */
/* -------------------------------------------------------------------------- */

describe('Intl options under a polluted Object.prototype', () => {
  const RANGE: SelectionValue = {
    dates: [],
    range: { start: TODAY, end: sep(9) },
  };
  const SEVERAL: SelectionValue = {
    dates: [TODAY, sep(9), sep(12)],
    range: { start: null, end: null },
  };

  /** Every value is one `Intl` accepts, so it changes the text instead of throwing. */
  const INTL_FIELDS = {
    timeZone: 'Pacific/Pago_Pago',
    calendar: 'hebrew',
    numberingSystem: 'arab',
    hour12: false,
    weekday: 'long',
    era: 'long',
    timeZoneName: 'short',
  };

  it('copies options onto an object that inherits nothing', () => {
    const options = withoutPrototype<Intl.DateTimeFormatOptions>({ day: 'numeric' });
    const prototype: unknown = Object.getPrototypeOf(options);
    expect(prototype).toBeNull();
    expect(options.day).toBe('numeric');
    expect(withPollution({ timeZone: 'UTC' }, () => options.timeZone)).toBeUndefined();
  });

  it('renders the same text as on a clean page', () => {
    const render = (): unknown[] => [
      defaultFormatters.day(TODAY, 'en-US'),
      defaultFormatters.monthYear(TODAY, 'en-US'),
      defaultFormatters.ariaDay(TODAY, 'en-US'),
      defaultFormatters.summary(RANGE, 'en-US', 'nights'),
      defaultFormatters.summary(SEVERAL, 'en-US', 'nights'),
      defaultFormatters.duration(5, 'nights', 'en-US'),
      defaultFormatters.time({ hour: 14, minute: 30, second: 0 }, 'en-US', true),
      defaultFormatters.weekday(1, 'de-DE', 'long'),
      localeUses12Hour('en-US'),
      localeDatePlaceholder('de-DE'),
      localeDateOrder('en-US'),
      formatForInput(TODAY, 'en-GB'),
      parseDateString('demain', parseOptions('fr-FR')),
    ];
    const clean = render();
    clearIntlCaches();
    clearParseCaches();
    const polluted = withPollution(INTL_FIELDS, render);
    expect(polluted).toEqual(clean);
    expect(clean.slice(0, 2)).toEqual(['4', 'September 2026']);
  });

  it('labels each day with its own number when timeZone is polluted', () => {
    const cells: [label: string, day: number][] = [];
    withPollution({ timeZone: 'Pacific/Pago_Pago' }, () => {
      const snapshot = createEngine({ today: TODAY, locale: 'en-US' }).getSnapshot();
      for (const month of snapshot.months) {
        for (const day of month.days) {
          if (day.inCurrentMonth) cells.push([day.label, day.dayOfMonth]);
        }
      }
    });
    expect(cells).toHaveLength(30);
    for (const [label, day] of cells) expect(label).toBe(String(day));
  });

  it('still formats when the polluted timeZone is one Intl rejects', () => {
    const label = withPollution({ timeZone: 'Not/A_Zone' }, () =>
      formatDate(TODAY, 'en-US', { month: 'long', year: 'numeric' }),
    );
    expect(label).toBe('September 2026');
  });

  it('formats with its own options when it falls back to en-US', () => {
    // `Intl` refuses the tag, so the text comes from the `en-US` formatter.
    const label = withPollution({ calendar: 'hebrew', numberingSystem: 'arab' }, () =>
      formatDate(TODAY, 'no such tag', { month: 'long', day: 'numeric' }),
    );
    expect(label).toBe('September 4');
  });

  it('lists dates and reads relative words when localeMatcher is polluted', () => {
    const read = (): unknown[] => [
      defaultFormatters.summary(SEVERAL, 'en-US', 'nights'),
      parseDateString('demain', parseOptions('fr-FR')),
    ];
    const clean = read();
    clearIntlCaches();
    clearParseCaches();
    // `Intl` throws for a `localeMatcher` it does not know.
    expect(withPollution({ localeMatcher: 'Injected' }, read)).toEqual(clean);
  });

  it('reads the hour cycle of the locale, not a polluted one', () => {
    const read = (): boolean[] => [localeUses12Hour('en-US'), localeUses12Hour('de-DE')];
    expect(withPollution({ hour12: false, hourCycle: 'h23' }, read)).toEqual([true, false]);
    expect(withPollution({ hour12: true, hourCycle: 'h12' }, read)).toEqual([true, false]);
  });

  it('reads the numeric layout of the locale, not a polluted dateStyle or hour', () => {
    const read = (): unknown[] => [
      localeDatePlaceholder('de-DE'),
      localeDateOrder('en-US'),
      formatForInput(TODAY, 'en-GB'),
    ];
    const expected = ['DD.MM.YYYY', ['month', 'day', 'year'], '04/09/2026'];
    expect(withPollution({ dateStyle: 'full' }, read)).toEqual(expected);
    clearParseCaches();
    expect(withPollution({ hour: '2-digit', minute: '2-digit' }, read)).toEqual(expected);
  });

  it('reads today in the requested zone', () => {
    freezeClock();
    // The same two offsets under their fixed-offset names, read on a clean page.
    const clean = [today('Etc/GMT-14'), today('Etc/GMT+11')];
    const fields = { dateStyle: 'full', calendar: 'hebrew', numberingSystem: 'arab' };
    const polluted = withPollution(fields, () => [
      today('Pacific/Kiritimati'),
      today('Pacific/Pago_Pago'),
    ]);
    expect(polluted).toEqual(clean);
  });

  const PLANTED_WEEK = { firstDay: 3, weekend: [2] };
  const PLANTED_TEXT = { direction: 'rtl' };

  /** The two forms in which browsers offer week data and text direction. */
  const PLANTED: readonly [label: string, fields: Record<string, unknown>][] = [
    ['fields', { weekInfo: PLANTED_WEEK, textInfo: PLANTED_TEXT, DE: 3 }],
    ['methods', { getWeekInfo: () => PLANTED_WEEK, getTextInfo: () => PLANTED_TEXT }],
  ];

  it.each(PLANTED)('takes no week data or text direction from planted %s', (_label, planted) => {
    // The state of a browser whose `Intl.Locale` has none of these members.
    const native = Intl.Locale.prototype as unknown as Record<string, unknown>;
    const names = ['getWeekInfo', 'weekInfo', 'getTextInfo', 'textInfo'];
    const saved = names.map((name) => Object.getOwnPropertyDescriptor(native, name));
    try {
      for (const name of names) delete native[name];
      const read = withPollution(planted, () => [
        localeFirstDayOfWeek('en-US'),
        localeWeekendDays('en-US'),
        localeFirstDayOfWeek('de-DE'),
        isRTL('en-US'),
      ]);
      expect(read).toEqual([0, [0, 6], 1, false]);
    } finally {
      names.forEach((name, index) => {
        const descriptor = saved[index];
        if (descriptor) Object.defineProperty(native, name, descriptor);
      });
    }
  });

  it('still reads the week data and text direction the runtime has', () => {
    expect(localeFirstDayOfWeek('en-US')).toBe(0);
    expect(localeFirstDayOfWeek('de-DE')).toBe(1);
    expect(new Set(localeWeekendDays('en-US'))).toEqual(new Set([0, 6]));
    expect(isRTL('ar-EG')).toBe(true);
    expect(isRTL('en-US')).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*              4. Plain-date guards and a polluted Object.prototype          */
/* -------------------------------------------------------------------------- */

describe('plain-date guards under a polluted Object.prototype', () => {
  /** With these three on `Object.prototype`, every object seems to be a date. */
  const DATE_FIELDS = { year: 1999, month: 1, day: 1 };

  it('fromObjectPrototype is false for a field name on a clean page', () => {
    expect(fromObjectPrototype({}, 'year')).toBe(false);
    expect(fromObjectPrototype({ year: 2026 }, 'year')).toBe(false);
    expect(fromObjectPrototype(new Date(0), 'year')).toBe(false);
    expect(fromObjectPrototype(new WallDate(), 'year')).toBe(false);
  });

  it('fromObjectPrototype is true only when Object.prototype answers the read', () => {
    const bare = Object.create(null) as object;
    const result = withPollution({ year: 1999 }, () => ({
      plain: fromObjectPrototype({}, 'year'),
      date: fromObjectPrototype(new Date(0), 'year'),
      list: fromObjectPrototype([], 'year'),
      own: fromObjectPrototype({ year: 2026 }, 'year'),
      ownButUndefined: fromObjectPrototype({ year: undefined }, 'year'),
      classGetter: fromObjectPrototype(new WallDate(), 'year'),
      noPrototype: fromObjectPrototype(bare, 'year'),
      otherKey: fromObjectPrototype({}, 'month'),
    }));
    expect(result).toEqual({
      plain: true,
      date: true,
      list: true,
      own: false,
      ownButUndefined: false,
      classGetter: false,
      noPrototype: false,
      otherKey: false,
    });
  });

  it('does not take a Date, an empty object or a range for the polluted date', () => {
    const real = new Date(2026, 8, 4);
    const result = withPollution(DATE_FIELDS, () => ({
      date: isPlainDate(real),
      empty: isPlainDate({}),
      list: isPlainDate([]),
      range: isPlainDate({ start: TODAY, end: sep(9) }),
      partial: isPlainDate({ year: 2026, month: 9 }),
      own: isPlainDate({ year: 2026, month: 9, day: 4 }),
      coercedDate: toPlainDate(real),
      coercedEmpty: toPlainDate({} as never),
      coercedOwn: toPlainDate({ year: 2026, month: 9, day: 4 }),
    }));
    expect(result).toEqual({
      date: false,
      empty: false,
      list: false,
      range: false,
      partial: false,
      own: true,
      coercedDate: TODAY,
      coercedEmpty: null,
      coercedOwn: TODAY,
    });
  });

  it('refuses a value that lacks any one of the three fields', () => {
    const partial: unknown[] = [
      { month: 9, day: 4 },
      { year: 2026, day: 4 },
      { year: 2026, month: 9 },
    ];
    const read = withPollution(DATE_FIELDS, () =>
      partial.map((value) => [isPlainDate(value), toPlainDate(value as never)]),
    );
    expect(read).toEqual([
      [false, null],
      [false, null],
      [false, null],
    ]);
  });

  it('keeps its answers on a clean page', () => {
    expect(isPlainDate({ year: 2026, month: 9, day: 4 })).toBe(true);
    expect(isPlainDate(new WallDate())).toBe(true);
    expect(isPlainDate(new Date())).toBe(false);
    expect(isPlainDate({ year: 2026, month: 9 })).toBe(false);
    expect(isPlainDate({ year: '2026', month: 9, day: 4 })).toBe(false);
    expect(isPlainDate(null)).toBe(false);
    expect(toPlainDate(new WallDate())).toEqual(TODAY);
    expect(toPlainDate(new Date(2026, 8, 4))).toEqual(TODAY);
  });

  it('still reads fields a class supplies through getters', () => {
    const value = new WallDate();
    const result = withPollution(DATE_FIELDS, () => [isPlainDate(value), toPlainDate(value)]);
    expect(result).toEqual([true, TODAY]);
  });

  it('reads a Date through its own methods even when it carries date fields', () => {
    const tagged = Object.assign(new Date(2026, 8, 4), { year: 1999, month: 1, day: 1 });
    expect(toPlainDate(tagged)).toEqual(TODAY);
  });

  it('keeps a library adapter reading the value it was given', () => {
    const parse = (): Date | null => null;
    const create = (date: PlainDate): unknown => date;
    const adapter = createLibraryAdapter('wall', parse, create);
    const read = withPollution(DATE_FIELDS, () => [
      adapter.toPlain(new WallDate()),
      adapter.toPlain(new Date(2026, 8, 4)),
      adapter.toPlain({}),
    ]);
    expect(read).toEqual([TODAY, TODAY, null]);
  });

  it('reads a start and end pair as a range, and a Date in a list as itself', () => {
    const result = withPollution(DATE_FIELDS, () => ({
      pair: normalizeValueInput({ start: TODAY, end: sep(9) }, 'range'),
      list: normalizeValueInput([new Date(2026, 8, 4), new Date(2026, 8, 9)], 'multiple'),
    }));
    expect(result.pair.range).toEqual({ start: TODAY, end: sep(9) });
    expect(result.pair.dates).toEqual([]);
    expect(result.list.dates).toEqual([TODAY, sep(9)]);
  });

  it('keeps the default label where only Object.prototype supplies one', () => {
    const fields = { title: 'Injected', clear: 'Injected', announceCleared: 'Injected' };
    const labels = withPollution(fields, () => resolveLabels({ apply: 'Go', title: 'Mine' }));
    expect(labels.title).toBe('Mine');
    expect(labels.apply).toBe('Go');
    expect(labels.clear).toBe(defaultLabels.clear);
    expect(labels.announceCleared).toBe(defaultLabels.announceCleared);
  });

  it('keeps the default formatter where only Object.prototype supplies one', () => {
    const injected = (): string => 'Injected';
    const fields = { day: injected, monthYear: injected };
    const formatters = withPollution(fields, () => resolveFormatters({ year: () => 'Y' }));
    expect(formatters.day(TODAY, 'en-US')).toBe('4');
    expect(formatters.monthYear(TODAY, 'en-US')).toBe('September 2026');
    expect(formatters.year(TODAY, 'en-US')).toBe('Y');
  });
});

/* -------------------------------------------------------------------------- */
/*                       5. eachDayOfInterval and its step                    */
/* -------------------------------------------------------------------------- */

describe('eachDayOfInterval: the step', () => {
  const end = sep(7);
  const DAILY = ['2026-09-04', '2026-09-05', '2026-09-06', '2026-09-07'];

  const BAD_STEPS: readonly [label: string, step: unknown][] = [
    ['zero', 0],
    ['negative zero', -0],
    ['a negative number', -1],
    ['a small fraction', 0.0001],
    ['NaN', Number.NaN],
    ['negative infinity', Number.NEGATIVE_INFINITY],
    ['positive infinity', Number.POSITIVE_INFINITY],
    ['null', null],
    ['a string', '2'],
    ['an object', {}],
  ];

  it.each(BAD_STEPS)('walks day by day when the step is %s', (_label, step) => {
    let days: PlainDate[] = [];
    const ms = elapsed(() => {
      days = eachDayOfInterval(TODAY, end, step as never);
    });
    expect(ms).toBeLessThan(BUDGET_MS);
    expect(days.map(toISODate)).toEqual(DAILY);
  });

  it('finishes the longest interval it accepts for any step', () => {
    const far = addDays(TODAY, 10_000);
    let count = 0;
    const ms = elapsed(() => {
      for (const step of [0, -1, 0.0001, Number.NaN, Number.NEGATIVE_INFINITY]) {
        count += eachDayOfInterval(TODAY, far, step).length;
      }
    });
    expect(ms).toBeLessThan(BUDGET_MS);
    expect(count).toBe(5 * 10_001);
    expect(eachDayOfInterval(TODAY, addDays(far, 1), 0)).toEqual([]);
  });

  it('keeps whole steps as they were', () => {
    const week = sep(10);
    expect(eachDayOfInterval(TODAY, end).map(toISODate)).toEqual(DAILY);
    expect(eachDayOfInterval(TODAY, end, 1).map(toISODate)).toEqual(DAILY);
    expect(eachDayOfInterval(TODAY, week, 2).map(toISODate)).toEqual([
      '2026-09-04',
      '2026-09-06',
      '2026-09-08',
      '2026-09-10',
    ]);
    expect(eachDayOfInterval(TODAY, week, 7).map(toISODate)).toEqual(['2026-09-04']);
    expect(eachDayOfInterval(week, TODAY, 3).map(toISODate)).toEqual([
      '2026-09-10',
      '2026-09-07',
      '2026-09-04',
    ]);
  });

  it('drops the fraction of a step above 1', () => {
    const days = eachDayOfInterval(TODAY, sep(10), 2.9).map(toISODate);
    expect(days).toEqual(['2026-09-04', '2026-09-06', '2026-09-08', '2026-09-10']);
  });
});

/* -------------------------------------------------------------------------- */
/*                        6. today and its time zone argument                 */
/* -------------------------------------------------------------------------- */

describe('today: the time zone argument', () => {
  beforeEach(freezeClock);

  it('still reads a named zone', () => {
    expect(toISODate(today('UTC'))).toBe('2026-09-04');
    expect(toISODate(today('Asia/Kolkata'))).toBe('2026-09-05');
    expect(toISODate(today('America/Los_Angeles'))).toBe('2026-09-04');
    expect(today()).toEqual(localDate());
  });

  it('treats anything but a short string as no zone', () => {
    // An object that names a zone far ahead of UTC through `toString`.
    const sneaky = { toString: () => 'Etc/GMT-14' };
    const zones: unknown[] = [undefined, null, '', 123, {}, [], sneaky, 'x'.repeat(65), HUGE];
    for (const zone of zones) expect(today(zone as never)).toEqual(localDate());
  });

  it('falls back to the runtime zone for a name Intl does not know', () => {
    expect(today('Not/A_Zone')).toEqual(localDate());
    expect(today('x'.repeat(64))).toEqual(localDate());
  });
});

/* -------------------------------------------------------------------------- */
/*             7. dayMeta results and a polluted Object.prototype             */
/* -------------------------------------------------------------------------- */

describe('dayMeta under a polluted Object.prototype', () => {
  /** With this on `Object.prototype`, every object seems to mark a holiday. */
  const HOLIDAY_FIELD = { holiday: 'Injected' };

  /** The days of September 2026, the month the picker opens on. */
  const SEPTEMBER = Array.from({ length: 30 }, (_, i) => i + 1);

  const fiestaOnThe25th = (date: PlainDate): DayMeta =>
    date.day === 25 ? { holiday: 'Fiesta' } : { note: 'Fare' };

  /**
   * The days that carry a meta and the days flagged as holidays, read from a
   * snapshot built while `fields` sit on `Object.prototype`.
   */
  function decorate(
    dayMeta: (date: PlainDate) => DayMeta,
    fields: Record<string, unknown> = HOLIDAY_FIELD,
  ): { decorated: number[]; holidays: number[] } {
    return withPollution(fields, () => {
      const decorated: number[] = [];
      const holidays: number[] = [];
      const snapshot = createEngine({ today: TODAY, locale: 'en-US', dayMeta }).getSnapshot();
      for (const month of snapshot.months) {
        for (const day of month.days) {
          if (day.meta) decorated.push(day.dayOfMonth);
          if (day.isHoliday) holidays.push(day.dayOfMonth);
        }
      }
      return { decorated, holidays };
    });
  }

  it('does not flag a day whose meta sets no holiday', () => {
    const { decorated, holidays } = decorate(() => ({ note: 'Fare' }));
    expect(decorated).toEqual(SEPTEMBER);
    expect(holidays).toEqual([]);
  });

  it('still flags the day whose meta sets one', () => {
    const { decorated, holidays } = decorate(fiestaOnThe25th);
    expect(decorated).toEqual(SEPTEMBER);
    expect(holidays).toEqual([25]);
  });

  it('still flags a holiday the meta inherits from a prototype of its own', () => {
    const feast = Object.create({ holiday: 'Fiesta' }) as DayMeta;
    expect(decorate(() => feast).holidays).toEqual(SEPTEMBER);
  });

  it('keeps its answers on a clean page', () => {
    const { decorated, holidays } = decorate(fiestaOnThe25th, {});
    expect(decorated).toEqual(SEPTEMBER);
    expect(holidays).toEqual([25]);
  });
});

/* -------------------------------------------------------------------------- */
/*          8. Library adapter values and a polluted Object.prototype         */
/* -------------------------------------------------------------------------- */

describe('library adapter under a polluted Object.prototype', () => {
  /** With this on `Object.prototype`, every object seems to report itself invalid. */
  const INVALID_FLAG = { isValid: false };

  /** Reports itself invalid through a getter, the way Luxon does. */
  class InvalidByGetter extends WallDate {
    get isValid(): boolean {
      return false;
    }
  }

  /** Reports itself invalid through a method, the way Day.js and Moment do. */
  class InvalidByMethod extends WallDate {
    isValid(): boolean {
      return false;
    }
  }

  // The supplied parser never answers, so the built-in reads decide every value.
  const parse = (): Date | null => null;
  const create = (date: PlainDate): unknown => date;
  const adapter = createLibraryAdapter('wall', parse, create);

  /** What the adapter reads from each value while `fields` sit on `Object.prototype`. */
  function read(fields: Record<string, unknown>, values: unknown[]): (PlainDate | null)[] {
    return withPollution(fields, () => values.map((value) => adapter.toPlain(value)));
  }

  it('does not take a validity flag that only Object.prototype supplies', () => {
    const values = [new WallDate(), { ...TODAY }];
    expect(read(INVALID_FLAG, values)).toEqual([TODAY, TODAY]);
    expect(read({ isValid: () => false }, values)).toEqual([TODAY, TODAY]);
  });

  it('still rejects a value that reports itself invalid', () => {
    const values = [
      new InvalidByGetter(),
      new InvalidByMethod(),
      { ...TODAY, isValid: false },
      { ...TODAY, isValid: () => false },
    ];
    const rejected = [null, null, null, null];
    expect(read({}, values)).toEqual(rejected);
    expect(read({ isValid: true }, values)).toEqual(rejected);
    expect(read({ isValid: () => true }, values)).toEqual(rejected);
  });

  it('still accepts a value that reports itself valid', () => {
    const values = [
      { ...TODAY, isValid: true },
      { ...TODAY, isValid: () => true },
    ];
    expect(read({}, values)).toEqual([TODAY, TODAY]);
    expect(read(INVALID_FLAG, values)).toEqual([TODAY, TODAY]);
  });

  it('keeps its answers on a clean page', () => {
    const values = [new WallDate(), { ...TODAY }, {}, { isValid: false }];
    expect(read({}, values)).toEqual([TODAY, TODAY, null, null]);
  });
});
