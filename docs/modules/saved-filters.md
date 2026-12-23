---
title: savedFilters
type: module
description: Named filter sets people save and reuse from a toolbar popover, stored in localStorage or in your own backend, applied in one load.
since: 0.2.0
---

# savedFilters

A toolbar button where people save the filters they are looking at under a name and bring them
back later with one click. Records live in `localStorage` by default, or anywhere your own store
puts them.

<Demo id="mod-saved-filters" />

## When to use it

Use it on list pages where each person builds their own combinations of filters and returns to
them. It differs from the two neighbouring modules:

| | [filterPresets](/modules/filter-presets) | [stateSave](/modules/state-save) | savedFilters |
|---|---|---|---|
| Who defines them | You, in code | Nobody: automatic | The user, in the grid |
| What is kept | Fixed, named value sets | The last view (sort, page size, hidden columns; opt-in filters, search, page) | Named filter sets (panel, filters, search; opt-in sort) |
| Where it lives | Your code | localStorage, with an expiry | A store you can replace; localStorage without expiry by default |
| UI | Chip group (`filters` slot) | None | Button and popover (`start` slot) |

## Usage

```js
import { Datagrid, serverSide, yajra, filterPanel, savedFilters } from "@akinozgen17/datagrids";

new Datagrid("#agents", {
  label: "Field agents",
  columns,
  use: [
    serverSide({ url: "/api/agents", protocol: yajra(), csrf: true }),
    filterPanel({ fields: { unit: "#unit", status: "#status" } }),
    savedFilters(),
  ],
});
```

A record holds:

- the raw values of every [filterPanel](/modules/filter-panel) control, empty ones included;
- the other `grid.filters()` entries ([column filters](/modules/column-filters), your own keys)
  whose values survive JSON;
- the search text;
- the sort, only with `include: ["search", "sort"]`. `include` replaces the default
  `["search"]`, so list both.

Page size, page number and column visibility are not part of it.

**The values the controls hold when the page loads count as "no filter"**: on their own they are
nothing to save.

**A saved filter is a full set, not a patch.** Applying one puts panel controls that the record
does not mention back to those values, removes the other filters, sets the search text (empty when
the record has none, replacing anything still being typed in the search box) and goes to page 1, all
in one load. The sort changes only when the record holds one.

The button shows the name of the filter last applied or saved. When the filters move away from it,
it is marked as modified and the popover offers to update it; clearing every filter drops it.
Filters that match a record, for example after [urlSync](/modules/url-sync) or
[stateSave](/modules/state-save) restored them, select that record.

Names are trimmed, limited to 60 characters and compared ignoring case and accents. Saving under
the name of one of your own records asks for a second click to replace it.

Recommended `use` order: data source, `filterPanel`, `columnFilters`, `filterPresets`, `stateSave`,
`urlSync`, `savedFilters`. In a `use: [...]` array the empty state does not depend on the order: the
controls are read once every module is attached and before anything restores values. With chained
`.use()` calls, **attach the data source before `savedFilters`**.

## Storing on the server

Pass a `store` with three methods. Each may answer directly or with a promise.

| Method | Does |
|---|---|
| `list({ grid, signal })` | Returns every saved filter of this grid, in display order: `{ id, name, values, readonly? }`. |
| `save(filter, { grid, signal })` | Creates the record when `filter.id` is `undefined`, replaces it otherwise. |
| `remove(id, { grid, signal })` | Deletes the record. |

- **Return the stored record** (`id`, `name`, `values`) from `save`. You may return nothing
  instead: the list is then read again. That also covers a backend without an update endpoint that
  creates a new record and deletes the old one; the module finds the new one by its name.
- Store `values` as is, as JSON. Extra fields on a record (`owner`, `createdAt`…) are kept and
  passed to events. Numeric ids are read as strings.
- To show the user a message, `throw new Error("message")` (or a string). Other errors, such as a
  `TypeError` from a failed `fetch`, show a generic message.
- Pass `signal` to `fetch`: it aborts when the grid is destroyed. A slow list does not delay the
  data, but the button stays busy until it answers; add your own timeout if you need one.
- Calls run one after another.

<Demo id="mod-saved-filters-store" />

A Laravel backend:

```php
// database/migrations/…_create_saved_filters_table.php
Schema::create('saved_filters', function (Blueprint $table) {
    $table->id();
    $table->foreignId('user_id')->nullable()->constrained()->cascadeOnDelete(); // null: shared with everyone
    $table->string('grid', 64);
    $table->string('name', 60);
    $table->json('values');
    $table->timestamps();
    $table->index(['grid', 'user_id']);
});

// routes/web.php
Route::middleware('auth')->prefix('saved-filters/{grid}')->group(function () {
    Route::get('/', [SavedFilterController::class, 'index']);
    Route::post('/', [SavedFilterController::class, 'store']);
    Route::put('{filter}', [SavedFilterController::class, 'update']);
    Route::delete('{filter}', [SavedFilterController::class, 'destroy']);
});

// app/Http/Controllers/SavedFilterController.php
class SavedFilterController extends Controller
{
    public function index(Request $request, string $grid)
    {
        return SavedFilter::where('grid', $grid)
            ->where(fn ($q) => $q->where('user_id', $request->user()->id)->orWhereNull('user_id'))
            ->orderBy('name')->get()
            ->map(fn ($f) => ['id' => (string) $f->id, 'name' => $f->name, 'values' => $f->values, 'readonly' => $f->user_id === null]);
    }

    public function store(Request $request, string $grid)
    {
        $data = $request->validate(['name' => 'required|string|max:60', 'values' => 'present|array']);
        $filter = SavedFilter::create($data + ['grid' => $grid, 'user_id' => $request->user()->id]);
        return ['id' => (string) $filter->id, 'name' => $filter->name, 'values' => $filter->values];
    }

    public function update(Request $request, string $grid, SavedFilter $filter)
    {
        abort_unless($filter->user_id === $request->user()->id && $filter->grid === $grid, 404);
        $filter->update($request->validate(['name' => 'required|string|max:60', 'values' => 'present|array']));
        return ['id' => (string) $filter->id, 'name' => $filter->name, 'values' => $filter->values];
    }

    public function destroy(Request $request, string $grid, SavedFilter $filter)
    {
        abort_unless($filter->user_id === $request->user()->id && $filter->grid === $grid, 404);
        $filter->delete();
        return response()->noContent();
    }
}

// app/Models/SavedFilter.php
class SavedFilter extends Model
{
    protected $guarded = [];
    protected $casts = ['values' => 'array', 'user_id' => 'integer'];
}
```

And the store that talks to it:

```js
import { savedFilters } from "@akinozgen17/datagrids";

const base = "/saved-filters/agents";

async function api(path, method, body, signal) {
  const res = await fetch(base + path, {
    method,
    signal,
    credentials: "same-origin",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Requested-With": "XMLHttpRequest",
      "X-CSRF-TOKEN": document.querySelector('meta[name="csrf-token"]')?.content ?? "",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error((await res.json().catch(() => null))?.message ?? "");
  return res.status === 204 ? undefined : res.json();
}

savedFilters({
  store: {
    list: ({ signal }) => api("", "GET", null, signal),
    save: (f, { signal }) => api(f.id ? `/${f.id}` : "", f.id ? "PUT" : "POST", { name: f.name, values: f.values }, signal),
    remove: (id, { signal }) => api(`/${id}`, "DELETE", null, signal),
  },
});
```

A failed validation (422) shows Laravel's `message` to the user; a response without one shows the
generic message.

## Shared and read-only filters

A record with `readonly: true` can be applied but not renamed, replaced or deleted; it shows a
lock instead of those buttons. Your store decides which records carry the flag. It only shapes
the UI, so the server must still check who may change what, as the controller above does.

## Dependent controls

When a control's options depend on another one, load them in `prepare`. It runs before the values
are written, may return changed values, and cancels the apply when it rejects.

```js
savedFilters({
  async prepare(values) {
    const region = values.panel?.region;
    if (region) await loadCityOptions(region); // your function: fills the city <select>
  },
});
```

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `store` | `SavedFiltersStore` | localStorage | Where the records live. |
| `key` | `string` | grid `name`, then the table `id`, then `"grid"` | Default store only. With `key` the storage key is `dg:sf:1:<key>`; without it the page path is appended: `dg:sf:1:<name or id>:<location.pathname>`. |
| `include` | `Array<"search" \| "sort">` | `["search"]` | Extra parts saved with the filters. |
| `prepare` | `(values, filter) => void \| values \| Promise` | | Runs before a saved filter is written. |
| `messages` | `Partial<SavedFiltersMessages>` | locale (`en` / `tr`) | See [Messages](/reference/messages#savedfilters). |
| `slot` / `order` | | `"start"` / `15` | Toolbar position. |
| `can` | `boolean` | `true` | Permission flag: `false` → no button. |

## API added to the grid

Available as `grid.savedFilters` (typed: `grid.module(savedFilters)`).

| Member | Returns | Description |
|---|---|---|
| `list()` | `ReadonlyArray<SavedFilter>` | The loaded records; empty until the store answered. |
| `active()` | `{ id, modified } \| null` | The saved filter in effect. |
| `apply(id)` | `Promise<boolean>` | Applies it in one load. `false` when unknown, cancelled, replaced by a later `apply()` or failed. Never rejects. |
| `save(name, { id? })` | `Promise<SavedFilter \| null>` | Saves the current filters. With `id`, replaces (and renames) that record; without it, creates one or replaces your own record of the same name, without asking. `null`: cancelled, nothing to save, or an unknown or read-only `id`. |
| `rename(id, name)` | `Promise<SavedFilter \| null>` | Renames; values stay. `null`: unknown, read-only or cancelled. |
| `remove(id)` | `Promise<boolean>` | Deletes without asking. `false`: unknown, read-only or cancelled. |
| `refresh()` | `Promise<void>` | Reads the list from the store again. |
| `open()` / `close()` | `void` | The popover. |

`save`, `rename`, `remove` and `refresh` reject when the store fails. `save` and `rename` also
reject for an empty name or one that is already in use.

## Events

| Event | Payload | Cancelable | Fires when |
|---|---|---|---|
| `beforeFilterApply` | `{ filter, values, cancel() }` | yes | Before a saved filter is applied. `values` is a copy you may edit. |
| `filterapply` | `{ filter }` | — | The values were written and the load started. |
| `beforeFilterSave` | `{ filter, cancel() }` | yes | Before `store.save`: new, updated or renamed. You may edit `filter.values`. Cancelling leaves the name form open. |
| `filtersave` | `{ filter, created }` | — | The store saved it. |
| `beforeFilterRemove` | `{ filter, cancel() }` | yes | Before `store.remove` (after the confirm dialog, when deleted from the popover). |
| `filterremove` | `{ filter }` | — | The record was deleted. |
| `filtererror` | `{ op, error, filter? }` | — | `list`, `save` (rename included), `remove` or `apply` failed. The error is also logged to the console. |

## Accessibility

- The trigger is a `<button aria-haspopup="dialog">`; its name carries the active filter's name,
  "(modified)" or the number of saved filters.
- The popover is a non-modal dialog. Opening it focuses the first saved filter (or the save
  button); ↑ / ↓ / Home / End move between saved filters, Tab past either edge and Esc close it.
  Esc in the name form returns to the list.
- Each record keeps a radio-style dot (filled for the active one), and rename and delete buttons
  are always visible: nothing depends on hover or color alone.
- Deleting asks through [`grid.confirm()`](/reference/methods). Applying is announced; saving,
  renaming and deleting are reported through `grid.notify()`.

## Replaces in DataTables

The saved states of StateRestore and SearchBuilder, and hand-written "save this filter" menus
built around form fields and `table.ajax.reload()`.

## Gotchas

- **Function filters are not saved.** `grid.filters()` values that do not survive JSON (functions,
  `Date`, class instances) are left out of records and left alone on apply. filterPanel controls
  are saved by their raw values, so a `format` function is fine.
- **A fixed page value in `grid.filters()` is saved and restored too.** Send page context such as
  a tenant id with the data source's `params` instead.
- **Saved filters disappeared after a URL change.** Without `key`, the storage key ends with
  `location.pathname`. Set `key` when the path varies (`/teams/42/agents`) or may change.
- **The console says a storage key is taken.** Two grids on the page resolve to the same key; give
  each a `name` or a `key`.
- **A filter you removed from the page is still sent.** Old records keep their keys. Prune them:

  ```js
  grid.on("beforeFilterApply", ({ values }) => {
    delete values.filters?.legacyFlag;
  });
  ```

- **`apply()` returns `false` right after `new Datagrid()`.** The list has not arrived yet. Call it
  after the first `load`, once `await grid.savedFilters.refresh()` has resolved.
- **With `filterPanel({ auto: false })`** saving keeps what the controls show, applied or not.
- **It did not reopen with my last filter.** Saved filters are applied by hand. To come back to the
  last view automatically use `stateSave({ include: ["filters"] })`.
- **When the store fails**: a list that cannot be read shows an error with a retry button in the
  popover; a failed save or rename shows its message in the form; a failed apply, update or delete
  is reported through `grid.notify("error", …)`, since the popover has already closed.

## Related

- [filterPanel](/modules/filter-panel) · [columnFilters](/modules/column-filters) · [filterPresets](/modules/filter-presets) · [stateSave](/modules/state-save) · [urlSync](/modules/url-sync)
