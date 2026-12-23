// Chips for the applied filterPanel values: × empties the field, "clear all" every field with a chip. The list is patched
// in place, so focus stays on it across loads.
import type { ModuleDef, Query } from "../core/types";
import { frag, h } from "../core/util";
import { icons } from "../dom/icons";
import { appliedFields, type FieldValue, type FilterFieldState, type FilterPanelApi } from "./filter-panel";

export interface FilterChipsMessages {
  label: string;
  remove: (label: string) => string;
  clearAll: string;
}
const tr: FilterChipsMessages = { label: "Uygulanan filtreler", remove: (l) => `Kaldır: ${l}`, clearAll: "Tümünü temizle" };
const en: FilterChipsMessages = { label: "Applied filters", remove: (l) => `Remove: ${l}`, clearAll: "Clear all" };

export interface FilterChipsGroup {
  label: string;
  keys: string[];
  /** the chip value (empty → no chip); default: the texts of the filled fields joined with " · " */
  text?: (values: Record<string, FieldValue>) => string | null | undefined;
}

export interface FilterChip {
  /** field key or group name */
  key: string;
  label: string;
  text: string;
}

export interface FilterChipsOptions {
  /** fields that never get a chip */
  exclude?: string[];
  /** several fields shown as one chip */
  groups?: Record<string, FilterChipsGroup>;
  /** "clear all" from two chips on (default true) */
  clearAll?: boolean;
  /** called after every change of the chip list (a counter outside the grid) */
  onChange?: (chips: ReadonlyArray<FilterChip>) => void;
  slot?: "start" | "end" | "filters";
  order?: number;
  messages?: Partial<FilterChipsMessages>;
  /** permission flag */
  can?: boolean;
}

export interface FilterChipsApi {
  chips(): FilterChip[];
  /** redraws from the applied values (e.g. after option labels arrived) */
  refresh(): void;
  /** the "clear all" action: empties the fields behind the chips (`exclude` fields stay) */
  clear(): void;
}

interface Item extends FilterChip {
  id: string;
  keys: string[];
}
interface Chip {
  el: HTMLElement;
  label: HTMLElement;
  value: HTMLElement;
  x: HTMLButtonElement;
}

export function filterChips(opts: FilterChipsOptions = {}): ModuleDef<"filterChips", FilterChipsApi> {
  return Object.freeze<ModuleDef<"filterChips", FilterChipsApi>>({
    name: "filterChips" as const,
    kind: "feature" as const,
    requires: ["filterPanel"],
    can: opts.can,
    setup(ctx) {
      const { grid, root } = ctx;
      const m: FilterChipsMessages = { ...(ctx.locale.startsWith("tr") ? tr : en), ...opts.messages };
      const exclude = new Set(opts.exclude);
      const groups = Object.entries(opts.groups ?? {});
      const box = h("div", { class: "dg-filter-chips", role: "group", "aria-label": m.label });
      box.hidden = true;
      ctx.toolbar({ slot: opts.slot ?? "filters", order: opts.order ?? 90, el: box });

      const nodes = new Map<string, Chip>();
      let items: Item[] = [];
      let seen = "[]";

      // looked up late: filterPanel may be attached after this module
      const panel = () => (grid as unknown as { filterPanel?: FilterPanelApi }).filterPanel;

      const build = (states: FilterFieldState[]): Item[] => {
        const byKey = new Map(states.map((s) => [s.key, s]));
        const done = new Set<string>();
        const out: Item[] = [];
        for (const s of states) {
          if (exclude.has(s.key)) continue;
          const entry = groups.find(([, g]) => g.keys.includes(s.key));
          if (!entry) {
            if (!s.empty) out.push({ id: `f:${s.key}`, key: s.key, keys: [s.key], label: s.label, text: s.text });
            continue;
          }
          const [name, g] = entry;
          if (done.has(name)) continue;
          done.add(name);
          const members = g.keys.flatMap((k) => byKey.get(k) ?? []);
          const filled = members.filter((x) => !x.empty && !exclude.has(x.key));
          if (!filled.length) continue;
          const text = g.text ? g.text(Object.fromEntries(members.map((x) => [x.key, x.value]))) : filled.map((x) => x.text || x.label).join(" · ");
          if (text == null || text === "") continue;
          out.push({ id: `g:${name}`, key: name, keys: g.keys.filter((k) => !exclude.has(k)), label: g.label, text: String(text) });
        }
        return out;
      };

      const all = h("button", { type: "button", class: "dg-textbtn" }, m.clearAll);
      // only what the chips show: an excluded field keeps its value
      const clearShown = () => {
        if (items.length) panel()?.clear(items.flatMap((i) => i.keys));
      };
      all.addEventListener("click", clearShown);

      const create = (item: Item): Chip => {
        const label = h("span", { class: "dg-filter-chip-col" });
        const value = h("span", { class: "dg-filter-chip-value" });
        const x = h("button", { type: "button", class: "dg-filter-chip-x" });
        x.append(frag(icons.x));
        x.addEventListener("click", () => panel()?.clear(item.keys));
        return { el: h("span", { class: "dg-filter-chip", "data-chip": item.key }, label, " ", value, x), label, value, x };
      };

      // the last chip is gone: the table region takes the focus (tabbable only while it overflows)
      let held: MutationObserver | null = null;
      const release = () => {
        const scroll = root.querySelector<HTMLElement>(".dg-scroll");
        held?.disconnect();
        held = null;
        if (scroll?.getAttribute("tabindex") === "-1") scroll.removeAttribute("tabindex");
      };
      const focusTable = () => {
        const scroll = root.querySelector<HTMLElement>(".dg-scroll");
        if (!scroll) return;
        const keep = () => scroll.hasAttribute("tabindex") || scroll.setAttribute("tabindex", "-1");
        keep();
        if (!held) {
          // the grid drops the attribute when a resize finds no overflow, which would drop the focus too
          held = new MutationObserver(keep);
          held.observe(scroll, { attributes: true, attributeFilter: ["tabindex"] });
          const leave = () => {
            // a window blur keeps the element focused
            if (document.activeElement === scroll) return;
            scroll.removeEventListener("blur", leave);
            release();
          };
          scroll.addEventListener("blur", leave, { signal: ctx.signal });
        }
        scroll.focus();
      };

      const render = (next: Item[]) => {
        const ids = new Set(next.map((i) => i.id));
        const active = document.activeElement;
        const at = items.findIndex((i) => nodes.get(i.id)?.el.contains(active));
        const gone = at >= 0 && !ids.has(items[at]!.id);
        const allGone = active === all && (next.length < 2 || opts.clearAll === false);
        // the next surviving chip, else the previous one
        const target = gone ? (items.slice(at + 1).find((i) => ids.has(i.id)) ?? items.slice(0, at).reverse().find((i) => ids.has(i.id)))?.id : undefined;

        for (const [id, chip] of nodes) {
          if (ids.has(id)) continue;
          chip.el.remove();
          nodes.delete(id);
        }
        let ref = box.firstElementChild;
        for (const item of next) {
          let chip = nodes.get(item.id);
          if (!chip) nodes.set(item.id, (chip = create(item)));
          if (chip.label.textContent !== item.label) {
            chip.label.textContent = item.label;
            const name = m.remove(item.label);
            chip.x.setAttribute("aria-label", name);
            chip.x.setAttribute("data-dg-tip", name);
          }
          if (chip.value.textContent !== item.text) chip.value.textContent = item.text;
          chip.value.hidden = !item.text;
          // only a node out of place is moved: moving the focused one would blur it
          if (chip.el === ref) ref = ref.nextElementSibling;
          else box.insertBefore(chip.el, ref);
        }
        if (next.length > 1 && opts.clearAll !== false) {
          if (all.parentNode !== box) box.append(all);
        } else all.remove();
        box.hidden = !next.length;
        items = next;

        if (gone || allGone) {
          const to = target ?? (allGone ? next[0]?.id : undefined);
          if (to) nodes.get(to)!.x.focus();
          else if (all.parentNode === box) all.focus();
          else focusTable();
        }

        const sig = JSON.stringify(next.map((i) => [i.key, i.label, i.text]));
        if (sig === seen) return;
        seen = sig;
        opts.onChange?.(list());
      };

      const list = (): FilterChip[] => items.map(({ key, label, text }) => ({ key, label, text }));
      const refresh = (query?: Query) => {
        const api = panel();
        // no reader: filterPanel is switched off (`can: false`)
        const read = api && appliedFields.get(api);
        render(read ? build(read(query)) : []);
      };

      ctx.on("load", ({ query }) => refresh(query));
      // after every ready() hook (restored controls included), whatever the module order
      ctx.ready(() => queueMicrotask(() => ctx.signal.aborted || refresh()));

      return {
        api: { chips: list, refresh: () => refresh(), clear: clearShown },
        destroy() {
          release();
          box.remove();
        },
      };
    },
  });
}

// stable name for grid.module(filterChips) after minification
filterChips.moduleName = "filterChips";
