/**
 * The time row of the framework-free binding: the seconds field, times that the step
 * leaves out, the clock of the locale, the default times and what Cancel does to a time.
 */

// Registers the DOM matchers used below. `tests/setup.ts` loads them for the
// suite; importing here keeps the file typecheckable on its own.
import '@testing-library/jest-dom/vitest';
import { within } from '@testing-library/dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { plainDate, plainTime } from '../../src/core/plain-date';
import { attachDatePicker, createDatePicker } from '../../src/vanilla';
import type { PlainDate, PlainTime, SelectionValue, VanillaOptions } from '../../src/vanilla';
import type { DatePickerInstance } from '../../src/vanilla/mount';

/** 2026-09-04 is a Friday. September 2026 starts on a Tuesday. */
const TODAY: PlainDate = plainDate(2026, 9, 4);
const BASE: VanillaOptions = { today: TODAY, locale: 'en-US' };

const mounted: { instance: DatePickerInstance; host: HTMLElement }[] = [];

function mount(options: VanillaOptions = {}): { instance: DatePickerInstance; host: HTMLElement } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const instance = createDatePicker(host, { ...BASE, ...options });
  mounted.push({ instance, host });
  return { instance, host };
}

afterEach(() => {
  vi.restoreAllMocks();
  while (mounted.length > 0) {
    const entry = mounted.pop();
    entry?.instance.destroy();
    entry?.host.remove();
  }
  document.body.textContent = '';
});

function find<T extends HTMLElement>(root: ParentNode, selector: string): T {
  const node = root.querySelector<T>(selector);
  if (!node) throw new Error(`nothing matches ${selector}`);
  return node;
}

/** The list of hours and minutes for one end. */
const list = (root: ParentNode, field: 'start' | 'end' = 'start'): HTMLSelectElement =>
  find(root, `select[data-field="${field}"]:not([data-part])`);

/** The seconds field for one end. */
const seconds = (root: ParentNode, field: 'start' | 'end' = 'start'): HTMLSelectElement =>
  find(root, `select[data-field="${field}"][data-part="second"]`);

/** Chooses an option the way a browser does: the value first, then a `change` event. */
function choose(select: HTMLSelectElement, value: string): void {
  select.value = value;
  expect(select.value).toBe(value);
  select.dispatchEvent(new Event('change', { bubbles: true }));
}

const clickDay = (root: ParentNode, iso: string): void =>
  find(root, `.dpng-day[data-date="${iso}"]`).click();

const start = (instance: DatePickerInstance): PlainTime | null | undefined =>
  instance.engine.getSnapshot().value.times?.start;

const values = (select: HTMLSelectElement): string[] =>
  Array.from(select.options, (option) => option.value);

const textOf = (select: HTMLSelectElement, value: string): string | null | undefined =>
  Array.from(select.options).find((option) => option.value === value)?.textContent;

describe('time row: seconds', () => {
  const time = { enabled: true, withSeconds: true };

  it('has no seconds field unless it is asked for', () => {
    const { host } = mount({ mode: 'range', time: { enabled: true } });
    expect(host.querySelector('[data-part="second"]')).toBeNull();
    expect(host.querySelector('[data-seconds]')).toBeNull();
  });

  it('adds one field per end and names it', () => {
    const { host } = mount({ mode: 'range', time });
    expect(host.querySelectorAll('.dpng-time__field[data-seconds="true"]')).toHaveLength(2);
    expect(values(seconds(host))).toHaveLength(61);
    expect(values(seconds(host)).slice(0, 3)).toEqual(['', '00', '01']);
    const row = within(host);
    expect(row.getByRole('combobox', { name: 'Check-in second' })).toBe(seconds(host));
    expect(row.getByRole('combobox', { name: 'Check-out second' })).toBe(seconds(host, 'end'));
    expect(row.getByRole('combobox', { name: 'Check-in' })).toBe(list(host));
    expect(row.getByRole('combobox', { name: 'Check-out' })).toBe(list(host, 'end'));
  });

  it('leaves the name of the time list to its label when there is no seconds field', () => {
    const { instance, host } = mount({ mode: 'range', time });
    instance.update({ time: { enabled: true } });
    expect(list(host)).not.toHaveAttribute('aria-label');
  });

  it('names the field in the language of the picker', () => {
    const { instance, host } = mount({ mode: 'range', time, locale: 'de-DE' });
    expect(seconds(host)).toHaveAttribute('aria-label', 'Check-in Sekunde');
    instance.update({ locale: 'fr-FR' });
    expect(seconds(host)).toHaveAttribute('aria-label', 'Check-in seconde');
  });

  it('sets the second and keeps the hour and the minute', () => {
    const { instance, host } = mount({ time });
    choose(list(host), '09:30');
    expect(seconds(host).value).toBe('00');
    choose(seconds(host), '42');
    expect(start(instance)).toEqual(plainTime(9, 30, 42));
  });

  it('starts at midnight when the second is chosen first', () => {
    const { instance, host } = mount({ time });
    choose(seconds(host), '42');
    expect(start(instance)).toEqual(plainTime(0, 0, 42));
    expect(list(host).value).toBe('00:00');
  });

  // A field that is disabled while it has the focus drops the keyboard user out of the row.
  it('stays usable after its empty option removed the time', () => {
    const { instance, host } = mount({ time });
    instance.engine.setTime('start', plainTime(9, 30, 42));
    seconds(host).focus();
    choose(seconds(host), '');
    expect(seconds(host)).toBeEnabled();
    expect(seconds(host)).toHaveFocus();
  });

  it('shows the bound when the chosen time is outside the bounds', () => {
    const minTime = plainTime(9, 0, 30);
    const { instance, host } = mount({ time: { ...time, minTime } });
    choose(list(host), '09:00');
    expect(seconds(host).value).toBe('30');
    choose(seconds(host), '05');
    expect(start(instance)).toEqual(minTime);
    expect(seconds(host).value).toBe('30');
    choose(list(host), '06:00');
    expect(list(host).value).toBe('09:00');
  });

  it('keeps the second when another time is chosen from the list', () => {
    const { instance, host } = mount({ time });
    instance.engine.setTime('start', plainTime(9, 30, 42));
    expect(seconds(host).value).toBe('42');
    choose(list(host), '11:00');
    expect(start(instance)).toEqual(plainTime(11, 0, 42));
  });

  it('chooses whole minutes when there is no seconds field', () => {
    const { instance, host } = mount({ time: { enabled: true } });
    instance.engine.setTime('start', plainTime(9, 30, 42));
    choose(list(host), '11:00');
    expect(start(instance)).toEqual(plainTime(11, 0, 0));
  });

  it('removes the time with the empty option of either field', () => {
    const { instance, host } = mount({ time });
    for (const field of [seconds, list]) {
      instance.engine.setTime('start', plainTime(9, 30, 42));
      choose(field(host), '');
      expect(start(instance)).toBeNull();
      expect([list(host).value, seconds(host).value]).toEqual(['', '']);
    }
  });

  it('changes the end without touching the start', () => {
    const { instance, host } = mount({ mode: 'range', time });
    instance.engine.setTime('start', plainTime(9, 30, 42));
    instance.engine.setTime('end', plainTime(17, 0, 5));
    choose(seconds(host, 'end'), '06');
    expect(instance.engine.getSnapshot().value.times).toEqual({
      start: plainTime(9, 30, 42),
      end: plainTime(17, 0, 6),
    });
  });

  it('follows the option when it changes', () => {
    const { instance, host } = mount({ time: { enabled: true } });
    instance.update({ time });
    expect(seconds(host)).toBeVisible();
    instance.update({ time: { enabled: true } });
    expect(seconds(host)).not.toBeVisible();
    expect(host.querySelector('[data-seconds]')).toBeNull();
  });
});

describe('time row: a time the step leaves out', () => {
  it('gives the time an option at its place in the list', () => {
    const { instance, host } = mount({ time: { enabled: true } });
    instance.engine.setTime('start', plainTime(10, 10));
    expect(list(host).value).toBe('10:10');
    const at = values(list(host)).indexOf('10:10');
    expect(values(list(host)).slice(at - 1, at + 2)).toEqual(['10:00', '10:10', '10:30']);
    expect(textOf(list(host), '10:10')).toBe('10:10 AM');
  });

  it('puts a time after the last step at the end', () => {
    const { instance, host } = mount({ time: { enabled: true } });
    instance.engine.setTime('start', plainTime(23, 45));
    expect(values(list(host)).at(-1)).toBe('23:45');
    expect(list(host).value).toBe('23:45');
  });

  it('removes the option once another time is chosen', () => {
    const { instance, host } = mount({ time: { enabled: true } });
    instance.engine.setTime('start', plainTime(10, 10));
    instance.engine.setTime('start', plainTime(10, 20));
    expect(values(list(host))).not.toContain('10:10');
    expect(list(host).value).toBe('10:20');
    choose(list(host), '11:00');
    expect(values(list(host))).toHaveLength(49);
    expect(list(host).value).toBe('11:00');
  });

  it('keeps the option when the list is built again', () => {
    const { instance, host } = mount({ time: { enabled: true } });
    instance.engine.setTime('start', plainTime(10, 10));
    instance.update({ time: { enabled: true, minuteStep: 60 } });
    expect(list(host).value).toBe('10:10');
    expect(values(list(host))).toHaveLength(26);
    instance.update({ time: { enabled: true, minuteStep: 10 } });
    expect(values(list(host)).filter((value) => value === '10:10')).toHaveLength(1);
    expect(list(host).value).toBe('10:10');
  });

  it.each([
    ['NaN', { hour: Number.NaN, minute: 0, second: 0 }],
    ['a missing minute', { hour: 9 }],
    ['an hour past the day', { hour: 99, minute: 0, second: 0 }],
  ])('draws no option for a host time with %s', (_name, time) => {
    const { instance, host } = mount({ time: { enabled: true, withSeconds: true } });
    expect(() => instance.engine.setTime('start', time as PlainTime)).not.toThrow();
    expect(values(list(host))).toHaveLength(49);
    expect(list(host).value).toBe('');
  });
});

describe('time row: the clock', () => {
  it.each([
    ['en-US', '2:30 PM'],
    ['de-DE', '14:30'],
    ['fr-FR', '14:30'],
  ])('follows the locale %s', (locale, expected) => {
    const { host } = mount({ locale, time: { enabled: true } });
    expect(textOf(list(host), '14:30')?.replace(/\s/g, ' ')).toBe(expected);
  });

  it('follows use12Hours when it is set', () => {
    const { host } = mount({ locale: 'de-DE', time: { enabled: true, use12Hours: true } });
    expect(textOf(list(host), '14:30')).toMatch(/^2:30/);
    const other = mount({ time: { enabled: true, use12Hours: false } });
    expect(textOf(list(other.host), '14:30')).toBe('14:30');
  });

  it('changes with the locale', () => {
    const { instance, host } = mount({ time: { enabled: true } });
    instance.update({ locale: 'de-DE' });
    expect(textOf(list(host), '14:30')).toBe('14:30');
  });
});

describe('time row: default times and Cancel', () => {
  const time = { enabled: true, defaultStartTime: plainTime(10, 10) };

  it('shows the default as soon as a date is picked', () => {
    const { instance, host } = mount({ time });
    expect(list(host).value).toBe('');
    clickDay(host, '2026-09-10');
    expect(list(host).value).toBe('10:10');
    expect(start(instance)).toEqual(plainTime(10, 10));
  });

  it('drops the time that came with the date on Cancel', () => {
    const onChange = vi.fn<(value: SelectionValue) => void>();
    const input = document.createElement('input');
    document.body.appendChild(input);
    const options = { ...BASE, time, showFooter: true, closeOnComplete: false, onChange };
    const instance = attachDatePicker(input, options);
    mounted.push({ instance, host: input });

    instance.open();
    clickDay(instance.element, '2026-09-10');
    expect(start(instance)).toEqual(plainTime(10, 10));
    find(instance.element, '[data-action="cancel"]').click();

    expect(onChange.mock.calls.at(-1)?.[0].dates).toEqual([]);
    expect(start(instance)).toBeNull();
    instance.open();
    expect(list(instance.element).value).toBe('');
    clickDay(instance.element, '2026-09-11');
    expect(start(instance)).toEqual(plainTime(10, 10));
  });
});
