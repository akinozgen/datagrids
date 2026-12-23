// copyRows(): a bulk action that copies the selected rows as TSV + an HTML table, through the export value pipeline.
import { resolveLocale } from "../core/i18n";
import type { DatagridApi, DatagridError, HostAdapters, Row } from "../core/types";
import { frag } from "../core/util";
import { writeClipboard } from "../dom/clipboard";
import { icons } from "../dom/icons";
import type { BulkAction } from "./selection";
import { buildSheet, esc, formatDate, hasTime, numberText, type Cell, type Sheet, type SheetColumn } from "./export/values";

export interface CopyRowsMessages {
  label: string;
  copied: (n: string) => string;
  /** fewer rows copied than are selected */
  partial: (n: string, total: string) => string;
  failed: string;
}

const tr: CopyRowsMessages = {
  label: "Kopyala",
  copied: (n) => `${n} satır kopyalandı`,
  partial: (n, t) => `${t} satırın ${n} tanesi kopyalandı`,
  failed: "Satırlar kopyalanamadı",
};
const en: CopyRowsMessages = {
  label: "Copy",
  copied: (n) => `${n} rows copied`,
  partial: (n, t) => `${n} of ${t} rows copied`,
  failed: "Couldn't copy the rows",
};

export interface CopyRowsOptions {
  /** first line with the column titles (default true) */
  header?: boolean;
  /** action id (default "copy") */
  id?: string;
  label?: string;
  messages?: Partial<CopyRowsMessages>;
  /** permission flag */
  can?: boolean;
}

interface CopyFormat {
  header: boolean;
  /** decimal separator for numbers */
  decimal: string;
  locale: string;
  yes: string;
  no: string;
}

const messagesFor = (locale: string, over?: Partial<CopyRowsMessages>): CopyRowsMessages => ({ ...(locale.startsWith("tr") ? tr : en), ...over });

// text cells starting with these are prefixed with ' (spreadsheet formula injection)
const FORMULA = /^[=+\-@\t\r]/;
// "+" followed only by digits, spaces and brackets is a phone number: it has nothing to run
const PHONE = /^\+[\d ()]+$/;

function cellText(v: Cell, col: SheetColumn | undefined, f: CopyFormat): string {
  if (v == null) return "";
  if (typeof v === "number") return numberText(v, col).replace(".", f.decimal);
  if (typeof v === "boolean") return v ? f.yes : f.no;
  if (v instanceof Date) return formatDate(v, hasTime(col?.format, v), f.locale);
  // one grid row is one sheet row; the guard looks at the cleaned text ("\n=1" must not slip through)
  const s = v.replace(/[\t\r\n]+/g, " ").trim();
  return FORMULA.test(s) && !PHONE.test(s) ? `'${s}` : s;
}

// a field starting with a quote is read as a quoted one and would swallow the following cells
const tsvField = (s: string): string => (s.startsWith('"') ? `"${s.replace(/"/g, '""')}"` : s);

/** Tab-separated lines (CRLF between rows). */
export function rowsToTsv(sheet: Sheet, f: CopyFormat): string {
  const lines = sheet.rows.map((r) => sheet.columns.map((c, i) => tsvField(cellText(r[i] ?? null, c, f))).join("\t"));
  if (f.header) lines.unshift(sheet.columns.map((c) => tsvField(cellText(c.title, undefined, f))).join("\t"));
  return lines.join("\r\n");
}

// keeps leading zeros and long numbers as text when a spreadsheet takes the HTML flavour
const TEXT_CELL = ` style="mso-number-format:'\\@'"`;

/** A plain `<table>` with escaped values. */
export function rowsToHtml(sheet: Sheet, f: CopyFormat): string {
  const head = f.header ? `<thead><tr>${sheet.columns.map((c) => `<th>${esc(cellText(c.title, undefined, f))}</th>`).join("")}</tr></thead>` : "";
  const body = sheet.rows.map((r) => {
    const cells = sheet.columns.map((c, i) => {
      const v = r[i] ?? null;
      return `<td${typeof v === "string" ? TEXT_CELL : ""}>${esc(cellText(v, c, f))}</td>`;
    });
    return `<tr>${cells.join("")}</tr>`;
  });
  return `<table>${head}<tbody>${body.join("")}</tbody></table>`;
}

/** buttons showing ✓ right now → how to put them back */
const marks = new WeakMap<HTMLButtonElement, () => void>();
/** the visible "partly copied" warning of a grid without a notify adapter */
const warnings = new WeakMap<DatagridApi, Element>();

/** The same "copied" swap the cell copy button makes; the name of the button stays. */
function markCopied(grid: DatagridApi, button: HTMLButtonElement): void {
  marks.get(button)?.();
  const icon = button.querySelector(":scope > svg");
  const check = frag(icons.check).firstElementChild!;
  if (icon) icon.replaceWith(check);
  else button.prepend(check);
  button.setAttribute("data-state", "copied");
  const restore = () => {
    clearTimeout(timer);
    off();
    marks.delete(button);
    button.removeAttribute("data-state");
    if (icon) check.replaceWith(icon);
    else check.remove();
  };
  const timer = setTimeout(restore, 1500);
  const off = grid.on("destroy", restore);
  marks.set(button, restore);
}

/** A partial copy must be seen: the host's notification, else a banner (`role="alert"`, so it is not announced again). */
function warnPartial(grid: DatagridApi, message: string): void {
  const own = grid as unknown as { host?: HostAdapters; showBanner(err: DatagridError, title: string): void };
  if (own.host?.notify) return grid.notify("info", message);
  // "session" only picks the warn tone of the banner
  own.showBanner({ kind: "session", status: null, message: "", retryable: false }, message);
  const banner = grid.root.querySelector(".dg-banner[data-kind=error]");
  if (banner) warnings.set(grid, banner);
}

/** `expected`: how many rows are selected; fewer copied is reported. `button`: the bulk button that was clicked. */
async function run(grid: DatagridApi, rows: Row[] | PromiseLike<Row[]>, opts: CopyRowsOptions, expected?: number, button?: HTMLButtonElement): Promise<number> {
  const locale = grid.locale;
  const isTr = locale.startsWith("tr");
  const m = messagesFor(locale, opts.messages);
  const f: CopyFormat = { header: opts.header !== false, decimal: isTr ? "," : ".", locale, yes: isTr ? "Evet" : "Yes", no: isTr ? "Hayır" : "No" };
  // columns as they are now; rows that arrive later are read with these
  const cols = grid.columns().map((c) => ({ ...c }));
  const escaped = (grid as unknown as { source?: { cells?: string } }).source?.cells === "html";
  const destroyed = () => (grid as unknown as { destroyed?: boolean }).destroyed === true;
  // a warning about an earlier copy no longer holds
  warnings.get(grid)?.remove();
  const build = (list: Row[]) => {
    // a title line alone would replace what the user had on the clipboard
    if (!list.length) throw new Error("datagrids: no rows to copy");
    const sheet = buildSheet(cols, list, null, escaped);
    return { count: sheet.rows.length, text: rowsToTsv(sheet, f), html: rowsToHtml(sheet, f) };
  };
  // no await before writeClipboard: the user activation of the click must still be there
  let out: ReturnType<typeof build>;
  try {
    if (Array.isArray(rows)) {
      out = build(rows);
      await writeClipboard(grid.root, out.text, out.html);
    } else {
      const built = Promise.resolve(rows).then(build);
      const text = built.then((b) => b.text);
      const html = built.then((b) => b.html);
      // the clipboard may refuse before it reads the data: no unhandled rejection
      text.catch(() => {});
      html.catch(() => {});
      await writeClipboard(grid.root, text, html);
      out = await built;
    }
  } catch (error) {
    if (!destroyed()) {
      if (button) marks.get(button)?.();
      grid.emit("copyerror", { kind: "rows", error });
      grid.notify("error", m.failed);
    }
    return 0;
  }
  const { count, text } = out;
  if (destroyed()) return count;
  grid.emit("copy", { kind: "rows", text, count });
  const nf = new Intl.NumberFormat(locale);
  const total = expected ?? count;
  if (button) markCopied(grid, button);
  if (count < total) warnPartial(grid, m.partial(nf.format(count), nf.format(total)));
  else grid.notify("success", m.copied(nf.format(count)));
  return count;
}

/** Copies the given rows with the grid's export columns; resolves with the number of rows (0 when refused or there are none). */
export function copyRowsToClipboard(grid: DatagridApi, rows: Row[] | PromiseLike<Row[]>, opts: CopyRowsOptions = {}): Promise<number> {
  return run(grid, rows, opts);
}

/** A bulk action for `selection({ bulk: { actions: [copyRows()] } })`: copies the selected rows as TSV + an HTML table. */
export function copyRows(opts: CopyRowsOptions = {}): BulkAction {
  const lang = typeof document === "undefined" ? null : document.documentElement.lang;
  return {
    id: opts.id ?? "copy",
    label: opts.label ?? messagesFor(resolveLocale([lang], true), opts.messages).label,
    icon: "copy",
    can: opts.can,
    onClick(payload, grid, selection, button) {
      // the selection is read now: it may change while rows are being fetched
      if (payload.all) {
        const except = new Set(payload.except);
        const total = selection.count();
        const rows = grid.exportRows("all").then((list) => list.filter((r) => !except.has(grid.keyOf(r))));
        return run(grid, rows, opts, total, button);
      }
      // rows on other pages first (selection order), then the ones in view (view order)
      const view = grid.viewRows().filter((r) => selection.isSelected(grid.keyOf(r)));
      const inView = new Set(view.map((r) => grid.keyOf(r)));
      const off = selection.get().filter((r) => !inView.has(grid.keyOf(r)));
      return run(grid, [...off, ...view], opts, payload.keys.length, button);
    },
  };
}
