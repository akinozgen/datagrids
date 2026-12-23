import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Datagrid, column, config, configure, fetchAll, serverSide, yajra } from "../../src/index";
import type { AnyModule, DatagridOptions, FilterContribution, Row } from "../../src/index";
import { icons } from "../../src/dom/icons";
import { frag } from "../../src/core/util";
import { columnFilters } from "../../src/modules/column-filters";
import { filterPanel, type FilterPanelApi } from "../../src/modules/filter-panel";
import { softDeletes } from "../../src/modules/soft-deletes";
import { parsePhp } from "../fixtures/server/emulator";

const flush = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const grids: Datagrid[] = [];
const mkTable = () => document.body.appendChild(document.createElement("table"));
const grid = async (o: DatagridOptions & { data?: Row[] }, t: HTMLTableElement = mkTable()) => {
  const g = new Datagrid(t, { label: "test", columns: [column.text("ad")], ...o });
  grids.push(g);
  await flush();
  return g;
};
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  Object.assign(config, { theme: undefined });
  vi.restoreAllMocks();
});

/** yajra server with a recording fetch. */
function server(rows: () => Row[] | "fail" = () => []) {
  const bodies: Record<string, any>[] = [];
  const fetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
    const p = parsePhp(String(init?.body ?? ""));
    bodies.push(p);
    const data = rows();
    if (data === "fail") return new Response("x", { status: 500 });
    const body = { draw: Number(p.draw), recordsTotal: data.length, recordsFiltered: data.length, data };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  const source = () => serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch });
  return { fetch, bodies, source };
}

const contribution = (c: FilterContribution): AnyModule => ({
  name: "myFilter",
  kind: "feature",
  setup(ctx) {
    ctx.filter(c);
  },
});

const state = (g: Datagrid) => g.table.querySelector<HTMLElement>(".dg-state")!;
const title = (g: Datagrid) => state(g).querySelector(".dg-state-title")!.textContent;
const actionsOf = (g: Datagrid) => Array.from(state(g).querySelectorAll<HTMLElement>(".dg-state-actions > *"));
const labels = (g: Datagrid) => actionsOf(g).map((b) => b.textContent);
/** what 0.2.0 drew for an empty list */
const emptyHtml = (noMatch: boolean, clearSearch: boolean) => {
  const box = document.createElement("div");
  box.append(frag(icons.inbox));
  return (
    '<tr class="dg-state-row"><td colspan="1"><div class="dg-state" data-kind="empty">' +
    box.innerHTML +
    `<div class="dg-state-title">${noMatch ? "Eşleşen kayıt bulunamadı" : "Kayıt yok"}</div>` +
    `<div class="dg-state-text">${noMatch ? "Farklı bir arama deneyin." : "Henüz gösterilecek kayıt yok."}</div>` +
    (clearSearch ? '<div class="dg-state-actions"><button type="button" class="dg-btn">Aramayı temizle</button></div>' : "") +
    "</div></td></tr>"
  );
};

describe("empty state actions", () => {
  it("U17: actions are real links or buttons, filtered by `can` and `when`", async () => {
    const onClick = vi.fn();
    const g = await grid({
      data: [],
      empty: {
        actions: [
          { id: "new", label: "Yeni kayıt", href: "/new", target: "_blank", variant: "primary", icon: "play" },
          { label: "İçe aktar", onClick },
          { label: "Gizli", can: false, when: "always", onClick },
          { label: "Süzgeçte", when: "filtered", onClick },
          { label: "Her zaman", when: "always", onClick },
        ],
      },
    });
    expect(labels(g)).toEqual(["Yeni kayıt", "İçe aktar", "Her zaman"]);
    const [link, btn] = actionsOf(g) as [HTMLElement, HTMLElement];
    expect(link.matches("a.dg-btn[href='/new'][target=_blank][rel=noopener][data-variant=primary][data-action=new]")).toBe(true);
    expect(link.querySelector("svg")).not.toBeNull();
    expect(btn.matches("button.dg-btn[type=button]:not([data-action]):not([data-variant])")).toBe(true);
    btn.click();
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0]![0]).toBe(g);
    g.search("x");
    expect(labels(g)).toEqual(["Aramayı temizle", "Süzgeçte", "Her zaman"]);
    expect(actionsOf(g)[0]!.getAttribute("data-action")).toBe("clear");
  });

  it("U18: filtered and empty, with and without `empty`", async () => {
    const rows = [{ id: 1, ad: "Jill" }];
    const g = await grid({ data: rows, empty: {} });
    g.search("zzz");
    expect(labels(g)).toEqual(["Aramayı temizle"]);
    const predicate = (_v: unknown, r: Row) => r.ad === "Jill";
    g.filters({ ad: "yok", extra: predicate });
    expect(labels(g)).toEqual(["Filtreleri temizle"]);
    const loads = vi.fn();
    g.on("load", loads);
    actionsOf(g)[0]!.click();
    expect(loads).toHaveBeenCalledTimes(1);
    expect(g.search()).toBe("");
    expect(g.filters()).toEqual({ extra: predicate });
    expect(g.table.tBodies[0]!.rows[0]!.textContent).toBe("Jill");

    const off = await grid({ data: rows, empty: { clear: false } });
    off.search("zzz");
    off.filters({ ad: "yok" });
    expect(title(off)).toBe("Eşleşen kayıt bulunamadı");
    expect(state(off).querySelector(".dg-state-actions")).toBeNull();
  });

  it("U18: a predicate over no records is an empty list, not a filtered one", async () => {
    const empty = { actions: [{ label: "Yeni kayıt" }] };
    const none = await grid({ data: [], empty, use: [softDeletes()] });
    expect(labels(none)).toEqual(["Yeni kayıt"]);
    const hidden = await grid({ data: [{ id: 1, ad: "Jill", deleted_at: "2026-01-01" }], empty, use: [softDeletes()] });
    expect(hidden.table.tBodies[0]!.textContent).toContain(hidden.messages.noMatch);
    expect(labels(hidden)).toEqual([]);
  });

  it("U18: without `empty` the DOM is what 0.2.0 drew (column filter, search, panel filter)", async () => {
    const col = await grid({ data: [{ id: 1, ad: "Jill" }], use: [columnFilters()] });
    col.filters({ ad: { op: "eq", value: "yok" } });
    expect(col.table.tBodies[0]!.innerHTML).toBe(emptyHtml(true, false));
    col.search("zzz");
    expect(col.table.tBodies[0]!.innerHTML).toBe(emptyHtml(true, true));

    document.body.insertAdjacentHTML("beforeend", '<select id="s"><option value="">Tümü</option><option value="a">A</option></select>');
    const s = server();
    const panel = await grid({ use: [s.source(), filterPanel({ fields: { durum: "#s" } })] });
    (panel as unknown as { filterPanel: FilterPanelApi }).filterPanel.set({ durum: "a" });
    await flush();
    // the core cannot see a request param: "no records", as before
    expect(panel.table.tBodies[0]!.innerHTML).toBe(emptyHtml(false, false));
  });

  it("U19: a module's filters count as filtered and are cleared by the button", async () => {
    let on = true;
    const clear = vi.fn(() => {
      on = false;
    });
    const s = server();
    const g = await grid({ empty: {}, use: [s.source(), contribution({ active: () => on, clear })] });
    expect(title(g)).toBe("Eşleşen kayıt bulunamadı");
    expect(labels(g)).toEqual(["Filtreleri temizle"]);
    actionsOf(g)[0]!.click();
    await flush();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(title(g)).toBe("Kayıt yok");
    expect(labels(g)).toEqual([]);

    const plain = await grid({ use: [server().source(), contribution({ active: () => true, clear: () => {} })] });
    expect(plain.table.tBodies[0]!.innerHTML).toBe(emptyHtml(false, false));

    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = await grid({
      empty: {},
      use: [server().source(), contribution({ active: () => { throw new Error("boom"); }, clear: () => { throw new Error("boom"); } })],
    });
    expect(title(broken)).toBe("Kayıt yok");
    expect(() => broken.clearFilters()).not.toThrow();
    expect(error).toHaveBeenCalled();
  });

  it("U20: the same state row stays across reloads; another state rebuilds it", async () => {
    let answer: Row[] | "fail" = [];
    const s = server(() => answer);
    const g = await grid({ use: [s.source()] });
    g.search("x");
    await flush();
    const row = g.table.tBodies[0]!.firstElementChild!;
    const btn = actionsOf(g)[0]!;
    btn.focus();
    for (let i = 0; i < 2; i++) await g.reload({ silent: true });
    expect(s.fetch).toHaveBeenCalledTimes(4);
    expect(g.table.tBodies[0]!.firstElementChild).toBe(row);
    expect(document.activeElement).toBe(btn);

    answer = "fail";
    await g.reload();
    const failed = g.table.tBodies[0]!.firstElementChild!;
    expect(failed).not.toBe(row);
    expect(state(g).dataset.kind).toBe("error");
    answer = [];
    await g.reload();
    expect(state(g).dataset.kind).toBe("empty");
    expect(g.table.tBodies[0]!.firstElementChild).not.toBe(failed);
    // rows in between: the next empty list is a fresh row
    const before = g.table.tBodies[0]!.firstElementChild!;
    answer = [{ id: 1, ad: "Jill" }];
    await g.reload();
    expect(g.table.tBodies[0]!.querySelector(".dg-state-row")).toBeNull();
    answer = [];
    await g.reload();
    expect(state(g).dataset.kind).toBe("empty");
    expect(g.table.tBodies[0]!.firstElementChild).not.toBe(before);
  });

  it("a state button that goes away with its row hands the focus to the table region", async () => {
    const g = await grid({ data: [{ id: 1, ad: "Jill" }], empty: {} });
    const scroll = g.root.querySelector<HTMLElement>(".dg-scroll")!;
    const clear = () => actionsOf(g)[0] as HTMLElement;
    g.filters({ ad: "yok" });
    clear().focus();
    clear().click();
    expect(g.viewRows()).toHaveLength(1);
    expect(document.activeElement).toBe(scroll);
    expect(scroll.getAttribute("tabindex")).toBe("-1");
    scroll.blur();
    expect(scroll.hasAttribute("tabindex")).toBe(false);
    // focus elsewhere is not taken
    const input = g.root.querySelector<HTMLElement>(".dg-search-input")!;
    g.filters({ ad: "yok" });
    input.focus();
    g.clearFilters();
    expect(document.activeElement).toBe(input);
  });

  it("destroy() after the page removed the grid neither throws nor brings the table back", async () => {
    const host = document.body.appendChild(document.createElement("div"));
    const t = host.appendChild(document.createElement("table"));
    const g = new Datagrid(t, { label: "test", columns: [column.text("ad")], data: [{ id: 1, ad: "Jill" }] });
    host.innerHTML = "";
    expect(() => g.destroy()).not.toThrow();
    expect(host.childNodes).toHaveLength(0);
  });

  it("U21: clearFilters() loads once from page 1; a manual grid does not break", async () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, ad: `r${i + 1}` }));
    const s = server(() => many);
    const g = await grid({ pageSize: 10, use: [s.source()] });
    g.filters({ ad: "r" });
    g.search("r");
    await flush();
    g.page(2);
    await flush();
    const before = s.bodies.length;
    g.clearFilters();
    await flush();
    expect(s.bodies.length).toBe(before + 1);
    expect(s.bodies.at(-1)!.start).toBe("0");
    expect(s.bodies.at(-1)!.search.value).toBe("");
    expect(g.page()).toBe(1);

    const c = await grid({ data: many, pageSize: 10 });
    c.filters({ ad: "r1" });
    c.page(2);
    const loads = vi.fn();
    c.on("load", loads);
    c.clearFilters();
    expect(loads).toHaveBeenCalledTimes(1);
    expect(c.page()).toBe(1);
    expect(c.status().filtered).toBe(30);

    const m = await grid({ load: "manual", data: many });
    expect(() => m.clearFilters()).not.toThrow();
  });

  it("U21: what a module writes while clearing stays", async () => {
    const g: Datagrid = await grid({
      data: [{ id: 1, ad: "Jill", tip: "0" }, { id: 2, ad: "Chris", tip: "1" }],
      use: [contribution({ active: () => true, clear: () => void g.filters({ tip: "0" }) })],
    });
    g.filters({ tip: "1" });
    g.clearFilters();
    expect(g.filters()).toEqual({ tip: "0" });
    expect(g.viewRows().map((r) => r.ad)).toEqual(["Jill"]);
  });
});

describe("small options", () => {
  it("U22: pager false keeps paging, page size and info", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const data = Array.from({ length: 30 }, (_, i) => ({ id: i + 1, ad: `r${i + 1}` }));
    const g = await grid({ data, pageSize: 10, pager: false, empty: {} });
    expect(g.root.querySelector(".dg-pager")).toBeNull();
    expect(g.root.querySelector(".dg-pagesize")).not.toBeNull();
    expect(g.root.querySelector(".dg-info")!.textContent).toContain("30");
    g.page(2);
    expect(g.table.tBodies[0]!.rows[0]!.textContent).toBe("r11");
    expect(g.root.querySelector(".dg-pager")).toBeNull();
    expect(warn.mock.calls.flat().filter((m) => String(m).includes("DG001"))).toEqual([]);
  });

  it("U23: configure({ theme }) is the default of later grids", async () => {
    const before = await grid({ data: [] });
    configure({ theme: "dark" });
    const g = await grid({ data: [] });
    const own = await grid({ data: [], theme: "light" });
    expect(g.root.getAttribute("data-dg-theme")).toBe("dark");
    expect(own.root.getAttribute("data-dg-theme")).toBe("light");
    expect(before.root.hasAttribute("data-dg-theme")).toBe(false);
  });

  it("U24: fetchAll url and body functions are read on every load, before the request", async () => {
    let page = "a";
    let body: Record<string, unknown> | null = { q: 1 };
    const fetch = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => new Response("[]", { headers: { "content-type": "application/json" } }));
    const url = vi.fn(() => `/rows?p=${page}`);
    const g = await grid({
      load: "manual",
      host: { fetch: fetch as unknown as typeof globalThis.fetch },
      use: [fetchAll({ url, body: () => body })],
    });
    const first = g.load();
    page = "b";
    body = null;
    await first;
    expect(fetch.mock.calls[0]![0]).toBe("/rows?p=a");
    expect(fetch.mock.calls[0]![1]).toMatchObject({ method: "POST", body: '{"q":1}' });
    await g.reload();
    expect(url).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1]![0]).toBe("/rows?p=b");
    expect(fetch.mock.calls[1]![1]!.method).toBe("GET");
    expect(fetch.mock.calls[1]![1]!.body).toBeUndefined();
  });

  it("U25: the filterable header rule has no specificity, so sticky rules win", () => {
    const css = readFileSync(resolve(__dirname, "../../src/styles/datagrids.css"), "utf8");
    expect(css).toContain(":where(.dg-table > thead > tr > th.dg-th-filterable) { position: relative; }");
    expect(css).not.toContain(".dg-table > thead > tr > th:where(.dg-th-filterable) { position: relative; }");
  });
});
