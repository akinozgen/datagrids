---
title: Columns
type: explanation
description: Typed column factories, render functions, the text-by-default rule, export values, copy buttons, two-line and clamped cells, relative time, progress bars, in-place editing, widths in CSS and per-column permissions.
---

# Columns

A column says **what** to show (`key`, or a dotted `data` path) and **how**: render, alignment,
sorting, searching and export. The typed factories under the `column` namespace set all of that for
common value types; any option can still be overridden.

<Demo id="guide-columns" />

## Factories

```js
import { column } from "@akinozgen17/datagrids";
```

| Factory | Renders | Sorts | Exports as | Notes |
|---|---|---|---|---|
| `column.text(key)` | text, always | locale collation | string | forces text even when the source defaults to HTML — don't use it for yajra strings (see [below](#text-and-html)) |
| `column.number(key, { decimals, locale, source })` | `.dg-num`, end-aligned, negative in red | numerically | number (`#,##0.##`; fixed places with `decimals`) | `source: "number"` (default) reads data strings as machine numbers (`"0.125"`, `"1.500"` from a DECIMAL column = 1.5); `source: "tr"` for formatted text (`"1.234,5"`, `"1.500"` = 1500) |
| `column.money(key, { currency, decimals, locale, source })` | `.dg-money` + currency suffix | numerically | number with currency format | `source: "number" \| "tr" \| "html"` reads numbers, formatted strings or server HTML |
| `column.date(key, { time, timeZone, locale, source })` | `.dg-date` (+ time) | chronologically | real date | `source: "iso" \| "local" \| "dmy"` |
| `column.badge(key, { labels, tones })` | `.dg-chip` with a tone dot | by label | label text | tones: `ok`, `warn`, `bad`, `info`, `neutral`, `muted`, `accent` |
| `column.link(key, { href, target })` | `a.dg-link` | as text | text | `href: "/agents/{id}"` (values URL-encoded) or a function; only http(s), relative, `#`, `mailto:` and `tel:` URLs render as links |
| `column.html(key)` | raw HTML (opt-in) | as text | text with tags stripped | search ignores markup |
| `column.phone(key, { country, whatsapp })` | `tel:` link (+ optional WhatsApp link) | as text | text | digits normalized for the link; `country` defaults to `"90"` |
| `column.boolean(key, { labels, showFalse })` | `.dg-bool`: ✓/✕ icon + text | false before true | label text | reads `1/0`, `true/false`, `"evet"/"hayır"`, `"yes"/"no"`, `"on"/"off"`; `labels: { true: "Active", false: "Passive" }` (default by page language); `showFalse: false` leaves false cells empty |
| `column.progress(key, { max, label, tones })` | a bar with its value in text | numerically | number | see [Progress](#progress) |
| `column.toggle(key, { save, request })` | a switch that saves in place | false before true | label text | see [Editing in place](#editing-in-place) |
| `column.choice(key, { options, save, request })` | a `<select>` that saves in place | by label | label text | see [Editing in place](#editing-in-place) |
| `column.index()` | row number (page offset aware) | — | number | not sortable or searchable |
| `column.select()` | checkbox column | — | — | placeholder for the [selection](/modules/selection) module |
| `column.actions()` | action buttons / menu, sticky end | — | — | placeholder for the [actions](/modules/actions) module |

::: tip Formatting locale
`number`, `money` and `date` format with the grid's `locale` unless the column gets its own, and
`money` uses `TRY` unless you pass `currency`:
`column.money("amount", { currency: "USD", locale: "en-US" })`.
:::

Every factory takes the [column options](/reference/columns) as its second argument:

```js
column.text("name", {
  title: "Agent",
  name: "agents.name",       // server-side column name (sent as columns[i][name])
  data: "agent.full_name",   // dotted path into the row; defaults to the key
  sortable: true,
  searchable: true,
  visible: true,
  hideable: true,            // false: always visible, locked in the column menu
  exportable: true,
  align: "start",            // "start" | "end" | "center"
  className: "col-name",
  defaultContent: "n/a",     // shown for null / "" (default: a muted dash)
});
```

## Render functions

```js
column.text("name", {
  render: (value, row, ctx) => `${value} (${row.unit})`, // string → written as text
});
```

`render(value, row, ctx)` may return a **string or number** (written as text unless the column is
HTML), a **DOM Node** (appended as is — build it with DOM APIs), or `null`/`""` (shows
`defaultContent` or a muted dash). `ctx` has `row`, `key`, `index` (in the current view),
`position` (absolute, page offset included) and the cell `td`.

Rendering does not change sorting, searching or export. Override those separately:

| Option | Purpose |
|---|---|
| `value(row)` | compute the cell value instead of reading `data` |
| `compare(a, b)` | client-side sort comparator |
| `sortKey` | sort by another row field (client mode) |
| `searchText(value, row)` | text the search matches against |
| `exportValue(row)`, `exportType`, `exportFormat` | what Excel/CSV/print receive |
| `labels` | value → label map (badges; used by filters and export) |

## Text and HTML

**Cells are text by default; HTML is an explicit opt-in.** A string value or a string returned from
`render` is written with `textContent`, so `<b>` shows up as `<b>`.

To render HTML, opt in per column:

```js
column.html("notes")                          // raw HTML from the row
column.text("notes", { html: true, render })  // a render function that returns markup
```

The default for **untyped** columns (plain `{ key }` objects) comes from the data source:

| Source | Untyped columns render | Why |
|---|---|---|
| `data` / `arraySource`, `fetchAll`, `ssp()`, `dgp()`, `laravelPaginator()` | text | the values are data |
| `yajra()` | HTML | yajra/laravel-datatables escapes every non-raw column on the server and sends `rawColumns` as markup |
| DOM source (enhanced `<tbody>`) | the existing cells are adopted untouched | they are already markup |

`column.text()` always forces text. That is what you want for raw data — and exactly what you
**don't** want for a yajra endpoint, whose strings arrive already escaped (`O&#039;Brien`): written as
text, the entities would show. With `yajra()`, leave string columns untyped (`{ key: "name", title:
"Name" }`) and use typed factories for numbers, money, dates and badges, which parse the value
instead of printing it.

## Copy button

`copy` puts a small, always visible button next to the value. It is a column option, so it works on
plain `{ key }` columns and next to your own `render`:

<Demo id="guide-cells" />

```js
column.text("ref", { copy: true });                       // the stored value, as text
column.money("amount", { copy: true });                   // "12,450.00": formatted, no currency sign
{ key: "name", title: "Name", copy: (row, ctx) => `${ctx.text(row, "name")} <${ctx.text(row, "email")}>` }
```

| `copy` | What goes on the clipboard |
|---|---|
| `true` on a plain, `text`, `html`, `link` or `phone` column | the stored value as text (markup stripped on HTML columns and on `yajra()`) |
| `true` passed to `number`, `money`, `date`, `badge`, `boolean`, `progress`, `toggle` or `choice` | what the cell says: the formatted number (no currency sign), the date (with the time when the column has `time` or `relative`), the label, the progress text |
| a function | exactly the text it returns; an empty result means no button on that row |

Pass `copy` **to the factory**. `{ ...column.money("amount"), copy: true }` adds the core option to
a finished column, which copies the raw value (`12450`), not the formatted one.

A function's text is taken as it is. On an HTML-default source such as `yajra()` the row's strings
are server-escaped, so read fields with `ctx.text(row, "field")`.

The text is read when the button is clicked, not when the row was drawn. A click does not trigger
`rowClick`. The button turns into a check mark for 1.5 s and the grid announces "Copied". If the
browser refuses the clipboard, the grid reports it through `notify` and fires `copyerror`; success
fires `copy` ([events](/reference/events#core-events)). Plain HTTP pages work too. To copy whole
rows, use [`copyRows()`](/modules/selection).

## Two-line cells

`sub` adds a muted second line under the value:

```js
column.text("name", { sub: "unit" });                                  // a field path
column.text("name", { sub: (row) => `${row.unit} · ${row.place}` });   // text or a DOM Node
```

An empty result (`null`, `undefined`, `""`) leaves the cell on one line. A `sub` given as a path is
also searched by the client search; a function is not (use `searchText`). Sorting, export, print and
copy use the main value only.

## Clamping long text

`clamp: 1 | 2 | 3` cuts the value to that many lines. While it really is cut, hovering or focusing
inside it shows the full text in a tooltip (the first 600 characters). Screen readers read the whole
value, and `print()` and the exports get the full text; the browser's own print (Ctrl+P) keeps the
cut. Give the column a width in CSS so there is something to cut against:

```css
#agents td[data-key="brief"] .dg-clamp { max-inline-size: 20rem; }
```

## Header and cell tooltips

```js
column.money("amount", {
  headerTitle: "Including tax",
  cellTitle: (value, row) => (value < 0 ? `Credit of ${row.name}` : null), // empty → no tooltip
});
```

Both use the grid's own tooltip and set the accessible description; no `title` attribute is written.
`value` is the stored value (on an HTML-default source, strings arrive as plain text).

::: info Server-rendered rows
`copy`, `sub`, `clamp` and `cellTitle` apply to cells the grid draws. Rows adopted from an existing
`<tbody>` ([DOM source](/guide/data-sources#dom-progressive-enhancement)) keep your markup as it is.
:::

## Relative time

```js
column.date("seen", { title: "Last seen", relative: true }); // "5 minutes ago", "yesterday"
```

Within 24 hours, or on the same calendar day, the text counts minutes and hours; beyond that it
counts local calendar days ("yesterday"), then months and years ("1 month ago"). It works for future
dates and is refreshed once a minute while the page is visible. The full date and time are in the tooltip and the accessible
description; touch screens have no hover, so add them with `sub` if people need them there. Sorting,
search, export and copy use the absolute date. A `source: "local"` or `"dmy"` value is read in the
browser's time zone: if your server writes times of another zone, send ISO strings with an offset.

The same wording is available as a function: `column.relativeTime(date, locale, now?)`.

## Progress

```js
column.progress("done");                                      // the value is a percentage
column.progress("used", { max: "quota", label: "both" });     // "42 / 100 · 42%"
column.progress("used", { max: 500, tones: { 0: "ok", 80: "warn", 95: "bad" } });
```

`max` is a number, a row path or a function (default `100`). `tones` maps lower bounds in percent to
a tone, or is a function `(percent, row) => tone`. The number is always written next to the bar, so
colour is never the only signal. Over 100 % the bar stays full while the text says the real figure.
Without a usable `max` the cell shows the number alone. Sorting, filtering and export use the
**value**, not the percentage.

## Editing in place

`column.toggle()` (an on / off switch) and `column.choice()` (a native `<select>`) save a single
value from the cell:

<Demo id="guide-edit" />

### Saving

Give the column **one** of `save` or `request`; without either it is read-only.

```js
// your own call: resolve = saved, reject or throw = failed
column.toggle("active", { save: (row, value, { signal }) => api.setActive(row.id, value, { signal }) });

// or a request through grid.action(): same origin, CSRF, session and error handling
column.choice("status", {
  options: { open: "Open", done: "Done" },
  request: { url: "/agents/{id}/status", method: "PATCH" }, // body: { status: value }
});
```

The control changes at once. The row object is written only after the save succeeded; if it fails,
the control goes back and the message is shown. With `request`, the server's message (a `422`, for
example) is shown by `grid.action()`. With `save`, the message of the thrown `Error` is shown. While
a cell is saving, further clicks on it are ignored and the row carries `data-dg-saving`, so
[autoRefresh](/modules/auto-refresh) waits. If the grid redraws the row under a focused control, the
focus moves to the new one.

### Permission, state and confirmation

```js
column.toggle("active", {
  request: { url: "/agents/{id}/active" },
  editable: (row) => row.canEdit,                  // false: read-only value
  disabled: (row) => (row.locked ? "Locked record." : false), // visible, inactive, reason in a tooltip
  confirm: "Change the status of {name}?",         // or (row, value) => "…" | null
  success: "Saved.",                               // default: no message
});
```

Events: `beforeEdit` (cancelable), `edit`, `editerror`.

### Which value

The value comes from the column's `data` path (or `value(row)`), and `save` / `request` get it back
in the same form: a boolean for `toggle`, the option's own `value` for `choice` (a number stays a
number). A `toggle` needs something it can read as a boolean (`1/0`, `true/false`, `"yes"/"no"`…);
`null` or markup shows a dash. When your endpoint renders such a column as HTML (yajra), point
`data` at the raw field: `column.toggle("active", { data: "active_raw", … })`.

The row keeps the type it had: a `toggle` over `1/0`, `"1"/"0"` or `"true"/"false"` writes the same
form back (otherwise a boolean), and a `choice` over a number stays a number. Sources that hold
escaped HTML strings (yajra) get the written string escaped too. `save`, `request` and the events
still receive the plain value.

With a `value` accessor the grid never writes the row, because it does not know which field is behind
it. Update the row in `save`; if the value read back still differs, a server source reloads silently
and an array or DOM source logs a development notice.

Rows need a stable key (`rowKey`, `id` or `DT_RowId`): without one the value is shown read-only.

With `request`, a `{field}` that resolves to nothing sends no request: the edit fails like any other.
A dotted `data` path gives a nested default body (`"flags.on"` → `{ flags: { on: false } }`).

After a successful save only the control changes. If other cells depend on the value, pass
`reload: true`. Array and DOM sources keep the rows they have drawn, so there call
`grid.refreshRow(key)` in an `edit` listener instead.

On a closed `<select>` the arrow and letter keys open the list instead of changing the value, so
nothing is saved by moving through options. Under [keyboardGrid](/modules/keyboard-grid) the arrows
move between cells.

## Widths live in CSS

The grid never writes inline widths, with two exceptions: while
[virtual rows](/guide/performance#virtual-rows) are on, measured widths are locked in a
`<colgroup>`, and the [colResize](/modules/col-resize) module writes the widths the user dragged. Size
columns with CSS, keyed by `data-key`:

```css
#agents th[data-key="ref"] { inline-size: 7rem; }
#agents :is(th, td)[data-key="task"] { min-inline-size: 18rem; }
```

Long text wraps by default (`top`-aligned rows); typed values (numbers, money, dates, chips) never
wrap. `wrap: false` on the grid keeps every cell on one line; `.dg-clamp` clamps a block to two
lines (`--dg-clamp` changes it).

## Cell primitives

The stylesheet ships small, themeable building blocks you can return from `render`:

| Class | Use |
|---|---|
| `.dg-id` | monospace identifier pill |
| `.dg-link` | link with a permanent underline hint |
| `.dg-chip[data-tone]` | status badge (`column.badge` uses it) |
| `.dg-user` › `.dg-avatar` + `.dg-user-body` › `.dg-user-name` + `.dg-sub` | person cell |
| `.dg-num`, `.dg-money` › `.dg-money-cur`, `.dg-date` › `.dg-date-time` | typed values (bidi-isolated) |
| `.dg-phone` | phone number, never wraps |
| `.dg-clamp` | clamp to `--dg-clamp` lines |
| `.dg-sub` | secondary line |
| `.dg-cell` › `.dg-cell-main` › `.dg-cell-value` + `.dg-copy` | written by the grid around `sub` / `copy` cells |
| `.dg-meter[data-tone]` | progress bar + text (`column.progress` uses it) |
| `.dg-switch`, `.dg-cell-select` | editable cells (`column.toggle`, `column.choice`) |
| `.dg-empty-value` | the muted dash for empty cells |

## Permissions and visibility

- `can: false` — the column **does not exist**: it is not rendered, not in the column menu, not
  exported, not saved in state and not sent to the server. Use it for role-based columns
  (`can: user.isAdmin`).
- `visible: false` — the column exists but starts hidden; users can show it from the
  [column menu](/modules/colvis). Hidden columns are still sent to the server (in definition order).
- `hideable: false` — always visible.

## Changing columns at runtime

`grid.setColumns(defs)` swaps the column set without destroying the grid: the header is rebuilt,
sorts on removed columns are dropped, `columnchange` fires and the data reloads.
`grid.setColumnVisible(key, bool)` toggles one column.

## Related

- [Column options reference](/reference/columns)
- [Export](/modules/export) — how typed columns become real Excel numbers and dates
- [Server protocols](/guide/server-protocols) — how columns are sent to the server
