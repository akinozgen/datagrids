// Regressions found before the 0.3.0 release.
import { inflateRawSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Datagrid, arraySource, button, column, customSource, serverSide, yajra } from "../../src/index";
import type { AnyModule, ColumnDef, DatagridOptions, Row } from "../../src/index";
import { buildSheet } from "../../src/modules/export/values";
import { toCsv } from "../../src/modules/export/csv";
import { printHtml } from "../../src/modules/export/print";
import { toXlsx } from "../../src/modules/export/xlsx";
import { copyTextOf } from "../../src/dom/cell";
import { rowsToHtml, rowsToTsv } from "../../src/modules/copy-rows";
import { selection, type SelectionApi, type SelectionOptions } from "../../src/modules/selection";
import { tabs, type TabItem, type TabsApi } from "../../src/modules/filter-presets";
import { filterPanel, type FilterPanelApi } from "../../src/modules/filter-panel";
import { filterChips, type FilterChipsApi } from "../../src/modules/filter-chips";
import { responsive, type ResponsiveApi } from "../../src/modules/responsive";
import { parsePhp } from "../fixtures/server/emulator";

const flush = async (n = 8) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const grids: Datagrid[] = [];
const mkTable = () => document.body.appendChild(document.createElement("table"));
const grid = async (o: DatagridOptions & { data?: Row[] }) => {
  const g = new Datagrid(mkTable(), { label: "test", columns: [column.text("ad")], ...o });
  grids.push(g);
  await flush();
  return g;
};
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

/** yajra server with a recording fetch. */
function server(rows: () => Row[] = () => []) {
  const bodies: Record<string, any>[] = [];
  const fetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
    const p = parsePhp(String(init?.body ?? ""));
    bodies.push(p);
    const data = rows();
    const body = { draw: Number(p.draw), recordsTotal: data.length, recordsFiltered: data.length, data };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  const source = () => serverSide({ url: "/x", protocol: yajra(), method: "POST", fetch: fetch as unknown as typeof globalThis.fetch });
  return { bodies, source };
}

const buttons = (g: Datagrid) => Array.from(g.table.querySelectorAll<HTMLButtonElement>(".dg-state-actions button"));
const stateTitle = (g: Datagrid) => g.table.querySelector(".dg-state-title")?.textContent;

/* ---------- 1. decimals ---------- */

const TEXT = { delimiter: ";", decimal: ",", locale: "tr", yes: "Evet", no: "Hayır" };
const COPY = { header: false, decimal: ",", locale: "tr", yes: "Evet", no: "Hayır" };
const PRINT = { title: "t", meta: "m", lang: "tr", dir: "ltr", yes: "Evet", no: "Hayır", locale: "tr-TR" };

/** zip entries of an .xlsx (local headers are enough for our own writer). */
function entries(buf: Uint8Array): Record<string, string> {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const dec = new TextDecoder();
  const out: Record<string, string> = {};
  for (let p = 0; dv.getUint32(p, true) === 0x04034b50; ) {
    const method = dv.getUint16(p + 8, true);
    const size = dv.getUint32(p + 18, true);
    const nlen = dv.getUint16(p + 26, true);
    const start = p + 30 + nlen + dv.getUint16(p + 28, true);
    const raw = buf.subarray(start, start + size);
    out[dec.decode(buf.subarray(p + 30, p + 30 + nlen))] = dec.decode(method === 8 ? new Uint8Array(inflateRawSync(raw)) : raw);
    p = start + size;
  }
  return out;
}

describe("number columns without `decimals` keep the fraction", () => {
  const values = [12.75, 0.1 + 0.2, 13, -5, 1234567.891];
  const sheetOf = async (col: ColumnDef) => {
    const g = await grid({ columns: [col], data: values.map((n, i) => ({ id: i + 1, n })) });
    return buildSheet(g.columns(), g.rows());
  };
  const csvCells = (s: Awaited<ReturnType<typeof sheetOf>>) => toCsv(s, TEXT).trim().split("\r\n").slice(1);

  it("CSV, copyRows and print do not round", async () => {
    const sheet = await sheetOf(column.number("n"));
    expect(sheet.columns[0]!.format).toBe("#,##0.##");
    const want = ["12,75", "0,3", "13", "-5", "1234567,891"];
    expect(csvCells(sheet)).toEqual(want);
    expect(rowsToTsv(sheet, COPY).split("\r\n")).toEqual(want);
    expect(rowsToHtml(sheet, COPY)).toContain("<td>12,75</td>");
    const printed = Array.from(printHtml(sheet, PRINT).matchAll(/<td class="n">([^<]*)<\/td>/g), (m) => m[1]);
    expect(printed).toEqual(["12,75", "0,3", "13", "-5", "1.234.567,891"]);
  });

  it("`decimals: 0` and a host `exportFormat` still round", async () => {
    for (const col of [column.number("n", { decimals: 0 }), column.number("n", { exportFormat: "#,##0" })]) {
      const sheet = await sheetOf(col);
      expect(sheet.columns[0]!.format).toBe("#,##0");
      expect(csvCells(sheet)[0]).toBe("13");
    }
  });

  it("XLSX: whole numbers keep #,##0, fractions get #,##0.##, values are stored as they are", async () => {
    const sheet = await sheetOf(column.number("n"));
    const files = entries(await toXlsx(sheet, { compress: false }));
    const ws = files["xl/worksheets/sheet1.xml"]!;
    const styles = files["xl/styles.xml"]!;
    const fmtOf = (ref: string) => {
      const s = Number(new RegExp(`<c r="${ref}" s="(\\d+)"`).exec(ws)![1]);
      const xf = styles.split("<cellXfs")[1]!.match(/<xf [^>]*\/>/g)![s]!;
      const id = /numFmtId="(\d+)"/.exec(xf)![1]!;
      return id === "3" ? "#,##0" : new RegExp(`numFmtId="${id}" formatCode="([^"]*)"`).exec(styles)![1];
    };
    expect(fmtOf("A2")).toBe("#,##0.##");
    expect(fmtOf("A4")).toBe("#,##0");
    expect(fmtOf("A5")).toBe("#,##0");
    expect(ws).toContain("<v>12.75</v>");
    expect(ws).toContain(`<v>${0.1 + 0.2}</v>`);
    // "1.234.567,89" + 2
    expect(ws).toContain('<col min="1" max="1" width="14" customWidth="1"/>');
    // only whole numbers: nothing but the built-in format, as before
    const whole = await grid({ columns: [column.number("n")], data: [{ id: 1, n: 13 }] });
    expect(entries(await toXlsx(buildSheet(whole.columns(), whole.rows()), { compress: false }))["xl/styles.xml"]).not.toContain("<numFmt ");
  });
});

/* ---------- 2. module names ---------- */

describe("module names taken by newer grid members", () => {
  it("attach without throwing; the member stays, the module is reachable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const name of ["clearFilters", "copyButton", "copyCell", "showState"]) {
      const g = await grid({ data: [{ id: 1, ad: "Jill" }], use: [button.custom({ name, label: "Kopyala", onClick() {} })] });
      expect((g as any)[name]).toBe((Datagrid.prototype as any)[name] ?? null);
      expect(g.module({ name } as AnyModule)).not.toBeNull();
      expect(warn.mock.calls.filter((c) => String(c[0]).startsWith(`[datagrids] ${name}:`) && String(c[0]).includes("grid.module("))).toHaveLength(1);
      g.filters({ ad: "yok" });
      g.clearFilters();
      expect(g.viewRows()).toHaveLength(1);
    }
    expect(() => new Datagrid(mkTable(), { label: "x", use: [{ name: "reload", kind: "feature" as const }] })).toThrow(/DG010/);
  });
});

/* ---------- 3. bulk bar without actions ---------- */

describe("selection bulk bar", () => {
  const make = async (o: SelectionOptions) => {
    const g = await grid({
      pageSize: 2,
      columns: [column.select(), column.text("ad")],
      data: [1, 2, 3].map((id) => ({ id, ad: `r${id}` })),
      use: [selection(o)],
    });
    return { g, sel: g.module(selection) as SelectionApi, bar: () => g.root.querySelector<HTMLElement>(".dg-bulk") };
  };

  it("asked for without actions (`{}` or an empty list): the status bar", async () => {
    for (const bulk of [{}, { actions: [] }]) {
      const { g, sel, bar } = await make({ bulk });
      expect(bar()!.textContent).toBe(`0 seçiliSeçim yapınca işlemler etkinleşir`);
      expect(bar()!.querySelector(".dg-bulk-actions")).toBeNull();
      sel.selectPage();
      expect(bar()!.querySelector(".dg-bulk-count")!.textContent).toBe("2");
      expect(Array.from(bar()!.querySelectorAll("button"), (b) => b.textContent)).toEqual(["Filtre sonucunun tümünü seç (3)", "Seçimi temizle"]);
      g.destroy();
    }
  });

  it("not asked for, or every action denied: no bar", async () => {
    expect((await make({})).bar()).toBeNull();
    expect((await make({ bulk: { actions: [{ id: "a", label: "A", can: false, onClick() {} }] } })).bar()).toBeNull();
  });
});

/* ---------- 4. relative time ---------- */

describe("relativeTime counts calendar days", () => {
  const now = new Date(2026, 11, 24, 10, 0).getTime();
  const tr = (d: Date, n = now) => column.relativeTime(d, "tr-TR", n);

  it("hours within a day, then days from the local calendar", () => {
    expect(tr(new Date(2026, 11, 22, 23, 0))).toBe("evvelsi gün");
    expect(tr(new Date(2026, 11, 23, 9, 0))).toBe("dün");
    expect(tr(new Date(2026, 11, 23, 23, 0))).toBe("11 saat önce");
    expect(tr(new Date(2026, 11, 24, 0, 10), new Date(2026, 11, 24, 23, 50).getTime())).toBe("24 saat önce");
    expect(tr(new Date(2026, 11, 25, 22, 0))).toBe("yarın");
  });

  it("months and years are counts, not \"last month\"", () => {
    expect(tr(new Date(2026, 10, 24, 10))).toBe("1 ay önce");
    expect(tr(new Date(2025, 11, 24, 10))).toBe("1 yıl önce");
    expect(tr(new Date(2027, 0, 24, 10))).toBe("1 ay sonra");
    expect(column.relativeTime(new Date(2026, 10, 24, 10), "en", now)).toBe("1 month ago");
  });
});

/* ---------- 5, 6. clearFilters ---------- */

const people = (): Row[] => [
  { id: 1, ad: "Jill", durum: "acik" },
  { id: 2, ad: "Chris", durum: "acik" },
];
const items = (def = true): TabItem[] => [
  { id: "all", label: "Tümü", values: {} },
  { id: "acik", label: "Açık", values: { durum: "acik" }, default: def },
  { id: "kapali", label: "Kapalı", values: { durum: "kapali" } },
];
const cols = () => [column.text("ad"), column.text("durum")];
const pressed = (g: Datagrid) => Array.from(g.root.querySelectorAll('.dg-tab[aria-pressed="true"]'), (b) => b.getAttribute("data-tab"));
const tabsOf = (g: Datagrid) => (g as unknown as { tabs: TabsApi }).tabs;

describe("clearFilters() with tabs", () => {
  it("the default tab is no filter: no button; another tab is cleared back to it", async () => {
    const g = await grid({ columns: cols(), empty: {}, data: [{ id: 1, ad: "Jill", durum: "baska" }], use: [tabs({ tabs: items() })] });
    expect(pressed(g)).toEqual(["acik"]);
    expect(stateTitle(g)).toBe("Kayıt yok");
    expect(buttons(g)).toEqual([]);
    tabsOf(g).apply("kapali");
    await flush();
    expect(buttons(g).map((b) => b.textContent)).toEqual(["Filtreleri temizle"]);
    buttons(g)[0]!.click();
    await flush();
    expect(pressed(g)).toEqual(["acik"]);
    expect(g.filters()).toEqual({ durum: "acik" });
    expect(buttons(g)).toEqual([]);
  });

  it("server: the default tab survives; without a default the unfiltered tab is the resting one", async () => {
    const s = server(people);
    const g = await grid({ columns: cols(), use: [s.source(), tabs({ tabs: items() })] });
    g.search("Ji");
    await flush();
    g.clearFilters();
    await flush();
    expect(pressed(g)).toEqual(["acik"]);
    expect(g.filters()).toEqual({ durum: "acik" });
    const plain = await grid({ columns: cols(), data: people(), use: [tabs({ tabs: items(false) })] });
    tabsOf(plain).apply("kapali");
    await flush();
    plain.clearFilters();
    await flush();
    expect(pressed(plain)).toEqual(["all"]);
    expect(plain.viewRows()).toHaveLength(2);
    // no tab matches: still something to clear
    plain.filters({ durum: "bekliyor" });
    plain.clearFilters();
    await flush();
    expect(plain.filters()).toEqual({});
  });

  it("neither a default nor an unfiltered tab: clearing presses none", async () => {
    const g = await grid({ columns: cols(), data: people(), empty: {}, use: [tabs({ tabs: items(false).slice(1) })] });
    tabsOf(g).apply("kapali");
    await flush();
    expect(buttons(g)).toHaveLength(1);
    buttons(g)[0]!.click();
    await flush();
    expect(pressed(g)).toEqual([]);
    expect(g.filters()).toEqual({});
    expect(g.viewRows()).toHaveLength(2);
  });

  it("a filter panel's initial choice does not offer a dead button", async () => {
    document.body.innerHTML = '<select id="s"><option value="acik">a</option><option value="yok">y</option></select>';
    const g = await grid({ columns: cols(), empty: {}, data: [{ id: 1, ad: "x", durum: "baska" }], use: [filterPanel({ fields: { durum: "#s" } })] });
    expect(stateTitle(g)).toBe("Kayıt yok");
    expect(buttons(g)).toEqual([]);
    (g as unknown as { filterPanel: FilterPanelApi }).filterPanel.set({ durum: "yok" });
    await flush();
    expect(buttons(g).map((b) => b.textContent)).toEqual(["Filtreleri temizle"]);
  });
});

describe("clearFilters() with nothing to clear", () => {
  it("sends no request and keeps the page", async () => {
    document.body.innerHTML = '<input id="q">';
    const s = server(() => Array.from({ length: 30 }, (_, i) => ({ id: i + 1, ad: `r${i}`, durum: "acik" })));
    const g = await grid({ columns: cols(), pageSize: 10, use: [s.source(), filterPanel({ fields: { q: "#q" } }), tabs({ tabs: items(), target: "grid" })] });
    g.page(2);
    await flush();
    const n = s.bodies.length;
    g.clearFilters();
    await flush();
    expect(s.bodies).toHaveLength(n);
    expect(g.page()).toBe(2);
    expect(g.filters()).toEqual({ durum: "acik" });
  });

  it("typed text still waiting for the debounce is something to clear", async () => {
    const s = server();
    const g = await grid({ use: [s.source()] });
    const input = g.root.querySelector<HTMLInputElement>(".dg-search-input")!;
    input.value = "ji";
    input.dispatchEvent(new Event("input"));
    g.clearFilters();
    await flush();
    expect(input.value).toBe("");
    expect(s.bodies).toHaveLength(2);
  });

  it("a manual grid that never loaded stays idle; its values are still cleared", async () => {
    document.body.innerHTML = '<input id="q" value="x">';
    const s = server();
    const g = await grid({ load: "manual", use: [s.source(), filterPanel({ fields: { q: "#q" } })] });
    g.search("a");
    g.filters({ ad: "b" });
    await flush();
    const n = s.bodies.length;
    g.destroy();
    const m = await grid({ load: "manual", use: [s.source(), filterPanel({ fields: { q: "#q" } })] });
    document.querySelector<HTMLInputElement>("#q")!.value = "x";
    m.clearFilters();
    await flush();
    expect(s.bodies).toHaveLength(n);
    expect(m.status().status).toBe("idle");
    expect(document.querySelector<HTMLInputElement>("#q")!.value).toBe("");
  });
});

/* ---------- 7. filterPanel middleware ---------- */

describe("filterPanel request middleware", () => {
  it("a custom source may send a request without a query", async () => {
    document.body.innerHTML = '<input id="q" value="x">';
    const source = customSource({
      mode: "server",
      async load(_q, ctx) {
        const req = { url: "/x", method: "GET", params: {} as Record<string, unknown>, headers: {} };
        let i = 0;
        const next = async (r: any): Promise<Response> => (i < ctx.middlewares.length ? ctx.middlewares[i++]!(r, next) : new Response("{}"));
        await next(req);
        return { rows: [{ id: 1, ad: String(req.params.q) }], total: 1, filtered: 1 };
      },
    });
    const g = await grid({ use: [source, filterPanel({ fields: { q: "#q" } })] });
    expect(g.status().error).toBeNull();
    expect(g.rows().map((r) => r.ad)).toEqual(["x"]);
  });

  it("an export does not turn an unapplied value into a chip", async () => {
    document.body.innerHTML = '<input id="q">';
    const s = server(people);
    const g = await grid({ columns: cols(), use: [s.source(), filterPanel({ auto: false, fields: { q: "#q" } }), filterChips()] });
    document.querySelector<HTMLInputElement>("#q")!.value = "uygulanmadı";
    await g.exportRows("all");
    const chips = (g as unknown as { filterChips: FilterChipsApi }).filterChips;
    chips.refresh();
    expect(s.bodies.at(-1)!.q).toBe("uygulanmadı");
    expect(chips.chips()).toEqual([]);
    (g as unknown as { filterPanel: FilterPanelApi }).filterPanel.apply();
    await flush();
    expect(chips.chips()).toHaveLength(1);
  });
});

/* ---------- 10, 11, 12. copying ---------- */

describe("copied text", () => {
  it("copy: true on a plain object copies nothing; arrays and dates stay", async () => {
    const data = [{ id: 1, user: { name: "Jill" }, tags: ["a", "b"], at: new Date(2026, 0, 2) }];
    const g = await grid({
      columns: [
        { key: "user", copy: true, render: (v) => (v as { name: string }).name },
        { key: "tags", copy: true },
        { key: "at", copy: true },
      ],
      data,
    });
    const texts = g.columns().map((c) => copyTextOf(c, data[0]!, {} as never, "text"));
    expect(texts).toEqual(["", "a,b", String(data[0]!.at)]);
    expect(g.table.querySelector('td[data-key="user"] .dg-copy')).toBeNull();
    expect(g.table.querySelector('td[data-key="user"]')!.textContent).toBe("Jill");
  });

  const sheet = (rows: string[]) => ({ columns: [{ key: "a", title: "A", type: "string" as const }, { key: "b", title: "B", type: "string" as const }], rows: rows.map((a) => [a, "x"]) });

  it("TSV quotes a field that starts with a quote; the HTML flavour does not", () => {
    const s = sheet(['"Yeşil Ot', '"a" b', 'a "b"']);
    expect(rowsToTsv(s, COPY).split("\r\n")).toEqual(['"""Yeşil Ot"\tx', '"""a"" b"\tx', 'a "b"\tx']);
    expect(rowsToHtml(s, COPY)).toContain(">&quot;Yeşil Ot</td>");
  });

  it("phone numbers get no apostrophe; anything else with + does", () => {
    const s = sheet(["+90 532 000 00 00", "+90 (532) 000", "+1-2", "+A1", "+", "=1", "-5 ", "@x"]);
    expect(rowsToTsv(s, COPY).split("\r\n").map((l) => l.split("\t")[0])).toEqual(["+90 532 000 00 00", "+90 (532) 000", "'+1-2", "'+A1", "'+", "'=1", "'-5", "'@x"]);
  });
});

/* ---------- 13. refreshRow + responsive ---------- */

describe("refreshRow with responsive", () => {
  it("the rebuilt row stays folded and keeps its expand button, without extra events", async () => {
    const g = await grid({
      columns: [column.text("ad"), column.text("birim"), column.text("mekan")],
      data: [{ id: 1, ad: "Jill", birim: "Alfa", mekan: "Raccoon" }],
      use: [responsive()],
    });
    const t = g.table;
    const frame = t.closest(".dg-scroll") as HTMLElement;
    Object.defineProperty(frame, "clientWidth", { configurable: true, get: () => 250 });
    Object.defineProperty(frame, "scrollWidth", { configurable: true, get: () => t.querySelectorAll("thead th:not([data-dg-collapsed])").length * 100 });
    const api = (g as unknown as { responsive: ResponsiveApi }).responsive;
    api.refit();
    api.toggle("1", true);
    const seen: string[] = [];
    g.on("collapse", () => seen.push("collapse"));
    g.on("render", () => seen.push("render"));
    g.refreshRow("1", { id: 1, ad: "Jill", birim: "Alfa", mekan: "NEST" });
    const row = t.tBodies[0]!.rows[0]!;
    expect(row.querySelector('[data-key="mekan"]')!.hasAttribute("data-dg-collapsed")).toBe(true);
    expect(row.querySelector(".dg-expand")!.getAttribute("aria-expanded")).toBe("true");
    expect(t.querySelectorAll(".dg-detail-row")).toHaveLength(1);
    expect(t.querySelector(".dg-detail-row")!.textContent).toContain("NEST");
    expect(seen).toEqual([]);
  });
});
