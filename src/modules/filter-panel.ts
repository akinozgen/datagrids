// Page-level filter form → request params (server) or grid.filters() (client).
import { notice } from "../core/warn";
import type { DatagridApi, ModuleDef, Query } from "../core/types";
import { debounce } from "../core/util";

/** A control value with jQuery `.val()` semantics: string, array (multi-select) or null (nothing to read). */
export type FieldValue = string | string[] | null;

export interface FilterField {
  /** the control (or a container of it): selector, read on every request, or element */
  el: string | Element;
  /** checkbox: value when checked (default "1") */
  value?: string;
  /** checkbox: value when unchecked (server default "0"; client default: no filter) */
  unchecked?: string | null;
  /** maps the control value to what is sent / filtered; null or undefined = left out */
  format?(v: FieldValue, el: Element | null): unknown;
  /** non-native change events (`apply.daterangepicker`): call notify() when the value changed */
  subscribe?(el: Element, notify: () => void): void | (() => void);
  /** name shown to the user (default: the control's <label>, then aria-label, then the key) */
  label?: string;
  /**
   * the raw value that means "no filter" (default: "", null, [] and an unchecked checkbox; a select or
   * radio group without an empty choice: the value it had when the grid was created)
   */
  empty?: string | string[] | null;
}

export interface FilterFieldState {
  key: string;
  label: string;
  el: Element | null;
  value: FieldValue;
  /** readable value: option or radio label text, comma-joined for a multi-select, "" for a checked checkbox */
  text: string;
  /** the value means "no filter" */
  empty: boolean;
}

export interface FilterPanelOptions {
  /** request parameter (server) / filter key (client) → control */
  fields: Record<string, string | Element | FilterField>;
  /** reload when a control changes (default true) */
  auto?: boolean;
  /** typing debounce for text controls in ms (default 250) */
  debounce?: number;
  /** permission flag */
  can?: boolean;
}

export interface FilterPanelApi {
  /** values as they are sent (format applied, null/undefined left out) */
  values(): Record<string, unknown>;
  /** control values before `format` */
  raw(): Record<string, FieldValue>;
  /** writes control values (raw form) and reloads unless `{ reload: false }` */
  set(patch: Record<string, FieldValue | boolean | number>, o?: { reload?: boolean }): void;
  /** restores the values the controls had at init and reloads */
  reset(): void;
  /** applies the current values now (a "Filter" button with `auto: false`) */
  apply(): void;
  /** every field as the controls show it now */
  fields(): FilterFieldState[];
  /** writes the empty value of the given fields (all without keys) and reloads once */
  clear(keys?: readonly string[], o?: { reload?: boolean }): void;
}

/**
 * The fields as last applied to the rows (`auto: false`: not as the controls show them now), for filterChips.
 * Pass the query of the `load` that just finished.
 */
export const appliedFields = new WeakMap<FilterPanelApi, (query?: Query) => FilterFieldState[]>();

const isServer = (grid: DatagridApi) => (grid as unknown as { source?: { mode?: string } }).source?.mode === "server";

const textLike = (el: Element) =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLInputElement && !/^(checkbox|radio|button|submit|reset|file|image|color|range)$/.test(el.type));

const radios = (el: HTMLInputElement) =>
  Array.from((el.form ?? el.ownerDocument).querySelectorAll<HTMLInputElement>("input[type=radio]")).filter(
    (r) => r === el || (!!el.name && r.name === el.name),
  );

const isCheckbox = (el: Element | null): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === "checkbox";
const isRadio = (el: Element | null): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === "radio";

const values = (v: FieldValue) => (v == null ? [] : ([] as string[]).concat(v).filter((s) => s !== ""));
const sameValue = (a: FieldValue, b: FieldValue) => {
  const x = values(a);
  const y = values(b);
  return x.length === y.length && x.every((s) => y.includes(s));
};

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim().replace(/\s*:$/, "");

/** Text of the control's <label> (`for` or wrapping), without the controls inside it. */
function labelText(el: Element): string {
  const label = (el as HTMLInputElement).labels?.[0];
  if (!label) return "";
  const copy = label.cloneNode(true) as Element;
  copy.querySelectorAll("input, select, textarea, button").forEach((n) => n.remove());
  return clean(copy.textContent);
}

/** The name of a field's control; a radio's own label names the choice, so the group's name is used. */
function controlName(el: Element): string {
  if (isRadio(el))
    return (
      clean(el.closest("fieldset")?.querySelector(":scope > legend")?.textContent) ||
      clean(el.closest("[role=radiogroup]")?.getAttribute("aria-label"))
    );
  return labelText(el) || clean(el.getAttribute("aria-label"));
}

function valueText(el: Element | null, v: FieldValue, f: Pick<FilterField, "value">): string {
  if (v == null) return "";
  const list = ([] as string[]).concat(v);
  if (el instanceof HTMLSelectElement) {
    const options = Array.from(el.options);
    return list.map((s) => options.find((o) => o.value === s)?.label.trim() ?? s).join(", ");
  }
  if (isCheckbox(el) && v === (f.value ?? "1")) return "";
  if (isRadio(el)) {
    const r = radios(el).find((x) => x.value === v);
    if (r) return labelText(r) || r.value;
  }
  return list.join(", ");
}

/** Reads a control like jQuery `.val()` (checkbox/radio read their checked state). Exported for tests. */
export function readControl(el: Element | null, f: Pick<FilterField, "value" | "unchecked"> = {}, client = false): FieldValue {
  if (!el) return null;
  if (el instanceof HTMLSelectElement) {
    if (el.multiple) return Array.from(el.selectedOptions, (o) => o.value);
    return el.selectedIndex < 0 ? null : el.value;
  }
  if (el instanceof HTMLInputElement) {
    if (el.type === "checkbox") return el.checked ? f.value ?? "1" : f.unchecked !== undefined ? f.unchecked : client ? null : "0";
    if (el.type === "radio") return radios(el).find((r) => r.checked)?.value ?? null;
  }
  return "value" in el ? String((el as HTMLInputElement).value ?? "") : null;
}

function writeControl(el: Element, v: FieldValue | boolean | number, f: FilterField): void {
  const list = Array.isArray(v) ? v.map(String) : v == null || v === false ? [] : [String(v)];
  if (el instanceof HTMLSelectElement) {
    for (const o of Array.from(el.options)) o.selected = list.includes(o.value);
  } else if (el instanceof HTMLInputElement && el.type === "checkbox") {
    el.checked = v === true || list[0] === (f.value ?? "1");
  } else if (el instanceof HTMLInputElement && el.type === "radio") {
    for (const r of radios(el)) r.checked = r.value === list[0];
  } else if ("value" in el) (el as HTMLInputElement).value = list.join(",");
}

export function filterPanel(opts: FilterPanelOptions): ModuleDef<"filterPanel", FilterPanelApi> {
  return Object.freeze<ModuleDef<"filterPanel", FilterPanelApi>>({
    name: "filterPanel" as const,
    kind: "feature" as const,
    can: opts.can,
    setup(ctx) {
      const { grid } = ctx;
      const fields = Object.entries(opts.fields).map(([key, spec]) => {
        const def: FilterField = typeof spec === "string" || spec instanceof Element ? { el: spec } : spec;
        const get = () => (typeof def.el === "string" ? document.querySelector(def.el) : def.el);
        return { key, def, get };
      });
      let muted = 0;
      let last = "";
      /** raw values behind the rows: what was pushed (client) or sent (server) */
      let sent: Record<string, FieldValue> | null = null;
      const byQuery = new WeakMap<Query, Record<string, FieldValue>>();

      const raw = (): Record<string, FieldValue> => {
        const client = !isServer(grid);
        const out: Record<string, FieldValue> = {};
        for (const f of fields) out[f.key] = readControl(f.get(), f.def, client);
        return out;
      };
      const formatted = (all = false): Record<string, unknown> => {
        const r = raw();
        const out: Record<string, unknown> = {};
        for (const f of fields) {
          const v = f.def.format ? f.def.format(r[f.key]!, f.get()) : r[f.key];
          if (all || v != null) out[f.key] = v;
        }
        return out;
      };
      const sig = () => JSON.stringify(raw());

      /** the value `clear()` writes; a control that cannot be emptied goes back to what it showed at init */
      const emptyValue = (f: (typeof fields)[number], el: Element | null): FieldValue => {
        if (f.def.empty !== undefined) return f.def.empty;
        const was = initial[f.key] ?? null;
        if (el instanceof HTMLSelectElement) {
          if (el.multiple) return [];
          const options = Array.from(el.options);
          if (options.some((o) => o.value === "")) return "";
          if (options.some((o) => o.value === was)) return was;
          // options filled in after init: never leave nothing selected
          return (options.find((o) => o.defaultSelected) ?? options[0])?.value ?? null;
        }
        if (el && isRadio(el)) return radios(el).some((r) => r.value === "") ? "" : was;
        if (el instanceof HTMLInputElement && (el.type === "range" || el.type === "color")) return was;
        return "";
      };
      const isEmpty = (f: (typeof fields)[number], el: Element | null, v: FieldValue) => {
        if (v == null) return true;
        if (f.def.empty === undefined && isCheckbox(el)) return v !== (f.def.value ?? "1");
        return sameValue(v, emptyValue(f, el));
      };
      const describe = (r: Record<string, FieldValue>): FilterFieldState[] =>
        fields.map((f) => {
          const el = f.get();
          const value = r[f.key] ?? null;
          return {
            key: f.key,
            label: f.def.label ?? ((el && controlName(el)) || f.key),
            el,
            value,
            text: valueText(el, value, f.def),
            empty: isEmpty(f, el, value),
          };
        });
      const applied = (query?: Query) => {
        // a server answer without a request of ours (embedded first page, custom source): the controls as they are
        if (query && isServer(grid)) sent = byQuery.get(query) ?? raw();
        return describe(sent ?? raw());
      };
      /** client: the panel values become the grid's filters */
      const push = () => {
        sent = raw();
        grid.filters(formatted(true));
      };

      const apply = (force = true) => {
        const s = sig();
        if (!force && s === last) return;
        last = s;
        if (isServer(grid)) void grid.reload();
        else push();
      };
      const run = debounce(() => !muted && apply(false), opts.debounce ?? 250);
      const notify = (typed: boolean) => {
        if (muted || opts.auto === false) return;
        if (typed) run();
        else {
          run.cancel();
          apply(false);
        }
      };

      // the query of the grid's own load: an export builds its own, and must not apply what the controls show
      let loading: Query | null = null;
      ctx.on("beforeLoad", ({ query }) => (loading = query));

      // server: values are read when the request is built (same moment `ajax.data` ran)
      ctx.request((req, next) => {
        const now = raw();
        // a custom source may send a request without a query
        if (req.query) byQuery.set(req.query, now);
        // set here rather than on `load`: the empty state is drawn before that event
        if (req.query && req.query === loading) sent = now;
        last = JSON.stringify(now);
        Object.assign(req.params, formatted());
        return next(req);
      });

      // one delegated listener pair: survives controls the host re-renders
      const owner = (t: EventTarget | null) => {
        const el = t as Element | null;
        if (!el?.closest) return null;
        return fields.find((f) => (typeof f.def.el === "string" ? !!el.closest(f.def.el) : f.def.el === el || f.def.el.contains(el))) ?? null;
      };
      const sig2 = { signal: ctx.signal };
      document.addEventListener("change", (e) => owner(e.target) && notify(false), sig2);
      document.addEventListener("input", (e) => owner(e.target) && textLike(e.target as Element) && notify(true), sig2);

      const unsubs: Array<() => void> = [];
      for (const f of fields) {
        const el = f.get();
        if (!el) {
          notice("filterPanel", `no element for "${f.key}".`);
          continue;
        }
        const off = f.def.subscribe?.(el, () => notify(false));
        if (typeof off === "function") unsubs.push(off);
      }
      const initial = raw();

      // client: the values live in the core filter state (the first load uses them)
      ctx.ready(() => {
        last = sig();
        if (!isServer(grid)) push();
      });

      /** leaves a control as it is (`undefined` is a value: it empties) */
      const KEEP = Symbol();
      const write = (
        value: (f: (typeof fields)[number], el: Element) => FieldValue | boolean | number | typeof KEEP,
        o: { reload?: boolean },
      ) => {
        muted++;
        try {
          for (const f of fields) {
            const el = f.get();
            if (!el) continue;
            const v = value(f, el);
            if (v === KEEP) continue;
            writeControl(el, v, f.def);
            // host widgets (selectable, select2…) follow native change events
            el.dispatchEvent(new Event("change", { bubbles: true }));
          }
        } finally {
          muted--;
        }
        if (o.reload !== false) apply();
        else {
          if (!isServer(grid)) push();
          // the controls now show what the grid uses: a later change back is a real change
          last = sig();
        }
      };
      const set: FilterPanelApi["set"] = (patch, o = {}) => write((f) => (f.key in patch ? patch[f.key]! : KEEP), o);
      const clear: FilterPanelApi["clear"] = (keys, o = {}) =>
        write((f, el) => {
          if (keys && !keys.includes(f.key)) return KEEP;
          // an empty control is not touched (no change event for the page)
          if (isEmpty(f, el, readControl(el, f.def, !isServer(grid)))) return KEEP;
          return emptyValue(f, el);
        }, o);

      ctx.filter({
        // client: the values sit in grid.filters(), the initial choice of a select included
        keys: () => (isServer(grid) ? [] : fields.filter((f) => f.get()).map((f) => f.key)),
        active: () => applied().some((f) => !f.empty),
        clear: () => clear(undefined, { reload: false }),
      });

      // stateSave({ include: ["filters"] }) keeps the controls themselves, whatever the module order
      ctx.state({
        key: "filterPanel",
        part: "filters",
        save: () => raw(),
        load: (v) => {
          if (v && typeof v === "object" && !Array.isArray(v)) set(v as Record<string, FieldValue>, { reload: false });
        },
      });

      const api: FilterPanelApi = {
        values: () => formatted(),
        raw,
        set,
        reset: () => set(initial),
        apply: () => apply(),
        fields: () => describe(raw()),
        clear,
      };
      appliedFields.set(api, applied);

      return {
        api,
        destroy() {
          run.cancel();
          for (const off of unsubs) off();
        },
      };
    },
  });
}
filterPanel.moduleName = "filterPanel";
