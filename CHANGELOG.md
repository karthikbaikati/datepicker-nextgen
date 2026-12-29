# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The `dpng-` class names, the `data-*` state attributes and the `--dpng-*` CSS tokens are part of the
public API; renaming one is a breaking change.

## [Unreleased]

## [1.0.3] - 2026-12-28

This release makes three fields of the `time` option work. They were documented and did nothing. A
picker that already sets `defaultStartTime`, `defaultEndTime` or `withSeconds` changes with this
update.

### Added

- `TimePicker` in React takes `secondLabel`, the name of the seconds field. The default is
  `'second'`.

### Fixed

- `time.defaultStartTime` and `time.defaultEndTime` are applied. With `time.enabled` on, a picked
  start or end that has no time gets its default, and `onChange` reports it. This covers a click,
  the keyboard, typed text and a preset. A time chosen earlier is kept, and a value the host sets
  gets no default.
- `time.withSeconds` adds a seconds field to the time row, in React and in the vanilla binding.
- `Cancel` puts back the times the panel opened with. Before, a time chosen after the panel opened
  stayed when the opening value had none. In React `Cancel` also puts back the right value when the
  host opens the panel and passes a new `value` in the same update.
- A preset keeps a time that was chosen before it, for each end it brings no time for. Before, the
  value it stored and reported had no time.
- A controlled picker whose host stores only the dates shows a time as soon as it is chosen. Before,
  the time row could stay as it was until the host passed another date.
- An empty value from the host that removes the selected dates drops the times, as `clear()` does.
  Before, the time row kept the time of the selection that was emptied. When the user takes the last
  date out, the time stays for the next date, as before.
- A controlled value without `times` no longer gets the times that came with the host value just
  before it. Before, it could get those of the first value or of an earlier change in the picker.
  Dates that `onChange` reported and the host passes back keep their times. From then on the picker
  keeps those times, also for other dates that the host sets without `times`.
- A time, `minTime` or `maxTime` that leaves out the minute or the second counts as 0 there. Before,
  the comparison with the bounds failed, and any time could become `maxTime`.
- The vanilla time list follows the locale when `time.use12Hours` is not set, as the option
  documents. Before, it always showed a 12-hour clock.
- The vanilla time list shows a chosen time that `minuteStep` leaves out, such as 10:10 with a step
  of 30. Before, the list looked as if no time was chosen.
- The vanilla time list is drawn again when `formatters.time` changes.
- The vanilla time row has one field in `single` and `multiple` mode, named by `labels.singleLabel`,
  as in React. Before, the field was named by `labels.startLabel`, which is `"Check-in"`, and
  `multiple` mode showed a second field with two or more dates.

## [1.0.2] - 2026-12-28

Hardening release. No export or option is removed or renamed. Some input that was accepted before is
now bounded, ignored or rejected, and those changes are listed under **Changed**. The last entries
under **Changed** and **Security** cover how the package is built and released.

### Fixed

- Ranges in `blockedRanges`, `disabledDates` and `enabledDates` are enforced in whatever order they
  are listed. Before, when the first range listed was not the earliest, some ranges were not
  enforced.
- In `range` mode the range a click produces is checked against `minNights`, `maxNights` and
  `preventCrossingBlocked` before it is stored. Before, with `autoAdvance: false` a click could
  close a range that broke them, and with `resetOnComplete: false` a click could move an edge so
  that the range broke them. A click that would close such a range now goes to
  `onInvalidSelection`. A click whose moved edge would give such a range starts a new range on that
  day. When the day cannot be a start, the click goes to `onInvalidSelection`. A pick that names a
  field, through `select(date, { field })` or `parseInput(text, field)`, goes there either way.
- In `range` mode `snapshot.validation` and the presets put a complete range to
  `isDateUnavailable` by role: the start with `activeField: 'start'` and no `anchor`, the end with
  `activeField: 'end'` and the start as `anchor`. Before, both ends were asked under the context of
  the next pick, so a rule that refuses a day only as a check-in called a stay ending on that day
  invalid, the vanilla footer kept Apply disabled and a preset such as Weekend was disabled.
- A refused pick leaves the active field and the pending start as they were. Before, a refused
  `select(date, { field })` or `parseInput(text, field)` could move the field or drop the start. A
  `field` other than `'start'` or `'end'` no longer becomes the active field.
- In `week`, `month`, `quarter` and `year` mode `parseInput` reads text that names two days of one
  unit, such as the text an attached input shows for a week, as that unit. Before, the second day
  cleared the selection that the first one had made. The first of the two days has to be a day that
  can be picked.
- Typed text that names the selected date or the selected week, month, quarter or year keeps it.
  Before, `parseInput` cleared it, as a second click does. In `multiple` mode a typed date still
  toggles.
- In `range` mode text that names both ends of a selected one-day range keeps that range. Before,
  only its start was left. `parseInput(text, field)` changes nothing when that end of a complete
  range is already on the day in the text. Before, it dropped the other end or cleared the range.
- In `multiple` mode `snapshot.isComplete`, `meta.isComplete` and `onComplete` wait for
  `minSelections` dates, as documented. Before, one date was enough. The `complete` event,
  `closeOnComplete` and the Apply buttons follow. `isSelectionComplete` takes the minimum as an
  optional third argument, and `applySelection` takes it as `options.minSelections`.
- When `setOptions` throws while it resolves new options, the engine keeps the options it had.
  Before, it stored the new options and went on enforcing the old ones.
- The headless `createDatePicker(null)` and `resolveConstraints(null)` are read as no options.
  Before, they threw.
- A `disabledDates` or `enabledDates` function that throws is caught. The day counts as disabled, or
  as not allowed, and the error is reported once through `console.error`. Before, the error escaped
  from `getSnapshot`.
- An `isDateUnavailable` answer whose `message` is not a string gets the default message. Before,
  the value was joined into the label of the day, and one that cannot be turned into text made
  `getSnapshot` throw.
- A preset whose `getValue` returns a date that throws when it is read has its chip disabled, and
  the error is reported through `console.error`. Before, the error escaped from `getSnapshot`.
- A `blockedRanges` or `disabledDaysOfWeek` value that cannot be iterated is ignored, and so is a
  `null` entry in `blockedRanges`. Before, each threw a `TypeError`.
- `eachDayOfInterval` reads `step` as a whole number of at least 1. A fraction is rounded down, and
  a step below 1, `NaN` or `Infinity` walks day by day. Before, a step of zero or below never
  returned.
- `buildYearOptions` no longer loops without end for a view year that is infinite, or so large that
  adding 1 does not change it. Before, with a `year` formatter that accepts any number, it never
  returned for such a year. The default formatter throws a `RangeError` on one, as it did before.
- With `rollingSelection`, a pick drops the dates furthest from it in one pass. A pick on a list far
  longer than `maxSelections` is no longer slow, and `applySelection` always returns.
- React: `TimePicker` no longer hangs on a `time.minuteStep` between 0 and 1. It uses 30, like every
  other step outside 1 to 60.
- React: a `dayMeta.style` key that does not start with a letter or a hyphen, or that names a
  built-in member such as `toString` or `length`, is dropped. It cannot be a CSS property, and some
  of those keys made React throw.
- React: leaving a field built with `getInputProps`, such as `DateInput`, or pressing `Enter` in it,
  no longer changes the selection while the field shows the selected date. Before, it cleared a
  single date and dropped the end of a range. Text that the picker wrote there is not judged again
  either. Before, an unavailable date in the field ran `onInvalidSelection` and marked the field
  invalid. In `multiple` mode the selection is kept only for the text the picker formats. Text that
  the host supplies in another form is still read and toggles its date.
- React: in a popover, modal or sheet whose last control is the day grid, `Tab` on the focused day
  goes to the first control, and `Shift+Tab` on the first control goes to the focused day. Before,
  `Tab` left the panel and `Shift+Tab` went to the last day of the grid. `Tab` in a `DateInput` that
  is the last control of a panel goes to the first control too. For that, the `Tab` key event of a
  field built with `getInputProps` now reaches the elements around the field.
- React: the calendar no longer takes the focus back from a control that the visitor or the host
  moved it to after a key press in the picker. Before, `Tab` from the day grid to a field and the
  first character typed there moved the focus to the grid again.
- React: the clear button of a `DateInput` removes text that was refused when no date is selected.
  Before, it did nothing. `actions.clear()` does the same.
- A typed date is read once when the host moves the focus from `onChange` or `onComplete`. Before,
  it was read twice, which took the date out of a list in `multiple` mode.
- Vanilla: `Escape` in a popover closes the panel and leaves it closed, with focus back in the
  input. Before, the focus that returned to the input opened the panel again unless `openOnFocus`
  was off.
- Vanilla: a preset `shortcut` that is not a string is ignored, as the engine ignores it. Before,
  the render threw on one.
- Vanilla: in `week`, `month`, `quarter` and `year` mode the Apply button waits only for a complete
  selection. Before, it could stay disabled after a click because a rule blocked another day of the
  same unit, such as a past day of the current month with `disablePast`.
- Vanilla: when an `onChange`, `onComplete` or `onMonthChange` option throws, the event is still
  emitted, the bound input is still written and the panel still closes. Before, the error skipped
  all of that.
- Vanilla: `Cancel` reports a change only when there is something to undo. Before, it set the same
  value again, which ran `onChange` and rewrote the input.
- Vanilla: an attached input does not read again the text that the picker wrote. Before, `Enter` in
  an unchanged field cleared the date, and so did leaving a field after `Enter` had read it. `Enter`
  in an unchanged field is now left to the form around it.
- Vanilla: a selection that changes through `update()`, such as a new `value`, is written into the
  attached input when the input still holds the text the picker wrote. A new `locale` or
  `formatValue` rewrites that text as well. Text that the page or the visitor put there stays.
  Before, the calendar showed the new date and the input kept the old one.
- Vanilla: the types say that a `monthchange` handler gets `{ month }`, which is what it always got.
  Before, they named a bare date.

### Changed

- With `preventCrossingBlocked` on, which is the default, and a day rule in force (`disabledDates`,
  `enabledDates`, `blockedRanges`, `disabledDaysOfWeek` or `disableWeekends`), a range whose ends
  are more than 10,000 days apart is refused with the reason `max-span`. It is too long to check day
  by day. Days that far from a pending start are disabled, a click on one goes to
  `onInvalidSelection`, and a supplied range of that length fails `snapshot.validation`.
- `nextBlockedAfter` and `previousBlockedBefore` look at no more than 10,000 days when a day rule
  has to be checked, whatever the `limit`. Past that distance `null` means the days were not looked
  at. Under the conditions of the entry above, `clampSelection` ends a range no later than 10,000
  days after its start. With `preventCrossingBlocked` off it returns `null` when the end of the
  range and the 10,000 days before it are all unavailable. Before, it walked back without a limit.
- The range preview never reaches more than 10,000 days from the day picked first. A pick further
  away is still judged by the rules and is accepted when they allow it.
- `isDateUnavailable` blocks the day on any truthy answer that is not a `DayEvaluation`. Before, a
  truthy answer that was neither `true` nor an object, such as a number or a string, left the day
  available.
- In `range` mode an `isDateUnavailable` rule that reads `ctx.anchor`, or that blocks only when
  `ctx.activeField` is `'end'`, now also applies to the end of a complete range that arrives through
  `value`, `defaultValue`, `setValue` or a preset. Such a range can now fail `snapshot.validation`,
  and a preset that gives one can now be disabled.
- `blockedRanges` and `disabledDaysOfWeek` are read only when they are arrays, as `disabledDates`
  and `enabledDates` always were. The same now holds for the `dates` of a value object that also has
  a `range`. A `Set` or a typed array worked before and is ignored now. Pass an array, for example
  `[...set]`.
- `snapshot.validation` judges the selection in every mode. It now reports an unavailable date in
  `single` or `multiple` mode, more dates than `maxSelections` (reason `max-selections`) and an
  unavailable end of a range that has only one end so far. Before, only a complete range was judged.
  This covers a value that arrives through `value`, `defaultValue` or `setValue`. A picked date or
  date list is judged as well, so one that becomes unavailable after the pick is reported. The
  vanilla footer shows the message.
- React: in `range` mode `PickerFooter` disables Apply while `snapshot.validation.valid` is false,
  as the vanilla footer does, and shows `snapshot.validation.message` in place of the summary. In
  the other modes Apply waits only for a complete selection, as before. `applyDisabled`, `info` and
  the `footerContent` of `DatePicker` still decide when they are passed.
- The selection the engine hands out is frozen all the way down: `dates`, every date, `range`, both
  ends and `times`. So are `today`, `focusedDate`, `hoveredDate`, `snapshot.validation` and the
  dates passed to `onChange`, `onComplete`, `onFocusChange`, `onHoverChange` and `onMonthChange`.
  With the default adapter the dates that `getValue()` returns are the same frozen objects. A write
  to one of them throws a `TypeError` in strict mode. Code that sorted `value.dates` in place has to
  copy first, for example `[...value.dates]`. An object the host passes in is never frozen. A time
  the host passes is stored as a frozen copy unless it is already frozen, so `value.times.start` is
  no longer the object given to `setTime`.
- `locale` has to be a string that holds a well-formed tag of at most 128 characters. An underscore
  is read as a hyphen, so `en_GB` gives `en-GB`. Any other value reads as the runtime locale.
  Before, a malformed tag, `en_GB` included, was shown with `en-US` dates and a Monday week start,
  and an array of tags was passed on to `Intl`. A well-formed tag is used in its canonical form, so
  `snapshot.locale` is `en-US` for `en-us`. `resolveLocale` applies the same rule. `formatDate`,
  `localeFirstDayOfWeek` and `localeWeekendDays` read a locale that is not a string, or is longer
  than 128 characters, as the runtime locale.
- A `timeZone` that is not a string reads as the runtime zone. Before, it was passed on to `Intl`,
  which also accepts an object whose text names a zone.
- `toPlainDate` reads a `Date` through its own methods, also when the object has `year`, `month` and
  `day` properties. Before, those properties were used.
- `resolveConstraints` and `createRenderer` copy the options they are given and read the copy. An
  option the object only inherits, as in `Object.create(defaults)`, is no longer read. The same now
  holds for the `value`, `defaultValue`, `month` and `defaultMonth` of the headless
  `createDatePicker`.
- Both bindings show the preset `id` when a preset passed as a plain object has a `label` that is
  not a string or a finite number, and they leave out a `hint` that is not one of those. Before, an
  object as `label` made React throw, and so did an object as a `hint` that `PresetList` prints with
  `showHints`. In the chip `title` and in vanilla an object read `[object Object]`. A React element
  as `label` rendered before and now shows the `id`. Use `renderPreset` for a custom chip.
- Vanilla: a `time.minuteStep` that is not a finite number of 1 or more gives the time list a step
  of 30. Before, a step below 1 listed every minute, `NaN` or `Infinity` left one entry and a
  numeric string was read as a number.
- `<nextgen-date-picker for>` attaches only to a text field: an `<input>` of type `text`, `search`,
  `tel` or `url`, or one with no type. For any other target the element logs a console error and
  renders inline. Before, it attached to an input of any type. A page that bound a hidden field
  this way can call `attachDatePicker(input, options)` itself, which takes any input.
- `attachDatePicker` reads text that is already in the input as if it were typed. A date or range
  that parses and passes the constraints becomes the selection. It is the first state of the
  picker, as a `defaultValue` is, so no `onChange`, `onComplete`, `onMonthChange` or
  `onInvalidSelection` runs for it and no event is emitted. Read `getValue()` after attaching to get
  it. Text that gives no selection, such as a range whose end is refused, is left as it is. Before,
  a picker with no value cleared the field. A picker with a `defaultValue` or a controlled `value`
  still writes its own text.
- Vanilla: a month caption no longer has an `id`, and its grid no longer has `aria-labelledby`. Each
  grid is named by its `aria-label`, as in the React binding. A generated id could match one that
  was already on the page.
- CI runs on Node 22, 24 and 26. Node 20 reached end of life in April 2026.
- Tests run on Vitest 5 and jsdom 31, lint runs on ESLint 10, and the demo builds with Vite 8.
- The library builds with tsup 9 and TypeScript 6.0. On their own the new tools build the same
  JavaScript and CSS files, byte for byte. The type declarations now list type-only exports in a
  separate `export type` statement.

### Security

- A key that another script added to `Object.prototype` is no longer read as host input in the
  places named here. `SECURITY.md` lists the reads that are not covered. The change covers
  engine and vanilla options, React component props, the fields of `time`, selection values and
  their `times`, range objects, plain dates, presets and what they return, `dayMeta` results and
  their dots, `labels`, `formatters`, the answer of `isDateUnavailable` and the `isValid` flag that
  `createLibraryAdapter` reads. It also covers the options of the preset factories, the definition
  given to `createPreset`, and the `id` and `getValue` that make an entry of `presets` a preset.
- Every options object the library passes to `Intl` is built without a prototype, so a key on
  `Object.prototype` is not read as a formatting option. The week data and the text direction of a
  locale are not taken from there either.
- Both bindings read `document.body`, `document.activeElement` and `document.documentElement`
  through the accessors on `Document.prototype`. Markup on the page cannot stand in for the popover
  container, the focused element or the viewport. The vanilla binding reads `defaultView` the same
  way.
- Vanilla: hover, keyboard and focus handling accept a day cell only inside the picker's own root.
  Markup around the picker with the same class and `data-date` attribute is ignored.
- The formatter, week data, parser and time zone memo tables are bounded: 512 formatters and 128
  entries in each of the others. A server that renders with a locale or time zone taken from a
  request no longer keeps one entry for every distinct string.
- `getPreset` and the `presets` option find only the ids of the built-in presets. A name that every
  object inherits, such as `constructor`, finds nothing.
- Releases are published through npm trusted publishing. No workflow uses an npm token.
- The release workflow refuses a tag that does not match the version in `package.json`, that
  points at a commit outside `main`, or whose version is not a plain `X.Y.Z`. The job that
  publishes runs no project code and installs no dependencies.
- CI and release builds install dependencies with install scripts turned off.
- The demo deploys after a release run that a tag push started in this repository, or when its
  workflow is run by hand. Either way it builds only a commit that a version tag of this
  repository points at. A manual run no longer takes a branch or a commit, and it stops when npm
  does not have the version.
- CodeQL scans the workflow files as well as the source.
- `scripts/check.mjs` runs the installed TypeScript compiler directly and no longer goes through
  `npx`.
- The development tools are updated, which clears every advisory that `npm audit` reported for
  them. None of them is part of the published package.

## [1.0.1] - 2026-09-08

Hardening release. No API changes; a few inputs that were previously accepted are now bounded or
rejected, listed under **Changed**.

### Fixed

- Relative offsets that land before year 0 (`-9999y`, `9999 years ago`) produced a negative month;
  `addMonths` now uses floor-modulo.
- `toPlainDate` accepted fractional fields, which then surfaced as cell keys like `2027-04-1.59…`.
- Epoch-day conversion was off by one for every date before 0000-03-01.
- Any date outside the range `Date` can represent reached `Intl` and threw `RangeError` from
  `getSnapshot()`, `select()`, `hover()`, `goToMonth()`, `focusDate()` and `setValue()`.
- A throwing host callback (`dayMeta`, a formatter, a label function, `isDateUnavailable`,
  `presets[].getValue`, any `on*` handler, a `subscribe` listener) crashed the engine, and one
  throwing listener starved every listener after it.
- Malformed `dayMeta` shapes (`dots: 'red'`, `dots: [null]`, an object as `note`) crashed both
  renderers.
- A nested-array JSON bomb in a custom-element list attribute overflowed the stack inside
  `attributeChangedCallback`.
- Quadratic regular expressions made a 100 kB paste into `parseInput` or the `value` attribute
  freeze the page for seconds.
- `nextMonth` / `previousMonth` with a count past the representable range were silent no-ops.

### Changed

- `numberOfMonths` is capped at 24, `yearRange` at 1000 years per side.
- `parseDateString`, `parseRangeString` and the custom element's `value` attribute refuse input
  longer than 256 characters.
- `toPlainDate` returns `null` for non-integer fields and for years outside `-271820` … `275759`.
- Failures inside host-supplied callbacks are reported once via `console.error` and the default is
  used instead of propagating.

### Security

- The demo site ships a strict, hash-allowlisted Content-Security-Policy and a referrer policy,
  injected at build time.
- Dependabot, CodeQL (`security-extended`) and an `npm audit` gate run in CI; every GitHub Action
  is pinned to a commit SHA; workflows run with least-privilege permissions.
- `SECURITY.md` now carries a project-specific threat model and a `THIRD-PARTY-NOTICES.md`
  records external works.

## [1.0.0] - 2026-08-27

Initial public release.

### Added

**Timezone-safe core.** A `PlainDate` model (`{ year, month, day }`, 1-based month, no time, no
offset) and a complete set of calendar-math helpers that never construct a `Date` for arithmetic —
comparisons, arithmetic, boundaries, ISO-8601 week numbers, quarters, leap years, range utilities
and wall-clock `PlainTime` helpers.

**Headless engine.** `createDatePicker(options)` — a framework-free store with a memoized
`CalendarSnapshot`, synchronous subscribers, controlled and uncontrolled `value` and `month`,
constraint evaluation ahead of every selection, and a `getSnapshot()` that returns a stable
reference between changes so `useSyncExternalStore` and equivalent integrations work without loops.

**Seven selection modes.** `single`, `range`, `multiple`, `week`, `month`, `quarter` and `year`,
with `nights` / `days` range semantics, reverse-range repair, toggle-on-reselect, auto-advance and
reset-on-complete.

**Century navigation.** Four zoom levels — `day`, `month`, `year`, `decade` — each a twelve-cell
grid. The caption zooms out, a cell zooms in, and the chevrons page one whole screen at the current
level. Screens are aligned blocks rather than sliding windows, so paging never drifts. One decade
screen spans 120 years, putting any date within a century four clicks from any other. `yearRange`
(default `100`) sets navigation reach and never restricts what can be selected.

**Constraints.** `minDate`, `maxDate`, `disabledDates` (list, ranges or predicate), `enabledDates`
allowlist, `disabledDaysOfWeek`, `blockedRanges`, `disablePast`, `disableFuture`, `disableWeekends`,
`minNights` / `maxNights`, `minSelections` / `maxSelections`, `rollingSelection`,
`preventCrossingBlocked` with hover-preview capping, and an `isDateUnavailable` escape hatch. Every
rejection carries a typed `DisabledReason` that reaches the cell, the tooltip, the screen reader and
`onInvalidSelection`.

**Presets.** 23 built-ins, three curated bundles (`bookingPresets`, `analyticsPresets`,
`schedulingPresets`), factories for nights / days / rolling windows / weekends / months / quarters /
years, per-preset keyboard shortcuts, automatic disabling when a preset cannot produce a valid
value, and resolved localized hints.

**Accessibility.** The WAI-ARIA grid pattern, a roving tabindex with exactly one `tabIndex: 0` cell
per calendar, unavailable days kept focusable via `aria-disabled`, a full keyboard map (arrows,
`Home`/`End`, `Ctrl+Home`/`End`, `PageUp`/`PageDown`, `Shift+PageUp`/`PageDown`, `Enter`/`Space`,
`Backspace`/`Delete`, `T`, `Esc`), polite live-region announcements, focus trapping and focus return
for the floating variants, and full `prefers-reduced-motion` support.

**Internationalization.** `Intl`-driven formatting throughout, locale-derived first day of week and
weekend days, automatic RTL with mirrored arrow keys, ISO-8601 week numbers, and complete override
points for every formatter (`formatters`) and every user-visible string (`labels`).

**Parsing.** Locale-aware free text — ISO, locale-numeric (`9/4/2026` vs `4/9/2026`), `Sep 4`,
`4 September 2026`, natural language (`today`, `next friday`, `in 3 days`, `+2w`, `-1m`) and ranges
split on `-`, `–`, `to`, `until`, `→` with each half inheriting the other's missing parts.

**React binding.** `useDatePicker` with eleven prop getters, `DatePickerProvider` /
`useDatePickerContext`, and a compound component set: `DatePicker`, `Calendar`, `MonthGrid`,
`DayCell`, `WeekdayRow`, `CalendarNav`, `DateFields`, `DurationBadge`, `PresetList`, `PickerFooter`,
`DateInput`, `TimePicker`, `Popover`. SSR-safe and StrictMode-safe; React 17, 18 and 19 supported as
an optional peer dependency.

**Vanilla binding.** `createDatePicker(target, options)` for an inline calendar,
`attachDatePicker(input, options)` for a dependency-free popover with flip-and-clamp placement, and
`defineDatePickerElement()` registering `<nextgen-date-picker>` with 48 reflected attributes, rich
property setters and bubbling `CustomEvent`s. The renderer patches the DOM in place and uses one
delegated listener per event type.

**Value adapters.** `plainDateAdapter`, `nativeDateAdapter`, `isoStringAdapter`, `timestampAdapter`,
`createAdapter` for custom shapes, and `createLibraryAdapter` which duck-types Day.js, Luxon, Moment
and `Temporal.PlainDate`.

**Styling.** A token-driven stylesheet with roughly 30 `--dpng-*` custom properties, three sizes,
four variants (`inline`, `popover`, `modal`, `sheet`), two orientations, automatic dark mode with
explicit `data-theme` overrides, and six bundled themes: `midnight`, `emerald`, `rose`, `mono`,
`glass` and `high-contrast`. Every stateful class is mirrored as a `data-*` attribute for Tailwind's
`data-[selected=true]:` variants.

**Per-day decoration.** `dayMeta(date)` supplying notes, dots, badges, tooltips, class names, inline
styles and holiday marking.

**Container-aware sizing.** The picker sizes itself from its own container rather than the
viewport, so it stays legible in a sidebar, a modal or a narrow grid column on any screen. Cell
size, type scale, chip metrics and nav controls step down together, and a multi-month strip stops
packing months side by side before cells shrink. Falls back to viewport media queries where
container queries are unavailable.

**Packaging.** Zero runtime dependencies, ESM + CJS, and per-condition type declarations — `.d.ts`
under `import`, `.d.cts` under `require` — so CJS consumers on `moduleResolution: node16` get types
too. Three tree-shakeable entry points (`.`, `./core`, `./vanilla`), declared `sideEffects`, and npm
provenance on publish.

[Unreleased]: https://github.com/karthikbaikati/datepicker-nextgen/compare/v1.0.3...HEAD
[1.0.3]: https://github.com/karthikbaikati/datepicker-nextgen/compare/v1.0.2...v1.0.3
[1.0.2]: https://github.com/karthikbaikati/datepicker-nextgen/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/karthikbaikati/datepicker-nextgen/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/karthikbaikati/datepicker-nextgen/releases/tag/v1.0.0
