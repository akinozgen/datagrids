---
title: tabs
type: module
description: Saved views as a segmented strip with a count on each tab — one click applies a set of filter values in one load, and the pressed tab follows the filters.
since: 0.3.0
---

# tabs

A strip of views — "All", "Open", "Waiting" — with a count on each. Pressing one sets its filter
values in one load; the pressed tab always reflects the current filters.

<Demo id="mod-tabs" />

## When to use it

Use it when a list is split into a few views people switch between all day, usually by status,
and the number in each view matters. It works like [filterPresets](/modules/filter-presets) with a
different look and counts:

| | [filterPresets](/modules/filter-presets) | tabs |
|---|---|---|
| Looks like | Chips with a radio dot and a group label | A segmented strip |
| Count badges and tones | No | Yes |
| Permission flag per item (`can`) | No | Yes |
| Toolbar place (`filters` slot) | order `-20` | order `-30` |
| API | `grid.filterPresets` | `grid.tabs` |

Both can be attached to the same grid.

## Usage

Tab values work like preset values: with [filterPanel](/modules/filter-panel) attached they write
the panel's controls, otherwise `grid.filters()`.

```js
import { Datagrid, serverSide, yajra, tabs } from "@akinozgen17/datagrids";

new Datagrid("#agents", {
  label: "Field agents",
  columns,
  use: [
    serverSide({ url: "/api/agents", protocol: yajra(), csrf: true }),
    tabs({
      tabs: [
        { id: "all", label: "All", values: {}, default: true },
        { id: "open", label: "Open", values: { status: "open" } },
        { id: "waiting", label: "Waiting", values: { status: "pending" }, tone: "warn" },
      ],
      counts: "counts", // a key of the response
    }),
  ],
});
```

Pressing a tab sets its values and clears every other key any tab uses. Pressing the pressed tab
again applies it again; it does not turn off.

Give `tabs` in `use: [...]`. If you chain `.use()` calls instead, attach
[urlSync](/modules/url-sync) before `tabs`, or the default tab is applied before the URL is read.

## Counts

`counts` gives one object keyed by tab id. It is read after every load, from one of three places.
A function therefore runs on each load, on client grids also after a sort or a page change; keep
it cheap.

**The response**: a dotted path into the last response body.

```js
counts: "counts"; // { "data": […], "counts": { "all": 128, "open": 41, "waiting": 7 } }
```

With yajra, add it with `->with('counts', $counts)`.

**Your own computation**: a function of `(response, grid)`. On a client grid, `grid.rows()` holds
every row, filtered or not, as in the demo above.

**A separate request**: return a promise.

```js
counts: () =>
  fetch("/api/agents/counts", { headers: { Accept: "application/json" } }).then((res) => {
    if (!res.ok) throw new Error(res.statusText);
    return res.json();
  });
```

Count each view **without** the tab's own filter. A server that counts the filtered query reports
zero for every other tab.

- A finite number, or a string that reads as one, is formatted for the locale; `0` is shown.
- Anything else hides that tab's badge. A result that is not an object hides them all and logs a
  console warning.
- A rejected promise is logged and the badges keep their last numbers. A slow answer never
  overwrites a newer one.
- `grid.tabs.refreshCounts()` reads them again without reloading the rows.

## URL, saved state and the default tab

The pressed tab is derived from the filters. When [urlSync](/modules/url-sync),
[stateSave](/modules/state-save), [savedFilters](/modules/saved-filters) or a control changes
them, the pressed tab follows; when no tab matches, none is pressed.

- The `default` tab is applied only when nothing else has set any of the keys the tabs use. A
  link with filters in it, or restored state, wins.
- It is applied just before the first load, so `grid.filters()` does not show it yet right after
  `new Datagrid(…)`.
- With a default tab, choosing an "All" tab (`values: {}`) leaves nothing to put in the URL, so
  reloading the page brings the default back. [stateSave](/modules/state-save) remembers the
  pressed tab and does not.

## Clearing filters

With `target: "grid"`, [`grid.clearFilters()`](/reference/methods) goes back to the resting tab: the
`default` one, else the tab that sets no value, else none. The resting tab does not count as a
filter, so the [empty state](/guide/states-and-errors) offers "Clear filters" only when something
else is set. With the panel target the values belong to the [filterPanel](/modules/filter-panel)
controls and are cleared with them.

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `tabs` | `TabItem[]` | — (required) | The views, see below. |
| `counts` | `string \| (response, grid) => object \| Promise` | | Counts by tab id. Without it there are no badges. |
| `target` | `"panel" \| "grid"` | `"panel"` when filterPanel is attached, else `"grid"` | Where values are written. |
| `label` | `string` | "View" | Accessible name of the group. |
| `messages` | `{ label, applied(label) }` | locale (`en` / `tr`) | Group name and the announcement. |
| `slot` / `order` | | `"filters"` / `-30` | Toolbar position. |
| `can` | `boolean` | `true` | Permission flag: `false` → no strip. |

### `TabItem`

| Property | Type | Description |
|---|---|---|
| `id` | `string` | Unique id; also the key in `counts`. |
| `label` | `string` | Tab text. |
| `values` | `Record<string, unknown>` | Filter key → value, as for [filterPresets](/modules/filter-presets). |
| `default` | `boolean` | Applied at first load when nothing else set the filters. |
| `tone` | tone or `(count) => tone` | Colour of the count badge: `neutral`, `info`, `ok`, `warn`, `bad`, `muted`, `accent`. The function gets `null` while the count is unknown. |
| `can` | `boolean` | `false` → the tab does not exist. |

## API added to the grid

Available as `grid.tabs` (typed: `grid.module(tabs)`).

| Member | Returns | Description |
|---|---|---|
| `active()` | `string \| null` | Id of the tab the current filters match. |
| `apply(id, { reload? })` | `void` | Applies a tab; one load unless `reload: false`. |
| `counts()` | `Record<string, number \| null>` | The last counts; `null` while unknown. |
| `refreshCounts()` | `void` | Reads the counts again. |

## Events

None of its own. Applying a tab goes through the normal reload (`beforeLoad`, `load`).

## Accessibility

- The strip is a labelled `role="group"` of `<button aria-pressed>`. It is not a `tablist`: there
  are no tab panels, and the buttons are ordinary tab stops.
- The pressed tab is raised, bold and underlined, so it does not depend on colour.
- Applying a tab is announced: "View: Open".
- On narrow screens the strip scrolls sideways and keeps the pressed tab in view.
- The strip is left out of print.

## Replaces in DataTables

No direct equivalent. It replaces hand-made status tabs that set a form field and called
`table.ajax.reload()`.

## Gotchas

- **Every other count is zero.** The server counts after applying the tab's filter.
- **No tab is pressed.** The filters match none of them.
- **The badges are missing.** The path or the function did not give an object keyed by tab id;
  check the console.

## Related

- [filterPresets](/modules/filter-presets) · [filterPanel](/modules/filter-panel) · [urlSync](/modules/url-sync) · [stateSave](/modules/state-save)
