import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Datagrid, arraySource, column, serverSide, yajra } from "../../src/index";
import type { ColumnDef, Row } from "../../src/index";
import { flashChanges, type FlashChangesApi, type FlashChangesOptions } from "../../src/modules/flash-changes";
import { lazyColumns } from "../../src/modules/lazy-columns";
import { parsePhp } from "../fixtures/server/emulator";

const grids: Datagrid[] = [];
const mkTable = () => document.body.appendChild(document.createElement("table"));
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const cols = (): ColumnDef[] => [column.text("ad"), column.number("sayi"), column.text("not")];
const rows = (patch: Record<number, Row> = {}): Row[] =>
  [1, 2, 3].map((id) => ({ id, ad: `Kayıt ${id}`, sayi: id * 10, not: "", ...patch[id] }));

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.restoreAllMocks();
});

async function local(opts: FlashChangesOptions = {}, o: Partial<ConstructorParameters<typeof Datagrid>[1]> = {}) {
  const g = new Datagrid(mkTable(), { label: "test", columns: cols(), use: [arraySource(rows()), flashChanges(opts)], ...o });
  grids.push(g);
  await tick();
  return g;
}
const api = (g: Datagrid) => (g as unknown as { flashChanges: FlashChangesApi }).flashChanges;
/** marked cells as "rowKey:column", marked rows as "rowKey" */
const marks = (g: Datagrid) =>
  Array.from(g.table.querySelectorAll("[data-dg-flash]"), (el) =>
    el.tagName === "TR" ? el.getAttribute("data-key")! : `${el.parentElement!.getAttribute("data-key")}:${el.getAttribute("data-key")}`,
  );
const cell = (g: Datagrid, key: number, col: string) => g.table.querySelector(`tbody tr[data-key="${key}"] td[data-key="${col}"]`)!;

/** yajra server whose numbers grow with every request */
async function remote(extra: ColumnDef[] = [], mods: any[] = []) {
  let n = 0;
  const fetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
    const p = parsePhp(String(init?.body ?? ""));
    n++;
    const data = [1, 2, 3].map((id) => ({ id, ad: "x", sayi: n * 100 + id, ...(p.lazy ? { ek: "dolu" } : {}) }));
    const body = { draw: Number(p.draw), recordsTotal: 60, recordsFiltered: 60, data };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  const g = new Datagrid(mkTable(), {
    label: "test",
    pageSize: 3,
    columns: [column.text("ad"), column.number("sayi"), ...extra],
    use: [serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch }), flashChanges(), ...mods],
  });
  grids.push(g);
  await tick(10);
  return g;
}

describe("flashChanges: detection", () => {
  it("marks the changed cell of a reloaded view and removes the mark after `duration`", async () => {
    const g = await local();
    expect(marks(g)).toEqual([]);
    g.setData(rows({ 2: { sayi: 21 } }));
    expect(marks(g)).toEqual(["2:sayi"]);
    await tick(1599);
    expect(marks(g)).toEqual(["2:sayi"]);
    await tick(1);
    expect(marks(g)).toEqual([]);
    expect(g.module(flashChanges)).toBe(api(g));
  });

  it("custom duration drives the timer and the animation", async () => {
    const g = await local({ duration: 500 });
    expect((g.root as HTMLElement).style.getPropertyValue("--dg-_flash-dur")).toBe("500ms");
    g.setData(rows({ 1: { ad: "yeni" } }));
    await tick(500);
    expect(marks(g)).toEqual([]);
  });

  it("server: a plain reload flashes; first load, page, sort, search and filters do not", async () => {
    const g = await remote();
    expect(marks(g)).toEqual([]);
    const step = async (fn: () => unknown) => {
      fn();
      await tick(500);
      return marks(g);
    };
    const all = ["1:sayi", "2:sayi", "3:sayi"];
    expect(await step(() => g.reload({ keepPage: true, silent: true }))).toEqual(all);
    expect(await step(() => g.page(2))).toEqual([]);
    expect(await step(() => g.reload({ keepPage: true }))).toEqual(all);
    expect(await step(() => g.sort([["ad", "asc"]]))).toEqual([]);
    expect(await step(() => g.search("a"))).toEqual([]);
    expect(await step(() => g.filters({ durum: "acik" }))).toEqual([]);
    expect(await step(() => g.pageSize(10))).toEqual([]);
    expect(await step(() => g.reload())).toEqual(all);
  });

  it("null, empty string and undefined are equal; 0, false and NaN are values", async () => {
    const g = await local();
    g.setData(rows({ 1: { not: null }, 2: { not: undefined } }));
    expect(marks(g)).toEqual([]);
    g.setData(rows({ 1: { not: 0 }, 2: { not: false }, 3: { not: NaN } }));
    expect(marks(g)).toEqual(["1:not", "2:not", "3:not"]);
    g.setData(rows({ 1: { not: 0 }, 2: { not: false }, 3: { not: NaN } }));
    expect(marks(g)).toEqual([]);
    g.setData(rows({ 1: { not: "0" }, 2: { not: false }, 3: { not: NaN } }));
    expect(marks(g)).toEqual(["1:not"]);
  });

  it("objects compare by their JSON; an unreadable one counts as unchanged", async () => {
    const g = await local();
    g.setData(rows({ 1: { not: { a: [1] } } }));
    g.setData(rows({ 1: { not: { a: [1] } } }));
    expect(marks(g)).toEqual([]);
    g.setData(rows({ 1: { not: { a: [2] } } }));
    expect(marks(g)).toEqual(["1:not"]);
    const loop: Row = {};
    loop.self = loop;
    g.setData(rows({ 1: { not: loop } }));
    expect(marks(g)).toEqual([]);
  });

  it("an object edited in place is still compared with its old content", async () => {
    const g = await local();
    const shared = { n: 1 };
    g.setData(rows({ 1: { not: shared } }));
    shared.n = 2;
    g.setData(rows({ 1: { not: shared } }));
    expect(marks(g)).toEqual(["1:not"]);
  });

  it("watches the stored value and a `sub` path, skips control columns, honours `columns`", async () => {
    const columns = [column.index(), column.text("ad", { sub: "alt" }), column.number("sayi")];
    const g = await local({}, { columns });
    g.setData(rows({ 1: { alt: "v1" } }));
    expect(marks(g)).toEqual(["1:ad"]);
    g.setData(rows({ 1: { alt: "v2" } }).reverse());
    expect(marks(g)).toEqual(["1:ad"]); // the running number moved with the row: not watched

    const only = await local({ columns: ["sayi", "yok"] });
    only.setData(rows({ 1: { ad: "yeni", sayi: 11 } }));
    expect(marks(only)).toEqual(["1:sayi"]);
  });

  it("unknown `columns` key warns", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await local({ columns: ["bilinmeyen"] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("DG004"));
  });

  it("new rows are marked only with `newRows`", async () => {
    const extra = [...rows(), { id: 4, ad: "Yeni", sayi: 40, not: "" }];
    const plain = await local();
    plain.setData(extra);
    expect(marks(plain)).toEqual([]);
    const g = await local({ newRows: true });
    g.setData(extra);
    expect(marks(g)).toEqual(["4"]);
    await tick(1600);
    expect(marks(g)).toEqual([]);
  });

  it("showing a lazy column does not flash; the next plain reload does", async () => {
    const g = await remote([column.text("ek", { lazy: true, visible: false })], [lazyColumns()]);
    await g.reload({ keepPage: true });
    expect(marks(g)).toContain("1:sayi");
    await tick(2000);
    g.setColumnVisible("ek", true);
    await tick(500);
    expect(cell(g, 1, "ek").textContent).toBe("dolu");
    expect(marks(g)).toEqual([]);
    await g.reload({ keepPage: true });
    expect(marks(g)).toEqual(["1:sayi", "2:sayi", "3:sayi"]);
  });
});

describe("flashChanges: timers", () => {
  it("a second reload keeps its own marks for the full duration", async () => {
    const g = await local();
    g.setData(rows({ 1: { sayi: 11 } }));
    await tick(1000);
    g.setData(rows({ 1: { sayi: 11 }, 2: { sayi: 21 } }));
    expect(marks(g)).toEqual(["2:sayi"]);
    await tick(1599); // well past the first timer
    expect(marks(g)).toEqual(["2:sayi"]);
    await tick(1);
    expect(marks(g)).toEqual([]);
  });

  it("flash(): cells or the whole row, each with its own full duration", async () => {
    const g = await local();
    g.setData(rows({ 1: { sayi: 11 } }));
    await tick(1000);
    api(g).flash("1", ["sayi", "ad"]);
    api(g).flash("3");
    api(g).flash("99");
    expect(marks(g)).toEqual(["1:ad", "1:sayi", "3"]);
    await tick(1599); // the reload's timer is long gone
    expect(marks(g)).toEqual(["1:ad", "1:sayi", "3"]);
    await tick(1);
    expect(marks(g)).toEqual([]);
  });

  it("after refreshRow + flash() the next reload compares with what is on screen", async () => {
    const g = await local();
    g.refreshRow("1", { id: 1, ad: "Kayıt 1", sayi: 99, not: "" });
    api(g).flash("1", ["sayi"]);
    expect(marks(g)).toEqual(["1:sayi"]);
    g.setData(rows({ 1: { sayi: 99 } }));
    expect(marks(g)).toEqual([]);
  });

  it("destroy removes marks and timers, also on adopted host rows", async () => {
    document.body.innerHTML = `<table><thead><tr><th>Ad</th></tr></thead><tbody><tr id="r1"><td>a</td></tr></tbody></table>`;
    const table = document.querySelector("table")!;
    const g = new Datagrid(table, { label: "test", use: [flashChanges()] });
    await tick(10);
    const host = table.tBodies[0]!.rows[0]!;
    api(g).flash(host.getAttribute("data-key")!);
    expect(host.hasAttribute("data-dg-flash")).toBe(true);
    const before = vi.getTimerCount();
    g.destroy();
    expect(host.hasAttribute("data-dg-flash")).toBe(false);
    expect(vi.getTimerCount()).toBeLessThan(before);
  });
});

describe("flashChanges: announcement and permission", () => {
  const spoken = async (g: Datagrid) => {
    await tick(40);
    return g.root.querySelector(".dg-live")!.textContent;
  };

  it("silent by default; `announce` sums the changed cells", async () => {
    const quiet = await local();
    quiet.setData(rows({ 1: { sayi: 11 } }));
    expect(await spoken(quiet)).toBe("");
    const g = await local({ announce: true });
    g.setData(rows({ 1: { sayi: 11 }, 2: { ad: "yeni" } }));
    expect(await spoken(g)).toBe("2 hücre güncellendi");
  });

  it("messages and locale", async () => {
    const en = await local({ announce: true }, { locale: "en" });
    en.setData(rows({ 1: { sayi: 11 } }));
    expect(await spoken(en)).toBe("1 cell updated");
    const own = await local({ announce: true, messages: { updated: (n) => `+${n}` } });
    own.setData(rows({ 1: { sayi: 11 } }));
    expect(await spoken(own)).toBe("+1");
  });

  it("`can: false` marks nothing", async () => {
    const g = await local({ can: false });
    g.setData(rows({ 1: { sayi: 11 } }));
    api(g).flash("1");
    expect(marks(g)).toEqual([]);
  });
});
