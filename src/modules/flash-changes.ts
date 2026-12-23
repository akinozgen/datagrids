// Marks the cells whose value changed when the same view was loaded again (auto refresh, silent reload).
import { warn } from "../core/warn";
import type { ModuleDef, ResolvedColumn, Row } from "../core/types";
import { cellValue } from "../data/client";
import { getPath } from "../core/util";

export interface FlashChangesOptions {
  /** column keys to watch (default: every data column) */
  columns?: string[];
  /** also mark rows that were not on screen before the reload (default false) */
  newRows?: boolean;
  /** how long the mark stays, in ms (default 1600) */
  duration?: number;
  /** announce "N cells updated" in the live region (default false) */
  announce?: boolean;
  messages?: Partial<{ updated: (n: string) => string }>;
  /** permission flag */
  can?: boolean;
}

export interface FlashChangesApi {
  /** marks a row's cells now (after a `refreshRow` you did yourself); no columns = the whole row */
  flash(rowKey: string, columns?: string[]): void;
}

const tr = { updated: (n: string) => `${n} hücre güncellendi` };
const en = { updated: (n: string) => `${n} ${n === "1" ? "cell" : "cells"} updated` };

const DURATION = 1600;
const ATTR = "data-dg-flash";

/** a value that cannot be compared counts as unchanged */
const UNKNOWN = Symbol();

/** Comparable form of a stored value, taken now: rows and their objects may be edited in place later. */
function norm(v: unknown): unknown {
  if (v === undefined || v === null || v === "") return "";
  if (typeof v !== "object") return v;
  try {
    return JSON.stringify(v);
  } catch {
    return UNKNOWN;
  }
}

const same = (a: unknown, b: unknown) => a === UNKNOWN || b === UNKNOWN || Object.is(a, b);

/** values by column key, then the `sub` field under the same key */
type Snapshot = Map<string, unknown[]>;

export function flashChanges(opts: FlashChangesOptions = {}): ModuleDef<"flashChanges", FlashChangesApi> {
  return Object.freeze<ModuleDef<"flashChanges", FlashChangesApi>>({
    name: "flashChanges" as const,
    kind: "feature" as const,
    can: opts.can,
    setup(ctx) {
      const { grid, root, table } = ctx;
      const m = { ...(ctx.locale.startsWith("tr") ? tr : en), ...opts.messages };
      const duration = opts.duration && opts.duration > 0 ? opts.duration : DURATION;
      if (duration !== DURATION) root.style.setProperty("--dg-_flash-dur", `${duration}ms`);

      let seen: { sig: string; rows: Map<string, Snapshot> } | null = null;
      /** marks on screen, grouped by the timer that removes them */
      const batches = new Set<{ els: Set<Element>; timer: ReturnType<typeof setTimeout> }>();

      const watched = (): ResolvedColumn[] => {
        const cols = grid.columns();
        const keys = opts.columns;
        if (keys) for (const k of keys) if (!cols.some((c) => c.key === k)) warn("DG004", { name: k });
        return cols.filter((c) => !c.col && (!keys || keys.includes(c.key)));
      };

      const snapshot = (row: Row, cols: ResolvedColumn[]): Snapshot => {
        const out: Snapshot = new Map();
        for (const c of cols) {
          let v: unknown;
          try {
            v = norm(cellValue(c, row));
          } catch (e) {
            console.error(e);
            v = UNKNOWN;
          }
          out.set(c.key, typeof c.sub === "string" ? [v, norm(getPath(row, c.sub))] : [v]);
        }
        return out;
      };

      /** what was asked for: another page, order, search or filter is not a change of the data */
      const signature = () => {
        try {
          return JSON.stringify(
            [grid.page(), grid.pageSize(), grid.sort(), grid.search(), grid.filters(), grid.lastRequestParams()],
            (_k, v) => (typeof v === "function" ? "fn" : v),
          );
        } catch {
          return ""; // unreadable parameters: the rest of the view still has to match by row key
        }
      };

      const trs = () => {
        const map = new Map<string, HTMLTableRowElement>();
        for (const el of Array.from(table.tBodies[0]?.rows ?? [])) {
          const key = el.getAttribute("data-key");
          if (key != null) map.set(key, el);
        }
        return map;
      };
      const cellsOf = (el: HTMLTableRowElement, keys: ReadonlyArray<string>) =>
        Array.from(el.cells).filter((td) => keys.includes(td.getAttribute("data-key") ?? ""));

      const clear = () => {
        for (const b of batches) {
          clearTimeout(b.timer);
          for (const el of b.els) el.removeAttribute(ATTR);
        }
        batches.clear();
      };

      const mark = (els: Element[]) => {
        if (!els.length) return;
        // an element marked again belongs to the new timer only: the older one must not cut it short
        for (const b of batches) for (const el of els) if (b.els.delete(el)) el.removeAttribute(ATTR);
        void table.offsetWidth; // one reflow restarts the animation on elements that were just unmarked
        for (const el of els) el.setAttribute(ATTR, "");
        const batch = {
          els: new Set(els),
          timer: setTimeout(() => {
            for (const el of batch.els) el.removeAttribute(ATTR);
            batches.delete(batch);
          }, duration),
        };
        batches.add(batch);
      };

      const off = ctx.on("render", ({ keys, rows }) => {
        const cols = watched();
        const sig = signature();
        const now = new Map(rows.map((r, i) => [keys[i]!, snapshot(r, cols)]));
        const before = seen && seen.sig === sig ? seen.rows : null;
        seen = { sig, rows: now };
        // every load starts clean (client mode keeps the row elements of the last one)
        clear();
        if (!before) return;

        const onScreen = trs();
        const marked: Element[] = [];
        let changed = 0;
        for (const [key, values] of now) {
          const el = onScreen.get(key);
          if (!el) continue; // virtual rows outside the window
          const old = before.get(key);
          if (!old) {
            if (opts.newRows) marked.push(el);
            continue;
          }
          const diff: string[] = [];
          for (const [col, next] of values) {
            const prev = old.get(col); // a column that was not there before has nothing to compare with
            if (prev && !next.every((v, i) => same(v, prev[i]))) diff.push(col);
          }
          if (!diff.length) continue;
          const cells = cellsOf(el, diff).filter((td) => !td.hidden);
          changed += cells.length;
          marked.push(...cells);
        }
        mark(marked);
        if (opts.announce && changed) ctx.announce(m.updated(new Intl.NumberFormat(ctx.locale).format(changed)));
      });

      return {
        api: {
          flash(rowKey, columns) {
            const el = trs().get(rowKey);
            if (el) mark(columns ? cellsOf(el, columns) : [el]);
            // the host has shown this row's new values itself: the next load compares against them
            const row = grid.rowByKey(rowKey);
            if (row && seen?.rows.has(rowKey)) seen.rows.set(rowKey, snapshot(row, watched()));
          },
        },
        destroy() {
          off();
          clear();
          seen = null;
          root.style.removeProperty("--dg-_flash-dur");
        },
      };
    },
  });
}
flashChanges.moduleName = "flashChanges";
