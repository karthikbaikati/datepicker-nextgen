/**
 * The footer strip: a summary on one side, actions on the other.
 *
 * Used by the popover / modal / sheet presentations, where a selection is not
 * committed until the user says so. Inline pickers usually skip it — the
 * engine already applied every click.
 */

import { forwardRef } from 'react';
import type { HTMLAttributes, ReactNode } from 'react';

import { useDatePickerContext } from '../context';
import { ownProps } from '../own-props';
import { dayMetaText } from '../use-date-picker';

/** Props for {@link PickerFooter}. */
export interface PickerFooterProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /**
   * Left-hand text. Defaults to `snapshot.summary`. In `range` mode, while
   * `snapshot.validation.valid` is `false`, the default is
   * `snapshot.validation.message`. A message that is empty or is not text
   * leaves the summary in place.
   */
  info?: ReactNode;
  /** Extra nodes appended to the actions cluster, before the built-in buttons. */
  children?: ReactNode;
  /** Jump the calendar to the current month. */
  showToday?: boolean;
  /** Reset the selection. */
  showClear?: boolean;
  /** Dismiss without committing; wire it to your own "revert" logic. */
  showCancel?: boolean;
  /**
   * Commit and dismiss. Rendered disabled while the selection is not complete.
   * In `range` mode it is also disabled while `snapshot.validation.valid` is
   * `false`. In every other mode it waits only for a complete selection.
   */
  showApply?: boolean;
  /** Called by the apply button. */
  onApply?: () => void;
  /** Called by the cancel button. */
  onCancel?: () => void;
  /**
   * Force the apply button's disabled state. When this is left out, the button
   * is disabled while the selection is not complete. In `range` mode it is also
   * disabled while `snapshot.validation.valid` is `false`. In `single`,
   * `multiple`, `week`, `month`, `quarter` and `year` mode it waits only for a
   * complete selection.
   */
  applyDisabled?: boolean;
}

/** The `.dpng-footer` row. */
export const PickerFooter = forwardRef<HTMLDivElement, PickerFooterProps>(function PickerFooter(
  props: PickerFooterProps,
  ref,
) {
  const {
    info,
    children,
    showToday = false,
    showClear = false,
    showCancel = false,
    showApply = false,
    onApply,
    onCancel,
    applyDisabled,
    className,
    ...rest
  } = ownProps(props);
  const { snapshot, actions, getClearProps } = useDatePickerContext();
  const labels = snapshot.labels;

  // Apply waits for the verdict in `range` mode only. Only there do a click and
  // the verdict judge the same thing. In the unit modes a click is judged on the
  // clicked day and the verdict on the whole week, month, quarter or year, so
  // the verdict can refuse a unit that a click has just selected. In `single`
  // and `multiple` mode the verdict can stay not valid with no click that
  // changes it, for example while a list holds a date that has become
  // unavailable.
  const locked = snapshot.mode === 'range' && !snapshot.validation.valid;
  // The message says why Apply is locked. A host rule can supply it, so it is
  // printed only when it is text. An empty message or any other value leaves
  // the summary in place.
  const message = locked ? dayMetaText(snapshot.validation.message) : undefined;

  return (
    <div {...rest} ref={ref} className={className ? `dpng-footer ${className}` : 'dpng-footer'}>
      <div className="dpng-footer__info">{info ?? message ?? snapshot.summary}</div>
      <div className="dpng-footer__actions">
        {children}
        {showToday ? (
          <button
            type="button"
            className="dpng-button dpng-button--ghost"
            data-action="today"
            onClick={() => actions.goToToday()}
          >
            {labels.today}
          </button>
        ) : null}
        {showClear ? <button {...getClearProps()}>{labels.clear}</button> : null}
        {showCancel ? (
          <button
            type="button"
            className="dpng-button dpng-button--subtle"
            data-action="cancel"
            onClick={onCancel}
          >
            {labels.cancel}
          </button>
        ) : null}
        {showApply ? (
          <button
            type="button"
            className="dpng-button dpng-button--primary"
            data-action="apply"
            disabled={applyDisabled ?? (!snapshot.isComplete || locked)}
            onClick={onApply}
          >
            {labels.apply}
          </button>
        ) : null}
      </div>
    </div>
  );
});
