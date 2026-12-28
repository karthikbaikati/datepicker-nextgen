/**
 * `<TimePicker />` and the time row of `<DatePicker />`: the seconds field, the default
 * times and what Cancel does to a time.
 */

import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { ReactElement } from 'react';
// Registers the DOM matchers used below. `tests/setup.ts` loads them for the
// suite; importing here keeps the file typecheckable on its own.
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';

import { plainDate, plainTime } from '../../src/core/plain-date';
import type { ChangeMeta, PlainDate, SelectionValue, TimeOptions } from '../../src/core/types';
import { DatePicker } from '../../src/react/components/date-picker';
import type { DatePickerProps } from '../../src/react/components/date-picker';
import { TimePicker } from '../../src/react/components/time-picker';
import { DatePickerProvider } from '../../src/react/context';

/** 2026-09-04 is a Friday. September 2026 starts on a Tuesday. */
const TODAY: PlainDate = plainDate(2026, 9, 4);

type OnChange = (value: SelectionValue, meta: ChangeMeta) => void;

/** A 24-hour clock, so the hour select holds the hour of the value as it is. */
const SECONDS: TimeOptions = { enabled: true, withSeconds: true, use12Hours: false, minuteStep: 5 };

function mount(props: DatePickerProps): { onChange: ReturnType<typeof vi.fn<OnChange>> } {
  const onChange = vi.fn<OnChange>();
  render(<DatePicker today={TODAY} locale="en-US" onChange={onChange} {...props} />);
  return { onChange };
}

const day = (date: number): HTMLElement =>
  screen.getByRole('gridcell', { name: new RegExp(`September ${date}, 2026`) });

/** The select for one part of one end, by its accessible name. */
const part = (name: 'hour' | 'minute' | 'second', end = 'Date'): HTMLSelectElement =>
  screen.getByRole<HTMLSelectElement>('combobox', { name: `${end} ${name}` });

const last = (onChange: ReturnType<typeof vi.fn<OnChange>>): SelectionValue['times'] =>
  onChange.mock.calls.at(-1)?.[0].times;

/** Option texts that cannot be chosen. */
const blocked = (select: HTMLSelectElement): string[] =>
  Array.from(select.options)
    .filter((option) => option.disabled)
    .map((option) => option.textContent ?? '');

describe('TimePicker: seconds', () => {
  it('has no seconds select unless it is asked for', () => {
    mount({ time: { enabled: true } });
    expect(document.querySelector('[data-part="second"]')).toBeNull();
    expect(document.querySelector('[data-seconds]')).toBeNull();
  });

  it('lists every second for each end of a range', () => {
    mount({ mode: 'range', time: SECONDS });
    for (const end of ['Check-in', 'Check-out']) {
      const values = Array.from(part('second', end).options, (option) => option.textContent);
      expect(values).toHaveLength(61);
      expect(values.slice(1, 4)).toEqual(['00', '01', '02']);
      expect(values.at(-1)).toBe('59');
    }
    expect(document.querySelectorAll('.dpng-time__field[data-seconds="true"]')).toHaveLength(2);
  });

  it('sets the second and keeps the hour and the minute', async () => {
    const user = userEvent.setup();
    const { onChange } = mount({ time: SECONDS });
    await user.selectOptions(part('hour'), '9');
    await user.selectOptions(part('minute'), '25');
    await user.selectOptions(part('second'), '42');
    expect(last(onChange)?.start).toEqual(plainTime(9, 25, 42));
    expect(part('second').value).toBe('42');
  });

  it('keeps the second when the hour or the minute changes', async () => {
    const user = userEvent.setup();
    const { onChange } = mount({ time: { ...SECONDS, defaultStartTime: plainTime(9, 25, 42) } });
    await user.click(day(10));
    await user.selectOptions(part('hour'), '11');
    expect(last(onChange)?.start).toEqual(plainTime(11, 25, 42));
    await user.selectOptions(part('minute'), '50');
    expect(last(onChange)?.start).toEqual(plainTime(11, 50, 42));
  });

  it('keeps the second when the half of the day changes', async () => {
    const user = userEvent.setup();
    const time = { ...SECONDS, use12Hours: true, defaultStartTime: plainTime(9, 25, 42) };
    const { onChange } = mount({ time });
    await user.click(day(10));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Date AM/PM' }), 'pm');
    expect(last(onChange)?.start).toEqual(plainTime(21, 25, 42));
  });

  it('chooses whole minutes when there is no seconds select', async () => {
    const user = userEvent.setup();
    const time = { ...SECONDS, withSeconds: false, defaultStartTime: plainTime(9, 25, 42) };
    const { onChange } = mount({ time });
    await user.click(day(10));
    expect(last(onChange)?.start).toEqual(plainTime(9, 25, 42));
    await user.selectOptions(part('hour'), '11');
    expect(last(onChange)?.start).toEqual(plainTime(11, 25, 0));
  });

  it('removes the time with the empty option', async () => {
    const user = userEvent.setup();
    const { onChange } = mount({ time: { ...SECONDS, defaultStartTime: plainTime(9, 25, 42) } });
    await user.click(day(10));
    await user.selectOptions(part('second'), '');
    expect(last(onChange)?.start).toBeNull();
    expect(part('hour').value).toBe('');
  });

  it('does not offer a second outside the bounds', async () => {
    const user = userEvent.setup();
    const minTime = plainTime(9, 0, 58);
    const maxTime = plainTime(17, 0, 1);
    mount({ time: { ...SECONDS, minTime, maxTime } });
    // Every second is open before there is an hour.
    expect(blocked(part('second'))).toEqual([]);

    await user.selectOptions(part('hour'), '9');
    expect(part('second').value).toBe('58');
    expect(blocked(part('second'))).toHaveLength(58);
    await user.selectOptions(part('minute'), '5');
    expect(blocked(part('second'))).toEqual([]);
    await user.selectOptions(part('hour'), '17');
    expect(part('second').value).toBe('1');
    expect(blocked(part('second'))).toHaveLength(58);
  });

  it('reads bounds that leave out the minute and the second as whole hours', () => {
    const time = { ...SECONDS, minTime: { hour: 9 }, maxTime: { hour: 17 } } as TimeOptions;
    mount({ time });
    expect(blocked(part('hour'))).toHaveLength(15);
    expect(blocked(part('hour'))).not.toContain('17');
  });

  it('takes the name of the field from a prop', () => {
    render(
      <DatePickerProvider today={TODAY} locale="en-US">
        <TimePicker time={SECONDS} secondLabel="Sekunde" />
      </DatePickerProvider>,
    );
    expect(screen.getByRole('combobox', { name: 'Date Sekunde' })).toBeInTheDocument();
  });
});

describe('DatePicker: default times', () => {
  it('shows the default as soon as a date is picked', async () => {
    const user = userEvent.setup();
    const { onChange } = mount({ time: { ...SECONDS, defaultStartTime: plainTime(10, 10) } });
    expect(part('hour').value).toBe('');
    await user.click(day(10));
    expect(part('hour').value).toBe('10');
    expect(part('minute').value).toBe('10');
    expect(last(onChange)).toEqual({ start: plainTime(10, 10), end: null });
  });
});

describe('DatePicker: Cancel and the time', () => {
  const time: TimeOptions = { ...SECONDS, defaultStartTime: plainTime(10, 0) };

  const cancel = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
  };

  it('drops the time that came with the date', async () => {
    const user = userEvent.setup();
    const { onChange } = mount({ variant: 'modal', time, trigger: <button>Open</button> });
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(day(10));
    expect(last(onChange)?.start).toEqual(plainTime(10, 0));

    await cancel(user);
    expect(onChange.mock.calls.at(-1)?.[0].dates).toEqual([]);
    expect(last(onChange)).toEqual({ start: null, end: null });

    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(part('hour').value).toBe('');
  });

  it('puts back the time the panel opened with', async () => {
    const user = userEvent.setup();
    const { onChange } = mount({
      variant: 'modal',
      time,
      trigger: <button>Open</button>,
      defaultValue: {
        dates: [plainDate(2026, 9, 9)],
        range: { start: null, end: null },
        times: { start: plainTime(8, 5, 3), end: null },
      },
    });
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.selectOptions(part('hour'), '12');
    await cancel(user);
    expect(last(onChange)?.start).toEqual(plainTime(8, 5, 3));
  });

  // This host stores the date and nothing else, so the picker itself remembers the time.
  it('drops the time for a host that stores only the date', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<OnChange>();
    function Host(): ReactElement {
      const [date, setDate] = useState<PlainDate | null>(plainDate(2026, 9, 9));
      return (
        <DatePicker
          variant="modal"
          today={TODAY}
          locale="en-US"
          time={time}
          trigger={<button>Open</button>}
          value={date}
          onChange={(value, meta) => {
            setDate(value.dates[0] ?? null);
            onChange(value, meta);
          }}
        />
      );
    }
    render(<Host />);
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(day(10));
    expect(part('hour').value).toBe('10');
    await cancel(user);
    expect(onChange.mock.calls.at(-1)?.[0].dates).toEqual([plainDate(2026, 9, 9)]);

    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(part('hour').value).toBe('');
  });

  // The ISO text of this host is the same with and without the time.
  it('removes a time for a host whose value does not change with it', async () => {
    const user = userEvent.setup();
    const { onChange } = mount({
      variant: 'modal',
      time: SECONDS,
      trigger: <button>Open</button>,
      closeOnComplete: false,
      value: '2026-09-09',
    });
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.selectOptions(part('hour'), '14');
    expect(part('hour').value).toBe('14');
    await cancel(user);
    expect(last(onChange)).toEqual({ start: null, end: null });
    await user.click(screen.getByRole('button', { name: 'Open' }));
    expect(part('hour').value).toBe('');
  });

  it('puts back a value the host passes in the update that opens the panel', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<OnChange>();
    const loaded: SelectionValue = {
      dates: [plainDate(2026, 9, 9)],
      range: { start: null, end: null },
      times: { start: plainTime(8, 5, 3), end: null },
    };
    const picker = (open: boolean, value: SelectionValue | null): ReactElement => (
      <DatePicker
        variant="modal"
        today={TODAY}
        locale="en-US"
        time={SECONDS}
        open={open}
        value={value}
        onChange={onChange}
      />
    );
    const { rerender } = render(picker(false, null));
    rerender(picker(true, loaded));
    await user.click(day(10));
    await cancel(user);
    expect(onChange.mock.calls.at(-1)?.[0].dates).toEqual(loaded.dates);
    expect(last(onChange)).toEqual(loaded.times);
  });

  it('adds no times to a picker that has no time row', async () => {
    const user = userEvent.setup();
    const { onChange } = mount({ variant: 'modal', trigger: <button>Open</button> });
    await user.click(screen.getByRole('button', { name: 'Open' }));
    await user.click(day(10));
    await cancel(user);
    expect(onChange.mock.calls.at(-1)?.[0]).not.toHaveProperty('times');
  });
});
