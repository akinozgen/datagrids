import { afterEach, describe, expect, it, vi } from "vitest";
import { Datagrid, arraySource, column, customSource, serverSide, yajra } from "../../src/index";
import type { ColumnDef, Row } from "../../src/index";
import { selection, type SelectionApi, type SelectionOptions } from "../../src/modules/selection";
import { copyRows, copyRowsToClipboard, rowsToHtml, rowsToTsv, type CopyRowsOptions } from "../../src/modules/copy-rows";

const flush = async (n = 6) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};

const grids: Datagrid[] = [];
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  document.documentElement.lang = "tr";
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "isSecureContext");
  Reflect.deleteProperty(navigator, "clipboard");
});

const readBlob = (b: Blob) =>
  new Promise<string>((ok) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.readAsText(b);
  });

/** Secure-context clipboard fake that records both flavours. */
function clipboard(refuse = false) {
  const got: { text?: string; html?: string } = {};
  class Item {
    constructor(readonly data: Record<string, Promise<Blob>>) {}
  }
  const write = vi.fn(async ([item]: Item[]) => {
    if (refuse) throw new Error("NotAllowedError");
    // a browser reads every flavour, so a failed one rejects the whole write
    const [text, html] = await Promise.all([item!.data["text/plain"]!, item!.data["text/html"]!]);
    got.text = await readBlob(text);
    got.html = await readBlob(html);
  });
  vi.stubGlobal("ClipboardItem", Item);
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: true });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write, writeText: vi.fn() } });
  return { got, write };
}

interface Setup {
  columns?: ColumnDef[];
  source?: ReturnType<typeof arraySource> | ReturnType<typeof customSource> | ReturnType<typeof serverSide>;
  data?: Row[];
  copy?: CopyRowsOptions;
  pageSize?: number;
  selection?: SelectionOptions;
  /** false → the host has no notify adapter */
  notify?: boolean;
}

const people = (n: number): Row[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, ad: `Kişi ${i + 1}` }));

async function make(o: Setup = {}) {
  document.body.innerHTML = "<table></table>";
  const notify = vi.fn();
  const g = new Datagrid(document.querySelector("table")!, {
    label: "Kopya",
    pageSize: o.pageSize ?? 5,
    host: o.notify === false ? {} : { notify },
    columns: [column.select(), ...(o.columns ?? [column.text("ad", { title: "Ad" })])],
    use: [o.source ?? arraySource(o.data ?? people(12)), selection(o.selection ?? { bulk: { actions: [copyRows(o.copy)] } })],
  });
  grids.push(g);
  const events: Array<{ type: string; detail: any }> = [];
  for (const type of ["copy", "copyerror"]) g.on(type, (detail) => events.push({ type, detail }));
  await flush();
  const sel = g.module(selection) as SelectionApi;
  const button = () => g.root.querySelector<HTMLButtonElement>('.dg-bulk-actions [data-action="copy"]')!;
  const copy = async () => {
    button().click();
    await flush();
  };
  return { g, sel, notify, events, button, copy };
}

const lines = (text: string | undefined) => (text ?? "").split("\r\n");

const typed: ColumnDef[] = [
  column.text("ad", { title: "Ad" }),
  column.text("no", { title: "No" }),
  column.number("fark", { title: "Fark" }),
  column.money("tutar", { title: "Tutar" }),
  column.date("tarih", { title: "Tarih", source: "local", time: true }),
  column.boolean("aktif", { title: "Aktif" }),
  column.text("gizli", { title: "Gizli", visible: false }),
  column.text("ic", { title: "İç", exportable: false }),
];

describe("copyRows() TSV", () => {
  it("copies titles and typed values; newlines and tabs stay inside one cell; CRLF between rows", async () => {
    const clip = clipboard();
    const data: Row[] = [
      { id: 1, ad: "Jill\tValentine\r\nR.P.D.", no: "00123", fark: -5, tutar: 12450.5, tarih: "2026-09-01 10:30:00", aktif: true, gizli: "g", ic: "i" },
      { id: 2, ad: "", no: null, fark: 0, tutar: 0, tarih: undefined, aktif: false },
      { id: 3, ad: undefined, no: "", fark: Number.NaN, tutar: null, tarih: "", aktif: "" },
    ];
    const { sel, copy } = await make({ columns: typed, data });
    sel.select(["1", "2", "3"]);
    await copy();
    expect(clip.got.text).toBe(
      [
        "Ad\tNo\tFark\tTutar\tTarih\tAktif",
        "Jill Valentine R.P.D.\t00123\t-5\t12450,50\t01.09.2026 10:30\tEvet",
        "\t\t0\t0,00\t\tHayır",
        "\t\t\t\t\t",
      ].join("\r\n"),
    );
  });

  it("prefixes formula-looking text with ' but leaves negative numbers alone", async () => {
    const clip = clipboard();
    const data: Row[] = ["=1+1", "+90 555", "-komut", "@SUM(A1)", "\n=HYPERLINK(1)", "  =2", "\t@x", "a=b"].map((ad, i) => ({ id: i + 1, ad, fark: -5 }));
    const { sel, copy } = await make({ columns: [column.text("ad", { title: "=Ad" }), column.number("fark", { title: "Fark" })], data, pageSize: 20 });
    sel.select(data.map((r) => String(r.id)));
    await copy();
    expect(lines(clip.got.text)).toEqual(["'=Ad\tFark", "'=1+1\t-5", "'+90 555\t-5", "'-komut\t-5", "'@SUM(A1)\t-5", "'=HYPERLINK(1)\t-5", "'=2\t-5", "'@x\t-5", "a=b\t-5"]);
    expect(clip.got.html).toContain(`>'=HYPERLINK(1)</td>`);
    expect(clip.got.html).toContain("<td>-5</td>");
    expect(clip.got.html).toContain("<th>'=Ad</th>");
  });

  it("header: false drops the title line in both flavours; English formatting on an en page", async () => {
    document.documentElement.lang = "en";
    const clip = clipboard();
    const data = [{ id: 1, tutar: 1234.5, tarih: "2026-09-01", aktif: "1" }];
    const columns = [column.money("tutar"), column.date("tarih", { source: "local" }), { key: "aktif", exportType: "boolean" } as ColumnDef];
    const { sel, copy, button, notify } = await make({ columns, data, copy: { header: false } });
    expect(button().textContent).toBe("Copy");
    sel.select("1");
    await copy();
    expect(clip.got.text).toBe("1234.50\t2026-09-01\tYes");
    expect(clip.got.html).not.toContain("<thead>");
    expect(notify).toHaveBeenLastCalledWith("success", "1 rows copied");
  });

  it("builds from a sheet without a grid", () => {
    const f = { header: true, decimal: ",", locale: "tr", yes: "Evet", no: "Hayır" };
    const sheet = { columns: [{ key: "n", title: "N", type: "number" as const }], rows: [[1.25], [null]] };
    expect(rowsToTsv(sheet, f)).toBe("N\r\n1,25\r\n");
    expect(rowsToHtml(sheet, f)).toBe("<table><thead><tr><th>N</th></tr></thead><tbody><tr><td>1,25</td></tr><tr><td></td></tr></tbody></table>");
  });
});

describe("copyRows() HTML", () => {
  it("is a table with escaped values; text cells are marked as text", async () => {
    const clip = clipboard();
    const data = [{ id: 1, ad: `<script>alert("x")</script> & co`, fark: 7 }];
    const { sel, copy } = await make({ columns: [column.text("ad", { title: "<Ad>" }), column.number("fark", { title: "Fark" })], data });
    sel.select("1");
    await copy();
    const html = clip.got.html!;
    expect(html.startsWith("<table><thead><tr><th>&lt;Ad&gt;</th>")).toBe(true);
    expect(html).toContain(`<td style="mso-number-format:'\\@'">&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; co</td><td>7</td>`);
    expect(html).not.toContain("<script>");
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector("td")!.getAttribute("style")).toBe("mso-number-format:'\\@'");
  });

  it("yajra cells: entities are decoded and html columns become text", async () => {
    const clip = clipboard();
    const data = [{ id: 1, birim: "S.T.A.R.S. &amp; R.P.D.", not: "<b>Acil</b> teslim" }];
    const fetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
      const draw = Number(new URLSearchParams(String(init?.body ?? "")).get("draw"));
      return new Response(JSON.stringify({ draw, recordsTotal: 1, recordsFiltered: 1, data }), { headers: { "content-type": "application/json" } });
    });
    const source = serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch });
    const { sel, copy } = await make({ source, columns: [{ key: "birim", title: "Birim" }, column.html("not", { title: "Not" })] });
    sel.select("1");
    await copy();
    expect(lines(clip.got.text)[1]).toBe("S.T.A.R.S. & R.P.D.\tAcil teslim");
    expect(clip.got.html).toContain(">S.T.A.R.S. &amp; R.P.D.</td>");
    expect(clip.got.html).not.toContain("<b>");
    expect(clip.got.html).not.toContain("&amp;amp;");
  });
});

describe("copyRows() which rows", () => {
  const names = (text: string | undefined) => lines(text).slice(1);

  it("rows on other pages come first in selection order, rows in view follow the view order", async () => {
    const clip = clipboard();
    const { g, sel, copy, notify, events } = await make();
    sel.select(["3", "1"]);
    g.page(2);
    await flush();
    sel.select(["9", "7"]);
    await copy();
    expect(names(clip.got.text)).toEqual(["Kişi 3", "Kişi 1", "Kişi 7", "Kişi 9"]);
    expect(notify).toHaveBeenLastCalledWith("success", "4 satır kopyalandı");
    expect(events).toEqual([{ type: "copy", detail: { kind: "rows", text: clip.got.text, count: 4 } }]);
  });

  it("reads the current values at click time", async () => {
    const clip = clipboard();
    const data = people(2);
    const { g, sel, button } = await make({ data });
    sel.select("1");
    button().click();
    data[0]!.ad = "sonradan";
    g.setColumnVisible("ad", false);
    sel.clear();
    await flush();
    expect(clip.got.text).toBe("Ad\r\nKişi 1");
  });

  it("says so when a selected key has no known row", async () => {
    const clip = clipboard();
    const source = customSource({
      mode: "server",
      load: async (q) => ({ rows: people(20).slice((q.page - 1) * q.pageSize, q.page * q.pageSize), total: 20, filtered: 20 }),
    });
    const { sel, copy, notify } = await make({ source });
    sel.select(["2", "99"]);
    await copy();
    expect(names(clip.got.text)).toEqual(["Kişi 2"]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenLastCalledWith("info", "2 satırın 1 tanesi kopyalandı");
  });

  const serverPage = () =>
    customSource({
      mode: "server",
      load: async (q) => ({ rows: people(20).slice((q.page - 1) * q.pageSize, q.page * q.pageSize), total: 20, filtered: 20 }),
    });
  const banners = (g: Datagrid) => Array.from(g.root.querySelectorAll(".dg-banner"));

  it("without a notify adapter a partial copy shows a banner, announced only once", async () => {
    clipboard();
    const { g, sel, copy } = await make({ source: serverPage(), notify: false });
    sel.select(["2", "99"]);
    await new Promise((r) => setTimeout(r, 40));
    await copy();
    await new Promise((r) => setTimeout(r, 40));
    expect(banners(g)).toHaveLength(1);
    const banner = banners(g)[0]!;
    expect(banner.getAttribute("role")).toBe("alert");
    expect(banner.getAttribute("data-tone")).toBe("warn");
    expect(banner.textContent!.trim()).toBe("2 satırın 1 tanesi kopyalandı");
    // only the close button: nothing to retry
    expect(banner.querySelectorAll("button")).toHaveLength(1);
    expect(g.root.querySelector(".dg-live")!.textContent).not.toContain("kopyalandı");
    // a later full copy takes the stale warning away
    sel.deselect("99");
    await copy();
    expect(banners(g)).toHaveLength(0);
  });

  it("with a notify adapter a partial copy shows no banner", async () => {
    clipboard();
    const { g, sel, copy, notify } = await make({ source: serverPage() });
    sel.select(["2", "99"]);
    await copy();
    expect(notify.mock.calls).toEqual([["info", "2 satırın 1 tanesi kopyalandı"]]);
    expect(banners(g)).toHaveLength(0);
  });

  it("writes nothing when no selected row is known", async () => {
    const clip = clipboard();
    const exec = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { configurable: true, value: exec });
    try {
      const { g, sel, copy, notify, events, button } = await make({ source: serverPage() });
      sel.select(["98", "99"]);
      await copy();
      expect(clip.write).not.toHaveBeenCalled();
      expect(notify.mock.calls).toEqual([["error", "Satırlar kopyalanamadı"]]);
      expect(button().hasAttribute("data-state")).toBe(false);
      await expect(copyRowsToClipboard(g, [])).resolves.toBe(0);
      expect(clip.write).not.toHaveBeenCalled();
      // rows that turn out to be empty after the clipboard was already asked
      await expect(copyRowsToClipboard(g, Promise.resolve([]))).resolves.toBe(0);
      expect(clip.got).toEqual({});
      expect(exec).not.toHaveBeenCalled();
      expect(events.map((e) => e.type)).toEqual(["copyerror", "copyerror", "copyerror"]);
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("all matching, client: every filtered row without the excluded ones", async () => {
    const clip = clipboard();
    const { sel, copy, notify } = await make();
    sel.selectAllMatching();
    sel.deselect(["2", "11"]);
    await copy();
    expect(names(clip.got.text)).toEqual([1, 3, 4, 5, 6, 7, 8, 9, 10, 12].map((i) => `Kişi ${i}`));
    expect(notify).toHaveBeenLastCalledWith("success", "10 satır kopyalandı");
  });

  const server = (total: number) => {
    const sizes: number[] = [];
    let release = () => {};
    let gate: Promise<void> | null = null;
    const source = customSource({
      mode: "server",
      load: async (q) => {
        sizes.push(q.pageSize);
        await gate;
        const start = (q.page - 1) * q.pageSize;
        return { rows: people(total).slice(start, start + q.pageSize), total, filtered: total };
      },
    });
    return { source, sizes, hold: () => void (gate = new Promise((ok) => (release = ok))), release: () => release() };
  };

  it("all matching, server: one request; the clipboard is called before it answers; exclusions as of the click", async () => {
    const clip = clipboard();
    const s = server(30);
    const { sel, button, notify } = await make({ source: s.source });
    sel.selectAllMatching();
    sel.deselect("3");
    s.sizes.length = 0;
    s.hold();
    button().click();
    expect(clip.write).toHaveBeenCalledTimes(1);
    expect(button().getAttribute("aria-busy")).toBe("true");
    sel.deselect("4");
    s.release();
    await flush();
    expect(s.sizes).toEqual([1000]);
    expect(names(clip.got.text)).toHaveLength(29);
    expect(names(clip.got.text)).toContain("Kişi 4");
    expect(names(clip.got.text)).not.toContain("Kişi 3");
    expect(notify).toHaveBeenLastCalledWith("success", "29 satır kopyalandı");
    expect(button().hasAttribute("aria-busy")).toBe(false);
  });

  it("all matching, server: a capped answer is reported as partial", async () => {
    clipboard();
    const s = server(30);
    document.body.innerHTML = "<table></table>";
    const notify = vi.fn();
    const g = new Datagrid(document.querySelector("table")!, {
      label: "Kopya",
      pageSize: 5,
      maxPageSize: 20,
      host: { notify },
      columns: [column.select(), column.text("ad")],
      use: [s.source, selection({ bulk: { actions: [copyRows()] } })],
    });
    grids.push(g);
    await flush();
    (g.module(selection) as SelectionApi).selectAllMatching();
    g.root.querySelector<HTMLButtonElement>('[data-action="copy"]')!.click();
    await flush();
    expect(notify).toHaveBeenLastCalledWith("info", "30 satırın 20 tanesi kopyalandı");
  });

  it("all matching, server: a failed request reports an error and frees the button", async () => {
    clipboard();
    let fail = false;
    const source = customSource({
      mode: "server",
      load: async (q) => {
        if (fail) throw new Error("boom");
        return { rows: people(8).slice(0, q.pageSize), total: 8, filtered: 8 };
      },
    });
    const { sel, copy, notify, events, button } = await make({ source });
    sel.selectAllMatching();
    fail = true;
    await copy();
    expect(notify).toHaveBeenLastCalledWith("error", "Satırlar kopyalanamadı");
    expect(events.map((e) => e.type)).toEqual(["copyerror"]);
    expect(button().disabled).toBe(false);
  });
});

describe("copyRows() copied mark", () => {
  const icon = (b: HTMLButtonElement) => b.querySelector(":scope > svg")!.outerHTML;
  const fakeTimers = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const copied = (b: HTMLButtonElement) => vi.waitFor(() => expect(b.getAttribute("data-state")).toBe("copied"), { interval: 1 });
  afterEach(() => vi.useRealTimers());

  it("shows ✓ on the clicked button only, for 1500 ms; another click starts over", async () => {
    const clip = clipboard();
    const actions = [copyRows(), copyRows({ id: "plain", label: "Düz", header: false })];
    const { g, sel, button } = await make({ selection: { bulk: { actions } } });
    const other = g.root.querySelector<HTMLButtonElement>('[data-action="plain"]')!;
    sel.select("1");
    const before = icon(button());
    const text = button().textContent;
    const name = button().getAttribute("aria-label");
    fakeTimers();
    button().click();
    await copied(button());
    const check = icon(button());
    expect(check).not.toBe(before);
    expect(button().querySelectorAll("svg")).toHaveLength(1);
    expect(button().textContent).toBe(text);
    expect(button().getAttribute("aria-label")).toBe(name);
    expect(other.hasAttribute("data-state")).toBe(false);
    expect(icon(other)).toBe(before);
    await vi.advanceTimersByTimeAsync(1000);
    button().click();
    // the second write has to land before the clock moves on
    await clip.write.mock.results[1]!.value;
    await vi.advanceTimersByTimeAsync(1000);
    expect(button().getAttribute("data-state")).toBe("copied");
    expect(icon(button())).toBe(check);
    await vi.advanceTimersByTimeAsync(600);
    expect(button().hasAttribute("data-state")).toBe(false);
    expect(icon(button())).toBe(before);
  });

  it("another grid's button does not change; destroy clears the timer", async () => {
    clipboard();
    const first = await make();
    const table = document.body.appendChild(document.createElement("table"));
    const second = new Datagrid(table, {
      label: "İki",
      columns: [column.select(), column.text("ad")],
      use: [arraySource(people(2)), selection({ bulk: { actions: [copyRows()] } })],
    });
    grids.push(second);
    await flush();
    const otherButton = second.root.querySelector<HTMLButtonElement>('[data-action="copy"]')!;
    first.sel.select("1");
    const button = first.button();
    const before = icon(button);
    fakeTimers();
    button.click();
    await copied(button);
    expect(otherButton.hasAttribute("data-state")).toBe(false);
    const cleared = vi.spyOn(window, "clearTimeout");
    const pending = vi.getTimerCount();
    first.g.destroy();
    expect(button.hasAttribute("data-state")).toBe(false);
    expect(icon(button)).toBe(before);
    expect(cleared).toHaveBeenCalled();
    expect(vi.getTimerCount()).toBeLessThan(pending);
    cleared.mockRestore();
  });

  it("no ✓ after a refusal, and an earlier one goes away", async () => {
    clipboard();
    const { sel, button } = await make();
    sel.select("1");
    const before = icon(button());
    fakeTimers();
    button().click();
    await copied(button());
    clipboard(true);
    Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
    try {
      button().click();
      await vi.waitFor(() => expect(button().hasAttribute("data-state")).toBe(false), { interval: 1 });
      expect(icon(button())).toBe(before);
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });
});

describe("copyRows() clipboard", () => {
  it("writes both flavours synchronously inside the click", async () => {
    const clip = clipboard();
    const { sel, button } = await make();
    sel.select("1");
    button().click();
    expect(clip.write).toHaveBeenCalledTimes(1);
    await flush();
    expect(clip.got.text).toBe("Ad\r\nKişi 1");
    expect(clip.got.html).toContain("<table>");
  });

  it("a refusal is reported, the promise resolves and the button is usable again", async () => {
    clipboard(true);
    // the older copy command is refused too
    Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
    try {
      const { g, sel, copy, notify, events, button } = await make();
      sel.select("1");
      await copy();
      expect(notify).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenLastCalledWith("error", "Satırlar kopyalanamadı");
      expect(events.map((e) => [e.type, e.detail.kind])).toEqual([["copyerror", "rows"]]);
      expect(button().disabled).toBe(false);
      expect(button().hasAttribute("aria-busy")).toBe(false);
      await expect(copyRowsToClipboard(g, people(2))).resolves.toBe(0);
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("rows that fail to arrive resolve with 0 and report the original error", async () => {
    clipboard();
    Object.defineProperty(document, "execCommand", { configurable: true, value: () => false });
    try {
      const { g, events } = await make();
      const error = new Error("x");
      await expect(copyRowsToClipboard(g, Promise.reject(error))).resolves.toBe(0);
      expect(events).toEqual([{ type: "copyerror", detail: { kind: "rows", error } }]);
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("works without a secure context (plain HTTP) through the copy command", async () => {
    const data: Record<string, string> = {};
    const exec = () => {
      const e = new Event("copy", { cancelable: true });
      Object.defineProperty(e, "clipboardData", { value: { setData: (type: string, v: string) => void (data[type] = v) } });
      document.dispatchEvent(e);
      return true;
    };
    Object.defineProperty(document, "execCommand", { configurable: true, value: exec });
    try {
      const { sel, copy, notify } = await make();
      sel.select("1");
      await copy();
      expect(data["text/plain"]).toBe("Ad\r\nKişi 1");
      expect(data["text/html"]).toContain("<table>");
      expect(notify).toHaveBeenLastCalledWith("success", "1 satır kopyalandı");
    } finally {
      Reflect.deleteProperty(document, "execCommand");
    }
  });

  it("copyRowsToClipboard copies the given rows and resolves with their number", async () => {
    const clip = clipboard();
    const { g, notify } = await make();
    await expect(copyRowsToClipboard(g, people(3))).resolves.toBe(3);
    expect(lines(clip.got.text)).toEqual(["Ad", "Kişi 1", "Kişi 2", "Kişi 3"]);
    expect(notify).toHaveBeenLastCalledWith("success", "3 satır kopyalandı");
    await expect(copyRowsToClipboard(g, Promise.resolve(people(1)), { header: false, messages: { copied: (n) => `ok ${n}` } })).resolves.toBe(1);
    expect(clip.got.text).toBe("Kişi 1");
    expect(notify).toHaveBeenLastCalledWith("success", "ok 1");
  });

  it("options: id, label, can", () => {
    expect(copyRows()).toMatchObject({ id: "copy", label: "Kopyala", icon: "copy", can: undefined });
    expect(copyRows({ id: "tsv", label: "Al", can: false })).toMatchObject({ id: "tsv", label: "Al", can: false });
    expect(copyRows({ messages: { label: "Panoya" } }).label).toBe("Panoya");
  });
});
