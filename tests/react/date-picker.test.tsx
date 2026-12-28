/**
 * `<DatePicker />` — the flagship card, end to end.
 *
 * Everything is driven the way a user drives it (pointer and keyboard through
 * `userEvent`) and asserted through roles and accessible names, so these tests
 * double as a check on the ARIA wiring. Class selectors appear only where the
 * assertion is genuinely visual — the range band, the hover preview.
 */

import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import type { ReactElement } from 'react';
// Registers the DOM matchers used below. `tests/setup.ts` loads them for the
// suite; importing here keeps the file typecheckable on its own.
import '@testing-library/jest-dom/vitest';
import { describe, expect, it, vi } from 'vitest';

import { getWeekday, plainDate, toISODate } from '../../src/core/plain-date';
import { DateInput } from '../../src/react/components/date-input';
import { DatePicker } from '../../src/react/components/date-picker';
import { useDatePickerContext } from '../../src/react/context';
import type {
  ActiveField,
  ConstraintContext,
  DateRange,
  DayEvaluation,
  PlainDate,
  SelectionValue,
} from '../../src/core/types';

/** 2026-09-04 is a Friday; September 2026 starts on a Tuesday. */
const TODAY: PlainDate = plainDate(2026, 9, 4);

const sep = (day: number): PlainDate => plainDate(2026, 9, day);

/**
 * A day's accessible name is `"Friday, September 4, 2026"` plus a state suffix
 * ("Check-in", "Today", "Not available"), so days are matched on the date part.
 */
const named = (month: string, day: number, year = 2026): RegExp =>
  new RegExp(`${month} ${day}, ${year}(,|$)`);

/** The one element carrying the roving tab stop. */
function tabStop(): HTMLElement {
  const cells = document.querySelectorAll<HTMLElement>('.dpng-day[tabindex="0"]');
  expect(cells).toHaveLength(1);
  const cell = cells[0];
  if (!cell) throw new Error('no roving tab stop rendered');
  return cell;
}

/** Text of the nights/days pill, or `null` when the pill is not mounted. */
function badge(): string | null {
  return document.querySelector('.dpng-header__badge')?.textContent ?? null;
}

/** ISO dates of every cell currently carrying `className`, in DOM order. */
function datesWithClass(className: string): string[] {
  return Array.from(document.querySelectorAll<HTMLElement>(`.dpng-day.${className}`)).map(
    (cell) => cell.dataset['date'] ?? '',
  );
}

/* -------------------------------------------------------------------------- */
/*                                  Structure                                 */
/* -------------------------------------------------------------------------- */

describe('DatePicker: structure', () => {
  it('renders the flagship booking card', () => {
    const { container } = render(<DatePicker mode="range" today={TODAY} locale="en-US" />);

    const root = container.querySelector('.dpng');
    expect(root).not.toBeNull();
    expect(root).toHaveAttribute('data-mode', 'range');
    expect(root).toHaveAttribute('data-variant', 'inline');
    expect(root).toHaveAttribute('data-size', 'md');
    expect(root).toHaveAttribute('data-months', '1');
    expect(root).toHaveAttribute('dir', 'ltr');
    expect(container.querySelector('.dpng-card')).not.toBeNull();

    // Header + fields.
    expect(screen.getByText('Select dates')).toHaveClass('dpng-header__title');
    expect(screen.getByRole('button', { name: 'Check-in' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Check-out' })).toBeInTheDocument();
    expect(screen.getAllByText('Add date')).toHaveLength(2);

    // Navigation + grid.
    expect(screen.getByRole('button', { name: 'Previous month' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next month' })).toBeInTheDocument();
    expect(screen.getByRole('grid', { name: 'September 2026' })).toBeInTheDocument();
    expect(screen.getAllByRole('row')).toHaveLength(6);
    expect(container.querySelectorAll('.dpng-weekday')).toHaveLength(7);

    // Preset chips + clear.
    const presets = screen.getByRole('group', { name: 'Quick options' });
    expect(
      within(presets)
        .getAllByRole('button')
        .map((chip) => chip.textContent),
    ).toEqual(['Weekend', '3 nights', '1 week', '2 weeks', 'Clear']);

    // Nothing is selected yet, so there is no nights badge.
    expect(badge()).toBeNull();
  });

  it('renders one grid per month for `numberOfMonths`', () => {
    render(<DatePicker mode="range" today={TODAY} locale="en-US" numberOfMonths={2} />);

    const grids = screen.getAllByRole('grid');
    expect(grids.map((grid) => grid.getAttribute('aria-label'))).toEqual([
      'September 2026',
      'October 2026',
    ]);
    expect(document.querySelector('.dpng')).toHaveAttribute('data-months', '2');
    expect(document.querySelectorAll('.dpng-month__caption')).toHaveLength(2);
  });

  it('drops the parts a consumer turns off', () => {
    const { container } = render(
      <DatePicker
        mode="single"
        today={TODAY}
        locale="en-US"
        showHeader={false}
        showFields={false}
        showNav={false}
        showPresets={false}
      />,
    );

    expect(container.querySelector('.dpng-header')).toBeNull();
    expect(container.querySelector('.dpng-fields')).toBeNull();
    expect(container.querySelector('.dpng-nav')).toBeNull();
    expect(container.querySelector('.dpng-presets')).toBeNull();
    expect(screen.getByRole('grid', { name: 'September 2026' })).toBeInTheDocument();
  });
});

/* -------------------------------------------------------------------------- */
/*                                  Selection                                 */
/* -------------------------------------------------------------------------- */

describe('DatePicker: selection', () => {
  it('selects a single date on click', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: SelectionValue) => void>();
    render(<DatePicker mode="single" today={TODAY} locale="en-US" onChange={onChange} />);

    await user.click(screen.getByRole('gridcell', { name: named('September', 10) }));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].dates.map(toISODate)).toEqual(['2026-09-10']);
    expect(screen.getByRole('gridcell', { name: named('September', 10) })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(datesWithClass('dpng-day--selected')).toEqual(['2026-09-10']);
  });

  it('builds a range from two clicks and counts the nights', async () => {
    const user = userEvent.setup();
    render(<DatePicker mode="range" today={TODAY} locale="en-US" />);

    await user.click(screen.getByRole('gridcell', { name: named('September', 4) }));
    expect(document.querySelector('.dpng')).toHaveAttribute('data-selecting', 'true');
    expect(screen.getByRole('button', { name: 'Check-out' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );

    await user.click(screen.getByRole('gridcell', { name: named('September', 11) }));

    expect(document.querySelector('.dpng')).toHaveAttribute('data-selecting', 'false');
    expect(badge()).toBe('7 nights');
    expect(datesWithClass('dpng-day--range-start')).toEqual(['2026-09-04']);
    expect(datesWithClass('dpng-day--range-end')).toEqual(['2026-09-11']);
    expect(datesWithClass('dpng-day--in-range')).toEqual([
      '2026-09-05',
      '2026-09-06',
      '2026-09-07',
      '2026-09-08',
      '2026-09-09',
      '2026-09-10',
    ]);
    expect(screen.getByRole('button', { name: 'Check-in' })).toHaveTextContent('Sep 4');
    expect(screen.getByRole('button', { name: 'Check-out' })).toHaveTextContent('Sep 11');
  });

  it('counts days instead of nights under `days` semantics', async () => {
    const user = userEvent.setup();
    render(<DatePicker mode="range" today={TODAY} locale="en-US" rangeSemantics="days" />);

    await user.click(screen.getByRole('gridcell', { name: named('September', 4) }));
    await user.click(screen.getByRole('gridcell', { name: named('September', 11) }));

    expect(badge()).toBe('8 days');
  });

  it('previews the intervening cells while the end pick is pending', async () => {
    const user = userEvent.setup();
    render(<DatePicker mode="range" today={TODAY} locale="en-US" />);

    await user.click(screen.getByRole('gridcell', { name: named('September', 4) }));
    await user.hover(screen.getByRole('gridcell', { name: named('September', 8) }));

    expect(datesWithClass('dpng-day--preview')).toEqual([
      '2026-09-04',
      '2026-09-05',
      '2026-09-06',
      '2026-09-07',
      '2026-09-08',
    ]);
    expect(datesWithClass('dpng-day--preview-start')).toEqual(['2026-09-04']);
    expect(datesWithClass('dpng-day--preview-end')).toEqual(['2026-09-08']);
    // A preview must never read as a selection.
    expect(datesWithClass('dpng-day--in-range')).toEqual([]);

    await user.hover(screen.getByRole('gridcell', { name: named('September', 6) }));
    expect(datesWithClass('dpng-day--preview')).toEqual(['2026-09-04', '2026-09-05', '2026-09-06']);
  });

  it('applies a preset range and marks the chip active', async () => {
    const user = userEvent.setup();
    render(<DatePicker mode="range" today={TODAY} locale="en-US" />);

    await user.click(screen.getByRole('button', { name: '1 week' }));

    expect(badge()).toBe('7 nights');
    expect(datesWithClass('dpng-day--range-start')).toEqual(['2026-09-04']);
    expect(datesWithClass('dpng-day--range-end')).toEqual(['2026-09-11']);
    expect(screen.getByRole('button', { name: '1 week' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '3 nights' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    await user.click(screen.getByRole('button', { name: '3 nights' }));

    expect(badge()).toBe('3 nights');
    expect(datesWithClass('dpng-day--range-end')).toEqual(['2026-09-07']);
  });

  it('empties the selection with Clear', async () => {
    const user = userEvent.setup();
    render(<DatePicker mode="range" today={TODAY} locale="en-US" />);

    const clear = screen.getByRole('button', { name: 'Clear' });
    expect(clear).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '1 week' }));
    expect(clear).toBeEnabled();

    await user.click(clear);

    expect(datesWithClass('dpng-day--selected')).toEqual([]);
    expect(datesWithClass('dpng-day--in-range')).toEqual([]);
    expect(badge()).toBeNull();
    expect(screen.getAllByText('Add date')).toHaveLength(2);
    expect(clear).toBeDisabled();
  });

  it('rejects a disabled day and reports why', async () => {
    const user = userEvent.setup();
    const onInvalidSelection = vi.fn<(date: PlainDate, evaluation: DayEvaluation) => void>();
    const onChange = vi.fn();
    render(
      <DatePicker
        mode="range"
        today={TODAY}
        locale="en-US"
        disabledDates={[sep(10)]}
        onChange={onChange}
        onInvalidSelection={onInvalidSelection}
      />,
    );

    const blocked = screen.getByRole('gridcell', { name: named('September', 10) });
    expect(blocked).toHaveAttribute('aria-disabled', 'true');
    expect(blocked).toHaveAccessibleName(/Not available/);

    await user.click(blocked);

    expect(onChange).not.toHaveBeenCalled();
    expect(datesWithClass('dpng-day--selected')).toEqual([]);
    expect(onInvalidSelection).toHaveBeenCalledTimes(1);
    const [date, evaluation] = onInvalidSelection.mock.calls[0] ?? [];
    expect(date && toISODate(date)).toBe('2026-09-10');
    expect(evaluation).toMatchObject({ selectable: false, reason: 'disabled-date' });
  });

  it('honours `minNights` on the end pick', async () => {
    const user = userEvent.setup();
    const onInvalidSelection = vi.fn<(date: PlainDate, evaluation: DayEvaluation) => void>();
    render(
      <DatePicker
        mode="range"
        today={TODAY}
        locale="en-US"
        minNights={3}
        onInvalidSelection={onInvalidSelection}
      />,
    );

    await user.click(screen.getByRole('gridcell', { name: named('September', 4) }));
    await user.click(screen.getByRole('gridcell', { name: named('September', 5) }));

    expect(onInvalidSelection).toHaveBeenCalledTimes(1);
    expect(onInvalidSelection.mock.calls[0]?.[1]).toMatchObject({ reason: 'min-nights' });
    expect(badge()).toBeNull();

    await user.click(screen.getByRole('gridcell', { name: named('September', 8) }));
    expect(badge()).toBe('4 nights');
  });
});

/* -------------------------------------------------------------------------- */
/*                               Controlled mode                              */
/* -------------------------------------------------------------------------- */

function ControlledPicker({ frozen = false }: { frozen?: boolean }): ReactElement {
  const [value, setValue] = useState<DateRange>({ start: sep(4), end: null });
  return (
    <DatePicker
      mode="range"
      today={TODAY}
      locale="en-US"
      value={value}
      onChange={(next: SelectionValue) => {
        if (!frozen) setValue({ start: next.range.start, end: next.range.end });
      }}
    />
  );
}

describe('DatePicker: controlled', () => {
  it('renders the value it is given and adopts what the parent sends back', async () => {
    const user = userEvent.setup();
    render(<ControlledPicker />);

    expect(screen.getByRole('button', { name: 'Check-in' })).toHaveTextContent('Sep 4');
    expect(screen.getByRole('button', { name: 'Check-out' })).toHaveTextContent('Add date');

    await user.click(screen.getByRole('gridcell', { name: named('September', 11) }));

    expect(screen.getByRole('button', { name: 'Check-out' })).toHaveTextContent('Sep 11');
    expect(badge()).toBe('7 nights');
  });

  it('ignores clicks entirely when the parent never updates the value', async () => {
    const user = userEvent.setup();
    render(<ControlledPicker frozen />);

    await user.click(screen.getByRole('gridcell', { name: named('September', 11) }));

    expect(screen.getByRole('button', { name: 'Check-out' })).toHaveTextContent('Add date');
    expect(datesWithClass('dpng-day--range-end')).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/*                                  Popover                                   */
/* -------------------------------------------------------------------------- */

describe('DatePicker: popover variant', () => {
  const renderPopover = (): void => {
    render(
      <div>
        <button type="button">outside</button>
        <DatePicker variant="popover" mode="range" today={TODAY} locale="en-US" />
      </div>,
    );
  };

  it('opens from the trigger and moves focus into the grid', async () => {
    const user = userEvent.setup();
    renderPopover();

    expect(screen.queryByRole('dialog')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Select date' }));

    const dialog = screen.getByRole('dialog', { name: 'Select dates' });
    expect(within(dialog).getByRole('grid', { name: 'September 2026' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select date' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    expect(document.activeElement).toBe(tabStop());
  });

  // Every day cell is a button, and only one of them is a tab stop. Before the fix the last
  // day of the grid counted as the last control, so Tab on the tab stop left the panel.
  it('keeps Tab inside the panel when the day grid comes last', async () => {
    // jsdom has no layout, and the popover skips an element that has no size.
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(80);
    try {
      const user = userEvent.setup();
      render(<DatePicker variant="popover" today={TODAY} locale="en-US" />);
      await user.click(screen.getByRole('button', { name: 'Select date' }));
      const buttons = Array.from(screen.getByRole('dialog').querySelectorAll('button'));
      const controls = buttons.filter((button) => button.tabIndex >= 0 && !button.disabled);
      const first = controls[0];
      const last = controls[controls.length - 1];
      expect(last).toBe(tabStop());

      last?.focus();
      await user.tab();
      expect(document.activeElement).toBe(first);

      await user.tab({ shift: true });
      expect(document.activeElement).toBe(last);
    } finally {
      width.mockRestore();
    }
  });

  // `maxDate` is today, so the tab stop stays there when a later day is clicked. The grid
  // has six rows, and October 10 is its last cell.
  it.each(['2026-10-03', '2026-10-10'])('goes to the first control from %s', async (iso) => {
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(80);
    try {
      const user = userEvent.setup();
      render(<DatePicker variant="popover" today={TODAY} locale="en-US" disableFuture />);
      await user.click(screen.getByRole('button', { name: 'Select date' }));
      const dialog = screen.getByRole('dialog');
      const later = dialog.querySelector<HTMLElement>(`.dpng-day[data-date="${iso}"]`);
      if (!later) throw new Error(`no day cell for ${iso}`);

      later.focus();
      expect(later.tabIndex).toBe(-1);
      expect(fireEvent.keyDown(later, { key: 'Tab' })).toBe(false);

      expect(document.activeElement).toBe(dialog.querySelector('button'));
    } finally {
      width.mockRestore();
    }
  });

  it.each([
    ['an editable region', <div key="note" contentEditable suppressContentEditableWarning />],
    [
      'a summary',
      <details key="more">
        <summary>More</summary>
      </details>,
    ],
  ])('counts %s after the grid as the last control', async (_, content) => {
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(80);
    try {
      const user = userEvent.setup();
      render(
        <DatePicker variant="popover" today={TODAY} locale="en-US">
          {content}
        </DatePicker>,
      );
      await user.click(screen.getByRole('button', { name: 'Select date' }));
      const dialog = screen.getByRole('dialog');
      const child = dialog.querySelector<HTMLElement>('[contenteditable], summary');
      const first = dialog.querySelector<HTMLElement>('button');
      if (!child || !first) throw new Error('the panel is not complete');
      const focusChild = vi.spyOn(child, 'focus');

      // Tab on the focused day is left to the browser, which goes on to the child.
      expect(fireEvent.keyDown(tabStop(), { key: 'Tab' })).toBe(true);

      first.focus();
      expect(fireEvent.keyDown(first, { key: 'Tab', shiftKey: true })).toBe(false);
      expect(focusChild).toHaveBeenCalledTimes(1);
    } finally {
      width.mockRestore();
    }
  });

  it('closes on Escape', async () => {
    const user = userEvent.setup();
    renderPopover();

    const trigger = screen.getByRole('button', { name: 'Select date' });
    await user.click(trigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.keyboard('{Escape}');

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('closes on an outside pointer', async () => {
    const user = userEvent.setup();
    renderPopover();

    await user.click(screen.getByRole('button', { name: 'Select date' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'outside' }));

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('closes once the range is complete', async () => {
    const user = userEvent.setup();
    renderPopover();

    await user.click(screen.getByRole('button', { name: 'Select date' }));
    await user.click(screen.getByRole('gridcell', { name: named('September', 4) }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();

    await user.click(screen.getByRole('gridcell', { name: named('September', 11) }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /Sep 4 – Sep 11, 2026/ })).toBeInTheDocument();
  });
});

/* -------------------------------------------------------------------------- */
/*                                   Modal                                    */
/* -------------------------------------------------------------------------- */

/** No check-in on a Sunday. A check-out on a Sunday is fine. */
const noSundayCheckIn = (date: PlainDate, context: ConstraintContext): boolean | DayEvaluation => {
  if (context.activeField === 'start' && getWeekday(date) === 0) {
    return { selectable: false, reason: 'custom', message: 'No Sunday check-ins.' };
  }
  return false;
};

describe('DatePicker: modal variant', () => {
  it('enables Apply for a range that ends on a day the host refuses only as a start', async () => {
    const user = userEvent.setup();
    render(
      <DatePicker
        variant="modal"
        mode="range"
        today={TODAY}
        locale="en-US"
        isDateUnavailable={noSundayCheckIn}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Select date' }));

    const dialog = screen.getByRole('dialog', { name: 'Select dates' });
    const apply = within(dialog).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();

    // 2026-09-04 is a Friday and 2026-09-06 is a Sunday.
    await user.click(within(dialog).getByRole('gridcell', { name: named('September', 4) }));
    await user.click(within(dialog).getByRole('gridcell', { name: named('September', 6) }));

    // A modal stays open until the selection is applied.
    expect(within(dialog).getByRole('button', { name: 'Check-out' })).toHaveTextContent('Sep 6');
    expect(apply).toBeEnabled();

    await user.click(apply);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /Sep 6, 2026/ })).toBeInTheDocument();
  });

  // One click in month mode stores the whole month and is judged on the clicked
  // day alone. Today is 4 September, so the month starts in the past and the
  // verdict on it is not valid. Apply waits for the verdict in range mode only.
  it('enables Apply for a month that starts before the first day allowed', async () => {
    const user = userEvent.setup();
    render(<DatePicker variant="modal" mode="month" today={TODAY} locale="en-US" disablePast />);

    await user.click(screen.getByRole('button', { name: 'Select date' }));

    const dialog = screen.getByRole('dialog');
    const apply = within(dialog).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();

    await user.click(within(dialog).getByRole('gridcell', { name: named('September', 10) }));

    expect(apply).toBeEnabled();

    await user.click(apply);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: /Sep 30, 2026/ })).toBeInTheDocument();
  });

  // Every week holds a Saturday and a Sunday, so the verdict refuses every week.
  it('enables Apply for a week while weekends are disabled', async () => {
    const user = userEvent.setup();
    render(
      <DatePicker
        variant="modal"
        mode="week"
        today={TODAY}
        locale="en-US"
        firstDayOfWeek={1}
        disableWeekends
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Select date' }));

    const dialog = screen.getByRole('dialog');
    const apply = within(dialog).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled();

    // 2026-09-10 is a Thursday. Its week runs from Monday 7 to Sunday 13 September.
    await user.click(within(dialog).getByRole('gridcell', { name: named('September', 10) }));

    expect(apply).toBeEnabled();
  });

  // A date the host supplies is stored as it is, here one before `minDate`.
  it('enables Apply in single mode for a stored date that fails the verdict', async () => {
    const user = userEvent.setup();
    render(
      <DatePicker
        variant="modal"
        today={TODAY}
        locale="en-US"
        defaultValue={sep(1)}
        minDate={sep(10)}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Sep 1, 2026/ }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeEnabled();
  });

  it('says why Apply is locked for a range that is too short', async () => {
    const user = userEvent.setup();
    render(
      <DatePicker
        variant="modal"
        mode="range"
        today={TODAY}
        locale="en-US"
        defaultValue={{ start: sep(10), end: sep(12) }}
        minNights={5}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Sep 12, 2026/ }));

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Apply' })).toBeDisabled();
    expect(within(dialog).getByText('Minimum stay is 5 nights')).toHaveClass('dpng-footer__info');
  });
});

describe('DateInput: leaving the field', () => {
  it('keeps the selected date when nothing was typed', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <DatePicker today={TODAY} locale="en-US" defaultValue={sep(25)} onChange={onChange}>
        <DateInput />
      </DatePicker>,
    );
    const field = screen.getByRole('textbox');

    await user.click(field);
    await user.keyboard('{Enter}');
    await user.tab();

    expect(field).toHaveValue('09/25/2026');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps a date that was typed and confirmed with Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <DatePicker today={TODAY} locale="en-US" onChange={onChange}>
        <DateInput />
      </DatePicker>,
    );
    const field = screen.getByRole('textbox');

    await user.type(field, '9/25/2026{Enter}');
    await user.tab();

    expect(field).toHaveValue('09/25/2026');
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('keeps the end of a range when the start field was only focused', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const stay = { start: sep(10), end: sep(14) };
    render(
      <DatePicker mode="range" today={TODAY} locale="en-US" defaultValue={stay} onChange={onChange}>
        <DateInput field="start" />
      </DatePicker>,
    );
    const field = screen.getByRole('textbox');

    await user.click(field);
    await user.keyboard('{Enter}');
    await user.tab();

    expect(field).toHaveValue('09/10/2026');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('keeps the end of a range when a typo in the start field was undone', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const stay = { start: sep(10), end: sep(14) };
    render(
      <DatePicker mode="range" today={TODAY} locale="en-US" defaultValue={stay} onChange={onChange}>
        <DateInput field="start" />
      </DatePicker>,
    );
    const field = screen.getByRole('textbox');

    await user.type(field, '1{Backspace}');
    await user.tab();

    expect(field).toHaveValue('09/10/2026');
    expect(onChange).not.toHaveBeenCalled();
  });

  // In a list a typed date toggles, so reading the shown date again would take it out.
  it('keeps a date in a list when the field is left', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: SelectionValue) => void>();
    render(
      <DatePicker mode="multiple" today={TODAY} locale="en-US" onChange={onChange}>
        <DateInput />
      </DatePicker>,
    );

    await user.type(screen.getByRole('textbox'), '9/25/2026{Enter}');
    await user.tab();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].dates).toEqual([sep(25)]);
  });

  it('adds a date to a list once when the host moves the focus away', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: SelectionValue) => void>(() => {
      document.getElementById('after')?.focus();
    });
    render(
      <DatePicker mode="multiple" today={TODAY} locale="en-US" onChange={onChange}>
        <DateInput />
        <button type="button" id="after">
          after
        </button>
      </DatePicker>,
    );

    await user.type(screen.getByRole('textbox'), '9/14/2026{Enter}');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].dates).toEqual([sep(14)]);
  });

  it('brings the calendar back to the shown date on Enter', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <DatePicker today={TODAY} locale="en-US" defaultValue={sep(25)} onChange={onChange}>
        <DateInput />
      </DatePicker>,
    );
    const field = screen.getByRole('textbox');
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    await user.click(screen.getByRole('button', { name: 'Next month' }));
    expect(tabStop()).toHaveAttribute('data-date', expect.stringMatching(/^2026-11/));

    await user.click(field);
    await user.keyboard('{Enter}');

    expect(tabStop()).toHaveAttribute('data-date', '2026-09-25');
    expect(field).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('brings a zoomed calendar back to its days on Enter', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <DatePicker today={TODAY} locale="en-US" defaultValue={sep(25)}>
        <DateInput />
      </DatePicker>,
    );
    await user.click(screen.getByRole('button', { name: /zoom out/ }));
    expect(container.querySelector('.dpng-zoom')).toBeInTheDocument();

    await user.click(screen.getByRole('textbox'));
    await user.keyboard('{Enter}');

    expect(container.querySelector('.dpng-zoom')).toBeNull();
    expect(tabStop()).toHaveAttribute('data-date', '2026-09-25');
  });

  it('removes refused text with the clear button when no date is selected', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <DatePicker today={TODAY} locale="en-US" onChange={onChange}>
        <DateInput showClear />
      </DatePicker>,
    );
    const field = screen.getByRole('textbox');
    await user.type(field, 'abc');
    await user.tab();
    expect(field).toHaveAttribute('aria-invalid', 'true');

    await user.click(screen.getByRole('button', { name: /clear/i }));

    expect(field).toHaveValue('');
    expect(field).toHaveAttribute('aria-invalid', 'false');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('does not judge the shown date again when the field is left', async () => {
    const user = userEvent.setup();
    const onInvalidSelection = vi.fn();
    render(
      <DatePicker
        today={TODAY}
        locale="en-US"
        defaultValue={sep(25)}
        disabledDates={[sep(25)]}
        onInvalidSelection={onInvalidSelection}
      >
        <DateInput />
      </DatePicker>,
    );
    const field = screen.getByRole('textbox');

    await user.click(field);
    await user.tab();

    expect(onInvalidSelection).not.toHaveBeenCalled();
    expect(field).toHaveAttribute('aria-invalid', 'false');
  });

  it('drops the typed text on Escape and leaves the panel open', async () => {
    const user = userEvent.setup();
    render(
      <DatePicker variant="modal" today={TODAY} locale="en-US" defaultValue={sep(25)}>
        <DateInput />
      </DatePicker>,
    );
    await user.click(screen.getByRole('button', { name: /Sep 25, 2026/ }));
    const field = within(screen.getByRole('dialog')).getByRole('textbox');

    await user.type(field, '1{Escape}');

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(field).toHaveValue('09/25/2026');
  });

  it('lets Tab reach the panel around the field', async () => {
    // jsdom has no layout, and the popover skips an element that has no size.
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(80);
    try {
      const user = userEvent.setup();
      render(
        <DatePicker variant="modal" today={TODAY} locale="en-US" showFooter={false}>
          <DateInput />
        </DatePicker>,
      );
      await user.click(screen.getByRole('button', { name: 'Select date' }));
      const dialog = screen.getByRole('dialog');
      const field = within(dialog).getByRole('textbox');

      await user.click(field);
      await user.tab();

      expect(document.activeElement).not.toBe(field);
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
    } finally {
      width.mockRestore();
    }
  });
});

describe('getInputProps: a host that holds the text of the field', () => {
  function OwnField({ field = 'start' }: { field?: ActiveField }): ReactElement {
    const { getInputProps } = useDatePickerContext();
    const [text, setText] = useState('');
    return (
      <input
        {...getInputProps(field)}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
    );
  }

  it('reads the text on Enter and keeps the date on blur', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: SelectionValue) => void>();
    render(
      <DatePicker today={TODAY} locale="en-US" onChange={onChange}>
        <OwnField />
      </DatePicker>,
    );

    await user.type(screen.getByRole('textbox'), '9/25/2026{Enter}');
    await user.tab();

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].dates).toEqual([sep(25)]);
  });

  it('keeps both ends of a range when the host shows the date in its own words', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function OwnWords(): ReactElement {
      const { getInputProps } = useDatePickerContext();
      return <input {...getInputProps('start', { value: 'September 10, 2026', readOnly: true })} />;
    }
    const stay = { start: sep(10), end: sep(14) };
    render(
      <DatePicker mode="range" today={TODAY} locale="en-US" defaultValue={stay} onChange={onChange}>
        <OwnWords />
      </DatePicker>,
    );

    await user.click(screen.getByRole('textbox'));
    await user.tab();

    expect(onChange).not.toHaveBeenCalled();
  });

  it('reads the end of a range once when the host moves the focus away', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: SelectionValue) => void>();
    render(
      <DatePicker
        mode="range"
        today={TODAY}
        locale="en-US"
        defaultValue={{ start: sep(10), end: null }}
        onChange={onChange}
        onComplete={() => document.getElementById('after')?.focus()}
      >
        <DateInput field="end" />
        <button type="button" id="after">
          after
        </button>
      </DatePicker>,
    );

    await user.type(screen.getByRole('textbox'), '9/14/2026{Enter}');

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].range).toEqual({ start: sep(10), end: sep(14) });
    expect(screen.getByRole('textbox')).toHaveValue('09/14/2026');
  });
});

describe('focus after a key press in the calendar', () => {
  // Tab renders nothing, so the wish to put the focus back on the grid used to wait for the
  // next render, which the first character typed elsewhere causes.
  it('lets a visitor type in a field that was reached with Tab', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn<(value: SelectionValue) => void>();
    render(
      <DatePicker today={TODAY} locale="en-US" onChange={onChange}>
        <DateInput />
      </DatePicker>,
    );
    const field = screen.getByRole('textbox');
    tabStop().focus();
    fireEvent.keyDown(tabStop(), { key: 'Tab' });
    field.focus();

    await user.keyboard('9/25/2026{Enter}');

    expect(field).toHaveFocus();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]?.[0].dates).toEqual([sep(25)]);
  });

  it('lets a visitor type in a field of the host after the picker', async () => {
    const user = userEvent.setup();
    function Form() {
      const [name, setName] = useState('');
      return (
        <>
          <DatePicker today={TODAY} locale="en-US" />
          <input aria-label="Name" value={name} onChange={(event) => setName(event.target.value)} />
        </>
      );
    }
    render(<Form />);
    const name = screen.getByRole('textbox', { name: 'Name' });
    tabStop().focus();
    fireEvent.keyDown(tabStop(), { key: 'Tab' });
    name.focus();

    await user.keyboard('Jo');

    expect(name).toHaveFocus();
    expect(name).toHaveValue('Jo');
  });

  it('goes back to the grid when the control that was pressed is disabled', async () => {
    const user = userEvent.setup();
    render(
      <DatePicker
        mode="range"
        today={TODAY}
        locale="en-US"
        defaultValue={{ start: sep(10), end: sep(14) }}
      />,
    );
    const clear = screen.getByRole('button', { name: /clear/i });
    tabStop().focus();
    fireEvent.keyDown(tabStop(), { key: 'Tab' });
    clear.focus();

    await user.keyboard('{Enter}');

    expect(clear).toBeDisabled();
    expect(tabStop()).toHaveFocus();
  });

  /** Two pickers in one host, which renders both when the month of the second changes. */
  function TwoPickers(): ReactElement {
    const [, setMonth] = useState<PlainDate | null>(null);
    return (
      <>
        <DatePicker today={TODAY} locale="en-US" />
        <DatePicker today={TODAY} locale="en-US" onMonthChange={setMonth} />
      </>
    );
  }

  /** The two cards and the tab stop in the day grid of each. */
  function twoPickers() {
    render(<TwoPickers />);
    const [first, second] = Array.from(document.querySelectorAll<HTMLElement>('.dpng'));
    if (!first || !second) throw new Error('two pickers expected');
    const stopIn = (root: HTMLElement): HTMLElement => {
      const cell = root.querySelector<HTMLElement>('.dpng-day[tabindex="0"]');
      if (!cell) throw new Error('no roving tab stop rendered');
      return cell;
    };
    return { first, second, stopIn };
  }

  it('stays in the second picker of a page when its month changes', async () => {
    const user = userEvent.setup();
    const { first, second, stopIn } = twoPickers();
    stopIn(first).focus();
    fireEvent.keyDown(stopIn(first), { key: 'Tab' });
    stopIn(second).focus();

    await user.keyboard('{PageDown}');

    expect(second).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement).toHaveAttribute('data-date', '2026-10-04');
  });

  it('stays in the second picker when the first one was left zoomed out', async () => {
    const user = userEvent.setup();
    const { first, second, stopIn } = twoPickers();
    await user.click(within(first).getByRole('button', { name: /zoom out/ }));
    const cell = first.querySelector<HTMLElement>('.dpng-zoom__cell[tabindex="0"]');
    if (!cell) throw new Error('no zoom grid rendered');
    cell.focus();
    fireEvent.keyDown(cell, { key: 'Tab' });
    stopIn(second).focus();

    await user.keyboard('{PageDown}');

    expect(second).toContainElement(document.activeElement as HTMLElement);
    expect(document.activeElement).toHaveAttribute('data-date', '2026-10-04');
  });

  // The panel keeps Tab for itself on its last control, so only the zoom grid sees that key.
  it('goes to the days when a month is clicked after Tab in the zoomed grid', async () => {
    const width = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(80);
    try {
      const user = userEvent.setup();
      render(<DatePicker variant="popover" today={TODAY} locale="en-US" />);
      await user.click(screen.getByRole('button', { name: 'Select date' }));
      const caption = screen.getByRole('button', { name: /zoom out/ });
      await user.click(caption);
      fireEvent.keyDown(caption, { key: 'Tab' });
      const cell = document.querySelector<HTMLElement>('.dpng-zoom__cell[tabindex="0"]');
      if (!cell) throw new Error('no zoom grid rendered');
      cell.focus();
      expect(fireEvent.keyDown(cell, { key: 'Tab' })).toBe(false);

      await user.click(cell);

      expect(document.querySelector('.dpng-zoom')).toBeNull();
      expect(tabStop()).toHaveFocus();
    } finally {
      width.mockRestore();
    }
  });

  it('leaves typing in an editable region alone', () => {
    const onChange = vi.fn();
    render(
      <DatePicker today={TODAY} locale="en-US" defaultValue={sep(25)} onChange={onChange}>
        <div data-testid="note" contentEditable="plaintext-only" suppressContentEditableWarning />
      </DatePicker>,
    );

    fireEvent.keyDown(screen.getByTestId('note'), { key: 'Backspace' });

    expect(onChange).not.toHaveBeenCalled();
  });
});
