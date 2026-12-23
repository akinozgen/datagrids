// Cell options of a column (`clamp`, `sub`, `copy`, `cellTitle`): wraps what `render` produced.
import type { CellContext, ResolvedColumn, Row } from "../core/types";
import type { Messages } from "../core/i18n";
import { cellText, frag, h, htmlToText, setTip } from "../core/util";
import { cellValue } from "../data/client";
import { icons } from "./icons";

/** A column callback that throws costs its own extra, not the grid. */
function safe<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch (e) {
    console.error(e);
    return null;
  }
}

function isPlainObject(v: unknown): boolean {
  if (!v || typeof v !== "object") return false;
  const p = Object.getPrototypeOf(v) as object | null;
  return p === null || Object.getPrototypeOf(p) === null;
}

/** Text a `copy` column puts on the clipboard for a row ("" = nothing to copy). */
export function copyTextOf(c: ResolvedColumn, row: Row, ctx: CellContext, mode: "text" | "html"): string {
  const copy = c.copy;
  if (!copy) return "";
  // a function returns ready text (`ctx.text` decodes fields): taken as is
  if (typeof copy === "function") return String(safe(() => copy(row, ctx)) ?? "").trim();
  const v = cellValue(c, row);
  // a plain object has no text of its own ("[object Object]"); arrays and dates do
  if (isPlainObject(v)) return "";
  const asHtml = c.html ?? (c.text ? false : mode === "html");
  return (asHtml && typeof v === "string" ? htmlToText(v) : cellText(v, mode)).trim();
}

/** Wraps the rendered cell content for `clamp`, `sub`, `copy` and sets `cellTitle`. */
export function decorateCell(
  td: HTMLTableCellElement,
  c: ResolvedColumn,
  row: Row,
  ctx: CellContext,
  empty: boolean,
  mode: "text" | "html",
  m: Messages,
  copyBtn: HTMLButtonElement,
): void {
  if (c.clamp && !empty) {
    const box = h("span", { class: "dg-clamp", "data-lines": c.clamp });
    box.append(...Array.from(td.childNodes));
    td.append(box);
  }
  const s = c.sub;
  let sub: Node | string | number | null | undefined = null;
  if (typeof s === "string") sub = ctx.text(row, s);
  else if (s) sub = safe(() => s(row, ctx));
  const more = sub != null && sub !== "";
  const copy = copyTextOf(c, row, ctx, mode);
  if (more || copy) {
    const value = h("span", { class: "dg-cell-value" });
    // the text's own direction moves to the value: the cell's parts keep following the grid
    if (td.dir) {
      value.dir = td.dir;
      td.removeAttribute("dir");
    }
    value.append(...Array.from(td.childNodes));
    const main = h("div", { class: "dg-cell-main" }, value);
    if (copy) {
      const btn = copyBtn.cloneNode(true) as HTMLButtonElement;
      btn.setAttribute("aria-label", m.copyValue(copy.length > 60 ? `${copy.slice(0, 60)}…` : copy));
      main.append(btn);
    }
    const box = h("div", { class: "dg-cell" }, main);
    if (more) box.append(h("div", { class: "dg-sub", dir: "auto" }, sub instanceof Node ? sub : String(sub)));
    td.append(box);
  }
  const title = c.cellTitle;
  if (title) {
    // the stored value, decoded once (`render`'s input may already be decoded)
    const v = cellValue(c, row);
    const tip = safe(() => title(typeof v === "string" ? cellText(v, mode) : v, row, ctx));
    setTip(td, tip ? String(tip) : null, true);
  }
}
