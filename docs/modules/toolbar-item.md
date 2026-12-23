---
title: toolbarItem
type: module
description: Move an element that is already on the page into the grid's toolbar, and put it back when the grid is destroyed.
since: 0.3.0
---

# toolbarItem

Moves an element your page already rendered — a select, a button group, a date picker — into the
grid's toolbar. The element itself is moved, so its listeners and widget come with it.
`destroy()` puts it back where it was.

## When to use it

Use it for server-rendered controls that belong next to the search box. To create a button from
JavaScript, use [button.custom](/modules/buttons#button-custom).

## Usage

```js
import { Datagrid, toolbarItem } from "@akinozgen17/datagrids";

new Datagrid("#agents", {
  label: "Field agents",
  columns,
  data: rows,
  use: [toolbarItem("#region-picker"), toolbarItem("#new-agent", { slot: "end" })],
});
```

The argument is a selector or an element. A selector is looked up when the grid is set up. When
nothing matches, or the element contains the grid, the console gets a warning and nothing moves.

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `slot` | `"start" \| "end" \| "filters"` | `"filters"` | Toolbar slot. |
| `order` | `number` | `0` | Position in the slot, lower first. |
| `name` | `string` | `toolbarItem1`, `toolbarItem2`… | Module name, for `grid.module()`. |
| `can` | `boolean` | `true` | Permission flag: `false` → the element stays where it is. |

## API added to the grid

With `name: "region"`, available as `grid.region`; in TypeScript, keep the definition and use
`grid.module(definition)`.

| Member | Returns | Description |
|---|---|---|
| `el` | `HTMLElement \| null` | The moved element; `null` when there was none to move. |

## Putting it back

`destroy()` returns the element to its old parent and position. If your page moved it somewhere
else in the meantime, it stays there; if the old parent has left the page, the element is only
removed from the toolbar.

## Gotchas

- **The control is no longer submitted with its form.** A moved element is outside the `<form>`
  it came from.
- **A selector stopped matching.** `#filters select` no longer finds a moved select. Select by
  id, including in [filterPanel](/modules/filter-panel) fields.
- **The label stayed behind.** Move a wrapper that holds both the label and the control.
- **It looks different.** Page rules that depended on the old parent no longer match, and the
  grid's low-specificity base styles for buttons, inputs and selects now apply.

## Related

- [filterPanel](/modules/filter-panel) · [buttons](/modules/buttons)
