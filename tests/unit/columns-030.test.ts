import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Datagrid, column, serverSide, yajra } from "../../src/index";
import type { ColumnDef, DatagridOptions, Row } from "../../src/index";

const NOW = new Date("2026-03-15T12:00:00Z").getTime();
const ago = (seconds: number) => new Date(NOW - seconds * 1000);
const DAY = 86400;

const flush = async (n = 4) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const grids: Datagrid[] = [];
const grid = async (o: DatagridOptions & { data?: Row[] }) => {
  const g = new Datagrid(document.body.appendChild(document.createElement("table")), { label: "test", ...o });
  grids.push(g);
  await flush();
  return g;
};
const cell = (g: Datagrid, key: string, row = 0) => g.table.tBodies[0]!.rows[row]!.querySelector<HTMLTableCellElement>(`:scope > [data-key="${key}"]`)!;
/** clicks the copy button of each column and returns what reached the clipboard */
async function copied(g: Datagrid, keys: string[]) {
  const written: (string | null)[] = [];
  const writeText = vi.fn(async (s: string) => void written.push(s));
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  for (const key of keys) {
    const btn = cell(g, key).querySelector<HTMLButtonElement>(".dg-copy");
    if (!btn) written.push(null);
    btn?.click();
    await flush(1);
  }
  return written;
}

// only the interval and the clock are faked: flush() keeps real timeouts
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  vi.advanceTimersByTime(60_000); // the shared relative-time timer stops itself
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (navigator as unknown as { clipboard?: unknown }).clipboard;
  delete (window as unknown as { isSecureContext?: unknown }).isSecureContext;
  delete (document as unknown as { hidden?: unknown }).hidden;
});

describe("relative dates", () => {
  it("U26: units by elapsed time, past and future", async () => {
    const tr = (s: number) => column.relativeTime(ago(s), "tr-TR", NOW);
    expect(tr(0)).toBe("şimdi");
    expect(tr(44)).toBe("şimdi");
    expect(tr(-44)).toBe("şimdi");
    expect(tr(45)).toBe("1 dakika önce");
    expect(tr(59.6 * 60)).toBe("1 saat önce");
    expect(tr(23.6 * 3600)).toBe("24 saat önce");
    expect(tr(29 * DAY)).toBe("29 gün önce");
    expect(tr(30 * DAY)).toBe("1 ay önce");
    expect(tr(335 * DAY)).toBe("11 ay önce");
    expect(tr(365 * DAY)).toBe("1 yıl önce");
    expect(tr(730 * DAY)).toBe("2 yıl önce");
    expect(tr(-3 * DAY)).toBe("3 gün sonra");
    expect(column.relativeTime(ago(-2 * 3600), "en", NOW)).toBe("in 2 hours");
    expect(column.relativeTime(new Date("nope"), "tr-TR", NOW)).toBe("");
    const g = await grid({ data: [{ id: 1, a: "nope", b: new Date("nope") }], columns: [column.date("a", { relative: true }), column.date("b", { relative: true })] });
    for (const k of ["a", "b"]) expect(cell(g, k).textContent).toBe("—");
  });

  it("U27: the cell, its tooltip, search, export and the shared timer", async () => {
    const at = ago(2 * 3600);
    const col = column.date("seen", { relative: true });
    const g = await grid({ data: [{ id: 1, seen: at.toISOString() }], columns: [col] });
    const el = cell(g, "seen").querySelector("time")!;
    expect(el.className).toBe("dg-reltime");
    expect(el.textContent).toBe("2 saat önce");
    expect(el.getAttribute("datetime")).toBe(at.toISOString());
    expect(el.getAttribute("data-dg-rel")).toBe(g.locale);
    expect(el.getAttribute("dir")).toBe("auto");
    const tip = el.getAttribute("data-dg-tip")!;
    expect(tip).toContain("15.03.2026");
    expect(tip).toMatch(/\d\d:\d\d$/);
    expect(el.getAttribute("aria-description")).toBe(tip);
    expect(col.exportValue!({ seen: at.toISOString() })).toEqual(at);
    g.search("15.03.2026");
    expect(g.viewRows()).toHaveLength(1);

    const copy = document.body.appendChild(el.cloneNode(true) as HTMLElement);
    vi.advanceTimersByTime(3600_000);
    expect(el.isConnected && el.textContent).toBe("3 saat önce");
    expect(copy.textContent).toBe("3 saat önce");

    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    vi.advanceTimersByTime(3600_000);
    expect(copy.textContent).toBe("3 saat önce");
    delete (document as unknown as { hidden?: unknown }).hidden;

    expect(vi.getTimerCount()).toBe(1);
    g.destroy();
    copy.remove();
    vi.advanceTimersByTime(60_000);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("progress", () => {
  const meter = (g: Datagrid, key: string, row = 0) => {
    const c = cell(g, key, row);
    const fill = c.querySelector<HTMLElement>(".dg-meter-fill");
    return {
      text: c.textContent,
      fill: fill?.style.getPropertyValue("--dg-meter") ?? null,
      tone: c.querySelector(".dg-meter")?.getAttribute("data-tone") ?? null,
      over: !!c.querySelector(".dg-meter[data-over]"),
    };
  };

  it("U28: max, label and tones", async () => {
    const g = await grid({
      data: [{ id: 1, v: 42, cap: 200 }],
      columns: [
        column.progress("v"),
        column.progress("a", { data: "v", max: "cap", label: "both", tones: { 0: "bad", 21: "warn", 80: "ok" } }),
        column.progress("b", { data: "v", max: 84, label: "value", tones: (p) => (p >= 50 ? "ok" : "bad") }),
        column.progress("c", { data: "v", max: (r) => r.cap as number, label: false }),
        column.progress("d", { data: "v", label: (v, m, p) => `${v}+${m}+${p}` }),
      ],
    });
    expect(meter(g, "v")).toMatchObject({ text: "%42", fill: "42%", tone: null });
    expect(meter(g, "a")).toMatchObject({ text: "42 / 200 · %21", fill: "21%", tone: "warn" });
    expect(meter(g, "b")).toMatchObject({ text: "42 / 84", fill: "50%", tone: "ok" });
    expect(meter(g, "c").text).toBe("%21");
    expect(cell(g, "c").querySelector(".dg-meter-text")!.classList.contains("dg-offscreen")).toBe(true);
    expect(meter(g, "d").text).toBe("42+100+42");
    expect(cell(g, "v").querySelector(".dg-meter-bar")!.getAttribute("aria-hidden")).toBe("true");
    expect(cell(g, "v").querySelector("[role=meter], [role=progressbar], progress")).toBeNull();
  });

  it("U28: unreadable values, no full amount, over and under", async () => {
    const data = [{ v: null }, { v: "" }, { v: "abc" }, { v: 130 }, { v: -5 }, { v: 0 }].map((r, i) => ({ id: i, ...r }));
    const g = await grid({
      data,
      columns: [
        column.progress("v"),
        column.progress("z", { data: "v", max: 0 }),
        column.progress("n", { data: "v", max: () => null }),
        column.progress("x", { data: "v", max: () => NaN }),
        column.progress("m", { data: "v", max: "yok" }),
      ],
    });
    for (const row of [0, 1, 2]) expect(meter(g, "v", row).text).toBe("—");
    expect(meter(g, "v", 3)).toMatchObject({ text: "%130", fill: "100%", over: true });
    expect(meter(g, "v", 4)).toMatchObject({ fill: "0%", over: false });
    expect(meter(g, "v", 5)).toMatchObject({ text: "%0", fill: "0%" });
    for (const k of ["z", "n", "x", "m"]) {
      expect(meter(g, k, 3)).toMatchObject({ text: "130", fill: null });
      expect(cell(g, k, 3).querySelector(".dg-num")).not.toBeNull();
    }
  });

  it("U28: sorts and exports as a number; `source: \"tr\"`; decimals", async () => {
    const col = column.progress("v", { max: 2000, source: "tr", label: "value", decimals: 1 });
    const g = await grid({ data: [{ id: 1, v: "1.234,5" }, { id: 2, v: "9" }, { id: 3, v: "100" }], columns: [col] });
    expect(col.type).toBe("number");
    expect(col.align).toBeUndefined();
    expect(col.exportType).toBe("number");
    expect(col.exportValue!({ v: "1.234,5" })).toBe(1234.5);
    expect(cell(g, "v").textContent).toBe("1.234,5 / 2.000,0");
    g.sort([["v", "asc"]]);
    expect(g.viewRows().map((r) => r.id)).toEqual([2, 3, 1]);
  });
});

describe("copy text of typed columns", () => {
  it("U29: what each factory puts on the clipboard", async () => {
    const own = vi.fn(() => "kendi");
    const at = "2026-03-15T09:40:00Z";
    const g = await grid({
      data: [{ id: 1, m: 12450, n: "1234.5", d: at, b: "a", y: 1, f: 0, e: null }],
      columns: [
        column.money("m", { copy: true }),
        column.number("n", { copy: true }),
        column.date("d", { copy: true }),
        column.date("dt", { data: "d", time: true, copy: true }),
        column.date("dr", { data: "d", relative: true, copy: true }),
        column.badge("b", { labels: { a: "Açık" }, copy: true }),
        column.boolean("y", { copy: true }),
        column.boolean("f", { showFalse: false, copy: true }),
        column.progress("p", { data: "m", max: 24900, label: "both", copy: true }),
        column.money("e", { copy: true }),
        column.money("own", { data: "m", copy: own }),
        column.number("v", { value: () => 1.234, source: "tr", decimals: 3, copy: true }),
      ],
    });
    const [m, n, d, dt, dr, b, y, f, p, e, o, v] = await copied(g, ["m", "n", "d", "dt", "dr", "b", "y", "f", "p", "e", "own", "v"]);
    expect([m, n, b, y, f, p, e, o, v]).toEqual(["12.450,00", "1.234,5", "Açık", "Evet", null, "12.450 / 24.900 · %50", null, "kendi", "1,234"]);
    expect(d).toBe("15.03.2026");
    expect(dt).toMatch(/^15\.03\.2026 \d\d:\d\d$/);
    expect(dr).toBe(dt);
    expect(own).toHaveBeenCalled();
    expect(column.money("m").copy).toBeUndefined();
    expect("copy" in column.badge("b")).toBe(false);
  });

  it("U29: an HTML-default source is decoded once", async () => {
    const rows = [{ id: 1, b: "R&amp;D", t: "A&amp;amp;B", n: "1234" }];
    const fetch = vi.fn(async () =>
      new Response(JSON.stringify({ recordsTotal: 1, recordsFiltered: 1, data: rows }), { headers: { "content-type": "application/json" } }),
    );
    const g = await grid({
      columns: [column.badge("b", { copy: true }), column.badge("t", { copy: true }), column.number("n", { copy: true })],
      use: [serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch })],
    });
    expect(await copied(g, ["b", "t", "n"])).toEqual(["R&D", "A&amp;B", "1.234"]);
  });
});

describe("column namespace", () => {
  it("U30: every factory is under `column`", () => {
    for (const name of ["text", "html", "number", "money", "date", "badge", "link", "index", "actions", "select", "phone", "boolean", "progress"] as const) {
      expect(typeof column[name]).toBe("function");
    }
    expect(typeof column.relativeTime).toBe("function");
    expect(typeof column.parseDate).toBe("function");
    expect(typeof column.parseBool).toBe("function");
    const opts: column.ColumnOpts = { title: "x" };
    const def: ColumnDef = column.progress("k", opts);
    expect(def.title).toBe("x");
  });
});
