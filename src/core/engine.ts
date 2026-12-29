/**
 * The headless engine — the store every binding (React, vanilla, web component)
 * sits on top of.
 *
 * It owns the mutable state, runs the pure modules (constraints → selection →
 * calendar) in the right order, and hands renderers a single immutable
 * {@link CalendarSnapshot}. The snapshot reference is stable until state or
 * options actually change, which is what makes `useSyncExternalStore` safe.
 */

import { plainDateAdapter, toExternalValue } from './adapters';
import {
  EMPTY_ZOOM,
  MAX_NUMBER_OF_MONTHS,
  buildMonthOptions,
  buildMonths,
  buildWeekdays,
  buildYearOptions,
  buildZoom,
  resolveYearSpan,
} from './calendar';
import {
  MAX_SPAN_DAYS,
  clampSelectionByRole,
  evaluateDate,
  evaluateRangeSpan,
  evaluateSelection,
  nextBlockedAfter,
  previousBlockedBefore,
  resolveConstraints,
  type ResolvedConstraints,
} from './constraints';
import {
  MAX_YEAR,
  MIN_YEAR,
  clampYear,
  isRTL,
  localeFirstDayOfWeek,
  localeWeekendDays,
  reportHostError,
  resolveFormatters,
  resolveLabels,
  resolveLocale,
} from './intl';
import { applyFocusStep, resolveKeyboardIntent } from './keyboard';
import { parseDateString, parseRangeString, type ParseOptions } from './parse';
import {
  addDays,
  addMonths,
  clampDate,
  diffInDays,
  fromObjectPrototype,
  isAfter,
  isBefore,
  isSameDay,
  isSameMonth,
  startOfMonth,
  subDays,
  toEpochDay,
  toPlainDate,
  today as currentDate,
} from './plain-date';
import {
  defaultPresetsFor,
  normalizePresetResult,
  normalizePresets,
  resolvePresets,
} from './presets';
import {
  applySelection,
  computePreviewRange,
  emptySelection,
  isSelectionComplete,
  isSelectionEmpty,
  normalizeValueInput,
  sameDates,
  selectionEquals,
  selectionDuration,
  unitRangeFor,
  withTimes,
  type SelectionResult,
} from './selection';
import { boundTime, completeTime, defaultTime, ownTimes, timeOption } from './time';
import type {
  ActiveField,
  CalendarSnapshot,
  CalendarView,
  ChangeMeta,
  ChangeReason,
  ConstraintContext,
  DateInput,
  DatePickerEngineApi,
  DatePreset,
  DateRange,
  DayEvaluation,
  EngineOptions,
  FocusStep,
  Formatters,
  KeyboardLike,
  Labels,
  PlainDate,
  PlainTime,
  PresetContext,
  RangeSemantics,
  SelectionMode,
  SelectionValue,
  ValueAdapter,
  ValueInput,
} from './types';

/* -------------------------------------------------------------------------- */
/*                                  Internals                                 */
/* -------------------------------------------------------------------------- */

/** Modes whose selection lives in `value.range`. */
const RANGE_MODES: ReadonlySet<SelectionMode> = new Set<SelectionMode>([
  'range',
  'week',
  'month',
  'quarter',
  'year',
]);

/** Modes where one click selects a whole calendar unit — they preview on focus alone. */
const UNIT_MODES: ReadonlySet<SelectionMode> = new Set<SelectionMode>([
  'week',
  'month',
  'quarter',
  'year',
]);

/** Option keys that feed {@link resolveConstraints}; any change re-resolves them. */
const CONSTRAINT_KEYS: readonly (keyof EngineOptions)[] = [
  'minDate',
  'maxDate',
  'disabledDates',
  'enabledDates',
  'disabledDaysOfWeek',
  'blockedRanges',
  'disablePast',
  'disableFuture',
  'disableWeekends',
  'minNights',
  'maxNights',
  'minSelections',
  'maxSelections',
  'rollingSelection',
  'preventCrossingBlocked',
  'isDateUnavailable',
  'rangeSemantics',
];

const VALID: CalendarSnapshot['validation'] = Object.freeze({ valid: true });

/**
 * A date list up to this long is judged again on every snapshot rebuild. A rebuild
 * already asks the rules about every day cell it draws, so a short list adds
 * little. Only a longer list keeps its verdict between rebuilds.
 */
const MAX_DATES_JUDGED_EACH_REBUILD = 100;

/** Zoom levels, innermost first. `zoomOut` walks up it, `zoomIn` walks back down. */
const ZOOM_ORDER: readonly CalendarView[] = ['day', 'month', 'year', 'decade'];

/** Every zoomed-out grid is three columns wide, so vertical arrows move by three. */
const ZOOM_COLUMNS = 3;

/**
 * Years one screen covers at each zoomed-out level — the single number the rest of
 * the zoom navigation is derived from. A screen is `block × 12` months wide, one of
 * its twelve cells is `block` months wide, and screens are *aligned* on multiples
 * of `block`: paging by a whole screen preserves `year % block`, so the same block
 * always comes back however the user got there. `day` is measured in months rather
 * than years, so it carries `0` and is handled on its own.
 */
const VIEW_BLOCK_YEARS: Readonly<Record<CalendarView, number>> = {
  day: 0,
  month: 1,
  year: 12,
  decade: 120,
};

function zoomIndex(view: CalendarView): number {
  const index = ZOOM_ORDER.indexOf(view);
  return index === -1 ? 0 : index;
}

const NOOP = (): void => {};

interface EngineState {
  value: SelectionValue;
  focusedDate: PlainDate;
  hoveredDate: PlainDate | null;
  previewRange: DateRange | null;
  viewMonth: PlainDate;
  view: CalendarView;
  activeField: ActiveField;
  anchor: PlainDate | null;
  /**
   * The times the picker holds: those of the last value it produced or took from the host.
   * A value that brings no times gets these. They are ahead of `value` for as long as a
   * controlled host has not answered.
   */
  times: SelectionValue['times'];
  /** What a controlled host was told about and has not passed back yet, oldest first. */
  reported: readonly ReportedValue[];
  /** Whether the controlled value of the host carries times. If not, the picker keeps them. */
  hostKeepsTimes: boolean;
  announcement: string;
}

/** Everything derived from options. Rebuilt piecewise so unchanged parts keep their identity. */
interface ResolvedSettings {
  readonly mode: SelectionMode;
  readonly locale: string;
  readonly direction: 'ltr' | 'rtl';
  readonly firstDayOfWeek: number;
  readonly weekendDays: readonly number[];
  readonly today: PlainDate;
  readonly rangeSemantics: RangeSemantics;
  readonly numberOfMonths: number;
  readonly fixedWeeks: boolean;
  readonly showOutsideDays: boolean;
  readonly selectOutsideDays: boolean;
  readonly showWeekNumbers: boolean;
  readonly allowReverseRange: boolean;
  readonly toggleOnReselect: boolean;
  readonly resetOnComplete: boolean;
  readonly autoAdvance: boolean;
  readonly restrictNavigation: boolean;
  /** Navigation reach in years either side of the visible month — never a constraint. */
  readonly yearRange: { past: number; future: number };
  readonly formatters: Formatters;
  readonly labels: Labels;
  readonly constraints: ResolvedConstraints;
  readonly presets: readonly DatePreset[];
  readonly presetShortcuts: readonly string[];
  readonly adapter: ValueAdapter<unknown>;
  readonly controlledValue: boolean;
  readonly controlledMonth: boolean;
}

interface Previous {
  readonly options: EngineOptions;
  readonly settings: ResolvedSettings;
}

/** A remembered `validation` together with everything it was computed from. */
interface Verdict {
  readonly value: SelectionValue;
  readonly constraints: ResolvedConstraints;
  readonly activeField: ActiveField;
  readonly anchor: PlainDate | null;
  readonly validation: CalendarSnapshot['validation'];
}

interface PickOptions {
  field?: ActiveField;
  reason?: ChangeReason;
  /** Force a fresh range even when `resetOnComplete` is off (text input redraws). */
  restart?: boolean;
}

/** A value that a controlled host was told about. */
interface ReportedValue {
  value: SelectionValue;
  /** The default times in it. The picker holds them once the host passes the value back. */
  defaults: SelectionValue['times'];
  /** The change brought a time of its own, which the host may refuse. */
  bringsTimes: boolean;
}

interface ApplyValueMeta {
  reason: ChangeReason;
  preset?: DatePreset;
  date?: PlainDate;
  /** Move the view to the value's start instead of only scrolling it into sight. */
  jumpToStart?: boolean;
  /** The default times that were added to the value. */
  defaults?: SelectionValue['times'];
  /** The value came with times, before the held and the default ones were added. */
  bringsTimes?: boolean;
}

/**
 * A field of a `PickOptions` or an `ApplyValueMeta` object. Both are built in this
 * file with only the keys a call needs. A plain read of a missing key would be
 * answered by whatever a polluted `Object.prototype` holds.
 */
function ownOption<T extends object, K extends keyof T & string>(
  source: T | undefined,
  key: K,
): T[K] | undefined {
  return source && !fromObjectPrototype(source, key) ? source[key] : undefined;
}

const isRangeMode = (mode: SelectionMode): boolean => RANGE_MODES.has(mode);

function firstDateOf(value: SelectionValue): PlainDate | null {
  return value.range.start ?? value.dates[0] ?? value.range.end ?? null;
}

function optionsDiffer(
  a: EngineOptions,
  b: EngineOptions,
  keys: readonly (keyof EngineOptions)[],
): boolean {
  for (const key of keys) {
    if (a[key] !== b[key]) return true;
  }
  return false;
}

/** The snapshot form of a verdict. `null` is the answer of a check that found nothing wrong. */
function toValidation(evaluation: DayEvaluation | null): CalendarSnapshot['validation'] {
  if (!evaluation || evaluation.selectable) return VALID;
  return Object.freeze({ valid: false, reason: evaluation.reason, message: evaluation.message });
}

function positiveCount(value: number | undefined, fallback: number): number {
  const count = Math.trunc(Number(value));
  return Number.isFinite(count) && count > 0 ? count : fallback;
}

/**
 * Overflow guard for the count arithmetic, in months: the whole formattable
 * span (`MIN_YEAR`..`MAX_YEAR` from intl). This only keeps `count * step`
 * finite and precise — the landing spot is decided by `clampYear` in
 * `nextMonth`/`previousMonth`, which pulls an over-reaching target onto the
 * first or last formattable month instead of letting `readDate` reject it
 * (which would silently do nothing).
 */
const MAX_NAVIGATION_MONTHS = (MAX_YEAR - MIN_YEAR + 1) * 12;

/**
 * Coerce host input to a date the engine may store: `toPlainDate` settles the
 * shape, `clampYear` the reach. Every date that enters through an option or an
 * action goes through here, so nothing downstream can meet an unformattable year.
 *
 * The result is frozen. Snapshots, callbacks and `getValue` hand stored dates out
 * by reference, and a write to one would change engine state without a notice.
 * `toPlainDate` always builds a new object, so no host object is ever frozen.
 */
function readDate(input: DateInput): PlainDate | null {
  const date = toPlainDate(input);
  return date ? Object.freeze(clampYear(date)) : null;
}

/**
 * A frozen copy of a time. A host object is neither stored nor frozen, so the host stays
 * free to reuse or change it.
 */
function sealTime(time: PlainTime | null): PlainTime | null {
  if (!time) return null;
  const { hour, minute, second } = completeTime(time);
  return Object.freeze({ hour, minute, second });
}

/**
 * Freeze a selection all the way down, in place. The engine hands its stored
 * value out by reference (snapshot, `onChange`, preset and constraint contexts,
 * `getValue`), so a host that sorts `dates` or edits a date would otherwise
 * change the selection behind the engine's back. Freezing costs nothing per
 * snapshot and keeps `snapshot.value` the same object between changes.
 *
 * Every object reached here was built by the library: the containers by the
 * reducers and normalizers, the dates by `toPlainDate` and date arithmetic.
 */
function sealValue(value: SelectionValue): SelectionValue {
  // The outer object is frozen last, so a frozen one is already sealed throughout.
  if (Object.isFrozen(value)) return value;
  for (const date of value.dates) Object.freeze(date);
  Object.freeze(value.dates);
  Object.freeze(value.range.start);
  Object.freeze(value.range.end);
  Object.freeze(value.range);
  // A `times` that a polluted prototype answers for was not built here, so it
  // is not rewritten or frozen.
  const times = ownTimes(value);
  if (times && !Object.isFrozen(times)) {
    times.start = sealTime(times.start);
    times.end = sealTime(times.end);
    Object.freeze(times);
  }
  return Object.freeze(value);
}

/** {@link readDate} for a whole selection. Returns the input by reference when nothing moved. */
function boundValue(value: SelectionValue): SelectionValue {
  let dates: PlainDate[] | null = null;
  let index = 0;
  for (const date of value.dates) {
    const bounded = clampYear(date);
    if (bounded !== date && dates === null) dates = value.dates.slice(0, index);
    if (dates !== null) dates.push(bounded);
    index += 1;
  }
  const start = value.range.start ? clampYear(value.range.start) : null;
  const end = value.range.end ? clampYear(value.range.end) : null;
  if (dates === null && start === value.range.start && end === value.range.end) return value;
  return { ...value, dates: dates ?? value.dates, range: { start, end } };
}

function normalizeBounded(input: ValueInput, mode: SelectionMode): SelectionValue {
  const value = normalizeValueInput(input, mode);
  const bounded = boundValue(value);
  // Clamping can fold two absurd dates onto one day; a second pass re-sorts and de-duplicates.
  return sealValue(bounded === value ? value : normalizeValueInput(bounded, mode));
}

/** The most reported values that wait for a controlled host, which may refuse them all. */
const MAX_REPORTED = 8;

/** `value` with `times`, unless it carries times of its own. */
function withHeldTimes(value: SelectionValue, times: SelectionValue['times']): SelectionValue {
  return times && !ownTimes(value) ? sealValue(withTimes(value, times)) : value;
}

/**
 * Whether the value of a host is `known`. A host that stores only the dates passes no
 * times, so a value without times is compared by its dates.
 */
function isPassedBack(value: SelectionValue, known: SelectionValue): boolean {
  if (!ownTimes(value)) return sameDates(value, known);
  return ownTimes(known) !== undefined && selectionEquals(value, known);
}

/** `value` with the times of `times` for each end that has none. */
function withMissingTimes(value: SelectionValue, times: SelectionValue['times']): SelectionValue {
  if (!times) return value;
  const own = ownTimes(value);
  const start = own?.start ?? times.start;
  const end = own?.end ?? times.end;
  const unchanged = start === (own?.start ?? null) && end === (own?.end ?? null);
  return unchanged ? value : sealValue(withTimes(value, { start, end }));
}

/** `times` without the ends that `taken` has. */
function withoutTimes(
  times: SelectionValue['times'],
  taken: SelectionValue['times'],
): SelectionValue['times'] {
  if (!times || !taken) return times;
  const start = taken.start ? null : times.start;
  const end = taken.end ? null : times.end;
  return start || end ? { start, end } : undefined;
}

function resolveFirstDayOfWeek(option: EngineOptions['firstDayOfWeek'], locale: string): number {
  if (option === undefined || option === 'locale') return localeFirstDayOfWeek(locale);
  const day = Math.trunc(Number(option));
  return Number.isFinite(day) ? ((day % 7) + 7) % 7 : localeFirstDayOfWeek(locale);
}

/* -------------------------------------------------------------------------- */
/*                                   Engine                                   */
/* -------------------------------------------------------------------------- */

export class DatePickerEngine implements DatePickerEngineApi {
  private options: EngineOptions;
  private settings: ResolvedSettings;
  private state: EngineState;
  private snapshot: CalendarSnapshot | null = null;
  /** The last verdict on a long date list, kept by `validate` until what it read changes. */
  private verdict: Verdict | null = null;
  private readonly listeners = new Set<() => void>();
  private destroyed = false;

  constructor(options: EngineOptions = {}) {
    // The options live on an object with no prototype. An option the host never
    // set then reads as `undefined`, not as a value some other script left on
    // `Object.prototype`. Every read below goes through this copy, never through
    // the raw argument, which also makes a `null` argument mean "no options".
    const o = Object.assign(Object.create(null) as EngineOptions, options);
    this.options = o;
    this.settings = this.buildSettings(o, null);

    const settings = this.settings;
    const initial = o.value !== undefined ? o.value : (o.defaultValue ?? null);
    const value = normalizeBounded(initial ?? null, settings.mode);
    const pending = isRangeMode(settings.mode) && !!value.range.start && !value.range.end;
    const selected = firstDateOf(value);
    const view = readDate(o.month) ?? readDate(o.defaultMonth) ?? selected ?? settings.today;

    this.state = {
      value,
      focusedDate: clampDate(
        selected ?? settings.today,
        settings.constraints.minDate,
        settings.constraints.maxDate,
      ),
      hoveredDate: null,
      previewRange: null,
      viewMonth: this.clampMonth(startOfMonth(view)),
      view: 'day',
      activeField: pending ? 'end' : 'start',
      anchor: pending ? value.range.start : null,
      times: ownTimes(value),
      reported: [],
      hostKeepsTimes: settings.controlledValue && ownTimes(value) !== undefined,
      announcement: '',
    };
    this.state.previewRange = this.buildPreview();
  }

  /* ------------------------------ subscription ----------------------------- */

  /**
   * The same object comes back until something actually changes — React bails out
   * of a re-render on reference equality, and re-renders forever without it.
   */
  getSnapshot(): CalendarSnapshot {
    const cached = this.snapshot;
    if (cached) return cached;

    const s = this.settings;
    const st = this.state;
    const ctx = this.constraintContext();
    const { minDate, maxDate } = s.constraints;

    // Adjacent months share their outside days, so a tiny memo saves a second pass
    // over every seam day (and over any user `isDateUnavailable`).
    const evaluations = new Map<number, DayEvaluation>();
    const evaluate = (date: PlainDate): DayEvaluation => {
      const key = toEpochDay(date);
      const hit = evaluations.get(key);
      if (hit) return hit;
      const result = evaluateDate(date, s.constraints, ctx);
      evaluations.set(key, result);
      return result;
    };

    const months = buildMonths({
      viewMonth: st.viewMonth,
      numberOfMonths: s.numberOfMonths,
      locale: s.locale,
      firstDayOfWeek: s.firstDayOfWeek,
      weekendDays: s.weekendDays,
      fixedWeeks: s.fixedWeeks,
      showOutsideDays: s.showOutsideDays,
      showWeekNumbers: s.showWeekNumbers,
      formatters: s.formatters,
      today: s.today,
      mode: s.mode,
      value: st.value,
      previewRange: st.previewRange,
      focusedDate: st.focusedDate,
      hoveredDate: st.hoveredDate,
      evaluate,
      dayMeta: typeof this.options.dayMeta === 'function' ? this.options.dayMeta : undefined,
      labels: s.labels,
    });

    const value = st.value;
    const rangeLike = isRangeMode(s.mode);
    const isEmpty = isSelectionEmpty(value);
    const duration = selectionDuration(value, s.mode, s.rangeSemantics);
    const startDate = rangeLike ? value.range.start : (value.dates[0] ?? null);
    const endDate = rangeLike
      ? value.range.end
      : value.dates.length > 1
        ? (value.dates[value.dates.length - 1] ?? null)
        : null;

    const snapshot: CalendarSnapshot = {
      mode: s.mode,
      view: st.view,
      // `getSnapshot` re-runs on every hover; the day level pays nothing for zoom.
      zoom:
        st.view === 'day'
          ? EMPTY_ZOOM
          : buildZoom({
              level: st.view,
              viewMonth: st.viewMonth,
              today: s.today,
              value: st.value,
              mode: s.mode,
              minDate,
              maxDate,
              locale: s.locale,
              formatters: s.formatters,
            }),
      locale: s.locale,
      direction: s.direction,
      today: s.today,
      months,
      weekdays: buildWeekdays(s.locale, s.firstDayOfWeek, s.weekendDays),
      value,
      focusedDate: st.focusedDate,
      hoveredDate: st.hoveredDate,
      activeField: st.activeField,
      anchor: st.anchor,
      isSelecting: st.anchor !== null,
      isComplete: isSelectionComplete(value, s.mode, s.constraints.minSelections),
      isEmpty,
      duration,
      durationLabel:
        duration > 0 && s.mode !== 'single'
          ? s.formatters.duration(duration, rangeLike ? s.rangeSemantics : 'days', s.locale)
          : '',
      summary: s.formatters.summary(value, s.locale, s.rangeSemantics),
      startLabel: startDate ? s.formatters.fieldDate(startDate, s.locale) : s.labels.emptyValue,
      endLabel: endDate
        ? s.formatters.fieldDate(endDate, s.locale)
        : rangeLike
          ? s.labels.emptyValue
          : '',
      canGoPrevious: this.canGoPrevious(),
      canGoNext: this.canGoNext(),
      canClear: !isEmpty,
      presets: resolvePresets(s.presets, this.presetContext(), value, s.locale),
      years: buildYearOptions(st.viewMonth, minDate, maxDate, s.locale, s.formatters, s.yearRange),
      monthOptions: buildMonthOptions(st.viewMonth, minDate, maxDate, s.locale, s.formatters),
      labels: s.labels,
      validation: this.validate(ctx),
      announcement: st.announcement,
    };

    this.snapshot = snapshot;
    return snapshot;
  }

  subscribe(listener: () => void): () => void {
    if (this.destroyed || typeof listener !== 'function') return NOOP;
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /* -------------------------------- options -------------------------------- */

  /**
   * Merge new options in. Only the sub-resolvers whose inputs changed run again,
   * so a parent re-render that passes the same `disabledDates` array does not
   * rebuild the constraint predicates. Nothing is emitted when nothing changed.
   */
  setOptions(options: Partial<EngineOptions>): void {
    if (this.destroyed || !options) return;

    const previousOptions = this.options;
    const keys = Object.keys(options) as (keyof EngineOptions)[];
    let changed = false;
    for (const key of keys) {
      if (previousOptions[key] !== options[key]) {
        changed = true;
        break;
      }
    }
    if (!changed) return;

    const previousSettings = this.settings;
    // Resolve first, store after. If resolving throws, the engine keeps its old
    // options and its old settings, which still agree with each other. Storing
    // the options first left it reporting options it was not enforcing.
    const nextOptions = Object.assign(
      Object.create(null) as EngineOptions,
      previousOptions,
      options,
    );
    const nextSettings = this.buildSettings(nextOptions, {
      options: previousOptions,
      settings: previousSettings,
    });
    this.options = nextOptions;
    this.settings = nextSettings;

    const s = this.settings;
    const modeChanged = previousSettings.mode !== s.mode;
    const valueChanged = previousOptions.value !== this.options.value;

    if (s.controlledValue && (valueChanged || modeChanged)) {
      this.takeHostValue();
      this.syncPending();
    } else if (modeChanged) {
      this.state.value = normalizeBounded(this.state.value, s.mode);
      this.syncPending();
    }
    if (!s.controlledValue && this.state.reported.length > 0) {
      // The host gave the value up, so no answer comes any more.
      this.state.reported = [];
      this.state.times = ownTimes(this.state.value);
    }

    if (s.controlledMonth) {
      const month = readDate(this.options.month);
      if (month) this.state.viewMonth = startOfMonth(month);
    }
    this.state.viewMonth = this.clampMonth(this.state.viewMonth);
    this.state.focusedDate = clampDate(
      this.state.focusedDate,
      s.constraints.minDate,
      s.constraints.maxDate,
    );
    this.state.previewRange = this.buildPreview();

    this.markDirty();
    this.notify();
  }

  getOptions(): Required<Pick<EngineOptions, 'mode'>> & EngineOptions {
    return { ...this.options, mode: this.settings.mode };
  }

  /* ------------------------------- selection ------------------------------- */

  /**
   * Select a date, subject to every constraint. A rejected pick leaves the state
   * untouched and reports through `onInvalidSelection` — never silently.
   */
  select(date: DateInput, opts?: { field?: ActiveField }): void {
    const target = readDate(date);
    if (!target || this.destroyed) return;
    // A click on a greyed-out neighbouring-month day is ignored when the host
    // opted out of it; keyboard and programmatic picks pull the view instead.
    if (!this.settings.selectOutsideDays && !this.isVisibleMonthDay(target)) return;
    this.pick(target, opts?.field ? { field: opts.field } : undefined);
  }

  hover(date: DateInput | null): void {
    if (this.destroyed) return;
    const next = date == null ? null : readDate(date);
    const current = this.state.hoveredDate;
    if (next === null ? current === null : current !== null && isSameDay(next, current)) return;

    this.state.hoveredDate = next;
    this.state.previewRange = this.buildPreview();
    this.markDirty();
    this.notify();
    this.invoke('onHoverChange', this.options.onHoverChange, next);
  }

  /**
   * Move the roving-tabindex focus. Focus may land on a disabled day — that is the
   * documented ARIA grid behaviour; it just cannot be selected.
   */
  focusDate(date: DateInput, opts?: { scrollIntoView?: boolean }): void {
    const target = readDate(date);
    if (!target || this.destroyed) return;

    const s = this.settings;
    const next = clampDate(target, s.constraints.minDate, s.constraints.maxDate);
    const scroll = opts?.scrollIntoView !== false;
    if (isSameDay(next, this.state.focusedDate) && (!scroll || this.isVisibleMonthDay(next)))
      return;

    this.state.focusedDate = next;
    if (scroll) this.ensureVisible(next);
    this.state.previewRange = this.buildPreview();
    this.markDirty();
    this.notify();
    this.invoke('onFocusChange', this.options.onFocusChange, next);
  }

  moveFocus(step: FocusStep): void {
    if (this.destroyed) return;
    this.focusDate(applyFocusStep(this.state.focusedDate, step, this.settings.firstDayOfWeek), {
      scrollIntoView: true,
    });
  }

  clear(): void {
    if (this.destroyed) return;
    const s = this.settings;
    if (isSelectionEmpty(this.state.value) && this.state.anchor === null) return;

    const next = sealValue(emptySelection());
    this.store(next);
    this.state.anchor = null;
    this.state.activeField = 'start';
    this.state.hoveredDate = null;
    this.state.previewRange = null;
    this.state.announcement = s.labels.announceCleared;
    this.markDirty();
    this.notify();

    this.emitChange(next, { reason: 'clear', mode: s.mode, isComplete: false, duration: 0 });
  }

  setValue(value: ValueInput, reason: ChangeReason = 'controlled'): void {
    if (this.destroyed) return;
    const own = normalizeBounded(value, this.settings.mode);
    // An empty value drops the times, as `clear` does.
    const next = isSelectionEmpty(own) ? own : withHeldTimes(own, this.state.times);
    this.applyValue(next, { reason, bringsTimes: ownTimes(own) !== undefined });
  }

  /** The selection in the host's own date type, shaped by the current mode. */
  getValue<T = SelectionValue>(): T {
    return toExternalValue(this.state.value, this.settings.mode, this.settings.adapter) as T;
  }

  /* -------------------------------- presets -------------------------------- */

  applyPreset(presetId: string): void {
    if (this.destroyed) return;
    const s = this.settings;
    let preset: DatePreset | undefined;
    for (const candidate of s.presets) {
      if (candidate.id === presetId) {
        preset = candidate;
        break;
      }
    }
    if (!preset) return;

    let produced: SelectionValue | null;
    try {
      produced = normalizePresetResult(preset.getValue(this.presetContext()), s.mode);
    } catch (error) {
      // A preset that only throws when applied would otherwise fail silently.
      reportHostError(`presets[${preset.id}].getValue`, error);
      produced = null;
    }
    if (!produced) return;

    // The ends of a preset range are put to the host rule by role, as the verdict
    // on the stored range puts them. The field that happens to be active when the
    // chip is pressed says nothing about a range that arrives whole.
    const clamped = clampSelectionByRole(produced, s.constraints, this.constraintContext());
    if (!clamped) return;

    // A time that the host may still refuse is left out. The one on screen counts.
    const { value, times, reported } = this.state;
    const held = reported[reported.length - 1]?.bringsTimes ? ownTimes(value) : times;
    const chosen = withMissingTimes(clamped, held);
    const defaults = this.defaultTimesFor(chosen);

    const applied = preset;
    const next = sealValue(withMissingTimes(chosen, defaults));
    const meta: ApplyValueMeta = {
      reason: 'preset',
      preset: applied,
      jumpToStart: true,
      defaults,
      bringsTimes: ownTimes(clamped) !== undefined,
    };
    this.applyValue(next, meta, () => {
      this.invoke('onPresetApply', this.options.onPresetApply, applied, next);
    });
  }

  /* ------------------------------- navigation ------------------------------ */

  setActiveField(field: ActiveField): void {
    if (this.destroyed || (field !== 'start' && field !== 'end')) return;
    if (this.state.activeField === field) return;
    this.state.activeField = field;
    this.state.previewRange = this.buildPreview();
    this.markDirty();
    this.notify();
  }

  setView(view: CalendarView): void {
    if (this.destroyed || this.state.view === view || !ZOOM_ORDER.includes(view)) return;
    this.state.view = view;
    this.markDirty();
    this.notify();
  }

  /** Step out one level. `decade` is the outermost screen, so it stays put. */
  zoomOut(): void {
    if (this.destroyed) return;
    const next = ZOOM_ORDER[zoomIndex(this.state.view) + 1];
    if (next) this.setView(next);
  }

  /**
   * Step into `date` one level. Moving the view and changing the level are one
   * transition, so listeners see a single notification rather than an intermediate
   * state where the old level is showing the new month.
   */
  zoomIn(date?: DateInput): void {
    if (this.destroyed) return;
    // `day` is the innermost level, so index 0 walks off the front and stops here.
    const next = ZOOM_ORDER[zoomIndex(this.state.view) - 1];
    if (!next) return;

    const target = date === undefined ? null : readDate(date);
    if (target) this.applyViewMonth(target);
    this.state.view = next;
    this.markDirty();
    this.notify();
  }

  goToMonth(date: DateInput): void {
    const target = readDate(date);
    if (!target || this.destroyed) return;
    if (!this.applyViewMonth(target)) return;
    this.markDirty();
    this.notify();
  }

  nextMonth(count = 1): void {
    // Clamp before `goToMonth`: a target past the representable range would
    // otherwise be nulled by `readDate` and the call would be a silent no-op.
    this.goToMonth(clampYear(addMonths(this.state.viewMonth, this.navigationMonths(count))));
  }

  previousMonth(count = 1): void {
    this.goToMonth(clampYear(addMonths(this.state.viewMonth, -this.navigationMonths(count))));
  }

  /** Months one `nextMonth(count)` covers at the current zoom level, capped so the view stays representable. */
  private navigationMonths(count: number): number {
    return Math.min(positiveCount(count, 1) * this.viewStep(), MAX_NAVIGATION_MONTHS);
  }

  goToToday(): void {
    if (this.destroyed) return;
    const s = this.settings;
    const target = clampDate(s.today, s.constraints.minDate, s.constraints.maxDate);
    const moved = this.applyViewMonth(target);
    const refocused = !isSameDay(target, this.state.focusedDate);
    const zoomed = this.state.view !== 'day';
    if (!moved && !refocused && !zoomed) return;

    this.state.view = 'day';
    this.state.focusedDate = target;
    this.state.previewRange = this.buildPreview();
    this.markDirty();
    this.notify();
    if (refocused) this.invoke('onFocusChange', this.options.onFocusChange, target);
  }

  /* ---------------------------------- time --------------------------------- */

  setTime(field: ActiveField, time: PlainTime | null): void {
    if (this.destroyed) return;
    const s = this.settings;
    const bounded = time ? boundTime(time, this.options.time) : null;
    const current = ownTimes(this.state.value) ?? { start: null, end: null };
    const times =
      field === 'end'
        ? { start: current.start, end: bounded }
        : { start: bounded, end: current.end };

    const next = sealValue(withTimes(this.state.value, times));
    this.store(next, undefined, true);
    this.markDirty();
    this.notify();

    this.emitChange(next, {
      reason: 'time',
      mode: s.mode,
      isComplete: isSelectionComplete(next, s.mode, s.constraints.minSelections),
      duration: selectionDuration(next, s.mode, s.rangeSemantics),
    });
  }

  /* --------------------------------- input --------------------------------- */

  /**
   * Parse free text and route it through the normal selection path, so typed
   * dates obey exactly the same constraints as clicked ones.
   *
   * In a unit mode the first date in the text is the one that is picked, so that
   * day has to be available.
   */
  parseInput(text: string, field?: ActiveField): boolean {
    if (this.destroyed || typeof text !== 'string' || text.trim() === '') return false;
    const s = this.settings;
    const options: ParseOptions = {
      locale: s.locale,
      today: s.today,
      firstDayOfWeek: s.firstDayOfWeek,
      preferFuture: true,
    };

    // Parser output is re-read like any other host input: text is a boundary too.
    if (isRangeMode(s.mode) && !field) {
      const range = parseRangeString(text, options);
      const start = range?.start ? readDate(range.start) : null;
      if (!start) return false;
      if (!this.pick(start, { reason: 'input', field: 'start', restart: true })) return false;
      const end = range?.end ? readDate(range.end) : null;
      if (!end) return true;
      // One pick selects a whole week, month, quarter or year. An end that lies in the
      // unit the start has just selected adds nothing, so it is not picked. The rules
      // may refuse that day, and the unit is selected already.
      if (this.inSelectedUnit(end)) return true;
      return this.pick(end, { reason: 'input' });
    }

    const date = readDate(parseDateString(text, options));
    if (!date) return false;
    return this.pick(date, field ? { reason: 'input', field } : { reason: 'input' });
  }

  handleKeyDown(event: KeyboardLike): boolean {
    if (this.destroyed || !event) return false;
    if (this.state.view !== 'day') return this.handleZoomKeyDown(event);

    const s = this.settings;
    const intent = resolveKeyboardIntent(event, {
      rtl: s.direction === 'rtl',
      presetShortcuts: s.presetShortcuts,
    });
    if (!intent) return false;

    switch (intent.type) {
      case 'move':
        this.moveFocus(intent.step);
        break;
      case 'select':
        this.pick(this.state.focusedDate);
        break;
      case 'clear':
        this.clear();
        break;
      case 'today':
        this.goToToday();
        break;
      case 'preset': {
        const preset = this.presetForShortcut(intent.shortcut);
        if (!preset) return false;
        this.applyPreset(preset.id);
        break;
      }
      case 'close':
        // The core has no open/closed state; bindings act on the `true` return.
        break;
      default:
        return false;
    }

    event.preventDefault?.();
    return true;
  }

  /**
   * Keyboard inside a zoomed-out grid. `viewMonth` *is* the focus here — it is what
   * gives a cell `tabIndex: 0` — so moving focus is moving the view, and stepping
   * past an edge pages to the next aligned screen for free.
   */
  private handleZoomKeyDown(event: KeyboardLike): boolean {
    if (event.ctrlKey === true || event.metaKey === true || event.altKey === true) return false;

    const rtl = this.settings.direction === 'rtl';
    let cells: number;

    switch (event.key) {
      case 'ArrowLeft':
        cells = rtl ? 1 : -1;
        break;
      case 'ArrowRight':
        cells = rtl ? -1 : 1;
        break;
      case 'ArrowUp':
        cells = -ZOOM_COLUMNS;
        break;
      case 'ArrowDown':
        cells = ZOOM_COLUMNS;
        break;
      case 'PageUp':
        this.previousMonth(1);
        event.preventDefault?.();
        return true;
      case 'PageDown':
        this.nextMonth(1);
        event.preventDefault?.();
        return true;
      case 'Enter':
      case ' ':
      case 'Spacebar':
        this.zoomIn();
        event.preventDefault?.();
        return true;
      case 'Escape':
      case 'Esc':
        // Handled either way: Escape must never close the picker above `day`.
        this.zoomOut();
        event.preventDefault?.();
        return true;
      default:
        return false;
    }

    // One cell is `block` years wide, which is `block` months at the level below.
    this.goToMonth(addMonths(this.state.viewMonth, cells * VIEW_BLOCK_YEARS[this.state.view]));
    event.preventDefault?.();
    return true;
  }

  /** Drop every listener and cache. The engine is inert afterwards. */
  destroy(): void {
    this.destroyed = true;
    this.listeners.clear();
    this.snapshot = null;
    this.verdict = null;
    this.state.previewRange = null;
    this.state.hoveredDate = null;
  }

  /* -------------------------------------------------------------------------- */
  /*                                  internals                                 */
  /* -------------------------------------------------------------------------- */

  private markDirty(): void {
    this.snapshot = null;
  }

  /**
   * Copy the set first: a listener is allowed to unsubscribe while being notified.
   * One listener throwing must not starve the ones queued after it.
   */
  private notify(): void {
    if (this.listeners.size === 0) return;
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (error) {
        reportHostError('subscribe listener', error);
      }
    }
  }

  private emitChange(value: SelectionValue, meta: ChangeMeta): void {
    this.invoke('onChange', this.options.onChange, value, meta);
    if (meta.isComplete) this.invoke('onComplete', this.options.onComplete, value, meta);
  }

  /**
   * Run one host `on*` callback. State is committed before any callback fires,
   * so a throw cannot corrupt anything — it is reported and the call that
   * triggered it returns normally, exactly as it does for a `subscribe` listener.
   */
  private invoke<A extends unknown[]>(
    name: string,
    callback: ((...args: A) => void) | undefined,
    ...args: A
  ): void {
    if (typeof callback !== 'function') return;
    try {
      callback(...args);
    } catch (error) {
      reportHostError(`options.${name}`, error);
    }
  }

  private constraintContext(): ConstraintContext {
    return {
      mode: this.settings.mode,
      today: this.settings.today,
      value: this.state.value,
      activeField: this.state.activeField,
      anchor: this.state.anchor,
    };
  }

  private presetContext(): PresetContext {
    const s = this.settings;
    const ctx = this.constraintContext();
    return {
      today: s.today,
      mode: s.mode,
      value: this.state.value,
      anchor: this.state.anchor,
      focusedDate: this.state.focusedDate,
      firstDayOfWeek: s.firstDayOfWeek,
      rangeSemantics: s.rangeSemantics,
      clamp: (value) => clampSelectionByRole(value, s.constraints, ctx),
    };
  }

  /**
   * Verdict on the stored selection, whichever way it arrived. A value the host
   * supplies (`value`, `defaultValue`, `setValue`) skips the checks a pick goes
   * through, so this is where a disabled date or an over-long list is reported.
   *
   * A snapshot is rebuilt on every hover. A date list can be long, so in
   * `multiple` mode a list of more than `MAX_DATES_JUDGED_EACH_REBUILD` dates
   * keeps its verdict until the list, the constraints or the pick context
   * change. A host rule whose answer changes is heard for such a list only
   * then. A shorter list and every other selection are judged on each rebuild.
   *
   * In `range` mode the host rule is asked about each end of a complete range in
   * its own role. The context passed here names the next pick, and after a range
   * is complete that is a start again. See `evaluateSelection`.
   */
  private validate(ctx: ConstraintContext): CalendarSnapshot['validation'] {
    const constraints = this.settings.constraints;
    if (ctx.mode !== 'multiple' || ctx.value.dates.length <= MAX_DATES_JUDGED_EACH_REBUILD) {
      return toValidation(evaluateSelection(ctx.value, constraints, ctx));
    }

    const kept = this.verdict;
    if (
      kept !== null &&
      kept.value === ctx.value &&
      kept.constraints === constraints &&
      kept.activeField === ctx.activeField &&
      kept.anchor === ctx.anchor
    ) {
      return kept.validation;
    }
    const validation = toValidation(evaluateSelection(ctx.value, constraints, ctx));
    this.verdict = {
      value: ctx.value,
      constraints,
      activeField: ctx.activeField,
      anchor: ctx.anchor,
      validation,
    };
    return validation;
  }

  private presetForShortcut(shortcut: string): DatePreset | undefined {
    const wanted = shortcut.toLowerCase();
    for (const preset of this.settings.presets) {
      if (ownShortcut(preset)?.toLowerCase() === wanted) return preset;
    }
    return undefined;
  }

  /** True in a unit mode when `date` lies in the week, month, quarter or year that is selected. */
  private inSelectedUnit(date: PlainDate): boolean {
    const s = this.settings;
    if (!UNIT_MODES.has(s.mode)) return false;
    const unit = unitRangeFor(date, s.mode, s.firstDayOfWeek);
    const { start, end } = this.state.value.range;
    return isSameDay(start, unit.start) && isSameDay(end, unit.end);
  }

  /**
   * The one path every selection goes through: evaluate → reduce → commit.
   * Returns whether the pick was accepted.
   */
  private pick(date: PlainDate, opts?: PickOptions): boolean {
    const s = this.settings;
    const st = this.state;

    // The field and anchor this pick asks for stay in locals until the pick is
    // accepted. Writing them to state first meant a refused pick still moved the
    // active field or dropped the anchor, and the next end pick was then judged
    // without the span rules.
    const wanted = ownOption(opts, 'field');
    const named = wanted === 'start' || wanted === 'end';
    const field = named ? wanted : st.activeField;
    const anchor = field === 'start' && field !== st.activeField ? null : st.anchor;
    // The reducer closes a range from the stored start when no anchor is pending,
    // so the span rules are checked against that same day.
    const openStart = s.mode === 'range' && field === 'end' && !st.value.range.end;
    const spanAnchor = anchor ?? (openStart ? st.value.range.start : null);

    const evaluation = evaluateDate(date, s.constraints, {
      ...this.constraintContext(),
      activeField: field,
      anchor: spanAnchor,
    });
    if (!evaluation.selectable) {
      this.invoke('onInvalidSelection', this.options.onInvalidSelection, date, evaluation);
      return false;
    }

    const restart = ownOption(opts, 'restart') === true;
    const reset = restart || s.resetOnComplete;
    // Typed text says which date is wanted. Naming the date that is already selected
    // must not clear it. In `multiple` mode a typed date still toggles, as a click does.
    const typed = ownOption(opts, 'reason') === 'input' && s.mode !== 'multiple';
    // Text for one end of a complete range that names the day this end already has
    // changes nothing. A range that is typed whole starts over.
    const { start: storedStart, end: storedEnd } = st.value.range;
    if (typed && named && !restart && s.mode === 'range' && storedStart && storedEnd) {
      if (isSameDay(date, field === 'end' ? storedEnd : storedStart)) return true;
    }
    const reduce = (resetOnComplete: boolean): SelectionResult =>
      applySelection({
        mode: s.mode,
        value: st.value,
        date,
        activeField: field,
        anchor,
        firstDayOfWeek: s.firstDayOfWeek,
        options: {
          allowReverseRange: s.allowReverseRange,
          toggleOnReselect: s.toggleOnReselect && !typed,
          resetOnComplete,
          autoAdvance: s.autoAdvance,
          maxSelections: s.constraints.maxSelections,
          minSelections: s.constraints.minSelections,
          rollingSelection: s.constraints.rollingSelection,
          rangeSemantics: s.rangeSemantics,
        },
      });
    let result = reduce(reset);

    // The check above judged one day, and it reads the span rules only while an
    // end pick is pending. A pick can also close or reshape a range without one
    // (`autoAdvance` off, or an edge moved with `resetOnComplete` off), so the
    // range the reducer produced answers to the span rules before it is stored.
    if (s.mode === 'range' && result.changed) {
      const span = evaluateRangeSpan(result.value.range, s.constraints);
      if (span) {
        // A plain pick on a complete range with `resetOnComplete` off moves an edge.
        // When the moved edge breaks a span rule, the pick starts a new range on
        // that day, as it does with `resetOnComplete` on. A refusal would leave no
        // click that moves a range past a blocked day. The day is asked about again
        // as a start, because that is what it becomes. A pick that names a field
        // and a pick that closes a range are refused.
        const movesEdge = !reset && !named && !!st.value.range.start && !!st.value.range.end;
        const refusal = movesEdge
          ? evaluateDate(date, s.constraints, {
              ...this.constraintContext(),
              activeField: 'start',
              anchor: null,
            })
          : span;
        if (!movesEdge || !refusal.selectable) {
          this.invoke('onInvalidSelection', this.options.onInvalidSelection, date, refusal);
          return false;
        }
        result = reduce(true);
      }
    }

    // A click on the date that is already selected changes nothing, so it adds no time.
    // Neither does a click that takes a date out, because it picks none.
    const defaults = result.reason === 'deselect' ? undefined : this.defaultTimesFor(result.value);
    const value = result.changed
      ? sealValue(withMissingTimes(result.value, defaults))
      : result.value;

    // Selection always happens in the day grid, so a pick lands the user back on it.
    this.state.view = 'day';
    this.state.activeField = result.activeField;
    this.state.anchor = result.anchor;
    this.state.focusedDate = date;
    if (result.changed) this.store(value, defaults);
    this.ensureVisible(date);
    this.state.previewRange = this.buildPreview();
    this.state.announcement = this.describe(value);
    this.markDirty();
    this.notify();

    if (result.changed) {
      this.emitChange(value, {
        reason: ownOption(opts, 'reason') ?? result.reason,
        mode: s.mode,
        isComplete: result.isComplete,
        date,
        duration: selectionDuration(value, s.mode, s.rangeSemantics),
      });
    }
    return true;
  }

  /** Commit a whole value at once (presets, `setValue`, parsed ranges). */
  private applyValue(input: SelectionValue, meta: ApplyValueMeta, beforeEmit?: () => void): void {
    const s = this.settings;
    const next = sealValue(input);
    const pending = isRangeMode(s.mode) && !!next.range.start && !next.range.end;

    this.store(next, ownOption(meta, 'defaults'), ownOption(meta, 'bringsTimes'));
    this.state.view = 'day';
    this.state.anchor = pending ? next.range.start : null;
    this.state.activeField = pending ? 'end' : 'start';

    const focus = firstDateOf(next);
    if (focus) {
      this.state.focusedDate = clampDate(focus, s.constraints.minDate, s.constraints.maxDate);
      if (ownOption(meta, 'jumpToStart')) this.applyViewMonth(focus);
      else this.ensureVisible(focus);
    }
    this.state.previewRange = this.buildPreview();
    this.state.announcement = this.describe(next);
    this.markDirty();
    this.notify();

    beforeEmit?.();
    this.emitChange(next, {
      reason: meta.reason,
      mode: s.mode,
      isComplete: isSelectionComplete(next, s.mode, s.constraints.minSelections),
      date: ownOption(meta, 'date'),
      preset: ownOption(meta, 'preset'),
      duration: selectionDuration(next, s.mode, s.rangeSemantics),
    });
  }

  /**
   * Stores a value the picker produced. A controlled host has to pass it back first. A
   * host that stores only the dates has nothing to pass back when just a time changed,
   * so the picker stores that change itself.
   */
  private store(
    next: SelectionValue,
    defaults?: SelectionValue['times'],
    bringsTimes = false,
  ): void {
    const st = this.state;
    const { controlledValue } = this.settings;
    const wait = controlledValue && (st.hostKeepsTimes || !sameDates(next, st.value));

    if (controlledValue) {
      const earlier = st.reported.slice(1 - MAX_REPORTED);
      st.reported = [...earlier, { value: next, defaults, bringsTimes }];
    }
    if (wait) {
      // The host may refuse the value, and then no default may stay behind.
      st.times = withoutTimes(ownTimes(next), defaults);
      return;
    }
    st.value = next;
    st.times = ownTimes(next);
    // The picker made this value, so its times are not those of the host.
    st.hostKeepsTimes = false;
  }

  /**
   * Stores the controlled value of the host. A host that passes what is on screen only
   * draws again, so what it was told about keeps waiting. When the value carries no times:
   *
   * - Dates that are on screen already keep the times on screen, unless those came with the
   *   last value of the host. Then the next two rules decide.
   * - Dates it was told about get the times the picker holds, and the defaults that were
   *   reported with them last. A host may answer several changes late, in order, so only
   *   the first report with these dates and the ones before it are answered.
   * - Other dates get the times the picker holds as well. An emptied selection has none, as
   *   after `clear`, and times that came with the last value of the host leave with it.
   */
  private takeHostValue(): void {
    const st = this.state;
    const next = normalizeBounded(this.options.value ?? null, this.settings.mode);
    const own = ownTimes(next);

    if (isPassedBack(next, st.value) && (own || !st.hostKeepsTimes)) {
      if (own && !st.hostKeepsTimes) {
        // The host answers a change that the picker stored itself.
        const answered = st.reported.findIndex((report) => isPassedBack(next, report.value));
        st.reported = st.reported.slice(answered + 1);
      }
      st.value = withHeldTimes(next, ownTimes(st.value));
      st.hostKeepsTimes = own !== undefined;
      return;
    }

    const matches = st.reported.filter((report) => isPassedBack(next, report.value));
    const [first] = matches;
    const last = matches[matches.length - 1];
    // The picker holds the times of the last change. They count once that one is answered.
    const answersLast = last === st.reported[st.reported.length - 1];
    if (first) {
      st.value = withMissingTimes(withHeldTimes(next, st.times), last?.defaults);
      st.reported = st.reported.slice(st.reported.indexOf(first) + 1);
    } else {
      const dropsTimes = st.hostKeepsTimes || isSelectionEmpty(next);
      st.value = dropsTimes ? next : withHeldTimes(next, st.times);
      st.reported = [];
    }
    st.hostKeepsTimes = own !== undefined;
    if (!first || answersLast) st.times = ownTimes(st.value);
  }

  /** The default time for each end that has a date and no time, with the time selection on. */
  private defaultTimesFor(value: SelectionValue): SelectionValue['times'] {
    const options = this.options.time;
    if (timeOption(options, 'enabled') !== true) return undefined;
    const own = ownTimes(value);
    const rangeLike = isRangeMode(this.settings.mode);
    const hasStart = rangeLike ? value.range.start !== null : value.dates.length > 0;
    const hasEnd = rangeLike && value.range.end !== null;
    const start = hasStart && !own?.start ? defaultTime(options, 'defaultStartTime') : null;
    const end = hasEnd && !own?.end ? defaultTime(options, 'defaultEndTime') : null;
    return start || end ? { start, end } : undefined;
  }

  /** Re-derive the half-picked range state after a value arrives from outside. */
  private syncPending(): void {
    const value = this.state.value;
    const pending = isRangeMode(this.settings.mode) && !!value.range.start && !value.range.end;
    this.state.anchor = pending ? value.range.start : null;
    this.state.activeField = pending ? 'end' : 'start';
  }

  private describe(value: SelectionValue): string {
    const s = this.settings;
    if (isSelectionEmpty(value)) return s.labels.announceCleared;
    const summary = s.formatters.summary(value, s.locale, s.rangeSemantics);
    return s.labels.announceSelected(summary === '' ? s.labels.selectDate : summary);
  }

  /* ------------------------------- view month ------------------------------ */

  private isVisibleMonthDay(date: PlainDate): boolean {
    const { numberOfMonths } = this.settings;
    for (let index = 0; index < numberOfMonths; index += 1) {
      if (isSameMonth(addMonths(this.state.viewMonth, index), date)) return true;
    }
    return false;
  }

  private clampMonth(month: PlainDate): PlainDate {
    const s = this.settings;
    // Derived months (`viewMonth ± n`) may overshoot the stored bounds; the view itself never does.
    const bounded = clampYear(month);
    let out = bounded === month ? month : startOfMonth(bounded);
    // Frozen on the way out: the view month is stored and handed to `onMonthChange`.
    if (!s.restrictNavigation) return Object.freeze(out);
    const { minDate, maxDate } = s.constraints;
    if (maxDate) {
      // The last month the strip may start on still shows `maxDate` in its last panel.
      const last = addMonths(startOfMonth(maxDate), -(s.numberOfMonths - 1));
      if (isAfter(out, last)) out = last;
    }
    if (minDate) {
      const first = startOfMonth(minDate);
      if (isBefore(out, first)) out = first;
    }
    return Object.freeze(out);
  }

  /** Mutates the view month and announces it; the caller owns dirty-marking and notifying. */
  private applyViewMonth(month: PlainDate): boolean {
    const s = this.settings;
    const target = this.clampMonth(startOfMonth(month));
    if (isSameMonth(target, this.state.viewMonth)) return false;

    if (!s.controlledMonth) this.state.viewMonth = target;
    this.state.announcement = s.labels.announceMonth(s.formatters.monthYear(target, s.locale));
    this.invoke('onMonthChange', this.options.onMonthChange, target);
    return true;
  }

  /** Pull the view along so `date` is on screen — never further than necessary. */
  private ensureVisible(date: PlainDate): boolean {
    const s = this.settings;
    const target = startOfMonth(date);
    const first = this.state.viewMonth;
    if (isBefore(target, first)) return this.applyViewMonth(target);
    const lastVisible = addMonths(first, s.numberOfMonths - 1);
    if (isAfter(target, lastVisible)) {
      return this.applyViewMonth(addMonths(target, -(s.numberOfMonths - 1)));
    }
    return false;
  }

  /** Months one chevron press covers at the current zoom level. */
  private viewStep(): number {
    const block = VIEW_BLOCK_YEARS[this.state.view];
    return block === 0 ? 1 : block * 12;
  }

  /** Whether two months land on the same screen — the same aligned block, at zoom. */
  private sameScreen(a: PlainDate, b: PlainDate): boolean {
    const block = VIEW_BLOCK_YEARS[this.state.view];
    if (block === 0) return isSameMonth(a, b);
    return Math.floor(a.year / block) === Math.floor(b.year / block);
  }

  /**
   * A chevron is live exactly when pressing it would land on a different screen.
   * Testing the clamped destination is what keeps this honest at every level: the
   * bounds may sit deep inside the neighbouring block — so a fixed step comparison
   * would grey out a chevron that still has somewhere to go — or inside the current
   * one, where a clamped step moves the month but not the screen.
   */
  private canPage(months: number): boolean {
    if (!this.settings.restrictNavigation) return true;
    const current = this.state.viewMonth;
    return !this.sameScreen(this.clampMonth(addMonths(current, months)), current);
  }

  private canGoPrevious(): boolean {
    return this.canPage(-this.viewStep());
  }

  private canGoNext(): boolean {
    return this.canPage(this.viewStep());
  }

  /* -------------------------------- preview -------------------------------- */

  /**
   * The band drawn under the cursor. Keyboard users get the same feedback: with a
   * pending anchor (or in a unit mode) the focused day stands in for the pointer.
   */
  private buildPreview(): DateRange | null {
    const s = this.settings;
    const st = this.state;
    const source =
      st.hoveredDate ?? (st.anchor !== null || UNIT_MODES.has(s.mode) ? st.focusedDate : null);

    const base = computePreviewRange(st.anchor, source, {
      mode: s.mode,
      activeField: st.activeField,
      allowReverseRange: s.allowReverseRange,
      firstDayOfWeek: s.firstDayOfWeek,
    });
    if (!base || s.mode !== 'range' || st.anchor === null) return base;
    return this.capPreview(base, st.anchor);
  }

  /**
   * A preview must never promise a range the user cannot have: it stops the day
   * before the first unavailable night and respects `maxNights`. Without this the
   * band happily paints straight through a booked-out week.
   */
  private capPreview(range: DateRange, anchor: PlainDate): DateRange {
    const { start, end } = range;
    if (!start || !end) return range;

    const s = this.settings;
    const forward = isSameDay(start, anchor);
    let cappedStart = start;
    let cappedEnd = end;

    const span = Math.abs(diffInDays(anchor, forward ? end : start));
    const max = s.constraints.maxNights;
    // The band never reaches past `MAX_SPAN_DAYS` from the anchor. That is as far
    // as the walk below looks for an unavailable day, and a longer span is refused
    // unread when a day rule would have to be probed, so the days beyond it were
    // never checked.
    let reach = MAX_SPAN_DAYS;
    if (max !== null) {
      reach = Math.min(reach, Math.max(0, s.rangeSemantics === 'nights' ? max : max - 1));
    }
    if (span > reach) {
      if (forward) cappedEnd = addDays(anchor, reach);
      else cappedStart = subDays(anchor, reach);
    }

    const limit = Math.max(1, Math.abs(diffInDays(anchor, forward ? cappedEnd : cappedStart)));
    const blocked = forward
      ? nextBlockedAfter(anchor, s.constraints, limit)
      : previousBlockedBefore(anchor, s.constraints, limit);
    if (blocked) {
      if (forward) {
        const stop = subDays(blocked, 1);
        cappedEnd = isBefore(stop, anchor) ? anchor : stop;
      } else {
        const stop = addDays(blocked, 1);
        cappedStart = isAfter(stop, anchor) ? anchor : stop;
      }
    }

    if (isSameDay(cappedStart, start) && isSameDay(cappedEnd, end)) return range;
    return { start: cappedStart, end: cappedEnd };
  }

  /* -------------------------------- settings ------------------------------- */

  /**
   * Resolve `o` into settings. The options come in as an argument so a caller can
   * resolve a candidate set and store it only once this has returned.
   */
  private buildSettings(o: EngineOptions, previous: Previous | null): ResolvedSettings {
    const before = previous ? previous.options : null;
    const cached = previous ? previous.settings : null;

    const mode: SelectionMode = o.mode ?? 'single';
    const rangeSemantics: RangeSemantics = o.rangeSemantics === 'days' ? 'days' : 'nights';

    const localeSame = before !== null && before.locale === o.locale;
    const locale = localeSame && cached ? cached.locale : resolveLocale(o.locale);
    const direction: 'ltr' | 'rtl' =
      localeSame && cached ? cached.direction : isRTL(locale) ? 'rtl' : 'ltr';
    const weekendDays = localeSame && cached ? cached.weekendDays : localeWeekendDays(locale);
    const firstDayOfWeek =
      localeSame && cached && before.firstDayOfWeek === o.firstDayOfWeek
        ? cached.firstDayOfWeek
        : resolveFirstDayOfWeek(o.firstDayOfWeek, locale);

    const todaySame = before !== null && before.today === o.today && before.timeZone === o.timeZone;
    const today =
      todaySame && cached
        ? cached.today
        : (readDate(o.today) ?? Object.freeze(clampYear(currentDate(o.timeZone))));

    const constraints =
      cached && before !== null && todaySame && !optionsDiffer(before, o, CONSTRAINT_KEYS)
        ? cached.constraints
        : resolveConstraints({ ...o, rangeSemantics }, today);
    // A focus, a view month or a preset clamped onto a bound is that bound, by
    // reference. The bounds are frozen like every other date the engine stores.
    Object.freeze(constraints.minDate);
    Object.freeze(constraints.maxDate);

    const yearRange =
      cached && before !== null && before.yearRange === o.yearRange
        ? cached.yearRange
        : resolveYearSpan(o.yearRange);

    const formatters =
      cached && before !== null && before.formatters === o.formatters
        ? cached.formatters
        : resolveFormatters(o.formatters);
    const labels =
      cached && before !== null && before.labels === o.labels
        ? cached.labels
        : resolveLabels(o.labels);

    const presetsSame =
      cached !== null && before !== null && before.presets === o.presets && cached.mode === mode;
    const presets =
      presetsSame && cached
        ? cached.presets
        : normalizePresets(o.presets ?? defaultPresetsFor(mode));
    const presetShortcuts =
      presetsSame && cached ? cached.presetShortcuts : collectShortcuts(presets);

    return {
      mode,
      locale,
      direction,
      firstDayOfWeek,
      weekendDays,
      today,
      rangeSemantics,
      numberOfMonths: Math.min(MAX_NUMBER_OF_MONTHS, positiveCount(o.numberOfMonths, 1)),
      fixedWeeks: o.fixedWeeks !== false,
      showOutsideDays: o.showOutsideDays !== false,
      selectOutsideDays: o.selectOutsideDays !== false,
      showWeekNumbers: o.showWeekNumbers === true,
      allowReverseRange: o.allowReverseRange !== false,
      toggleOnReselect: o.toggleOnReselect !== false,
      resetOnComplete: o.resetOnComplete !== false,
      autoAdvance: o.autoAdvance !== false,
      restrictNavigation: o.restrictNavigation !== false,
      yearRange,
      formatters,
      labels,
      constraints,
      presets,
      presetShortcuts,
      adapter: o.valueAdapter ?? plainDateAdapter,
      controlledValue: o.value !== undefined,
      controlledMonth: o.month !== undefined,
    };
  }
}

/** The shortcut a preset sets itself. One that only `Object.prototype` supplies is ignored. */
function ownShortcut(preset: DatePreset): string | undefined {
  if (fromObjectPrototype(preset, 'shortcut')) return undefined;
  return typeof preset.shortcut === 'string' ? preset.shortcut : undefined;
}

function collectShortcuts(presets: readonly DatePreset[]): readonly string[] {
  const shortcuts: string[] = [];
  for (const preset of presets) {
    const shortcut = ownShortcut(preset);
    if (shortcut) shortcuts.push(shortcut);
  }
  return shortcuts;
}

/** Create a picker engine. The functional entry point every binding calls. */
export function createDatePicker(options?: EngineOptions): DatePickerEngineApi {
  return new DatePickerEngine(options);
}
