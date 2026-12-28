/**
 * Hostile input at the React render boundary.
 *
 * `tests/security.test.ts` proves what the engine does with untrusted options.
 * This file covers what only the React binding does with them: the loop it runs
 * itself, the values it hands to React as children, attributes and style keys,
 * the one `Intl` call it makes on its own, its reads of `document`, its reads of
 * host objects while `Object.prototype` is polluted, and the footer: when the
 * Apply button is locked and which text stands beside it.
 *
 * Every block starts with what the code did before it was fixed, so a
 * regression is easy to recognise. The cases next to it pin the behaviour that
 * valid input must keep.
 */

import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { plainDate, plainTime } from '../../src/core/plain-date';
import type {
  DatePreset,
  DayEvaluation,
  DayInfo,
  DayMeta,
  PlainDate,
  ResolvedPreset,
  TimeOptions,
} from '../../src/core/types';
import { Calendar } from '../../src/react/components/calendar';
import { DatePicker } from '../../src/react/components/date-picker';
import { PickerFooter } from '../../src/react/components/picker-footer';
import { Popover } from '../../src/react/components/popover';
import { PresetList } from '../../src/react/components/preset-list';
import { TimePicker } from '../../src/react/components/time-picker';
import {
  DatePickerContext,
  DatePickerProvider,
  useDatePickerContext,
} from '../../src/react/context';
import { activeElement, documentBody, documentRoot } from '../../src/react/dom';
import { ownField, ownProps } from '../../src/react/own-props';
import {
  dayMetaDots,
  dayMetaField,
  dayMetaStyle,
  useDatePicker,
} from '../../src/react/use-date-picker';
import type { UseDatePickerOptions, UseDatePickerReturn } from '../../src/react/use-date-picker';

/* -------------------------------------------------------------------------- */
/*                                  Fixtures                                  */
/* -------------------------------------------------------------------------- */

/** 2026-09-04 is a Friday. */
const TODAY: PlainDate = plainDate(2026, 9, 4);

/** Options that keep a picker off the wall clock and off the locale of the machine. */
const BASE: UseDatePickerOptions = { today: TODAY, locale: 'en-US' };

/** A hang is a defect: nothing a host can pass may block the UI thread this long. */
const BUDGET_MS = 5_000;

// A slow run should fail its own assertion and say why, not time out first.
vi.setConfig({ testTimeout: 2 * BUDGET_MS });

/** Wall-clock milliseconds `fn` took. A throw propagates and fails the test on its own. */
function elapsed(fn: () => unknown): number {
  const started = performance.now();
  fn();
  return performance.now() - started;
}

const json = (text: string): unknown => JSON.parse(text);

/** React logs a render error to `console.error` before it rethrows. This keeps the log clean. */
function quietly<T>(fn: () => T): T {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    return fn();
  } finally {
    spy.mockRestore();
  }
}

/**
 * An error thrown inside a React event handler is not thrown to the caller.
 * React reports it on `window`, which is what an uncaught error is in
 * production, so it is collected here and asserted on.
 */
function windowErrorsDuring(fn: () => void): string[] {
  const errors: string[] = [];
  const onError = (event: ErrorEvent): void => {
    errors.push(String(event.error ?? event.message));
    event.preventDefault();
  };
  window.addEventListener('error', onError);
  try {
    fn();
  } finally {
    window.removeEventListener('error', onError);
  }
  return errors;
}

/**
 * Runs `fn` with `Object.prototype[key]` set, removes the key again and returns
 * what `fn` returned. The property is not enumerable, so only code that asks
 * for the key by name sees it. `Intl` does exactly that with every option it
 * supports. It is writable, as a key planted by an assignment is, so code under
 * test can still give an object its own property of that name.
 */
function polluting<T>(key: string, value: unknown, fn: () => T): T {
  Object.defineProperty(Object.prototype, key, { configurable: true, value, writable: true });
  try {
    return fn();
  } finally {
    Reflect.deleteProperty(Object.prototype, key);
  }
}

/**
 * Like `polluting`, but only an object that `sees` accepts reads the planted
 * value. Every other object reads the key as unset, as it does on a clean page.
 * That fits a test that renders a component. `enabled`, `label` and `mode` are
 * names that React, jsdom or the test runner may read on objects of their own,
 * and a value planted for all of them could change how the test itself runs. An
 * assignment still gives an object its own property.
 */
function pollutingWhere<T>(
  sees: (reader: unknown) => boolean,
  key: string,
  value: unknown,
  fn: () => T,
): T {
  Object.defineProperty(Object.prototype, key, {
    configurable: true,
    get(this: unknown): unknown {
      return sees(this) ? value : undefined;
    },
    set(this: object, own: unknown): void {
      const descriptor = { configurable: true, enumerable: true, value: own, writable: true };
      Object.defineProperty(this, key, descriptor);
    },
  });
  try {
    return fn();
  } finally {
    Reflect.deleteProperty(Object.prototype, key);
  }
}

/** Plants a field of one object that the host passed. Only `target` reads the value. */
function pollutingFor<T>(target: object, key: string, value: unknown, fn: () => T): T {
  return pollutingWhere((reader) => reader === target, key, value, fn);
}

/**
 * Whether `reader` holds the options of a picker. `DatePicker` copies its props
 * into objects of its own, and a test has no reference to those. They are known
 * by `today` and `locale`, so a test that uses this must pass both.
 */
function holdsOptions(reader: unknown): boolean {
  if (typeof reader !== 'object' || reader === null) return false;
  const owns = (key: string): boolean => Object.prototype.hasOwnProperty.call(reader, key);
  return owns('today') && owns('locale');
}

type ShadowedProperty = 'activeElement' | 'body' | 'documentElement';

/**
 * Runs `fn` while `document[name]` reads as `value`.
 *
 * In a browser an injected `<img name="body">` does this on its own. jsdom does
 * not build those named properties, so the test defines the same own property
 * by hand. The real accessor stays on `Document.prototype` either way.
 */
function shadowing(name: ShadowedProperty, value: unknown, fn: () => void): void {
  Object.defineProperty(document, name, { configurable: true, get: () => value });
  try {
    fn();
  } finally {
    Reflect.deleteProperty(document, name);
  }
}

/**
 * Runs `fn` while the global `document` is `standIn`, a plain object that is not
 * a `Document`. `fn` may only call code that reads properties of the document.
 */
function withDocument<T>(standIn: object, fn: () => T): T {
  vi.stubGlobal('document', standIn);
  try {
    return fn();
  } finally {
    vi.unstubAllGlobals();
  }
}

/** Appends an element that the test owns to the page. `afterEach` removes it again. */
function inject(tag: 'div' | 'img'): HTMLElement {
  const element = document.createElement(tag);
  element.setAttribute('data-injected', '');
  document.body.appendChild(element);
  return element;
}

/** Two injected images, as the collection a browser returns when they share one name. */
function injectedPair(): NodeListOf<Element> {
  inject('img');
  inject('img');
  return document.querySelectorAll('img[data-injected]');
}

afterEach(() => {
  document.querySelectorAll('[data-injected]').forEach((element) => element.remove());
});

/** The day cell that carries the roving tab stop. */
function tabStop(): HTMLElement {
  const cell = document.querySelector<HTMLElement>('.dpng-day[tabindex="0"]');
  if (!cell) throw new Error('no roving tab stop rendered');
  return cell;
}

/** The zoom cell that carries the roving tab stop. */
function zoomTabStop(): HTMLElement {
  const cell = document.querySelector<HTMLElement>('.dpng-zoom__cell[tabindex="0"]');
  if (!cell) throw new Error('no roving tab stop in the zoom grid');
  return cell;
}

/** The open popover panel. */
function dialog(): HTMLElement {
  const panel = document.querySelector<HTMLElement>('[role="dialog"]');
  if (!panel) throw new Error('the popover is not open');
  return panel;
}

/** Option texts of one time select, without the leading "no time chosen" option. */
function marks(part: 'minute' | 'meridiem'): string[] {
  const select = document.querySelector<HTMLSelectElement>(`select[data-part="${part}"]`);
  if (!select) throw new Error(`no ${part} select rendered`);
  return Array.from(select.options)
    .filter((option) => option.value !== '')
    .map((option) => option.textContent ?? '');
}

/* -------------------------------------------------------------------------- */
/*                           TimePicker: minute step                          */
/* -------------------------------------------------------------------------- */

/** The step is typed as a number, but it is whatever the host read from its settings. */
function mountWithStep(minuteStep: unknown): void {
  const time: TimeOptions = { enabled: true, minuteStep: minuteStep as number };
  render(<DatePicker today={TODAY} locale="en-US" time={time} />);
}

const FRACTIONS_BELOW_ONE = [0.5, 0.25, 1e-9, Number.MIN_VALUE, 0.9999999];

const VALID_STEPS: [number, string[]][] = [
  [15, ['00', '15', '30', '45']],
  [20, ['00', '20', '40']],
  [30, ['00', '30']],
  [60, ['00']],
];

/** A step above 60 is among them. The minute list covers one hour. */
const REJECTED_STEPS = [0, -15, Number.NaN, Number.POSITIVE_INFINITY, 61, 120, '15', null];

describe('TimePicker: minute step', () => {
  // Before the fix the guard was `step > 0`. A fraction passed it, `Math.floor`
  // made it 0, and the loop that adds the step to the minute never ended. The
  // tab froze and then ran out of memory.
  it.each(FRACTIONS_BELOW_ONE)('falls back to 30 for the fraction %s', (minuteStep) => {
    const ms = elapsed(() => mountWithStep(minuteStep));
    expect(ms).toBeLessThan(BUDGET_MS);
    expect(marks('minute')).toEqual(['00', '30']);
  });

  it('applies the same guard when the part is composed by hand', () => {
    const ms = elapsed(() => {
      render(
        <DatePickerProvider today={TODAY} locale="en-US">
          <TimePicker time={{ minuteStep: 0.5 }} />
        </DatePickerProvider>,
      );
    });
    expect(ms).toBeLessThan(BUDGET_MS);
    expect(marks('minute')).toEqual(['00', '30']);
  });

  it.each(VALID_STEPS)('keeps the marks of the valid step %s', (minuteStep, expected) => {
    mountWithStep(minuteStep);
    expect(marks('minute')).toEqual(expected);
  });

  it.each([1, 1.5])('floors %s to a step of one minute', (minuteStep) => {
    mountWithStep(minuteStep);
    expect(marks('minute')).toHaveLength(60);
  });

  it.each(REJECTED_STEPS)('falls back to 30 for the step %s', (minuteStep) => {
    mountWithStep(minuteStep);
    expect(marks('minute')).toEqual(['00', '30']);
  });
});

/* -------------------------------------------------------------------------- */
/*                           TimePicker: AM/PM words                          */
/* -------------------------------------------------------------------------- */

/** A 12-hour clock, so the row has an AM/PM select whatever the locale uses. */
const TWELVE_HOUR: TimeOptions = { use12Hours: true };

/** Renders only the time row, against a picker that already exists. */
function mountTimeRow(picker: UseDatePickerReturn, time: TimeOptions = TWELVE_HOUR): void {
  render(
    <DatePickerContext.Provider value={picker}>
      <TimePicker time={time} />
    </DatePickerContext.Provider>,
  );
}

const POLLUTED_OPTIONS: [string, string][] = [
  ['dayPeriod', 'long'],
  ['timeZoneName', 'long'],
];

describe('TimePicker: AM/PM words', () => {
  it('reads the two words from the locale', () => {
    const { result } = renderHook(() => useDatePicker({ today: TODAY, locale: 'en-US' }));
    mountTimeRow(result.current);
    expect(marks('meridiem')).toEqual(['AM', 'PM']);
  });

  // Before the fix the formatter options were a plain literal. `Intl` reads its
  // options through the prototype chain, so a polluted `Object.prototype` added
  // a day period or a time zone name to both words.
  it.each(POLLUTED_OPTIONS)('ignores a polluted Object.prototype.%s', (key, value) => {
    // The picker is built first, so only the time row renders while polluted.
    const { result } = renderHook(() => useDatePicker({ today: TODAY, locale: 'en-US' }));
    polluting(key, value, () => mountTimeRow(result.current));
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, key)).toBe(false);
    expect(marks('meridiem')).toEqual(['AM', 'PM']);
  });
});

/* -------------------------------------------------------------------------- */
/*                         PresetList: label and hint                         */
/* -------------------------------------------------------------------------- */

/**
 * A preset as `snapshot.presets` holds one. The label and the hint are typed as
 * strings, but a host that builds presets from saved data passes what it has.
 */
function savedPreset(label: unknown, hint?: unknown, disabled = false): ResolvedPreset {
  return {
    id: 'saved',
    label: label as string,
    hint: hint as string | undefined,
    disabled,
    getValue: () => null,
    isActive: () => false,
  };
}

/**
 * A disabled chip that leaves out both hint fields. `savedPreset` always sets a
 * `hint` key, so it cannot show what a preset without one reads.
 */
function hintless(): ResolvedPreset {
  return {
    id: 'saved',
    label: 'Saved',
    disabled: true,
    getValue: () => null,
    isActive: () => false,
  };
}

/** The two fields a chip takes its hint from. */
const HINT_FIELDS = ['resolvedHint', 'hint'];

function mountPresets(presets: readonly ResolvedPreset[], showHints = false): void {
  render(
    <DatePickerProvider today={TODAY} locale="en-US">
      <PresetList presets={presets} showClear={false} showHints={showHints} />
    </DatePickerProvider>,
  );
}

/** The one chip these tests render, or `null` when it did not mount. */
function chip(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-preset="saved"]');
}

/** Values that React refuses as a child. */
const NOT_RENDERABLE: [string, unknown][] = [
  ['a plain object', {}],
  ['an object with no usable toString', json('{"toString":1}')],
  ['a Date', new Date(2026, 8, 4)],
  ['an array that holds an object', ['a', {}]],
];

const KEPT_LABELS: [string, unknown, string][] = [
  ['a number', 42, '42'],
  ['an empty string', '', ''],
];

describe('PresetList: label and hint', () => {
  // Before the fix the label went to React as a child with no shape check.
  // React throws on an object child, and without an error boundary in the host
  // that unmounts the whole root.
  it.each(NOT_RENDERABLE)('shows the id when the label is %s', (_name, label) => {
    expect(() => quietly(() => mountPresets([savedPreset(label)]))).not.toThrow();
    expect(chip()?.textContent).toBe('saved');
  });

  it.each([true, null, undefined, Number.NaN])('shows the id when the label is %s', (label) => {
    mountPresets([savedPreset(label)]);
    expect(chip()?.textContent).toBe('saved');
  });

  it('survives the same label when it arrives through the presets option', () => {
    const preset = { id: 'saved', label: {}, getValue: () => null } as unknown as DatePreset;
    const ui = <DatePicker today={TODAY} locale="en-US" presets={[preset]} />;
    expect(() => quietly(() => render(ui))).not.toThrow();
  });

  it('keeps a text label as text', () => {
    mountPresets([savedPreset('Next <b>week</b>')]);
    expect(chip()?.textContent).toBe('Next <b>week</b>');
    expect(chip()?.querySelector('b')).toBeNull();
  });

  it.each(KEPT_LABELS)('keeps a label that is %s', (_name, label, expected) => {
    mountPresets([savedPreset(label)]);
    expect(chip()?.textContent).toBe(expected);
  });

  // Before the fix the hint of a disabled chip was a child with no shape check
  // too. An enabled chip has a formatted string there, so only a chip that
  // could not produce a value showed what the host passed.
  it.each(NOT_RENDERABLE)('drops a hint that is %s', (_name, hint) => {
    const preset = savedPreset('Saved', hint, true);
    expect(() => quietly(() => mountPresets([preset], true))).not.toThrow();
    expect(chip()?.textContent).toBe('Saved');
    expect(chip()?.querySelector('.dpng-preset__hint')).toBeNull();
    expect(chip()?.hasAttribute('title')).toBe(false);
  });

  // Before the fix `title` took the hint as it came. React turns an attribute
  // value into a string, and that throws for an object whose `toString` is not
  // a function. JSON can carry such an object.
  it('mounts a chip whose hint cannot become a string', () => {
    const preset = savedPreset('Saved', json('{"toString":1}'), true);
    expect(() => quietly(() => mountPresets([preset]))).not.toThrow();
    expect(chip()?.hasAttribute('title')).toBe(false);
  });

  it('gives the chip no title when the hint is not text', () => {
    const { result } = renderHook(() => useDatePicker({ today: TODAY, locale: 'en-US' }));
    for (const [, hint] of NOT_RENDERABLE) {
      const props = result.current.getPresetProps(savedPreset('Saved', hint, true));
      expect(props['title']).toBeUndefined();
    }
  });

  it('still prints a text hint and sets it as the title', () => {
    mountPresets([savedPreset('Saved', 'Fri to Sun', true)], true);
    expect(chip()?.querySelector('.dpng-preset__hint')?.textContent).toBe('Fri to Sun');
    expect(chip()?.getAttribute('title')).toBe('Fri to Sun');
  });

  // Before the fix the chip read `resolvedHint` and `hint` with a plain property
  // access. A preset that leaves both out has no key of either name, so a
  // polluted `Object.prototype` supplied the title and the printed hint.
  it.each(HINT_FIELDS)('gives the chip no title for a planted %s', (key) => {
    const { result } = renderHook(() => useDatePicker(BASE));
    const props = polluting(key, 'planted', () => result.current.getPresetProps(hintless()));
    expect(props['title']).toBeUndefined();
  });

  it.each(HINT_FIELDS)('prints no hint for a planted %s', (key) => {
    const preset = hintless();
    pollutingFor(preset, key, 'planted', () => mountPresets([preset], true));
    expect(chip()?.textContent).toBe('Saved');
    expect(chip()?.querySelector('.dpng-preset__hint')).toBeNull();
    expect(chip()?.hasAttribute('title')).toBe(false);
  });

  it('still reads a hint that the preset carries while the prototype is polluted', () => {
    const preset: ResolvedPreset = { ...hintless(), hint: 'Fri to Sun' };
    pollutingFor(preset, 'resolvedHint', 'planted', () => mountPresets([preset], true));
    expect(chip()?.querySelector('.dpng-preset__hint')?.textContent).toBe('Fri to Sun');
    expect(chip()?.getAttribute('title')).toBe('Fri to Sun');
  });

  // The label was read the same way. A raw preset can leave the label out, and
  // the chip then showed the planted text where the id belongs.
  it('shows the id when only Object.prototype supplies a label', () => {
    const raw = { id: 'saved', disabled: false, isActive: () => false };
    const preset = raw as unknown as ResolvedPreset;
    pollutingFor(preset, 'label', 'planted', () => mountPresets([preset]));
    expect(chip()?.textContent).toBe('saved');
  });
});

/* -------------------------------------------------------------------------- */
/*                             dayMeta: style keys                            */
/* -------------------------------------------------------------------------- */

const NON_CSS_KEYS = [
  'constructor',
  'hasOwnProperty',
  'isPrototypeOf',
  'propertyIsEnumerable',
  'toLocaleString',
  'toString',
  'valueOf',
  'getPropertyPriority',
  'getPropertyValue',
  'item',
  'length',
  'parentRule',
  'removeProperty',
  'setProperty',
  '0',
  '12',
  '',
  '_private',
  ' color',
];

describe('dayMeta: style keys', () => {
  // Before the fix every key with a string or number value was forwarded. React
  // calls `hasOwnProperty` on the style object it is given, so an own key of
  // that name made React call a string and throw during the commit.
  it('drops a key named hasOwnProperty and keeps the rest', () => {
    const style = dayMetaStyle(json('{"hasOwnProperty":"x","color":"red"}'));
    expect(Object.keys(style ?? {})).toEqual(['color']);
  });

  it.each(NON_CSS_KEYS)('drops the key %j', (key) => {
    expect(dayMetaStyle({ [key]: 'x', color: 'red' })).toEqual({ color: 'red' });
  });

  it('keeps every real CSS property name', () => {
    const style = {
      color: 'red',
      opacity: 0.5,
      'background-image': 'none',
      '--dpng-cell-size': '3rem',
      WebkitLineClamp: 2,
      cssFloat: 'left',
    };
    expect(dayMetaStyle(style)).toEqual(style);
  });

  it('mounts a day whose style carries built-in member names', () => {
    const style = json('{"hasOwnProperty":"x","toString":"x","length":"9","color":"red"}');
    const dayMeta = (): DayMeta => ({ style: style as DayMeta['style'] });
    const ui = <DatePicker today={TODAY} locale="en-US" dayMeta={dayMeta} />;
    expect(() => quietly(() => render(ui))).not.toThrow();
    expect(tabStop().style.color).toBe('red');
  });
});

/* -------------------------------------------------------------------------- */
/*             Reads of document that a named element can shadow              */
/* -------------------------------------------------------------------------- */

function popover(open: boolean, portalContainer?: Element): ReactElement {
  return (
    <DatePicker
      variant="popover"
      open={open}
      portalContainer={portalContainer}
      today={TODAY}
      locale="en-US"
    />
  );
}

/** Opens a popover inside `wrap` and returns where its panel was placed. */
function placement(wrap: (open: () => void) => void): string {
  const view = render(popover(false));
  wrap(() => view.rerender(popover(true)));
  const { top, left } = dialog().style;
  view.unmount();
  return `top ${top}, left ${left}`;
}

describe('document properties that a named element can shadow', () => {
  // Before the fix the portal defaulted to `document.body`. An injected
  // `<img name="body">` shadows that property, and the dialog was mounted
  // inside the image.
  it('opens the popover in the real body when document.body is an injected element', () => {
    const body = document.body;
    const decoy = inject('img');
    const { rerender } = render(popover(false));

    shadowing('body', decoy, () => {
      expect(document.body).toBe(decoy);
      rerender(popover(true));
    });

    expect(dialog().parentElement).toBe(body);
    expect(decoy.childElementCount).toBe(0);
  });

  // Two elements that share the name make the property a collection. React
  // refuses to portal into anything that is not a node, so the render threw.
  it('opens the popover when document.body is a collection', () => {
    const body = document.body;
    const pair = injectedPair();
    const { rerender } = render(popover(false));

    shadowing('body', pair, () => {
      expect(() => quietly(() => rerender(popover(true)))).not.toThrow();
    });

    expect(dialog().parentElement).toBe(body);
  });

  it('still opens the popover in a portal container that the host passes', () => {
    const host = inject('div');
    render(popover(true, host));
    expect(dialog().parentElement).toBe(host);
  });

  // Before the fix the root key handler ran `root.contains(document.activeElement)`.
  // With the property shadowed by a collection that call throws, and no arrow
  // key reached the engine again.
  it('keeps arrow keys working when document.activeElement is a collection', () => {
    const pair = injectedPair();
    render(<DatePicker today={TODAY} locale="en-US" />);
    const start = tabStop();
    start.focus();

    const errors = windowErrorsDuring(() => {
      shadowing('activeElement', pair, () => {
        expect(document.activeElement).toBe(pair);
        fireEvent.keyDown(start, { key: 'ArrowRight' });
      });
    });

    expect(errors).toEqual([]);
    expect(tabStop().dataset['date']).toBe('2026-09-05');
    expect(document.activeElement).toBe(tabStop());
  });

  // With one injected element the same call did not throw. It reported that
  // focus was outside the picker, so focus stopped following the tab stop.
  it('moves focus with the tab stop when document.activeElement is an injected element', () => {
    const decoy = inject('img');
    render(<DatePicker today={TODAY} locale="en-US" />);
    const start = tabStop();
    start.focus();

    shadowing('activeElement', decoy, () => {
      fireEvent.keyDown(start, { key: 'ArrowRight' });
    });

    expect(tabStop().dataset['date']).toBe('2026-09-05');
    expect(document.activeElement).toBe(tabStop());
  });

  // The zoom grid made the same `contains` call in its own key handler.
  it('keeps arrow keys working in the zoom grid under the same shadowing', () => {
    const pair = injectedPair();
    render(<DatePicker today={TODAY} locale="en-US" />);
    fireEvent.click(screen.getByRole('button', { name: /zoom out/ }));
    const start = zoomTabStop();
    start.focus();

    const errors = windowErrorsDuring(() => {
      shadowing('activeElement', pair, () => {
        fireEvent.keyDown(start, { key: 'ArrowRight' });
      });
    });

    expect(errors).toEqual([]);
    expect(zoomTabStop().dataset['zoom']).toBe('2026-10');
    expect(document.activeElement).toBe(zoomTabStop());
  });

  // Before the fix the popover remembered `document.activeElement` as the
  // element to return focus to. Shadowed, that was the injected element, and
  // closing the popover left focus on the body.
  it('returns focus to the trigger when document.activeElement is shadowed', () => {
    const decoy = inject('img');
    render(<DatePicker variant="popover" today={TODAY} locale="en-US" />);
    const trigger = screen.getByRole('button', { name: 'Select date' });
    trigger.focus();

    shadowing('activeElement', decoy, () => {
      fireEvent.click(trigger);
      fireEvent.keyDown(tabStop(), { key: 'Escape' });
    });

    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  // Before the fix the popover compared its first and its last button with
  // `document.activeElement`. Shadowed, that was the injected element, so Tab on
  // the last button and Shift+Tab on the first one were left to the browser.
  it('keeps Tab inside the popover when document.activeElement is shadowed', () => {
    const decoy = inject('img');
    const { result } = renderHook(() => useDatePicker(BASE));
    render(
      <DatePickerContext.Provider value={result.current}>
        <Popover open>
          <button type="button">First</button>
          <button type="button">Last</button>
        </Popover>
      </DatePickerContext.Provider>,
    );
    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });
    // jsdom has no layout, and the popover skips an element that has no size.
    for (const button of [first, last]) {
      Object.defineProperty(button, 'offsetWidth', { configurable: true, value: 80 });
    }

    last.focus();
    shadowing('activeElement', decoy, () => {
      fireEvent.keyDown(last, { key: 'Tab' });
    });
    expect(document.activeElement).toBe(first);

    shadowing('activeElement', decoy, () => {
      fireEvent.keyDown(first, { key: 'Tab', shiftKey: true });
    });
    expect(document.activeElement).toBe(last);
  });

  // Before the fix the popover measured the viewport on
  // `document.documentElement`. A shadowed property has no size, so the panel
  // position came out as "NaNpx".
  it('places the popover the same way when document.documentElement is shadowed', () => {
    const pair = injectedPair();
    const expected = placement((open) => open());
    const actual = placement((open) => shadowing('documentElement', pair, open));
    expect(actual).toBe(expected);
  });
});

/* -------------------------------------------------------------------------- */
/*                 A global document that is not a Document                   */
/* -------------------------------------------------------------------------- */

/** A property of the document, and the helper that reads it. */
const DOCUMENT_READS: [ShadowedProperty, () => Element | null][] = [
  ['activeElement', activeElement],
  ['body', documentBody],
  ['documentElement', documentRoot],
];

describe('a global document that is not a real Document', () => {
  // The accessors on `Document.prototype` throw for a document that another DOM
  // library has built. The helpers then read the property of that document.
  it.each(DOCUMENT_READS)('reads %s from the document itself', (name, read) => {
    const element = inject('div');
    expect(withDocument({ [name]: element }, read)).toBe(element);
  });

  // That read is a plain one, so a named element can still shadow it. The
  // callers use what they get as an element, so any other value reads as null.
  it.each(DOCUMENT_READS)('gives null when %s is not an element', (name, read) => {
    const pair = injectedPair();
    expect(withDocument({ [name]: pair }, read)).toBeNull();
    expect(withDocument({ [name]: 'text' }, read)).toBeNull();
    expect(withDocument({}, read)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/*            dayMeta: fields that only Object.prototype supplies             */
/* -------------------------------------------------------------------------- */

/** A `dayMeta` that decorates nothing. Every day of the month still gets an object. */
const noDecoration = (): DayMeta => ({});

const UNDECORATED: UseDatePickerOptions = { ...BASE, dayMeta: noDecoration };

/** One day of the visible month, as the hook hands it to `getDayProps`. */
function dayOf(picker: UseDatePickerReturn, key: string): DayInfo {
  const day = picker.snapshot.months[0]?.days.find((candidate) => candidate.key === key);
  if (!day) throw new Error(`no day ${key} in the visible month`);
  return day;
}

/** A `dayMeta` field, a planted value for it, and the day button prop it would reach. */
const BUTTON_FIELDS: [string, unknown, string][] = [
  ['className', 'planted', 'className'],
  ['tooltip', 'planted', 'title'],
  ['style', { position: 'fixed', inset: 0 }, 'style'],
];

/** A `dayMeta` field, a planted value for it, and the element it would add to every day. */
const CONTENT_FIELDS: [string, unknown, string][] = [
  ['note', 'planted', '.dpng-day__note'],
  ['badge', 7, '.dpng-day__badge'],
  ['dots', ['red'], '.dpng-day__dots'],
];

describe('dayMeta: fields that only Object.prototype supplies', () => {
  // Before the fix the binding read each field with a plain property access. On
  // a page with a polluted `Object.prototype`, every day whose `dayMeta` result
  // left the field out took the planted value. A planted `style` could stretch
  // one day button over the whole page.
  it.each(BUTTON_FIELDS)('keeps a planted %s off the day button', (key, value, prop) => {
    const { result } = renderHook(() => useDatePicker(UNDECORATED));
    const day = dayOf(result.current, '2026-09-10');
    expect(day.meta).toEqual({});

    const clean = result.current.getDayProps(day);
    const polluted = polluting(key, value, () => result.current.getDayProps(day));

    expect(polluted[prop]).toEqual(clean[prop]);
  });

  it.each(CONTENT_FIELDS)('adds no element for a planted %s', (key, value, selector) => {
    polluting(key, value, () => {
      render(<DatePicker today={TODAY} locale="en-US" dayMeta={noDecoration} />);
    });
    expect(tabStop().dataset['date']).toBe('2026-09-04');
    expect(document.querySelector(selector)).toBeNull();
  });

  it('reads the colour and the label of a dot from the dot itself', () => {
    expect(polluting('color', 'red', () => dayMetaDots([{}]))).toEqual([]);
    const labelled = polluting('label', 'planted', () => dayMetaDots([{ color: 'red' }]));
    expect(labelled).toEqual([{ color: 'red', label: undefined }]);
  });

  it('still reads an own field and a class getter while the prototype is polluted', () => {
    class Priced {
      get note(): string {
        return '$248';
      }
    }
    const absent = polluting('note', 'planted', () => dayMetaField({}, 'note'));
    const own = polluting('note', 'planted', () => dayMetaField({ note: '$12' }, 'note'));
    const getter = polluting('note', 'planted', () => dayMetaField(new Priced(), 'note'));
    expect([absent, own, getter]).toEqual([undefined, '$12', '$248']);
    expect(dayMetaField(undefined, 'note')).toBeUndefined();
    expect(dayMetaField(null, 'note')).toBeUndefined();
  });

  it('keeps every field that the host sets', () => {
    const meta: DayMeta = {
      note: '$248',
      badge: 3,
      dots: [{ color: 'red', label: 'Peak' }],
      tooltip: 'Peak rate',
      className: 'peak',
      style: { color: 'red' },
    };
    const dayMeta = (): DayMeta => meta;
    render(<DatePicker today={TODAY} locale="en-US" dayMeta={dayMeta} />);

    const cell = tabStop();
    expect(cell.classList.contains('peak')).toBe(true);
    expect(cell.getAttribute('title')).toBe('Peak rate');
    expect(cell.style.color).toBe('red');
    expect(cell.querySelector('.dpng-day__note')?.textContent).toBe('$248');
    expect(cell.querySelector('.dpng-day__badge')?.textContent).toBe('3');
    expect(cell.querySelector('.dpng-day__dot')?.getAttribute('title')).toBe('Peak');
  });
});

/* -------------------------------------------------------------------------- */
/*           Props and options that only Object.prototype supplies            */
/* -------------------------------------------------------------------------- */

/** An option that also shapes the card, a planted value for it, and what that would add. */
const CARD_OPTIONS: [string, unknown, string][] = [
  ['mode', 'range', '.dpng-fields'],
  ['presets', [], '.dpng-presets'],
  ['showWeekNumbers', true, '[data-week-numbers]'],
  ['time', { enabled: true }, '.dpng-time'],
];

describe('props and options that only Object.prototype supplies', () => {
  // Before the fix each component destructured the props object React gave it.
  // A prop the host left out was then answered by a polluted `Object.prototype`.
  // A planted `className` or `style` reached the root and the parts below it.
  it('gives no element a class name that the host did not pass', () => {
    polluting('className', 'planted', () => {
      render(<DatePicker mode="range" today={TODAY} locale="en-US" />);
    });
    expect(document.querySelector('.dpng-day')).not.toBeNull();
    expect(document.querySelectorAll('.planted')).toHaveLength(0);
  });

  // A planted `variant` of `modal`, together with a planted `open`, turned an
  // inline picker into a layer over the whole page.
  it('stays inline when only Object.prototype names another variant', () => {
    polluting('variant', 'modal', () => {
      render(<DatePicker today={TODAY} locale="en-US" />);
    });
    expect(document.querySelector('.dpng')?.getAttribute('data-variant')).toBe('inline');
    expect(document.querySelector('.dpng-day')).not.toBeNull();
  });

  // The engine reads only the options that the host passed. The card reads some
  // of them again to choose its parts, and it must read them the same way. If it
  // did not, a planted `mode` would show the header and the two fields of a range
  // around a calendar that picks one date.
  it.each(CARD_OPTIONS)('adds nothing to the card for a planted %s', (key, value, selector) => {
    pollutingWhere(holdsOptions, key, value, () => {
      render(<DatePicker today={TODAY} locale="en-US" />);
    });
    expect(document.querySelector('.dpng')?.getAttribute('data-mode')).toBe('single');
    expect(tabStop().dataset['date']).toBe('2026-09-04');
    expect(document.querySelector(selector)).toBeNull();
  });

  // `Popover` is a part of its own. A host that composes one by hand and names no
  // variant gets a popover, not a modal over the whole page.
  it('keeps a popover that the host composes by hand a popover', () => {
    const { result } = renderHook(() => useDatePicker(BASE));
    polluting('variant', 'modal', () => {
      render(
        <DatePickerContext.Provider value={result.current}>
          <Popover open />
        </DatePickerContext.Provider>,
      );
    });
    expect(dialog().getAttribute('data-variant')).toBe('popover');
    expect(dialog().hasAttribute('aria-modal')).toBe(false);
    expect(document.querySelector('.dpng-backdrop')).toBeNull();
  });

  // Before the fix the hook read `rangeSemantics` with a plain property access
  // for the context that a chip hands to `isActive`. The engine counts nights for
  // a host that leaves the option out, and the preset must be told the same.
  it('tells a preset to count nights when the host names no rangeSemantics', () => {
    const countsNights: ResolvedPreset = {
      ...savedPreset('Saved'),
      isActive: (_value, context) => context.rangeSemantics === 'nights',
    };
    const mount = (options: UseDatePickerOptions): UseDatePickerReturn =>
      renderHook(() => useDatePicker(options)).result.current;

    const unset = polluting('rangeSemantics', 'days', () => mount(BASE));
    const days = mount({ ...BASE, rangeSemantics: 'days' });

    expect(unset.getPresetProps(countsNights)['aria-pressed']).toBe(true);
    expect(days.getPresetProps(countsNights)['aria-pressed']).toBe(false);
  });

  it('does not adopt a picker that the host did not pass', () => {
    const options: UseDatePickerOptions = { ...BASE, defaultValue: plainDate(2026, 9, 20) };
    const planted = renderHook(() => useDatePicker(options)).result.current;
    polluting('picker', planted, () => {
      render(
        <DatePickerProvider today={TODAY} locale="en-US">
          <Calendar />
        </DatePickerProvider>,
      );
    });
    expect(tabStop().dataset['date']).toBe('2026-09-04');
    expect(document.querySelector('[data-selected="true"]')).toBeNull();
  });

  it('copies the props that the host passed and nothing else', () => {
    const copy = ownProps<{ showNav: boolean; className?: string }>({ showNav: false });
    const read = polluting('className', 'planted', () => [copy.showNav, copy.className]);
    const prototype: unknown = Object.getPrototypeOf(copy);
    expect(read).toEqual([false, undefined]);
    expect(prototype).toBeNull();
  });

  // Before the fix `mergeProps` read the base value of each key with a plain
  // property access. The root has no style of its own, so a planted `style` was
  // merged under the one the host passed.
  it('merges a host style with nothing from Object.prototype', () => {
    const { result } = renderHook(() => useDatePicker(BASE));
    const planted = { position: 'fixed' };
    const style = { color: 'red' };
    const props = polluting('style', planted, () => result.current.getRootProps({ style }));
    expect(props.style).toEqual({ color: 'red' });
  });

  // Before the fix the hook compared and copied options with a plain property
  // access. When the host stopped passing an option, the planted value of that
  // name went to the engine as if the host had set it.
  it('clears an option that the host stops passing', () => {
    const initialProps: UseDatePickerOptions = { ...BASE, minDate: plainDate(2026, 9, 2) };
    const view = renderHook(useDatePicker, { initialProps });
    expect(dayOf(view.result.current, '2026-09-01').isDisabled).toBe(true);

    polluting('minDate', plainDate(2026, 9, 20), () => view.rerender(BASE));

    expect(dayOf(view.result.current, '2026-09-10').isDisabled).toBe(false);
  });

  // Before the fix the hook looked up the text a user is typing with a plain
  // property access. A field nobody typed in has no key in that object, so a
  // polluted `Object.prototype.start` took the place of the selected date.
  it('keeps the selected date in a text input that nobody typed in', () => {
    const options: UseDatePickerOptions = { ...BASE, defaultValue: plainDate(2026, 9, 10) };
    const { result } = renderHook(() => useDatePicker(options));
    const planted = { text: 'planted', invalid: true };
    const props = polluting('start', planted, () => result.current.getInputProps('start'));
    expect(props.value).toBe('09/10/2026');
    expect(props['aria-invalid']).toBe(false);
  });

  // `ownProps` copies the props and not the objects they hold. A field of such
  // an object is read with `ownField`.
  it('reads a field of an object in a prop from that object itself', () => {
    class QuarterHours {
      get minuteStep(): number {
        return 15;
      }
    }
    const empty: TimeOptions = {};
    const filled: TimeOptions = { minuteStep: 5 };
    const inherited: TimeOptions = new QuarterHours();
    const absent = polluting('minuteStep', 20, () => ownField(empty, 'minuteStep'));
    const own = polluting('minuteStep', 20, () => ownField(filled, 'minuteStep'));
    const getter = polluting('minuteStep', 20, () => ownField(inherited, 'minuteStep'));
    const enabled = polluting('enabled', true, () => ownField(empty, 'enabled'));
    expect([absent, own, getter]).toEqual([undefined, 5, 15]);
    expect(enabled).toBeUndefined();
    expect(ownField<TimeOptions, 'enabled'>(undefined, 'enabled')).toBeUndefined();
    expect(ownField<TimeOptions, 'enabled'>(null, 'enabled')).toBeUndefined();
  });
});

/* -------------------------------------------------------------------------- */
/*                     TimePicker: the times of the value                     */
/* -------------------------------------------------------------------------- */

/** The value of one select in the time row. */
function chosen(part: 'hour' | 'minute' | 'meridiem'): string {
  const select = document.querySelector<HTMLSelectElement>(`select[data-part="${part}"]`);
  if (!select) throw new Error(`no ${part} select rendered`);
  return select.value;
}

describe('TimePicker: the times of the value', () => {
  // Before the fix the row read `snapshot.value.times` with a plain property
  // access. A value with no times has no such key, so a polluted
  // `Object.prototype.times` was shown as the chosen time.
  it('shows no time when only Object.prototype supplies one', () => {
    const { result } = renderHook(() => useDatePicker(BASE));
    expect(Object.keys(result.current.snapshot.value)).not.toContain('times');

    const planted = { start: plainTime(15, 30), end: null };
    polluting('times', planted, () => mountTimeRow(result.current));

    expect(chosen('hour')).toBe('');
    expect(chosen('minute')).toBe('');
    expect(chosen('meridiem')).toBe('am');
  });

  it('still shows the time that the value carries', () => {
    const { result } = renderHook(() => useDatePicker(BASE));
    act(() => result.current.actions.select(plainDate(2026, 9, 10)));
    act(() => result.current.actions.setTime('start', plainTime(15, 30)));

    const planted = { start: plainTime(1, 0), end: null };
    polluting('times', planted, () => mountTimeRow(result.current));

    expect(chosen('hour')).toBe('3');
    expect(chosen('minute')).toBe('30');
    expect(chosen('meridiem')).toBe('pm');
  });
});

/* -------------------------------------------------------------------------- */
/*                       TimePicker: the fields of time                       */
/* -------------------------------------------------------------------------- */

/** Renders the time row for one `time` object, reads its markup and unmounts it again. */
function timeRowMarkup(picker: UseDatePickerReturn, time: TimeOptions): string {
  const view = render(
    <DatePickerContext.Provider value={picker}>
      <TimePicker time={time} />
    </DatePickerContext.Provider>,
  );
  const markup = view.container.innerHTML;
  view.unmount();
  return markup;
}

/** Option texts of the hour select that cannot be chosen. */
function disabledHours(): string[] {
  const select = document.querySelector<HTMLSelectElement>('select[data-part="hour"]');
  if (!select) throw new Error('no hour select rendered');
  return Array.from(select.options)
    .filter((option) => option.disabled)
    .map((option) => option.textContent ?? '');
}

/** A field of `time`, and a planted value for it that would change the selects. */
const TIME_FIELDS: [string, unknown][] = [
  ['use12Hours', false],
  ['minuteStep', 15],
  ['withSeconds', true],
  ['minTime', plainTime(23, 0)],
  ['maxTime', plainTime(0, 30)],
];

describe('TimePicker: the fields of time', () => {
  // Before the fix the row read each field of `time` with a plain property
  // access. The engine reads `minTime` and `maxTime` from the object the host
  // passed. On a page with a polluted `Object.prototype` the selects disabled
  // hours that the engine accepts, and a planted step changed the minute list.
  it.each(TIME_FIELDS)('renders the same selects for a planted %s', (key, value) => {
    const { result } = renderHook(() => useDatePicker(BASE));
    const time: TimeOptions = {};
    const clean = timeRowMarkup(result.current, time);
    const polluted = pollutingFor(time, key, value, () => timeRowMarkup(result.current, time));
    expect(clean).toContain('data-part="meridiem"');
    expect(polluted).toBe(clean);
  });

  it('still reads every field that the host sets', () => {
    const { result } = renderHook(() => useDatePicker(BASE));
    const time: TimeOptions = {
      use12Hours: false,
      minuteStep: 15,
      minTime: plainTime(2, 0),
      maxTime: plainTime(21, 59),
    };
    pollutingFor(time, 'minuteStep', 20, () => mountTimeRow(result.current, time));
    expect(document.querySelector('select[data-part="meridiem"]')).toBeNull();
    expect(marks('minute')).toEqual(['00', '15', '30', '45']);
    expect(disabledHours()).toEqual(['00', '01', '22', '23']);
  });

  it('still reads a field that the time object inherits from its class', () => {
    class QuarterHours {
      get minuteStep(): number {
        return 15;
      }
    }
    const { result } = renderHook(() => useDatePicker(BASE));
    const time: TimeOptions = new QuarterHours();
    pollutingFor(time, 'minuteStep', 20, () => mountTimeRow(result.current, time));
    expect(marks('minute')).toEqual(['00', '15', '30', '45']);
  });
});

/* -------------------------------------------------------------------------- */
/*                          DatePicker: the time row                          */
/* -------------------------------------------------------------------------- */

describe('DatePicker: the time row', () => {
  // Before the fix the picker read `time.enabled` with a plain property access.
  // A host that passed a `time` object without that field got the time row as
  // soon as `Object.prototype.enabled` was planted.
  it('leaves the time row off when only Object.prototype supplies enabled', () => {
    const time: TimeOptions = { minuteStep: 15 };
    pollutingFor(time, 'enabled', true, () => {
      render(<DatePicker today={TODAY} locale="en-US" time={time} />);
    });
    expect(document.querySelector('.dpng-day')).not.toBeNull();
    expect(document.querySelector('.dpng-time')).toBeNull();
  });

  it('still shows the time row for a host that enables it', () => {
    const time: TimeOptions = { enabled: true };
    pollutingFor(time, 'enabled', false, () => {
      render(<DatePicker today={TODAY} locale="en-US" time={time} />);
    });
    expect(document.querySelector('.dpng-time')).not.toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/*                     Popover: the theme of the backdrop                     */
/* -------------------------------------------------------------------------- */

/** A modal that the host composes by hand, against a picker that already exists. */
function mountModal(picker: UseDatePickerReturn, rootProps: Record<string, unknown>): void {
  render(
    <DatePickerContext.Provider value={picker}>
      <Popover open variant="modal" rootProps={rootProps} />
    </DatePickerContext.Provider>,
  );
}

/** The layer behind an open modal. */
function backdrop(): HTMLElement {
  const layer = document.querySelector<HTMLElement>('.dpng-backdrop');
  if (!layer) throw new Error('no backdrop rendered');
  return layer;
}

describe('Popover: the theme of the backdrop', () => {
  // Before the fix the backdrop read `rootProps['data-theme']` with a plain
  // property access. A host that composed a modal by hand and named no theme
  // got the planted one on the backdrop.
  it('gives the backdrop no theme when only Object.prototype names one', () => {
    const { result } = renderHook(() => useDatePicker(BASE));
    const rootProps = { 'data-size': 'sm' };
    pollutingFor(rootProps, 'data-theme', 'planted', () => mountModal(result.current, rootProps));
    expect(dialog().getAttribute('data-size')).toBe('sm');
    expect(backdrop().hasAttribute('data-theme')).toBe(false);
  });

  it('still gives the backdrop the theme that the host names', () => {
    const { result } = renderHook(() => useDatePicker(BASE));
    mountModal(result.current, { 'data-theme': 'midnight' });
    expect(dialog().getAttribute('data-theme')).toBe('midnight');
    expect(backdrop().getAttribute('data-theme')).toBe('midnight');
  });
});

/* -------------------------------------------------------------------------- */
/*                       PickerFooter: the Apply button                       */
/* -------------------------------------------------------------------------- */

/** A stay of two nights, 10 to 12 September. */
const STAY = { start: plainDate(2026, 9, 10), end: plainDate(2026, 9, 12) };

/** A footer with an Apply button, in a range picker that already holds the stay. */
function mountFooter(minNights: number, applyDisabled?: boolean): void {
  render(
    <DatePickerProvider {...BASE} mode="range" value={STAY} minNights={minNights}>
      <PickerFooter showApply applyDisabled={applyDisabled} />
    </DatePickerProvider>,
  );
}

/** Prints the verdict on the selection, so a test can read it next to the button. */
function Verdict(): ReactElement {
  const { snapshot } = useDatePickerContext();
  return <span data-testid="verdict">{snapshot.validation.valid ? 'valid' : 'not valid'}</span>;
}

/** A calendar, the verdict on the selection and a footer with an Apply button. */
function mountPicker(options: UseDatePickerOptions): void {
  render(
    <DatePickerProvider {...BASE} {...options}>
      <Calendar />
      <Verdict />
      <PickerFooter showApply />
    </DatePickerProvider>,
  );
}

function applyButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('[data-action="apply"]');
  if (!button) throw new Error('no Apply button rendered');
  return button;
}

function verdict(): string | null {
  return screen.getByTestId('verdict').textContent;
}

/** The day cell of one ISO date. */
function dayCell(iso: string): HTMLElement {
  const cell = document.querySelector<HTMLElement>(`.dpng-day[data-date="${iso}"]`);
  if (!cell) throw new Error(`no day cell for ${iso}`);
  return cell;
}

/**
 * One click in a unit mode stores the whole week or month. The click is judged
 * on the clicked day alone. The verdict judges both ends of the unit and the
 * days between them, so it refuses each unit below. Today is Friday 4 September.
 */
const UNIT_PICKS: [string, UseDatePickerOptions, string][] = [
  ['month mode with disableFuture', { mode: 'month', disableFuture: true }, '2026-09-03'],
  ['month mode with disablePast', { mode: 'month', disablePast: true }, '2026-09-10'],
  ['month mode with disableWeekends', { mode: 'month', disableWeekends: true }, '2026-09-10'],
  ['week mode with disableFuture', { mode: 'week', disableFuture: true }, '2026-09-03'],
  ['week mode with disablePast', { mode: 'week', disablePast: true }, '2026-09-04'],
  ['week mode with disableWeekends', { mode: 'week', disableWeekends: true }, '2026-09-10'],
];

describe('PickerFooter: the Apply button', () => {
  // Before the fix the button was disabled only while the selection was
  // incomplete. A complete range that broke `minNights` could be applied from
  // the React footer. The vanilla footer already refused it.
  it('is disabled in range mode while the range is complete but not valid', () => {
    mountFooter(5);
    expect(applyButton().disabled).toBe(true);
  });

  it('stays enabled for a complete range that is valid', () => {
    mountFooter(1);
    expect(applyButton().disabled).toBe(false);
  });

  it('is disabled while the selection is incomplete', () => {
    render(
      <DatePickerProvider {...BASE} mode="range">
        <PickerFooter showApply />
      </DatePickerProvider>,
    );
    expect(applyButton().disabled).toBe(true);
  });

  it('still lets the host decide with applyDisabled', () => {
    mountFooter(5, false);
    expect(applyButton().disabled).toBe(false);
  });

  it('is enabled again once a valid range replaces the one that is not valid', () => {
    mountPicker({ mode: 'range', defaultValue: STAY, minNights: 5 });
    expect(verdict()).toBe('not valid');
    expect(applyButton().disabled).toBe(true);

    // A click on a complete range starts a new one. 14 to 20 September is six nights.
    fireEvent.click(dayCell('2026-09-14'));
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(dayCell('2026-09-20'));

    expect(verdict()).toBe('valid');
    expect(applyButton().disabled).toBe(false);
  });

  // Apply waits for the verdict in range mode only. If it waited here, a week or
  // a month that the picker has just accepted could never be applied.
  it.each(UNIT_PICKS)('is enabled after one click in %s', (_name, options, iso) => {
    mountPicker(options);
    expect(applyButton().disabled).toBe(true);

    fireEvent.click(dayCell(iso));

    expect(verdict()).toBe('not valid');
    expect(applyButton().disabled).toBe(false);
  });

  // A date the host supplies is stored as it is, and the verdict can refuse it.
  // In single and multiple mode Apply waits only for a complete selection.
  it('is enabled in single mode for a date that fails the verdict', () => {
    mountPicker({ defaultValue: plainDate(2026, 9, 1), minDate: plainDate(2026, 9, 10) });
    expect(verdict()).toBe('not valid');
    expect(applyButton().disabled).toBe(false);
  });

  it('is enabled in multiple mode for a list that holds an unavailable date', () => {
    mountPicker({
      mode: 'multiple',
      defaultValue: [plainDate(2026, 9, 10), plainDate(2026, 9, 12)],
      disabledDates: [plainDate(2026, 9, 12)],
    });
    expect(verdict()).toBe('not valid');
    expect(applyButton().disabled).toBe(false);
  });

  it('is enabled in multiple mode for a list longer than maxSelections', () => {
    mountPicker({
      mode: 'multiple',
      defaultValue: [plainDate(2026, 9, 10), plainDate(2026, 9, 11), plainDate(2026, 9, 12)],
      maxSelections: 2,
    });
    expect(verdict()).toBe('not valid');
    expect(applyButton().disabled).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*                     PickerFooter: the text on the left                     */
/* -------------------------------------------------------------------------- */

/** The text on the left of the footer. */
function footerText(): string | null {
  return document.querySelector('.dpng-footer__info')?.textContent ?? null;
}

/** Messages that the types call text and that are not text, or are empty. */
const NOT_TEXT: unknown[] = [{ code: 7 }, true, ''];

describe('PickerFooter: the text on the left', () => {
  // The message says why Apply is locked. Without it the footer would print the
  // summary of the range next to a disabled button and give no reason.
  it('shows the message of the verdict while the verdict locks Apply', () => {
    mountFooter(5);
    expect(applyButton().disabled).toBe(true);
    expect(footerText()).toBe('Minimum stay is 5 nights');
  });

  it('shows the summary for a valid range', () => {
    mountFooter(1);
    expect(footerText()).toBe('Sep 10 – Sep 12, 2026 · 2 nights');
  });

  it('shows the summary again once a valid range replaces the one that is not valid', () => {
    mountPicker({ mode: 'range', defaultValue: STAY, minNights: 5 });
    expect(footerText()).toBe('Minimum stay is 5 nights');

    fireEvent.click(dayCell('2026-09-14'));
    fireEvent.click(dayCell('2026-09-20'));

    expect(footerText()).toBe('Sep 14 – Sep 20, 2026 · 6 nights');
  });

  // The text follows the verdict on the range. It does not follow the button, so
  // a host that enables Apply itself still shows the reason.
  it('shows the message when the host decides the button with applyDisabled', () => {
    mountFooter(5, false);
    expect(applyButton().disabled).toBe(false);
    expect(footerText()).toBe('Minimum stay is 5 nights');
  });

  // The verdict locks Apply in range mode only, so every other mode keeps the
  // summary for a selection that fails the verdict.
  it('shows the summary in single mode for a date that fails the verdict', () => {
    mountPicker({ defaultValue: plainDate(2026, 9, 1), minDate: plainDate(2026, 9, 10) });
    expect(verdict()).toBe('not valid');
    expect(footerText()).toBe('Sep 1, 2026');
  });

  it('shows the summary in month mode for a month that fails the verdict', () => {
    mountPicker({ mode: 'month', disablePast: true });
    fireEvent.click(dayCell('2026-09-10'));
    expect(verdict()).toBe('not valid');
    expect(footerText()).toContain('Sep 30, 2026');
  });

  it('lets the info prop win over the message', () => {
    render(
      <DatePickerProvider {...BASE} mode="range" value={STAY} minNights={5}>
        <PickerFooter showApply info="Two nights are not enough" />
      </DatePickerProvider>,
    );
    expect(applyButton().disabled).toBe(true);
    expect(footerText()).toBe('Two nights are not enough');
  });

  // The footer prints the message as a React child. React throws on an object
  // child and prints nothing for `true`, so only text is printed. Any other
  // message leaves the summary in place, and so does an empty one.
  it.each(NOT_TEXT)('keeps the summary when the message of the verdict is %j', (message) => {
    const { result } = renderHook(() => useDatePicker({ ...BASE, mode: 'range', value: STAY }));
    const validation = { valid: false, message: message as string };
    const snapshot = { ...result.current.snapshot, validation };
    render(
      <DatePickerContext.Provider value={{ ...result.current, snapshot }}>
        <PickerFooter showApply />
      </DatePickerContext.Provider>,
    );
    expect(applyButton().disabled).toBe(true);
    expect(footerText()).toBe('Sep 10 – Sep 12, 2026 · 2 nights');
  });

  it('shows the message that a host rule gives as text', () => {
    const refuse = (): DayEvaluation => ({
      selectable: false,
      reason: 'custom',
      message: 'Sold out',
    });
    render(
      <DatePickerProvider {...BASE} mode="range" value={STAY} isDateUnavailable={refuse}>
        <PickerFooter showApply />
      </DatePickerProvider>,
    );
    expect(applyButton().disabled).toBe(true);
    expect(footerText()).toBe('Sold out');
  });
});
