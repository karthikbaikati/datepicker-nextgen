# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The `dpng-` class names, the `data-*` state attributes and the `--dpng-*` CSS tokens are part of the
public API; renaming one is a breaking change.

## [Unreleased]

No change in behaviour. These entries cover how the package is built and released.

### Security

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

### Changed

- CI runs on Node 22, 24 and 26. Node 20 reached end of life in April 2026.
- Tests run on Vitest 5 and jsdom 31, lint runs on ESLint 10, and the demo builds with Vite 8.
- The library builds with tsup 9 and TypeScript 6.0. The JavaScript and CSS files are byte for byte
  the same. The type declarations now list type-only exports in a separate `export type` statement.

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

[Unreleased]: https://github.com/karthikbaikati/datepicker-nextgen/compare/v1.0.1...HEAD
[1.0.1]: https://github.com/karthikbaikati/datepicker-nextgen/compare/v1.0.0...v1.0.1
[1.0.0]: https://github.com/karthikbaikati/datepicker-nextgen/releases/tag/v1.0.0
