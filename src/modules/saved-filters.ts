// Saved filters: a toolbar popover that stores named filter sets (localStorage or your own store) and applies one in a single load.
import { notice } from "../core/warn";
import type { DatagridApi, ModuleDef, SavedFilter, SavedFilterDraft, SavedFilterValues, SortSpec } from "../core/types";
import { fold } from "../core/collate";
import { frag, h, nextId, setTip, toggleAttr } from "../core/util";
import { icons } from "../dom/icons";
import { createPanel, toolbarButton } from "../dom/popover";

export interface SavedFiltersStoreContext {
  grid: DatagridApi;
  /** aborted when the grid is destroyed: pass it to fetch */
  signal: AbortSignal;
}

/** Where saved filters live. Every method may answer directly or with a promise. */
export interface SavedFiltersStore {
  /** every saved filter of this grid, in display order */
  list(ctx: SavedFiltersStoreContext): SavedFilter[] | PromiseLike<SavedFilter[]>;
  /**
   * Creates (`filter.id` undefined) or replaces (`filter.id` set) a record.
   * Return the stored record (with its id), or nothing: the list is then read again.
   */
  save(filter: SavedFilterDraft, ctx: SavedFiltersStoreContext): SavedFilter | void | PromiseLike<SavedFilter | void>;
  remove(id: string, ctx: SavedFiltersStoreContext): void | PromiseLike<void>;
}

export interface SavedFiltersMessages {
  button: string;
  hint: string;
  empty: string;
  loadFailed: string;
  save: string;
  nothingToSave: string;
  update: (name: string) => string;
  nameLabel: string;
  namePlaceholder: string;
  submit: string;
  overwrite: string;
  rename: (name: string) => string;
  remove: (name: string) => string;
  removeConfirm: (name: string) => string;
  removeLabel: string;
  readonly: string;
  modified: string;
  nameRequired: string;
  nameExists: (name: string) => string;
  nameTaken: (name: string) => string;
  failed: string;
  storageFailed: string;
  applied: (name: string) => string;
  saved: (name: string) => string;
  renamed: (name: string) => string;
  removed: (name: string) => string;
}

const tr: SavedFiltersMessages = {
  button: "Kayıtlı filtreler",
  hint: "Filtreleri kaydedin, sonra tek tıkla uygulayın",
  empty: "Henüz kayıtlı filtre yok.",
  loadFailed: "Kayıtlı filtreler yüklenemedi.",
  save: "Geçerli filtreleri kaydet…",
  nothingToSave: "Kaydedilecek filtre yok. Önce bir filtre uygulayın.",
  update: (n) => `“${n}” kaydını güncelle`,
  nameLabel: "Filtre adı",
  namePlaceholder: "Örn. Açık görevler",
  submit: "Kaydet",
  overwrite: "Üzerine yaz",
  rename: (n) => `Yeniden adlandır: ${n}`,
  remove: (n) => `Sil: ${n}`,
  removeConfirm: (n) => `“${n}” kayıtlı filtresi silinsin mi?`,
  removeLabel: "Sil",
  readonly: "Salt okunur",
  modified: "değiştirildi",
  nameRequired: "Bir ad yazın.",
  nameExists: (n) => `“${n}” adında bir kayıt var. Üzerine yazmak için yeniden kaydedin.`,
  nameTaken: (n) => `“${n}” adı kullanılıyor.`,
  failed: "İşlem tamamlanamadı. Yeniden deneyin.",
  storageFailed: "Tarayıcı depolaması kullanılamıyor; filtre kaydedilemedi.",
  applied: (n) => `Kayıtlı filtre uygulandı: ${n}`,
  saved: (n) => `Filtre kaydedildi: ${n}`,
  renamed: (n) => `Yeni ad: ${n}`,
  removed: (n) => `Kayıtlı filtre silindi: ${n}`,
};
const en: SavedFiltersMessages = {
  button: "Saved filters",
  hint: "Save the current filters and reuse them",
  empty: "No saved filters yet.",
  loadFailed: "Couldn't load saved filters.",
  save: "Save current filters…",
  nothingToSave: "There are no filters to save. Apply a filter first.",
  update: (n) => `Update “${n}”`,
  nameLabel: "Filter name",
  namePlaceholder: "e.g. Open tasks",
  submit: "Save",
  overwrite: "Replace",
  rename: (n) => `Rename: ${n}`,
  remove: (n) => `Delete: ${n}`,
  removeConfirm: (n) => `Delete the saved filter “${n}”?`,
  removeLabel: "Delete",
  readonly: "Read-only",
  modified: "modified",
  nameRequired: "Enter a name.",
  nameExists: (n) => `A saved filter named “${n}” already exists. Save again to replace it.`,
  nameTaken: (n) => `The name “${n}” is already in use.`,
  failed: "That didn't work. Try again.",
  storageFailed: "Browser storage isn't available, so the filter wasn't saved.",
  applied: (n) => `Saved filter applied: ${n}`,
  saved: (n) => `Filter saved: ${n}`,
  renamed: (n) => `Renamed to ${n}`,
  removed: (n) => `Saved filter deleted: ${n}`,
};

export interface SavedFiltersOptions {
  /** where the records live; default: localStorage */
  store?: SavedFiltersStore;
  /** localStorage key part (default store only); defaults to the grid name, then the table id */
  key?: string;
  /** extra parts saved with the filters; default ["search"] */
  include?: Array<"search" | "sort">;
  /**
   * Runs before a saved filter's values are written (e.g. load the options of dependent selects).
   * May return changed values. A rejection cancels the apply.
   */
  prepare?(values: SavedFilterValues, filter: SavedFilter): void | SavedFilterValues | PromiseLike<void | SavedFilterValues>;
  messages?: Partial<SavedFiltersMessages>;
  slot?: "start" | "end";
  order?: number;
  /** permission flag */
  can?: boolean;
}

export interface SavedFiltersApi {
  /** the loaded records (empty until the store answered) */
  list(): ReadonlyArray<SavedFilter>;
  /** the saved filter in effect, and whether the filters moved away from it since (null: none) */
  active(): { id: string; modified: boolean } | null;
  /** applies a saved filter in one load; false when unknown, cancelled or `prepare` failed */
  apply(id: string): Promise<boolean>;
  /**
   * Saves the current filters. With `id` that record is replaced (and renamed to `name`); without it a new
   * record is created, or your own record with the same name is replaced. null: cancelled or nothing to save.
   */
  save(name: string, o?: { id?: string }): Promise<SavedFilter | null>;
  /** renames a record, values untouched; null: unknown, read-only or cancelled */
  rename(id: string, name: string): Promise<SavedFilter | null>;
  /** deletes a record without asking; false: unknown, read-only or cancelled */
  remove(id: string): Promise<boolean>;
  /** reads the list from the store again */
  refresh(): Promise<void>;
  open(): void;
  close(): void;
}

type Raw = Record<string, string | string[] | null>;
type Panel = { raw(): Raw; set(p: Raw, o?: { reload?: boolean }): void };
/** A focusable spot of the list view that survives a re-render. */
type Spot = { id?: string; act?: string | null };

const BOOKMARK =
  '<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false"><path d="M4.5 2.5h7a.5.5 0 0 1 .5.5v10.5L8 10.75 4 13.5V3a.5.5 0 0 1 .5-.5z"/></svg>';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isAbort = (e: unknown) => (e as { name?: unknown } | null)?.name === "AbortError";
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const sameSort = (a: SortSpec[], b: SortSpec[]) => a.length === b.length && a.every((s, i) => s.key === b[i]!.key && s.dir === b[i]!.dir);

/** Object keys sorted, recursively. */
const stable = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stable) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v;
const list = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x) => x != null && x !== "").map(String).sort();

/** Canonical comparable form of saved values. Exported for tests. */
export function filterSignature(values: SavedFilterValues, base: Raw, parts: { search: boolean; sort: boolean }): string {
  const panel = Object.keys(base).sort().map((k) => [k, list(values.panel && k in values.panel ? values.panel[k] : base[k])]);
  const filters = Object.entries(values.filters ?? {})
    .filter(([, v]) => !(v == null || v === "" || (Array.isArray(v) && !v.length)))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => [k, stable(v)]);
  const sort = parts.sort ? (values.sort ?? []).map((s) => `${s.key}:${s.dir}`) : null;
  return JSON.stringify([panel, filters, parts.search ? values.search ?? "" : "", sort]);
}

/** True when a value survives JSON (primitives, arrays and plain objects of them; `undefined` members drop out). Exported for tests. */
export function jsonSafe(v: unknown): boolean {
  if (v === null || typeof v === "string" || typeof v === "boolean") return true;
  if (typeof v === "number") return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(jsonSafe);
  if (typeof v !== "object") return false;
  const proto = Object.getPrototypeOf(v);
  return (proto === Object.prototype || proto === null) && Object.values(v).every((x) => x === undefined || jsonSafe(x));
}

const isText = (v: unknown) => typeof v === "string";
const isSortList = (v: unknown) =>
  Array.isArray(v) && v.every((s) => isObj(s) && isText(s.key) && (s.dir === "asc" || s.dir === "desc"));
const SHAPES = { panel: isObj, filters: isObj, search: isText, sort: isSortList };

/** Stored values without the parts of the wrong shape: one bad record must not break the list or a load. */
function cleanValues(values: unknown): SavedFilterValues {
  const out: Record<string, unknown> = isObj(values) ? { ...values } : {};
  for (const [part, ok] of Object.entries(SHAPES)) {
    if (!(part in out) || ok(out[part])) continue;
    if (out[part] != null) notice("savedFilters", `a saved filter holds "${part}" of the wrong type; it is ignored.`);
    delete out[part];
  }
  return out as SavedFilterValues;
}

/** The records of a store answer that can be used; ids become strings, the first of a repeated id wins. */
function sanitize(records: unknown): SavedFilter[] {
  const out = new Map<string, SavedFilter>();
  let bad = !Array.isArray(records);
  for (const r of Array.isArray(records) ? records : []) {
    if (!isObj(r) || !(typeof r.id === "number" || (typeof r.id === "string" && r.id)) || typeof r.name !== "string" || !r.name) bad = true;
    else if (!out.has(String(r.id))) out.set(String(r.id), { ...r, id: String(r.id), values: cleanValues(r.values) } as unknown as SavedFilter);
  }
  if (bad) notice("savedFilters", "the store returned invalid records; they are skipped.");
  return Array.from(out.values());
}

/** storage keys of the grids alive on this page */
const liveKeys = new Set<string>();

function localStore(key: string, failed: string): SavedFiltersStore {
  let storage: Storage | null = null;
  try {
    storage = localStorage;
  } catch {
    /* sandboxed iframe / blocked storage */
  }
  // unreadable data counts as empty but stays where it is until the next successful write
  const read = (): Array<{ id?: unknown } | null> => {
    try {
      const p = JSON.parse(storage?.getItem(key) ?? "null");
      return p?.v === 1 && Array.isArray(p.items) ? p.items : [];
    } catch {
      return [];
    }
  };
  const write = (items: unknown[]) => {
    try {
      storage!.setItem(key, JSON.stringify({ v: 1, items }));
    } catch (e) {
      notice("savedFilters", `could not write to storage (${(e as Error).name}).`);
      throw new Error(failed);
    }
  };
  return {
    list: () => read() as SavedFilter[],
    save: ({ id, name, values }) => {
      const record: SavedFilter = { id: id ?? globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 8), name, values };
      // read again before writing: another tab may have added records
      const items = read();
      const i = items.findIndex((x) => String(x?.id) === record.id);
      items.splice(i < 0 ? items.length : i, 1, record);
      write(items);
      return record;
    },
    remove: (id) => write(read().filter((x) => String(x?.id) !== id)),
  };
}

export function savedFilters(opts: SavedFiltersOptions = {}): ModuleDef<"savedFilters", SavedFiltersApi> {
  return Object.freeze<ModuleDef<"savedFilters", SavedFiltersApi>>({
    name: "savedFilters" as const,
    kind: "toolbar" as const,
    can: opts.can,
    setup(ctx) {
      const { grid } = ctx;
      const m = { ...(ctx.locale.startsWith("tr") ? tr : en), ...opts.messages };
      const inc = new Set(opts.include ?? ["search"]);
      // read on every use: a host may wrap the panel API
      const panelApi = () => (grid as unknown as { filterPanel?: Panel }).filterPanel;
      // the controls before any restore: what a panel field missing from a record goes back to. Taken at the
      // first header render: every module of `use` is attached by then and no ready() has restored anything
      let base: Raw | null = null;
      const takeBase = () => {
        const raw = panelApi()?.raw();
        if (raw) base ??= { ...raw };
      };

      let key = "";
      let store = opts.store;
      if (!store) {
        const id = opts.key ?? grid.name ?? (ctx.table.id || "grid");
        // a given key is the developer's own: no path, so the records survive a URL change
        const path = opts.key != null ? "" : `:${location.pathname}`;
        let slot = id;
        for (let n = 2; liveKeys.has(`dg:sf:1:${slot}${path}`); n++) slot = `${id}-${n}`;
        if (slot !== id) notice("savedFilters", `storage key "${id}" is taken on this page; using "${slot}". Give the grid a \`name\`.`);
        key = `dg:sf:1:${slot}${path}`;
        liveKeys.add(key);
        store = localStore(key, m.storageFailed);
      }
      const storeCtx: SavedFiltersStoreContext = { grid, signal: ctx.signal };

      let records: SavedFilter[] = [];
      let status: "loading" | "ready" | "error" = "loading";
      let activeId: string | null = null;
      let modified = false;
      let busy = false;
      let preparing = 0;
      let applySeq = 0;
      let dead = false;

      const find = (id: string) => records.find((r) => r.id === id);
      const unknown = (id: string) => notice("savedFilters", `unknown saved filter "${id}".`);
      const squash = (s: string) => s.replace(/\s+/g, " ").trim();
      const clean = (s: string) => squash(s).slice(0, 60);
      /** the name to store: an unchanged one stays as the store has it, however long */
      const named = (name: string, target?: SavedFilter) => (target && squash(name) === squash(target.name) ? target.name : clean(name));
      const sameName = (a: string, b: string) => fold(clean(a), ctx.locale) === fold(clean(b), ctx.locale);
      const taken = (name: string, except?: SavedFilter) => records.some((r) => r !== except && sameName(r.name, name));
      const messageOf = (e: unknown): string => {
        if (typeof e === "string" && e) return e;
        // runtime errors (TypeError, SyntaxError…) are not messages for the user
        const o = e as { message?: unknown; name?: unknown; kind?: unknown } | null;
        return o && typeof o.message === "string" && o.message && (o.kind !== undefined || o.name === "Error") ? o.message : m.failed;
      };
      const failed = (e: unknown) => {
        if (!isAbort(e)) grid.notify("error", messageOf(e));
      };
      const report = (op: "list" | "save" | "remove" | "apply", error: unknown, filter?: SavedFilter | SavedFilterDraft) => {
        console.error("[datagrids] savedFilters", error);
        grid.emit("filtererror", { op, error, filter });
      };

      /* ---------- values ---------- */

      const current = (): SavedFilterValues => {
        const out: SavedFilterValues = {};
        const raw = panelApi()?.raw();
        if (raw) out.panel = { ...raw };
        // panel keys are saved through the panel; functions, dates… are not saved at all
        const filters = Object.entries(grid.filters()).filter(([k, v]) => !(raw && k in raw) && jsonSafe(v));
        if (filters.length) out.filters = Object.fromEntries(filters);
        if (inc.has("search") && grid.search()) out.search = grid.search();
        if (inc.has("sort")) out.sort = grid.sort();
        return out;
      };
      const sig = (v: SavedFilterValues, sort = false) => filterSignature(v, base ?? {}, { search: inc.has("search"), sort });
      /** sorting alone is not a filter */
      const nothing = (v: SavedFilterValues) => sig(v) === sig({});

      /** Writes a full set (not a patch) and loads once. */
      const write = (v: SavedFilterValues): Promise<void> => {
        grid.batch(() => {
          const p = panelApi();
          const raw = p?.raw() ?? {};
          if (p) {
            const values: Raw = { ...base };
            // "" and null both mean empty (a backend may turn one into the other): the control's own form wins
            for (const [k, value] of Object.entries(v.panel ?? {})) if (list(value).length || list(base?.[k]).length) values[k] = value;
            p.set(values, { reload: false });
          } else if (v.panel && Object.keys(v.panel).length)
            notice("savedFilters", "a saved filter holds filterPanel values but filterPanel is not attached; they are skipped.");
          const patch: Record<string, unknown> = {};
          for (const [k, cur] of Object.entries(grid.filters())) if (!(k in raw) && jsonSafe(cur)) patch[k] = null;
          for (const [k, value] of Object.entries(v.filters ?? {})) if (!(k in raw)) patch[k] = value;
          grid.filters(patch); // always called: back to page 1
          if (inc.has("search")) grid.search(v.search ?? "");
          if (inc.has("sort") && v.sort) {
            const sort = v.sort.filter((s) => grid.query().columns.find((c) => c.key === s.key)?.sortable);
            if ((sort.length || !v.sort.length) && !sameSort(sort, grid.sort())) grid.sort(sort);
          }
        });
        // client: recompute the loaded rows (reload() would fetch them again)
        return grid.mode === "server" ? grid.reload() : grid.load();
      };

      /* ---------- trigger + panel ---------- */

      const id = nextId("dg-saved");
      const trigger = toolbarButton({ label: m.button, icon: BOOKMARK, caret: true, badge: "" });
      trigger.classList.add("dg-saved-trigger");
      trigger.setAttribute("aria-haspopup", "dialog");
      trigger.setAttribute("aria-controls", id);
      const text = trigger.querySelector<HTMLElement>(".dg-btn-text")!;
      const badge = trigger.querySelector<HTMLElement>(".dg-btn-badge")!;
      const modText = h("span", { class: "dg-offscreen" });
      const mod = h("span", { class: "dg-saved-mod", id: `${id}-m` }, modText);
      badge.before(mod);
      text.id = `${id}-t`;
      text.setAttribute("dir", "auto");
      badge.id = `${id}-b`;
      // labelledby reads hidden nodes: parts that are not shown are emptied
      trigger.setAttribute("aria-labelledby", `${text.id} ${mod.id} ${badge.id}`);
      const icon = trigger.firstElementChild!;
      const spinner = frag(icons.spinner).firstElementChild!;
      ctx.toolbar({ slot: opts.slot ?? "start", order: opts.order ?? 15, el: trigger });
      const panel = createPanel(ctx.root, { id, role: "dialog", "aria-label": m.button });
      panel.el.classList.add("dg-saved");

      const paint = () => {
        if (dead) return;
        const a = activeId == null ? undefined : find(activeId);
        // a collapsed space keeps "text count" one phrase for label-in-name checks
        text.textContent = `${a ? a.name : m.button} `;
        badge.textContent = a || status !== "ready" || !records.length ? "" : String(records.length);
        mod.hidden = !(a && modified);
        modText.textContent = mod.hidden ? "" : `(${m.modified})`;
        toggleAttr(trigger, "data-active", !!a);
        toggleAttr(trigger, "data-modified", !!a && modified);
        toggleAttr(trigger, "aria-busy", status === "loading" || busy || preparing > 0, "true");
        const want = preparing ? spinner : icon;
        if (trigger.firstElementChild !== want) trigger.firstElementChild!.replaceWith(want);
        setTip(trigger, a ? `${m.button}: ${a.name}${modified ? ` (${m.modified})` : ""}` : m.hint, true);
        if (panel.open && panel.el.getAttribute("data-view") === "list") showList();
      };

      /** Recomputes the record in effect: the last one stays; a matching one is adopted. */
      const sync = () => {
        if (dead) return;
        const cur = current();
        const is = (r: SavedFilter) => {
          const sort = inc.has("sort") && Array.isArray(r.values.sort);
          return sig(r.values, sort) === sig(cur, sort);
        };
        const act = activeId == null ? undefined : find(activeId);
        const exact = act && is(act) ? act : records.find(is);
        if (exact) activeId = exact.id;
        else if (!act || nothing(cur)) activeId = null;
        modified = !exact && activeId != null;
        paint();
      };

      const focusAt = (s: Spot, o?: FocusOptions) => {
        const row = Array.from(panel.el.querySelectorAll<HTMLElement>(".dg-saved-row")).find((r) => r.getAttribute("data-id") === s.id);
        const hit = s.act ? (s.id == null ? panel.el : row)?.querySelector<HTMLElement>(`[data-act="${s.act}"]`) : row?.querySelector<HTMLElement>(".dg-saved-apply");
        (hit ?? panel.el.querySelector<HTMLElement>("button"))?.focus(o);
      };

      const iconButton = (act: string, label: string, svg: string) => {
        const b = h("button", { type: "button", class: "dg-saved-act", "data-act": act, "aria-label": label, "data-dg-tip": label });
        b.append(frag(svg));
        return b;
      };

      const row = (r: SavedFilter) => {
        const on = r.id === activeId;
        const li = h("li", { class: "dg-saved-row", "data-id": r.id, "data-active": on, "data-readonly": !!r.readonly },
          h("button", { type: "button", class: "dg-panel-item dg-saved-apply", "aria-current": on && "true" },
            h("span", { class: "dg-saved-dot", "aria-hidden": "true" }),
            h("span", { class: "dg-panel-item-label", dir: "auto" }, r.name),
            on && modified && h("span", { class: "dg-panel-item-meta" }, m.modified)));
        if (r.readonly) {
          const lock = h("span", { class: "dg-saved-lock", "data-dg-tip": m.readonly });
          lock.append(frag(icons.lock), h("span", { class: "dg-offscreen" }, ` (${m.readonly})`));
          li.append(lock);
        } else li.append(iconButton("rename", m.rename(r.name), icons.edit), iconButton("remove", m.remove(r.name), icons.trash));
        return li;
      };

      /** Room beside the trigger (gap and edge margin as the panel positions itself): short viewports shrink the list. */
      const fit = () => {
        const r = trigger.getBoundingClientRect();
        panel.el.style.setProperty("--dg-_room", `${Math.max(document.documentElement.clientHeight - r.bottom, r.top) - 14}px`);
      };

      const showList = () => {
        const view = h("div", { class: "dg-saved-view" }, h("div", { class: "dg-panel-label", id: `${id}-h` }, m.button));
        if (status === "loading") {
          const s = h("div", { class: "dg-saved-status", role: "status" });
          s.append(frag(icons.spinner), ctx.messages.loading);
          view.append(s);
        } else if (status === "error") {
          view.append(h("div", { class: "dg-saved-error", role: "alert" }, `${m.loadFailed} `,
            h("button", { type: "button", class: "dg-textbtn", "data-act": "retry" }, ctx.messages.retry)));
        } else if (!records.length) view.append(h("div", { class: "dg-saved-status" }, m.empty));
        else view.append(h("ul", { class: "dg-saved-list", role: "list", "aria-labelledby": `${id}-h` }, ...records.map(row)));

        const empty = status === "ready" && nothing(current());
        const save = h("button", {
          type: "button",
          class: "dg-btn",
          "data-variant": "primary",
          "data-act": "save",
          "aria-disabled": (status !== "ready" || empty) && "true",
          "aria-describedby": empty && `${id}-n`,
        }, m.save);
        const a = status === "ready" && modified ? find(activeId!) : undefined;
        // the hint sits in the foot, which stays in place while the list scrolls
        view.append(h("div", { class: "dg-panel-foot dg-saved-foot" }, save,
          a && !a.readonly && h("button", { type: "button", class: "dg-btn", "data-act": "update" }, m.update(a.name)),
          empty && h("div", { class: "dg-saved-hint", id: `${id}-n` }, m.nothingToSave)));

        panel.el.setAttribute("data-view", "list");
        fit();
        // unchanged content is left alone (a load happens often): scroll position and a pressed button survive
        if (panel.el.firstElementChild?.isEqualNode(view)) return;
        const focused = document.activeElement;
        const spot: Spot | null =
          focused && panel.el.contains(focused)
            ? { id: focused.closest(".dg-saved-row")?.getAttribute("data-id") ?? undefined, act: focused.getAttribute("data-act") }
            : null;
        const scrolled = panel.el.querySelector(".dg-saved-list")?.scrollTop;
        panel.el.replaceChildren(view);
        const rows = view.querySelector(".dg-saved-list");
        if (rows && scrolled) rows.scrollTop = scrolled;
        if (spot) focusAt(spot, { preventScroll: true });
        panel.reposition();
      };

      /** Name form: a new record, or renaming `record`. */
      const showForm = (record?: SavedFilter) => {
        const input = h("input", {
          class: "dg-saved-name",
          id: `${id}-i`,
          type: "text",
          maxlength: 60,
          autocomplete: "off",
          spellcheck: "false",
          dir: "auto",
          placeholder: m.namePlaceholder,
          "aria-describedby": `${id}-e`,
        });
        input.value = record?.name ?? "";
        const error = h("div", { class: "dg-saved-error", id: `${id}-e`, role: "alert" });
        const cancel = h("button", { type: "button", class: "dg-btn", "data-variant": "ghost", "data-act": "cancel" }, ctx.messages.confirmCancel);
        const submit = h("button", { type: "submit", class: "dg-btn", "data-variant": "primary" }, m.submit);
        const form = h("form", { class: "dg-saved-form", novalidate: true, "data-mode": record ? "rename" : "save" },
          h("label", { class: "dg-panel-label", for: `${id}-i` }, m.nameLabel),
          input,
          error,
          h("div", { class: "dg-panel-foot" }, cancel, submit));
        const back = () => {
          showList();
          focusAt(record ? { id: record.id, act: "rename" } : { act: "save" });
        };
        const say = (message: string, invalid: boolean) => {
          error.textContent = message;
          toggleAttr(input, "aria-invalid", invalid, "true");
        };
        const setBusy = (on: boolean) => {
          toggleAttr(form, "aria-busy", on, "true");
          cancel.disabled = submit.disabled = on;
          submit.querySelector("svg")?.remove();
          if (on) submit.prepend(frag(icons.spinner));
        };
        const send = async () => {
          if (form.hasAttribute("aria-busy")) return;
          const name = clean(input.value);
          if (!name) return say(m.nameRequired, true);
          if (record) {
            if (!sameName(record.name, name) && records.some((r) => r.id !== record.id && sameName(r.name, name))) return say(m.nameTaken(name), true);
          } else {
            const own = records.find((r) => !r.readonly && sameName(r.name, name));
            if (taken(name, own)) return say(m.nameTaken(name), true);
            // replacing your own record takes a second submit
            if (own && !form.hasAttribute("data-confirm")) {
              form.setAttribute("data-confirm", "");
              submit.textContent = m.overwrite;
              return say(m.nameExists(name), false);
            }
          }
          say("", false);
          input.focus();
          setBusy(true);
          try {
            const out = await (record ? rename(record.id, input.value) : save(input.value));
            if (!form.isConnected || !panel.open) return; // the user moved on
            setBusy(false);
            if (!out) {
              // the record left the list while the form was open; a cancelled save stays silent
              if (record && !find(record.id)) say(m.failed, false);
              return;
            }
            if (record) back();
            else panel.hide(true);
          } catch (e) {
            setBusy(false);
            if (isAbort(e)) return;
            if (!form.isConnected || !panel.open) return failed(e);
            say(messageOf(e), false);
            input.focus();
          }
        };
        input.addEventListener("input", () => {
          form.removeAttribute("data-confirm");
          submit.textContent = m.submit;
          say("", false);
        });
        form.addEventListener("submit", (e) => {
          e.preventDefault();
          void send();
        });
        form.addEventListener("keydown", (e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          back();
        });
        cancel.addEventListener("click", back);
        panel.el.setAttribute("data-view", "form");
        panel.el.replaceChildren(form);
        panel.reposition();
        input.focus();
        if (record) input.select();
      };

      const open = () => {
        if (panel.open || dead) return;
        showList();
        panel.show(trigger, { align: opts.slot === "end" ? "end" : "start" });
        (panel.el.querySelector<HTMLElement>(".dg-saved-apply") ?? panel.el.querySelector<HTMLElement>('[data-act="save"]'))?.focus();
      };
      const close = () => panel.hide(true);

      /* ---------- store ---------- */

      // store calls run one after another
      let chain: Promise<unknown> = Promise.resolve();
      /** Queues an operation; a grid destroyed meanwhile answers `gone`, silently. */
      const queued = <T>(gone: T, fn: () => Promise<T>): Promise<T> => {
        const p = chain.then(() => (dead ? gone : fn()));
        chain = p.catch(() => {});
        return p.catch((e: unknown) => {
          if (dead) return gone;
          throw e;
        });
      };

      /** Reads the list; call it through `queued` (or from inside a queued operation). */
      const readList = async (): Promise<void> => {
        // a list already on screen stays there while it is read again
        if (status === "error") {
          status = "loading";
          paint();
        }
        try {
          const out = await store.list(storeCtx);
          if (dead) return;
          records = sanitize(out);
          status = "ready";
          sync();
        } catch (e) {
          if (!dead) {
            status = "error";
            paint();
            if (!isAbort(e)) report("list", e);
          }
          throw e;
        }
      };
      const refresh = () => queued<void>(undefined, readList);

      const storeCall = async <T>(op: "save" | "remove", filter: SavedFilter | SavedFilterDraft, fn: () => T | PromiseLike<T>): Promise<T> => {
        busy = true;
        paint();
        try {
          return await fn();
        } catch (e) {
          if (!dead && !isAbort(e)) report(op, e, filter);
          throw e;
        } finally {
          busy = false;
          paint();
        }
      };

      /** beforeFilterSave → store.save → the stored record (null: cancelled, or the list lacks it). */
      const persist = async (draft: SavedFilterDraft, renaming: boolean): Promise<SavedFilter | null> => {
        const created = draft.id == null;
        const follow = !renaming || activeId === draft.id;
        if (!grid.emit("beforeFilterSave", { filter: draft })) return null;
        const out = await storeCall("save", draft, () => store.save(draft, storeCtx));
        if (dead) return null;
        let record = out ? sanitize([out])[0] : undefined;
        if (record) {
          const next = record;
          const i = records.findIndex((r) => r.id === next.id || r.id === draft.id);
          records = i < 0 ? [...records, next] : records.map((r, j) => (j === i ? next : r));
        } else {
          await readList();
          if (dead) return null;
          // by name when new, or when the store replaced the record under another id
          record = (draft.id != null && find(draft.id)) || records.filter((r) => !r.readonly && sameName(r.name, draft.name)).pop();
          if (!record) {
            notice("savedFilters", "the store saved a filter but its list does not contain it.");
            return null;
          }
        }
        if (follow) activeId = record.id;
        sync();
        grid.notify("success", (renaming ? m.renamed : m.saved)(record.name));
        grid.emit("filtersave", { filter: record, created });
        return record;
      };

      const save: SavedFiltersApi["save"] = (name, o = {}) => {
        // the filters as they are now: they may change before the store queue gets here
        const values = copy(current());
        const empty = nothing(values);
        return queued<SavedFilter | null>(null, async () => {
          const next = clean(name);
          if (!next) throw new Error(m.nameRequired);
          if (empty) return null;
          const target = o.id != null ? find(o.id) : records.find((r) => !r.readonly && sameName(r.name, next));
          if (o.id != null && !target) {
            unknown(o.id);
            return null;
          }
          if (target?.readonly) return null;
          // "update" keeps the record's name, even when the store holds that name twice
          if (!(o.id != null && sameName(target!.name, next)) && taken(next, target)) throw new Error(m.nameTaken(next));
          return persist({ ...target, name: named(name, target), values }, false);
        });
      };

      const rename: SavedFiltersApi["rename"] = (rid, name) =>
        queued<SavedFilter | null>(null, async () => {
          const target = find(rid);
          if (!target || target.readonly) return null;
          const next = clean(name);
          if (!next) throw new Error(m.nameRequired);
          if (!sameName(target.name, next) && taken(next, target)) throw new Error(m.nameTaken(next));
          return persist({ ...target, name: named(name, target), values: copy(target.values) }, true);
        });

      const remove: SavedFiltersApi["remove"] = (rid) =>
        queued(false, async () => {
          const record = find(rid);
          if (!record || record.readonly || !grid.emit("beforeFilterRemove", { filter: record })) return false;
          await storeCall("remove", record, () => store.remove(record.id, storeCtx));
          if (dead) return false;
          records = records.filter((r) => r.id !== record.id);
          if (activeId === record.id) activeId = null;
          sync();
          grid.notify("success", m.removed(record.name));
          grid.emit("filterremove", { filter: record });
          return true;
        });

      const apply = async (rid: string): Promise<boolean> => {
        if (dead) return false;
        const record = find(rid);
        if (!record) {
          unknown(rid);
          return false;
        }
        const detail = { filter: record, values: copy(record.values) };
        if (!grid.emit("beforeFilterApply", detail)) return false;
        const turn = ++applySeq;
        // the grid is gone, or a later apply took over
        const stale = () => dead || turn !== applySeq;
        let { values } = detail;
        try {
          if (opts.prepare) {
            preparing++;
            paint();
            try {
              const out = await opts.prepare(values, record);
              if (out) values = out;
            } finally {
              preparing--;
              paint();
            }
            if (stale()) return false;
          }
          // before writing: a client-mode load runs inside write() and already judges "modified"
          activeId = record.id;
          modified = false;
          const loading = write(values);
          paint();
          ctx.announce(m.applied(record.name));
          grid.emit("filterapply", { filter: record });
          await loading;
          return true;
        } catch (e) {
          if (stale() || isAbort(e)) return false;
          report("apply", e, record);
          failed(e);
          return false;
        }
      };

      const confirmRemove = async (record: SavedFilter) => {
        panel.hide(true);
        const ok = await grid.confirm(m.removeConfirm(record.name), { tone: "danger", confirmLabel: m.removeLabel });
        if (dead) return;
        trigger.focus();
        if (ok) await remove(record.id);
      };

      /* ---------- events ---------- */

      trigger.addEventListener("click", () => (panel.open ? close() : open()));
      panel.el.addEventListener("click", (e) => {
        const b = (e.target as Element).closest("button");
        if (!b) return;
        const rid = b.closest(".dg-saved-row")?.getAttribute("data-id");
        const record = rid ? find(rid) : undefined;
        if (b.classList.contains("dg-saved-apply")) {
          close();
          void apply(rid!);
          return;
        }
        const act = b.getAttribute("data-act");
        if (act === "retry") void refresh().catch(() => {});
        else if (act === "save" && b.getAttribute("aria-disabled") !== "true") showForm();
        else if (act === "update") {
          const a = find(activeId!);
          close();
          if (a) void save(a.name, { id: a.id }).catch(failed);
        } else if (act === "rename" && record) showForm(record);
        else if (act === "remove" && record) void confirmRemove(record).catch(failed);
      });
      panel.el.addEventListener("keydown", (e) => {
        // Tab off either edge closes back to the trigger; arrows move between the rows
        if (e.key === "Tab") {
          const f = Array.from(panel.el.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button")).filter((el) => !el.disabled);
          if (document.activeElement === f[e.shiftKey ? 0 : f.length - 1]) {
            e.preventDefault();
            close();
          }
          return;
        }
        const from = (e.target as Element).closest(".dg-saved-row");
        if (!from) return;
        const rows = Array.from(panel.el.querySelectorAll(".dg-saved-row"));
        const n = rows.length;
        const i = rows.indexOf(from);
        const to = e.key === "ArrowDown" ? (i + 1) % n : e.key === "ArrowUp" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
        if (to < 0) return;
        e.preventDefault();
        rows[to]!.querySelector<HTMLElement>(".dg-saved-apply")!.focus();
      });
      panel.el.addEventListener("focusout", (e) => {
        const to = e.relatedTarget as Node | null;
        if (to && !panel.el.contains(to) && to !== trigger) panel.hide(false);
      });
      window.addEventListener("resize", () => {
        if (!panel.open) return;
        fit();
        panel.reposition();
      }, { signal: ctx.signal });
      // the default store follows writes made in other tabs
      if (key) window.addEventListener("storage", (e) => e.key === key && void refresh().catch(() => {}), { signal: ctx.signal });

      const offs = [ctx.on("load", sync), ctx.on("headrender", takeBase)];
      paint();
      ctx.ready(() => {
        takeBase(); // attached with use() after the header was drawn
        void refresh().catch(() => {}); // already reported
      });

      return {
        api: {
          list: () => records,
          active: () => (activeId == null ? null : { id: activeId, modified }),
          apply,
          save,
          rename,
          remove,
          refresh,
          open,
          close,
        },
        destroy() {
          dead = true;
          for (const off of offs) off();
          panel.destroy();
          trigger.remove();
          liveKeys.delete(key);
        },
      };
    },
  });
}
savedFilters.moduleName = "savedFilters";
