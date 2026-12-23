import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Datagrid, arraySource, column } from "../../src/index";
import type { Row } from "../../src/index";
import { colResize, type ColResizeApi, type ColResizeOptions } from "../../src/modules/col-resize";
import { colReorder, type ColReorderApi } from "../../src/modules/col-reorder";
import { stateSave, type StateApi } from "../../src/modules/state-save";
import { responsive, type ResponsiveApi } from "../../src/modules/responsive";

const flush = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/* ---------- layout stand-in: a header cell is as wide as its <col>, else its automatic width ---------- */
const NATURAL: Record<string, number> = { __select: 40, __index: 40, kod: 90, ad: 200, birim: 150, tutar: 100, __actions: 80 };
let laidOut = true;
let observers: Array<() => void> = [];
function rect(this: HTMLElement): DOMRect {
  let width = 0;
  if (laidOut && this.tagName === "TABLE") width = 800;
  else if (laidOut && this.tagName === "TH") {
    const col = this.closest("table")!.querySelector<HTMLElement>(":scope > colgroup.dg-cols")?.children[(this as HTMLTableCellElement).cellIndex];
    width = parseFloat((col as HTMLElement | undefined)?.style.inlineSize ?? "") || (NATURAL[this.dataset.key ?? ""] ?? 0);
  }
  return { width, height: 0, x: 0, y: 0, top: 0, left: 0, right: width, bottom: 0, toJSON: () => ({}) } as DOMRect;
}

const grids: Datagrid[] = [];
beforeEach(() => {
  laidOut = true;
  observers = [];
  localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(rect);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(cb: () => void) {
        observers.push(cb);
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const rows: Row[] = [
  { id: 1, kod: "A1", ad: "Jill Valentine", birim: "S.T.A.R.S. Alfa", tutar: 10 },
  { id: 2, kod: "B2", ad: "Chris Redfield", birim: "S.T.A.R.S. Alfa", tutar: 20 },
];
const cols = () => [
  column.select(),
  column.text("ad", { title: "Ad" }),
  column.text("birim", { title: "Birim" }),
  column.number("tutar", { title: "Tutar" }),
  column.actions(),
];
type G = Datagrid & { colResize: ColResizeApi };
type Opts = Partial<ConstructorParameters<typeof Datagrid>[1]> & { resize?: ColResizeOptions };
const make = async ({ resize, ...o }: Opts = {}) => {
  document.body.innerHTML = "<table id='t'></table>";
  const t = document.getElementById("t") as HTMLTableElement;
  const g = new Datagrid(t, { label: "test", columns: cols(), use: [arraySource(rows), colResize(resize)], ...o }) as G;
  grids.push(g);
  await flush();
  return { g, t, api: g.colResize };
};

const th = (t: HTMLTableElement, key: string) => t.querySelector<HTMLTableCellElement>(`:scope > thead th[data-key="${key}"]`)!;
const handle = (t: HTMLTableElement, key: string) => th(t, key).querySelector<HTMLElement>(":scope > .dg-col-resize")!;
const handleKeys = (t: HTMLTableElement) => Array.from(t.querySelectorAll(":scope > thead .dg-col-resize"), (s) => s.closest("th")!.dataset.key);
const own = (t: HTMLTableElement) => t.querySelector<HTMLElement>(":scope > colgroup[data-dg-resize]");
const core = (t: HTMLTableElement) => t.querySelector<HTMLElement>(":scope > colgroup.dg-cols:not([data-dg-resize])");
/** <col> widths by the header cell they sit under */
const sizes = (t: HTMLTableElement, cg = own(t)!) => {
  const cells = Array.from(t.tHead!.rows[0]!.cells);
  expect(cg.children.length).toBe(cells.length);
  return Object.fromEntries(cells.map((c, i) => [c.dataset.key, (cg.children[i] as HTMLElement).style.inlineSize]));
};
const total = (t: HTMLTableElement) => t.style.getPropertyValue("--dg-_cols");
const events = (g: Datagrid) => {
  const seen: Array<[string, unknown]> = [];
  g.on("columnresize", (d) => seen.push(["columnresize", { key: d.key, width: d.width }]));
  g.on("columnchange", () => seen.push(["columnchange", null]));
  return seen;
};
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(e);
  return e;
};
const pointer = (el: Element, type: string, x = 0) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x });
  Object.defineProperties(e, { pointerId: { value: 1 }, pointerType: { value: "mouse" } });
  el.dispatchEvent(e);
  return e;
};
const untouched = (t: HTMLTableElement) => {
  expect(own(t)).toBeNull();
  expect(t.closest(".dg")!.hasAttribute("data-dg-resized")).toBe(false);
  expect(t.hasAttribute("style")).toBe(false);
};

describe("colResize handles", () => {
  it("only data columns get a separator; destroy leaves no trace", async () => {
    const { g, t, api } = await make({ columns: [column.select(), column.index(), column.text("kod", { sticky: "start" }), ...cols().slice(1)] });
    expect(handleKeys(t)).toEqual(["ad", "birim", "tutar"]);
    const s = handle(t, "ad");
    expect(s.getAttribute("role")).toBe("separator");
    expect(s.getAttribute("tabindex")).toBe("0");
    expect(s.getAttribute("aria-orientation")).toBe("vertical");
    expect(s.getAttribute("aria-label")).toBe("Kolon genişliği: Ad");
    expect([s.getAttribute("aria-valuenow"), s.getAttribute("aria-valuemin"), s.getAttribute("aria-valuemax")]).toEqual(["200", "56", "2000"]);
    expect(s.getAttribute("data-dg-tip")).toContain("Çift tık");
    expect(th(t, "ad").hasAttribute("data-dg-resizable")).toBe(true);
    api.set("ad", 300);
    g.destroy();
    expect(document.body.innerHTML).toBe('<table id="t"></table>');
  });

  it("`columns` narrows the set, `can: false` adds nothing", async () => {
    const a = await make({ resize: { columns: ["birim", "__select"] } });
    expect(handleKeys(a.t)).toEqual(["birim"]);
    a.api.set("ad", 300);
    untouched(a.t);
    a.g.destroy();
    const b = await make({ resize: { can: false } });
    expect(handleKeys(b.t)).toEqual([]);
    b.api.set("ad", 300);
    untouched(b.t);
  });

  it("a new header gets one handle per column again", async () => {
    const { g, t } = await make();
    g.columnOrder(["tutar", "ad"]);
    expect(handleKeys(t)).toEqual(["tutar", "ad", "birim"]);
    g.setColumns([column.text("ad"), column.text("birim")]);
    await flush();
    expect(handleKeys(t)).toEqual(["ad", "birim"]);
  });
});

describe("colResize widths", () => {
  it("set() writes <col> widths and one variable, never a cell style; the last free data column is flexible", async () => {
    const { g, t, api } = await make();
    const seen = events(g);
    api.set("ad", 300);
    expect(api.widths()).toEqual({ ad: 300 });
    expect(sizes(t)).toEqual({ __select: "40px", ad: "300px", birim: "150px", tutar: "", __actions: "80px" });
    expect(total(t)).toBe("670px");
    expect(g.root.getAttribute("data-dg-resized")).toBe("");
    expect(own(t)!.nextElementSibling).toBe(t.tHead);
    expect(t.querySelector(":scope th[style], :scope td[style]")).toBeNull();
    expect(seen).toEqual([["columnresize", { key: "ad", width: 300 }], ["columnchange", null]]);
    // the flexible column gets a width of its own: the next candidate becomes flexible
    api.set("tutar", 120);
    expect(sizes(t)).toEqual({ __select: "40px", ad: "300px", birim: "", tutar: "120px", __actions: "80px" });
    expect(total(t)).toBe("690px");
    g.setColumnVisible("ad", false);
    expect((own(t)!.children[1] as HTMLElement).hidden).toBe(true);
    expect(total(t)).toBe("390px");
  });

  it("clamps to min / max and ignores bad values and keys", async () => {
    const { g, api } = await make({ columns: [column.text("kod", { sticky: "start" }), ...cols()] });
    api.set("ad", 10);
    expect(api.widths()).toEqual({ ad: 56 });
    api.set("ad", 9999);
    expect(api.widths()).toEqual({ ad: 2000 });
    const seen = events(g);
    for (const bad of [NaN, -5, 0, Infinity, "200", undefined]) api.set("birim", bad as number);
    for (const k of ["yok", "__select", "__actions", "kod"]) api.set(k, 100);
    api.set("birim", null);
    expect(api.widths()).toEqual({ ad: 2000 });
    expect(seen).toEqual([]);
  });

  it("null gives the automatic width back; the last one removes the lock", async () => {
    const { g, t, api } = await make();
    api.set("ad", 300);
    api.set("birim", 90);
    api.set("ad", null);
    expect(api.widths()).toEqual({ birim: 90 });
    expect(sizes(t)).toEqual({ __select: "40px", ad: "200px", birim: "90px", tutar: "", __actions: "80px" });
    api.set("birim", null);
    untouched(t);
    api.set("ad", 300);
    api.set("birim", 90);
    const seen = events(g);
    api.reset();
    expect(api.widths()).toEqual({});
    untouched(t);
    expect(seen.map((e) => e[0])).toEqual(["columnresize", "columnresize", "columnchange"]);
  });
});

describe("colResize keyboard", () => {
  it("arrows, Shift, Home and Enter; the keys do not reach the table", async () => {
    const { g, t, api } = await make();
    const seen = events(g);
    const reached = vi.fn();
    t.addEventListener("keydown", reached);
    const s = () => handle(t, "ad");
    expect(key(s(), "ArrowRight").defaultPrevented).toBe(true);
    expect(api.widths().ad).toBe(216);
    expect(s().getAttribute("aria-valuenow")).toBe("216");
    expect(seen).toEqual([["columnresize", { key: "ad", width: 216 }], ["columnchange", null]]);
    key(s(), "ArrowLeft");
    expect(api.widths().ad).toBe(200);
    key(s(), "ArrowRight", { shiftKey: true });
    expect(api.widths().ad).toBe(201);
    key(s(), "Home");
    expect(api.widths().ad).toBe(56);
    key(s(), "ArrowLeft");
    expect(api.widths().ad).toBe(56);
    await wait(500);
    expect(g.root.querySelector(".dg-live")!.textContent).toContain("Ad: 56 piksel");
    key(s(), "Enter");
    expect(api.widths()).toEqual({});
    expect(s().getAttribute("aria-valuenow")).toBe("200");
    await wait(500);
    expect(g.root.querySelector(".dg-live")!.textContent).toContain("Ad: otomatik genişlik");
    expect(reached).not.toHaveBeenCalled();
    expect(key(s(), "ArrowDown").defaultPrevented).toBe(false);
    expect(key(s(), "ArrowRight", { altKey: true }).defaultPrevented).toBe(false);
    expect(api.widths()).toEqual({});
  });

  it("RTL mirrors the arrows", async () => {
    const { t, api } = await make();
    t.style.direction = "rtl";
    key(handle(t, "ad"), "ArrowRight");
    expect(api.widths().ad).toBe(184);
    key(handle(t, "ad"), "ArrowLeft");
    expect(api.widths().ad).toBe(200);
  });
});

describe("colResize with stateSave", () => {
  const payload = (w: unknown) =>
    localStorage.setItem(
      `dg:1:cr:${location.pathname}`,
      JSON.stringify({ v: 1, t: Date.now(), fp: [], core: { sort: [], pageSize: 25, hidden: [] }, modules: { colResize: w } }),
    );
  const saved = () => JSON.parse(localStorage.getItem(`dg:1:cr:${location.pathname}`) ?? "null")?.modules?.colResize;

  for (const [order, use] of [
    ["stateSave first", () => [arraySource(rows), stateSave({ delay: 0 }), colResize()]],
    ["colResize first", () => [arraySource(rows), colResize(), stateSave({ delay: 0 })]],
  ] as const) {
    it(`saves, restores and resets (${order})`, async () => {
      const a = await make({ name: "cr", use: use() });
      a.api.set("ad", 300);
      await wait(20);
      expect(saved()).toEqual({ ad: 300 });
      a.g.destroy();
      const b = await make({ name: "cr", use: use() });
      expect(b.api.widths()).toEqual({ ad: 300 });
      expect(sizes(b.t).ad).toBe("300px");
      expect(sizes(b.t).birim).toBe("150px");
      await (b.g as unknown as { state: StateApi }).state.reset();
      await flush();
      expect(b.api.widths()).toEqual({});
      untouched(b.t);
      expect(saved()).toBeUndefined();
    });
  }

  it("drops what is not a width map and clamps what is", async () => {
    for (const bad of [[1, 2], "x", 5, null, { ad: "x" }, { yok: 100 }, { __select: 100 }, { ad: -4 }]) {
      payload(bad);
      const { g, t, api } = await make({ name: "cr", use: [arraySource(rows), colResize(), stateSave()] });
      expect(api.widths()).toEqual({});
      untouched(t);
      g.destroy();
      localStorage.clear();
    }
    payload({ ad: 5, birim: 120.6, yok: 100 });
    const { api } = await make({ name: "cr", use: [arraySource(rows), colResize(), stateSave()] });
    expect(api.widths()).toEqual({ ad: 56, birim: 121 });
  });
});

describe("colResize with column moves", () => {
  for (const [order, use] of [
    ["colReorder first", () => [arraySource(rows), colReorder(), colResize()]],
    ["colResize first", () => [arraySource(rows), colResize(), colReorder()]],
  ] as const) {
    it(`widths follow their key; the handle does not start a column drag (${order})`, async () => {
      const { g, t, api } = await make({ use: use() });
      const reorder = (g as unknown as { colReorder: ColReorderApi }).colReorder;
      api.set("ad", 300);
      reorder.move("ad", 2);
      expect(sizes(t)).toEqual({ __select: "40px", birim: "150px", tutar: "", ad: "300px", __actions: "80px" });
      expect(handleKeys(t)).toEqual(["birim", "tutar", "ad"]);
      g.setColumnVisible("birim", false);
      g.setColumnVisible("birim", true);
      expect(sizes(t).ad).toBe("300px");

      const before = reorder.order();
      pointer(handle(t, "ad"), "pointerdown", 100);
      pointer(handle(t, "ad"), "pointermove", 180);
      expect(g.root.hasAttribute("data-dg-dragging")).toBe(false);
      pointer(handle(t, "ad"), "pointerup", 180);
      expect(reorder.order()).toEqual(before);
      // the label still starts one
      const label = th(t, "ad").querySelector(".dg-sort-label")!;
      pointer(label, "pointerdown", 100);
      pointer(label, "pointermove", 180);
      expect(g.root.hasAttribute("data-dg-dragging")).toBe(true);
      pointer(label, "pointercancel", 180);
    });
  }
});

describe("colResize in virtual mode", () => {
  const many: Row[] = Array.from({ length: 12 }, (_, i) => ({ id: i + 1, ad: `Kişi ${i + 1}`, birim: "R.P.D.", tutar: i }));

  it("writes on the core's <col>s, survives its relock and takes over again afterwards", async () => {
    const { g, t, api } = await make({ virtual: 5, use: [arraySource(many), colResize()] });
    expect(core(t)).not.toBeNull();
    api.set("ad", 300);
    expect(own(t)).toBeNull();
    expect(sizes(t, core(t)!).ad).toBe("300px");
    expect(total(t)).toBe("");
    expect(g.root.getAttribute("data-dg-resized")).toBe("virtual");
    const first = core(t);
    g.setColumnVisible("birim", false);
    await flush();
    expect(core(t)).not.toBe(first);
    expect(own(t)).toBeNull();
    expect(sizes(t, core(t)!).ad).toBe("300px");
    api.set("ad", null);
    expect(sizes(t, core(t)!).ad).toBe("200px");
    expect(g.root.hasAttribute("data-dg-resized")).toBe(false);
    api.set("ad", 320);
    g.setData(many.slice(0, 3));
    await flush();
    expect(core(t)).toBeNull();
    expect(sizes(t).ad).toBe("320px");
    expect(g.root.getAttribute("data-dg-resized")).toBe("");
    g.setData(many);
    await flush();
    expect(own(t)).toBeNull();
    expect(sizes(t, core(t)!).ad).toBe("320px");
    g.destroy();
    expect(document.body.innerHTML).toBe('<table id="t"></table>');
  });
});

describe("colResize waiting for a layout", () => {
  it("a hidden container locks once it gets a width", async () => {
    const { t, api } = await make();
    laidOut = false;
    api.set("ad", 300);
    expect(api.widths()).toEqual({ ad: 300 });
    untouched(t);
    observers.forEach((cb) => cb());
    untouched(t);
    laidOut = true;
    observers.forEach((cb) => cb());
    expect(sizes(t).ad).toBe("300px");
  });

  it("without rows a width set by code waits; the next rows are measured", async () => {
    const { g, t, api } = await make({ use: [arraySource([]), colResize()] });
    api.set("ad", 300);
    untouched(t);
    g.setData(rows);
    expect(sizes(t).ad).toBe("300px");
  });

  it("setColumns measures again once the new rows are drawn", async () => {
    const { g, t, api } = await make();
    api.set("ad", 300);
    // the header is new, the body still the old one: what is measured now must not stick
    const off = g.on("columnchange", () => (NATURAL.birim = 175));
    try {
      g.setColumns([column.text("ad"), column.text("birim"), column.number("tutar")]);
      await flush();
      expect(sizes(t)).toEqual({ ad: "300px", birim: "175px", tutar: "" });
    } finally {
      off();
      NATURAL.birim = 150;
    }
  });

  it("without rows a resize by hand still shows", async () => {
    const { t } = await make({ use: [arraySource([]), colResize()] });
    key(handle(t, "ad"), "ArrowRight");
    expect(sizes(t).ad).toBe("216px");
  });
});

describe("colResize drag", () => {
  it("starts after 3px, writes while moving, reports once and swallows the click", async () => {
    const { g, t, api } = await make();
    const seen = events(g);
    const s = handle(t, "ad");
    expect(pointer(s, "pointerdown", 100).defaultPrevented).toBe(true);
    pointer(s, "pointermove", 102);
    expect(g.root.hasAttribute("data-dg-resizing")).toBe(false);
    untouched(t);
    pointer(s, "pointermove", 130);
    pointer(s, "pointermove", 150);
    expect(g.root.hasAttribute("data-dg-resizing")).toBe(true);
    expect(s.getAttribute("data-state")).toBe("dragging");
    expect(sizes(t).ad).toBe("250px");
    expect(seen).toEqual([]);
    pointer(s, "pointerup", 150);
    expect(g.root.hasAttribute("data-dg-resizing")).toBe(false);
    expect(s.hasAttribute("data-state")).toBe(false);
    expect(seen).toEqual([["columnresize", { key: "ad", width: 250 }], ["columnchange", null]]);
    const sort = () => th(t, "ad").querySelector<HTMLButtonElement>(".dg-sort")!;
    sort().click();
    expect(g.sort()).toEqual([]);
    await flush();
    sort().click();
    expect(g.sort()).toEqual([{ key: "ad", dir: "asc" }]);
    expect(api.widths()).toEqual({ ad: 250 });
  });

  it("a pointer press focuses the handle without asking for a focus ring", async () => {
    const { t } = await make();
    const s = handle(t, "ad");
    const focus = vi.spyOn(s, "focus");
    pointer(s, "pointerdown", 100);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true, focusVisible: false });
  });

  it("the table width variable is whole pixels", async () => {
    NATURAL.birim = 150.4;
    try {
      const { t, api } = await make();
      api.set("ad", 300);
      expect(total(t)).toMatch(/^\d+px$/);
    } finally {
      NATURAL.birim = 150;
    }
  });

  it("a press without movement changes nothing", async () => {
    const { g, t } = await make();
    const seen = events(g);
    pointer(handle(t, "ad"), "pointerdown", 100);
    pointer(handle(t, "ad"), "pointerup", 100);
    untouched(t);
    expect(seen).toEqual([]);
  });

  it("Esc and pointercancel go back to the width before", async () => {
    const { g, t, api } = await make();
    const seen = events(g);
    const s = handle(t, "ad");
    pointer(s, "pointerdown", 100);
    pointer(s, "pointermove", 160);
    expect(key(document.body, "Escape").defaultPrevented).toBe(true);
    untouched(t);
    pointer(s, "pointermove", 190);
    pointer(s, "pointerup", 190);
    untouched(t);
    expect(seen).toEqual([]);
    api.set("ad", 300);
    seen.length = 0;
    pointer(s, "pointerdown", 100);
    pointer(s, "pointermove", 40);
    expect(api.widths().ad).toBe(240);
    pointer(s, "pointercancel", 40);
    expect(api.widths().ad).toBe(300);
    expect(sizes(t).ad).toBe("300px");
    expect(g.root.hasAttribute("data-dg-resizing")).toBe(false);
    expect(seen).toEqual([]);
  });

  it("RTL: dragging towards the inline end widens", async () => {
    const { t, api } = await make();
    t.style.direction = "rtl";
    pointer(handle(t, "ad"), "pointerdown", 100);
    pointer(handle(t, "ad"), "pointermove", 60);
    pointer(handle(t, "ad"), "pointerup", 60);
    expect(api.widths().ad).toBe(240);
  });

  it("double-click resets, also when the captured pointer retargets it to the root", async () => {
    const { g, t, api } = await make();
    api.set("ad", 300);
    handle(t, "ad").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(api.widths()).toEqual({});
    api.set("ad", 300);
    g.root.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(api.widths()).toEqual({ ad: 300 });
    pointer(handle(t, "ad"), "pointerdown", 100);
    pointer(g.root, "pointerup", 100);
    g.root.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(api.widths()).toEqual({});
  });

  it("a load during the drag keeps the width", async () => {
    const { g, t, api } = await make();
    pointer(handle(t, "ad"), "pointerdown", 100);
    pointer(handle(t, "ad"), "pointermove", 160);
    await g.reload();
    await flush();
    expect(sizes(t).ad).toBe("260px");
    pointer(handle(t, "ad"), "pointermove", 170);
    pointer(handle(t, "ad"), "pointerup", 170);
    expect(api.widths()).toEqual({ ad: 270 });
  });

  it("destroy during the drag is quiet", async () => {
    const error = vi.spyOn(console, "error");
    const { g, t } = await make();
    const s = handle(t, "ad");
    pointer(s, "pointerdown", 100);
    pointer(s, "pointermove", 160);
    const root = g.root;
    g.destroy();
    pointer(root, "pointermove", 200);
    pointer(root, "pointerup", 200);
    key(document.body, "Escape");
    expect(error).not.toHaveBeenCalled();
    expect(document.body.innerHTML).toBe('<table id="t"></table>');
  });
});

describe("colResize + responsive", () => {
  const list = () => [column.text("kod"), column.text("ad"), column.text("birim"), column.number("tutar")];
  /** the frame overflows by the locked table width, or by the automatic widths of the shown cells */
  const layout = (t: HTMLTableElement, width: number) => {
    const frame = t.closest<HTMLElement>(".dg-scroll")!;
    Object.defineProperty(frame, "clientWidth", { configurable: true, get: () => width });
    Object.defineProperty(frame, "scrollWidth", {
      configurable: true,
      get: () => {
        if (own(t)) return Math.max(width, parseFloat(total(t)));
        const shown = Array.from(t.tHead!.rows[0]!.cells).filter((c) => !c.hidden && !c.hasAttribute("data-dg-collapsed"));
        return Math.max(width, shown.reduce((n, c) => n + (NATURAL[c.dataset.key!] ?? 0), 0));
      },
    });
  };

  for (const order of ["responsive first", "colResize first"]) {
    it(`a table made wider than its frame collapses as few columns as needed and stays so (${order})`, async () => {
      document.body.innerHTML = "<table id='t'></table>";
      const t = document.getElementById("t") as HTMLTableElement;
      const mods = order === "responsive first" ? [responsive(), colResize()] : [colResize(), responsive()];
      const g = new Datagrid(t, { label: "test", columns: list(), use: [arraySource(rows), ...mods] }) as G & { responsive: ResponsiveApi };
      grids.push(g);
      layout(t, 560); // 90 + 200 + 150 + 100 = 540
      await flush();
      expect(g.responsive.collapsed()).toEqual([]);

      const collapse = vi.fn();
      g.on("collapse", collapse);
      g.colResize.set("ad", 280);
      expect(g.responsive.collapsed()).toEqual(["tutar"]);
      expect(parseFloat(total(t))).toBeLessThanOrEqual(560);
      const at = Array.from(t.tHead!.rows[0]!.cells).findIndex((c) => c.dataset.key === "tutar");
      expect((own(t)!.children[at] as HTMLElement).hidden).toBe(true);
      expect(t.hasAttribute("data-dg-measuring")).toBe(false);

      // later renders do not flip it
      collapse.mockClear();
      for (let i = 0; i < 3; i++) {
        await g.reload();
        await flush();
        expect(g.responsive.collapsed()).toEqual(["tutar"]);
      }
      expect(collapse).not.toHaveBeenCalled();

      g.colResize.reset();
      expect(g.responsive.collapsed()).toEqual([]);
    });

    it(`the first column makes room for the expand button, only while something is collapsed (${order})`, async () => {
      // jsdom has no layout: the button is 30px wide
      vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("dg-expand") ? ({ ...rect.call(this), width: 30 } as DOMRect) : rect.call(this);
      });
      document.body.innerHTML = "<table id='t'></table>";
      const t = document.getElementById("t") as HTMLTableElement;
      const mods = order === "responsive first" ? [responsive(), colResize()] : [colResize(), responsive()];
      const g = new Datagrid(t, { label: "test", columns: list(), use: [arraySource(rows), ...mods] }) as G & { responsive: ResponsiveApi };
      grids.push(g);
      layout(t, 560);
      await flush();
      const first = () => (own(t)!.children[0] as HTMLElement).style.inlineSize;

      g.colResize.set("ad", 280);
      expect(g.responsive.collapsed()).toEqual(["tutar"]);
      expect(first()).toBe("120px");
      expect(parseFloat(total(t))).toBeLessThanOrEqual(560);
      expect(g.root.querySelectorAll(":scope > .dg-expand").length).toBe(0); // the probe is gone

      g.colResize.set("ad", 200);
      expect(g.responsive.collapsed()).toEqual([]);
      expect(first()).toBe("90px");
    });
  }
});

// jsdom has no layout: these rules were needed in a real browser
describe("colResize stylesheet guards", () => {
  const css = (name: string) => readFileSync(`src/styles/${name}.css`, "utf8");

  it("column widths never transition, so a layout read right after a change is current", () => {
    expect(css("datagrids")).toContain(".dg-table col { transition-property: none !important; }");
  });

  it("a word too wide for a locked column is cut, not broken into letters", () => {
    expect(css("col-resize")).toContain("overflow-wrap: normal;");
  });
});
