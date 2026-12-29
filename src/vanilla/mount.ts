/**
 * Mounting + interaction for the framework-free binding.
 *
 * `createDatePicker` renders an inline calendar into any element; `attachDatePicker`
 * wires one to an `<input>` as a popover. Both return the same instance API, and
 * both install exactly one delegated listener per event type on the picker root —
 * a 42-cell calendar costs four listeners, not two hundred.
 */

import { createDatePicker as createEngine } from '../core/engine';
import { reportHostError, resolveFormatters, resolveLocale } from '../core/intl';
import { formatForInput } from '../core/parse';
import {
  fromISODate,
  fromObjectPrototype,
  isSameDay,
  plainTime,
  toISODate,
} from '../core/plain-date';
import { selectionEquals, withTimes } from '../core/selection';
import { ownTimes, timeOption, valueToRestore } from '../core/time';
import type {
  ActiveField,
  CalendarSnapshot,
  ChangeMeta,
  DatePickerEngineApi,
  DayEvaluation,
  EngineOptions,
  PlainDate,
  PlainTime,
  SelectionValue,
  ValueInput,
} from '../core/types';
import { documentProperty } from './dom';
import {
  createRenderer,
  dayKeyWithin,
  type PresentationOptions,
  type RenderConfig,
} from './renderer';

/* -------------------------------------------------------------------------- */
/*                                   Options                                  */
/* -------------------------------------------------------------------------- */

export interface VanillaOptions extends EngineOptions, PresentationOptions {
  /** Text for an attached input. Defaults to the dates in the numeric form of the locale. */
  formatValue?: (value: SelectionValue, snapshot: CalendarSnapshot) => string;
  /** Popover: open when the input is focused or clicked. Default `true`. */
  openOnFocus?: boolean;
  /** Popover, modal and sheet: close once the selection is complete. Default `true`. */
  closeOnComplete?: boolean;
  /** Popover: move focus into the calendar when it opens. Default `true`. */
  autoFocus?: boolean;
  /** Popover: gap in pixels between the input and the panel. Default `8`. */
  offset?: number;
  /** Popover: where the panel is appended. Default `document.body`. */
  container?: HTMLElement;
}

export type DatePickerEventName =
  'change' | 'complete' | 'open' | 'close' | 'clear' | 'monthchange';

/** Payload of `change`, `complete` and `clear`. */
export interface DatePickerChangeDetail {
  /** The value in the shape the configured `valueAdapter` produces. */
  readonly value: unknown;
  /** The internal, timezone-free selection. */
  readonly selection: SelectionValue;
  readonly meta: ChangeMeta;
}

/**
 * What each event hands its handler, so `on()` can type the payload instead of
 * making every subscriber narrow `unknown` by hand.
 */
export interface DatePickerEventMap {
  change: DatePickerChangeDetail;
  complete: DatePickerChangeDetail;
  clear: DatePickerChangeDetail;
  open: undefined;
  close: undefined;
  /** The first visible month changed. `month` is its first day. */
  monthchange: { readonly month: PlainDate };
}

export interface DatePickerInstance {
  readonly engine: DatePickerEngineApi;
  /** The `.dpng` root element. */
  readonly element: HTMLElement;
  update(options: Partial<VanillaOptions>): void;
  getValue<T = SelectionValue>(): T;
  setValue(value: ValueInput): void;
  open(): void;
  close(): void;
  toggle(): void;
  /** Subscribe to an instance event. Returns an unsubscribe function. */
  on<E extends DatePickerEventName>(
    event: E,
    handler: (detail: DatePickerEventMap[E]) => void,
  ): () => void;
  destroy(): void;
}

/* -------------------------------------------------------------------------- */
/*                                  Internals                                 */
/* -------------------------------------------------------------------------- */

const PRESENTATION_ONLY = new Set<string>([
  'className',
  'theme',
  'size',
  'variant',
  'orientation',
  'title',
  'showHeader',
  'showDurationBadge',
  'showFields',
  'showNav',
  'showMonthCaptions',
  'showNavSelects',
  'showWeekdays',
  'showPresets',
  'showClear',
  'showFooter',
  'showTodayButton',
  'showApplyButton',
  'showCancelButton',
  'showTime',
  'showLiveRegion',
  'formatValue',
  'openOnFocus',
  'closeOnComplete',
  'autoFocus',
  'offset',
  'container',
]);

/* The four callbacks the instance wraps. The engine always holds the wrappers,
   and each wrapper calls the host callback that is in the options at that
   moment. A host callback must never reach the engine from the options or from
   a user patch, or `update({ onChange })` would silently unhook the emitter. */
const INTERCEPTED = new Set<string>([
  'onChange',
  'onComplete',
  'onMonthChange',
  'onInvalidSelection',
]);

interface Host {
  /** Where the root lives while visible. */
  readonly container: HTMLElement;
  /** The input a popover hangs off, when there is one. */
  readonly input: HTMLInputElement | null;
  readonly floating: boolean;
}

type Emitter = Map<DatePickerEventName, Set<(detail: unknown) => void>>;

/**
 * Copy the options, and an optional patch over them, onto an object with no
 * prototype. A key the host never set then reads as `undefined`, even on a page
 * where another script has polluted `Object.prototype`.
 */
function ownOptions(options: VanillaOptions, patch?: Partial<VanillaOptions>): VanillaOptions {
  return Object.assign(Object.create(null) as VanillaOptions, options, patch);
}

function splitEngineOptions(options: Partial<VanillaOptions>): Partial<EngineOptions> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(options)) {
    if (!PRESENTATION_ONLY.has(key) && !INTERCEPTED.has(key)) out[key] = value;
  }
  return out;
}

function toRenderConfig(
  options: VanillaOptions,
  fallbackVariant: RenderConfig['variant'],
): RenderConfig {
  return {
    className: options.className,
    theme: options.theme,
    size: options.size,
    variant: options.variant ?? fallbackVariant,
    orientation: options.orientation,
    title: options.title,
    showHeader: options.showHeader,
    showDurationBadge: options.showDurationBadge,
    showFields: options.showFields,
    showNav: options.showNav,
    showMonthCaptions: options.showMonthCaptions,
    showNavSelects: options.showNavSelects,
    showWeekdays: options.showWeekdays,
    showPresets: options.showPresets,
    showClear: options.showClear,
    showFooter: options.showFooter,
    showTodayButton: options.showTodayButton,
    showApplyButton: options.showApplyButton,
    showCancelButton: options.showCancelButton,
    showTime: options.showTime,
    showLiveRegion: options.showLiveRegion,
    formatters: resolveFormatters(options.formatters),
    time: options.time,
    rangeSemantics: options.rangeSemantics,
  };
}

/**
 * Text for an attached input. `parseInput` reads one date or one range back. It
 * does not read back a list of two or more dates in `multiple` mode.
 */
function defaultInputText(snapshot: CalendarSnapshot, locale: string): string {
  const { range, dates } = snapshot.value;
  if (range.start || range.end) {
    const start = range.start ? formatForInput(range.start, locale) : '';
    const end = range.end ? formatForInput(range.end, locale) : '';
    if (start && end) return `${start} – ${end}`;
    return start || end;
  }
  if (dates.length === 0) return '';
  return dates.map((date) => formatForInput(date, locale)).join(', ');
}

/* -------------------------------------------------------------------------- */
/*                                   Factory                                  */
/* -------------------------------------------------------------------------- */

function createInstance(
  doc: Document,
  initialOptions: VanillaOptions,
  host: Host,
): DatePickerInstance {
  let options: VanillaOptions = ownOptions(initialOptions);
  let destroyed = false;
  let isOpen = !host.floating;
  let rendering = false;
  /** True while Escape hands focus back to the input. That focus must not reopen the panel. */
  let restoringFocus = false;
  /** True while text that was already in the input is read. Nothing is reported for it. */
  let adopting = false;
  let hoveredKey: string | null = null;
  /** Snapshot of the value when a popover opened, so `Cancel` can restore it. */
  let valueOnOpen: SelectionValue | null = null;
  /** Counts the changes that were reported, and the count when the panel opened. */
  let reportedChanges = 0;
  let changesOnOpen = 0;
  /** The text the picker last wrote into the input. It names the selection already. */
  let writtenText: string | null = null;
  /** The selection and the locale that text was written for. */
  let writtenFor: { value: SelectionValue; locale: string } | null = null;

  const emitter: Emitter = new Map();
  const cleanups: (() => void)[] = [];
  const win = documentProperty(doc, 'defaultView');

  const engine = createEngine({
    ...splitEngineOptions(options),
    onChange: handleChange,
    onComplete: handleComplete,
    onMonthChange: handleMonthChange,
    onInvalidSelection: handleInvalidSelection,
  });

  /* Rebuilt only when options change: `render` runs on every engine notification
     and must not allocate a formatter table each time. */
  let renderConfig = toRenderConfig(options, host.floating ? 'popover' : 'inline');
  const renderer = createRenderer(doc, renderConfig);
  const root = renderer.root;

  /* --------------------------------- events -------------------------------- */

  function emit(event: DatePickerEventName, detail: unknown): void {
    const handlers = emitter.get(event);
    if (!handlers) return;
    for (const handler of [...handlers]) {
      try {
        handler(detail);
      } catch {
        /* A listener must never break the picker's own bookkeeping. */
      }
    }
  }

  function detailFor(value: SelectionValue, meta: ChangeMeta): DatePickerChangeDetail {
    return { value: engine.getValue(), selection: value, meta };
  }

  /* The engine calls these four wrappers. Each one returns at once while text
     that was already in the input is read, so that read reaches no host
     callback and no listener. Otherwise the host callback runs first. The work
     of the binding itself sits in a `finally` block, so it runs even when the
     host callback throws. The engine catches that error and reports it. */

  function handleChange(value: SelectionValue, meta: ChangeMeta): void {
    if (adopting) return;
    reportedChanges += 1;
    try {
      options.onChange?.(value, meta);
    } finally {
      const detail = detailFor(value, meta);
      if (meta.reason === 'clear') emit('clear', detail);
      emit('change', detail);
      syncInput();
    }
  }

  function handleComplete(value: SelectionValue, meta: ChangeMeta): void {
    if (adopting) return;
    try {
      options.onComplete?.(value, meta);
    } finally {
      emit('complete', detailFor(value, meta));
      if (isOpen && dismissible() && options.closeOnComplete !== false) close();
    }
  }

  function handleMonthChange(month: PlainDate): void {
    if (adopting) return;
    try {
      options.onMonthChange?.(month);
    } finally {
      emit('monthchange', { month });
    }
  }

  function handleInvalidSelection(date: PlainDate, evaluation: DayEvaluation): void {
    if (adopting) return;
    options.onInvalidSelection?.(date, evaluation);
  }

  /* --------------------------------- render -------------------------------- */

  function render(): void {
    if (destroyed || rendering) return;
    rendering = true;
    try {
      const snapshot = engine.getSnapshot();
      renderer.render(snapshot, renderConfig);
      restoreDayFocus(snapshot);
    } finally {
      rendering = false;
    }
  }

  /**
   * Roving tabindex only works if DOM focus follows it. When the previously
   * focused cell is the active element and the engine has moved on (arrow keys,
   * `t`, a preset), focus has to be handed to the new cell — but never stolen
   * from a nav button, a select or the page at large.
   */
  function restoreDayFocus(snapshot: CalendarSnapshot): void {
    const active = documentProperty(doc, 'activeElement');
    if (!active || !root.contains(active)) return;
    const activeKey = dayKeyWithin(active, root);
    if (activeKey === null) return;
    const wanted = toISODate(snapshot.focusedDate);
    if (activeKey !== wanted) renderer.focusDay(wanted);
  }

  function syncInput(): void {
    const input = host.input;
    if (!input) return;
    const snapshot = engine.getSnapshot();
    const text = options.formatValue
      ? options.formatValue(snapshot.value, snapshot)
      : defaultInputText(snapshot, resolveLocale(options.locale));
    if (input.value !== text) input.value = text;
    // Read back from the field, because an input drops line breaks from its value.
    writtenText = input.value;
    writtenFor = { value: snapshot.value, locale: snapshot.locale };
  }

  /** `syncInput` for the calls outside the engine, which catches what a host function throws. */
  function refreshInput(): void {
    try {
      syncInput();
    } catch (error) {
      reportHostError('options.formatValue', error);
    }
  }

  /* ------------------------------- delegation ------------------------------- */

  function listen<T extends Event>(
    target: EventTarget,
    type: string,
    handler: (event: T) => void,
    passive?: boolean,
  ): void {
    const listener = handler as EventListener;
    const opts: AddEventListenerOptions | undefined =
      passive === undefined ? undefined : { passive };
    target.addEventListener(type, listener, opts);
    cleanups.push(() => target.removeEventListener(type, listener, opts));
  }

  function onClick(event: MouseEvent): void {
    const target = event.target as Element | null;
    const actionable = target?.closest<HTMLElement>('[data-action]');
    if (!actionable || !root.contains(actionable)) return;
    const action = actionable.dataset['action'];

    switch (action) {
      case 'day': {
        const date = fromISODate(actionable.dataset['date'] ?? '');
        if (date) engine.select(date);
        break;
      }
      case 'prev':
        engine.previousMonth();
        break;
      case 'next':
        engine.nextMonth();
        break;
      case 'preset': {
        const id = actionable.dataset['preset'];
        if (id) engine.applyPreset(id);
        break;
      }
      case 'clear':
        engine.clear();
        break;
      case 'today':
        engine.goToToday();
        break;
      case 'field': {
        const field = actionable.dataset['field'];
        if (field === 'start' || field === 'end') engine.setActiveField(field);
        break;
      }
      case 'apply':
        if (dismissible()) close();
        break;
      case 'cancel':
        restoreValueOnOpen();
        if (dismissible()) close();
        break;
      case 'backdrop':
        if (dismissible()) close();
        break;
      default:
        break;
    }
  }

  /**
   * Puts back the value the panel opened with. Setting it when there is nothing to undo
   * would report a change and rewrite the field, so that is skipped. A host that controls
   * the value may not have stored a change, so a reported change counts as well, and so
   * does the start of a range that is still pending from an earlier visit.
   */
  function restoreValueOnOpen(): void {
    if (!valueOnOpen) return;
    const { start, end } = valueOnOpen.range;
    const openStart = end ? null : start;
    const { anchor, value } = engine.getSnapshot();
    const pending = anchor !== null && !isSameDay(anchor, openStart);
    if (reportedChanges !== changesOnOpen || pending || !selectionEquals(valueOnOpen, value)) {
      engine.setValue(valueToRestore(valueOnOpen, value, options.time));
      return;
    }
    // The panel still opens on the days, the field and the selected date the next time.
    engine.setView('day');
    engine.setActiveField(openStart ? 'end' : 'start');
    const selected = start ?? valueOnOpen.dates[0];
    if (selected) engine.focusDate(selected);
  }

  function onPointerOver(event: Event): void {
    const key = dayKeyWithin(event.target as Element | null, root);
    if (key === hoveredKey) return;
    hoveredKey = key;
    engine.hover(key ? fromISODate(key) : null);
  }

  function onPointerLeave(): void {
    if (hoveredKey === null) return;
    hoveredKey = null;
    engine.hover(null);
  }

  function onChangeEvent(event: Event): void {
    const target = event.target as HTMLSelectElement | null;
    const action = target?.dataset['action'];
    if (!target || !action) return;
    const view = engine.getSnapshot().months[0]?.date;

    if (action === 'month-select' && view) {
      const month = Number(target.value);
      if (Number.isFinite(month)) engine.goToMonth({ year: view.year, month, day: 1 });
      return;
    }
    if (action === 'year-select' && view) {
      const year = Number(target.value);
      if (Number.isFinite(year)) engine.goToMonth({ year, month: view.month, day: 1 });
      return;
    }
    if (action === 'time') {
      const field = target.dataset['field'] === 'end' ? 'end' : 'start';
      engine.setTime(field, chosenTime(target, field));
    }
  }

  /**
   * The time a time select asks for. The list holds hours and minutes and keeps the
   * second that is chosen. The seconds field holds only the second, and gives midnight
   * when no time was chosen before it. The empty option of either one means no time.
   */
  function chosenTime(select: HTMLSelectElement, field: ActiveField): PlainTime | null {
    if (select.value === '') return null;
    const current = ownTimes(engine.getSnapshot().value)?.[field] ?? null;
    if (select.dataset['part'] === 'second') {
      return plainTime(current?.hour ?? 0, current?.minute ?? 0, Number(select.value));
    }
    const [hour, minute] = select.value.split(':');
    const keepsSecond = timeOption(options.time, 'withSeconds') === true;
    return plainTime(Number(hour), Number(minute), keepsSecond ? (current?.second ?? 0) : 0);
  }

  /** Popovers, modals and sheets can be dismissed; an inline calendar cannot. */
  function dismissible(): boolean {
    return host.floating || (options.variant !== undefined && options.variant !== 'inline');
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && isOpen && dismissible()) {
      event.preventDefault();
      close();
      /* `focus()` runs the input's focus listener before it returns, and that
         listener opens the panel. Without the flag Escape would close the panel
         and open it again at once, with no way out for a keyboard user. */
      restoringFocus = true;
      try {
        host.input?.focus();
      } finally {
        restoringFocus = false;
      }
      return;
    }
    if (event.key === 'Tab' && isOpen && dismissible()) {
      trapFocus(event);
      return;
    }
    const target = event.target as Element | null;
    if (!target || dayKeyWithin(target, root) === null) return;
    if (engine.handleKeyDown(event)) {
      renderer.focusDay(toISODate(engine.getSnapshot().focusedDate));
    }
  }

  /**
   * Keeps Tab inside an open popover, modal or sheet. Tab on the last control
   * moves focus to the first one. Shift+Tab on the first control moves it to the
   * last one. The input that a popover is attached to is outside that cycle.
   */
  function trapFocus(event: KeyboardEvent): void {
    const items = renderer.focusables();
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) return;
    const active = documentProperty(doc, 'activeElement');
    // A click can put the focus on a day that is not the tab stop, such as one past
    // `maxDate`. When no control follows that day, Tab goes to the first one as well.
    const onLaterDay =
      active !== null &&
      dayKeyWithin(active, root) !== null &&
      (last.compareDocumentPosition(active) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    if (event.shiftKey && (active === first || !root.contains(active))) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || onLaterDay)) {
      event.preventDefault();
      first.focus();
    }
  }

  listen<MouseEvent>(root, 'click', onClick);
  listen(root, 'mouseover', onPointerOver);
  listen(root, 'mouseleave', onPointerLeave);
  listen(root, 'change', onChangeEvent);
  listen<KeyboardEvent>(root, 'keydown', onKeyDown);

  /* -------------------------------- popover -------------------------------- */

  /**
   * Dependency-free placement: sit under the anchor, flip above when the space
   * below cannot hold the panel, and clamp horizontally so the panel never
   * leaves the viewport.
   */
  function position(): void {
    const anchor = host.input;
    if (!anchor || !win) return;
    const rect = anchor.getBoundingClientRect();
    const gap = options.offset ?? 8;
    const margin = 8;

    root.style.position = 'absolute';
    const width = root.offsetWidth || rect.width;
    const height = root.offsetHeight;
    const page = documentProperty(doc, 'documentElement');
    const viewportWidth = page.clientWidth || win.innerWidth;
    const viewportHeight = page.clientHeight || win.innerHeight;

    const spaceBelow = viewportHeight - rect.bottom - gap;
    const spaceAbove = rect.top - gap;
    const below = height <= spaceBelow || spaceBelow >= spaceAbove;
    const top = below ? rect.bottom + gap : rect.top - gap - height;

    let left = rect.left;
    if (left + width > viewportWidth - margin) left = viewportWidth - margin - width;
    if (left < margin) left = margin;

    // Coordinates are viewport-relative; translate them into the container's
    // own coordinate space so the panel works in `body` and in a scrolled div.
    let originX = win.scrollX;
    let originY = win.scrollY;
    if (host.container !== documentProperty(doc, 'body') && host.container !== page) {
      const parent = host.container.getBoundingClientRect();
      originX = host.container.scrollLeft - parent.left;
      originY = host.container.scrollTop - parent.top;
    }

    root.style.top = `${Math.round(top + originY)}px`;
    root.style.left = `${Math.round(left + originX)}px`;
    root.dataset['placement'] = below ? 'bottom' : 'top';
  }

  const floatingCleanups: (() => void)[] = [];

  function bindFloating(): void {
    if (!win) return;
    const reposition = (): void => position();
    const onDocumentPointerDown = (event: Event): void => {
      const target = event.target as Node | null;
      if (!target) return;
      if (root.contains(target) || host.input?.contains(target) || target === host.input) return;
      close();
    };

    win.addEventListener('scroll', reposition, { passive: true, capture: true });
    win.addEventListener('resize', reposition, { passive: true });
    doc.addEventListener('mousedown', onDocumentPointerDown, true);
    doc.addEventListener('touchstart', onDocumentPointerDown, { capture: true, passive: true });

    floatingCleanups.push(() => {
      win.removeEventListener('scroll', reposition, true);
      win.removeEventListener('resize', reposition);
      doc.removeEventListener('mousedown', onDocumentPointerDown, true);
      doc.removeEventListener('touchstart', onDocumentPointerDown, true);
    });
  }

  function unbindFloating(): void {
    while (floatingCleanups.length > 0) floatingCleanups.pop()?.();
  }

  function open(): void {
    if (destroyed || isOpen) return;
    isOpen = true;
    valueOnOpen = engine.getSnapshot().value;
    changesOnOpen = reportedChanges;
    if (!root.isConnected) host.container.appendChild(root);
    root.style.display = '';
    render();
    if (host.floating) {
      position();
      bindFloating();
      host.input?.setAttribute('aria-expanded', 'true');
      if (options.autoFocus !== false) {
        renderer.focusDay(toISODate(engine.getSnapshot().focusedDate));
      }
    }
    emit('open', undefined);
  }

  function close(): void {
    if (destroyed || !isOpen) return;
    isOpen = false;
    unbindFloating();
    if (host.floating) {
      root.remove();
      host.input?.setAttribute('aria-expanded', 'false');
    } else {
      root.style.display = 'none';
    }
    hoveredKey = null;
    engine.hover(null);
    emit('close', undefined);
  }

  /* -------------------------------- lifecycle ------------------------------- */

  const unsubscribe = engine.subscribe(() => {
    if (isOpen) render();
  });

  if (host.input) bindInput(host.input);

  if (!host.floating) {
    host.container.appendChild(root);
    render();
  }

  /**
   * Opens on focus, parses what is typed, reads the text that is already in the
   * input and restores the attributes of the input on destroy.
   */
  function bindInput(input: HTMLInputElement): void {
    const previousAutocomplete = input.getAttribute('autocomplete');
    input.setAttribute('autocomplete', 'off');
    input.setAttribute('aria-haspopup', 'dialog');
    input.setAttribute('aria-expanded', 'false');
    cleanups.push(() => {
      if (previousAutocomplete === null) input.removeAttribute('autocomplete');
      else input.setAttribute('autocomplete', previousAutocomplete);
      input.removeAttribute('aria-haspopup');
      input.removeAttribute('aria-expanded');
    });

    const requestOpen = (): void => {
      if (!restoringFocus && options.openOnFocus !== false) open();
    };
    // Text the picker wrote itself is not read again. In `multiple` mode that would
    // take the date out of the list. The same text has to be read when the selection
    // is another one by now, or when a new locale reads it as another day.
    const isTyped = (): boolean => {
      if (input.value !== writtenText || !writtenFor) return true;
      const { value, locale } = engine.getSnapshot();
      return locale !== writtenFor.locale || !selectionEquals(value, writtenFor.value);
    };
    // A host may move the focus from `onChange`. The browser then sends `change` while
    // the text is still being read, and reading it twice would take the date out again.
    let reading = false;
    const readText = (): boolean => {
      reading = true;
      try {
        return engine.parseInput(input.value);
      } finally {
        reading = false;
      }
    };
    listen(input, 'focus', requestOpen);
    listen(input, 'click', requestOpen);
    listen<KeyboardEvent>(input, 'keydown', (event) => {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        open();
      } else if (event.key === 'Escape') {
        close();
      } else if (event.key === 'Enter' && isTyped()) {
        const before = reportedChanges;
        if (!readText()) return;
        event.preventDefault();
        // A date that was selected already reports no change, so its text is written here.
        // After a reported change it was written, and the host may have replaced it since.
        if (reportedChanges === before) refreshInput();
      }
    });
    listen(input, 'change', () => {
      if (!isTyped()) return;
      if (!reading) readText();
      syncInput();
    });

    /* Text the page already put in the field is read like typed text, so a date
       the server rendered becomes the selection. It is the first state of the
       picker, as a `defaultValue` is. No `onChange`, `onComplete`,
       `onMonthChange` or `onInvalidSelection` of the host runs for it, and no
       event is emitted. The field is rewritten only when the text gave a
       selection. An empty picker must never blank a field it did not fill. A
       picker that starts with a value, or whose value the host controls, still
       writes its own text. */
    const adopt = options.value === undefined && input.value !== '' && engine.getSnapshot().isEmpty;
    if (adopt) {
      const times = ownTimes(engine.getSnapshot().value);
      adopting = true;
      try {
        if (engine.parseInput(input.value)) {
          // The end of a range was picked last, so the focus and the view are on it.
          // They go where a `defaultValue` would have put them.
          // Nobody picked the date, so it gets no default time either.
          const { value } = engine.getSnapshot();
          engine.setValue(valueToRestore(withTimes(value, times), value, options.time));
          const month = options.defaultMonth ?? value.range.start ?? value.dates[0];
          if (month) engine.goToMonth(month);
        } else {
          // A range whose start passes and whose end is refused gives no selection.
          // The start is cleared again and the text stays as it is.
          engine.clear();
        }
      } finally {
        adopting = false;
      }
    }
    if (!adopt || !engine.getSnapshot().isEmpty) syncInput();
  }

  return {
    engine,
    element: root,
    update(next: Partial<VanillaOptions>): void {
      if (destroyed || !next) return;
      // Text that the page or the visitor put in the input is left alone.
      const ownText = !!host.input && host.input.value === writtenText;
      const before = engine.getSnapshot();
      options = ownOptions(options, next);
      renderConfig = toRenderConfig(options, host.floating ? 'popover' : 'inline');
      engine.setOptions(splitEngineOptions(next));
      render();
      if (ownText) {
        // A new `value`, `mode`, `locale` or `formatValue` can change the text.
        refreshInput();
      } else {
        // The text written last names the old selection now, or another day in a new locale.
        // Typed again it is the text of the visitor, so a later update must not replace it.
        const after = engine.getSnapshot();
        if (before.locale !== after.locale || !selectionEquals(before.value, after.value)) {
          writtenText = null;
        }
      }
    },
    getValue<T = SelectionValue>(): T {
      return engine.getValue<T>();
    },
    setValue(value: ValueInput): void {
      engine.setValue(value);
    },
    open,
    close,
    toggle(): void {
      if (isOpen) close();
      else open();
    },
    on<E extends DatePickerEventName>(
      event: E,
      handler: (detail: DatePickerEventMap[E]) => void,
    ): () => void {
      if (typeof handler !== 'function') return () => undefined;
      let handlers = emitter.get(event);
      if (!handlers) {
        handlers = new Set();
        emitter.set(event, handlers);
      }
      // The emitter is a single untyped map so one Set serves every event; the
      // public signature is what gives callers their payload type.
      const stored = handler as (detail: unknown) => void;
      handlers.add(stored);
      return () => {
        emitter.get(event)?.delete(stored);
      };
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      unbindFloating();
      while (cleanups.length > 0) cleanups.pop()?.();
      unsubscribe();
      emitter.clear();
      renderer.destroy();
      engine.destroy();
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                                Public mounts                               */
/* -------------------------------------------------------------------------- */

function resolveTarget(target: HTMLElement | string): HTMLElement {
  if (typeof target !== 'string') return target;
  if (typeof document === 'undefined') {
    throw new Error('datepicker-nextgen: a selector target needs a DOM; pass an element instead.');
  }
  const found = document.querySelector<HTMLElement>(target);
  if (!found) throw new Error(`datepicker-nextgen: no element matches "${target}".`);
  return found;
}

/**
 * Render an inline calendar into `target`. The instance owns everything it adds
 * to the DOM, so `destroy()` leaves the page exactly as it found it.
 */
export function createDatePicker(
  target: HTMLElement | string,
  options: VanillaOptions = {},
): DatePickerInstance {
  const container = resolveTarget(target);
  const doc = container.ownerDocument;
  return createInstance(doc, options, { container, input: null, floating: false });
}

/**
 * Attach a popover calendar to an `<input>`: it opens on focus, writes the
 * formatted value back, parses what the user types, and closes on Escape, on an
 * outside click or once the selection is complete.
 *
 * Text that is already in the input is read once, as typed text is, when the
 * picker starts with no selection and no `value` option. A date or range that
 * the text gives is the first selection of the picker, as a `defaultValue` is.
 * No `onChange`, `onComplete`, `onMonthChange` or `onInvalidSelection` runs for
 * it and no event is emitted. Text that gives no selection stays as it is.
 */
export function attachDatePicker(
  input: HTMLInputElement,
  options: VanillaOptions = {},
): DatePickerInstance {
  const doc = input.ownerDocument;
  /* `container` is read from the host's own object, before `createInstance`
     copies the options. A value that only a polluted `Object.prototype` supplies
     must not decide where the panel is appended. */
  const container = fromObjectPrototype(options, 'container') ? undefined : options.container;
  return createInstance(
    doc,
    { variant: 'popover', ...options },
    {
      container: container ?? documentProperty(doc, 'body'),
      input,
      floating: true,
    },
  );
}
