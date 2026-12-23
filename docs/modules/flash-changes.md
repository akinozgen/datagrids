---
title: flashChanges
type: module
description: Briefly mark the cells whose value changed when the same view was loaded again, after an auto refresh, a silent reload or new data.
since: 0.3.0
---

# flashChanges

When the rows on screen are loaded again, the cells whose value changed light up for a moment.

<Demo id="mod-flash-changes" />

## When to use it

Use it on lists that update under the reader's eyes, usually with
[autoRefresh](/modules/auto-refresh): queues, order boards, device status.

## Usage

```js
import { Datagrid, serverSide, yajra, autoRefresh, flashChanges } from "@akinozgen17/datagrids";

new Datagrid("#queue", {
  label: "Dispatch queue",
  columns,
  rowKey: "ref", // or an `id` on each row
  use: [
    serverSide({ url: "/api/queue", protocol: yajra(), csrf: true }),
    autoRefresh({ every: 15000 }),
    flashChanges(),
  ],
});
```

## What is marked

Rows are matched by their key. A cell is marked when its column's stored value (and its `sub`
field, if the column has one) differs from the previous render. `null`, `undefined` and `""`
count as equal; objects are compared as JSON. What a `render` function draws from **other**
fields is not watched.

**Marked** after a `reload()`, a silent reload, an auto refresh, or new data such as `setData()`,
as long as the same view was asked for.

**Not marked**:

- on the first load;
- after the page, page size, sort, search, filters or request parameters changed. A parameter
  that is different on every request, such as a timestamp added by your source, therefore means
  nothing is ever marked;
- in hidden and special columns;
- with `virtual: true`, outside the rows currently rendered.

Give rows an `id` or set `rowKey`. Without one, rows are matched by position, so a row that moved
can mark the wrong cells.

`refreshRow()` is not a load: call `flash()` yourself after it.

```js
grid.refreshRow("A-1042", updated);
grid.flashChanges.flash("A-1042", ["status"]); // no columns = the whole row
```

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `columns` | `string[]` | every data column | Keys of the watched columns. |
| `newRows` | `boolean` | `false` | Also mark whole rows that were not on screen before the reload. |
| `duration` | `number` (ms) | `1600` | How long the mark stays. |
| `announce` | `boolean` | `false` | Announce "3 cells updated" in the live region. New rows are not counted. |
| `messages` | `{ updated(n) }` | locale (`en` / `tr`) | The announcement. |
| `can` | `boolean` | `true` | Permission flag: `false` → nothing is marked. |

## API added to the grid

Available as `grid.flashChanges` (typed: `grid.module(flashChanges)`).

| Member | Returns | Description |
|---|---|---|
| `flash(rowKey, columns?)` | `void` | Marks a row's cells now; without `columns`, the whole row. The row's current values become the baseline for the next load. |

## Events

None.

## Accessibility

- A mark is a background that fades back to the cell's own, plus an outline for as long as it
  lasts, so it does not depend on colour alone.
- With reduced motion there is no fade: a steady tint and the outline, then they are removed.
  In forced-colors mode the outline uses the highlight colour.
- Nothing is announced unless `announce: true`. Think twice before turning it on for a grid that
  refreshes often.

## Gotchas

- **Nothing lights up.** Check that the request parameters are the same from one load to the
  next, and that rows have a stable key.
- **A changed cell is not marked.** The column draws that value from another field; watch a
  column that holds it, or call `flash()`.

## Related

- [autoRefresh](/modules/auto-refresh) · [Lifecycle](/guide/lifecycle)
