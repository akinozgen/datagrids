import { afterEach, describe, expect, it, vi } from "vitest";
import { Datagrid, arraySource, column, serverSide, yajra } from "../../src/index";
import type { Row } from "../../src/index";
import { filterPresets, tabs, type FilterPresetsApi, type TabItem, type TabsApi, type TabsOptions } from "../../src/modules/filter-presets";
import { filterPanel } from "../../src/modules/filter-panel";
import { stateSave } from "../../src/modules/state-save";
import { urlSync } from "../../src/modules/url-sync";
import { parsePhp } from "../fixtures/server/emulator";

const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const live = (g: Datagrid) => new Promise<string>((r) => setTimeout(() => r(g.root.querySelector(".dg-live")!.textContent ?? ""), 40));
const grids: Datagrid[] = [];
const grid = (o: ConstructorParameters<typeof Datagrid>[1]) => {
  const g = new Datagrid(document.body.appendChild(document.createElement("table")), { label: "test", ...o });
  grids.push(g);
  return g;
};
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  history.replaceState(null, "", "/");
  localStorage.clear();
  vi.restoreAllMocks();
});

const people = (): Row[] => [
  { id: 1, ad: "Ada", durum: "acik", birim: "a" },
  { id: 2, ad: "Banu", durum: "acik", birim: "b" },
  { id: 3, ad: "Cem", durum: "kapali", birim: "a" },
];
const cols = () => [column.text("ad"), column.text("durum"), column.text("birim")];
const items = () => [
  { id: "all", label: "Tümü", values: {} },
  { id: "acik", label: "Açık", values: { durum: "acik" } },
  { id: "kapali", label: "Kapalı", values: { durum: "kapali" } },
];
/** generated ids differ from run to run */
const normal = (s: string) => s.replace(/dg-presets\d+/g, "ID");

/* ---------- the shared body must not change what filterPresets draws ---------- */

describe("filterPresets: unchanged output", () => {
  const button = (id: string, label: string, on: boolean) =>
    `<button type="button" class="dg-btn dg-preset" aria-pressed="${on}" data-preset="${id}"><span class="dg-preset-dot" aria-hidden="true"></span>${label}</button>`;

  it("DOM, toolbar slot and state key", async () => {
    const g = grid({ columns: cols(), use: [arraySource(people()), filterPresets({ presets: items() })] });
    await flush();
    const el = g.root.querySelector(".dg-presets")!;
    expect(normal(el.outerHTML)).toBe(
      `<div class="dg-presets" role="group" aria-labelledby="ID" data-dg-order="-20" data-active=""><span class="dg-presets-label" id="ID">Hazır filtreler</span>` +
        button("all", "Tümü", true) + button("acik", "Açık", false) + button("kapali", "Kapalı", false) + `</div>`,
    );
    expect(el.parentElement!.getAttribute("data-slot")).toBe("filters");
    expect(g.stateContributions().map((c) => c.key)).toEqual(["filterPresets"]);
  });

  it("hidden caption, announcement, unknown id notice", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = grid({ columns: cols(), use: [arraySource(people()), filterPresets({ presets: items(), label: false })] });
    await flush();
    expect(g.root.querySelector(".dg-presets-label")!.className).toBe("dg-presets-label dg-offscreen");
    g.root.querySelector<HTMLButtonElement>('[data-preset="acik"]')!.click();
    expect(await live(g)).toBe("Hazır filtre uygulandı: Açık");
    (g as unknown as { filterPresets: FilterPresetsApi }).filterPresets.apply("yok");
    expect(warn).toHaveBeenCalledWith('[datagrids] filterPresets: unknown preset "yok".');
  });
});

/* ============================== tabs ============================== */

const api = (g: Datagrid) => (g as unknown as { tabs: TabsApi }).tabs;
const tab = (g: Datagrid, id: string) => g.root.querySelector<HTMLButtonElement>(`.dg-tab[data-tab="${id}"]`)!;
const badge = (g: Datagrid, id: string) => tab(g, id).querySelector<HTMLSpanElement>(".dg-tab-count")!;
const badges = (g: Datagrid) => ["all", "acik", "kapali"].map((id) => (badge(g, id).hidden ? null : badge(g, id).textContent));
const pressed = (g: Datagrid) => Array.from(g.root.querySelectorAll('.dg-tab[aria-pressed="true"]'), (b) => b.getAttribute("data-tab"));
const make = (opts: Partial<TabsOptions> = {}) => tabs({ tabs: items(), ...opts });
const local = (opts: Partial<TabsOptions> = {}) => grid({ columns: cols(), use: [arraySource(people()), make(opts)] });

/** yajra server: records every request, `extra(n)` adds response keys */
function server(extra: (n: number) => Record<string, unknown> = () => ({})) {
  const bodies: Record<string, any>[] = [];
  const fetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
    const p = parsePhp(String(init?.body ?? ""));
    bodies.push(p);
    const rows = people();
    const body = { draw: Number(p.draw), recordsTotal: 3, recordsFiltered: 3, data: rows, ...extra(bodies.length) };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  return { bodies, source: serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch }) };
}
/** the `durum` column's search value in a yajra request */
const wire = (body: Record<string, any>) => body.columns[1].search.value;

describe("tabs: DOM and apply", () => {
  it("group of pressed-state buttons with a hidden count each", async () => {
    const g = local();
    await flush();
    const el = g.root.querySelector(".dg-tabs")!;
    expect(el.getAttribute("role")).toBe("group");
    expect(el.getAttribute("aria-label")).toBe("Görünüm");
    expect(el.parentElement!.getAttribute("data-slot")).toBe("filters");
    expect(el.getAttribute("data-dg-order")).toBe("-30");
    expect(el.querySelectorAll('button.dg-tab[type="button"][aria-pressed]')).toHaveLength(3);
    expect(tab(g, "acik").querySelector(".dg-tab-label")!.textContent).toBe("Açık");
    expect(badges(g)).toEqual([null, null, null]);
    expect(pressed(g)).toEqual(["all"]);
    expect(g.module(tabs)).toBe(api(g));
    expect(g.stateContributions().map((c) => c.key)).toEqual(["tabs"]);
    g.destroy();
    grids.length = 0;
    expect(document.querySelector(".dg-tabs")).toBeNull();
  });

  it("click writes to grid.filters in one load; pressed follows the filters", async () => {
    const s = server();
    const g = grid({ columns: cols(), use: [s.source, make()] });
    await flush();
    expect(s.bodies).toHaveLength(1);
    tab(g, "acik").click();
    await flush();
    expect(s.bodies).toHaveLength(2);
    expect(g.filters()).toEqual({ durum: "acik" });
    expect(pressed(g)).toEqual(["acik"]);
    expect(api(g).active()).toBe("acik");
    expect(wire(s.bodies[1]!)).toBe("^acik$");
    // the pressed tab clicked again stays on
    tab(g, "acik").click();
    await flush();
    expect(pressed(g)).toEqual(["acik"]);
    // no tab matches → none pressed
    g.filters({ durum: "bekliyor" });
    await flush();
    expect(pressed(g)).toEqual([]);
    expect(g.root.querySelector(".dg-tabs")!.hasAttribute("data-active")).toBe(false);
    g.clearFilters();
    await flush();
    expect(pressed(g)).toEqual(["all"]);
  });

  it("announces the applied tab (client)", async () => {
    const g = local();
    await flush();
    tab(g, "acik").click();
    expect(await live(g)).toBe("Görünüm: Açık");
    const e = grid({ locale: "en", columns: cols(), use: [arraySource(people()), make()] });
    await flush();
    tab(e, "kapali").click();
    expect(await live(e)).toBe("View: Kapalı");
    expect(e.root.querySelector(".dg-tabs")!.getAttribute("aria-label")).toBe("View");
  });

  it("panel target: the control follows, one load per click", async () => {
    document.body.innerHTML = `<select id="p-durum"><option value="">-</option><option value="acik">a</option><option value="kapali">k</option></select>`;
    const s = server();
    const g = grid({ columns: cols(), use: [s.source, filterPanel({ fields: { durum: "#p-durum" } }), make()] });
    await flush();
    const n = s.bodies.length;
    tab(g, "kapali").click();
    await flush();
    const select = document.querySelector<HTMLSelectElement>("#p-durum")!;
    expect(select.value).toBe("kapali");
    expect(s.bodies).toHaveLength(n + 1);
    expect(s.bodies.at(-1)!.durum).toBe("kapali");
    select.value = "acik";
    select.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    expect(pressed(g)).toEqual(["acik"]);
  });

  it("default tab is in the first request, with every way of attaching it", async () => {
    const withDefault: TabItem[] = items().map((t) => (t.id === "acik" ? { ...t, default: true } : t));
    const a = server();
    const g = grid({ columns: cols(), use: [a.source, tabs({ tabs: withDefault })] });
    await flush();
    expect(a.bodies.map(wire)).toEqual(["^acik$"]);
    expect(pressed(g)).toEqual(["acik"]);

    const b = server();
    const late = grid({ columns: cols(), use: [b.source] }).use(tabs({ tabs: withDefault }));
    await flush();
    expect(b.bodies.map(wire)).toEqual(["^acik$"]);
    expect(pressed(late as Datagrid)).toEqual(["acik"]);
  });

  it("messages, label, unknown id, `can`", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = local({ label: "Durum", tabs: [...items(), { id: "gizli", label: "Gizli", values: { durum: "x" }, can: false }] });
    await flush();
    expect(g.root.querySelector(".dg-tabs")!.getAttribute("aria-label")).toBe("Durum");
    expect(tab(g, "gizli")).toBeNull();
    api(g).apply("gizli");
    expect(warn).toHaveBeenCalledWith('[datagrids] tabs: unknown tab "gizli".');
    expect(api(g).counts()).toEqual({ all: null, acik: null, kapali: null });
    const off = grid({ columns: cols(), use: [arraySource(people()), make({ can: false })] });
    await flush();
    expect(off.root.querySelector(".dg-tabs")).toBeNull();
  });

  it("together with filterPresets: two groups, separate state keys; tone fixed and by count", async () => {
    const g = grid({
      columns: cols(),
      use: [
        arraySource(people()),
        filterPresets({ presets: [{ id: "a-birim", label: "A birimi", values: { birim: "a" } }] }),
        tabs({
          tabs: [
            { id: "all", label: "Tümü", values: {}, tone: "info" },
            { id: "acik", label: "Açık", values: { durum: "acik" }, tone: (n) => (n == null ? "muted" : n > 1 ? "warn" : null) },
          ],
          counts: (_raw, grid) => ({ acik: grid.rows().filter((r) => r.durum === "acik").length }),
        }),
      ],
    });
    await flush();
    expect(g.stateContributions().map((c) => c.key)).toEqual(["filterPresets", "tabs"]);
    expect(g.root.querySelector(".dg-presets")).not.toBeNull();
    expect(tab(g, "all").getAttribute("data-tone")).toBe("info");
    expect(tab(g, "acik").getAttribute("data-tone")).toBe("warn");
    g.setData(people().slice(0, 1));
    expect(tab(g, "acik").hasAttribute("data-tone")).toBe(false);
    g.setData([]);
    expect(badge(g, "acik").textContent).toBe("0");
    g.root.querySelector<HTMLButtonElement>(".dg-preset")!.click();
    tab(g, "acik").click();
    await flush();
    expect(g.filters()).toEqual({ birim: "a", durum: "acik" });
  });
});

describe("tabs: counts", () => {
  it("from a path into the response; formatted, 0 shown, unknown values hidden", async () => {
    let summary: unknown = { all: 1234, acik: "12", kapali: 0 };
    const s = server(() => ({ ozet: { sayilar: summary } }));
    const g = grid({ columns: cols(), use: [s.source, make({ counts: "ozet.sayilar" })] });
    await flush();
    expect(badges(g)).toEqual(["1.234", "12", "0"]);
    expect(api(g).counts()).toEqual({ all: 1234, acik: 12, kapali: 0 });
    for (const bad of [null, undefined, "", " ", "NaN", "abc", false, true, {}, []]) {
      summary = { all: bad, acik: 2 };
      await g.reload();
      await flush();
      expect(badges(g), JSON.stringify(bad)).toEqual([null, "2", null]);
    }
  });

  it("a non-object result hides every badge and warns once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let value: any = { all: 1, acik: 1, kapali: 1 };
    const g = local({ counts: () => value });
    await flush();
    expect(badges(g)).toEqual(["1", "1", "1"]);
    for (const bad of [[1, 2], "3", null, undefined, 4]) {
      value = bad;
      api(g).refreshCounts();
      expect(badges(g), String(bad)).toEqual([null, null, null]);
      expect(api(g).counts().all).toBeNull();
    }
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("`counts`"))).toHaveLength(1);
  });

  it("NaN and inherited keys are unknown; a throwing source leaves the badges", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let broken = false;
    const g = local({
      tabs: [...items(), { id: "constructor", label: "C", values: { durum: "c" } }],
      counts: () => {
        if (broken) throw new Error("boom");
        return { all: NaN, acik: Infinity, kapali: 5 };
      },
    });
    await flush();
    expect(badges(g)).toEqual([null, null, "5"]);
    expect(badge(g, "constructor").hidden).toBe(true);
    broken = true;
    api(g).refreshCounts();
    expect(badges(g)).toEqual([null, null, "5"]);
    expect(error).toHaveBeenCalled();
  });

  it("promises: a late older one writes nothing, a rejection keeps the badges, a bare thenable works", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const waiting: Array<{ ok(v: unknown): void; fail(e: unknown): void }> = [];
    let next: (() => any) | null = null;
    const g = local({ counts: () => next?.() ?? new Promise<Record<string, unknown>>((ok, fail) => waiting.push({ ok, fail })) });
    await flush();
    api(g).refreshCounts();
    expect(waiting).toHaveLength(2);
    waiting[1]!.ok({ all: 2 });
    await flush();
    waiting[0]!.ok({ all: 1 });
    await flush();
    expect(badge(g, "all").textContent).toBe("2");
    api(g).refreshCounts();
    waiting[2]!.fail(new Error("offline"));
    await flush();
    expect(badge(g, "all").textContent).toBe("2");
    expect(error).toHaveBeenCalled();
    // a synchronous result also outdates a pending promise
    api(g).refreshCounts();
    next = () => ({ all: 7 });
    api(g).refreshCounts();
    waiting[3]!.ok({ all: 3 });
    await flush();
    expect(badge(g, "all").textContent).toBe("7");
    next = () => ({ then: (ok: (v: unknown) => void) => ok({ all: 9 }) });
    api(g).refreshCounts();
    await flush();
    expect(badge(g, "all").textContent).toBe("9");
  });

  it("a pending promise writes nothing after destroy", async () => {
    let ok!: (v: Record<string, unknown>) => void;
    const g = local({ counts: () => new Promise<Record<string, unknown>>((r) => (ok = r)) });
    await flush();
    const el = badge(g, "all");
    g.destroy();
    grids.length = 0;
    ok({ all: 1 });
    await flush();
    expect(el.textContent).toBe("");
  });

  it("loads keep the same button nodes and the focus; only badge text changes", async () => {
    const s = server((n) => ({ ozet: { all: n } }));
    const g = grid({ columns: cols(), use: [s.source, make({ counts: "ozet" })] });
    await flush();
    const nodes = Array.from(g.root.querySelectorAll(".dg-tab"));
    const count = badge(g, "all");
    tab(g, "acik").focus();
    await g.reload();
    await flush();
    expect(Array.from(g.root.querySelectorAll(".dg-tab"))).toEqual(nodes);
    Array.from(g.root.querySelectorAll(".dg-tab")).forEach((b, i) => expect(b).toBe(nodes[i]));
    expect(badge(g, "all")).toBe(count);
    expect(count.textContent).toBe("2");
    expect(document.activeElement).toBe(tab(g, "acik"));
  });

  it("attached after the first load: counts and pressed tab are read at once", async () => {
    const s = server(() => ({ ozet: { all: 3 } }));
    const g = grid({ columns: cols(), use: [s.source] });
    await flush();
    g.use(make({ counts: "ozet" }));
    expect(badge(g, "all").textContent).toBe("3");
    expect(pressed(g)).toEqual(["all"]);
  });
});

describe("tabs: module order", () => {
  const views: TabItem[] = [
    { id: "all", label: "Tümü", values: {} },
    { id: "acik", label: "Açık", values: { durum: "acik" }, default: true },
    { id: "b", label: "B birimi", values: { birim: "b" } },
  ];
  const run = async (mods: () => any[], order: "first" | "last") => {
    const list = mods();
    const t = tabs({ tabs: views });
    const g = grid({ name: "sira", columns: cols(), use: [arraySource(people()), ...(order === "first" ? [t, ...list] : [...list, t])] });
    await flush();
    const out = { filters: g.filters(), pressed: pressed(g), rows: g.viewRows().map((r) => r.id) };
    g.destroy();
    grids.length = 0;
    return out;
  };

  it.each(["first", "last"] as const)("urlSync: the URL wins, the default only fills empty filters (tabs %s)", async (order) => {
    const url = () => [urlSync({ keys: ["durum", "birim"] })];
    history.replaceState(null, "", "/?f.durum=kapali");
    expect(await run(url, order)).toEqual({ filters: { durum: "kapali" }, pressed: [], rows: [3] });
    // a key of another tab: the default must not be added on top of it
    history.replaceState(null, "", "/?f.birim=b");
    expect(await run(url, order)).toEqual({ filters: { birim: "b" }, pressed: ["b"], rows: [2] });
    history.replaceState(null, "", "/");
    expect(await run(url, order)).toEqual({ filters: { durum: "acik" }, pressed: ["acik"], rows: [1, 2] });
  });

  it.each(["first", "last"] as const)("stateSave: the saved tab wins (tabs %s)", async (order) => {
    const save = () => [stateSave({ delay: 0 })];
    const t = tabs({ tabs: views });
    const g = grid({ name: "sira", columns: cols(), use: [arraySource(people()), t, ...save()] });
    await flush();
    tab(g, "all").click();
    await flush();
    g.destroy();
    grids.length = 0;
    expect(await run(save, order)).toEqual({ filters: {}, pressed: ["all"], rows: [1, 2, 3] });
  });

  it.each(["first", "last"] as const)("stateSave with saved filters: no default on top (tabs %s)", async (order) => {
    const save = () => [stateSave({ delay: 0, include: ["filters"] })];
    const g = grid({ name: "sira", columns: cols(), use: [arraySource(people()), tabs({ tabs: views }), ...save()] });
    await flush();
    g.filters({ durum: null, birim: "a" });
    await flush();
    g.destroy();
    grids.length = 0;
    expect(await run(save, order)).toEqual({ filters: { birim: "a" }, pressed: [], rows: [1, 3] });
  });

  it("destroyed before the default is due: nothing happens", async () => {
    const g = grid({ columns: cols(), use: [arraySource(people()), tabs({ tabs: views })] });
    g.destroy();
    grids.length = 0;
    await flush();
    expect(g.filters()).toEqual({});
  });
});
