---
title: filterChips
type: module
description: Show the applied filterPanel values as removable chips in the toolbar, with grouped fields and a "Clear all" button.
since: 0.3.0
---

# filterChips

Shows each filter in effect as a chip — "Status Open ×" — so people can see why the list is
short and remove one filter without opening the form.

<Demo id="mod-filter-chips" />

## When to use it

Use it with [filterPanel](/modules/filter-panel) when the form is collapsed, in a drawer or far
from the table. It covers the panel's fields only:
[columnFilters](/modules/column-filters) has its own chips, which sit after these.

## Usage

```js
import { Datagrid, serverSide, yajra, filterPanel, filterChips } from "@akinozgen17/datagrids";

new Datagrid("#agents", {
  label: "Field agents",
  columns,
  use: [
    serverSide({ url: "/api/agents", protocol: yajra(), csrf: true }),
    filterPanel({
      fields: {
        status: "#status",
        from: { el: "#from", label: "From" },
        to: { el: "#to", label: "To" },
        unit: "#unit",
      },
    }),
    filterChips({
      exclude: ["unit"],
      groups: { period: { label: "Period", keys: ["from", "to"] } },
    }),
  ],
});
```

It requires filterPanel; without it the grid throws [DG007](/errors/DG007).

A field gets a chip while its value is not [empty](/modules/filter-panel#labels-and-empty-values).
The chip reads "label value": the label is the field's `label` or the control's own, the value is
the selected option's text or what was typed. A checked checkbox shows its label alone.

Chips show the values **applied** to the rows. With `filterPanel({ auto: false })`, changing a
control changes no chip until you apply.

## Removing

- **×** empties that field and reloads.
- **Clear all**, shown from two chips on, empties every field that has a chip, in one load.
  Fields listed in `exclude` keep their values. `grid.filterChips.clear()` does the same.

[`grid.clearFilters()`](/reference/methods) and the empty state's "Clear filters" button are
broader: they empty every panel field, excluded ones included.

## Groups

A group shows several fields as one chip; its × empties all of them. By default the chip value is
the filled fields' texts joined with " · ". Write your own with `text`, which gets the raw values
by key; return nothing to show no chip.

```js
filterChips({
  groups: {
    period: {
      label: "Period",
      keys: ["from", "to"],
      text: ({ from, to }) => `${from || "…"} – ${to || "…"}`,
    },
  },
});
```

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `exclude` | `string[]` | `[]` | Fields that never get a chip. |
| `groups` | `Record<string, { label, keys, text? }>` | | Several fields as one chip. |
| `clearAll` | `boolean` | `true` | "Clear all" from two chips on. |
| `onChange` | `(chips) => void` | | Called when the chip list changes, for a counter outside the grid. Each chip is `{ key, label, text }`. |
| `slot` / `order` | | `"filters"` / `90` | Toolbar position. |
| `messages` | `{ label, remove(label), clearAll }` | locale (`en` / `tr`) | Group name, × name and button text. |
| `can` | `boolean` | `true` | Permission flag: `false` → no chips. |

## API added to the grid

Available as `grid.filterChips` (typed: `grid.module(filterChips)`).

| Member | Returns | Description |
|---|---|---|
| `chips()` | `Array<{ key, label, text }>` | The chips on screen. `key` is the field key, or the group name. |
| `refresh()` | `void` | Redraws from the applied values, for example after option labels arrived. |
| `clear()` | `void` | The "Clear all" action. |

## Events

None of its own. Removing a chip goes through the panel's reload (`beforeLoad`, `load`).

## Accessibility

- The chips are a group named "Applied filters". Each × is a button named after its chip
  ("Remove: Status").
- The list is updated in place, so focus stays put across loads. After removing a chip, focus
  moves to the next one, else the previous one, else "Clear all" or the table.

## Gotchas

- **A field never gets a chip.** It is in `exclude`, or its `el` is a container: a container has
  no value of its own to show. Point the field at the control.
- **The chip shows a key such as `unit` as its label.** The control has no `<label>` or
  `aria-label`; set `label` on the field.
- **The chip shows the raw value.** The select's options were filled after the chip was drawn;
  call `grid.filterChips.refresh()`.

## Related

- [filterPanel](/modules/filter-panel) · [columnFilters](/modules/column-filters) · [tabs](/modules/tabs)
