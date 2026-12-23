// Editable cells: `column.toggle()` / `column.choice()`. The update is optimistic: the pending value is only drawn,
// the row object is written once the save succeeded, so undoing is just dropping the pending value.
// A column with a `value` accessor is never written: the grid does not know which field stands behind it.
import { notice } from "../core/warn";
import type { ActionErrorCheck, CellContext, ColumnDef, ConfirmOptions, DatagridApi, ResolvedColumn, Row } from "../core/types";
import { decodeEntities, getPath, h, setPath, setTip, toggleAttr } from "../core/util";
import { badge, boolean, parseBool, type BooleanOpts, type ColumnOpts } from "./index";

export interface EditContext {
  grid: DatagridApi;
  /** row key */
  key: string;
  /** column key */
  column: string;
  previous: unknown;
  /** aborted when the grid is destroyed */
  signal: AbortSignal;
}

export interface EditMessages {
  on: string;
  off: string;
  failed: string;
  name: (column: string, row: string) => string;
}

export interface EditOptions<R, V> {
  /** your own save: resolve = saved, reject / throw = failed (the control goes back, the message is shown) */
  save?: (row: R, value: V, ctx: EditContext) => unknown;
  /** or a request, sent through `grid.action()` (same origin, CSRF, session and error handling) */
  request?: {
    /** "/users/{id}/active" */
    url: string;
    /** default "POST" */
    method?: "POST" | "PUT" | "PATCH" | "DELETE";
    /** default `{ [data path]: value }` */
    body?: Record<string, unknown> | ((row: R, value: V) => Record<string, unknown>);
  };
  /** row permission: false → the value is shown read-only */
  editable?: boolean | ((row: R) => boolean);
  /** row state: true or a reason string → the control is visible but inactive */
  disabled?: (row: R) => boolean | string | null | undefined;
  /** asked before saving; a "{path}" template or a function (null = no question) */
  confirm?: string | ((row: R, value: V) => string | (ConfirmOptions & { message: string }) | null | undefined);
  /** success text for `grid.notify`; default: none */
  success?: string | ((row: R, value: V) => string);
  /** after a successful save reload the page silently (default false: only the control changes) */
  reload?: boolean;
  /** row part of the accessible name ("Active: Jill Valentine"); default: first visible data column */
  rowLabel?: (row: R) => string;
  /** a 2xx body that still reports a failure (request path); default: the grid's `isError` */
  isError?: ActionErrorCheck;
  messages?: Partial<EditMessages>;
}

export interface ToggleOpts<R> extends BooleanOpts<R>, EditOptions<R, boolean> {
  /** show the on / off word next to the switch (default false) */
  showLabel?: boolean;
}

export interface ChoiceOption {
  value: string | number;
  label: string;
  disabled?: boolean;
}

export interface ChoiceOpts<R> extends ColumnOpts<R>, EditOptions<R, string | number> {
  options: ChoiceOption[] | Record<string, string> | ((row: R) => ChoiceOption[]);
  /** text of the empty choice shown while the value is empty (default "—") */
  placeholder?: string;
}

const MSG: Record<"tr" | "en", EditMessages> = {
  tr: { on: "Açık", off: "Kapalı", failed: "Kaydedilemedi", name: (c, r) => `${c}: ${r}` },
  en: { on: "On", off: "Off", failed: "Couldn't save", name: (c, r) => `${c}: ${r}` },
};

const UNREADABLE = Symbol("unreadable");
const SAME = Symbol("same");
const MARKUP = /<\/?[a-z!][^>]*>/i;

type Text = CellContext["text"];

interface Spec {
  /** for dev notices */
  id: string;
  selector: string;
  o: EditOptions<Row, unknown>;
  /** the stored value as the control knows it, or `UNREADABLE` */
  read(raw: unknown, decode: (v: unknown) => unknown): unknown;
  readOnly(value: unknown, row: Row, ctx: CellContext): Node | string | number | null;
  create(): HTMLElement;
  /** value part of the control; `inactive` = no further choices are offered */
  paint(el: HTMLElement, value: unknown, row: Row, m: EditMessages, inactive: boolean): void;
  /** the value the user just asked for */
  next(el: HTMLElement, previous: unknown, row: Row): unknown;
  /** a saved value in the form the row already uses (1/0, "true"…) */
  store(raw: unknown, value: unknown): unknown;
}

interface State {
  grid: DatagridApi;
  /** `ctx.text` of the last render: reads a row field as plain text (the source's cell mode) */
  text: Text;
  cols: Map<string, Spec>;
  /** cell id → value on its way to the server */
  pending: Map<string, { value: unknown; rowKey: string }>;
  /** cells with an edit in progress, the question included */
  busy: Set<string>;
  /** saved values a `value` accessor cannot read from the row yet; the reloaded row is a new object */
  held: WeakMap<Row, Map<string, unknown>>;
  /** the control the user's focus is on, kept across redraws */
  focused: Where | null;
  ac: AbortController;
  /** something was edited: rows the grid reuses may need a repaint */
  touched: boolean;
}

/** The control an event or a repaint is about. */
interface Where {
  el: HTMLElement;
  rowKey: string;
  colKey: string;
}

const CONTROLS = ".dg-switch, .dg-cell-select";
/** keys that change a closed native select (letters do too) */
const MOVES = ["ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Home", "End", "PageDown", "PageUp"];
const states = new WeakMap<DatagridApi, State>();

const isOpen = (select: HTMLElement) => {
  try {
    return select.matches(":open");
  } catch {
    return false; // the browser does not know the selector
  }
};

/** A column callback that throws costs its own answer, not the grid. */
function safe<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (e) {
    console.error(e);
    return fallback;
  }
}

const columnOf = (st: State, key: string) => st.grid.columns().find((c) => c.key === key);
const readRaw = (c: ResolvedColumn, row: Row) => (c.value ? c.value(row) : getPath(row, c.data ?? c.key));
const decoder = (st: State) => (v: unknown) => (typeof v === "string" ? st.text({ v } as Row, "v") : v);
const readValue = (st: State, spec: Spec, c: ResolvedColumn, row: Row) => spec.read(readRaw(c, row), decoder(st));
/** The value a cell stands for: what was saved and not read back yet, else the row's. */
const currentValue = (st: State, spec: Spec, c: ResolvedColumn, row: Row) => {
  const held = st.held.get(row);
  return held?.has(c.key) ? held.get(c.key) : readValue(st, spec, c, row);
};
const messagesOf = (st: State, spec: Spec): EditMessages => ({ ...MSG[st.grid.locale.startsWith("tr") ? "tr" : "en"], ...spec.o.messages });

const editableOf = (spec: Spec, row: Row) => {
  const e = spec.o.editable;
  return typeof e === "function" ? safe(() => !!e(row), false) : e !== false;
};

/** null = active; "" = inactive without a reason */
const reasonOf = (spec: Spec, row: Row): string | null => {
  const d = safe(() => spec.o.disabled?.(row), true);
  return d ? (typeof d === "string" ? d : "") : null;
};

/** A row without a key of its own is known by its position, which another row can take over after a reload. */
const stable = (rowKey: string) => !rowKey.startsWith("__i");

const idOf = (rowKey: string, colKey: string) => `${rowKey}\u0000${colKey}`;

function nameOf(st: State, spec: Spec, c: ResolvedColumn, row: Row, m: EditMessages): string {
  const label = safe(() => {
    if (spec.o.rowLabel) return String(spec.o.rowLabel(row) ?? "");
    const first = st.grid.columns().find((x) => !x.col && x.visible);
    return first ? String(decoder(st)(String(readRaw(first, row) ?? ""))) : "";
  }, "");
  return label ? m.name(c.title, label) : c.title;
}

/** Brings one control up to date in place: the node (and the focus on it) stays. */
function apply(st: State, spec: Spec, el: HTMLElement, c: ResolvedColumn, row: Row, value: unknown, pending: boolean): void {
  const m = messagesOf(st, spec);
  const reason = reasonOf(spec, row);
  const locked = reason !== null || !editableOf(spec, row);
  toggleAttr(el, "aria-busy", pending, "true");
  toggleAttr(el, "aria-disabled", pending || locked, "true");
  setTip(el, reason || null, true);
  el.setAttribute("aria-label", nameOf(st, spec, c, row, m));
  spec.paint(el, value, row, m, locked);
}

function locate(st: State, el: HTMLElement): Where | null {
  // a grid inside one of our cells handles its own controls
  if (el.closest(".dg") !== st.grid.root) return null;
  const tr = el.closest("tr");
  const rowKey = tr?.getAttribute("data-detail-for") ?? tr?.getAttribute("data-key");
  const colKey = el.closest("[data-key]:not(tr)")?.getAttribute("data-key");
  return rowKey == null || colKey == null ? null : { el, rowKey, colKey };
}

function resolve(st: State, at: Where): { spec: Spec; c: ResolvedColumn; row: Row } | null {
  const spec = st.cols.get(at.colKey);
  const c = columnOf(st, at.colKey);
  const row = st.grid.rowByKey(at.rowKey);
  return spec && c && row && at.el.matches(spec.selector) ? { spec, c, row } : null;
}

/** Repaints a control from the pending value, else `saved` (just written), else the row. */
function paint(st: State, at: Where, saved?: { value: unknown }): void {
  const r = resolve(st, at);
  if (!r) return;
  const { spec, c, row } = r;
  const pend = st.pending.get(idOf(at.rowKey, at.colKey));
  const value = pend ? pend.value : saved ? saved.value : currentValue(st, spec, c, row);
  if (value === UNREADABLE) return at.el.replaceWith(h("span", { class: "dg-empty-value" }, "—"));
  apply(st, spec, at.el, c, row, value, !!pend);
  relabelCopy(st, at.el, c, row);
}

/** A copy button beside the control is named after the value it copies. */
function relabelCopy(st: State, el: HTMLElement, c: ResolvedColumn, row: Row): void {
  const copy = c.copy;
  const button = el.closest(".dg-cell-main")?.querySelector(".dg-copy");
  if (!button || typeof copy !== "function") return;
  const ctx = { row, key: c.key, text: st.text, grid: st.grid, locale: st.grid.locale } as CellContext;
  const text = safe(() => String(copy(row, ctx) ?? "").trim(), "");
  if (text) button.setAttribute("aria-label", st.grid.messages.copyValue(text));
}

/** Every control, or those of one cell: the cell itself and its copy in a responsive detail row. */
function controls(st: State, rowKey?: string, colKey?: string): Where[] {
  const out: Where[] = [];
  for (const el of Array.from(st.grid.root.querySelectorAll<HTMLElement>(CONTROLS))) {
    const at = locate(st, el);
    if (at && (rowKey === undefined || (at.rowKey === rowKey && at.colKey === colKey))) out.push(at);
  }
  return out;
}

const repaint = (st: State, rowKey: string, colKey: string, saved?: { value: unknown }) => {
  for (const at of controls(st, rowKey, colKey)) paint(st, at, saved);
};

/** `data-dg-saving` on the row while one of its cells is saving (auto refresh skips its tick then). */
function mark(st: State, rowKey: string): void {
  const on = Array.from(st.pending.values()).some((p) => p.rowKey === rowKey);
  for (const tr of Array.from(st.grid.table.tBodies[0]?.rows ?? [])) {
    if (tr.getAttribute("data-key") === rowKey) toggleAttr(tr, "data-dg-saving", on);
  }
}

/** A redraw that replaced or moved the focused control left the focus on <body>: give it to the control now in that cell. */
function refocus(st: State): void {
  const at = st.focused;
  // under keyboardGrid the focus is the grid module's business
  if (!at || st.ac.signal.aborted || document.activeElement !== document.body || st.grid.table.getAttribute("role") === "grid") return;
  for (const { el } of controls(st, at.rowKey, at.colKey)) {
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return;
  }
}

/** After a render: rows the grid kept (virtual window, client pages) catch up; redrawn pending rows are marked. */
function sync(st: State): void {
  if (st.touched) {
    for (const at of controls(st)) paint(st, at);
    for (const p of st.pending.values()) mark(st, p.rowKey);
  }
  // after the other listeners: a module may still be drawing its own copy of the cell
  if (st.focused) queueMicrotask(() => refocus(st));
}

const fill = (tpl: string, row: Row, text: Text, encode: boolean) =>
  tpl.replace(/\{([\w.]+)\}/g, (_, p: string) => (encode ? encodeURIComponent(text(row, p)) : text(row, p)));

function questionOf(st: State, spec: Spec, c: ResolvedColumn, row: Row, value: unknown) {
  const ask = spec.o.confirm;
  const q = typeof ask === "function" ? ask(row, value) : ask ? fill(ask, row, st.text, false) : null;
  if (!q) return null;
  const o = typeof q === "string" ? { message: q } : q;
  const subject = o.subject ?? (nameOf(st, spec, c, row, { ...messagesOf(st, spec), name: (_, r) => r }) || undefined);
  return { message: String(o.message ?? ""), options: { ...o, subject } };
}

/** Errors thrown by the grid carry `kind` and were already shown by whoever threw them. */
const shown = (e: unknown) => {
  const x = e as { kind?: unknown; retryable?: unknown } | null | undefined;
  return typeof x?.kind === "string" && typeof x.retryable === "boolean";
};

function errorText(e: unknown, fallback: string): string {
  if (typeof e === "string") return e || fallback;
  const message = (e as { message?: unknown } | null | undefined)?.message;
  return typeof message === "string" && message ? message : fallback;
}

/** `{ "flags.on": v }` as the nested object the path stands for. */
const bodyOf = (path: string, value: unknown) => {
  const body: Record<string, unknown> = {};
  setPath(body, path, value);
  return body;
};

function send(st: State, spec: Spec, c: ResolvedColumn, row: Row, value: unknown): Promise<unknown> {
  const req = spec.o.request!;
  // an empty part would send the request to a different address
  const url = fill(req.url, row, (r, p) => {
    const v = st.text(r, p);
    if (v === "") throw new Error(`${spec.id}: the row has no value for {${p}} in "${req.url}"; no request was sent.`);
    return v;
  }, true);
  const body = typeof req.body === "function" ? req.body(row, value) : req.body ?? bodyOf(c.data ?? c.key, value);
  return st.grid.action(url, {
    method: req.method ?? "POST",
    body,
    success: false,
    reload: false,
    isError: spec.o.isError,
  });
}

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" };

/** Writes a saved value to the row in the form the row had it. */
function write(st: State, spec: Spec, path: string, row: Row, value: unknown): void {
  let v = spec.store(getPath(row, path), value);
  // an HTML-default source (yajra) holds escaped strings: keep it that way, so the next read gives the same value
  if (typeof v === "string" && st.text({ v: "&amp;" } as Row, "v") === "&") v = v.replace(/[&<>"']/g, (x) => ESCAPES[x]!);
  setPath(row, path, v);
}

async function start(st: State, at: Where): Promise<void> {
  const r = resolve(st, at);
  if (!r) return;
  const { spec, c, row } = r;
  const { rowKey, colKey } = at;
  const back = () => repaint(st, rowKey, colKey);
  const id = idOf(rowKey, colKey);
  // everything the save needs is read now: the row may be replaced while the user is being asked
  if (st.busy.has(id) || !editableOf(spec, row) || reasonOf(spec, row) !== null) return back();
  const previous = currentValue(st, spec, c, row);
  if (previous === UNREADABLE) return back();
  const value = spec.next(at.el, previous, row);
  if (value === SAME) return back();

  st.busy.add(id);
  st.touched = true;
  const grid = st.grid;
  const event = { key: rowKey, column: colKey, row, value, previous };
  let response: unknown;
  try {
    let question;
    try {
      question = questionOf(st, spec, c, row, value);
    } catch (e) {
      console.error(e);
      st.busy.delete(id);
      return back();
    }
    let yes = grid.emit("beforeEdit", { ...event });
    if (yes && question) yes = await grid.confirm(question.message, question.options).catch(() => false);
    if (st.ac.signal.aborted) return;
    if (!yes) {
      st.busy.delete(id);
      return back();
    }

    st.pending.set(id, { value, rowKey });
    mark(st, rowKey);
    back();
    response = await (spec.o.save
      ? spec.o.save(row, value, { grid, key: rowKey, column: colKey, previous, signal: st.ac.signal })
      : send(st, spec, c, row, value));
  } catch (error) {
    if (st.ac.signal.aborted) return;
    st.busy.delete(id);
    st.pending.delete(id);
    mark(st, rowKey);
    back();
    grid.emit("editerror", { ...event, error });
    if (!shown(error)) {
      // `grid.action()` shows its own failures; anything else it throws is a mistake in the column setup
      if (!spec.o.save) console.error(error);
      const m = messagesOf(st, spec);
      grid.notify("error", spec.o.save ? errorText(error, m.failed) : m.failed);
    }
    return;
  }
  if (st.ac.signal.aborted) return;
  st.busy.delete(id);
  st.pending.delete(id);

  // the row on screen now, which a reload may have replaced
  const target = grid.rowByKey(rowKey);
  // behind a `value` accessor: `save` may have updated the row itself, else only the source can tell
  let behind = false;
  if (target) {
    st.held.get(target)?.delete(colKey);
    if (c.value) behind = safe(() => String(readValue(st, spec, c, target)) !== String(value), true);
    else safe(() => write(st, spec, c.data ?? c.key, target, value), undefined);
    // the client search keeps a text per row object, and this object just changed
    (grid as unknown as { searchCache?: WeakMap<Row, string> }).searchCache?.delete(target);
    if (behind && grid.mode === "server") st.held.set(target, (st.held.get(target) ?? new Map<string, unknown>()).set(colKey, value));
    else if (behind) notice(spec.id, "with `value`, update the row in `save`.");
  }
  mark(st, rowKey);
  repaint(st, rowKey, colKey, target ? { value } : undefined);
  grid.emit("edit", { ...event, row: target ?? row, response });
  const ok = spec.o.success;
  if (ok) {
    const message = safe(() => (typeof ok === "function" ? ok(target ?? row, value) : fill(ok, target ?? row, st.text, false)), "");
    if (message) grid.notify("success", message);
  }
  // a load that left before the save may still bring the old value: ask again (the grid drops the older answer)
  const { status } = grid.status();
  if (spec.o.reload || (behind && grid.mode === "server") || status === "loading" || status === "reloading") void grid.reload({ keepPage: true, silent: true });
}

/** One state and one set of delegated listeners per grid, set up by the first editable cell it draws. */
function stateOf(ctx: CellContext): State {
  const grid = ctx.grid;
  let st = states.get(grid);
  if (st) {
    st.text = ctx.text;
    return st;
  }
  const s: State = (st = {
    grid,
    text: ctx.text,
    cols: new Map(),
    pending: new Map(),
    busy: new Set(),
    held: new WeakMap(),
    focused: null,
    ac: new AbortController(),
    touched: false,
  });
  states.set(grid, s);
  const opts = { signal: s.ac.signal };
  const hit = (e: Event, selector: string) => {
    const el = (e.target as Element).closest<HTMLElement>(selector);
    return el ? locate(s, el) : null;
  };
  grid.root.addEventListener("click", (e) => {
    const at = hit(e, ".dg-switch");
    if (at) void start(s, at);
  }, opts);
  grid.root.addEventListener("change", (e) => {
    const at = hit(e, "select.dg-cell-select");
    if (at) void start(s, at);
  }, opts);
  // a select holds only its current choice until it is about to be used
  const expand = (e: Event) => {
    const at = hit(e, "select.dg-cell-select");
    if (!at || at.el.hasAttribute("data-filled")) return;
    const r = resolve(s, at);
    if (!r || reasonOf(r.spec, r.row) !== null) return;
    at.el.setAttribute("data-filled", "");
    paint(s, at);
  };
  // remember the focused control; the user going anywhere else (focus or press) forgets it
  const own = (e: Event) => {
    const el = (e.composedPath()[0] as Element).closest?.<HTMLElement>(CONTROLS);
    return el && grid.root.contains(el) ? locate(s, el) : null;
  };
  document.addEventListener("focusin", (e) => (s.focused = own(e)), opts);
  document.addEventListener("pointerdown", (e) => {
    const at = own(e);
    if (at?.rowKey !== s.focused?.rowKey || at?.colKey !== s.focused?.colKey) s.focused = null;
  }, { ...opts, capture: true });
  // on Windows and Linux an arrow or a letter changes a closed select at once, which would save each step on the way:
  // open the list instead (keyboardGrid has already taken the arrows for itself)
  grid.root.addEventListener("keydown", (e) => {
    const at = hit(e, "select.dg-cell-select");
    if (!at || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    if (!MOVES.includes(e.key) && (e.key.length !== 1 || e.key === " ")) return;
    if (isOpen(at.el)) return;
    // without `showPicker`, Apple platforms still open the list by themselves on the up / down arrows
    const opens = e.key === "ArrowDown" || e.key === "ArrowUp";
    if (opens && !(at.el as HTMLSelectElement).showPicker && /Mac|iP(hone|ad|od)/.test(navigator.platform)) return;
    e.preventDefault();
    if (at.el.getAttribute("aria-disabled") !== "true") safe(() => (at.el as HTMLSelectElement).showPicker?.(), undefined);
  }, opts);
  grid.root.addEventListener("focusin", expand, opts);
  grid.root.addEventListener("pointerdown", expand, opts);
  grid.on("render", () => sync(s));
  grid.on("window", () => sync(s));
  grid.on("destroy", () => s.ac.abort());
  return s;
}

function draw(spec: Spec, row: Row, ctx: CellContext): Node | string | number | null {
  // a footer total is not a data row: nothing to edit there
  if (ctx.footer || !ctx.grid) return null;
  const st = stateOf(ctx);
  st.cols.set(ctx.key, spec);
  const c = columnOf(st, ctx.key);
  if (!c) return null;
  const rowKey = st.grid.keyOf(row);
  const pend = st.pending.get(idOf(rowKey, ctx.key));
  const value = pend ? pend.value : currentValue(st, spec, c, row);
  if (value === UNREADABLE) {
    notice(spec.id, "can't read the value of a cell, so it shows a dash; point `data` at the raw field (1/0, true/false, an option value).");
    return null;
  }
  if (!editableOf(spec, row)) return spec.readOnly(value, row, ctx);
  if (!spec.o.save && !spec.o.request) {
    notice(spec.id, "needs `save` or `request`; the column is read-only.");
    return spec.readOnly(value, row, ctx);
  }
  if (!stable(rowKey)) {
    notice(spec.id, "a row without a stable key cannot be edited, so it is read-only; set `rowKey`.");
    return spec.readOnly(value, row, ctx);
  }
  const el = spec.create();
  apply(st, spec, el, c, row, value, !!pend);
  return el;
}

/** An on / off switch that saves in place; sorts, searches and exports like `column.boolean()`. */
export function toggle<R = Row>(key: string, o: ToggleOpts<R> = {}): ColumnDef<R> {
  const { save, request, editable, disabled, confirm, success, reload, rowLabel, isError, messages, showLabel = false, labels, showFalse, ...rest } = o;
  const readOnly = boolean<R>(key, { labels, showFalse }).render!;
  const spec: Spec = {
    id: `column.toggle("${key}")`,
    selector: ".dg-switch",
    o: { save, request, editable, disabled, confirm, success, reload, rowLabel, isError, messages } as unknown as EditOptions<Row, unknown>,
    read(raw, decode) {
      if ((typeof raw === "string" && MARKUP.test(raw)) || (typeof raw === "number" && Number.isNaN(raw))) return UNREADABLE;
      return parseBool(decode(raw)) ?? UNREADABLE;
    },
    readOnly: (value, row, ctx) => readOnly(value, row as R, ctx as unknown as CellContext<R>) ?? null,
    create() {
      const track = h("span", { class: "dg-switch-track" }, h("span", { class: "dg-switch-thumb" }));
      const b = h("button", { type: "button", class: "dg-switch", role: "switch" }, track);
      if (showLabel) b.append(h("span", { class: "dg-switch-text" }));
      return b;
    },
    paint(el, value, _row, m) {
      el.setAttribute("aria-checked", String(value));
      const word = el.querySelector(".dg-switch-text");
      // the column's own `labels` name the two states here too, unless `messages` says otherwise
      if (word) word.textContent = value ? (messages?.on ?? labels?.true ?? m.on) : (messages?.off ?? labels?.false ?? m.off);
    },
    next: (_el, previous) => !previous,
    store(raw, value) {
      if (typeof raw === "number") return value ? 1 : 0;
      if (raw === "1" || raw === "0") return value ? "1" : "0";
      return raw === "true" || raw === "false" ? String(value) : value;
    },
  };
  return { ...boolean<R>(key, { ...rest, labels, showFalse }), render: (_v, row, ctx) => draw(spec, row as Row, ctx as unknown as CellContext) };
}

/** Usable options of a column for a row; broken entries are skipped. */
function optionsOf(source: ChoiceOpts<Row>["options"], row: Row): ChoiceOption[] {
  const list: unknown = typeof source === "function" ? safe(() => source(row), []) : source;
  if (Array.isArray(list)) {
    return (list as unknown[]).filter((x): x is ChoiceOption => {
      const o = x as Partial<ChoiceOption> | null;
      return !!o && typeof o === "object" && o.label != null && (typeof o.value === "string" || Number.isFinite(o.value));
    });
  }
  if (!list || typeof list !== "object") return [];
  return Object.entries(list as Record<string, unknown>)
    .filter(([, label]) => label != null)
    .map(([value, label]) => ({ value, label: String(label) }));
}

/** A native `<select>` that saves in place; sorts, searches and exports by the label like `column.badge()`. */
export function choice<R = Row>(key: string, o: ChoiceOpts<R>): ColumnDef<R> {
  const { options, placeholder = "—", save, request, editable, disabled, confirm, success, reload, rowLabel, isError, messages, ...rest } = o;
  const source = options as unknown as ChoiceOpts<Row>["options"];
  const own = rest.labels ?? {};
  const fixed = typeof source === "function" ? [] : optionsOf(source, {});
  const labels: Record<string, string> = { ...Object.fromEntries(fixed.map((x) => [String(x.value), String(x.label)])), ...own };

  const find = (value: unknown, row: Row) => optionsOf(source, row).find((x) => String(x.value) === String(value ?? ""));
  /** the text a stored value stands for */
  const labelFor = (value: unknown, row: Row): string => {
    const v = typeof value === "string" && value.includes("&") ? decodeEntities(value) : value;
    const s = String(v ?? "");
    return own[s] ?? (typeof source === "function" ? find(v, row)?.label : labels[s]) ?? s;
  };
  const stored = (row: R) => (rest.value ? rest.value(row) : getPath(row, rest.data ?? key));

  const spec: Spec = {
    id: `column.choice("${key}")`,
    selector: ".dg-cell-select",
    o: { save, request, editable, disabled, confirm, success, reload, rowLabel, isError, messages } as unknown as EditOptions<Row, unknown>,
    read(raw, decode) {
      if (raw == null || typeof raw === "boolean") return raw;
      if (typeof raw === "number") return Number.isNaN(raw) ? UNREADABLE : raw;
      return typeof raw === "string" && !MARKUP.test(raw) ? decode(raw) : UNREADABLE;
    },
    readOnly: (value, row) => labelFor(value, row) || null,
    create: () => h("select", { class: "dg-select dg-cell-select" }),
    paint(el, value, row, _m, inactive) {
      const select = el as HTMLSelectElement;
      // focus stayed on it through a change of state: the choices have to be there
      const all = !inactive && (select.hasAttribute("data-filled") || select === document.activeElement);
      toggleAttr(select, "data-filled", all);
      const current = find(value, row);
      const at = value == null || value === "" ? "" : String(value);
      const want = (all ? optionsOf(source, row) : current ? [current] : []).map((x) => ({ value: String(x.value), label: String(x.label), disabled: !!x.disabled }));
      // a value outside the list, or none yet, still needs something to show
      if (!current) want.unshift({ value: at, label: at === "" ? placeholder : labelFor(value, row), disabled: false });
      const same = select.options.length === want.length && want.every((w, i) => {
        const x = select.options[i]!;
        return x.value === w.value && x.textContent === w.label && x.disabled === w.disabled;
      });
      if (!same) select.replaceChildren(...want.map((w) => h("option", { value: w.value, disabled: w.disabled }, w.label)));
      const index = want.findIndex((w) => w.value === at);
      // the attribute too: a responsive detail row is a clone of the cell
      Array.from(select.options).forEach((x, i) => toggleAttr(x, "selected", i === index));
      select.selectedIndex = index;
    },
    next(el, previous, row) {
      const picked = (el as HTMLSelectElement).value;
      if (picked === String(previous ?? "")) return SAME;
      // the option's own value: a number stays a number
      const option = optionsOf(source, row).find((x) => String(x.value) === picked);
      return option && !option.disabled ? option.value : SAME;
    },
    store: (raw, value) => (typeof raw === "number" && value !== "" && Number.isFinite(Number(value)) ? Number(value) : value),
  };

  const base = badge<R>(key, {
    searchText: (v, row) => labelFor(v, row as Row),
    exportValue: (row) => labelFor(stored(row), row as Row),
    ...rest,
    labels,
  });
  return {
    ...base,
    ...(rest.copy === true && { copy: (row: R) => labelFor(stored(row), row as Row) }),
    render: (_v, row, ctx) => draw(spec, row as Row, ctx as unknown as CellContext),
  };
}
