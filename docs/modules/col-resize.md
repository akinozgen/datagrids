---
title: colResize
type: module
description: Let people set column widths by dragging a header edge or with the keyboard, keep them in saved state, and give any column its automatic width back.
since: 0.3.0
---

# colResize

Puts a resize handle on the edge of each header cell. People drag it, or focus it and use the
arrow keys; a double-click gives the column its automatic width back.

<Demo id="mod-col-resize" />

## When to use it

Use it for lists with long text columns, or many columns, where different people need different
things wide. When the widths are a design decision, set them in CSS instead.

## Usage

```js
import { Datagrid, colResize, stateSave } from "@akinozgen17/datagrids";

new Datagrid("#agents", {
  label: "Field agents",
  columns,
  data: rows,
  use: [colResize(), stateSave()], // stateSave remembers the widths
});
```

Limit which columns get a handle, and how narrow or wide they can be:

```js
colResize({ columns: ["name", "task"], min: 80, max: 600 });
```

Set widths from code:

```js
grid.colResize.set("task", 320);
grid.colResize.set("task", null); // automatic again
grid.colResize.reset();           // every column
```

## Where the widths live

Cells never get a width. The module writes them on the `<col>` elements of a `<colgroup>` and
sets one variable on the table. Nothing is locked until somebody sets a first width; when the
last one is removed, the colgroup and the variable go away and the table lays itself out as
before.

While widths are locked:

- **One column stays flexible**: the last visible data column that has no width of its own.
  It takes up the slack, so the table still fills its frame. Widen other columns far enough and
  the flexible one shrinks to the width it had, then the table grows and scrolls sideways.
- Text that no longer fits its cell is cut off with an ellipsis. Selection, actions, drag-handle
  and row-link columns are left alone.
- A cell holding an open menu (an element with `aria-expanded="true"`) is not clipped while it is
  open.

## Keyboard

Focus a handle with `Tab`. Each handle adds one tab stop to its header;
[keyboardGrid](/modules/keyboard-grid) folds them back into its single stop.

| Key | Does |
|---|---|
| `←` / `→` | Moves the edge by 16 px |
| `Shift` + `←` / `→` | Moves it by 1 px |
| `Home` | Narrowest width (`min`) |
| `Enter` / `Space` | Automatic width |
| `Esc` (while dragging) | Back to the width before the drag |

In right-to-left layouts the arrows still move the edge in the direction they point. With
[keyboardGrid](/modules/keyboard-grid) attached, see the [limits](#with-keyboardgrid) below.

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `columns` | `string[]` | every data column | Keys of the columns that get a handle. Special columns (select, actions…) and sticky columns never do. |
| `min` | `number` (px) | `56` | Narrowest width. |
| `max` | `number` (px) | `2000` | Widest width. |
| `messages` | `Partial<ColResizeMessages>` | locale (`en` / `tr`) | `resize(column)`, `hint`, `announce(column, px)`, `reset(column)`. |
| `can` | `boolean` | `true` | Permission flag: `false` → no handles. |

## API added to the grid

Available as `grid.colResize` (typed: `grid.module(colResize)`).

| Member | Returns | Description |
|---|---|---|
| `widths()` | `Record<string, number>` | The widths the user set, by column key (px). |
| `set(key, px)` | `void` | Sets a width, kept between `min` and `max`; `null` gives the automatic width back. Unknown or non-resizable keys and values that are not positive numbers are ignored. |
| `reset()` | `void` | Every column back to automatic. |
| `refresh()` | `void` | Applies the widths again after cells were shown or hidden without the grid knowing. [responsive](/modules/responsive) calls it for you. |

## Events

| Event | Payload | When |
|---|---|---|
| `columnresize` | `{ key, width }` | After a drag ends, and after each keyboard, double-click or API change. `width` is `null` for "automatic". |

A `columnchange` event follows the change.

## Works with

- **[stateSave](/modules/state-save)**: the widths are saved and restored with the rest of the
  view; no `include` is needed, and `grid.state.reset()` clears them.
- **[colVis](/modules/colvis)** and **[colReorder](/modules/col-reorder)**: a width belongs to
  its column key, so it follows the column when it is hidden, shown or moved. Pressing on a
  handle resizes and never starts a column move.
- **[responsive](/modules/responsive)**: a table widened past its frame makes responsive collapse
  columns. Fitting the frame wins over the widths.
- **[stickyHeader](/modules/sticky-header)**: the handles work in the stuck header too.
- **Hidden containers** (tabs, modals): stored widths are applied once the grid is visible.
- **Virtual rows** (`virtual: true`): the grid itself owns the locked layout and your widths are
  written onto it. There is no flexible column, so when the columns add up to less than the
  frame, the browser stretches them.

### With keyboardGrid

The handle counts as a control inside its header cell:

- On a **non-sortable** header it is the only one, so moving onto that cell focuses it:
  `←` / `→` then resize instead of changing cell, and `Home` sets the narrowest width. Press
  `↓` to leave the header, or `End` to go to the last cell.
- On a **sortable** header the cell holds several controls: `Enter` moves to the sort button, `Tab`
  on to the handle, and `Esc` back to the cell.

## Accessibility

- Each handle is a focusable `role="separator"` with `aria-orientation="vertical"`, a name
  ("Column width: Task") and `aria-valuenow` / `valuemin` / `valuemax` in pixels.
- The handle is always visible as a thin line, not only on hover.
- Keyboard changes are announced politely ("Task: 320 pixels").

## Replaces in DataTables

| DataTables | datagrids |
|---|---|
| Third-party column-resize plug-ins | `colResize()` |
| `columns.width` for fixed design widths | CSS on the header cells |

## Gotchas

- **A column has no handle.** It is a special or sticky column, or not listed in `columns`.
- **A column grew wider than I dragged another one.** That is the flexible column filling the
  frame.
- **A column disappeared after I widened another.** [responsive](/modules/responsive) is attached
  and collapsed it.

## Related

- [colVis](/modules/colvis) · [colReorder](/modules/col-reorder) · [stateSave](/modules/state-save) · [responsive](/modules/responsive)
