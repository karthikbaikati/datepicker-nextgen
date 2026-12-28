/**
 * Regression suite for the hardening of the vanilla binding.
 *
 * Each block pins one defect: Escape that reopened the popover, options and
 * `dayMeta` fields read from a polluted `Object.prototype`, a `for` attribute
 * that bound to any input and blanked it, a guessable element id, and lookups
 * that trusted the markup and the document around the picker. Two more blocks
 * pin rules the React binding already had: the minute step of the time list,
 * for steps up to 60, and the text of a preset chip whose label or hint is not
 * text. Three more pin how text that is already in a bound input is read, what
 * Cancel does to that text, and what the binding still does when a host
 * callback throws.
 *
 * A test that changes a global does so for one synchronous call and puts it
 * back before it asserts, so the test runner always works on a clean page.
 */
import { within } from '@testing-library/dom';
// Registers the DOM matchers used below. `tests/setup.ts` loads them for the
// whole suite. The import here keeps this file typecheckable on its own.
import '@testing-library/jest-dom/vitest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDatePicker as createEngine } from '../../src/core/engine';
import { plainDate, toISODate } from '../../src/core/plain-date';
import {
  attachDatePicker,
  createDatePicker,
  createRenderer,
  dayKeyOf,
  defineDatePickerElement,
} from '../../src/vanilla';
import type { DatePickerElement } from '../../src/vanilla/element';
import type { DatePickerInstance } from '../../src/vanilla/mount';
import { dayKeyWithin } from '../../src/vanilla/renderer';
import type {
  ChangeMeta,
  DatePreset,
  DayMeta,
  PlainDate,
  SelectionValue,
  TimeOptions,
  VanillaOptions,
} from '../../src/vanilla';

/** 2026-09-04 is a Friday. September 2026 starts on a Tuesday. */
const TODAY: PlainDate = plainDate(2026, 9, 4);

const BASE: VanillaOptions = { mode: 'single', today: TODAY, locale: 'en-US' };

defineDatePickerElement();

interface Mounted {
  readonly instance: DatePickerInstance;
  readonly host: HTMLElement;
}

interface Attached {
  readonly instance: DatePickerInstance;
  readonly input: HTMLInputElement;
}

const mounted: { instance?: DatePickerInstance; host: HTMLElement }[] = [];

/** Mount an inline picker into a fresh container attached to the document. */
function mountInline(options: VanillaOptions = {}): Mounted {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const instance = createDatePicker(host, { ...BASE, ...options });
  mounted.push({ instance, host });
  return { instance, host };
}

/** A text input in the document with the id `when`, holding `value`. */
function textInput(value = ''): HTMLInputElement {
  const input = document.createElement('input');
  input.type = 'text';
  input.id = 'when';
  input.value = value;
  document.body.appendChild(input);
  mounted.push({ host: input });
  return input;
}

/** Attach a popover picker to a fresh text input. */
function attach(options: VanillaOptions = {}, value = ''): Attached {
  const input = textInput(value);
  const instance = attachDatePicker(input, { ...BASE, ...options });
  mounted.push({ instance, host: input });
  return { instance, input };
}

/**
 * A `<nextgen-date-picker>` in the document, with a fixed today and locale.
 * `options` are set through the property before the element connects.
 */
function element(
  attributes: Record<string, string> = {},
  options?: Partial<VanillaOptions>,
): DatePickerElement {
  const node = document.createElement('nextgen-date-picker') as DatePickerElement;
  node.setAttribute('today', '2026-09-04');
  node.setAttribute('locale', 'en-US');
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  if (options) node.options = options;
  document.body.appendChild(node);
  mounted.push({ host: node });
  return node;
}

/** The day button for an ISO date inside `root`. */
function day(root: ParentNode, iso: string): HTMLButtonElement {
  const node = root.querySelector<HTMLButtonElement>(`.dpng-day[data-date="${iso}"]`);
  if (!node) throw new Error(`no day cell for ${iso}`);
  return node;
}

/** The time select for one end of the selection inside `root`. */
function timeSelect(root: ParentNode, field: 'start' | 'end'): HTMLSelectElement {
  const node = root.querySelector<HTMLSelectElement>(`.dpng-time__select[data-field="${field}"]`);
  if (!node) throw new Error(`no ${field} time select`);
  return node;
}

/** Dispatch a bubbling, cancelable `keydown` on `target` and hand the event back. */
function keydown(target: Element, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

function selectedDates(instance: DatePickerInstance): string[] {
  return instance.engine.getSnapshot().value.dates.map(toISODate);
}

/** Silence `console.error` and read back the first argument of every call. */
function consoleErrors(): () => string[] {
  const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  return () => spy.mock.calls.map((call) => String(call[0]));
}

const plantedKeys = new Set<string>();

function unplant(): void {
  for (const key of plantedKeys) Reflect.deleteProperty(Object.prototype, key);
  plantedKeys.clear();
}

/**
 * Runs `fn` while `Object.prototype` carries `entries`, the way a pollution bug
 * elsewhere on the page would leave it, and removes them before it returns.
 * Assertions belong after the call, where the test runner works on a clean
 * prototype again.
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

type ShadowedName = 'activeElement' | 'body' | 'defaultView' | 'documentElement';

const SHADOWED_NAMES: readonly ShadowedName[] = [
  'activeElement',
  'body',
  'defaultView',
  'documentElement',
];

function unshadow(): void {
  for (const name of SHADOWED_NAMES) Reflect.deleteProperty(document, name);
}

/**
 * Runs `fn` while `document[name]` reads as `value`, which is what an element
 * such as `<img name="body">` does in a browser. It becomes an own property of
 * the document that hides the built-in one. jsdom does not expose named
 * elements that way, so the own property is defined by hand.
 */
function withShadowed<T>(name: ShadowedName, value: unknown, fn: () => T): T {
  try {
    Object.defineProperty(document, name, { value, configurable: true });
    return fn();
  } finally {
    unshadow();
  }
}

afterEach(() => {
  // A second sweep, so nothing a test planted can outlive it.
  unplant();
  unshadow();
  vi.restoreAllMocks();
  while (mounted.length > 0) {
    const entry = mounted.pop();
    if (!entry) continue;
    try {
      entry.instance?.destroy();
    } catch {
      /* already destroyed by the test itself */
    }
    entry.host.remove();
  }
  document.body.textContent = '';
});

/* -------------------------------------------------------------------------- */
/*                      Escape inside an attached popover                     */
/* -------------------------------------------------------------------------- */

describe('attachDatePicker: Escape inside the popover', () => {
  /** Press Escape on the element that holds focus. In an open panel that is a day cell. */
  function pressEscape(): KeyboardEvent {
    const active = document.activeElement;
    if (!active) throw new Error('nothing holds focus');
    return keydown(active, 'Escape');
  }

  it('closes the panel, leaves it closed and puts focus back in the input', () => {
    const { instance, input } = attach();

    input.focus();
    expect(instance.element.isConnected).toBe(true);
    expect(document.activeElement).toHaveClass('dpng-day');
    expect(instance.element.contains(document.activeElement)).toBe(true);

    const event = pressEscape();

    expect(event.defaultPrevented).toBe(true);
    expect(instance.element.isConnected).toBe(false);
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(document.activeElement).toBe(input);
  });

  it('opens again on the next focus, on a click and on ArrowDown', () => {
    const { instance, input } = attach();

    input.focus();
    pressEscape();
    expect(instance.element.isConnected).toBe(false);

    input.blur();
    input.focus();
    expect(instance.element.isConnected).toBe(true);

    pressEscape();
    expect(instance.element.isConnected).toBe(false);

    input.click();
    expect(instance.element.isConnected).toBe(true);

    pressEscape();
    expect(instance.element.isConnected).toBe(false);

    keydown(input, 'ArrowDown');
    expect(instance.element.isConnected).toBe(true);
  });

  it('still closes on Escape typed in the input itself', () => {
    const { instance, input } = attach({ autoFocus: false });

    input.focus();
    expect(instance.element.isConnected).toBe(true);
    expect(document.activeElement).toBe(input);

    keydown(input, 'Escape');

    expect(instance.element.isConnected).toBe(false);
    expect(document.activeElement).toBe(input);
  });
});

/* -------------------------------------------------------------------------- */
/*                        A polluted Object.prototype                         */
/* -------------------------------------------------------------------------- */

describe('a page whose Object.prototype is already polluted', () => {
  /** With the shipped stylesheet these turn the picker into a fixed layer over the page. */
  const OVERLAY = { className: 'dpng-backdrop', variant: 'modal', theme: 'injected' };

  it('does not read presentation options from the prototype', () => {
    const { instance, host } = withPollution(OVERLAY, () => mountInline());

    expect(instance.element.className).toBe('dpng');
    expect(instance.element).toHaveAttribute('data-variant', 'inline');
    expect(instance.element).toHaveAttribute('role', 'group');
    expect(instance.element).not.toHaveAttribute('data-theme');
    expect(host.querySelector('.dpng-backdrop')).toBeNull();

    // The picker that was mounted that way still takes a pick.
    day(host, '2026-09-10').click();
    expect(selectedDates(instance)).toEqual(['2026-09-10']);
  });

  it('does not read them when options are patched later', () => {
    const { instance } = mountInline();

    withPollution(OVERLAY, () => {
      instance.update({ size: 'lg' });
    });

    expect(instance.element.className).toBe('dpng');
    expect(instance.element).toHaveAttribute('data-variant', 'inline');
    expect(instance.element).not.toHaveAttribute('data-theme');
    expect(instance.element).toHaveAttribute('data-size', 'lg');
  });

  it('does not read the popover container or its class from the prototype', () => {
    const decoy = document.createElement('div');
    document.body.appendChild(decoy);
    mounted.push({ host: decoy });
    const pollution = { container: decoy, className: 'dpng-backdrop' };

    const { instance } = withPollution(pollution, () => attach());
    instance.open();

    expect(instance.element.parentElement).toBe(document.body);
    expect(decoy).toBeEmptyDOMElement();
    expect(instance.element.className).toBe('dpng dpng-popover');
  });

  it('does not read dayMeta fields from the prototype', () => {
    const pollution = {
      className: 'dpng-backdrop',
      tooltip: 'Injected',
      badge: 'Injected',
      dots: ['red'],
      style: { position: 'fixed' },
    };
    const dayMeta = (): DayMeta => ({ note: 'Fare' });

    const { host } = withPollution(pollution, () => mountInline({ dayMeta }));

    const cell = day(host, '2026-09-10');
    expect(cell).not.toHaveClass('dpng-backdrop');
    expect(cell).not.toHaveAttribute('title');
    expect(cell.style.position).toBe('');
    expect(cell.querySelector('.dpng-day__badge')).toBeNull();
    expect(cell.querySelector('.dpng-day__dots')).toBeNull();
    // What the host did set is still drawn.
    expect(cell.querySelector('.dpng-day__note')).toHaveTextContent('Fare');
  });

  it('does not read the color of a dot from the prototype', () => {
    const dayMeta = (): DayMeta => ({ dots: [{}] as unknown as DayMeta['dots'] });

    const { host } = withPollution({ color: 'red' }, () => mountInline({ dayMeta }));

    expect(day(host, '2026-09-10').querySelector('.dpng-day__dot')).toBeNull();
  });

  it('still reads dayMeta fields that sit on a prototype of the result', () => {
    // A class instance keeps its getters there. Only `Object.prototype` is ignored.
    const shared = { note: 'Fare', className: 'is-cheap' };
    const dayMeta = (): DayMeta => Object.create(shared) as DayMeta;

    const { host } = withPollution({ tooltip: 'Injected' }, () => mountInline({ dayMeta }));

    const cell = day(host, '2026-09-10');
    expect(cell).toHaveClass('is-cheap');
    expect(cell.querySelector('.dpng-day__note')).toHaveTextContent('Fare');
    expect(cell).not.toHaveAttribute('title');
  });

  it('does not read renderer config from the prototype', () => {
    const engine = createEngine({ today: TODAY, locale: 'en-US' });
    const snapshot = engine.getSnapshot();

    const renderer = withPollution(OVERLAY, () => {
      const created = createRenderer(document, {});
      created.render(snapshot);
      return created;
    });
    const afterCreate = renderer.root.className;
    withPollution(OVERLAY, () => {
      renderer.render(snapshot, {});
    });
    const afterUpdate = renderer.root.className;
    const variant = renderer.root.getAttribute('data-variant');
    renderer.destroy();
    engine.destroy();

    expect(afterCreate).toBe('dpng');
    expect(afterUpdate).toBe('dpng');
    expect(variant).toBe('inline');
  });

  it('does not show times from the prototype in the time selects', () => {
    const pollution = { times: { start: { hour: 9, minute: 0, second: 0 }, end: null } };

    const { host } = withPollution(pollution, () => mountInline({ time: { enabled: true } }));

    expect(timeSelect(host, 'start').value).toBe('');
    expect(timeSelect(host, 'end').value).toBe('');
  });

  it('does not read the fields of the time option from the prototype', () => {
    const pollution = { minuteStep: 60, use12Hours: false, withSeconds: true };

    const { host } = withPollution(pollution, () => mountInline({ time: { enabled: true } }));

    // One option per half hour on a 12-hour clock, after the leading empty option.
    const options = timeSelect(host, 'start').options;
    expect(options).toHaveLength(49);
    expect(options[1]?.textContent).toMatch(/AM$/);
    expect(host.querySelector('[data-part="second"]')).toBeNull();
  });

  it('names the seconds field without the prototype', () => {
    const options: VanillaOptions = { locale: 'de-DE', time: { enabled: true, withSeconds: true } };
    const name = (host: HTMLElement): string | null | undefined =>
      host.querySelector('[data-part="second"]')?.getAttribute('aria-label');

    const clean = name(mountInline(options).host);
    const polluted = withPollution({ style: 'narrow' }, () => name(mountInline(options).host));

    expect(clean).toMatch(/Sekunde$/);
    expect(polluted).toBe(clean);
  });

  it('does not hand back inherited values from the element property getters', () => {
    const node = document.createElement('nextgen-date-picker') as DatePickerElement;
    const pollution = { defaultValue: '2000-01-01', disabledDates: ['2000-01-01'] };
    const read = (): unknown[] => [node.value, node.disabledDates];

    const seen = withPollution(pollution, read);

    expect(seen).toEqual([null, undefined]);
  });

  it('does not hand them back after another option was set either', () => {
    const node = document.createElement('nextgen-date-picker') as DatePickerElement;
    node.options = { size: 'lg' };
    const pollution = { defaultValue: '2000-01-01', disabledDates: ['2000-01-01'] };
    const read = (): unknown[] => [node.value, node.disabledDates];

    const seen = withPollution(pollution, read);

    expect(seen).toEqual([null, undefined]);
    expect(node.options).toEqual({ size: 'lg' });
  });

  it('does not take the end of a blocked range from the prototype', () => {
    const node = element();

    withPollution({ end: '2026-09-12' }, () => {
      node.setAttribute('blocked-ranges', '[{"start":"2026-09-10"}]');
    });

    // An entry with one end is not a range, so it blocks nothing.
    expect(day(node, '2026-09-10')).not.toHaveAttribute('data-blocked');
    expect(day(node, '2026-09-11')).not.toHaveAttribute('data-blocked');
  });
});

describe('dayMeta on a clean page', () => {
  it('still draws every field the host sets', () => {
    const fare: DayMeta = {
      note: '$248',
      badge: 3,
      tooltip: 'Low fare',
      className: 'is-cheap',
      dots: ['red', { color: 'green', label: 'Available' }],
      style: { color: 'red' },
    };
    const dayMeta = (date: PlainDate): DayMeta | undefined => (date.day === 10 ? fare : undefined);

    const { host } = mountInline({ dayMeta });

    const cell = day(host, '2026-09-10');
    expect(cell).toHaveClass('dpng-day', 'is-cheap');
    expect(cell).toHaveAttribute('title', 'Low fare');
    expect(cell.style.color).toBe('red');
    expect(cell.querySelector('.dpng-day__note')).toHaveTextContent('$248');
    expect(cell.querySelector('.dpng-day__badge')).toHaveTextContent('3');
    const dots = cell.querySelectorAll<HTMLElement>('.dpng-day__dot');
    expect(dots).toHaveLength(2);
    expect(dots[1]).toHaveAttribute('title', 'Available');
    expect(day(host, '2026-09-11').querySelector('.dpng-day__note')).toBeNull();
  });
});

describe('time selects on a clean page', () => {
  it('still show the times the selection carries', () => {
    const { instance, host } = mountInline({ mode: 'range', time: { enabled: true } });
    expect(timeSelect(host, 'start').value).toBe('');

    instance.engine.setTime('start', { hour: 9, minute: 30, second: 0 });
    instance.engine.setTime('end', { hour: 17, minute: 0, second: 0 });

    expect(timeSelect(host, 'start').value).toBe('09:30');
    expect(timeSelect(host, 'end').value).toBe('17:00');
  });
});

describe('time selects: minute step', () => {
  /** The step is typed as a number, but it is whatever the host read from its settings. */
  function mountWithStep(minuteStep: unknown): HTMLElement {
    const time: TimeOptions = { enabled: true, minuteStep: minuteStep as number };
    return mountInline({ time }).host;
  }

  /** The `HH:MM` values of the start select, without the leading empty option. */
  function listed(host: HTMLElement): string[] {
    const values = Array.from(timeSelect(host, 'start').options, (option) => option.value);
    return values.filter((value) => value !== '');
  }

  /** The minutes that list offers inside its first hour. */
  function firstHour(host: HTMLElement): string[] {
    const values = listed(host).filter((value) => value.startsWith('00:'));
    return values.map((value) => value.slice(3));
  }

  /** `00` to `59`. */
  const EVERY_MINUTE = Array.from({ length: 60 }, (_, at) => String(at).padStart(2, '0'));

  /**
   * A step, the minutes of the first hour, the second time of the list and the
   * length of the whole list.
   */
  const USABLE_STEPS: [number, string[], string, number][] = [
    [15, ['00', '15', '30', '45'], '00:15', 96],
    [1, EVERY_MINUTE, '00:01', 1440],
    [60, ['00'], '01:00', 24],
    // A step with a fraction is rounded down to whole minutes.
    [15.9, ['00', '15', '30', '45'], '00:15', 96],
    // The list covers the whole day, so a step above 60 is used as well.
    [61, ['00'], '01:01', 24],
    [90, ['00'], '01:30', 16],
    [120, ['00'], '02:00', 12],
  ];

  /** The time list falls back to 30 for each of these. The last one is a string. */
  const UNUSABLE_STEPS = [0, -5, 0.5, Number.NaN, Number.POSITIVE_INFINITY, '15'];

  it.each(USABLE_STEPS)('keeps the list of the step %s', (minuteStep, minutes, second, total) => {
    const host = mountWithStep(minuteStep);

    expect(firstHour(host)).toEqual(minutes);
    expect(listed(host)[1]).toBe(second);
    expect(listed(host)).toHaveLength(total);
  });

  // Before the fix a step below 1 became a step of one minute, a step that is
  // not finite left one option and a string was read as a number.
  it.each(UNUSABLE_STEPS)('falls back to 30 for the step %s', (minuteStep) => {
    const host = mountWithStep(minuteStep);

    expect(firstHour(host)).toEqual(['00', '30']);
    expect(listed(host)).toHaveLength(48);
  });
});

describe('preset chips', () => {
  const tenth: DatePreset = {
    id: 'tenth',
    label: 'The tenth',
    getValue: (): PlainDate => plainDate(2026, 9, 10),
  };

  function chip(host: HTMLElement): HTMLButtonElement {
    const node = host.querySelector<HTMLButtonElement>('.dpng-preset[data-preset="tenth"]');
    if (!node) throw new Error('no preset chip');
    return node;
  }

  /** The label inside the chip, without the hint that follows it. */
  function labelOf(host: HTMLElement): string | null {
    return chip(host).firstElementChild?.textContent ?? null;
  }

  it('renders a preset whose shortcut is not text', () => {
    const odd = { ...tenth, shortcut: 1 } as unknown as DatePreset;

    const { instance, host } = mountInline({ presets: [odd] });

    expect(chip(host)).toHaveTextContent('The tenth');
    expect(chip(host)).not.toHaveAttribute('aria-keyshortcuts');

    chip(host).click();
    expect(selectedDates(instance)).toEqual(['2026-09-10']);
  });

  it('does not read a shortcut from a polluted Object.prototype', () => {
    const { host } = withPollution({ shortcut: 'q' }, () => mountInline({ presets: [tenth] }));

    expect(chip(host)).not.toHaveAttribute('aria-keyshortcuts');
  });

  it('still advertises a shortcut the host set', () => {
    const { host } = mountInline({ presets: [{ ...tenth, shortcut: 'w' }] });

    expect(chip(host)).toHaveAttribute('aria-keyshortcuts', 'W');
  });

  /**
   * Values a chip cannot show as text. A preset built from saved data can carry
   * one as its label or as its hint.
   */
  const NOT_TEXT: [string, unknown][] = [
    ['a plain object', {}],
    ['an object with no usable toString', JSON.parse('{"toString":1}') as unknown],
    ['an array that holds an object', ['a', {}]],
    ['true', true],
    ['null', null],
    ['NaN', Number.NaN],
  ];

  // Before the fix the label was written as text whatever it was. An object
  // read `[object Object]`, and one with no usable `toString` threw and took
  // the render down. The React chip shows the id for each of these labels.
  it.each(NOT_TEXT)('shows the id when the label is %s', (_name, label) => {
    const odd = { ...tenth, label } as unknown as DatePreset;

    const { host } = mountInline({ presets: [odd] });

    expect(labelOf(host)).toBe('tenth');
  });

  it('still shows a label that is a finite number', () => {
    const odd = { ...tenth, label: 42 } as unknown as DatePreset;

    const { host } = mountInline({ presets: [odd] });

    expect(labelOf(host)).toBe('42');
  });

  it('does not read a label from a polluted Object.prototype', () => {
    const bare = { id: 'tenth', getValue: tenth.getValue } as unknown as DatePreset;
    const pollution = { label: 'Injected' };

    const { host } = withPollution(pollution, () => mountInline({ presets: [bare] }));

    expect(labelOf(host)).toBe('tenth');
  });

  /** A chip that produces no value. It is disabled and shows the hint the host set. */
  const soldOut: DatePreset = { id: 'tenth', label: 'The tenth', getValue: () => null };

  function hintNode(host: HTMLElement): Element | null {
    return chip(host).querySelector('.dpng-preset__hint');
  }

  // Before the fix the hint of a disabled chip was written as text whatever it
  // was, so an object read `[object Object]`.
  it.each(NOT_TEXT)('leaves out a hint that is %s', (_name, hint) => {
    const odd = { ...soldOut, hint } as unknown as DatePreset;

    const { host } = mountInline({ presets: [odd] });

    expect(chip(host)).toBeDisabled();
    expect(hintNode(host)).toBeNull();
  });

  it('still prints a hint that is text', () => {
    const { host } = mountInline({ presets: [{ ...soldOut, hint: 'Fully booked' }] });

    expect(hintNode(host)?.textContent).toBe('Fully booked');
  });

  it('does not read a hint from a polluted Object.prototype', () => {
    const { host } = withPollution({ hint: 'Injected' }, () => mountInline({ presets: [soldOut] }));

    expect(hintNode(host)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/*                             The `for` attribute                            */
/* -------------------------------------------------------------------------- */

describe('<nextgen-date-picker for>', () => {
  /** An input of the given type with the id `when`. `null` leaves the type attribute off. */
  function target(type: string | null, value = ''): HTMLInputElement {
    const input = document.createElement('input');
    if (type !== null) input.setAttribute('type', type);
    input.id = 'when';
    input.value = value;
    document.body.appendChild(input);
    mounted.push({ host: input });
    return input;
  }

  const REFUSED_TYPES: readonly string[] = ['hidden', 'password', 'checkbox'];
  const TEXT_TYPES: readonly (string | null)[] = [null, 'text', 'search', 'tel', 'url'];

  it.each(REFUSED_TYPES)('leaves an input of type %s alone and renders inline', (type) => {
    const input = target(type, 'keep-me');
    const errors = consoleErrors();

    const node = element({ for: 'when' });

    expect(input.value).toBe('keep-me');
    expect(input).not.toHaveAttribute('autocomplete');
    expect(input).not.toHaveAttribute('aria-haspopup');
    expect(node.picker?.element.parentElement).toBe(node);
    expect(errors()).toHaveLength(1);
    expect(errors()[0]).toContain('"for"');
  });

  it.each(TEXT_TYPES)('binds to a text input (type %s)', (type) => {
    const input = target(type);
    const errors = consoleErrors();

    const node = element({ for: 'when' });

    expect(input).toHaveAttribute('aria-haspopup', 'dialog');
    expect(input).toHaveAttribute('autocomplete', 'off');
    expect(node.querySelector('.dpng')).toBeNull();
    expect(errors()).toEqual([]);

    input.focus();
    expect(node.picker?.element.isConnected).toBe(true);
  });

  it('reports a target that is not an input and renders inline', () => {
    const other = document.createElement('div');
    other.id = 'when';
    document.body.appendChild(other);
    mounted.push({ host: other });
    const errors = consoleErrors();

    const node = element({ for: 'when' });

    expect(node.picker?.element.parentElement).toBe(node);
    expect(errors()).toHaveLength(1);
  });

  it('renders inline without a report when the id matches nothing', () => {
    const errors = consoleErrors();

    const node = element({ for: 'missing' });

    expect(node.picker?.element.parentElement).toBe(node);
    expect(errors()).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/*                        Text already in a bound input                       */
/* -------------------------------------------------------------------------- */

describe('attachDatePicker: text already in the input', () => {
  /** The range of the selection as `start..end`, in ISO form. */
  function selectedRange(instance: DatePickerInstance): string {
    const { start, end } = instance.engine.getSnapshot().value.range;
    return `${start ? toISODate(start) : ''}..${end ? toISODate(end) : ''}`;
  }

  // The text is the first state of the picker, as a `defaultValue` is. Before
  // the fix the host was told about it while `attachDatePicker` was still
  // running, so a handler that submits a form ran on every page load.
  it('adopts a date the page put there without calling the host', () => {
    const onChange = vi.fn<(value: SelectionValue, meta: ChangeMeta) => void>();
    const onComplete = vi.fn<(value: SelectionValue, meta: ChangeMeta) => void>();
    const onMonthChange = vi.fn<(month: PlainDate) => void>();

    const { instance, input } = attach({ onChange, onComplete, onMonthChange }, '11/25/2026');

    expect(input.value).toBe('11/25/2026');
    expect(selectedDates(instance)).toEqual(['2026-11-25']);
    // The calendar shows November, and the host was not told about that either.
    expect(instance.engine.getSnapshot().months[0]?.date.month).toBe(11);
    expect(onChange).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
    expect(onMonthChange).not.toHaveBeenCalled();

    // A date typed afterwards is reported as usual.
    input.value = '11/26/2026';
    input.dispatchEvent(new Event('change'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[1].reason).toBe('input');
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it('writes a date that was given in another form in the form of the picker', () => {
    const { instance, input } = attach({}, '2026-09-25');

    expect(selectedDates(instance)).toEqual(['2026-09-25']);
    expect(input.value).toBe('09/25/2026');
  });

  it('adopts a range the page put there without calling the host', () => {
    const text = '09/10/2026 – 09/14/2026';
    const onChange = vi.fn();
    const onComplete = vi.fn();

    const { instance, input } = attach({ mode: 'range', onChange, onComplete }, text);

    expect(input.value).toBe(text);
    expect(selectedRange(instance)).toBe('2026-09-10..2026-09-14');
    expect(onChange).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('opens on the month of the start, as a default value does', () => {
    const text = '10/28/2026 – 11/03/2026';

    const { instance } = attach({ mode: 'range' }, text);

    const snapshot = instance.engine.getSnapshot();
    expect(selectedRange(instance)).toBe('2026-10-28..2026-11-03');
    expect(toISODate(snapshot.focusedDate)).toBe('2026-10-28');
    expect(snapshot.months[0]?.date.month).toBe(10);
  });

  it('shows the same months as a default value with two months side by side', () => {
    const { instance } = attach({ numberOfMonths: 2 }, '11/25/2026');

    const shown = instance.engine.getSnapshot().months.map((month) => month.date.month);
    expect(shown).toEqual([11, 12]);
  });

  it('opens on `defaultMonth` when the host sets one', () => {
    const defaultMonth = plainDate(2026, 12, 1);

    const { instance } = attach({ defaultMonth }, '09/25/2026');

    expect(selectedDates(instance)).toEqual(['2026-09-25']);
    expect(instance.engine.getSnapshot().months[0]?.date.month).toBe(12);
  });

  // The element attaches again each time it is connected, and the text of the
  // last selection is still in the input then.
  it('adopts it through the custom element as well, each time it connects', () => {
    const input = textInput('09/25/2026');
    const onChange = vi.fn();
    const onComplete = vi.fn();

    const node = element({ for: 'when' }, { onChange, onComplete });

    expect(input.value).toBe('09/25/2026');
    expect(node.selection.dates.map(toISODate)).toEqual(['2026-09-25']);

    node.remove();
    document.body.appendChild(node);

    expect(input.value).toBe('09/25/2026');
    expect(node.selection.dates.map(toISODate)).toEqual(['2026-09-25']);
    expect(onChange).not.toHaveBeenCalled();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('leaves text that is not a date untouched', () => {
    const { instance, input } = attach({}, 'nonsense');

    expect(input.value).toBe('nonsense');
    expect(selectedDates(instance)).toEqual([]);
  });

  it('leaves a date the constraints reject untouched', () => {
    const { instance, input } = attach({ minDate: plainDate(2026, 10, 1) }, '09/25/2026');

    expect(input.value).toBe('09/25/2026');
    expect(selectedDates(instance)).toEqual([]);
  });

  it('does not report a date the constraints reject', () => {
    const onInvalidSelection = vi.fn();
    const options: VanillaOptions = { minDate: plainDate(2026, 10, 1), onInvalidSelection };

    const { input } = attach(options, '09/25/2026');

    expect(input.value).toBe('09/25/2026');
    expect(onInvalidSelection).not.toHaveBeenCalled();

    // The same date typed afterwards is reported as usual.
    input.dispatchEvent(new Event('change'));

    expect(onInvalidSelection).toHaveBeenCalledTimes(1);
  });

  // Before the fix the start was kept, the field was cut down to the start alone
  // and a form would have posted that one date.
  it('leaves a range untouched when the constraints reject its end', () => {
    const text = '09/25/2026 – 09/26/2026';
    const onChange = vi.fn();
    const onInvalidSelection = vi.fn();
    const options: VanillaOptions = { mode: 'range', minNights: 3, onChange, onInvalidSelection };

    const { instance, input } = attach(options, text);

    const snapshot = instance.engine.getSnapshot();
    expect(input.value).toBe(text);
    expect(snapshot.isEmpty).toBe(true);
    // The next pick is a start again.
    expect(snapshot.activeField).toBe('start');
    expect(snapshot.anchor).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect(onInvalidSelection).not.toHaveBeenCalled();
  });

  // One pick selects a whole week, so the end of the range is not picked as well.
  it('keeps a week that the page wrote as a range', () => {
    const text = '09/06/2026 – 09/12/2026';

    const { instance, input } = attach({ mode: 'week', firstDayOfWeek: 0 }, text);

    expect(input.value).toBe(text);
    expect(selectedRange(instance)).toBe('2026-09-06..2026-09-12');
  });

  it('still writes a default value over the text', () => {
    const { instance, input } = attach({ defaultValue: plainDate(2026, 9, 25) }, '01/01/2020');

    expect(input.value).toBe('09/25/2026');
    expect(selectedDates(instance)).toEqual(['2026-09-25']);
  });

  it('still writes the value the host controls, an empty one included', () => {
    const onChange = vi.fn<(value: SelectionValue, meta: ChangeMeta) => void>();

    const { input } = attach({ value: null, onChange }, '09/25/2026');

    expect(input.value).toBe('');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('still parses what the visitor types afterwards', () => {
    const { instance, input } = attach({}, 'nonsense');

    input.value = '09/12/2026';
    input.dispatchEvent(new Event('change'));

    expect(selectedDates(instance)).toEqual(['2026-09-12']);
    expect(input.value).toBe('09/12/2026');
  });
});

describe('attachDatePicker: Cancel in the footer', () => {
  function cancelButton(instance: DatePickerInstance): HTMLButtonElement {
    const node = instance.element.querySelector<HTMLButtonElement>('[data-action="cancel"]');
    if (!node) throw new Error('no Cancel button');
    return node;
  }

  // Before the fix Cancel set the value again even when nothing had changed.
  // That reported a change and wrote the text of an empty picker into the field.
  it('keeps text it left alone', () => {
    const onChange = vi.fn();
    const { instance, input } = attach({ showFooter: true, onChange }, 'nonsense');
    instance.open();

    cancelButton(instance).click();

    expect(instance.element.isConnected).toBe(false);
    expect(input.value).toBe('nonsense');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('still puts back the value the panel opened with', () => {
    const onChange = vi.fn<(value: SelectionValue, meta: ChangeMeta) => void>();
    const { instance, input } = attach({
      showFooter: true,
      closeOnComplete: false,
      defaultValue: plainDate(2026, 9, 10),
      onChange,
    });
    instance.open();
    day(instance.element, '2026-09-12').click();
    expect(input.value).toBe('09/12/2026');

    cancelButton(instance).click();

    expect(instance.element.isConnected).toBe(false);
    expect(selectedDates(instance)).toEqual(['2026-09-10']);
    expect(input.value).toBe('09/10/2026');
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1]?.[1].reason).toBe('controlled');
  });

  it('reports the opening value when the host controls the value', () => {
    const onChange = vi.fn<(value: SelectionValue, meta: ChangeMeta) => void>();
    const { instance } = attach({
      showFooter: true,
      closeOnComplete: false,
      value: plainDate(2026, 9, 10),
      onChange,
    });
    instance.open();
    day(instance.element, '2026-09-12').click();

    cancelButton(instance).click();

    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange.mock.calls[1]?.[0].dates).toEqual([plainDate(2026, 9, 10)]);
  });

  it('drops a half picked range when the host controls the value', () => {
    const { instance } = attach({ mode: 'range', showFooter: true, value: null });
    instance.open();
    day(instance.element, '2026-09-20').click();
    expect(instance.engine.getSnapshot().anchor).toEqual(plainDate(2026, 9, 20));

    cancelButton(instance).click();

    expect(instance.engine.getSnapshot().anchor).toBeNull();
    expect(instance.engine.getSnapshot().activeField).toBe('start');
  });

  it('reports nothing the next time when only an earlier visit changed the value', () => {
    const onChange = vi.fn();
    const { instance } = attach({ showFooter: true, onChange });
    instance.open();
    day(instance.element, '2026-09-12').click();
    expect(onChange).toHaveBeenCalledTimes(1);
    instance.open();

    cancelButton(instance).click();

    expect(selectedDates(instance)).toEqual(['2026-09-12']);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('drops a range that was half picked in an earlier visit', () => {
    const { instance } = attach({ mode: 'range', showFooter: true, value: null });
    instance.open();
    day(instance.element, '2026-09-20').click();
    instance.close();
    instance.open();

    cancelButton(instance).click();

    expect(instance.engine.getSnapshot().anchor).toBeNull();
    expect(instance.engine.getSnapshot().activeField).toBe('start');
  });

  it('goes back to the start field when only the field was changed', () => {
    const onChange = vi.fn();
    const { instance } = attach({ mode: 'range', showFooter: true, onChange });
    instance.open();
    instance.engine.setActiveField('end');

    cancelButton(instance).click();

    expect(instance.engine.getSnapshot().activeField).toBe('start');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps waiting for the end when the panel opened with only a start', () => {
    const onChange = vi.fn();
    const { instance } = attach({
      mode: 'range',
      showFooter: true,
      defaultValue: { start: plainDate(2026, 9, 10), end: null },
      onChange,
    });
    instance.open();

    cancelButton(instance).click();

    expect(instance.engine.getSnapshot().anchor).toEqual(plainDate(2026, 9, 10));
    expect(instance.engine.getSnapshot().activeField).toBe('end');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('reports nothing when the host only passed the same value again', () => {
    const onChange = vi.fn();
    const { instance } = attach({
      showFooter: true,
      value: plainDate(2026, 9, 10),
      onChange,
    });
    instance.open();
    instance.update({ value: plainDate(2026, 9, 10) });

    cancelButton(instance).click();

    expect(onChange).not.toHaveBeenCalled();
  });

  it('goes back to the days of the selected month when nothing changed', () => {
    const onChange = vi.fn();
    const { instance } = attach({
      showFooter: true,
      defaultValue: plainDate(2026, 9, 10),
      onChange,
    });
    instance.open();
    instance.engine.goToMonth(plainDate(2026, 12, 1));
    instance.engine.setView('month');

    cancelButton(instance).click();

    const snapshot = instance.engine.getSnapshot();
    expect(snapshot.view).toBe('day');
    expect(snapshot.months[0]?.date.month).toBe(9);
    expect(onChange).not.toHaveBeenCalled();
  });
});

/* -------------------------------------------------------------------------- */
/*                       Text the picker wrote itself                         */
/* -------------------------------------------------------------------------- */

describe('attachDatePicker: the text of the current selection', () => {
  function typeAndConfirm(input: HTMLInputElement, text: string): KeyboardEvent {
    input.value = text;
    return keydown(input, 'Enter');
  }

  // A browser fires `change` when a field that was edited loses focus, also when
  // Enter has read the text before.
  function leave(input: HTMLInputElement): void {
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  it('keeps a typed date when the field is left', () => {
    const onChange = vi.fn();
    const { instance, input } = attach({ openOnFocus: false, onChange });

    const enter = typeAndConfirm(input, '09/25/2026');
    leave(input);

    expect(enter.defaultPrevented).toBe(true);
    expect(selectedDates(instance)).toEqual(['2026-09-25']);
    expect(input.value).toBe('09/25/2026');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('keeps a typed date in a list when the field is left', () => {
    const onChange = vi.fn();
    const { instance, input } = attach({ mode: 'multiple', openOnFocus: false, onChange });

    typeAndConfirm(input, '09/25/2026');
    leave(input);

    expect(selectedDates(instance)).toEqual(['2026-09-25']);
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('leaves Enter to the form when nothing was typed', () => {
    const onChange = vi.fn();
    const { instance, input } = attach({ openOnFocus: false, onChange }, '09/25/2026');

    const enter = keydown(input, 'Enter');

    expect(enter.defaultPrevented).toBe(false);
    expect(selectedDates(instance)).toEqual(['2026-09-25']);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('still reads text the user changed', () => {
    const { instance, input } = attach({ openOnFocus: false }, '09/25/2026');

    input.value = '9/26/2026';
    leave(input);

    expect(selectedDates(instance)).toEqual(['2026-09-26']);
    expect(input.value).toBe('09/26/2026');
  });

  // Reading the date that is selected already reports no change. The field is written
  // all the same, so the next Enter reaches the form.
  it('writes its own text over another spelling of the selected date', () => {
    const onChange = vi.fn();
    const defaultValue = plainDate(2026, 9, 25);
    const { instance, input } = attach({ openOnFocus: false, defaultValue, onChange });

    const first = typeAndConfirm(input, '9/25/2026');
    expect(first.defaultPrevented).toBe(true);
    expect(input.value).toBe('09/25/2026');

    const second = keydown(input, 'Enter');
    expect(second.defaultPrevented).toBe(false);
    expect(selectedDates(instance)).toEqual(['2026-09-25']);
    expect(onChange).not.toHaveBeenCalled();
  });

  // The host may empty the field or write its own text once the selection is complete.
  it('leaves what the host writes in `onComplete` after Enter', () => {
    const { instance, input } = attach({
      openOnFocus: false,
      onComplete: () => {
        input.value = '';
      },
    });

    const enter = typeAndConfirm(input, '9/25/2026');

    expect(enter.defaultPrevented).toBe(true);
    expect(input.value).toBe('');
    expect(selectedDates(instance)).toEqual(['2026-09-25']);
  });

  it('writes nothing after the host destroyed the picker in `onComplete`', () => {
    const { instance, input } = attach({
      openOnFocus: false,
      onComplete: () => {
        instance.destroy();
        input.value = '2026-09-25';
      },
    });

    typeAndConfirm(input, '9/25/2026');

    expect(input.value).toBe('2026-09-25');
  });

  // A host that moves the focus from `onChange` makes the browser send `change` while
  // the text is still being read.
  it('reads a typed date once when the field loses focus in `onChange`', () => {
    let left = false;
    const onChange = vi.fn(() => {
      if (left) return;
      left = true;
      leave(input);
    });
    const { instance, input } = attach({ mode: 'multiple', openOnFocus: false, onChange });

    typeAndConfirm(input, '9/14/2026');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(selectedDates(instance)).toEqual(['2026-09-14']);
    expect(input.value).toBe('09/14/2026');
  });

  it('reads both ends of a typed range when the field loses focus in `onChange`', () => {
    let left = false;
    const onChange = vi.fn(() => {
      if (left) return;
      left = true;
      leave(input);
    });
    const { instance, input } = attach({ mode: 'range', openOnFocus: false, onChange });

    typeAndConfirm(input, '9/10/2026 - 9/14/2026');

    const { start, end } = instance.engine.getSnapshot().value.range;
    expect(start && toISODate(start)).toBe('2026-09-10');
    expect(end && toISODate(end)).toBe('2026-09-14');
  });

  // The text stays when `formatValue` throws, and it no longer names the selection then.
  it('reads its old text again when the selection is another one', () => {
    const errors = consoleErrors();
    const { instance, input } = attach({
      openOnFocus: false,
      defaultValue: plainDate(2026, 9, 10),
      formatValue: (value) => toISODate(value.dates[0] as PlainDate),
    });
    instance.engine.clear();
    expect(errors()).not.toEqual([]);
    expect(input.value).toBe('2026-09-10');

    const enter = keydown(input, 'Enter');

    expect(enter.defaultPrevented).toBe(true);
    expect(selectedDates(instance)).toEqual(['2026-09-10']);
  });

  it('reads the same text again when a new locale gives it another day', () => {
    const { instance, input } = attach({
      openOnFocus: false,
      defaultValue: plainDate(2026, 9, 10),
    });
    input.value = '';
    instance.update({ locale: 'en-GB' });

    typeAndConfirm(input, '09/10/2026');

    expect(selectedDates(instance)).toEqual(['2026-10-09']);
  });

  it('reads the same text again after the engine got a new locale', () => {
    const { instance, input } = attach({
      openOnFocus: false,
      defaultValue: plainDate(2026, 9, 10),
    });
    instance.engine.setOptions({ locale: 'en-GB' });

    keydown(input, 'Enter');

    expect(selectedDates(instance)).toEqual(['2026-10-09']);
  });

  it('keeps typed text that repeats the old text when an update follows', () => {
    const { instance, input } = attach({ openOnFocus: false, value: plainDate(2026, 9, 25) });
    input.value = '';
    instance.update({ value: null });
    input.value = '09/25/2026';

    instance.update({ theme: 'midnight' });

    expect(input.value).toBe('09/25/2026');
  });

  it('writes a value that arrives through `update` into the field', () => {
    const { instance, input } = attach({ value: plainDate(2026, 9, 10) });
    expect(input.value).toBe('09/10/2026');

    instance.update({ value: plainDate(2026, 9, 12) });

    expect(input.value).toBe('09/12/2026');
  });

  it('leaves half typed text alone when an update does not change the selection', () => {
    const { instance, input } = attach({ value: plainDate(2026, 9, 10) });
    input.value = '09/2';

    instance.update({ value: plainDate(2026, 9, 10), theme: 'midnight' });

    expect(input.value).toBe('09/2');
  });

  it('leaves text alone that the page wrote before it passed the value', () => {
    const { instance, input } = attach({ value: plainDate(2026, 9, 10) });

    input.value = '2026-09-12';
    instance.update({ value: plainDate(2026, 9, 12) });

    expect(selectedDates(instance)).toEqual(['2026-09-12']);
    expect(input.value).toBe('2026-09-12');
  });

  it('reads the old text again once an update cleared the selection', () => {
    const onChange = vi.fn<(value: SelectionValue, meta: ChangeMeta) => void>();
    const value = plainDate(2026, 9, 25);
    const { instance, input } = attach({ openOnFocus: false, value, onChange });
    input.value = '';
    instance.update({ value: null });

    typeAndConfirm(input, '09/25/2026');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].dates).toEqual([value]);
  });

  it('writes the date again in a new locale', () => {
    const { instance, input } = attach({ defaultValue: plainDate(2026, 9, 10) });
    expect(input.value).toBe('09/10/2026');

    instance.update({ locale: 'en-GB' });

    expect(input.value).toBe('10/09/2026');
  });

  it('reports a `formatValue` that throws during an update and carries on', () => {
    const errors = consoleErrors();
    const { instance } = attach({
      value: plainDate(2026, 9, 10),
      formatValue: (value) => toISODate(value.dates[0] as PlainDate),
    });

    expect(() => instance.update({ value: null })).not.toThrow();

    expect(instance.engine.getSnapshot().isEmpty).toBe(true);
    expect(errors().join('\n')).toContain('options.formatValue');
  });
});

/* -------------------------------------------------------------------------- */
/*                         Host callbacks that throw                          */
/* -------------------------------------------------------------------------- */

describe('host callbacks that throw', () => {
  const fail = (): never => {
    throw new Error('host bug');
  };

  // Before the fix the work of the binding ran after the host callback in the
  // same function, so a throw skipped it. The calendar showed the new date, the
  // input kept its old text and the panel stayed open.
  it('still writes the bound input and closes the panel', () => {
    const errors = consoleErrors();
    const { instance, input } = attach({ onChange: fail, onComplete: fail });
    instance.open();

    day(instance.element, '2026-09-10').click();

    expect(selectedDates(instance)).toEqual(['2026-09-10']);
    expect(input.value).toBe('09/10/2026');
    expect(instance.element.isConnected).toBe(false);
    // The engine reports each error once.
    expect(errors()).toHaveLength(2);
  });

  it('still emits `monthchange`', () => {
    const errors = consoleErrors();
    const monthchange = vi.fn();
    const { instance, host } = mountInline({ onMonthChange: fail });
    instance.on('monthchange', monthchange);

    host.querySelector<HTMLButtonElement>('[data-action="next"]')?.click();

    expect(monthchange).toHaveBeenCalledTimes(1);
    expect(errors()).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */
/*                           Ids and the month grid                           */
/* -------------------------------------------------------------------------- */

describe('month grid naming', () => {
  it('names each grid with aria-label and puts no id on the page', () => {
    const squatter = document.createElement('span');
    squatter.id = 'dpng-1';
    squatter.textContent = 'Injected name';
    document.body.appendChild(squatter);
    mounted.push({ host: squatter });

    const { host } = mountInline({ numberOfMonths: 2 });

    const grids = within(host).getAllByRole('grid');
    const names = grids.map((grid) => grid.getAttribute('aria-label'));
    expect(names).toEqual(['September 2026', 'October 2026']);
    for (const grid of grids) expect(grid).not.toHaveAttribute('aria-labelledby');
    expect(within(host).getByRole('grid', { name: 'September 2026' })).toBe(grids[0]);
    expect(host.querySelectorAll('[id]')).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- */
/*                     Markup and document around the picker                  */
/* -------------------------------------------------------------------------- */

describe('markup around the picker that looks like a day cell', () => {
  /** Mount inside a wrapper that carries the day cell class and a date of its own. */
  function mountWrapped(options: VanillaOptions = {}): Mounted {
    const host = document.createElement('div');
    host.className = 'dpng-day';
    host.dataset['date'] = '2026-01-01';
    document.body.appendChild(host);
    const instance = createDatePicker(host, { ...BASE, ...options });
    mounted.push({ instance, host });
    return { instance, host };
  }

  function nextButton(host: HTMLElement): HTMLButtonElement {
    const node = host.querySelector<HTMLButtonElement>('[data-action="next"]');
    if (!node) throw new Error('no next month button');
    return node;
  }

  it('does not treat a key pressed on a navigation button as a day key', () => {
    const { instance, host } = mountWrapped({ defaultValue: plainDate(2026, 9, 10) });
    // Backspace on a day cell clears the selection. This key was pressed elsewhere.
    keydown(nextButton(host), 'Backspace');

    expect(selectedDates(instance)).toEqual(['2026-09-10']);
  });

  it('does not hover the date of the wrapper', () => {
    const { instance, host } = mountWrapped();
    const hovered = (): string | null => {
      const date = instance.engine.getSnapshot().hoveredDate;
      return date ? toISODate(date) : null;
    };

    nextButton(host).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(hovered()).toBeNull();

    day(host, '2026-09-12').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
    expect(hovered()).toBe('2026-09-12');
  });

  it('leaves focus on a navigation button that changes the month', () => {
    const { host } = mountWrapped();
    const next = nextButton(host);
    next.focus();

    next.click();

    expect(within(host).getByRole('grid')).toHaveAttribute('aria-label', 'October 2026');
    expect(document.activeElement).toBe(next);
  });

  it('still moves the roving focus from a real day cell', () => {
    const { host } = mountWrapped();

    day(host, '2026-09-04').focus();
    keydown(day(host, '2026-09-04'), 'ArrowRight');

    expect(document.activeElement).toBe(day(host, '2026-09-05'));
  });

  it('scopes the day lookup to the picker root', () => {
    const { instance, host } = mountWrapped();
    const next = nextButton(host);

    expect(dayKeyWithin(day(host, '2026-09-10'), instance.element)).toBe('2026-09-10');
    expect(dayKeyWithin(next, instance.element)).toBeNull();
    expect(dayKeyWithin(null, instance.element)).toBeNull();
    // The public helper keeps the unscoped lookup it always had.
    expect(dayKeyOf(next)).toBe('2026-01-01');
  });

  it('still reads the key when dayKeyOf is passed to map as the callback', () => {
    const { host } = mountInline();

    const keys = [day(host, '2026-09-10'), day(host, '2026-09-11')].map(dayKeyOf);

    expect(keys).toEqual(['2026-09-10', '2026-09-11']);
  });
});

describe('named elements that shadow document properties', () => {
  it('appends the popover to the real body', () => {
    const body = document.body;
    const input = textInput();
    const decoy = document.createElement('img');

    const instance = withShadowed('body', decoy, () => {
      const created = attachDatePicker(input, { ...BASE });
      created.open();
      return created;
    });
    mounted.push({ instance, host: input });

    expect(instance.element.parentElement).toBe(body);
    expect(decoy.childElementCount).toBe(0);
  });

  it('reads the focused element for the focus trap from the real document', () => {
    const { instance } = attach();
    instance.open();
    const cell = document.activeElement;
    if (!cell) throw new Error('nothing holds focus');
    expect(cell).toHaveClass('dpng-day');
    const decoy = document.createElement('img');
    const shiftTab = (): KeyboardEvent => keydown(cell, 'Tab', { shiftKey: true });

    const event = withShadowed('activeElement', decoy, shiftTab);

    // Focus sits in the middle of the panel, so the browser moves it. Nothing wraps.
    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(cell);
  });

  it('reads the window from the real document', () => {
    const input = textInput();
    const decoy = document.createElement('img');
    const addListener = vi.spyOn(decoy, 'addEventListener');

    const instance = withShadowed('defaultView', decoy, () => {
      const created = attachDatePicker(input, { ...BASE });
      created.open();
      return created;
    });
    mounted.push({ instance, host: input });

    // The scroll and resize listeners of an open panel belong on the window.
    expect(addListener).not.toHaveBeenCalled();
    // The image has no viewport height. With that, the panel would not fit below
    // the input and would be placed above it.
    expect(instance.element).toHaveAttribute('data-placement', 'bottom');
  });

  /** A box 200 wide and 20 high whose top edge is `top` pixels down the viewport. */
  function boxAt(top: number): DOMRect {
    const sides = { top, right: 200, bottom: top + 20, left: 0 };
    const box = { x: 0, y: top, width: 200, height: 20, ...sides };
    return { ...box, toJSON: () => box };
  }

  /**
   * Runs `fn` while the root element of the page reports `height` as its
   * `clientHeight`. jsdom has no layout, so it reports 0 otherwise.
   */
  function withPageHeight<T>(height: number, fn: () => T): T {
    const page = document.documentElement;
    try {
      Object.defineProperty(page, 'clientHeight', { value: height, configurable: true });
      return fn();
    } finally {
      Reflect.deleteProperty(page, 'clientHeight');
    }
  }

  it('reads the size of the page from the real root element', () => {
    const input = textInput();
    // The input sits below a page that is 300 high, so the panel only fits above it.
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue(boxAt(400));
    const decoy = document.createElement('img');
    const attachAndOpen = (): DatePickerInstance => {
      const created = attachDatePicker(input, { ...BASE });
      created.open();
      return created;
    };

    const instance = withPageHeight(300, () =>
      withShadowed('documentElement', decoy, attachAndOpen),
    );
    mounted.push({ instance, host: input });

    // The image reports no height. Read from it, the height of the window would
    // be used, and that leaves room below the input.
    expect(instance.element).toHaveAttribute('data-placement', 'top');
  });
});

describe('an input whose document another DOM library built', () => {
  /**
   * The parts of a document that the picker uses, on a plain object. The
   * accessors of `Document.prototype` refuse such an object, as they refuse the
   * document of another library.
   */
  function foreignDocument(): Document {
    const parts = {
      body: document.body,
      documentElement: document.documentElement,
      defaultView: window,
      activeElement: null,
      createElement: document.createElement.bind(document),
      createElementNS: document.createElementNS.bind(document),
      createTextNode: document.createTextNode.bind(document),
      addEventListener: document.addEventListener.bind(document),
      removeEventListener: document.removeEventListener.bind(document),
    };
    return parts as unknown as Document;
  }

  it('still gets a popover in the body of that document', () => {
    const input = textInput();
    Object.defineProperty(input, 'ownerDocument', { value: foreignDocument() });

    const instance = attachDatePicker(input, { ...BASE });
    mounted.push({ instance, host: input });
    instance.open();

    expect(instance.element.parentElement).toBe(document.body);
    // The window and the root element were found as well, so the panel is placed.
    expect(instance.element).toHaveAttribute('data-placement', 'bottom');
  });
});

/* -------------------------------------------------------------------------- */
/*                            The locale attribute                            */
/* -------------------------------------------------------------------------- */

describe('<nextgen-date-picker locale>', () => {
  it('never reaches the engine as an over-long tag', () => {
    const node = element({ locale: `en-${'a'.repeat(4_096)}` });

    const locale = node.picker?.engine.getSnapshot().locale ?? '';
    expect(locale).not.toBe('');
    // The longest tag the core accepts. Anything longer becomes the runtime locale.
    expect(locale.length).toBeLessThanOrEqual(128);
  });
});

describe('Tab in a popover', () => {
  // `maxDate` is today, so the tab stop stays there when a later day is clicked.
  it.each(['2026-09-04', '2026-10-10'])('goes to the first control from %s', (iso) => {
    const { instance } = attach({ disableFuture: true, showFooter: false, showPresets: false });
    instance.open();
    const root = instance.element;
    const cell = day(root, iso);
    cell.focus();

    const event = keydown(cell, 'Tab');

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(root.querySelector('button'));
  });
});
