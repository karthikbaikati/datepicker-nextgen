# API reference

Every exported symbol, every option, every snapshot field, and the CSS contract.

- [Entry points](#entry-points)
- [EngineOptions](#engineoptions)
- [`<DatePicker>` and the React components](#datepicker-and-the-react-components)
- [`useDatePicker`](#usedatepicker)
- [Prop getters](#prop-getters)
- [Engine API](#engine-api)
- [CalendarSnapshot](#calendarsnapshot)
- [MonthInfo, WeekInfo, WeekdayInfo](#monthinfo-weekinfo-weekdayinfo)
- [DayInfo](#dayinfo)
- [DayMeta](#daymeta)
- [Constraints](#constraints)
- [Presets](#presets)
- [Selection](#selection)
- [Keyboard](#keyboard)
- [Calendar builder](#calendar-builder)
- [Parsing](#parsing)
- [Adapters](#adapters)
- [Formatters and labels](#formatters-and-labels)
- [Plain-date math](#plain-date-math)
- [Vanilla API](#vanilla-api)
- [CSS classes and data attributes](#css-classes-and-data-attributes)
- [Type index](#type-index)

## Entry points

| Specifier                                                                        | Exports                                                                                                                         |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `datepicker-nextgen`                                                             | React components, `useDatePicker`, `DatePickerProvider`, `useDatePickerContext`, and the core re-exports                        |
| `datepicker-nextgen/core`                                                        | Engine + every pure module below it. No React, no DOM.                                                                          |
| `datepicker-nextgen/vanilla`                                                     | `createDatePicker`, `attachDatePicker`, `defineDatePickerElement`, `createRenderer`, plus the core symbols a vanilla page needs |
| `datepicker-nextgen/styles.css`                                                  | Default stylesheet                                                                                                              |
| `datepicker-nextgen/themes/{midnight,emerald,rose,mono,glass,high-contrast}.css` | Token-only theme overrides                                                                                                      |

Named exports only. Both ESM and CJS.

## EngineOptions

Accepted by `createDatePicker()` (core and vanilla), `useDatePicker()`, `<DatePicker>` and
`engine.setOptions()`. Every field is optional.

### Mode and value

| Option           | Type                                                                            | Default            | Description                                                                                       |
| ---------------- | ------------------------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------- |
| `mode`           | `'single' \| 'range' \| 'multiple' \| 'week' \| 'month' \| 'quarter' \| 'year'` | `'single'`         | What a click selects.                                                                             |
| `defaultValue`   | `ValueInput`                                                                    | `null`             | Uncontrolled initial selection.                                                                   |
| `value`          | `ValueInput`                                                                    | —                  | Controlled selection. The engine never changes its dates, so feed changes back. Times: see below. |
| `rangeSemantics` | `'nights' \| 'days'`                                                            | `'nights'`         | How a range's length is counted. Sep 4 → Sep 25 is 21 nights or 22 days.                          |
| `valueAdapter`   | `ValueAdapter<unknown>`                                                         | `plainDateAdapter` | Shape returned by `engine.getValue()`. Does **not** change what `onChange` receives.              |

### Callbacks

| Option               | Signature                                              | Fires when                                                                         |
| -------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `onChange`           | `(value: SelectionValue, meta: ChangeMeta) => void`    | Any accepted mutation, including a half-picked range.                              |
| `onComplete`         | `(value: SelectionValue, meta: ChangeMeta) => void`    | The selection becomes complete (`meta.isComplete`). Always preceded by `onChange`. |
| `onMonthChange`      | `(month: PlainDate) => void`                           | The first visible month changes.                                                   |
| `onFocusChange`      | `(date: PlainDate) => void`                            | The roving focus moves.                                                            |
| `onHoverChange`      | `(date: PlainDate \| null) => void`                    | The hovered day changes.                                                           |
| `onPresetApply`      | `(preset: DatePreset, value: SelectionValue) => void`  | A preset chip produces a value.                                                    |
| `onInvalidSelection` | `(date: PlainDate, evaluation: DayEvaluation) => void` | A click is rejected by a constraint. Ideal for a toast.                            |

`ChangeMeta` is `{ reason, mode, isComplete, date?, preset?, duration }`, where `reason` is one of
`select`, `deselect`, `range-start`, `range-end`, `preset`, `clear`, `input`, `controlled`, `time`,
`constraint-clamp`.

### Locale and time

| Option           | Type                                          | Default      | Description                                                                                                            |
| ---------------- | --------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `locale`         | `string \| 'auto'`                            | `'auto'`     | BCP-47 tag. `'auto'` reads the runtime default. Drives formatting, first day of week, weekend days and text direction. |
| `firstDayOfWeek` | `0 \| 1 \| 2 \| 3 \| 4 \| 5 \| 6 \| 'locale'` | `'locale'`   | 0 = Sunday. `'locale'` derives it from `Intl.Locale#getWeekInfo` where available.                                      |
| `timeZone`       | `string`                                      | runtime zone | IANA zone used **only** to compute "today".                                                                            |
| `today`          | `DateInput`                                   | current date | Override "today" entirely. Freeze this in tests and Storybook.                                                         |
| `time`           | `TimeOptions`                                 | —            | Enables the time row. See below.                                                                                       |

`locale` takes a well-formed BCP-47 tag of at most 128 characters. An underscore is read as a
hyphen, so `'en_GB'` gives `'en-GB'`. Any other value, such as a malformed tag, an empty string or
something that is not a string, reads as `'auto'`. `snapshot.locale` holds the tag in canonical
form, so `'en-us'` comes back as `'en-US'`. A `timeZone` that is not a string, is empty or is
longer than 64 characters is ignored, and the runtime zone is used.

`TimeOptions`:

| Field              | Type                  | Default    | Description                                               |
| ------------------ | --------------------- | ---------- | --------------------------------------------------------- |
| `enabled`          | `boolean`             | `false`    | Turns the time selection on.                              |
| `minuteStep`       | `number`              | `30`       | Step of the time list, in minutes. See below.             |
| `withSeconds`      | `boolean`             | `false`    | Adds a seconds field to the time row. See below.          |
| `use12Hours`       | `boolean \| 'locale'` | `'locale'` | Hour cycle. `'locale'` follows the locale of the picker.  |
| `defaultStartTime` | `PlainTime`           | —          | The time a picked start gets when it has none. See below. |
| `defaultEndTime`   | `PlainTime`           | —          | The same for a picked end.                                |
| `minTime`          | `PlainTime`           | —          | The earliest time that can be chosen. See below.          |
| `maxTime`          | `PlainTime`           | —          | The latest time that can be chosen.                       |

A `minuteStep` with a fraction is rounded down. A value that is not a finite number of 1 or more
falls back to `30`. The React `TimePicker` lists the minutes of one hour, so it also falls back to
`30` for a step above 60. The vanilla time list covers the whole day and takes a longer step, so
`120` lists a time every two hours. A chosen time that the step leaves out, such as 10:10 with a
step of 30, is listed as well for as long as it is the chosen time.

`defaultStartTime` and `defaultEndTime` need `enabled: true`. They apply when a date is picked with
the pointer, the keyboard, typed text or a preset, and only to an end that has a date and no time.
A time chosen earlier is kept. `single` and `multiple` mode use only `defaultStartTime`. The other
modes use both. A default that is not a time of day is ignored. Taking a date out of the selection
adds no time.

A chosen time or a default outside `minTime` and `maxTime` is moved to the nearest bound. The times in
a value from the host or in a preset are kept as they are.

A value from `value`, `defaultValue` or `setValue` gets no default. When it carries no `times`, the
picker keeps the time that was chosen, or the default that was applied. `setValue` also keeps a time
that came with `defaultValue` or with an earlier `setValue`. An empty value that removes the selected
dates drops the time, as `clear()` does, and so does `setValue(null)`. A value with
`times: { start: null, end: null }` removes it in any case.

A host that controls the value can therefore store the dates alone. The picker keeps the time, and a
default shows once the host passes the picked date back. When the user takes the last date out, the
time stays for the next date.

When the controlled value carries `times`, the host decides about them as it does about the dates.
They leave with that value, unless the host answers `onChange` with the reported dates and gives no
`times`. Those dates keep the times that were reported with them. When several changes wait for an
answer, they get the times of the last one.

With `withSeconds` the time row lists the seconds from 00 to 59. Without it a time chosen in the row
is a whole minute. In React the name of the field comes from the `secondLabel` prop of `TimePicker`,
which is `'second'` by default. The vanilla binding takes the word from `Intl.DisplayNames` in the
locale of the picker.

### Calendar layout

| Option               | Type                           | Default               | Description                                                                                                                                                                  |
| -------------------- | ------------------------------ | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `numberOfMonths`     | `number`                       | `1`                   | Months rendered side by side (or stacked when `orientation="vertical"`). Capped at 24. Larger values are reduced, not rejected.                                              |
| `yearRange`          | `number \| { past?, future? }` | `100`                 | How far the year dropdown and the zoomed-out grids reach either side of the visible month. Navigation reach only. It never restricts selection. Each side is capped at 1000. |
| `fixedWeeks`         | `boolean`                      | `true`                | Always emit 6 week rows so the calendar never changes height.                                                                                                                |
| `showOutsideDays`    | `boolean`                      | `true`                | Render leading/trailing days from neighbouring months. Outside cells are always emitted for grid geometry; this controls whether they are shown.                             |
| `selectOutsideDays`  | `boolean`                      | `true`                | Allow clicking those greyed-out days.                                                                                                                                        |
| `showWeekNumbers`    | `boolean`                      | `false`               | Leading ISO-8601 week-number column (`role="rowheader"`).                                                                                                                    |
| `defaultMonth`       | `DateInput`                    | selection, else today | Month the calendar opens on.                                                                                                                                                 |
| `month`              | `DateInput`                    | —                     | Controlled visible month. Pair with `onMonthChange`.                                                                                                                         |
| `restrictNavigation` | `boolean`                      | `true`                | Clamp month navigation to `minDate`/`maxDate` — this is what disables the prev/next chevrons.                                                                                |

### Interaction

| Option              | Type      | Default | Description                                                                 |
| ------------------- | --------- | ------- | --------------------------------------------------------------------------- |
| `allowReverseRange` | `boolean` | `true`  | Picking an end before the start swaps them instead of restarting the range. |
| `toggleOnReselect`  | `boolean` | `true`  | Clicking an already-selected date clears it (`single` / `multiple`).        |
| `resetOnComplete`   | `boolean` | `true`  | After both ends are picked, the next click starts a new range.              |
| `autoAdvance`       | `boolean` | `true`  | Move the active field from `start` to `end` automatically.                  |

With `resetOnComplete: false` a click on a complete range moves the edge that is nearer to the
clicked day. When the range would then break a constraint, see [Constraints](#constraints).

### Content

| Option       | Type                                                | Default                   | Description                                                                                          |
| ------------ | --------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------- |
| `presets`    | `readonly DatePreset[]`                             | `defaultPresetsFor(mode)` | Preset chips. Pass `[]` for none. Use `normalizePresets(['today', …])` to build the array from ids.  |
| `dayMeta`    | `(date: PlainDate) => DayMeta \| undefined \| null` | —                         | Per-day decoration. Called for **every rendered day** on every snapshot — keep it O(1) and memoized. |
| `formatters` | `Partial<Formatters>`                               | `defaultFormatters`       | Override any formatter. Pass a stable object identity.                                               |
| `labels`     | `Partial<Labels>`                                   | `defaultLabels`           | Override any user-visible string. Pass a stable object identity.                                     |

> **Identity matters.** `presets`, `formatters`, `labels`, `dayMeta` and `time` are diffed by
> reference. Define them at module scope or wrap them in `useMemo`, or the engine rebuilds its
> derived state on every render.

### Constraints

All of `DateConstraints` is part of `EngineOptions`.

| Option                   | Type                                                                | Default | Description                                                                                               |
| ------------------------ | ------------------------------------------------------------------- | ------- | --------------------------------------------------------------------------------------------------------- |
| `minDate`                | `DateInput`                                                         | —       | Earliest selectable date, inclusive.                                                                      |
| `maxDate`                | `DateInput`                                                         | —       | Latest selectable date, inclusive.                                                                        |
| `disabledDates`          | `DateInput[] \| DateRangeInput[] \| ((date: PlainDate) => boolean)` | —       | Blocklist.                                                                                                |
| `enabledDates`           | `DateInput[] \| DateRangeInput[] \| ((date: PlainDate) => boolean)` | —       | Allowlist. When present, **only** these dates are selectable.                                             |
| `disabledDaysOfWeek`     | `readonly number[]`                                                 | `[]`    | 0 = Sunday … 6 = Saturday.                                                                                |
| `blockedRanges`          | `readonly DateRangeInput[]`                                         | `[]`    | Contiguous unavailable spans, e.g. already-booked nights. Merged and sorted internally.                   |
| `disablePast`            | `boolean`                                                           | `false` | Shorthand for `minDate: today`.                                                                           |
| `disableFuture`          | `boolean`                                                           | `false` | Shorthand for `maxDate: today`.                                                                           |
| `disableWeekends`        | `boolean`                                                           | `false` | Shorthand for `disabledDaysOfWeek: [0, 6]`.                                                               |
| `minNights`              | `number`                                                            | —       | Range: minimum span. Counted in nights or days per `rangeSemantics`.                                      |
| `maxNights`              | `number`                                                            | —       | Range: maximum span.                                                                                      |
| `minSelections`          | `number`                                                            | —       | `multiple`: minimum count before the selection is complete.                                               |
| `maxSelections`          | `number`                                                            | —       | `multiple`: maximum count.                                                                                |
| `rollingSelection`       | `boolean`                                                           | `false` | At `maxSelections`, drop the date furthest from the new pick instead of ignoring the pick.                |
| `preventCrossingBlocked` | `boolean`                                                           | `true`  | Reject any range whose span crosses a blocked/disabled date, and cap the hover preview at it.             |
| `isDateUnavailable`      | `(date, ctx: ConstraintContext) => boolean \| DayEvaluation`        | —       | Escape hatch, evaluated **last**. Return `true` (or a `DayEvaluation` with `selectable: false`) to block. |

`minNights` and `maxNights` mark days as unavailable only for the **end** pick, which is when an
anchor exists and the active field is `end`. In `range` mode the engine also checks the range a pick
would store against `minNights`, `maxNights` and `preventCrossingBlocked`. A pick that would close a
range that breaks one of them, for example with `autoAdvance: false`, goes to `onInvalidSelection`
and changes nothing. With `resetOnComplete: false`, a click whose moved edge would break one of them
starts a new range on that day, if the day can be a start. A pick that names a field, through
`select(date, { field })` or `parseInput(text, field)`, goes to `onInvalidSelection` instead.

Evaluation order, and therefore the `DisabledReason` you get, is fixed:

`before-min` → `after-max` → `not-in-allowlist` → `disabled-weekday` → `blocked-range` →
`disabled-date` → `min-nights` → `max-nights` → `max-span` → `crosses-blocked` → `custom`.

`max-span` is the answer for a range longer than 10,000 days while `preventCrossingBlocked` is on
and at least one of `disabledDates`, `enabledDates`, `disabledDaysOfWeek`, `disableWeekends` or
`blockedRanges` can reject a day. A range that long is refused without being checked day by day. In
`range` mode the preview band never reaches more than 10,000 days from the first pick.
`max-selections` is never the state of a day. It is reported only through `snapshot.validation`, for
a `multiple` value that holds more dates than `maxSelections`.

With `minSelections` set, a `multiple` selection is complete once it holds that many dates. Until
then `snapshot.isComplete` and `meta.isComplete` are `false` and `onComplete` does not fire. Without
`rollingSelection`, a pick past `maxSelections` leaves the selection as it is and is not reported.

A `disabledDates` or `enabledDates` predicate that throws is reported once through `console.error`.
The day then counts as disabled, or as not on the allowlist. `isDateUnavailable` blocks the day on
any truthy result that is not an object, on an object whose `selectable` is not truthy, and when it
throws. A `message` that is not a string is replaced by the default message. `blockedRanges` and
`disabledDaysOfWeek` are ignored when they are not arrays. A `disabledDates` or `enabledDates` value
that is neither a function nor an array is ignored too.

`ConstraintContext` passed to `isDateUnavailable` is
`{ mode, today, value, activeField, anchor }` — the anchor is the half-picked start, so you can
validate against a pending range.

For a day cell and for a pick, `activeField` and `anchor` describe the next pick.
`snapshot.validation` and the presets ask about a complete range in `range` mode by role instead:
the start with `activeField: 'start'` and `anchor: null`, and the end with `activeField: 'end'` and
the start as `anchor`.

## `<DatePicker>` and the React components

`<DatePicker>` takes **every `EngineOptions` field** plus the presentational props below, and
provides the picker context to its children. The other components are presentational consumers of
`useDatePickerContext()`; they take `className` and `style` and forward refs where sensible.

| Presentational prop  | Type                                           | Default                                                   | Effect                                                                                       |
| -------------------- | ---------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `className`          | `string`                                       |                                                           | Merged onto the `.dpng` root.                                                                |
| `style`              | `CSSProperties`                                |                                                           | Merged onto the `.dpng` root.                                                                |
| `theme`              | `string`                                       |                                                           | Sets `data-theme`. Pairs with the theme stylesheets.                                         |
| `size`               | `'sm' \| 'md' \| 'lg'`                         | `'md'`                                                    | Sets `data-size`, which scales `--dpng-cell-size` and `--dpng-font-size`.                    |
| `variant`            | `'inline' \| 'popover' \| 'modal' \| 'sheet'`  | `'inline'`                                                | Sets `data-variant`.                                                                         |
| `orientation`        | `'horizontal' \| 'vertical'`                   | `'horizontal'`                                            | Sets `data-orientation`. Vertical stacks months into one scrolling column.                   |
| `title`              | `ReactNode`                                    | `labels.title`                                            | Header title.                                                                                |
| `showHeader`         | `boolean`                                      | `true` in range-like modes or with a `title`              | Title row with the duration badge.                                                           |
| `showDurationBadge`  | `boolean`                                      | `true` in range-like modes and `multiple`                 | The `21 nights` pill in the header.                                                          |
| `showFields`         | `boolean`                                      | `true` in range-like modes                                | Check-in / check-out summary fields.                                                         |
| `showNav`            | `boolean`                                      | `true`                                                    | Month navigation row.                                                                        |
| `monthCaptionLayout` | `'label' \| 'dropdown'`                        | `'label'`                                                 | `'dropdown'` swaps the nav caption for month and year `<select>`s.                           |
| `showPresets`        | `boolean`                                      | `true` in `range` mode or with `presets`                  | Preset chip row.                                                                             |
| `showClear`          | `boolean`                                      | `true`                                                    | The `Clear` action. It sits in the preset row, or in the footer when there is no preset row. |
| `showFooter`         | `boolean`                                      | `true` when `autoApply` is off or `showTodayButton` is on | Footer row.                                                                                  |
| `showTodayButton`    | `boolean`                                      | `false`                                                   | `Today` action in the footer.                                                                |
| `autoApply`          | `boolean`                                      | `true`, except for `modal` and `sheet`                    | When off, the footer shows `Apply`, and `Cancel` for a non-inline variant.                   |
| `closeOnComplete`    | `boolean`                                      | `true` for a non-inline variant with `autoApply`          | Close a non-inline picker once the selection is complete.                                    |
| `open`               | `boolean`                                      |                                                           | Controlled open state of a non-inline variant.                                               |
| `defaultOpen`        | `boolean`                                      | `false`                                                   | Uncontrolled initial open state.                                                             |
| `onOpenChange`       | `(open: boolean) => void`                      |                                                           | Called when the picker opens or closes.                                                      |
| `trigger`            | `ReactNode`                                    | a summary button                                          | The element that opens a non-inline picker.                                                  |
| `placement`          | `PopoverPlacement`                             | `'bottom-start'`                                          | Preferred popover placement. It flips when it does not fit.                                  |
| `portalContainer`    | `Element \| DocumentFragment \| null`          | `document.body`                                           | Where a non-inline picker is portalled.                                                      |
| `renderDay`          | `(day: DayInfo, props) => ReactNode`           |                                                           | Replaces the whole day cell. `props` are the built DOM props to spread.                      |
| `renderDayContent`   | `(day: DayInfo) => ReactNode`                  |                                                           | Replaces the contents of the day button and keeps its behaviour.                             |
| `renderHeader`       | `(picker: UseDatePickerReturn) => ReactNode`   |                                                           | Replaces the header row.                                                                     |
| `renderFooter`       | `(picker: UseDatePickerReturn) => ReactNode`   |                                                           | Replaces the footer row.                                                                     |
| `renderPreset`       | `(preset: ResolvedPreset, props) => ReactNode` |                                                           | Replaces a preset chip.                                                                      |
| `renderMonthCaption` | `(month: MonthInfo) => ReactNode`              |                                                           | Replaces a month caption.                                                                    |
| `footerContent`      | `ReactNode`                                    | `snapshot.summary`                                        | Content of the footer info region.                                                           |
| `children`           | `ReactNode`                                    |                                                           | Rendered inside the card, after everything else.                                             |

The time row shows when `time.enabled` is `true`. `Cancel` restores the value the panel opened
with, including its times. When that value had no time, `Cancel` removes the time chosen since.
`Apply` stays disabled until the selection is complete. In `range` mode it also stays disabled
while `snapshot.validation.valid` is `false`, and the footer then shows
`snapshot.validation.message` in place of the summary. `footerContent` wins over both texts. In
`single`, `multiple`, `week`, `month`, `quarter` and `year` mode `Apply` waits only for a complete
selection.

### Component list

| Component       | Renders                                                                           |
| --------------- | --------------------------------------------------------------------------------- |
| `DatePicker`    | Everything, and provides the context. The only component that creates state.      |
| `Calendar`      | The months wrapper (`.dpng-months`) containing one `MonthGrid` per visible month. |
| `MonthGrid`     | One month: `role="grid"`, its weekday row and its day cells.                      |
| `DayCell`       | A single day button with every state class, data attribute and ARIA flag.         |
| `WeekdayRow`    | The `M T W T F S S` header row.                                                   |
| `CalendarNav`   | Month caption, prev/next chevrons, optional month/year selects.                   |
| `CalendarZoom`  | The grid of months, years or decades shown when `view` is not `'day'`.            |
| `DateFields`    | The check-in / check-out summary fields with the active underline.                |
| `DurationBadge` | The `21 nights` pill.                                                             |
| `PresetList`    | The preset chip row plus the `Clear` action.                                      |
| `PickerFooter`  | Footer with `Today` / `Cancel` / `Apply`.                                         |
| `DateInput`     | A free-text, locale-aware date input bound to one field.                          |
| `TimePicker`    | The time selects.                                                                 |
| `Popover`       | The floating panel, backdrop and focus trap used by the non-inline variants.      |

### Context

```tsx
import { DatePickerProvider, useDatePickerContext } from 'datepicker-nextgen';
```

| Symbol                 | Signature                                                                                |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| `DatePickerProvider`   | `(props: DatePickerProviderProps) => ReactNode`                                          |
| `useDatePickerContext` | `() => UseDatePickerReturn` — throws with a helpful message when used outside a provider |
| `DatePickerContext`    | The raw context, for advanced composition and test harnesses                             |

`DatePickerProviderProps` is `Omit<UseDatePickerOptions, 'value'>` plus:

| Prop       | Type                                | Description                                                                 |
| ---------- | ----------------------------------- | --------------------------------------------------------------------------- |
| `picker`   | `UseDatePickerReturn`               | An existing picker to adopt. Wins over `value`.                             |
| `value`    | `ValueInput \| UseDatePickerReturn` | Either the controlled selection or a picker to adopt — told apart by shape. |
| `children` | `ReactNode`                         |                                                                             |

## `useDatePicker`

```ts
function useDatePicker(options?: UseDatePickerOptions): UseDatePickerReturn;

type UseDatePickerOptions = EngineOptions;
```

Creates exactly one engine for the component's lifetime, mirrors it through
`useSyncExternalStore`, and never touches `window` or `document` during render (SSR-safe,
StrictMode-safe). Returns:

| Field                            | Type                  | Description                                                        |
| -------------------------------- | --------------------- | ------------------------------------------------------------------ |
| `engine`                         | `DatePickerEngineApi` | The imperative surface.                                            |
| `snapshot`                       | `CalendarSnapshot`    | Everything a renderer needs. Referentially stable between changes. |
| `actions`                        | `DatePickerActions`   | Pre-bound, referentially stable engine methods.                    |
| `getRootProps` … `getInputProps` | prop getters          | See below.                                                         |

`DatePickerActions` mirrors the engine: `select`, `clear`, `applyPreset`, `goToMonth`, `nextMonth`,
`previousMonth`, `goToToday`, `setActiveField`, `setView`, `focusDate`, `hover`, `setValue`,
`setTime`, `parseInput`. `zoomOut` and `zoomIn` are not among them. Call those on `engine`.

Callbacks (`onChange` and friends) are installed once as stable forwarders, so an inline arrow
function never causes a resync. All other options are diffed key by key against the previous render.

## Prop getters

Every getter accepts an optional props object and merges it: `className` concatenates, `style`
shallow-merges, `onX` handlers **chain with yours first** (call `preventDefault()` in your handler
to suppress the built-in behaviour), everything else overrides.

```ts
getRootProps<T extends Record<string, unknown>>(props?: T): T & Record<string, unknown>;
getCalendarProps(props?): Record<string, unknown>;
getGridProps(month: MonthInfo, props?): Record<string, unknown>;
getDayProps(day: DayInfo, props?): Record<string, unknown>;
getPreviousMonthProps(props?): Record<string, unknown>;
getNextMonthProps(props?): Record<string, unknown>;
getPresetProps(preset: ResolvedPreset, props?): Record<string, unknown>;
getClearProps(props?): Record<string, unknown>;
getFieldProps(field: 'start' | 'end', props?): Record<string, unknown>;
getInputProps(field: 'start' | 'end', props?): Record<string, unknown>;
```

| Getter                                        | Produces                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `getRootProps`                                | `className="dpng"`, `dir`, `data-mode`, `data-months`, `data-selecting`, and the `onKeyDown` that routes keys to the engine (it deliberately does not claim keys typed into an input, or Enter/Space on a button that is not a day cell).                                                                                                          |
| `getCalendarProps`                            | `className="dpng-months"`, `role="group"`, `aria-label`, `data-months`, `onMouseLeave` that drops the hover preview. Never `role="application"` — that would break screen-reader table navigation inside the grid.                                                                                                                                 |
| `getGridProps`                                | `className="dpng-grid"`, `role="grid"`, `aria-label` (the month label), `aria-multiselectable` in `multiple` mode, `data-month`, a stable `id`.                                                                                                                                                                                                    |
| `getDayProps`                                 | `type="button"`, `role="gridcell"`, `id`, the full state class string, `tabIndex`, `aria-disabled` / `aria-selected` / `aria-current` / `aria-label`, `title` and `style` from `dayMeta`, every `data-*` state flag, and `onClick` / `onMouseEnter` / `onFocus`. **Not** `disabled` — unavailable days must stay reachable by the roving tabindex. |
| `getPreviousMonthProps` / `getNextMonthProps` | `type="button"`, nav classes, `aria-label` from `labels`, `disabled` from `canGoPrevious` / `canGoNext`, `data-direction`, `onClick`.                                                                                                                                                                                                              |
| `getPresetProps`                              | `type="button"`, `dpng-preset` + `--active` / `--disabled`, `dir="auto"`, `aria-pressed`, `disabled`, `title` (the resolved hint, or the preset's own `hint`, when it is text), `data-preset`, `data-active`, `data-disabled`, `onClick`.                                                                                                          |
| `getClearProps`                               | `type="button"`, `dpng-button dpng-button--ghost`, `aria-label`, `disabled` from `canClear`, `data-action="clear"`, `onClick`.                                                                                                                                                                                                                     |
| `getFieldProps`                               | `type="button"`, `dpng-field` + `--active` / `--filled` / `--invalid`, `aria-pressed`, `aria-label`, `data-field` / `data-active` / `data-filled` / `data-invalid`, `onClick` that sets the active field.                                                                                                                                          |
| `getInputProps`                               | A controlled text input: `value` (a locale-formatted date, or the user's uncommitted draft), `placeholder` from the locale, `inputMode="numeric"`, `aria-invalid`, and `onChange` / `onBlur` / `onKeyDown`. Enter commits, Escape reverts the draft, and key events other than `Tab` are stopped so the calendar's shortcuts do not eat typing.    |

Day `data-*` flags, all present-or-absent with the value `"true"`: `data-today`, `data-selected`,
`data-range-start`, `data-range-end`, `data-in-range`, `data-preview`, `data-preview-start`,
`data-preview-end`, `data-disabled`, `data-blocked`, `data-outside`, `data-weekend`,
`data-holiday`, `data-hovered`, `data-focused`. Plus `data-date` with the ISO key.

## Engine API

```ts
import { createDatePicker, DatePickerEngine } from 'datepicker-nextgen/core';

const engine = createDatePicker(options?: EngineOptions): DatePickerEngineApi;
// `DatePickerEngine` is the class behind it, exported for subclassing and instanceof checks.
```

| Method                        | Signature                                                        | Notes                                                                                                                                                                                                        |
| ----------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `getSnapshot`                 | `() => CalendarSnapshot`                                         | Memoized; the same reference is returned until state or options change, which is what `useSyncExternalStore` requires.                                                                                       |
| `subscribe`                   | `(listener: () => void) => () => void`                           | Called synchronously after each mutation. Returns an unsubscribe.                                                                                                                                            |
| `setOptions`                  | `(options: Partial<EngineOptions>) => void`                      | Shallow-merged. If the new options cannot be resolved and the call throws, the previous options stay in force.                                                                                               |
| `getOptions`                  | `() => Required<Pick<EngineOptions, 'mode'>> & EngineOptions`    |                                                                                                                                                                                                              |
| `select`                      | `(date: DateInput, opts?: { field?: ActiveField }) => void`      | Runs constraints first. A rejection calls `onInvalidSelection` and changes nothing. A `field` that is not `'start'` or `'end'` is ignored.                                                                   |
| `hover`                       | `(date: DateInput \| null) => void`                              | Drives the range preview.                                                                                                                                                                                    |
| `focusDate`                   | `(date: DateInput, opts?: { scrollIntoView?: boolean }) => void` | Moves the roving focus; pulls the view along unless `scrollIntoView: false`.                                                                                                                                 |
| `moveFocus`                   | `(step: FocusStep) => void`                                      |                                                                                                                                                                                                              |
| `clear`                       | `() => void`                                                     |                                                                                                                                                                                                              |
| `setValue`                    | `(value: ValueInput, reason?: ChangeReason) => void`             | Default reason `'controlled'`.                                                                                                                                                                               |
| `getValue`                    | `<T = SelectionValue>() => T`                                    | Projected through `valueAdapter` and the mode.                                                                                                                                                               |
| `applyPreset`                 | `(presetId: string) => void`                                     |                                                                                                                                                                                                              |
| `setActiveField`              | `(field: 'start' \| 'end') => void`                              |                                                                                                                                                                                                              |
| `setView`                     | `(view: CalendarView) => void`                                   | `'day'`, `'month'`, `'year'` or `'decade'`. Any other value is ignored.                                                                                                                                      |
| `zoomOut`                     | `() => void`                                                     | Steps out one level, from `day` to `month` to `year` to `decade`. Does nothing at `decade`.                                                                                                                  |
| `zoomIn`                      | `(date?: DateInput) => void`                                     | Steps in one level and moves the view to `date` when one is given. Does nothing at `day`.                                                                                                                    |
| `goToMonth`                   | `(date: DateInput) => void`                                      |                                                                                                                                                                                                              |
| `nextMonth` / `previousMonth` | `(count?: number) => void`                                       | Default `1`.                                                                                                                                                                                                 |
| `goToToday`                   | `() => void`                                                     | Clamped into `minDate`/`maxDate`.                                                                                                                                                                            |
| `setTime`                     | `(field: ActiveField, time: PlainTime \| null) => void`          | Clamped into `time.minTime`/`maxTime`. The engine never freezes or changes the object you pass.                                                                                                              |
| `parseInput`                  | `(text: string, field?: ActiveField) => boolean`                 | Routes parsed text through the normal selection path, so typed dates obey the same constraints as clicked ones. In a range mode with no `field`, parses both halves.                                         |
| `handleKeyDown`               | `(event: KeyboardLike) => boolean`                               | Returns `true` when it handled the key (and calls `preventDefault` if present). Escape returns `true` without changing state — the core has no open/closed concept, so the binding acts on the return value. |
| `destroy`                     | `() => void`                                                     | Drops listeners and caches; the engine is inert afterwards.                                                                                                                                                  |

In `week`, `month`, `quarter` and `year` mode `parseInput` reads text that names two days of one
unit, such as the text an attached input shows for a week, as that unit. The first of the two days
has to be a day that can be picked.

Text that names the selected date, both ends of the selected range or the selected week, month,
quarter or year keeps it, whatever `toggleOnReselect` says. In `range` mode text with one date and
no `field` starts a new range on that date, also when it is the start of the selected range. With
`autoAdvance: false` it closes a range that has only a start, as a click does. In `multiple` mode a
typed date toggles as a click does.

`KeyboardLike` is a structural type (`{ key, shiftKey?, metaKey?, ctrlKey?, altKey?, preventDefault?, stopPropagation? }`)
so the core never depends on the DOM. A React `KeyboardEvent` satisfies it as is.

`FocusStep`: `day-next`, `day-previous`, `week-next`, `week-previous`, `week-start`, `week-end`,
`month-next`, `month-previous`, `month-start`, `month-end`, `year-next`, `year-previous`.

## CalendarSnapshot

Everything a renderer needs, recomputed once per state change.

| Field           | Type                                                                                 | Description                                                                 |
| --------------- | ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| `mode`          | `SelectionMode`                                                                      |                                                                             |
| `view`          | `'day' \| 'month' \| 'year' \| 'decade'`                                             | Current picker view.                                                        |
| `zoom`          | `ZoomState`                                                                          | The zoomed-out grid for `view`. See below.                                  |
| `locale`        | `string`                                                                             | The resolved BCP-47 tag in canonical form (never `'auto'`).                 |
| `direction`     | `'ltr' \| 'rtl'`                                                                     | Derived from the locale; put it on `dir`.                                   |
| `today`         | `PlainDate`                                                                          | As resolved by `today` / `timeZone`.                                        |
| `months`        | `readonly MonthInfo[]`                                                               | One per visible month.                                                      |
| `weekdays`      | `readonly WeekdayInfo[]`                                                             | Header row, already rotated to `firstDayOfWeek`.                            |
| `value`         | `SelectionValue`                                                                     | The internal selection.                                                     |
| `focusedDate`   | `PlainDate`                                                                          | The roving-tabindex date.                                                   |
| `hoveredDate`   | `PlainDate \| null`                                                                  |                                                                             |
| `activeField`   | `'start' \| 'end'`                                                                   | Which half the next click fills.                                            |
| `anchor`        | `PlainDate \| null`                                                                  | The half-picked start, or `null`.                                           |
| `isSelecting`   | `boolean`                                                                            | A range is mid-pick.                                                        |
| `isComplete`    | `boolean`                                                                            | In `multiple` mode this waits for `minSelections` dates.                    |
| `isEmpty`       | `boolean`                                                                            |                                                                             |
| `duration`      | `number`                                                                             | Nights or days in the range; count of dates in `multiple`.                  |
| `durationLabel` | `string`                                                                             | e.g. `"21 nights"`.                                                         |
| `summary`       | `string`                                                                             | e.g. `"Sep 4 – Sep 25, 2026 · 21 nights"`.                                  |
| `startLabel`    | `string`                                                                             | Field value text, or the empty-value label.                                 |
| `endLabel`      | `string`                                                                             |                                                                             |
| `canGoPrevious` | `boolean`                                                                            |                                                                             |
| `canGoNext`     | `boolean`                                                                            |                                                                             |
| `canClear`      | `boolean`                                                                            |                                                                             |
| `presets`       | `readonly ResolvedPreset[]`                                                          | Already resolved: `disabled`, `resolvedHint`, bound `isActive`.             |
| `years`         | `readonly { year: number; label: string; disabled: boolean; isCurrent: boolean }[]`  | For the year view / dropdown.                                               |
| `monthOptions`  | `readonly { month: number; label: string; disabled: boolean; isCurrent: boolean }[]` |                                                                             |
| `labels`        | `Labels`                                                                             | Fully resolved.                                                             |
| `validation`    | `{ valid: boolean; reason?: DisabledReason; message?: string }`                      | Verdict on the current selection in any mode (day rules, span, date count). |
| `announcement`  | `string`                                                                             | Live-region text for assistive tech.                                        |

`zoom` is `{ level, label, canZoomOut, canZoomIn, cells }`. `cells` is empty at the `day` level.
At the other levels it holds one `ZoomCell` per month, year or decade: `{ key, label, date,
isCurrent, isSelected, disabled, tabIndex, ariaLabel }`.

`validation` is the verdict on the stored selection in every mode, however the value arrived. A
`value`, a `defaultValue` or a `setValue()` call does not go through the checks a pick goes
through, so this is where a value that breaks a rule is reported. A picked date or date list is
judged as well, so one that becomes unavailable after the pick is reported too. A complete range
answers to the day rules and `isDateUnavailable` on both ends, then to `minNights`, `maxNights`, the
10,000 day limit and the crossing check. In `range` mode `isDateUnavailable` is asked about the
start as a start pick and about the end as an end pick from that start, whichever field is active.
In the `week`, `month`, `quarter` and `year` modes it is asked about both ends under the context of
the next pick. A range with one end answers only to the day rules and `isDateUnavailable` for that
end, so a half-picked range is never reported as too short. A single date or a date list fails on
its first unavailable date. In `multiple` mode a list longer than `maxSelections` fails with
`max-selections`.

In `week`, `month`, `quarter` and `year` mode a click is judged on the clicked day. The verdict
judges the first day and the last day of the unit, and the days between them while
`preventCrossingBlocked` is on. A unit that a bound or a day rule cuts into is therefore reported as
not valid although the click was accepted. `Apply` does not wait for the verdict in those modes.

While `valid` is `false`, both bindings flag the end field as invalid where one is drawn. In `range`
mode they also keep the `Apply` button disabled. In every other mode `Apply` waits only for a
complete selection. The vanilla footer shows `message` in every mode, and the React footer shows it
in `range` mode.

In `multiple` mode a list of up to 100 dates is judged each time the snapshot is rebuilt, which
happens after every change of state or options. A longer list keeps its verdict until the list, a
constraint option or the active field changes. When the answers of `isDateUnavailable` or of a
`disabledDates` function change on their own, pass a new function so that a long list is judged
again.

The `SelectionValue` in `snapshot.value` and in the `onChange` and `onComplete` arguments is
frozen, along with its dates and times. With the default adapter the dates that `getValue()`
returns are the same frozen objects. A write to one throws a `TypeError` in strict mode, so copy
before you sort or edit. The engine never freezes a value, a date or a time object you pass in.

## MonthInfo, WeekInfo, WeekdayInfo

`MonthInfo`

| Field                              | Type                     | Description                                          |
| ---------------------------------- | ------------------------ | ---------------------------------------------------- |
| `date`                             | `PlainDate`              | First day of the month.                              |
| `key`                              | `string`                 | Stable key.                                          |
| `year` / `month`                   | `number`                 | `month` is 1-12.                                     |
| `label`                            | `string`                 | `"September 2026"`.                                  |
| `monthLabel` / `yearLabel`         | `string`                 | `"September"` / `"2026"`.                            |
| `weeks`                            | `readonly WeekInfo[]`    | Row-based layout.                                    |
| `days`                             | `readonly DayInfo[]`     | The same days flat, for CSS-grid layouts.            |
| `weekdays`                         | `readonly WeekdayInfo[]` |                                                      |
| `index`                            | `number`                 | Position in the visible strip.                       |
| `isFirstVisible` / `isLastVisible` | `boolean`                | Use these to decide which month shows which chevron. |

`WeekInfo`: `{ key, isoWeek, weekNumberLabel, days, isSelected }`.

`WeekdayInfo`: `{ weekday, short, abbreviated, long, isWeekend }` — `short` is the narrow form
(`"M"`), `abbreviated` is `"Mon"`, `long` is `"Monday"`.

## DayInfo

| Field                                           | Type                          | Description                                                         |
| ----------------------------------------------- | ----------------------------- | ------------------------------------------------------------------- |
| `date`                                          | `PlainDate`                   |                                                                     |
| `key`                                           | `string`                      | ISO `YYYY-MM-DD`; safe as a React `key`.                            |
| `label`                                         | `string`                      | Localized day-of-month text.                                        |
| `dayOfMonth`                                    | `number`                      |                                                                     |
| `weekday`                                       | `number`                      | 0 = Sunday.                                                         |
| `isoWeek`                                       | `number`                      | ISO-8601 week number.                                               |
| `inCurrentMonth`                                | `boolean`                     | False for borrowed neighbouring-month days.                         |
| `isToday`                                       | `boolean`                     |                                                                     |
| `isWeekend`                                     | `boolean`                     | Per the locale's weekend days, not hard-coded Sat/Sun.              |
| `isSelected`                                    | `boolean`                     |                                                                     |
| `isRangeStart` / `isRangeEnd` / `isInRange`     | `boolean`                     |                                                                     |
| `isPreview` / `isPreviewStart` / `isPreviewEnd` | `boolean`                     | Hover/keyboard preview of the range being drawn.                    |
| `isDisabled`                                    | `boolean`                     | Not selectable, for any reason.                                     |
| `isBlocked`                                     | `boolean`                     | Specifically inside a `blockedRanges` span.                         |
| `isOutsideBounds`                               | `boolean`                     | Outside `minDate`/`maxDate`.                                        |
| `isFocused` / `isHovered`                       | `boolean`                     |                                                                     |
| `isHoliday`                                     | `boolean`                     | From `dayMeta().holiday`. Themed, still selectable.                 |
| `isWeekStart` / `isWeekEnd`                     | `boolean`                     | First/last cell of its display week — used to round the range band. |
| `disabledReason`                                | `DisabledReason \| undefined` |                                                                     |
| `disabledMessage`                               | `string \| undefined`         | Human-readable; good for a tooltip.                                 |
| `meta`                                          | `DayMeta \| undefined`        | Whatever `dayMeta` returned.                                        |
| `tabIndex`                                      | `0 \| -1`                     | Exactly one day per calendar is `0`.                                |
| `ariaLabel`                                     | `string`                      | Full localized label plus a state suffix when disabled or selected. |
| `ariaSelected`                                  | `boolean`                     |                                                                     |
| `ariaDisabled`                                  | `boolean`                     |                                                                     |
| `ariaCurrent`                                   | `'date' \| undefined`         |                                                                     |

`DisabledReason`: `before-min`, `after-max`, `disabled-date`, `not-in-allowlist`,
`disabled-weekday`, `blocked-range`, `min-nights`, `max-nights`, `max-span`, `crosses-blocked`,
`max-selections`, `custom`.

## DayMeta

Returned from `dayMeta(date)` and surfaced on `DayInfo.meta`.

| Field             | Type                                                       | Rendered as                                                         |
| ----------------- | ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `note`            | `string`                                                   | `.dpng-day__note` under the day number, e.g. `"$248"`.              |
| `dots`            | `readonly (string \| { color: string; label?: string })[]` | Up to 3 `.dpng-day__dot`s.                                          |
| `badge`           | `string \| number`                                         | `.dpng-day__badge` in the cell corner.                              |
| `tooltip`         | `string`                                                   | Native `title` + ARIA description.                                  |
| `className`       | `string`                                                   | Merged onto the cell.                                               |
| `style`           | `Record<string, string \| number>`                         | Inline style on the cell. Prefer CSS variables.                     |
| `holiday`         | `string`                                                   | Sets `isHoliday` and `data-holiday`; the day stays selectable.      |
| _(anything else)_ | `unknown`                                                  | Index signature — carry your own data through to a custom renderer. |

## Constraints

```ts
import {
  resolveConstraints,
  evaluateDate,
  isSelectable,
  evaluateRange,
  findSelectable,
  nextBlockedAfter,
  previousBlockedBefore,
  clampSelection,
  alwaysSelectable,
} from 'datepicker-nextgen/core';
```

| Export                  | Signature                                                                                                 | Purpose                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `resolveConstraints`    | `(input: DateConstraints & { rangeSemantics?: RangeSemantics }, today: PlainDate) => ResolvedConstraints` | Compile options into fast predicates once.                                        |
| `evaluateDate`          | `(date, c: ResolvedConstraints, ctx: ConstraintContext) => DayEvaluation`                                 | Full evaluation, including range-relative rules.                                  |
| `isSelectable`          | `(date, c, ctx) => boolean`                                                                               | Cheap boolean form.                                                               |
| `evaluateRange`         | `(range: DateRange, c, ctx) => DayEvaluation`                                                             | Validates a complete range: both ends, span bounds and no blocked date inside.    |
| `findSelectable`        | `(from, c, ctx, direction: 1 \| -1) => PlainDate \| null`                                                 | Nearest selectable date, walking at most 366 steps.                               |
| `nextBlockedAfter`      | `(from, c, limit = 366) => PlainDate \| null`                                                             | First unavailable date strictly after `from`. Caps hover previews.                |
| `previousBlockedBefore` | `(from, c, limit = 366) => PlainDate \| null`                                                             | Mirror, walking backwards.                                                        |
| `clampSelection`        | `(value: SelectionValue, c, ctx) => SelectionValue \| null`                                               | Force a value inside the constraints, or `null` when impossible. Used by presets. |
| `alwaysSelectable`      | `ResolvedConstraints`                                                                                     | Permissive frozen default.                                                        |

`ResolvedConstraints` exposes `minDate`, `maxDate`, `isDisabled`, `isAllowed`, `blockedRanges`,
`disabledDaysOfWeek`, `minNights`, `maxNights`, `minSelections`, `maxSelections`,
`rollingSelection`, `preventCrossingBlocked`, `custom`, `rangeSemantics`.

> The blocked walkers consider only the _day_ rules (bounds, weekday mask, blocked ranges,
> block/allow lists) — never `minNights`/`maxNights` (properties of a span, not a day) and never
> `isDateUnavailable` (which needs a context describing a pick). If you want a predicate to cap
> hover previews, put it in `disabledDates`, not in `isDateUnavailable`.
>
> A walk that has to check a day rule looks at no more than 10,000 days, whatever the `limit`. Past
> that many days `null` means the days were not looked at. With only `minDate` and `maxDate` set
> there is no walk, so this limit does not apply and only `limit` counts.

`evaluateDate` and `evaluateRange` answer `max-span` for a span longer than 10,000 days whose days
would have to be read for the crossing check. `clampSelection` works within the same limit. With
`preventCrossingBlocked` on and a day rule to check, it cuts a range to at most 10,000 days from
its start. With crossing allowed, it returns `null` when the range end and the 10,000 days before
it are all unavailable.

`evaluateRange` and `clampSelection` put every date to `isDateUnavailable` under the `ctx` you pass.
Only the engine reads a stored range by role, as described for `validation` under
[CalendarSnapshot](#calendarsnapshot).

## Presets

```ts
import {
  builtInPresets,
  getPreset,
  normalizePresets,
  resolvePresets,
  createPreset,
  toDatePreset,
  nightsPreset,
  daysPreset,
  lastNDaysPreset,
  nextNDaysPreset,
  weekendPreset,
  monthPreset,
  quarterPreset,
  yearPreset,
  bookingPresets,
  analyticsPresets,
  schedulingPresets,
  defaultPresetsFor,
  normalizePresetResult,
} from 'datepicker-nextgen/core';
```

### Built-in ids

| id             | Label        | Produces                   |
| -------------- | ------------ | -------------------------- |
| `today`        | Today        | Today                      |
| `tomorrow`     | Tomorrow     | Tomorrow                   |
| `yesterday`    | Yesterday    | Yesterday                  |
| `this-weekend` | Weekend      | The upcoming Fri → Sun     |
| `next-weekend` | Next weekend | The Fri → Sun after that   |
| `3-nights`     | 3 nights     | Anchor → anchor + 3 days   |
| `1-week`       | 1 week       | Anchor → anchor + 7 days   |
| `2-weeks`      | 2 weeks      | Anchor → anchor + 14 days  |
| `1-month`      | 1 month      | Anchor → anchor + 1 month  |
| `last-7-days`  | Last 7 days  | 7-day window ending today  |
| `last-30-days` | Last 30 days | 30-day window ending today |
| `last-90-days` | Last 90 days | 90-day window ending today |
| `this-week`    | This week    | The current display week   |
| `next-week`    | Next week    | The following display week |
| `this-month`   | This month   | Calendar month             |
| `last-month`   | Last month   | Calendar month             |
| `next-month`   | Next month   | Calendar month             |
| `this-quarter` | This quarter | Calendar quarter           |
| `last-quarter` | Last quarter | Calendar quarter           |
| `this-year`    | This year    | Jan 1 → Dec 31             |
| `year-to-date` | Year to date | Jan 1 → today              |
| `next-monday`  | Next Monday  | Strictly after today       |
| `in-2-weeks`   | In 2 weeks   | Today + 14 days            |

"Anchor" means the half-picked check-in, falling back to the current range start, then today — so
tapping _1 week_ after choosing a check-in extends from that check-in.

### Bundles

| Export                    | Contents                                                                                                                        |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `bookingPresets`          | `this-weekend`, `3-nights`, `1-week`, `2-weeks`                                                                                 |
| `analyticsPresets`        | `today`, `yesterday`, `last-7-days`, `last-30-days`, `last-90-days`, `this-month`, `last-month`, `this-quarter`, `year-to-date` |
| `schedulingPresets`       | `today`, `tomorrow`, `next-week`, `next-monday`, `in-2-weeks`, `next-month`                                                     |
| `defaultPresetsFor(mode)` | `range` → `bookingPresets`; `single` → today / tomorrow / next-monday; every other mode → `[]`                                  |

### Factories

| Function          | Signature                                                                                                 |
| ----------------- | --------------------------------------------------------------------------------------------------------- |
| `createPreset`    | `(def: DatePreset) => DatePreset` — validates and freezes. Throws on a missing `id` or `getValue`.        |
| `toDatePreset`    | `(id: string, label: string, getValue: DatePreset['getValue']) => DatePreset`                             |
| `nightsPreset`    | `(nights: number, options?: DurationPresetOptions) => DatePreset`                                         |
| `daysPreset`      | `(days: number, options?: DurationPresetOptions) => DatePreset`                                           |
| `lastNDaysPreset` | `(days: number, options?: WindowPresetOptions) => DatePreset`                                             |
| `nextNDaysPreset` | `(days: number, options?: WindowPresetOptions) => DatePreset`                                             |
| `weekendPreset`   | `(options?: UnitPresetOptions & { offset?: number }) => DatePreset` — `offset` 0 = this weekend, 1 = next |
| `monthPreset`     | `(offset: number, options?: UnitPresetOptions) => DatePreset` — 0 = this month, -1 = last                 |
| `quarterPreset`   | `(offset: number, options?: UnitPresetOptions) => DatePreset`                                             |
| `yearPreset`      | `(offset: number, options?: UnitPresetOptions) => DatePreset`                                             |

`DurationPresetOptions`: `{ id?, label?, hint?, from?: 'today' | 'anchor' | 'focused' }` (default
`'anchor'`). `WindowPresetOptions`: `{ id?, label?, hint?, includeToday? }` (default `true`).
`UnitPresetOptions`: `{ id?, label?, hint? }`.

### Resolution

| Function                | Signature                                                                                   | Notes                                                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `getPreset`             | `(id: string) => DatePreset \| undefined`                                                   | Built-in ids only. Any other value, a non-string included, gives `undefined`.                                        |
| `normalizePresets`      | `(input?: readonly (DatePreset \| string)[]) => DatePreset[]`                               | Accepts presets, built-in ids or a mix. Unknown ids, malformed entries and duplicates are dropped.                   |
| `resolvePresets`        | `(presets, ctx: PresetContext, value: SelectionValue, locale?: string) => ResolvedPreset[]` | One `getValue` per preset per snapshot. A preset that throws disables its own chip instead of breaking the calendar. |
| `normalizePresetResult` | `(result, mode) => SelectionValue \| null`                                                  | Coerces any `getValue` return shape into a `SelectionValue`.                                                         |

### Writing one

```ts
import { createPreset } from 'datepicker-nextgen/core';
import { addDays } from 'datepicker-nextgen/core';

export const blackFriday = createPreset({
  id: 'black-friday',
  label: 'Black Friday week',
  group: 'Campaigns',
  shortcut: 'b',
  getValue: (ctx) =>
    ctx.clamp({
      dates: [],
      range: { start: ctx.today, end: addDays(ctx.today, 6) },
    }),
});
```

`getValue(ctx: PresetContext)` receives `{ today, mode, value, anchor, focusedDate, firstDayOfWeek,
rangeSemantics, clamp }`. **Always** use `ctx.today` and `ctx.clamp`, never `new Date()` — that is
what makes presets testable and timezone-safe. Return `null` to disable the chip. `clamp` returns
`null` when the value cannot be made valid, which disables the chip too (or hides it, with
`hideWhenInvalid: true`).

`ResolvedPreset` adds `disabled`, `resolvedHint` (a localized preview of the value it would produce)
and a bound `isActive`.

Both bindings write `label` and the hint as text. A `label` that is not a string or a finite number
shows the preset `id` instead. A hint that is not a string or a finite number is left out. The
vanilla chip prints the hint. In React it is the `title` of the chip, and `PresetList` also prints
it with `showHints`.

## Selection

Pure state transitions, exported so you can reuse them outside the engine.

| Export                | Signature                                                    |
| --------------------- | ------------------------------------------------------------ |
| `emptySelection`      | `() => SelectionValue`                                       |
| `normalizeValueInput` | `(input: ValueInput, mode: SelectionMode) => SelectionValue` |
| `isSelectionEmpty`    | `(value: SelectionValue) => boolean`                         |
| `isSelectionComplete` | `(value, mode, minSelections?: number \| null) => boolean`   |
| `selectionEquals`     | `(a: SelectionValue, b: SelectionValue) => boolean`          |
| `selectionDuration`   | `(value, mode, semantics: RangeSemantics) => number`         |
| `selectionDates`      | `(value, mode) => PlainDate[]`                               |
| `applySelection`      | `(request: SelectionRequest) => SelectionResult`             |
| `computePreviewRange` | `(anchor, hovered, opts) => DateRange \| null`               |
| `unitRangeFor`        | `(date, mode, firstDayOfWeek) => DateRange`                  |
| `withTimes`           | `(value, times) => SelectionValue`                           |

`isSelectionComplete` takes an optional third argument, `minSelections`. In `multiple` mode the
value is complete once it holds that many dates. When it is left out, is `null` or is not above 1,
one date is enough.

`SelectionRequest` is `{ mode, value, date, activeField, anchor, firstDayOfWeek, options }` where
`options` is `{ allowReverseRange, toggleOnReselect, resetOnComplete, autoAdvance, maxSelections,
minSelections?, rollingSelection, rangeSemantics }`. `SelectionResult` is `{ value, reason,
isComplete, activeField, anchor, changed }`. `applySelection` does not check a day against the
constraints. The engine checks the picked day before it calls `applySelection`. In `range` mode it
then checks the range that comes back against the span rules before it stores it.

## Keyboard

| Export                  | Signature                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------ |
| `resolveKeyboardIntent` | `(event: KeyboardLike, opts: { rtl: boolean; presetShortcuts?: readonly string[] }) => KeyboardIntent` |
| `applyFocusStep`        | `(date: PlainDate, step: FocusStep, firstDayOfWeek: number) => PlainDate`                              |
| `keyboardShortcuts`     | `readonly { keys: string; description: string }[]`                                                     |

`KeyboardIntent` is `{ type: 'move', step } | { type: 'select' } | { type: 'clear' } |
{ type: 'close' } | { type: 'today' } | { type: 'preset', shortcut } | null`. `null` means "let it
bubble" — the picker never swallows keys it does not own. See
[accessibility.md](./accessibility.md) for the binding table.

## Calendar builder

| Export              | Signature                                                                       |
| ------------------- | ------------------------------------------------------------------------------- |
| `buildMonths`       | `(input: BuildCalendarInput) => MonthInfo[]`                                    |
| `buildWeekdays`     | `(locale, firstDayOfWeek, weekendDays) => WeekdayInfo[]`                        |
| `buildYearOptions`  | `(view, min, max, locale, formatters, span = 100) => CalendarSnapshot['years']` |
| `buildMonthOptions` | `(view, min, max, locale, formatters) => CalendarSnapshot['monthOptions']`      |
| `resolveYearSpan`   | `(span: YearSpan \| undefined) => { past: number; future: number }`             |
| `buildZoom`         | `(input: BuildZoomInput) => ZoomState`                                          |
| `EMPTY_ZOOM`        | `ZoomState`                                                                     |

`BuildCalendarInput`: `{ viewMonth, numberOfMonths, locale, firstDayOfWeek, weekendDays, fixedWeeks,
showOutsideDays, showWeekNumbers, formatters, today, mode, value, previewRange, focusedDate,
hoveredDate, evaluate, dayMeta?, labels }`. Exactly one day across all built months gets
`tabIndex: 0`; if `focusedDate` is not among them, the first day of the first month gets it.

`YearSpan` is `number | { past?: number; future?: number }`, the type of the `yearRange` option.
`BuildZoomInput`: `{ level, viewMonth, today, value, mode, minDate, maxDate, locale, formatters }`.
`buildZoom` returns `EMPTY_ZOOM`, the frozen state of the `day` level, when `level` is `'day'`.

## Parsing

| Export                  | Signature                                                    | Notes                                                                                                                                                                                  |
| ----------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `parseDateString`       | `(text: string, options: ParseOptions) => PlainDate \| null` | ISO, locale-numeric (`"9/4/2026"` vs `"4/9/2026"`), `"Sep 4"`, `"4 September 2026"`, and natural language: `today`, `tomorrow`, `yesterday`, `next friday`, `in 3 days`, `+2w`, `-1m`. |
| `parseRangeString`      | `(text: string, options: ParseOptions) => DateRange \| null` | Splits on `-`, `–`, `to`, `until`, `→`; each half inherits the missing year/month from the other.                                                                                      |
| `localeDateOrder`       | `(locale: string) => DatePart[]`                             | e.g. `['month', 'day', 'year']`.                                                                                                                                                       |
| `localeDatePlaceholder` | `(locale: string) => string`                                 | e.g. `"MM/DD/YYYY"`.                                                                                                                                                                   |
| `formatForInput`        | `(date: PlainDate, locale: string) => string`                | The round-trippable text `parseDateString` reads back.                                                                                                                                 |
| `clearParseCaches`      | `() => void`                                                 | Drops the memoized per-locale layouts.                                                                                                                                                 |

`ParseOptions`: `{ locale, today, firstDayOfWeek, preferFuture? }` — `preferFuture` (default `true`)
resolves ambiguous input (a bare weekday, a missing year) forwards.

## Adapters

| Export                                      | Produces                                                                                                                                                                                                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plainDateAdapter`                          | `PlainDate` (default)                                                                                                                                                                                                                                |
| `nativeDateAdapter`                         | `Date` at local midnight                                                                                                                                                                                                                             |
| `isoStringAdapter`                          | `"YYYY-MM-DD"`                                                                                                                                                                                                                                       |
| `timestampAdapter`                          | Epoch milliseconds at local midnight                                                                                                                                                                                                                 |
| `createAdapter<T>(def)`                     | Validates and freezes a custom `ValueAdapter<T>`. Throws when `toPlain`/`fromPlain` are not both functions.                                                                                                                                          |
| `createLibraryAdapter(name, parse, create)` | Duck-types Day.js / Luxon / Moment / `Temporal.PlainDate`. Reading tries your `parse`, then `{ year, month, day }` fields, then `toDate()` / `toJSDate()`, then `valueOf()`. An instance that reports itself invalid is rejected before any of that. |
| `toExternalValue(value, mode, adapter)`     | Projects a `SelectionValue`: `single` → `T \| null`, `multiple` → `T[]`, range-like → `{ start, end }`.                                                                                                                                              |

## Formatters and labels

`Formatters` — every entry is `(…) => string`:

| Key          | Signature                    | Default output                       |
| ------------ | ---------------------------- | ------------------------------------ |
| `monthYear`  | `(date, locale)`             | `"September 2026"`                   |
| `month`      | `(date, locale)`             | `"September"`                        |
| `year`       | `(date, locale)`             | `"2026"`                             |
| `day`        | `(date, locale)`             | `"4"`                                |
| `fieldDate`  | `(date, locale)`             | `"Sep 4"`                            |
| `ariaDay`    | `(date, locale)`             | `"Friday, September 4, 2026"`        |
| `duration`   | `(count, semantics, locale)` | `"21 nights"` (plural-rule aware)    |
| `summary`    | `(value, locale, semantics)` | `"Sep 4 – Sep 25, 2026 · 21 nights"` |
| `weekday`    | `(weekday, locale, width)`   | `"M"` / `"Mon"` / `"Monday"`         |
| `weekNumber` | `(isoWeek, locale)`          | `"36"`                               |
| `time`       | `(time, locale, use12Hours)` | `"2:30 PM"`                          |

`Labels` — strings unless noted:

`title` (`"Select dates"`), `startLabel` (`"Check-in"`), `endLabel` (`"Check-out"`), `singleLabel`
(`"Date"`), `multipleLabel` (`"Dates"`), `clear`, `apply`, `cancel`, `today`, `nextMonth`,
`previousMonth`, `nextYear`, `previousYear`, `chooseStart` / `chooseEnd` (`"Add date"`),
`selectDate`, `weekNumberHeader` (`"Wk"`), `monthSelectLabel`, `yearSelectLabel`, `presetsLabel`
(`"Quick options"`), `emptyValue` (`"Add date"`), `unavailableDate` (`"Not available"`), plus the
functions `announceSelected(summary)`, `announceCleared`, `announceMonth(label)`,
`minNightsError(n)`, `maxNightsError(n)`.

Helpers: `defaultFormatters`, `resolveFormatters(overrides?)`, `defaultLabels`,
`resolveLabels(overrides?)`, `runtimeLocale()`, `resolveLocale(locale)`,
`formatDate(date, locale, options)`, `localeFirstDayOfWeek(locale)`, `localeWeekendDays(locale)`,
`isRTL(locale)`, `localeUses12Hour(locale)`, `weekdayInfos(locale, firstDayOfWeek, weekendDays)`,
`isoWeekOf(date)`, `clearIntlCaches()`.

`resolveLocale(locale)` takes any value and returns the tag in canonical form. It reads an
underscore as a hyphen. For `'auto'`, and for anything that is then not a well-formed tag of at most
128 characters, it returns the runtime locale.

## Plain-date math

Every helper is pure, never mutates, and never touches `Date` for arithmetic.

| Group               | Exports                                                                                                                                                        |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Construct / convert | `plainDate(y, m, d)`, `isPlainDate`, `toPlainDate`, `toDate(date, time?)`, `toISODate`, `fromISODate`, `toEpochDay`, `fromEpochDay`, `today(timeZone?)`        |
| Compare             | `compareDates`, `isSameDay`, `isBefore`, `isAfter`, `isSameOrBefore`, `isSameOrAfter`, `isSameMonth`, `isSameYear`, `isBetween`, `minOf`, `maxOf`, `clampDate` |
| Arithmetic          | `addDays`, `subDays`, `addWeeks`, `addMonths`, `addYears`, `diffInDays`, `diffInMonths`                                                                        |
| Boundaries          | `startOfWeek`, `endOfWeek`, `startOfMonth`, `endOfMonth`, `startOfQuarter`, `endOfQuarter`, `startOfYear`, `endOfYear`                                         |
| Calendar facts      | `getWeekday`, `getQuarter`, `getDayOfYear`, `getISOWeek`, `getISOWeekYear`, `isLeapYear`, `daysInMonth`, `isWeekend`                                           |
| Ranges              | `normalizeRange`, `rangeLength(range, semantics)`, `rangeContains`, `rangesOverlap`, `eachDayOfInterval`                                                       |
| Time                | `plainTime(h, m?, s?)`, `toPlainTime`, `timeToMinutes`, `minutesToTime`, `compareTimes`, `clampTime`                                                           |

### Input bounds

Every date the library accepts is normalised through `toPlainDate`, which returns `null` rather
than a broken date when a field is not an integer or the year is outside the range JavaScript's
`Date` can represent (`-271820` … `275759`). The engine additionally holds the _visible_ month
inside a slightly tighter formattable range (`-270000` … `274000`), so the decade screen and the
year list can still be formatted at the very edge. `nextMonth` / `previousMonth` clamp to it rather
than overflow. `parseDateString` and `parseRangeString` refuse input longer than 256 characters
before running any pattern, and `numberOfMonths` and `yearRange` are capped as noted above.
`eachDayOfInterval(start, end, step?)` returns an empty array for an interval longer than 10,000
days and reads `step` as a whole number of at least 1. `today(timeZone?)` uses the runtime zone
when `timeZone` is not a string, is empty or is longer than 64 characters.

Host-supplied callbacks (`dayMeta`, `formatters`, `labels` functions, `presets[].getValue`,
`isDateUnavailable`, a `disabledDates` or `enabledDates` predicate, every `on*` handler and
`subscribe` listener) are guarded. A throw is reported through `console.error` and the default is
used, and one failing listener never prevents the others from running. A callback that runs for
every rendered day is reported once, not once per day. The availability callbacks fail closed. A
throw in `isDateUnavailable` or in a `disabledDates` predicate makes the day unavailable. A throw in
an `enabledDates` predicate leaves the day off the allowlist.

## Vanilla API

| Export                    | Signature                                                                         |
| ------------------------- | --------------------------------------------------------------------------------- |
| `createDatePicker`        | `(target: HTMLElement \| string, options?: VanillaOptions) => DatePickerInstance` |
| `attachDatePicker`        | `(input: HTMLInputElement, options?: VanillaOptions) => DatePickerInstance`       |
| `defineDatePickerElement` | `(tagName = 'nextgen-date-picker') => void`                                       |
| `createRenderer`          | `(doc: Document, config?: RenderConfig) => DatePickerRenderer`                    |
| `parseValueAttribute`     | `(text: string \| null, mode: SelectionMode) => ValueInput`                       |
| `dayKeyOf`                | `(target: Element \| null) => string \| null`                                     |
| `FOCUSABLE_SELECTOR`      | `string`                                                                          |

`VanillaOptions` = `EngineOptions` + the presentational flags below + `formatValue`, `openOnFocus`
(default `true`), `closeOnComplete` (default `true`), `autoFocus` (default `true`), `offset`
(default `8`), `container` (default `document.body`).

| Presentational flag | Type                                          | Default                        | Effect                                                                     |
| ------------------- | --------------------------------------------- | ------------------------------ | -------------------------------------------------------------------------- |
| `className`         | `string`                                      |                                | Merged onto the `.dpng` root.                                              |
| `theme`             | `string`                                      |                                | Sets `data-theme`. Pairs with the theme stylesheets.                       |
| `size`              | `'sm' \| 'md' \| 'lg'`                        | `'md'`                         | Sets `data-size`, which scales `--dpng-cell-size` and `--dpng-font-size`.  |
| `variant`           | `'inline' \| 'popover' \| 'modal' \| 'sheet'` | `'inline'`                     | Sets `data-variant`. `attachDatePicker` defaults to `'popover'`.           |
| `orientation`       | `'horizontal' \| 'vertical'`                  | `'horizontal'`                 | Sets `data-orientation`. Vertical stacks months into one scrolling column. |
| `title`             | `string`                                      | `labels.title`                 | Header title.                                                              |
| `showHeader`        | `boolean`                                     | `true`                         | Title row with the duration badge.                                         |
| `showDurationBadge` | `boolean`                                     | `true`                         | The `21 nights` pill.                                                      |
| `showFields`        | `boolean`                                     | `true`                         | Check-in / check-out summary fields.                                       |
| `showNav`           | `boolean`                                     | `true`                         | Month navigation row.                                                      |
| `showMonthCaptions` | `boolean`                                     | `true` when >1 month           | Per-month captions.                                                        |
| `showNavSelects`    | `boolean`                                     | `false`                        | Month + year `<select>`s in the nav row.                                   |
| `showWeekdays`      | `boolean`                                     | `true`                         | Weekday header row.                                                        |
| `showPresets`       | `boolean`                                     | `true` when presets resolve    | Preset chip row.                                                           |
| `showClear`         | `boolean`                                     | `true`                         | Trailing `Clear` action in the preset row.                                 |
| `showFooter`        | `boolean`                                     | `false`                        | Footer row.                                                                |
| `showTodayButton`   | `boolean`                                     | `true` when the footer shows   | `Today` action.                                                            |
| `showApplyButton`   | `boolean`                                     | `true` for non-inline variants | `Apply` action.                                                            |
| `showCancelButton`  | `boolean`                                     | `true` for non-inline variants | `Cancel` action (restores the value the panel opened with).                |
| `showTime`          | `boolean`                                     | `true` when `time.enabled`     | Time selects.                                                              |
| `showLiveRegion`    | `boolean`                                     | `true`                         | The visually hidden `aria-live` region.                                    |

`DatePickerInstance`: `{ engine, element, update, getValue, setValue, open, close, toggle, on,
destroy }`. Events: `change`, `complete`, `clear`, `monthchange`, `open`, `close`. Full details in
[vanilla.md](./vanilla.md).

## CSS classes and data attributes

Everything is prefixed `dpng-` and scoped under `.dpng`. This list is a public contract: React and
vanilla emit identical markup, and both are safe to target.

### Root

`.dpng` carries `dir` plus `data-mode`, `data-size` (`sm|md|lg`), `data-variant`
(`inline|popover|modal|sheet`), `data-theme`, `data-orientation` (`horizontal|vertical`),
`data-months` (a count) and `data-selecting` (`"true"` mid-pick). It is also the CSS-variable scope.

| Class                                                                                                      | Element                                                                    |
| ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `dpng`                                                                                                     | Root                                                                       |
| `dpng-card`                                                                                                | The surface / card                                                         |
| `dpng-header`, `dpng-header__title`, `dpng-header__badge`                                                  | Title row and duration badge                                               |
| `dpng-fields`, `dpng-field`, `dpng-field__label`, `dpng-field__value`, `dpng-fields__divider`              | Check-in / check-out fields                                                |
| `dpng-nav`, `dpng-nav__button`, `dpng-nav__label`, `dpng-nav__selects`, `dpng-nav__select`                 | Month navigation                                                           |
| `dpng-months`, `dpng-month`, `dpng-month__caption`                                                         | Months wrapper                                                             |
| `dpng-weekdays`, `dpng-weekday`                                                                            | Weekday header row                                                         |
| `dpng-grid`, `dpng-week`, `dpng-weeknumber`                                                                | `role="grid"`, `role="row"`, `role="rowheader"`                            |
| `dpng-zoom`, `dpng-zoom__row`, `dpng-zoom__cell`                                                           | Zoomed-out grid of months, years or decades, its rows and its cells        |
| `dpng-day`                                                                                                 | The day `<button>`                                                         |
| `dpng-day__number`, `dpng-day__note`, `dpng-day__dots`, `dpng-day__dot`, `dpng-day__badge`, `dpng-day__bg` | Cell internals (`__bg` is the absolutely positioned range band)            |
| `dpng-presets`, `dpng-preset`, `dpng-preset__hint`                                                         | Preset chip row                                                            |
| `dpng-footer`, `dpng-footer__info`, `dpng-footer__actions`                                                 | Footer                                                                     |
| `dpng-button`                                                                                              | Any action button                                                          |
| `dpng-time`, `dpng-time__field`, `dpng-time__select`                                                       | Time row                                                                   |
| `dpng-input`, `dpng-input__field`, `dpng-input__icon`                                                      | Text input                                                                 |
| `dpng-popover`, `dpng-backdrop`, `dpng-sheet`                                                              | Floating layers                                                            |
| `dpng-live`                                                                                                | Visually hidden `aria-live` region (`role="status"`, `aria-live="polite"`) |
| `dpng-tooltip`                                                                                             | Tooltip                                                                    |

### Modifiers

| Base               | Modifiers                                                                                                                                                                                            |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dpng-day`         | `--today` `--selected` `--range-start` `--range-end` `--in-range` `--preview` `--preview-start` `--preview-end` `--disabled` `--blocked` `--outside` `--weekend` `--holiday` `--hovered` `--focused` |
| `dpng-field`       | `--active` `--filled` `--invalid`                                                                                                                                                                    |
| `dpng-preset`      | `--active` `--disabled`                                                                                                                                                                              |
| `dpng-nav__button` | `--prev` `--next`                                                                                                                                                                                    |
| `dpng-nav__label`  | `--button`                                                                                                                                                                                           |
| `dpng-zoom__cell`  | `--current` `--selected` `--disabled`                                                                                                                                                                |
| `dpng-button`      | `--primary` `--ghost` `--subtle` `--icon`                                                                                                                                                            |
| `dpng-weekday`     | `--weekend`                                                                                                                                                                                          |

### Data attributes

Every stateful class has a matching data attribute on the same element, so you can style with
either strategy — or with Tailwind's `data-[selected=true]:` variants.

| Element      | Attributes                                                                                                                                                                                                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Day          | `data-date` (ISO key), `data-today`, `data-selected`, `data-range-start`, `data-range-end`, `data-in-range`, `data-preview`, `data-preview-start`, `data-preview-end`, `data-disabled`, `data-blocked`, `data-outside`, `data-weekend`, `data-holiday`, `data-hovered`, `data-focused` |
| Field        | `data-field` (`start`/`end`), `data-active`, `data-filled`, `data-invalid`                                                                                                                                                                                                             |
| Time field   | `data-field` (`start`/`end`) on the React field and on the vanilla selects, `data-seconds`, `data-part` (`second`) on a seconds select                                                                                                                                                 |
| Preset       | `data-preset` (id), `data-active`, `data-disabled`                                                                                                                                                                                                                                     |
| Nav button   | `data-direction` (`previous`/`next`)                                                                                                                                                                                                                                                   |
| Grid         | `data-month` (month key)                                                                                                                                                                                                                                                               |
| Zoom cell    | `data-zoom` (cell key), `data-current`, `data-selected`, `data-disabled`                                                                                                                                                                                                               |
| Popover root | `data-placement` (`top`/`bottom`)                                                                                                                                                                                                                                                      |

Boolean flags are present-or-absent with the value `"true"`, so `[data-selected]` and
`[data-selected="true"]` both match.

The full token list is in [theming.md](./theming.md).

## Type index

Exported from every entry point that needs them:

`ActiveField`, `CalendarSnapshot`, `CalendarView`, `ChangeMeta`, `ChangeReason`,
`CompleteDateRange`, `ConstraintContext`, `DateConstraints`, `DateInput`, `DatePickerEngineApi`,
`DatePreset`, `DateRange`, `DateRangeInput`, `DayEvaluation`, `DayInfo`, `DayMeta`,
`DisabledReason`, `EngineOptions`, `FirstDayOfWeek`, `FocusStep`, `Formatters`, `KeyboardLike`,
`Labels`, `ModeValue`, `MonthInfo`, `PlainDate`, `PlainDateTime`, `PlainTime`, `PresetContext`,
`RangeSemantics`, `ResolvedPreset`, `SelectionMode`, `SelectionValue`, `TimeOptions`,
`ValueAdapter`, `ValueInput`, `WeekInfo`, `WeekdayInfo`, `ZoomCell`, `ZoomState`.

The React entry exports the `DateInput` type as `DateInputValue`, because `DateInput` is a
component there. It exports the engine factory as `createDatePickerEngine`.

Module-local types in core: `ResolvedConstraints`, `DurationPresetOptions`, `WindowPresetOptions`,
`UnitPresetOptions`, `PresetResult`, `SelectionRequest`, `SelectionResult`, `KeyboardIntent`,
`BuildCalendarInput`, `BuildZoomInput`, `YearSpan`, `ParseOptions`, `DatePart`.

In the React entry: `UseDatePickerOptions`, `UseDatePickerReturn`, `DatePickerActions`,
`PropGetterProps` (the loose prop bag every prop getter returns), `DatePickerProps`,
`DatePickerProviderProps`, `DatePickerSize`, `DatePickerVariant`, `PopoverPlacement` and the props
type of each component, such as `CalendarProps`.

In the vanilla entry: `VanillaOptions`, `DatePickerInstance`, `DatePickerChangeDetail`,
`DatePickerEventMap`, `DatePickerEventName`, `DatePickerElement`, `DatePickerRenderer`,
`RenderConfig`, `PresentationOptions`, `PickerVariant`, `PickerSize`, `PickerOrientation`.
