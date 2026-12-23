// Column widths set by drag or keyboard. Cells never get a width: it lives on <col> elements and one table variable.
import type { AnyModule, ModuleDef, ResolvedColumn } from "../core/types";
import { debounce, h, setTip } from "../core/util";

export interface ColResizeMessages {
  resize: (col: string) => string;
  hint: string;
  announce: (col: string, px: number) => string;
  reset: (col: string) => string;
}
const tr: ColResizeMessages = {
  resize: (c) => `Kolon genişliği: ${c}`,
  hint: "Sürükleyin ya da ok tuşlarını kullanın. Çift tık: otomatik genişlik",
  announce: (c, px) => `${c}: ${px} piksel`,
  reset: (c) => `${c}: otomatik genişlik`,
};
const en: ColResizeMessages = {
  resize: (c) => `Column width: ${c}`,
  hint: "Drag or use the arrow keys. Double-click: automatic width",
  announce: (c, px) => `${c}: ${px} pixels`,
  reset: (c) => `${c}: automatic width`,
};

export interface ColResizeOptions {
  /** columns that can be resized (default: every data column; special and sticky columns never) */
  columns?: string[];
  /** narrowest width in px (default 56) */
  min?: number;
  /** widest width in px (default 2000) */
  max?: number;
  messages?: Partial<ColResizeMessages>;
  /** permission flag */
  can?: boolean;
}

export interface ColResizeApi {
  /** widths the user set, by column key (px) */
  widths(): Record<string, number>;
  /** sets a width; null gives the column its automatic width back */
  set(key: string, px: number | null): void;
  /** every column back to automatic */
  reset(): void;
  /** applies the widths again after cells were shown or hidden without the grid knowing (`responsive` calls it) */
  refresh(): void;
}

const STEP = 16;
const THRESHOLD = 3;
const HANDLE = ":scope > .dg-col-resize";

const isWidth = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const keyOf = (el: Element) => el.closest("th")?.getAttribute("data-key") ?? "";

export function colResize(opts: ColResizeOptions = {}): ModuleDef<"colResize", ColResizeApi> {
  return Object.freeze<ModuleDef<"colResize", ColResizeApi>>({
    name: "colResize" as const,
    kind: "feature" as const,
    can: opts.can,
    setup(ctx) {
      const { grid, table, root } = ctx;
      const m: ColResizeMessages = { ...(ctx.locale.startsWith("tr") ? tr : en), ...opts.messages };
      const min = opts.min ?? 56;
      const max = Math.max(min, opts.max ?? 2000);

      const widths = new Map<string, number>(); // set by the user
      let measured = new Map<string, number>(); // automatic widths, taken when the lock was built
      const coreWidths = new WeakMap<HTMLElement, string>(); // virtual mode: what we overwrote
      let colgroup: HTMLElement | null = null;
      let pending = false; // there are widths, but nothing to measure yet
      let stale = false; // the lock may be measured from rows that do not match the header: only new rows clear it
      let virtual = false;
      // room for the expand button `responsive` puts into the first data column (0: none, or already measured)
      let expandRoom = 0;
      let ownDetail: object | null = null;

      const column = (key: string) => grid.columns().find((c) => c.key === key);
      const resizable = (c: ResolvedColumn) => !c.col && !c.sticky && (opts.columns?.includes(c.key) ?? true);
      const canResize = (key: string) => {
        const c = column(key);
        return !!c && resizable(c);
      };
      /** stored widths of columns that exist and can be resized */
      const known = () => Array.from(widths).filter(([k]) => canResize(k));
      const clamp = (px: number) => Math.min(max, Math.max(min, Math.round(px)));
      const headCells = () => Array.from(table.tHead?.rows[0]?.cells ?? []);
      const cellOf = (key: string) => headCells().find((th) => th.getAttribute("data-key") === key);
      const handleIn = (key: string) => cellOf(key)?.querySelector<HTMLElement>(HANDLE);
      const rtl = () => getComputedStyle(table).direction === "rtl";
      const widthNow = (key: string) => cellOf(key)?.getBoundingClientRect().width || widths.get(key) || min;
      /** width of that button with its margin, read from a probe: nothing may be collapsed yet */
      const measureExpand = () => {
        if (!grid.module({ name: "responsive" } as AnyModule) || table.tBodies[0]?.querySelector(":scope > tr > td > .dg-expand")) return 0;
        const probe = h("span", { class: "dg-expand" });
        root.append(probe);
        const width = probe.getBoundingClientRect().width + (parseFloat(getComputedStyle(probe).marginInlineEnd) || 0);
        probe.remove();
        return Math.ceil(width);
      };

      const setValue = (handle: Element) => handle.setAttribute("aria-valuenow", String(clamp(widthNow(keyOf(handle)))));
      const setValues = () => {
        for (const th of headCells()) {
          const s = th.querySelector(HANDLE);
          if (s) setValue(s);
        }
      };
      /** after the widths changed: handle values and the cloned sticky header */
      const changedLayout = () => {
        setValues();
        (grid.module({ name: "stickyHeader" } as AnyModule) as { refresh?(): void } | null)?.refresh?.();
      };

      const unlock = () => {
        colgroup?.remove();
        colgroup = null;
        root.removeAttribute("data-dg-resized");
        table.style.removeProperty("--dg-_cols");
        if (!table.getAttribute("style")) table.removeAttribute("style");
      };

      /** virtual mode: the core owns the locked <colgroup>; user widths go onto its <col>s */
      const paintVirtual = () => {
        unlock();
        const cg = table.querySelector(":scope > colgroup.dg-cols:not([data-dg-resize])");
        if (!cg) return;
        headCells().forEach((th, i) => {
          const col = cg.children[i] as HTMLElement | undefined;
          if (!col || col.hidden) return;
          const key = keyOf(th);
          const w = canResize(key) ? widths.get(key) : undefined;
          const before = coreWidths.get(col);
          if (w !== undefined) {
            if (before === undefined) coreWidths.set(col, col.style.inlineSize);
            col.style.inlineSize = `${w}px`;
          } else if (before !== undefined) {
            col.style.inlineSize = before;
            coreWidths.delete(col);
          }
        });
        // not "": only the truncation styles apply, the layout stays the core's
        if (known().length) root.setAttribute("data-dg-resized", "virtual");
      };

      /** writes the colgroup and the table width from `widths` and the last measurement */
      const paint = () => {
        const cells = headCells();
        const cols = new Map(grid.columns().map((c) => [c.key, c]));
        const shown = (th: HTMLElement) => !th.hidden && !th.hasAttribute("data-dg-collapsed");
        // one column takes no width and absorbs the rest: the last data column the user has not sized
        let flex: HTMLElement | undefined;
        for (const th of cells) {
          const c = cols.get(keyOf(th));
          if (c && !c.col && !c.sticky && shown(th) && !widths.has(c.key)) flex = th;
        }
        const collapsing = cells.some((th) => th.hasAttribute("data-dg-collapsed"));
        const anchor = cells.find((th) => {
          const c = cols.get(keyOf(th));
          return c && !c.col && !c.sticky && shown(th);
        });
        const cg = colgroup ?? h("colgroup", { class: "dg-cols", "data-dg-resize": true });
        while (cg.children.length < cells.length) cg.append(document.createElement("col"));
        while (cg.children.length > cells.length) cg.lastElementChild!.remove();
        let total = 0;
        cells.forEach((th, i) => {
          const col = cg.children[i] as HTMLElement;
          const key = keyOf(th);
          const c = cols.get(key);
          const auto = measured.get(key) ?? 0;
          col.hidden = !shown(th);
          const room = collapsing && th === anchor ? expandRoom : 0;
          if (th === flex) {
            col.removeAttribute("style");
            total += Math.max(min, auto) + room;
            return;
          }
          // a width the user set is kept as it is
          const px = (c && resizable(c) ? widths.get(key) : undefined) ?? (auto && auto + room);
          col.style.inlineSize = px ? `${px}px` : "";
          if (!col.hidden) total += px;
        });
        // whole pixels: a fraction above the frame width would scroll it by 1px
        table.style.setProperty("--dg-_cols", `${Math.floor(total)}px`);
        if (!colgroup) table.insertBefore(cg, table.tHead);
        colgroup = cg;
        root.setAttribute("data-dg-resized", "");
      };

      /**
       * Rebuilds the lock: measures the automatic widths again, then paints.
       * `live`: the user is resizing right now, so lock even while the list has no rows.
       */
      const relock = (live = false) => {
        const had = !!colgroup || virtual;
        virtual = root.hasAttribute("data-dg-virtual");
        if (virtual) {
          pending = stale = false;
          paintVirtual();
        } else if (!known().length) {
          pending = stale = false;
          unlock();
        } else {
          const rows = grid.viewRows().length;
          // a hidden container measures 0; without rows the widths would be the header's only
          if (!table.getBoundingClientRect().width || (!rows && !live && !colgroup)) {
            unlock();
            pending = true;
          } else {
            const scroller = table.parentElement!;
            const { scrollLeft, scrollTop } = scroller;
            unlock();
            // columns collapsed by `responsive` are measured too: the result must not depend on what is collapsed now
            table.setAttribute("data-dg-measuring", "");
            expandRoom = measureExpand();
            measured = new Map(headCells().map((th) => [keyOf(th), th.getBoundingClientRect().width]));
            table.removeAttribute("data-dg-measuring");
            paint();
            scroller.scrollLeft = scrollLeft;
            scroller.scrollTop = scrollTop;
            pending = false;
            if (!rows) stale = true;
          }
        }
        if (had || colgroup || virtual) changedLayout();
      };

      /** stores one width (undefined = automatic) and applies it */
      const write = (key: string, px: number | undefined, live: boolean) => {
        if (px === undefined) widths.delete(key);
        else widths.set(key, px);
        if (!root.hasAttribute("data-dg-virtual") && colgroup && measured.has(key) && known().length) {
          paint();
          changedLayout();
        } else relock(live);
      };

      const notify = (list: ReadonlyArray<readonly [string, number | null]>) => {
        for (const [key, width] of list) grid.emit("columnresize", { key, width });
        // stateSave and friends listen to columnchange; our own listener skips this one
        const detail = { columns: grid.columns() };
        ownDetail = detail;
        grid.emit("columnchange", detail);
        ownDetail = null;
      };

      /** returns whether anything changed; bad keys and values are ignored */
      const set = (key: string, px: number | null, live = false): boolean => {
        if (!canResize(key) || (px !== null && !isWidth(px))) return false;
        const next = px === null ? undefined : clamp(px);
        if (widths.get(key) === next) return false;
        write(key, next, live);
        notify([[key, next ?? null]]);
        return true;
      };

      const say = debounce((key: string, px: number | null) => {
        const title = column(key)?.title || key;
        ctx.announce(px === null ? m.reset(title) : m.announce(title, clamp(px)));
      }, 400);

      const api: ColResizeApi = {
        widths: () => Object.fromEntries(known()),
        set: (key, px) => void set(key, px),
        reset() {
          const keys = known().map(([k]) => k);
          widths.clear();
          relock();
          if (keys.length) notify(keys.map((k) => [k, null] as const));
        },
        refresh() {
          if (pending || stale) relock();
          else if (colgroup) paint();
        },
      };

      ctx.state({
        key: "colResize",
        save: () => (known().length ? api.widths() : undefined),
        load: (v) => {
          widths.clear();
          if (v && typeof v === "object" && !Array.isArray(v))
            for (const [k, px] of Object.entries(v)) if (isWidth(px) && canResize(k)) widths.set(k, clamp(px));
          relock();
        },
      });

      /* ---------- handles ---------- */
      const decorate = () => {
        for (const th of headCells()) {
          const c = column(th.getAttribute("data-key") ?? "");
          if (!c || !resizable(c) || th.querySelector(HANDLE)) continue;
          const s = h("span", {
            class: "dg-col-resize",
            role: "separator",
            "aria-orientation": "vertical",
            tabindex: "0",
            "aria-label": m.resize(c.title || c.key),
            "aria-valuemin": min,
            "aria-valuemax": max,
          });
          setTip(s, m.hint);
          th.setAttribute("data-dg-resizable", "");
          th.append(s);
        }
        setValues();
      };
      ctx.on("headrender", () => {
        decorate();
        relock();
        // the body may still belong to the previous header: measure again with the next rows
        stale = !!colgroup;
      });
      ctx.ready(decorate);

      ctx.on("render", () => {
        if (!pending && !stale && !virtual && !root.hasAttribute("data-dg-virtual")) return setValues();
        stale = false;
        relock();
      });
      ctx.on("columnchange", (d) => {
        if (d !== ownDetail) relock();
      });
      ctx.on("collapse", () => {
        api.refresh();
        if (colgroup) changedLayout();
      });

      const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => pending && relock()) : null;
      ro?.observe(root);
      // virtual mode replaces the core's colgroup: write onto the new one, or lock again once it is gone
      const mo = new MutationObserver(() => {
        if (virtual || root.hasAttribute("data-dg-virtual")) relock();
      });
      mo.observe(table, { childList: true });

      /* ---------- pointer ---------- */
      let drag: { key: string; id: number; x: number; start: number; prev: number | undefined; on: boolean; dead: boolean } | null = null;
      // a captured pointer retargets dblclick to the root: remember which handle was pressed
      let pressed = "";

      const handleAt = (t: EventTarget | null) => {
        const s = (t as Element | null)?.closest?.(".dg-col-resize");
        // not the handle of a grid nested inside a cell
        return s && s.closest(".dg") === root ? s : null;
      };
      const release = (key: string) => {
        root.removeAttribute("data-dg-resizing");
        handleIn(key)?.removeAttribute("data-state");
      };
      /** Esc / pointercancel: back to the width before the drag */
      const abort = () => {
        if (!drag?.on || drag.dead) return;
        drag.dead = true;
        release(drag.key);
        write(drag.key, drag.prev, true);
      };
      /** a drag is not a click */
      const swallowClick = () => {
        const stop = (e: Event) => {
          e.stopPropagation();
          e.preventDefault();
        };
        root.addEventListener("click", stop, { capture: true, once: true });
        setTimeout(() => root.removeEventListener("click", stop, { capture: true }), 0);
      };

      const sig = { signal: ctx.signal };
      root.addEventListener(
        "pointerdown",
        (e) => {
          if (e.button !== 0 || (drag && drag.id !== e.pointerId)) return;
          if (drag?.on) release(drag.key); // its pointerup never came
          drag = null;
          const s = handleAt(e.target);
          const key = s ? keyOf(s) : "";
          pressed = key;
          if (!key || !canResize(key)) return;
          e.preventDefault(); // no text selection; focus is given by hand
          // a pointer press shows no focus ring (a keyboard press afterwards does)
          handleIn(key)?.focus({ preventScroll: true, focusVisible: false } as FocusOptions);
          root.setPointerCapture?.(e.pointerId);
          drag = { key, id: e.pointerId, x: e.clientX, start: widthNow(key), prev: widths.get(key), on: false, dead: false };
        },
        sig,
      );
      root.addEventListener(
        "pointermove",
        (e) => {
          if (!drag || drag.dead || e.pointerId !== drag.id) return;
          const dx = e.clientX - drag.x;
          if (!drag.on) {
            if (Math.abs(dx) < THRESHOLD) return;
            drag.on = true;
            root.setAttribute("data-dg-resizing", "");
            handleIn(drag.key)?.setAttribute("data-state", "dragging");
          }
          e.preventDefault();
          const next = clamp(drag.start + dx * (rtl() ? -1 : 1));
          if (next !== widths.get(drag.key)) write(drag.key, next, true);
        },
        sig,
      );
      root.addEventListener(
        "pointerup",
        (e) => {
          if (!drag || e.pointerId !== drag.id) return;
          const d = drag;
          drag = null;
          if (!d.on) return;
          swallowClick();
          if (d.dead) return;
          release(d.key);
          const w = widths.get(d.key);
          if (w !== d.prev) notify([[d.key, w ?? null]]);
        },
        sig,
      );
      root.addEventListener(
        "pointercancel",
        (e) => {
          if (!drag || e.pointerId !== drag.id) return;
          abort();
          drag = null;
        },
        sig,
      );
      document.addEventListener(
        "keydown",
        (e) => {
          if (e.key !== "Escape" || !drag?.on || drag.dead) return;
          e.preventDefault();
          e.stopPropagation();
          abort();
        },
        { capture: true, signal: ctx.signal },
      );
      root.addEventListener(
        "dblclick",
        (e) => {
          const s = handleAt(e.target);
          const key = s ? keyOf(s) : e.target === root ? pressed : "";
          if (!key) return;
          e.preventDefault();
          e.stopPropagation();
          if (set(key, null, true)) say(key, null);
        },
        sig,
      );

      /* ---------- keyboard ---------- */
      // capture: keyboardGrid must not read these keys as cell navigation, whatever the module order
      root.addEventListener(
        "keydown",
        (e) => {
          const s = handleAt(e.target);
          if (!s || e.ctrlKey || e.metaKey || e.altKey) return;
          const key = keyOf(s);
          const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
          let px: number | null;
          if (dir) px = clamp(widthNow(key) + dir * (rtl() ? -1 : 1) * (e.shiftKey ? 1 : STEP));
          else if (e.key === "Home") px = min;
          else if (e.key === "Enter" || e.key === " ") px = null;
          else return;
          e.preventDefault();
          e.stopPropagation();
          if (set(key, px, true)) say(key, px);
          setValue(s);
        },
        { capture: true, signal: ctx.signal },
      );
      root.addEventListener(
        "focusin",
        (e) => {
          const s = handleAt(e.target);
          if (s) setValue(s);
        },
        sig,
      );

      return {
        api,
        destroy() {
          drag = null;
          say.cancel();
          ro?.disconnect();
          mo.disconnect();
          unlock();
          root.removeAttribute("data-dg-resizing");
          // the sticky header holds a copy of the header cells
          for (const th of [...headCells(), ...Array.from(root.querySelectorAll(":scope > .dg-sticky-bar th"))]) {
            th.querySelector(HANDLE)?.remove();
            th.removeAttribute("data-dg-resizable");
          }
        },
      };
    },
  });
}

// stable name for grid.module(colResize) after minification
colResize.moduleName = "colResize";
