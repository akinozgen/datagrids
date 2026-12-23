// Named filter presets: a chip group in the toolbar that applies a set of filter values in one load.
// `tabs` is the same thing drawn as a segmented strip with a count per tab.
import { notice } from "../core/warn";
import type { DatagridApi, ModuleContext, ModuleDef, Tone } from "../core/types";
import { config } from "../core/config";
import { getPath, h, nextId, toggleAttr } from "../core/util";

export interface FilterPreset {
  id: string;
  label: string;
  /** filter key → value. Panel target: raw control values (string, string[], boolean for checkboxes); grid target: `grid.filters()` values */
  values: Record<string, unknown>;
  /** applied at init when nothing else (URL, saved state) set the filters */
  default?: boolean;
}

export interface FilterPresetsMessages {
  /** group name (visible label and accessible name) */
  label: string;
  applied: (label: string) => string;
}
const tr: FilterPresetsMessages = { label: "Hazır filtreler", applied: (l) => `Hazır filtre uygulandı: ${l}` };
const en: FilterPresetsMessages = { label: "Presets", applied: (l) => `Preset applied: ${l}` };

export interface FilterPresetsOptions {
  presets: FilterPreset[];
  /** "panel": through `filterPanel` (controls follow); "grid": `grid.filters()`. Default: panel when attached */
  target?: "panel" | "grid";
  /** visible group label; false hides it (the group keeps its accessible name) */
  label?: string | false;
  messages?: Partial<FilterPresetsMessages>;
  slot?: "start" | "end" | "filters";
  order?: number;
  /** permission flag */
  can?: boolean;
}

export interface FilterPresetsApi {
  /** id of the preset the current filters match (null: none) */
  active(): string | null;
  /** applies a preset; one load unless `{ reload: false }` */
  apply(id: string, o?: { reload?: boolean }): void;
}

type Panel = {
  raw(): Record<string, unknown>;
  set(p: Record<string, unknown>, o?: { reload?: boolean }): void;
};

const isOff = (l: string[]) => !l.length || (l.length === 1 && (l[0] === "0" || l[0] === "false"));

/** Normalized comparable form: empty → [], arrays sorted, objects as JSON. */
function list(v: unknown): string[] {
  if (v == null || v === false || v === "") return [];
  if (Array.isArray(v)) return v.filter((x) => x != null && x !== "").map(String).sort();
  if (typeof v === "object") return [JSON.stringify(v)];
  return [String(v)];
}

/**
 * Does a current filter value satisfy a preset value? Exported for tests.
 * `true` = any "on" value (checked checkbox); null/false/"" = empty (an unchecked checkbox's "0" included).
 */
export function presetMatches(cur: unknown, want: unknown): boolean {
  if (typeof want === "function") return cur === want;
  const c = list(cur);
  if (want === true) return !isOff(c);
  const w = list(want);
  if (!w.length) return isOff(c);
  return c.length === w.length && c.every((x, i) => x === w[i]);
}

/* ---------- shared body of filterPresets and tabs ---------- */

interface ChoiceUi {
  el: HTMLElement;
  paint(active: string | null): void;
}

interface ChoiceSpec {
  /** module name: state key and dev notices */
  name: string;
  /** what one item is called in the unknown-id notice */
  noun: string;
  items: FilterPreset[];
  target?: "panel" | "grid";
  slot: "start" | "end" | "filters";
  order: number;
  applied(label: string): string;
  /** builds the group and its buttons; `pick` applies an item */
  build(pick: (id: string) => void): ChoiceUi;
  /** apply the default after every module had its say, so attach order cannot change the outcome */
  lateDefault?: boolean;
  /** take part in `grid.clearFilters()` / the empty state: clearing returns to the resting item (grid target) */
  resting?: boolean;
}

function choiceSetup(ctx: ModuleContext, spec: ChoiceSpec): { api: FilterPresetsApi; destroy(): void } {
  const { grid } = ctx;
  const items = spec.items;
  // every key an item manages: applying one clears the keys the others set
  const keys = Array.from(new Set(items.flatMap((p) => Object.keys(p.values))));
  const byId = new Map(items.map((p) => [p.id, p]));
  const def = items.find((p) => p.default) ?? null;

  const panel = () => (grid as unknown as { filterPanel?: Panel }).filterPanel;
  let warned = false;
  const usePanel = () => {
    const p = panel();
    if (spec.target === "panel" && !p && !warned && config.warnings !== false) {
      warned = true;
      notice(spec.name, "target \"panel\" needs the filterPanel module; using grid.filters().");
    }
    return spec.target !== "grid" && !!p;
  };
  const current = (): Record<string, unknown> => (usePanel() ? panel()!.raw() : grid.filters());
  const match = (): string | null => {
    const cur = current();
    return items.find((p) => keys.every((k) => presetMatches(cur[k], p.values[k] ?? null)))?.id ?? null;
  };

  const ui = spec.build((id) => apply(id));
  ctx.toolbar({ slot: spec.slot, order: spec.order, el: ui.el });

  let active: string | null = def?.id ?? null;
  let touched = false;
  const paint = () => ui.paint(active);
  const sync = () => {
    active = match();
    paint();
  };

  const apply = (id: string, o: { reload?: boolean } = {}) => {
    const p = byId.get(id);
    if (!p) {
      notice(spec.name, `unknown ${spec.noun} "${id}".`);
      return;
    }
    touched = true;
    const patch: Record<string, unknown> = {};
    for (const k of keys) patch[k] = k in p.values ? p.values[k] : null;
    active = id;
    paint();
    const reload = o.reload !== false;
    if (usePanel()) panel()!.set(patch, { reload });
    else if (reload) grid.filters(patch);
    else grid.batch(() => grid.filters(patch));
    if (reload) ctx.announce(spec.applied(p.label));
  };

  if (spec.resting) {
    // where "clear filters" goes back to: the default item, else the one that filters nothing
    const rest = def ?? items.find((p) => keys.every((k) => !list(p.values[k]).length)) ?? null;
    // panel target: the values are the panel's controls, its own contribution covers them
    ctx.filter({
      keys: () => (usePanel() ? [] : keys),
      active: () =>
        !usePanel() &&
        keys.some((k) => {
          const cur = grid.filters()[k];
          const want = rest?.values[k];
          return want == null ? list(cur).length > 0 : !presetMatches(cur, want);
        }),
      clear() {
        if (usePanel()) return;
        if (rest) return apply(rest.id, { reload: false });
        // values the core leaves alone (predicates of an item)
        grid.filters(Object.fromEntries(keys.map((k) => [k, null])));
        sync();
      },
    });
  }

  // saved state restores the item (stateSave contribution); the URL restores the values themselves
  ctx.state({
    key: spec.name,
    save: () => active,
    load: (v) => {
      if (typeof v === "string" && byId.has(v)) apply(v, { reload: false });
    },
  });

  // the default fills empty filters only: values restored by urlSync / stateSave win
  const start = () => {
    const cur = current();
    if (def && !touched && keys.every((k) => isOff(list(cur[k])))) apply(def.id, { reload: false });
    else sync();
  };
  let dead = false;
  let inSetup = true;
  ctx.ready(() => {
    // during construction the ready callbacks run after setup: a microtask queued here runs when all of them
    // have, still ahead of the first load. A module added with `.use()` is ready at once: nothing to wait for
    if (!spec.lateDefault || inSetup) start();
    else
      queueMicrotask(() => {
        // batched: a filter panel writes to the grid, which must not start a load of its own here
        if (!dead) grid.batch(start);
      });
  });
  inSetup = false;

  const off = ctx.on("load", sync);
  return {
    api: { active: () => active, apply: (id, o) => apply(id, o) },
    destroy() {
      dead = true;
      off();
      ui.el.remove();
    },
  };
}

export function filterPresets(opts: FilterPresetsOptions): ModuleDef<"filterPresets", FilterPresetsApi> {
  return Object.freeze<ModuleDef<"filterPresets", FilterPresetsApi>>({
    name: "filterPresets" as const,
    kind: "toolbar" as const,
    can: opts.can,
    setup(ctx) {
      const m = { ...(ctx.locale.startsWith("tr") ? tr : en), ...opts.messages };
      return choiceSetup(ctx, {
        name: "filterPresets",
        noun: "preset",
        items: opts.presets,
        target: opts.target,
        slot: opts.slot ?? "filters",
        order: opts.order ?? -20,
        applied: (l) => m.applied(l),
        /* chips with a permanent radio dot, aria-pressed */
        build(pick) {
          const labelId = nextId("dg-presets");
          const group = h("div", { class: "dg-presets", role: "group", "aria-labelledby": labelId });
          const caption = h("span", { class: "dg-presets-label", id: labelId }, opts.label === false ? m.label : opts.label ?? m.label);
          if (opts.label === false) caption.classList.add("dg-offscreen");
          group.append(caption);
          const chips = new Map<string, HTMLButtonElement>();
          for (const p of opts.presets) {
            const b = h("button", { type: "button", class: "dg-btn dg-preset", "aria-pressed": "false", "data-preset": p.id },
              h("span", { class: "dg-preset-dot", "aria-hidden": "true" }), p.label);
            b.addEventListener("click", () => pick(p.id));
            chips.set(p.id, b);
            group.append(b);
          }
          return {
            el: group,
            paint(active) {
              for (const [id, b] of chips) b.setAttribute("aria-pressed", String(id === active));
              group.toggleAttribute("data-active", active != null);
            },
          };
        },
      });
    },
  });
}
filterPresets.moduleName = "filterPresets";

/* ---------- tabs ---------- */

export interface TabItem extends FilterPreset {
  /** tone of the count badge: fixed, or by the count */
  tone?: Tone | ((count: number | null) => Tone | null | undefined);
  /** permission flag: false → the tab does not exist */
  can?: boolean;
}

export interface TabsMessages {
  /** accessible name of the group */
  label: string;
  applied: (label: string) => string;
}
const tabsTr: TabsMessages = { label: "Görünüm", applied: (l) => `Görünüm: ${l}` };
const tabsEn: TabsMessages = { label: "View", applied: (l) => `View: ${l}` };

type TabCounts = Record<string, unknown> | null | undefined;

export interface TabsOptions {
  tabs: TabItem[];
  /** counts by tab id: a path into the last response ("summary") or a function; may return a promise */
  counts?: string | ((raw: any, grid: DatagridApi) => TabCounts | PromiseLike<TabCounts>);
  /** "panel": through `filterPanel` (controls follow); "grid": `grid.filters()`. Default: panel when attached */
  target?: "panel" | "grid";
  /** accessible name of the group (default: messages.label) */
  label?: string;
  messages?: Partial<TabsMessages>;
  slot?: "start" | "end" | "filters";
  order?: number;
  /** permission flag */
  can?: boolean;
}

export interface TabsApi extends FilterPresetsApi {
  /** last counts by tab id (null: unknown) */
  counts(): Record<string, number | null>;
  /** reads the counts again (they are read after every load) */
  refreshCounts(): void;
}

/** A count is a finite number or a string that reads as one; anything else is unknown. */
function toCount(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

export function tabs(opts: TabsOptions): ModuleDef<"tabs", TabsApi> {
  return Object.freeze<ModuleDef<"tabs", TabsApi>>({
    name: "tabs" as const,
    kind: "toolbar" as const,
    can: opts.can,
    setup(ctx) {
      const { grid } = ctx;
      const m = { ...(ctx.locale.startsWith("tr") ? tabsTr : tabsEn), ...opts.messages };
      const items = opts.tabs.filter((t) => t.can !== false);
      const nodes = new Map<string, { button: HTMLButtonElement; count: HTMLSpanElement }>();
      const counts = new Map<string, number | null>(items.map((t) => [t.id, null]));
      const format = new Intl.NumberFormat(ctx.locale);
      let strip!: HTMLElement;
      let shown: string | null = null;

      /** keeps the pressed tab inside a scrolling strip; only the strip scrolls, never the page */
      const reveal = () => {
        const b = shown == null ? undefined : nodes.get(shown)?.button;
        if (!b) return;
        const box = strip.getBoundingClientRect();
        const at = b.getBoundingClientRect();
        if (at.left < box.left) strip.scrollLeft -= box.left - at.left;
        else if (at.right > box.right) strip.scrollLeft += at.right - box.right;
      };

      const tone = (t: TabItem) => {
        let v: Tone | null | undefined;
        try {
          v = typeof t.tone === "function" ? t.tone(counts.get(t.id) ?? null) : t.tone;
        } catch (e) {
          console.error(e);
        }
        toggleAttr(nodes.get(t.id)!.button, "data-tone", !!v, v ?? "");
      };

      const core = choiceSetup(ctx, {
        name: "tabs",
        noun: "tab",
        items,
        target: opts.target,
        slot: opts.slot ?? "filters",
        order: opts.order ?? -30,
        applied: (l) => m.applied(l),
        lateDefault: true,
        resting: true,
        build(pick) {
          strip = h("div", { class: "dg-tabs", role: "group", "aria-label": opts.label ?? m.label });
          for (const t of items) {
            const count = h("span", { class: "dg-tab-count", hidden: true });
            const button = h("button", { type: "button", class: "dg-tab", "aria-pressed": "false", "data-tab": t.id },
              h("span", { class: "dg-tab-label" }, t.label), count);
            button.addEventListener("click", () => pick(t.id));
            nodes.set(t.id, { button, count });
            strip.append(button);
          }
          return {
            el: strip,
            paint(active) {
              for (const [id, n] of nodes) n.button.setAttribute("aria-pressed", String(id === active));
              strip.toggleAttribute("data-active", active != null);
              if (active === shown) return;
              shown = active;
              reveal();
            },
          };
        },
      });
      items.forEach(tone);

      /* ---------- counts: the buttons stay, only badge text and tone change ---------- */
      let seq = 0;
      const write = (v: unknown) => {
        const map = v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
        if (!map) notice("tabs", "`counts` must give an object keyed by tab id; the badges stay hidden.");
        let changed = false;
        for (const t of items) {
          const n = map && Object.prototype.hasOwnProperty.call(map, t.id) ? toCount(map[t.id]) : null;
          counts.set(t.id, n);
          const el = nodes.get(t.id)!.count;
          const text = n == null ? "" : format.format(n);
          if (el.textContent !== text) {
            el.textContent = text;
            changed = true;
          }
          el.hidden = n == null;
          tone(t);
        }
        // wider badges can push the pressed tab out of the strip
        if (changed) reveal();
      };
      const refreshCounts = () => {
        const src = opts.counts;
        if (src === undefined) return;
        const run = ++seq;
        let v: unknown;
        try {
          v = typeof src === "function" ? src(grid.lastResponse(), grid) : getPath(grid.lastResponse(), src);
        } catch (e) {
          console.error(e);
          return;
        }
        if (v && typeof (v as PromiseLike<unknown>).then === "function")
          void Promise.resolve(v).then(
            (x) => run === seq && write(x),
            (e) => console.error(e),
          );
        else write(v);
      };
      // after the shared body's listener: the pressed tab is already up to date
      const off = ctx.on("load", refreshCounts);
      // added to a grid that has its data already
      if (grid.status().loaded) refreshCounts();

      return {
        api: {
          ...core.api,
          counts: () => Object.fromEntries(counts),
          refreshCounts,
        },
        destroy() {
          seq++;
          off();
          core.destroy();
        },
      };
    },
  });
}
tabs.moduleName = "tabs";
