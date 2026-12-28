# Security Policy

## Reporting a vulnerability

Report security issues privately through GitHub's
[private vulnerability reporting](https://github.com/karthikbaikati/datepicker-nextgen/security/advisories/new)
rather than the public issue tracker. You will get a first response within 72 hours.

If that form is unavailable, email **karthik.baikati@gmail.com** with the subject
`datepicker-nextgen security`. Please do not describe a vulnerability in a public issue.

## Supported versions

The latest minor release of the current major version receives security fixes.

## What this package is and is not

`datepicker-nextgen` is a client-side date picker: a framework-free engine (`src/core`), a
React binding (`src/react`) and a vanilla/custom-element binding (`src/vanilla`). It has zero
runtime dependencies (`package.json` declares only optional `react` peers), it makes no network
requests, it reads and writes no storage, and it ships no server. There is nothing in this
repository that authenticates, stores or transmits anything. Every `grep` count below was taken
against `src/` and `demo/` at the time of writing: `innerHTML`, `dangerouslySetInnerHTML`,
`insertAdjacentHTML`, `eval`, `new Function`, `fetch`, `XMLHttpRequest`, `WebSocket`,
`localStorage`, `sessionStorage`, `document.cookie` and `indexedDB` each appear **0** times.

The only console output in `src/` is two `console.error` sites: `reportHostError` in
`src/core/intl.ts` (a host-supplied function threw or returned the wrong type) and
`reportAttribute` in `src/vanilla/element.ts` (an attribute was ignored). Both are described
below; nothing else is logged.

## Threat model

### Strings the host passes in are rendered as text

Every consumer-supplied string reaches the DOM as text, never as markup:

- The vanilla renderer (`src/vanilla/renderer.ts`) writes text only through `textContent`
  (17 uses) and `createTextNode` (5 uses). There are no HTML-parsing sinks anywhere in `src/`.
- The React binding renders the same strings as JSX children, which React escapes.
- `dayMeta.tooltip`, `dots[].label` and the weekday `long` name become a `title` attribute
  (`setAttribute('title', …)` / the `title` property in the vanilla renderer, the `title` prop
  in React). Attribute values are not parsed as HTML either.

That covers `labels`, the header `title`, `dayMeta.note` / `badge` / `tooltip`, preset `label`
/ `hint`, `formatters` output and every attribute of `<nextgen-date-picker>`.

`dayMeta.note`, `badge` and `tooltip` are additionally shape-checked at the render boundary:
`metaText` in `src/vanilla/renderer.ts` and `dayMetaText` in `src/react/use-date-picker.ts`
accept a non-empty string or a finite number (rendered via `String()`) and drop anything else —
an object, a function or `NaN` in a `note` produces no node rather than `"[object Object]"`.

Preset chips get the same check. `presetLabel` (one in `src/react/components/preset-list.tsx`,
one in `src/vanilla/renderer.ts`) shows a string `label` as it is and a finite number as its
digits. Any other label is replaced by the preset `id`. A preset `hint` goes through `dayMetaText`
in React, for the chip `title` and for the hint text, and through `metaText` in the vanilla
renderer. A hint that is neither a non-empty string nor a finite number is left out.
`tests/react/security.test.tsx` and `tests/vanilla/security.test.ts` cover both.

### The trust boundary that does exist: `dayMeta.style`, `dayMeta.className`, `dots[].color`

Three `DayMeta` fields (`src/core/types.ts`) are not text and reach the cell as CSS:

- `style` — the vanilla renderer (`metaStyle`, then the `setProperty` loop in
  `src/vanilla/renderer.ts`) accepts only a plain, non-array object and applies only its
  string- and number-valued entries with `CSSStyleDeclaration.setProperty`; the React binding
  (`dayMetaStyle` in `src/react/use-date-picker.ts`, used by `getDayProps`) filters the object the
  same way before passing it to the `style` prop. It also drops a key that cannot be a CSS
  property name: one that does not start with a letter or a hyphen, and a built-in member name
  such as `hasOwnProperty`, `toString` or `length` (`NON_CSS_STYLE_KEYS`). React would throw on
  such a key or replace a member of the element's style object with it. A `style` that is a
  string, an array or `null` is ignored in both. `tests/react/security.test.tsx` covers the key
  filter.
- `className` — appended to the cell's class list only when it is a string; it is trimmed and an
  empty string adds nothing (`normalizeMeta` in the vanilla renderer, `dayClassName` in React).
- `dots[].color` — `dots` must be an array (`Array.isArray`); each entry must be a string or an
  object whose `color` is a string, `label` is kept only when it is a string, and the first 3
  valid dots are used (`MAX_DOTS = 3` in `metaDots` and `dayMetaDots`). The colour is written to
  `style.backgroundColor` on the dot element in both bindings.

That shape checking is about type, not content. CSS is not script: a string in `style` cannot run
code, exfiltrate data or make requests on its own. What it can do is take over layout — an
attacker who controls a `style` value can turn a day cell into a full-viewport overlay, hide or
mislabel neighbouring controls, or perform clickjacking-style tricks inside the host page. Treat
these three hooks exactly as you would a `style` or `className` prop on any element: **never
populate them from untrusted input.** The library does not sanitise CSS values because there is
no safe subset of CSS worth promising.

### Host-supplied functions

`presets[].getValue`, `presets[].isActive`, `formatters.*`, `labels.*` functions, `dayMeta`,
`isDateUnavailable`, a `disabledDates` or `enabledDates` predicate, every `on*` callback and every
`subscribe` listener are host code. They run with the host page's privileges and the library
neither sandboxes nor validates what they do. What it does guarantee is that none of them can
take the picker down: every call site is guarded, the failure is reported and a default is used.

| Member                               | Guard                                                                                                                                                           | On throw / bad result                                                                                                                                                                                                            |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `on*` callbacks (`onChange` and kin) | `invoke` in `src/core/engine.ts`; state is committed before the callback fires                                                                                  | `console.error` naming `options.<name>`; the action that triggered it returns normally                                                                                                                                           |
| `subscribe` listeners                | `notify` in `src/core/engine.ts`, iterating a copy of the set                                                                                                   | `console.error` (`subscribe listener`); the remaining listeners still run                                                                                                                                                        |
| `formatters.*`, `labels.*` functions | `readMember` + `guardTextFn` in `src/core/intl.ts` (`resolveFormatters` / `resolveLabels`); a getter or Proxy trap that throws reads as absent                  | Throw, or a result that is not a string / number / bigint: `console.error` once per function (a `WeakSet`), then the default implementation answers for that call                                                                |
| `dayMeta`                            | `try`/`catch` per cell in `buildMonths` (`src/core/calendar.ts`); a non-object result is ignored                                                                | `console.error` once per function; that cell renders without decoration                                                                                                                                                          |
| `isDateUnavailable`                  | `evaluateCustom` in `src/core/constraints.ts`                                                                                                                   | Fails **closed**: a throw counts the day as unavailable, with `console.error` once per function. Any truthy answer that is not a `DayEvaluation` blocks the day. A `message` that is not a string is replaced by the default one |
| `disabledDates`, `enabledDates`      | `compileList` in `src/core/constraints.ts` wraps a predicate in `try`/`catch`                                                                                   | Fails **closed**: a `disabledDates` predicate that throws counts the day as disabled, an `enabledDates` predicate as not allowed. `console.error` once per function                                                              |
| `presets[].getValue`                 | `safeGetValue` in `src/core/presets.ts` when presets are resolved for a snapshot; `normalizePresetResult` reads the returned shape and its dates inside a guard | `console.error` once per function, or once per result that throws when it is read, and the chip is disabled; `applyPreset` in `src/core/engine.ts` additionally catches a throw and returns without changing the selection       |
| `presets[].isActive`                 | `try`/`catch` in `isPresetActive` (`src/vanilla/renderer.ts`) and `getPresetProps` (`src/react/use-date-picker.ts`)                                             | The chip renders inactive; not logged                                                                                                                                                                                            |

`reportHostError` is the single `console.error` behind that table. Hot-path callers pass the
offending function so a formatter that fails for every cell is logged one time, not once per cell.

The vanilla binding does its own work after the `onChange`, `onComplete` and `onMonthChange`
options. It emits the event, writes the bound input and closes the panel, and it does so also when
the option throws (`handleChange`, `handleComplete` and `handleMonthChange` in
`src/vanilla/mount.ts`). A handler added with `on()` that throws is caught and is not logged, and
the other handlers still run (`emit`). `tests/vanilla/security.test.ts` covers the options.

The selection and the dates the engine stores are its own state, handed out by reference, so they
are frozen. `sealValue` in `src/core/engine.ts` freezes a stored selection all the way down:
`dates` and every date in it, `range` and both ends, and the `times` pair with both times.
`readDate` freezes every date that enters through an option or an action, and `clampMonth` freezes
the view month. That covers `snapshot.value`, `today`, the focused and hovered dates, and every
selection or date passed to `onChange`, `onComplete`, `onPresetApply`, `onFocusChange`,
`onHoverChange` and `onMonthChange`. The `snapshot.validation` verdict is frozen too. A write to
one of them throws a `TypeError` in strict mode and does nothing otherwise, and a throw inside a
callback is reported like any other. An object the host passes in is never frozen. `toPlainDate`
builds a new date from it, `copyTimes` in `src/core/selection.ts` and `readTimes` in
`src/core/presets.ts` build a new `times` pair, and `sealTime` copies a time that is not already
frozen. The snapshot object, its `months` and day cells, the `meta` argument of `onChange` and the
result of `getOptions()` are not frozen. Neither is the date of a day cell, which is the date that
`dayMeta`, `isDateUnavailable`, a `disabledDates` or `enabledDates` predicate and the `day` and
`ariaDay` formatters receive for a rendered day. `tests/security-engine.test.ts` covers the frozen
state.

### Attribute parsing in the custom element

`<nextgen-date-picker>` (`src/vanilla/element.ts`) decodes attributes with a fixed switch over a
closed list of names (`OBSERVED`); unknown attributes produce nothing. Decoding uses `Number()`,
string comparison and, for list-valued attributes that start with `[`, a single `JSON.parse`. There
is no `eval`, no `Function` and no template evaluation.

Parsed entries are filtered by shape and never coerced: `toDateList` keeps only string entries,
`toDayOfWeekList` keeps strings and finite numbers (so both `"0,6"` and `[0,6]` work),
`toRangeList` keeps strings and plain objects (`isPlainObject`: prototype is `Object.prototype`
or `null`, not an array) whose `start` and `end` are both strings. Nothing else in a JSON array
is read, so a nested array or an object of any depth is dropped rather than stringified.

There is no explicit `__proto__` / `constructor` guard in `toList`, and none is needed for the way
the values are used: `JSON.parse` creates own properties rather than setting a prototype, and
only `start` and `end` are ever read. Setting
`blocked-ranges='[{"__proto__":{"polluted":true},"start":"2026-09-10","end":"2026-09-12"}]'` and
`disabled-dates='[{"__proto__":{"polluted":true}}]'` on a connected element leaves
`Object.prototype` untouched; the first yields the range `{start, end}` and the second yields
nothing.

The `presets` attribute only resolves ids against the built-in table. `getPreset` in
`src/core/presets.ts` answers only for an id the table holds itself, so an inherited name such as
`constructor` or `toString` is dropped like any unknown id. `tests/security-engine.test.ts` covers
the lookup.

The `for` attribute is passed to `getElementById`, and the element attaches only to a text
`<input>`: one whose `type` is `text`, `search`, `tel` or `url` (`isTextInput`). A missing or
unknown `type` reads as `text`. Any other element with that id is reported with one
`console.error` (`reportAttribute`) and the picker renders inline, so the element never writes to a
hidden, password, checkbox or native date field.

Text that is already in the input when the picker attaches is read once, like typed text
(`bindInput` in `src/vanilla/mount.ts`). Text that parses and passes the constraints becomes the
first state of the picker and is rewritten in the picker's format. The `onChange`, `onComplete`,
`onMonthChange` and `onInvalidSelection` options do not run for it and no event is emitted. Text
that gives no selection is left as it is, and so is a range whose end is refused. A picker that
starts with a selection, or whose `value` the host controls, does not read the text and writes its
own over it. `tests/vanilla/security.test.ts` covers these rules and the ones for `for`.

`attributeChangedCallback` never throws into `window.onerror`: an attribute longer than
`MAX_ATTRIBUTE_LENGTH` is dropped before any parsing, and a decode or update failure is caught.
Both cases produce exactly one `console.error` naming the attribute (`reportAttribute`), and the
element keeps its previous state.

### When another script has changed `Object.prototype`

The library cannot stop another script from adding a key to `Object.prototype`. It does make sure
that such a key is not read as an option, a value or a field that the host never set.
`fromObjectPrototype` in `src/core/plain-date.ts` is the shared test. It is true only when
`Object.prototype` itself would answer the read, so an own field and a getter on a class (Luxon,
Temporal) still count.

- **Options and props.** The engine keeps its options on an object with no prototype, in the
  constructor and in `setOptions` (`src/core/engine.ts`). `resolveConstraints`
  (`src/core/constraints.ts`) reads from a copy of the same kind. The vanilla binding does this
  for its options and for every `update()` patch (`ownOptions` in `src/vanilla/mount.ts`), for
  the render config (`ownConfig` in `src/vanilla/renderer.ts`) and for the options set through
  properties of the custom element. Every exported React component and `DatePickerProvider`
  copy their props the same way (`ownProps` in `src/react/own-props.ts`). `useDatePicker` passes
  an option on to the engine only when the host set it (`ownOption`), and `mergeProps` does not
  merge a `style` or a handler that only `Object.prototype` supplies.
- **Nested option objects.** A `labels` or `formatters` member counts only when the host object
  carries it (`readMember` in `src/core/intl.ts`). The fields of the `time` option are read the
  same way: `minTime` and `maxTime` in the engine (`timeBound`), `enabled`, `minuteStep` and
  `use12Hours` in the vanilla renderer (`timeOption`), and `enabled`, `use12Hours`, `minTime`,
  `maxTime` and `minuteStep` in the React `DatePicker` and `TimePicker` (`ownField` in
  `src/react/own-props.ts`). So are the optional fields of a preset: `hint`, `isActive` and
  `hideWhenInvalid` when presets are resolved (`field` in `src/core/presets.ts`), `shortcut` in
  the engine (`ownShortcut`), and the `label` and `hint` a chip shows (`metaField` in the vanilla
  renderer, `dayMetaField` in React). `field` in `src/core/presets.ts` also reads the `id`,
  `label`, `hint`, `from`, `includeToday` and `offset` options of the preset factories, the `id`,
  `getValue` and `label` of a definition given to `createPreset`, and the `id` and `getValue`
  that make an entry of `presets` a preset (`isPresetLike`).
- **Values.** `isPlainDate` and `toPlainDate` do not take `year`, `month` or `day` from the
  prototype, and a `Date` is always read through its own methods. The `dates`, `range`, `start`,
  `end` and `times` of a value are read only when the value carries them (`readField` and
  `hasField` in `src/core/selection.ts`). So are the two ends of a range entry in
  `disabledDates`, `enabledDates` and `blockedRanges` (`hasRangeKey` and `rangeEdge` in
  `src/core/constraints.ts`), the two ends of an entry in the `blocked-ranges` attribute
  (`toRangeList` in `src/vanilla/element.ts`) and the `times` of the stored selection (`ownTimes`
  in the engine, `clampSelection`, and the time picker of each binding).
- **Results of host functions.** The core reads a preset result (`carries` and `field` in
  `src/core/presets.ts`), the `selectable`, `reason` and `message` of an `isDateUnavailable`
  answer (`evaluateCustom`), the `holiday` flag of a `dayMeta` result (`buildMonths` in
  `src/core/calendar.ts`) and the `isValid` flag of a library date (`isInvalidInstance` in
  `src/core/adapters.ts`) from the object itself. Both renderers read the `note`, `badge`,
  `tooltip`, `className`, `dots` and `style` of a `dayMeta` result, and the `color` and `label`
  of a dot, the same way (`metaField` in the vanilla renderer, `dayMetaField` in React).
- **`Intl` options.** Every options object given to an `Intl` constructor is built without a
  prototype (`withoutPrototype` in `src/core/plain-date.ts`, `meridiemFormatOptions` in
  `src/react/components/time-picker.tsx`). A `timeZone`, `calendar` or `hour12` on
  `Object.prototype` does not change formatted text. The week data and the text direction of a
  locale come from the `Intl.Locale` object or its class (`weekInfo` and `isRTL` in
  `src/core/intl.ts`). In a browser that has neither the method nor the older accessor they are
  not taken from `Object.prototype`, and the built-in table of week starts has no prototype.

Some reads still go through the prototype chain. The known ones are:

- A member that holds a function, such as the `on*` options that `useDatePicker` forwards and the
  `toDate`, `toJSDate` and `valueOf` methods that a library adapter looks for. Putting a function
  there takes a script that already runs in the page.
- The `past` and `future` of a `yearRange` object (`resolveYearSpan` in `src/core/calendar.ts`).
  Both are capped at `MAX_YEAR_SPAN` whatever they hold.
- The `field` and `scrollIntoView` of the object that `select` and `focusDate` take as a second
  argument (`src/core/engine.ts`).
- The props of a React component where React copies them itself before the component runs, as
  React 19 does when a host passes a `ref`. That copy includes the enumerable keys of
  `Object.prototype`, and `ownProps` cannot tell such a key from a prop the host passed.
- The fields of an object that a host builds itself and hands to an exported function, to a
  preset `getValue` or to `handleKeyDown`. Examples are the `preferFuture` of the parse options,
  the `minSelections` of an `applySelection` request, the modifier keys of a key event that is a
  plain object, and the fields of a `ConstraintContext` or a `PresetContext`. The engine and both
  bindings set every one of these on the objects they build, and a key event from the browser or
  from React answers for its own modifier keys.

`tests/security-constraints.test.ts`, `tests/security-engine.test.ts`,
`tests/security-intl.test.ts`, `tests/security-presets.test.ts`, `tests/react/security.test.tsx`
and `tests/vanilla/security.test.ts` each have a block that runs these reads against a changed
prototype.

### Elements that shadow `document.body` or `document.activeElement` by name

An element with a `name` attribute can shadow the built-in document property of that name. A
plain read of `document.body` or `document.activeElement` may then return that element. Both
bindings read these properties through the accessor on `Document.prototype`, which such an
element does not replace.

- The React binding (`src/react/dom.ts`) reads `body`, `activeElement` and `documentElement` this
  way and uses the result only when it is an `Element`. That covers the default portal target and
  the viewport size in `Popover`, the element that focus returns to, the Tab focus trap, and the
  focus tracking in the day grid and the zoom grid.
- The vanilla binding (`documentProperty` in `src/vanilla/dom.ts`) reads the `body`,
  `activeElement`, `defaultView` and `documentElement` of the document the picker lives in
  through the same accessor.
- The vanilla binding looks up a day cell only inside its own root (`dayKeyWithin` in
  `src/vanilla/renderer.ts`), so markup around the picker that carries the `dpng-day` class and a
  `data-date` attribute is not taken for a day. Each month grid is named by `aria-label` and
  refers to no element id, so an element with the same id elsewhere in the page cannot name it.

Both helpers fall back to the plain read where there is no `Document` global, or where the
accessor refuses a document that another DOM implementation built. Document methods such as
`getElementById`, `createElement` and `addEventListener` are called directly and are not covered.
`tests/react/security.test.tsx` covers `body`, `activeElement` and `documentElement`.
`tests/vanilla/security.test.ts` covers the same three and `defaultView`.

### Denial of service

Everything the library does is synchronous on the thread that calls it. In a browser the exposure
is a frozen page, not a remote service. On a server that renders the picker it is a slow
response, and the module-level formatter and locale caches are shared by every request the
process serves. Every input that reaches a loop, a regular expression, an `Intl` formatter or
one of those caches is bounded as follows. `tests/security.test.ts` exercises the parser, the
attributes, the edge dates and the numeric options. `tests/security-constraints.test.ts`,
`tests/security-engine.test.ts` and `tests/security-intl.test.ts` exercise the bounds that name
them below. These four suites run their heavy cases (100 kB and 1 MB strings, absurd numeric
options, ranges far longer than `MAX_SPAN_DAYS`) under a 2,000 ms wall-clock budget
(`BUDGET_MS`). `tests/react/security.test.tsx` gives its minute step cases 5,000 ms.

**Free-text parser (`src/core/parse.ts`)**

- `parseDateString` and `parseRangeString` return `null` for any string longer than
  `MAX_INPUT_LENGTH = 256` characters, checked before preprocessing or any regular expression
  runs. `engine.parseInput` calls these, so a 100 kB paste is refused in constant time.
- Within that length, tokenised input is rejected past 3 numeric or 8 named tokens
  (`parseNumericParts` / `parseNamedParts`).
- The quadratic patterns previously in this file are gone: edge punctuation is trimmed by a
  two-ended linear scan (`trimPunctuation`, one code point at a time against `NAME_CHARACTER`)
  and trailing sentence punctuation by `stripTrailing`, neither of which backtracks.

**Custom element attributes (`src/vanilla/element.ts`)**

- `MAX_ATTRIBUTE_LENGTH = 512 * 1024` characters (512 KiB). Longer values are rejected before
  parsing, both on first connection (`safeOptionsForAttribute`) and on change
  (`attributeChangedCallback`), with one `console.error`.
- `MAX_LIST_LENGTH = 10_000` entries, applied to JSON arrays, comma-separated lists and the
  `value` attribute in `multiple` mode before any per-entry work.
- `RANGE_SPLIT` has no leading `\s*`, so a whitespace-heavy `value` in range mode splits in
  linear time; parts are trimmed instead.

**Engine, calendar and constraints (`src/core`)**

- Every date the engine stores or navigates to is bounded to `MIN_YEAR = -270_000` …
  `MAX_YEAR = 274_000` (`src/core/intl.ts`, `clampYear`). `readDate` in `src/core/engine.ts`
  applies it to `today`, `month`, `defaultMonth`, the arguments of `select` / `hover` /
  `focusDate` / `goToMonth`, parser output, and every stored value (`normalizeBounded`).
  `resolveConstraints` clamps `minDate` / `maxDate` the same way and clips every epoch-day span
  (`blockedRanges`, disabled and enabled ranges) to `LOWEST_DAY` … `HIGHEST_DAY`
  (`src/core/constraints.ts`); every date a preset yields is clamped in `src/core/presets.ts`.
  The bounds stop short of the `Date` limit (±275,760) so derived dates — outside days, decade
  screens, the year list — still format without `Intl` throwing.
- `nextMonth(count)` / `previousMonth(count)` clamp their target through `clampYear`
  (`src/core/engine.ts`), so a huge count lands on the first or last _formattable_ month —
  years `-270000` / `274000`, `MIN_YEAR` / `MAX_YEAR` in `src/core/intl.ts`, kept inside the
  wider `Date`-representable range so the decade screen and the year list still format at the
  edge — rather than overflowing or being ignored; the count arithmetic itself is bounded by
  `MAX_NAVIGATION_MONTHS`.
- `numberOfMonths` is capped at `MAX_NUMBER_OF_MONTHS = 24` (`src/core/calendar.ts`, applied in
  `buildMonths` and in the engine's `buildSettings`).
- `yearRange` is capped at `MAX_YEAR_SPAN = 1_000` years on each side (`toReach` in
  `src/core/calendar.ts`). For a view year inside `[MIN_YEAR, MAX_YEAR]`, which is the only kind
  the engine passes on, `buildYearOptions` lists no year outside those bounds. For any other view
  year the list is still no longer than the two sides plus the view year itself.
- `eachDayOfInterval` (`src/core/plain-date.ts`) returns an empty array when the span exceeds
  10,000 days. Its `step` is read as a whole number of at least 1. Zero, a negative number, a
  fraction below 1 and a value that is not finite all count as 1, and a fraction above 1 loses
  its fraction (`tests/security-intl.test.ts`).
- No constraint check walks more than `MAX_SPAN_DAYS = 10_000` days (`src/core/constraints.ts`).
  When `preventCrossingBlocked` is on, which is the default, and a day rule is set
  (`disabledDates`, `enabledDates`, `blockedRanges`, `disabledDaysOfWeek` or `disableWeekends`),
  a range longer than that is refused with the reason `max-span` before any day between its ends
  is read (`evaluateSpan`), and `clampSelection` shortens such a range to that many days. With
  crossing allowed, `clampSelection` walks back from an unavailable end at most that many days
  and then returns `null` (`shrinkEnd`). `nextBlockedAfter` and `previousBlockedBefore` read at
  most that many days whatever limit they are given. Past that point their `null` means the days
  were not read. In the engine (`src/core/engine.ts`) a pick never stores a refused range. The pick
  changes nothing and is reported through `onInvalidSelection`. There is one exception. With
  `resetOnComplete: false`, a plain click whose moved edge would give a refused range starts a new
  range on that day, if the day can be a start. A range that arrives through `value`,
  `defaultValue` or `setValue` is stored, and `snapshot.validation` reports it as not valid. The
  hover preview of a range ends that many days from its anchor (`capPreview`).
  `tests/security-constraints.test.ts` and `tests/security-engine.test.ts` cover these.
- `snapshot.validation` judges a date list of up to `MAX_DATES_JUDGED_EACH_REBUILD = 100` dates
  each time the snapshot is rebuilt. A longer list keeps its verdict until the list, the
  constraints or the active field changes, so a hover does not walk it again (`validate` in
  `src/core/engine.ts`, `tests/security-engine.test.ts`).
- A rolling `multiple` selection that holds more dates than `maxSelections` is cut down in one
  pass (`keepNearest` in `src/core/selection.ts`). Each distance is measured once, and a date
  whose distance is not a number is dropped first (`tests/security-engine.test.ts`).
- The `locale` option goes through `resolveLocale` (`src/core/intl.ts`) before the engine, the
  parser or the text of a bound input uses it. An underscore is read as a hyphen, and a
  well-formed tag is used in its canonical form, so `en_gb` becomes `en-GB`. A value that is not
  a string, an empty string, `'auto'`, a tag that `Intl.getCanonicalLocales` rejects and anything
  longer than `MAX_LOCALE_LENGTH = 128` characters all become the runtime locale. The exported
  format helpers take a locale directly. They replace one that is not a string or is over that
  length the same way before it becomes part of a cache key (`keyLocale`).
  `tests/security-intl.test.ts` covers this, and `tests/vanilla/security.test.ts` covers the
  `locale` attribute.
- The module-level memo tables are bounded. `remember` in `src/core/bounded-cache.ts` drops the
  oldest entry before it adds one to a full table. The limits are `MAX_FORMATTERS = 512` date
  formatters and `MAX_WEEK_INFO_ENTRIES = 128` week data entries (`src/core/intl.ts`),
  `MAX_LOCALE_ENTRIES = 128` locales in each of the six parser tables (`src/core/parse.ts`) and
  `MAX_TIME_ZONE_FORMATTERS = 128` time zone formatters (`src/core/plain-date.ts`). Every entry
  can be rebuilt from its key, so a dropped entry costs time and never changes a result.
  `tests/security-intl.test.ts` fills each table past its limit.
- `today(timeZone)` (`src/core/plain-date.ts`) looks a zone up only when it is a non-empty string
  of at most 64 characters. Any other value reads as no zone, and the answer is the date in the
  runtime zone. A name that `Intl` does not know gives the same answer
  (`tests/security-intl.test.ts`).
- `time.minuteStep` is used only when it is a finite number of 1 or more, and it is floored to
  whole minutes. Every other value, a string included, falls back to 30 (`minuteOptions` in
  `src/react/components/time-picker.tsx`, `minuteStep` in `src/vanilla/renderer.ts`). The React
  time picker also falls back to 30 for a step above 60. The step then gives at most 60 minute
  marks in React and 1,440 times in each vanilla time list. `tests/react/security.test.tsx` and
  `tests/vanilla/security.test.ts` cover the step.
- Day dots are capped at 3 (`MAX_DOTS` in both bindings).

**Still unbounded, by design**

Arrays passed as JavaScript options or element properties (`disabledDates`, `enabledDates`,
`blockedRanges`, `presets`, a `multiple`-mode `value`) have no length cap; `resolveConstraints`
walks them once per option change. These are host configuration written in code, not text an
end user can type or an attribute a template can inject, and a host that builds them from an
untrusted source should cap them first.

### Supply chain

- Zero runtime dependencies; the tarball (`files` in `package.json`, verified with
  `npm pack --dry-run`) contains only `dist/`, `README.md`, `LICENSE`,
  `THIRD-PARTY-NOTICES.md`, `CHANGELOG.md` and `package.json`.
- `package-lock.json` is committed and every workflow installs with `npm ci --ignore-scripts`, so
  the installed tree is exactly the reviewed one and no dependency can run an install script in CI
  or in a release build.
- Releases are published from `.github/workflows/release.yml` through npm trusted publishing. npm
  exchanges the workflow's OIDC identity for a short-lived credential that can publish this one
  package. No workflow uses an npm token, so a release has no long-lived publishing secret to leak.
  Every version published this way carries a signed provenance attestation linking it to the tag
  and workflow run that built it. The publish fails if the attestation cannot be made.
- The release workflow refuses a tag that does not match the version in `package.json`, that
  points at a commit outside `main`, or whose version is not a plain `X.Y.Z`. This check catches
  tagging mistakes. It is not an access control, because GitHub runs the copy of the workflow that
  is stored in the pushed commit, and npm checks only that a publish comes from a file named
  `release.yml` in this repository. Anyone who can push to this repository can publish.
- The job that holds publishing rights checks out no code and installs no dependencies. It
  publishes the tarball packed by a separate job that has no publishing rights, and neither job
  restores a dependency cache.
- Every workflow declares least-privilege `permissions` (`contents: read` at the top level,
  elevated per job) and pins every action it calls to a full commit SHA. One of those actions,
  `actions/upload-pages-artifact`, calls another action and pins it to a commit SHA as well.
  Before an action update is merged, the new version is checked for inner actions that are not
  pinned to a commit SHA. Checkouts do not leave the job token in the git configuration of the
  working tree (`persist-credentials: false`).
- `.github/workflows/ci.yml` runs an `audit` job on every push and pull request:
  `npm audit --omit=dev --audit-level=high` for the production tree and
  `npm audit --audit-level=critical` for the whole tree. The package has no runtime dependencies,
  so the production tree is empty and the first gate has nothing to report. The development
  tooling (the linter, the test runner, the bundler) is not part of the published package. An
  advisory against it is fixed by updating the tool, and a critical one fails CI until that
  update lands.
- `.github/workflows/codeql.yml` runs CodeQL with the `security-extended` query suite on every
  push to `main`, every pull request and weekly. It scans the source and the workflow files.
- `.github/dependabot.yml` opens weekly update PRs for npm packages and GitHub Actions, and the
  same PRs update the SHA pins. A release must be seven days old before it is proposed, which
  keeps most compromised releases out of the tree because they are usually removed within days.
  Security updates are not delayed.
- Git history has been scanned for committed secrets; none were found.

## The demo site

The demo at <https://karthikbaikati.github.io/datepicker-nextgen/> is a static Vite build
(`demo/`) deployed by `.github/workflows/pages.yml`. That workflow deploys after each successful
release run started by a tag push, or when it is itself run by hand. It builds only a commit that
a version tag of this repository points at. A manual run takes a version tag and nothing else, so
it cannot be pointed at a branch. It also stops when npm does not have that version. These checks
catch mistakes. They are not an access control, because anyone who can push to this repository
can move a tag or change the workflow. A manual run of the release workflow is a rehearsal and
deploys nothing. Each deploy passes the same lint, typecheck and test gates as CI.

- **HTTPS**: `http://` requests receive a `301` to `https://` (verified with `curl -I`). The CSP
  below also carries `upgrade-insecure-requests`.
- **Content Security Policy**: GitHub Pages cannot send response headers, so
  `vite.config.ts` injects the policy as a `<meta http-equiv>` tag at build time. The one inline
  script (the dark-mode flash preventer) is allow-listed by a SHA-256 hash computed over the
  emitted body, and the build fails if a second inline script or any `style="…"` attribute
  appears. The policy is:

  ```
  default-src 'none';
  script-src 'self' 'sha256-…';
  style-src 'self' https://fonts.googleapis.com;
  font-src https://fonts.gstatic.com;
  img-src 'self' data:;
  connect-src 'none';
  base-uri 'none';
  form-action 'none';
  object-src 'none';
  upgrade-insecure-requests
  ```

  No `'unsafe-inline'` or `'unsafe-eval'` anywhere. The library and the demo style elements
  through the CSSOM, which `style-src` does not govern, so inline styles are not needed.

- **Referrer policy**: `<meta name="referrer" content="strict-origin-when-cross-origin">`,
  injected by the same plugin.

Two things GitHub Pages genuinely cannot provide, stated as limitations rather than hidden:

- **No HSTS.** Project sites on `*.github.io` send no `Strict-Transport-Security` header
  (verified with `curl -I` on the live site) and Pages offers no way for a site to add one. The
  `github.io` domain is **not on the HSTS preload list** — only `github.com` is (checked against
  <https://hstspreload.org>, which reports `github.io` as `unknown` and `github.com` as
  `preloaded`) — so a visitor's very first plain-`http://` request relies solely on the `301`
  redirect, which a hostile network could intercept before the browser ever sees the secure
  page. The `301` and `upgrade-insecure-requests` cover every later request and every
  sub-resource, but not that first navigation. Mitigation: every published link to the demo
  uses `https://` (the README's "Live demo" link; no `http://` link to the site exists in
  `README.md`, `CHANGELOG.md`, `package.json` or `demo/index.html`), so a visitor who follows a
  link never makes the plain request.
- **No clickjacking protection.** The CSP specification ignores `frame-ancestors` when the
  policy is delivered in a `<meta>` tag, and `X-Frame-Options` is header-only. The demo can be
  framed by any origin. It is deliberately omitted from the meta policy so the document does not
  claim a protection it cannot enforce. The demo holds no state and submits nothing
  (`form-action 'none'`), so there is nothing for a framing page to hijack.

## The checklist, item by item

| #   | Item                          | Status                  | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ----------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1   | Hide API keys                 | Done                    | No workflow uses a stored secret. Releases authenticate through npm trusted publishing, which needs no token, and nothing in the repo, bundle or demo contains a key.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2   | Purge secrets from Git        | Done                    | Every commit in history has been scanned; no secret has ever been committed, so there is nothing to purge.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 3   | Expose only the public DB key | Not applicable          | There is no database and no database client; this would apply only if the demo or library talked to a hosted data service, which neither does.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 4   | Enable row-level security     | Not applicable          | No database, so there are no rows and no policies to attach to them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 5   | Encrypt sensitive data        | Not applicable          | The library stores and transmits nothing; the only data it holds is the in-memory date selection, which the host reads through `onChange` and is responsible for from there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 6   | Enforce server-side auth      | Not applicable          | There is no server, no accounts and no protected resource; this would apply only if a backend existed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 7   | Lock record access            | Not applicable          | No records exist; see items 4 and 6.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 8   | Block field tampering         | Not applicable          | Constraint checks in `src/core/constraints.ts` reject a disabled date even if the DOM is tampered with, but that is a UX guard; the host's own server must re-validate any submitted date, because everything in this package runs in the user's browser.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 9   | Secure session cookies        | Not applicable          | No sessions and zero uses of `document.cookie`; the demo sets no cookies and the CSP denies all `connect-src`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 10  | Hash passwords                | Not applicable          | No accounts and no passwords anywhere in the project.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 11  | Rate limit login              | Not applicable          | No login exists to rate-limit.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 12  | Add bot protection            | Not applicable          | Nothing accepts a submission: the library emits events to host code and the demo's CSP sets `form-action 'none'`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 13  | Parameterize queries          | Not applicable          | No queries of any kind are constructed; there is no SQL, no query language and no interpreter fed by strings.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 14  | Validate all input            | Done                    | `toPlainDate` (`src/core/plain-date.ts`) returns `null` for a non-integer `year` / `month` / `day` (`Number.isInteger`, which also rejects `NaN` and `±Infinity`), for a year outside what `Date` represents (`-271820` … `275759`) and for an unparseable string or number; `plainDate()` truncates fractional arguments. The engine then clamps every accepted date to `[-270000, 274000]` (`readDate`). Numbers pass `Number.isFinite`; the parser refuses text over 256 characters; attributes go through a closed switch with `JSON.parse` only, a 512 KiB length cap, a 10,000-entry list cap and shape filtering. The three CSS hooks in item 15 are type-checked, not content-validated. |
| 15  | Escape user content           | Done                    | Every string is rendered via `textContent`, `createTextNode`, React escaping or a plain attribute; the only non-text sinks are `dayMeta.style`, `dayMeta.className` and `dots[].color`, which are shape-checked in both renderers and documented above as host-trusted CSS.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 16  | Restrict file uploads         | Not applicable          | No upload control, no `<input type="file">` and no server to receive one.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 17  | Trim API responses            | Not applicable          | There is no API; the nearest analogue, the npm tarball, is limited by the `files` allowlist to `dist/`, the licence and the docs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 18  | Add security headers          | Partial-with-limitation | A strict hashed CSP and a referrer policy are injected as `<meta>` tags at build; GitHub Pages cannot send HSTS, `X-Frame-Options` or a header CSP, so `frame-ancestors` protection is not available on the demo.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 19  | Force HTTPS                   | Done                    | `http://` requests to the demo receive a `301` to `https://`, and the CSP adds `upgrade-insecure-requests` for every sub-resource. Caveat: `github.io` is not HSTS-preloaded and Pages sends no HSTS header, so the very first plain-`http://` navigation is protected only by that redirect; every published link uses `https://`.                                                                                                                                                                                                                                                                                                                                                              |
| 20  | Scan dependencies             | Done                    | Zero runtime dependencies; committed lockfile; `npm audit` gate in CI (the production tree is empty, and a critical advisory in the development tooling fails the build); CodeQL `security-extended` on every push to `main`, PR and weekly; Dependabot for npm and Actions; every action pinned to a commit SHA.                                                                                                                                                                                                                                                                                                                                                                                |
