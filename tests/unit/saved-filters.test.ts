import { afterEach, describe, expect, it, vi } from "vitest";
import { Datagrid, arraySource, column, fetchAll, filterPanel, savedFilters, serverSide, softDeletes, stateSave, urlSync, yajra } from "../../src/index";
import type { DatagridOptions, Row, SavedFilter, SavedFilterDraft, SavedFiltersApi, SavedFiltersStore } from "../../src/index";
import { filterSignature, jsonSafe } from "../../src/modules/saved-filters";
import { parsePhp } from "../fixtures/server/emulator";

const flush = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const grids: Datagrid[] = [];
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  localStorage.clear();
  history.replaceState(null, "", "/");
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const people: Row[] = Array.from({ length: 23 }, (_, i) => ({
  id: i + 1,
  ad: `Kişi ${i + 1}`,
  durum: i % 3 ? "acik" : "iptal",
  tutar: i % 5 === 0 ? -(i + 0.5) : i * 10 + 0.25,
  deleted: i % 7 === 3,
}));
const cols = () => [column.text("ad", { title: "Ad" }), column.text("durum", { title: "Durum" }), column.number("tutar", { title: "Tutar" })];
const mkTable = () => document.body.appendChild(document.createElement("table"));
const make = (o: DatagridOptions, table = mkTable()) => {
  const g = new Datagrid(table, { label: "test", columns: cols(), ...o });
  grids.push(g);
  return g;
};
const api = (g: Datagrid) => (g as unknown as { savedFilters: SavedFiltersApi }).savedFilters;

const form = () => {
  const d = document.createElement("div");
  d.innerHTML = `
    <select id="f-durum"><option value="">Tümü</option><option value="acik">Açık</option><option value="iptal">İptal</option></select>
    <input type="checkbox" id="f-eksi">`;
  document.body.append(d);
};
const durum = () => document.querySelector<HTMLSelectElement>("#f-durum")!;
const eksi = () => document.querySelector<HTMLInputElement>("#f-eksi")!;
const change = (el: Element) => el.dispatchEvent(new Event("change", { bubbles: true }));
const pick = (v: string) => {
  durum().value = v;
  change(durum());
};
const tick = (on: boolean) => {
  eksi().checked = on;
  change(eksi());
};
const clientPanel = () =>
  filterPanel({
    fields: {
      durum: "#f-durum",
      eksi: { el: "#f-eksi", format: (v) => (v === "1" ? (_: unknown, r: Row) => (r.tutar as number) < 0 : null) },
    },
  });

/** an array source grid with a filter form */
const client = async (o: Parameters<typeof savedFilters>[0] = {}, extra: DatagridOptions = {}) => {
  form();
  const g = make({ use: [arraySource(people), clientPanel(), savedFilters(o)], ...extra });
  await flush();
  return g;
};

/** yajra server with a recording fetch. */
function server() {
  const bodies: Record<string, any>[] = [];
  const fetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
    const p = parsePhp(String(init?.body ?? "")) as Record<string, any>;
    bodies.push(p);
    const body = { draw: Number(p.draw), recordsTotal: 500, recordsFiltered: 500, data: people.slice(0, 10) };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  return { bodies, source: serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch }) };
}

/** in-memory async store with server-like ids */
function memory(seed: SavedFilter[] = []) {
  let data = seed.slice();
  let n = 0;
  return {
    list: vi.fn(async (): Promise<SavedFilter[]> => data.slice()),
    save: vi.fn(async (f: SavedFilterDraft): Promise<SavedFilter | void> => {
      const rec = { ...f, id: f.id ?? `s${++n}` } as SavedFilter;
      data = f.id ? data.map((r) => (r.id === f.id ? rec : r)) : [...data, rec];
      return rec;
    }),
    remove: vi.fn(async (id: string): Promise<void> => {
      data = data.filter((r) => r.id !== id);
    }),
  } satisfies SavedFiltersStore;
}
const rec = (id: string, name: string, values: SavedFilter["values"] = { search: name }, extra: Partial<SavedFilter> = {}): SavedFilter => ({ id, name, values, ...extra });

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

const seed = (key: string, items: unknown[]) => localStorage.setItem(key, JSON.stringify({ v: 1, items }));
const stored = (key: string) => JSON.parse(localStorage.getItem(key)!);
const loads = (g: Datagrid) => {
  const spy = vi.fn();
  g.on("load", spy);
  return spy;
};

/* ---------- UI helpers ---------- */
const trigger = (g: Datagrid) => g.root.querySelector<HTMLButtonElement>(".dg-saved-trigger")!;
const pane = (g: Datagrid) => g.root.querySelector<HTMLElement>(".dg-saved")!;
const $ = <T extends HTMLElement = HTMLElement>(g: Datagrid, sel: string) => pane(g).querySelector<T>(sel)!;
const act = (g: Datagrid, a: string) => $<HTMLButtonElement>(g, `[data-act="${a}"]`);
const rows = (g: Datagrid) => Array.from(pane(g).querySelectorAll<HTMLElement>(".dg-saved-row"));
const names = (g: Datagrid) => api(g).list().map((r) => r.name);
const press = (el: Element, key: string, o: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o }));
const typeName = (g: Datagrid, v: string) => {
  const input = $<HTMLInputElement>(g, ".dg-saved-name");
  input.value = v;
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
const submit = (g: Datagrid) => $<HTMLButtonElement>(g, "[type=submit]").click();
const isOpen = (g: Datagrid) => trigger(g).getAttribute("aria-expanded") === "true";

describe("savedFilters", () => {
  it("U1: attaches its API; can: false contributes nothing", async () => {
    const g = make({ use: [savedFilters()] });
    expect(api(g)).toBeTruthy();
    expect(g.module(savedFilters)).toBe(api(g));
    const off = make({ use: [savedFilters({ can: false })] });
    await flush();
    expect(trigger(off)).toBeNull();
    expect(() => api(off).open()).not.toThrow();
    await api(off).save("x");
    expect(localStorage.length).toBe(0);
  });

  it("U2: jsonSafe and filterSignature", () => {
    expect([1, "a", true, null, [1, ["a"]], { a: { b: 1 } }, Object.create(null)].every(jsonSafe)).toBe(true);
    for (const v of [() => 1, new Date(), undefined, NaN, new Map(), [undefined], { a: () => 1 }]) expect(jsonSafe(v)).toBe(false);

    const parts = { search: true, sort: false };
    const base = { d: "", m: [] as string[] };
    const sig = (v: SavedFilter["values"], b: Record<string, string | string[] | null> = base) => filterSignature(v, b, parts);
    expect(sig({ panel: { d: null, m: [] } })).toBe(sig({ panel: { d: "", m: null } }));
    expect(sig({})).toBe(sig({ panel: { d: "", m: "" }, filters: { x: null, y: "", z: [] } }));
    expect(sig({ panel: { m: ["b", "a"] } })).toBe(sig({ panel: { m: ["a", "b"] } }));
    expect(sig({ filters: { q: { op: "gte", value: 1 }, a: 1 } })).toBe(sig({ filters: { a: 1, q: { value: 1, op: "gte" } } }));
    // a key the record lacks reads as the base value
    expect(sig({}, { d: "acik" })).toBe(sig({ panel: { d: "acik" } }, { d: "acik" }));
    expect(sig({ panel: { d: "" } }, { d: "acik" })).not.toBe(sig({}, { d: "acik" }));
  });

  it("U3: localStorage key and envelope", async () => {
    const named = make({ name: "u3", use: [savedFilters()] });
    const keyed = make({ name: "u3b", use: [savedFilters({ key: "x" })] });
    const table = mkTable();
    table.id = "tablo";
    const byId = make({ use: [savedFilters()] }, table);
    await flush();
    for (const g of [named, keyed, byId]) {
      g.search("kişi");
      await api(g).save("Bir");
    }
    for (const key of ["dg:sf:1:u3:/", "dg:sf:1:x", "dg:sf:1:tablo:/"]) {
      const data = stored(key);
      expect(data.v).toBe(1);
      expect(data.items).toEqual([{ id: expect.any(String), name: "Bir", values: { search: "kişi" } }]);
    }
  });

  it("U4: unusable stored data reads as empty (or drops the bad items) and is not deleted", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const [name, raw] of [["j", "nope"], ["v", JSON.stringify({ v: 2, items: [rec("1", "a")] })], ["i", JSON.stringify({ v: 1, items: 5 })]] as const) {
      localStorage.setItem(`dg:sf:1:${name}`, raw);
      const g = make({ use: [savedFilters({ key: name })] });
      await flush();
      expect(api(g).list()).toEqual([]);
      expect(localStorage.getItem(`dg:sf:1:${name}`)).toBe(raw);
      g.search("x");
      await api(g).save("Yeni");
      expect(stored(`dg:sf:1:${name}`).items.map((r: SavedFilter) => r.name)).toEqual(["Yeni"]);
    }
    seed("dg:sf:1:m", [rec("1", "iyi"), null, { id: 2, name: "" }, { name: "kimliksiz" }, { id: 7, name: "sayı" }, rec("1", "ikinci")]);
    const g = make({ use: [savedFilters({ key: "m" })] });
    await flush();
    expect(api(g).list().map((r) => [r.id, r.name])).toEqual([["1", "iyi"], ["7", "sayı"]]);
    expect(api(g).list()[1]!.values).toEqual({}); // missing values read as empty
  });

  it("U5: quota error rejects the save; unreachable storage still builds the grid", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const g = make({ use: [savedFilters({ key: "q" })] });
    await flush();
    g.search("kişi");
    const errors = vi.fn();
    g.on("filtererror", errors);
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await expect(api(g).save("a")).rejects.toThrow("Tarayıcı depolaması kullanılamıyor");
    await expect(api(g).save("a")).rejects.toThrow("Tarayıcı depolaması kullanılamıyor");
    expect(api(g).list()).toEqual([]);
    expect(errors.mock.calls[0]![0]).toMatchObject({ op: "save", filter: { name: "a" } });
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("could not write to storage (QuotaExceededError)"))).toHaveLength(1);
    vi.restoreAllMocks();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});

    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException("denied", "SecurityError");
      },
    });
    try {
      const blocked = make({ use: [savedFilters({ key: "b" })] });
      await flush();
      expect(api(blocked).list()).toEqual([]);
      blocked.search("kişi");
      await expect(api(blocked).save("a")).rejects.toThrow("Tarayıcı depolaması kullanılamıyor");
    } finally {
      Object.defineProperty(globalThis, "localStorage", original);
    }
  });

  it("U6: two unnamed grids never share a key", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = make({ use: [savedFilters()] });
    const b = make({ use: [savedFilters()] });
    await flush();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('using "grid-2"'))).toBe(true);
    b.search("x");
    await api(b).save("İkinci");
    expect(localStorage.getItem("dg:sf:1:grid-2:/")).not.toBeNull();
    a.search("y");
    await api(a).save("Birinci");
    expect(names(a)).toEqual(["Birinci"]);
    expect(names(b)).toEqual(["İkinci"]);
    a.destroy();
    const again = make({ use: [savedFilters()] });
    await flush();
    expect(names(again)).toEqual(["Birinci"]);
  });

  it("U7: follows writes from other tabs", async () => {
    const g = make({ use: [savedFilters({ key: "t" })] });
    await flush();
    const badge = trigger(g).querySelector(".dg-btn-badge")!;
    expect(badge.textContent).toBe("");
    seed("dg:sf:1:t", [rec("1", "a")]);
    const read = vi.spyOn(Storage.prototype, "getItem");
    window.dispatchEvent(new StorageEvent("storage", { key: "something-else" }));
    await flush();
    expect(read).not.toHaveBeenCalled();
    window.dispatchEvent(new StorageEvent("storage", { key: "dg:sf:1:t" }));
    await flush();
    expect(names(g)).toEqual(["a"]);
    expect(badge.textContent).toBe("1");
  });

  it("U8: a record holds panel raw values, JSON-safe filters outside the panel and the search", async () => {
    form();
    const g = make({ use: [arraySource(people), clientPanel(), softDeletes(), savedFilters()] });
    await flush();
    pick("acik");
    tick(true);
    g.filters({ tutar: { op: "lte", value: 0 }, ozel: () => true });
    g.search("kişi");
    g.sort([["ad", "asc"]]);
    const out = await api(g).save("A");
    expect(out!.values).toEqual({ panel: { durum: "acik", eksi: "1" }, filters: { tutar: { op: "lte", value: 0 } }, search: "kişi" });
    tick(false);
    const empty = await api(g).save("B");
    expect(empty!.values.panel).toEqual({ durum: "acik", eksi: null });

    const sorted = make({ use: [savedFilters({ include: ["sort"] })] });
    await flush();
    sorted.filters({ durum: "acik" });
    sorted.sort([["ad", "desc"]]);
    sorted.search("atlanır");
    expect((await api(sorted).save("C"))!.values).toEqual({ filters: { durum: "acik" }, sort: [{ key: "ad", dir: "desc" }] });
  });

  it("U9: nothing to save, name required, name cleanup", async () => {
    const store = memory();
    const g = make({ use: [savedFilters({ store, include: ["search", "sort"] })] });
    await flush();
    expect(await api(g).save("x")).toBeNull();
    g.sort([["ad", "asc"]]);
    expect(await api(g).save("x")).toBeNull();
    expect(store.save).not.toHaveBeenCalled();
    g.search("k");
    await expect(api(g).save("   ")).rejects.toThrow("Bir ad yazın.");
    expect((await api(g).save("  A   B  "))!.name).toBe("A B");
    expect((await api(g).save("u".repeat(80)))!.name).toHaveLength(60);
  });

  it("U10: the same name replaces your record; a read-only one keeps its name", async () => {
    const store = memory([rec("ro", "Ekip", {}, { readonly: true })]);
    const g = make({ use: [savedFilters({ store })] });
    const saved = vi.fn();
    g.on("filtersave", saved);
    await flush();
    g.search("a");
    const first = await api(g).save("İzmir ışık");
    g.search("b");
    const second = await api(g).save("izmir IŞIK");
    expect(second!.id).toBe(first!.id);
    expect(second!.values.search).toBe("b");
    expect(saved.mock.calls.map((c) => c[0].created)).toEqual([true, false]);
    expect(api(g).list()).toHaveLength(2);
    await expect(api(g).save("ekip")).rejects.toThrow("“ekip” adı kullanılıyor.");
    expect(store.save).toHaveBeenCalledTimes(2);
  });

  it("U11: client apply writes the full set with one load", async () => {
    form();
    const g = make({ pageSize: 2, use: [arraySource(people), clientPanel(), softDeletes(), savedFilters()] });
    await flush();
    pick("acik");
    g.filters({ tutar: { op: "gte", value: 0 } });
    g.search("kişi");
    const a = (await api(g).save("A"))!;

    pick("iptal");
    tick(true);
    g.filters({ ad: { op: "contains", value: "1" }, tutar: null });
    g.search("");
    tick(false);
    g.page(2);
    expect(g.page()).toBe(2);
    const spy = loads(g);
    expect(await api(g).apply(a.id)).toBe(true);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(durum().value).toBe("acik");
    expect(eksi().checked).toBe(false);
    const { _deleted, ...filters } = g.filters();
    expect(typeof _deleted).toBe("function");
    expect(filters).toEqual({ durum: "acik", tutar: { op: "gte", value: 0 } });
    expect(g.search()).toBe("kişi");
    expect(g.page()).toBe(1);
  });

  it("U12: server apply sends exactly one request from the first row", async () => {
    form();
    const s = server();
    const g = make({ pageSize: 10, use: [s.source, filterPanel({ fields: { durum: "#f-durum" } }), savedFilters()] });
    await flush();
    pick("acik");
    await flush();
    g.filters({ birim: "R.P.D." });
    g.search("valentine");
    await flush();
    const a = (await api(g).save("A"))!;
    pick("iptal");
    g.filters({ birim: null, diger: "x" });
    g.search("");
    await flush();
    g.page(3);
    await flush();
    expect(s.bodies.at(-1)!.start).toBe("20");
    const n = s.bodies.length;
    expect(await api(g).apply(a.id)).toBe(true);
    await flush();
    expect(s.bodies).toHaveLength(n + 1);
    const body = s.bodies.at(-1)!;
    expect(body).toMatchObject({ durum: "acik", birim: "R.P.D.", start: "0" });
    expect(body.search.value).toBe("valentine");
    expect(body.diger).toBeUndefined();
  });

  it("U13: sparse and old records", async () => {
    const store = memory([rec("1", "eski", { panel: { durum: "iptal", kalkan: "1" }, filters: { sayfaParam: "x" } })]);
    const g = await client({ store });
    tick(true);
    expect(await api(g).apply("1")).toBe(true);
    expect(durum().value).toBe("iptal");
    expect(eksi().checked).toBe(false);
    expect(g.filters()).toEqual({ durum: "iptal", sayfaParam: "x" });
  });

  it("U14: beforeFilterApply can cancel or change the values; the record stays as it was", async () => {
    const store = memory([rec("1", "a", { search: "kişi 1" })]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    const spy = loads(g);
    const off = g.on("beforeFilterApply", (d) => d.cancel());
    expect(await api(g).apply("1")).toBe(false);
    expect(g.search()).toBe("");
    expect(spy).not.toHaveBeenCalled();
    off();
    g.on("beforeFilterApply", (d) => {
      d.values.search = "kişi 2";
    });
    expect(await api(g).apply("1")).toBe(true);
    expect(g.search()).toBe("kişi 2");
    expect(api(g).list()[0]!.values.search).toBe("kişi 1");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await api(g).apply("yok")).toBe(false);
  });

  it("U15: prepare is awaited, may change the values, may fail, and the latest apply wins", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const waits: ReturnType<typeof deferred<SavedFilter["values"] | void>>[] = [];
    const notify = vi.fn();
    const store = memory([rec("1", "a"), rec("2", "b")]);
    const g = make({ host: { notify }, use: [savedFilters({ store, prepare: () => (waits[waits.push(deferred()) - 1]!.promise) })] });
    await flush();
    const icon = () => trigger(g).firstElementChild!;

    const first = api(g).apply("1");
    expect(trigger(g).getAttribute("aria-busy")).toBe("true");
    expect(icon().classList.contains("dg-spin")).toBe(true);
    expect(g.search()).toBe("");
    waits[0]!.resolve({ search: "hazır" });
    expect(await first).toBe(true);
    expect(g.search()).toBe("hazır");
    expect(trigger(g).hasAttribute("aria-busy")).toBe(false);
    expect(icon().classList.contains("dg-spin")).toBe(false);

    const errors = vi.fn();
    g.on("filtererror", errors);
    const failing = api(g).apply("2");
    waits[1]!.reject(new Error("seçenek yok"));
    expect(await failing).toBe(false);
    expect(errors.mock.calls[0]![0]).toMatchObject({ op: "apply", filter: { id: "2" } });
    expect(notify).toHaveBeenCalledWith("error", "seçenek yok");
    expect(g.search()).toBe("hazır");

    const older = api(g).apply("1");
    const newer = api(g).apply("2");
    waits[3]!.resolve();
    expect(await newer).toBe(true);
    waits[2]!.resolve();
    expect(await older).toBe(false);
    expect(g.search()).toBe("b");

    const orphan = api(g).apply("1");
    g.destroy();
    waits[4]!.resolve();
    expect(await orphan).toBe(false);
  });

  it("U16: active and modified", async () => {
    const store = memory([rec("1", "a", { panel: { durum: "acik" } }), rec("2", "a-ikiz", { panel: { durum: "acik" } }), rec("3", "eksik", { panel: { durum: "silinmiş" } })]);
    const g = await client({ store });
    expect(api(g).active()).toBeNull();
    // never applied: filters equal to a record adopt it (the first match)
    pick("acik");
    expect(api(g).active()).toEqual({ id: "1", modified: false });
    // the applied one stays in effect although an earlier record holds the same values
    pick("");
    expect(api(g).active()).toBeNull();
    await api(g).apply("2");
    expect(api(g).active()).toEqual({ id: "2", modified: false });
    tick(true);
    expect(api(g).active()).toEqual({ id: "2", modified: true });
    tick(false);
    expect(api(g).active()).toEqual({ id: "2", modified: false });
    pick("");
    expect(api(g).active()).toBeNull();
    // a value the control can no longer hold shows as modified
    g.search("kişi");
    store.list.mockResolvedValueOnce([rec("3", "eksik", { panel: { durum: "silinmiş" }, search: "kişi" })]);
    await api(g).refresh();
    await api(g).apply("3");
    expect(api(g).active()).toEqual({ id: "3", modified: true });
  });

  it("U17: rename keeps the values", async () => {
    const store = memory([rec("1", "a"), rec("2", "b"), rec("ro", "Ekip", {}, { readonly: true })]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    const out = await api(g).rename("1", " yeni  ad ");
    expect(out).toMatchObject({ id: "1", name: "yeni ad", values: { search: "a" } });
    expect(names(g)).toEqual(["yeni ad", "b", "Ekip"]);
    await expect(api(g).rename("1", "B")).rejects.toThrow("kullanılıyor");
    await expect(api(g).rename("1", " ")).rejects.toThrow("Bir ad yazın.");
    store.save.mockClear();
    expect(await api(g).rename("ro", "x")).toBeNull();
    expect(await api(g).rename("yok", "x")).toBeNull();
    g.on("beforeFilterSave", (d) => {
      d.filter.values.search = "değişti";
      d.cancel();
    });
    expect(await api(g).rename("2", "c")).toBeNull();
    expect(store.save).not.toHaveBeenCalled();
    expect(api(g).list()[1]!.values.search).toBe("b");
  });

  it("U18: remove", async () => {
    const store = memory([rec("1", "a"), rec("2", "b"), rec("ro", "Ekip", {}, { readonly: true })]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    await api(g).apply("1");
    const removed = vi.fn();
    g.on("filterremove", removed);
    const off = g.on("beforeFilterRemove", (d) => d.cancel());
    expect(await api(g).remove("1")).toBe(false);
    off();
    expect(await api(g).remove("ro")).toBe(false);
    expect(store.remove).not.toHaveBeenCalled();
    expect(await api(g).remove("1")).toBe(true);
    expect(store.remove).toHaveBeenCalledWith("1", expect.objectContaining({ grid: g, signal: expect.any(AbortSignal) }));
    expect(api(g).active()).toBeNull();
    expect(names(g)).toEqual(["b", "Ekip"]);
    expect(removed).toHaveBeenCalledTimes(1);
  });

  it("U19: async store: returned ids, or a re-read when save returns nothing", async () => {
    const store = memory();
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    g.search("a");
    expect((await api(g).save("A"))!.id).toBe("s1");
    expect(store.list).toHaveBeenCalledTimes(1);

    store.save.mockImplementationOnce(async () => {});
    store.list.mockImplementationOnce(async () => [{ id: 41 as unknown as string, name: "B", values: { search: "b" } }]);
    g.search("b");
    const b = await api(g).save("B");
    expect(store.list).toHaveBeenCalledTimes(2);
    expect(b!.id).toBe("41");
    expect(api(g).active()).toEqual({ id: "41", modified: false });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const saved = vi.fn();
    g.on("filtersave", saved);
    store.save.mockImplementationOnce(async () => {});
    g.search("c");
    expect(await api(g).save("C")).toBeNull();
    expect(saved).not.toHaveBeenCalled();
    expect(warn.mock.calls.some((c) => String(c[0]).includes("its list does not contain it"))).toBe(true);
  });

  it("U19: a store that replaces a record under a new id keeps it in effect", async () => {
    // no update endpoint: create the new record, then delete the old one; nothing is returned
    let data = [rec("1", "A", { search: "a" })];
    let n = 1;
    const store: SavedFiltersStore = {
      list: async () => data.slice(),
      save: async (f) => {
        data = [...data.filter((r) => r.id !== f.id), { id: String(++n), name: f.name, values: f.values }];
      },
      remove: async () => {},
    };
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    await api(g).apply("1");
    g.search("ab");
    expect(api(g).active()).toEqual({ id: "1", modified: true });
    expect((await api(g).rename("1", "B"))!.id).toBe("2");
    expect(api(g).active()).toEqual({ id: "2", modified: true });
    expect((await api(g).save("B", { id: "2" }))!.id).toBe("3");
    expect(api(g).active()).toEqual({ id: "3", modified: false });
    expect(names(g)).toEqual(["B"]);
  });

  it("U20: store calls run one after another", async () => {
    const store = memory();
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    g.search("a");
    const gate = deferred<SavedFilter>();
    store.save.mockImplementationOnce(() => gate.promise);
    const one = api(g).save("A");
    const two = api(g).save("B");
    await flush();
    expect(store.save).toHaveBeenCalledTimes(1);
    gate.resolve(rec("g", "A", { search: "a" }));
    await Promise.all([one, two]);
    expect(store.save).toHaveBeenCalledTimes(2);
    expect(names(g)).toEqual(["A", "B"]);

    const slow = deferred<SavedFilter[]>();
    store.list.mockClear();
    store.list.mockImplementationOnce(() => slow.promise).mockImplementationOnce(async () => [rec("n", "son")]);
    const r1 = api(g).refresh();
    const r2 = api(g).refresh();
    await flush();
    expect(store.list).toHaveBeenCalledTimes(1);
    slow.resolve([rec("o", "eski")]);
    await Promise.all([r1, r2]);
    expect(names(g)).toEqual(["son"]);
  });

  it("U21: destroy with pending store calls is silent", async () => {
    const error = vi.spyOn(console, "error");
    const pendingList = deferred<SavedFilter[]>();
    const pendingSave = deferred<SavedFilter>();
    let signal!: AbortSignal;
    const store = memory();
    const table = mkTable();
    const g = make({ use: [savedFilters({ store })] }, table);
    await flush();
    g.search("a");
    store.save.mockImplementationOnce((...args: unknown[]) => {
      signal = (args[1] as { signal: AbortSignal }).signal;
      return pendingSave.promise;
    });
    const events = vi.fn();
    g.on("filtersave", events);
    g.on("filtererror", events);
    const saving = api(g).save("A");
    const listing = api(g).refresh();
    await flush();
    const stale = api(g);
    g.destroy();
    expect(signal.aborted).toBe(true);
    pendingSave.reject(new Error("geç kaldı"));
    pendingList.resolve([]);
    expect(await saving).toBeNull();
    await listing;
    expect(await stale.apply("1")).toBe(false);
    expect(events).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(document.querySelector(".dg-saved, .dg-saved-trigger")).toBeNull();

    const slow = make({ use: [savedFilters({ store: { ...store, list: () => pendingList.promise } })] }, table);
    slow.destroy();
    const again = make({ use: [savedFilters({ store })] }, table);
    await flush();
    expect(document.querySelectorAll(".dg-saved-trigger")).toHaveLength(1);
    expect(trigger(again).hasAttribute("aria-busy")).toBe(false);
  });

  it("U22: which error texts reach the user", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const notify = vi.fn();
    let thrown: unknown;
    const g = make({
      host: { notify },
      use: [
        savedFilters({
          store: memory([rec("1", "a")]),
          prepare: () => {
            throw thrown;
          },
        }),
      ],
    });
    await flush();
    const generic = "İşlem tamamlanamadı. Yeniden deneyin.";
    for (const [e, text] of [
      [new Error("x"), "x"],
      ["düz metin", "düz metin"],
      [{ kind: "server", message: "sunucu" }, "sunucu"],
      [new TypeError("Failed to fetch"), generic],
      [new Error(""), generic],
    ] as const) {
      thrown = e;
      notify.mockClear();
      expect(await api(g).apply("1")).toBe(false);
      expect(notify).toHaveBeenCalledWith("error", text);
    }
    thrown = new DOMException("stop", "AbortError");
    notify.mockClear();
    error.mockClear();
    expect(await api(g).apply("1")).toBe(false);
    expect(notify).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("U23: trigger and list", async () => {
    const store = memory([rec("1", "Açık", { panel: { durum: "acik" } }), rec("ro", "Ekip", { panel: { durum: "iptal" } }, { readonly: true })]);
    const g = await client({ store });
    const t = trigger(g);
    const text = () => t.querySelector(".dg-btn-text")!.textContent!.trim();
    const name = () => t.getAttribute("aria-labelledby")!.split(" ").map((id) => document.getElementById(id)!.textContent!.trim()).filter(Boolean).join(" ");
    expect(name()).toBe("Kayıtlı filtreler 2");
    expect(t.getAttribute("aria-haspopup")).toBe("dialog");
    expect(t.getAttribute("aria-controls")).toBe(pane(g).id);

    t.click();
    expect(isOpen(g)).toBe(true);
    expect(pane(g).getAttribute("role")).toBe("dialog");
    expect(pane(g).getAttribute("aria-label")).toBe("Kayıtlı filtreler");
    expect(pane(g).getAttribute("data-view")).toBe("list");
    expect(rows(g).map((r) => r.getAttribute("data-id"))).toEqual(["1", "ro"]);
    expect(document.activeElement).toBe($(g, ".dg-saved-apply"));
    const ro = rows(g)[1]!;
    expect(ro.hasAttribute("data-readonly")).toBe(true);
    expect(ro.querySelector(".dg-saved-act")).toBeNull();
    expect(ro.querySelector(".dg-saved-lock")!.textContent).toContain("Salt okunur");
    expect(act(g, "save").getAttribute("aria-disabled")).toBe("true");
    const hint = $(g, ".dg-saved-hint");
    expect(act(g, "save").getAttribute("aria-describedby")).toBe(hint.id);
    expect(hint.textContent).toContain("Kaydedilecek filtre yok");
    act(g, "save").click();
    expect(pane(g).getAttribute("data-view")).toBe("list");

    $<HTMLButtonElement>(g, ".dg-saved-apply").click();
    await flush();
    expect(isOpen(g)).toBe(false);
    expect(document.activeElement).toBe(t);
    expect(text()).toBe("Açık");
    expect(name()).toBe("Açık");
    expect(t.hasAttribute("data-active")).toBe(true);
    expect(t.hasAttribute("data-modified")).toBe(false);
    expect(t.getAttribute("aria-description")).toBe("Kayıtlı filtreler: Açık");

    tick(true);
    expect(t.hasAttribute("data-modified")).toBe(true);
    expect(name()).toBe("Açık (değiştirildi)");
    t.click();
    expect($(g, ".dg-saved-apply").getAttribute("aria-current")).toBe("true");
    expect(rows(g)[0]!.hasAttribute("data-active")).toBe(true);
    expect($(g, ".dg-panel-item-meta").textContent).toBe("değiştirildi");
    expect($(g, ".dg-saved-hint")).toBeNull();
    expect(act(g, "update").textContent).toBe("“Açık” kaydını güncelle");
    act(g, "update").click();
    await flush();
    expect(isOpen(g)).toBe(false);
    expect(t.hasAttribute("data-modified")).toBe(false);
    expect(store.save).toHaveBeenCalledWith(expect.objectContaining({ id: "1", name: "Açık", values: { panel: { durum: "acik", eksi: "1" } } }), expect.anything());
  });

  it("U23: name form", async () => {
    const store = memory([rec("1", "Açık"), rec("ro", "Ekip", {}, { readonly: true })]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    g.search("kişi");
    trigger(g).click();
    act(g, "save").click();
    const input = () => $<HTMLInputElement>(g, ".dg-saved-name");
    const error = () => $(g, ".dg-saved-error").textContent;
    expect(pane(g).getAttribute("data-view")).toBe("form");
    expect($(g, "form").getAttribute("data-mode")).toBe("save");
    expect(document.activeElement).toBe(input());
    expect(input().value).toBe("");

    submit(g);
    expect(error()).toBe("Bir ad yazın.");
    expect(input().getAttribute("aria-invalid")).toBe("true");
    typeName(g, "ekip");
    expect(error()).toBe("");
    expect(input().hasAttribute("aria-invalid")).toBe(false);
    submit(g);
    expect(error()).toBe("“ekip” adı kullanılıyor.");

    typeName(g, "açık");
    submit(g);
    expect(error()).toContain("adında bir kayıt var");
    expect($(g, "form").hasAttribute("data-confirm")).toBe(true);
    expect($(g, "[type=submit]").textContent).toBe("Üzerine yaz");
    typeName(g, "açık ");
    expect($(g, "[type=submit]").textContent).toBe("Kaydet");
    expect(store.save).not.toHaveBeenCalled();

    press(input(), "Escape");
    expect(isOpen(g)).toBe(true);
    expect(pane(g).getAttribute("data-view")).toBe("list");
    expect(document.activeElement).toBe(act(g, "save"));
    act(g, "save").click();
    act(g, "cancel").click();
    expect(pane(g).getAttribute("data-view")).toBe("list");

    act(g, "save").click();
    typeName(g, "Açık");
    submit(g);
    const gate = deferred<SavedFilter>();
    store.save.mockImplementationOnce(() => gate.promise);
    submit(g);
    expect($(g, "form").getAttribute("aria-busy")).toBe("true");
    expect($<HTMLButtonElement>(g, "[type=submit]").disabled).toBe(true);
    expect(act(g, "cancel").disabled).toBe(true);
    expect($(g, "[type=submit] .dg-spin")).toBeTruthy();
    await flush();
    gate.resolve(rec("1", "Açık", { search: "kişi" }));
    await flush();
    expect(isOpen(g)).toBe(false);
    expect(document.activeElement).toBe(trigger(g));
    expect(trigger(g).querySelector(".dg-btn-text")!.textContent!.trim()).toBe("Açık");
    expect(store.save).toHaveBeenCalledTimes(1);
  });

  it("U23: rename, delete and keyboard", async () => {
    const confirm = vi.fn(async () => false);
    const notify = vi.fn();
    const store = memory([rec("1", "a"), rec("2", "b"), rec("3", "c")]);
    const g = make({ host: { confirm, notify }, use: [savedFilters({ store })] });
    await flush();
    trigger(g).click();
    const apply = () => rows(g).map((r) => r.querySelector<HTMLElement>(".dg-saved-apply")!);
    press(document.activeElement!, "ArrowDown");
    expect(document.activeElement).toBe(apply()[1]);
    press(document.activeElement!, "ArrowUp");
    press(document.activeElement!, "ArrowUp");
    expect(document.activeElement).toBe(apply()[2]);
    press(document.activeElement!, "Home");
    expect(document.activeElement).toBe(apply()[0]);
    press(document.activeElement!, "End");
    expect(document.activeElement).toBe(apply()[2]);

    rows(g)[1]!.querySelector<HTMLButtonElement>('[data-act="rename"]')!.click();
    const input = $<HTMLInputElement>(g, ".dg-saved-name");
    expect($(g, "form").getAttribute("data-mode")).toBe("rename");
    expect(input.value).toBe("b");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 1]);
    typeName(g, "a");
    submit(g);
    expect($(g, ".dg-saved-error").textContent).toBe("“a” adı kullanılıyor.");
    typeName(g, "bb");
    submit(g);
    await flush();
    expect(pane(g).getAttribute("data-view")).toBe("list");
    expect(document.activeElement).toBe(rows(g)[1]!.querySelector('[data-act="rename"]'));
    expect(notify).toHaveBeenLastCalledWith("success", "Yeni ad: bb");

    rows(g)[0]!.querySelector<HTMLButtonElement>('[data-act="remove"]')!.click();
    expect(isOpen(g)).toBe(false);
    await flush();
    expect(confirm).toHaveBeenCalledWith("“a” kayıtlı filtresi silinsin mi?", { tone: "danger", confirmLabel: "Sil" });
    expect(document.activeElement).toBe(trigger(g));
    expect(store.remove).not.toHaveBeenCalled();
    confirm.mockResolvedValueOnce(true);
    trigger(g).click();
    rows(g)[0]!.querySelector<HTMLButtonElement>('[data-act="remove"]')!.click();
    await flush();
    expect(names(g)).toEqual(["bb", "c"]);
    expect(trigger(g).querySelector(".dg-btn-badge")!.textContent).toBe("2");

    trigger(g).click();
    press(document.activeElement!, "Escape");
    expect(isOpen(g)).toBe(false);
    expect(document.activeElement).toBe(trigger(g));
    trigger(g).click();
    act(g, "save").focus();
    press(act(g, "save"), "Tab");
    expect(isOpen(g)).toBe(false);
    expect(document.activeElement).toBe(trigger(g));
    api(g).open();
    press(document.activeElement!, "Tab", { shiftKey: true });
    expect(isOpen(g)).toBe(false);

    // a redraw keeps the focused control
    api(g).open();
    rows(g)[1]!.querySelector<HTMLElement>('[data-act="remove"]')!.focus();
    await g.load();
    expect(document.activeElement).toBe(rows(g)[1]!.querySelector('[data-act="remove"]'));
    api(g).close();
    expect(isOpen(g)).toBe(false);
  });

  it("U23: loading, list error with retry, store errors", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const notify = vi.fn();
    const store = memory([rec("1", "a")]);
    const gate = deferred<SavedFilter[]>();
    store.list.mockImplementationOnce(() => gate.promise);
    const g = make({ host: { notify, confirm: async () => true }, use: [savedFilters({ store })] });
    const errors = vi.fn();
    g.on("filtererror", errors);
    await flush();
    expect(trigger(g).getAttribute("aria-busy")).toBe("true");
    trigger(g).click();
    expect($(g, ".dg-saved-status[role=status]").textContent).toContain("Yükleniyor");
    expect($(g, ".dg-spin")).toBeTruthy();
    expect(act(g, "save").getAttribute("aria-disabled")).toBe("true");
    expect(document.activeElement).toBe(act(g, "save"));
    gate.reject(new Error("kapalı"));
    await flush();
    expect(trigger(g).hasAttribute("aria-busy")).toBe(false);
    expect($(g, ".dg-saved-error[role=alert]").textContent).toContain("Kayıtlı filtreler yüklenemedi.");
    expect(trigger(g).querySelector(".dg-btn-badge")!.textContent).toBe("");
    expect(act(g, "save").getAttribute("aria-disabled")).toBe("true");
    expect(errors.mock.calls[0]![0]).toMatchObject({ op: "list" });
    expect(notify).not.toHaveBeenCalled();
    act(g, "retry").click();
    await flush();
    expect(rows(g)).toHaveLength(1);

    g.search("kişi");
    store.save.mockRejectedValueOnce(new Error("Sunucu kaydı reddetti."));
    act(g, "save").click();
    typeName(g, "yeni");
    submit(g);
    await flush();
    expect(isOpen(g)).toBe(true);
    expect(pane(g).getAttribute("data-view")).toBe("form");
    expect($(g, ".dg-saved-error").textContent).toBe("Sunucu kaydı reddetti.");
    expect(document.activeElement).toBe($(g, ".dg-saved-name"));
    expect($<HTMLButtonElement>(g, "[type=submit]").disabled).toBe(false);
    expect(notify).not.toHaveBeenCalled();

    // the panel was closed while saving: the error goes to notify
    store.save.mockRejectedValueOnce(new Error("yine"));
    submit(g);
    api(g).close();
    await flush();
    expect(notify).toHaveBeenLastCalledWith("error", "yine");

    store.remove.mockRejectedValueOnce(new Error("silinemedi"));
    trigger(g).click();
    act(g, "remove").click();
    await flush();
    expect(notify).toHaveBeenLastCalledWith("error", "silinemedi");
    expect(names(g)).toEqual(["a"]);
  });

  it("U24: the module adds no data request at startup", async () => {
    form();
    const s = server();
    const store = memory([rec("1", "a", { panel: { durum: "acik" } })]);
    make({ use: [s.source, filterPanel({ fields: { durum: "#f-durum" } }), savedFilters({ store })] });
    await flush();
    expect(s.bodies).toHaveLength(1);
    expect(store.list).toHaveBeenCalledTimes(1);
  });

  it("U25: batch() holds client-side filter recomputes", async () => {
    const g = make({ use: [arraySource(people)] });
    await flush();
    const spy = loads(g);
    g.batch(() => g.filters({ durum: "iptal" }));
    expect(spy).not.toHaveBeenCalled();
    await g.load();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(g.viewRows().every((r) => r.durum === "iptal")).toBe(true);
    expect(g.status().filtered).toBe(8);
  });

  it("U26: a thenable without catch works as a store answer", async () => {
    const store: SavedFiltersStore = {
      list: () => ({ then: (ok: (v: SavedFilter[]) => void) => ok([rec("1", "a")]) }) as PromiseLike<SavedFilter[]>,
      save: () => {},
      remove: () => {},
    };
    const g = make({ use: [savedFilters({ store })] });
    const errors = vi.fn();
    g.on("filtererror", errors);
    await flush();
    expect(names(g)).toEqual(["a"]);
    expect(errors).not.toHaveBeenCalled();
  });

  it("U27: include decides about sort and search", async () => {
    const store = memory();
    const g = make({ use: [savedFilters({ store, include: ["search", "sort"] })] });
    await flush();
    g.search("kişi");
    g.sort([["tutar", "desc"]]);
    const a = (await api(g).save("A"))!;
    expect(a.values).toEqual({ search: "kişi", sort: [{ key: "tutar", dir: "desc" }] });
    g.sort([["ad", "asc"]]);
    expect(api(g).active()).toEqual({ id: a.id, modified: true });
    await api(g).apply(a.id);
    expect(g.sort()).toEqual([{ key: "tutar", dir: "desc" }]);
    // unknown and unsortable keys are dropped; nothing valid left keeps the current sort
    store.list.mockResolvedValueOnce([rec("x", "x", { sort: [{ key: "yok", dir: "asc" }, { key: "ad", dir: "asc" }] }), rec("y", "y", { sort: [{ key: "yok", dir: "asc" }] })]);
    await api(g).refresh();
    await api(g).apply("x");
    expect(g.sort()).toEqual([{ key: "ad", dir: "asc" }]);
    await api(g).apply("y");
    expect(g.sort()).toEqual([{ key: "ad", dir: "asc" }]);

    const none = make({ use: [savedFilters({ store: memory([rec("1", "a", { search: "kayıtta", filters: { durum: "acik" } })]), include: [] })] });
    await flush();
    none.search("duruyor");
    none.filters({ durum: "iptal" });
    expect((await api(none).save("B"))!.values).toEqual({ filters: { durum: "iptal" } });
    await api(none).apply("1");
    expect(none.search()).toBe("duruyor");
    expect(none.filters()).toEqual({ durum: "acik" });
  });

  it("U28: panel values without filterPanel are skipped with one warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = memory([rec("1", "a", { panel: { durum: "acik" }, filters: { durum: "iptal" }, search: "kişi" })]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    await api(g).apply("1");
    await api(g).apply("1");
    expect(g.filters()).toEqual({ durum: "iptal" });
    expect(g.search()).toBe("kişi");
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("filterPanel is not attached"))).toHaveLength(1);
  });

  it("U29: an empty / not-empty column filter is saved, cleared and compared", async () => {
    expect(jsonSafe({ op: "empty", value: undefined })).toBe(true);
    for (const v of [undefined, [undefined], { a: [undefined] }]) expect(jsonSafe(v)).toBe(false);
    const sig = (filters: Record<string, unknown>) => filterSignature({ filters }, {}, { search: false, sort: false });
    expect(sig({ ad: { op: "empty", value: undefined } })).toBe(sig({ ad: { op: "empty" } }));

    const store = memory([rec("1", "diğer", { filters: { durum: "acik" } })]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    // what the column filter form writes for these operators
    g.filters({ ad: { op: "empty", value: undefined } });
    const a = (await api(g).save("Boş adlar"))!;
    expect(a.values.filters).toEqual({ ad: { op: "empty" } });
    expect(api(g).active()).toEqual({ id: a.id, modified: false });
    await api(g).apply("1");
    expect(g.filters()).toEqual({ durum: "acik" });
    g.filters({ durum: null, ad: { op: "notEmpty", value: undefined } });
    await api(g).apply(a.id);
    expect(g.filters()).toEqual({ ad: { op: "empty" } });
    expect(api(g).active()).toEqual({ id: a.id, modified: false });
  });

  it("U30: save() holds the filters as they were at the call, however late the store queue gets to it", async () => {
    const store = memory([rec("1", "A", { search: "eski" }), rec("2", "B", { search: "b" })]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    const slow = deferred<SavedFilter[]>();
    store.list.mockImplementationOnce(() => slow.promise);
    void api(g).refresh();
    g.search("a");
    const update = api(g).save("A", { id: "1" });
    g.search("");
    const nothingYet = api(g).save("boş");
    await api(g).apply("2");
    slow.resolve([rec("1", "A", { search: "eski" }), rec("2", "B", { search: "b" })]);
    expect((await update)!.values).toEqual({ search: "a" });
    expect(await nothingYet).toBeNull();
    expect(store.save).toHaveBeenCalledTimes(1);
    expect(api(g).active()).toEqual({ id: "2", modified: false });
  });

  it("U31: parts of the wrong shape are dropped; the record stays usable and removable", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = [
      { panel: "abc", search: "p" },
      { search: 5, filters: { durum: "acik" } },
      { sort: [null], search: "s" },
      { filters: ["x"], sort: "ad" },
      "metin",
    ];
    const store = memory(bad.map((values, i) => rec(String(i), `bozuk ${i}`, values as unknown as SavedFilter["values"])));
    form();
    const g = make({ use: [arraySource(people), clientPanel(), savedFilters({ store, include: ["search", "sort"] })] });
    const errors = vi.fn();
    g.on("filtererror", errors);
    await flush();
    expect(api(g).list().map((r) => r.values)).toEqual([{ search: "p" }, { filters: { durum: "acik" } }, { search: "s" }, {}, {}]);
    for (const r of api(g).list()) expect(await api(g).apply(r.id)).toBe(true);
    expect(errors).not.toHaveBeenCalled();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('holds "search" of the wrong type'))).toBe(true);
    expect(await api(g).remove("1")).toBe(true);
    expect(api(g).list()).toHaveLength(4);
  });

  it("U32: a load leaves an unchanged panel alone; a changed one keeps the focused control", async () => {
    const g = make({ use: [savedFilters({ store: memory([rec("1", "a"), rec("2", "b")]) })] });
    await flush();
    trigger(g).click();
    const button = () => rows(g)[1]!.querySelector<HTMLButtonElement>('[data-act="remove"]')!;
    const before = button();
    before.focus();
    await g.load();
    expect(button()).toBe(before);
    expect(document.activeElement).toBe(before);
    g.search("kişi"); // the save button becomes available: the list is drawn again
    await flush();
    expect(button()).not.toBe(before);
    expect(document.activeElement).toBe(button());
  });

  it("U33: an unchanged name longer than the limit is kept as stored", async () => {
    const long = `${"Uzun ad ".repeat(9)}sonu`;
    expect(long.length).toBeGreaterThan(60);
    const store = memory([rec("1", long)]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    g.search("yeni");
    expect((await api(g).save(long, { id: "1" }))!.name).toBe(long);
    expect((await api(g).rename("1", long))!.name).toBe(long);
    trigger(g).click();
    act(g, "rename").click();
    submit(g);
    await flush();
    expect(names(g)).toEqual([long]);
    expect(store.save).toHaveBeenCalledTimes(3);
    // an actual edit, even past the limit only, is a new name
    act(g, "rename").click();
    typeName(g, long.slice(0, -5));
    submit(g);
    await flush();
    expect(names(g)).toEqual([long.slice(0, 60).trim()]);
  });

  it("U34: the empty state of the controls does not depend on the use order", async () => {
    for (const order of [["panel", "saved", "source"], ["saved", "panel", "source"]] as const) {
      form();
      const s = server();
      const parts = { panel: filterPanel({ fields: { durum: "#f-durum", eksi: "#f-eksi" } }), saved: savedFilters(), source: s.source };
      const g = make({ use: order.map((k) => parts[k]) });
      await flush();
      expect(await api(g).save("boş"), order.join()).toBeNull();
      g.destroy();
      document.body.innerHTML = "";
    }
  });

  it("U34: values restored by urlSync or stateSave are not taken as the empty state", async () => {
    history.replaceState(null, "", "/?f.durum=acik");
    localStorage.setItem("dg:1:geri:/", JSON.stringify({ v: 1, t: Date.now(), fp: [], core: {}, modules: { filterPanel: { eksi: "1" } } }));
    form();
    const s = server();
    const store = memory([rec("boş", "boş", { panel: {} })]);
    const g = make({
      name: "geri",
      use: [s.source, urlSync(), stateSave({ include: ["filters"] }), savedFilters({ store }), filterPanel({ fields: { durum: "#f-durum", eksi: "#f-eksi" } })],
    });
    await flush();
    expect([durum().value, eksi().checked]).toEqual(["acik", true]);
    expect(await api(g).apply("boş")).toBe(true);
    expect([durum().value, eksi().checked]).toEqual(["", false]);
  });

  it("U35: search() replaces text still waiting for the debounce; typing keeps its text", async () => {
    const store = memory([rec("1", "kayıt", { search: "kayıt" }), rec("2", "aramasız", { filters: { durum: "acik" } })]);
    const g = make({ search: { minLength: 3, delay: 200 }, use: [savedFilters({ store })] });
    await flush();
    vi.useFakeTimers();
    const box = g.root.querySelector<HTMLInputElement>(".dg-search input")!;
    const type = (v: string) => {
      box.value = v;
      box.dispatchEvent(new Event("input", { bubbles: true }));
    };
    const wait = () => vi.advanceTimersByTimeAsync(250);
    const searched = vi.fn();
    g.on("search", (d) => searched((d as { search: string }).search));

    type("yazılan");
    g.search("koddan");
    await wait();
    expect([g.search(), box.value]).toEqual(["koddan", "koddan"]);
    // the same value as the current search still replaces the typed text
    type("yazılan");
    g.search("koddan");
    await wait();
    expect([g.search(), box.value]).toEqual(["koddan", "koddan"]);
    expect(searched.mock.calls).toEqual([["koddan"]]);

    // the debounce's own call keeps the box below minLength
    type("ab");
    await wait();
    expect([g.search(), box.value]).toEqual(["", "ab"]);
    type("abc");
    await wait();
    expect(g.search()).toBe("abc");
    // Enter, Escape and clear as before
    type("de");
    press(box, "Enter");
    expect([g.search(), box.value]).toEqual(["de", "de"]);
    press(box, "Escape");
    expect([g.search(), box.value]).toEqual(["", ""]);
    type("temizle");
    g.root.querySelector<HTMLButtonElement>(".dg-search-clear")!.click();
    await wait();
    expect([g.search(), box.value]).toEqual(["", ""]);

    // applying a record while typing: one load, the record's search wins
    const spy = loads(g);
    type("yazılan");
    await api(g).apply("1");
    await wait();
    expect([g.search(), box.value]).toEqual(["kayıt", "kayıt"]);
    expect(spy).toHaveBeenCalledTimes(1);
    g.search("");
    spy.mockClear();
    type("yazılan");
    await api(g).apply("2");
    await wait();
    expect([g.search(), box.value]).toEqual(["", ""]);
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it("U36: renaming a record that left the list says so; a cancelled save stays silent", async () => {
    const store = memory([rec("1", "a")]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    trigger(g).click();
    act(g, "rename").click();
    const off = g.on("beforeFilterSave", (d) => d.cancel());
    typeName(g, "b");
    submit(g);
    await flush();
    expect($(g, ".dg-saved-error").textContent).toBe("");
    off();
    store.list.mockResolvedValueOnce([]);
    await api(g).refresh();
    submit(g);
    await flush();
    expect($(g, ".dg-saved-error").textContent).toBe("İşlem tamamlanamadı. Yeniden deneyin.");
    expect($(g, "form").hasAttribute("aria-busy")).toBe(false);
    expect(store.save).not.toHaveBeenCalled();
  });

  it('U37: a record holding null for an empty control keeps the control\'s own empty value', async () => {
    const d = document.createElement("div");
    d.innerHTML = `<input type="radio" name="tip" value="" checked><input type="radio" name="tip" value="a">`;
    document.body.append(d);
    const radios = d.querySelectorAll("input");
    const s = server();
    const store = memory([rec("1", "hepsi", { panel: { tip: null } }), rec("2", "a", { panel: { tip: "a" } })]);
    const g = make({ use: [s.source, filterPanel({ fields: { tip: "input[name=tip]" } }), savedFilters({ store })] });
    await flush();
    await api(g).apply("2");
    expect(radios[1]!.checked).toBe(true);
    await api(g).apply("1");
    expect(radios[0]!.checked).toBe(true);
    expect(s.bodies.at(-1)!.tip).toBe("");
  });

  it("U38: applying on a fetchAll source does not download the rows again", async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ data: people }), { headers: { "content-type": "application/json" } }));
    const store = memory([rec("1", "a", { search: "Kişi 7" })]);
    const g = make({ host: { fetch: fetch as unknown as typeof globalThis.fetch }, use: [fetchAll({ url: "/rows" }), savedFilters({ store })] });
    await flush();
    expect(await api(g).apply("1")).toBe(true);
    await flush();
    expect(g.status().filtered).toBeLessThan(people.length);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("U39: save() with the id of a read-only record writes nothing", async () => {
    const store = memory([rec("ro", "Ekip", { search: "e" }, { readonly: true })]);
    const g = make({ use: [savedFilters({ store })] });
    await flush();
    g.search("x");
    expect(await api(g).save("Ekip", { id: "ro" })).toBeNull();
    expect(await api(g).save("Başka", { id: "ro" })).toBeNull();
    expect(store.save).not.toHaveBeenCalled();
  });
});
