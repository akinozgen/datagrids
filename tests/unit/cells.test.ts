import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Datagrid, column, serverSide, yajra } from "../../src/index";
import type { CellContext, ColumnDef, DatagridOptions, Row } from "../../src/index";
import { decorateCell } from "../../src/dom/cell";
import { writeClipboard } from "../../src/dom/clipboard";
import { csv, type CsvApi } from "../../src/modules/export/csv";
import { footer } from "../../src/modules/footer";
import { responsive, type ResponsiveApi } from "../../src/modules/responsive";

// same behaviour, but the calls are visible (U1: a column without options never gets here)
vi.mock("../../src/dom/cell", async (load) => {
  const real = await load<typeof import("../../src/dom/cell")>();
  return { ...real, decorateCell: vi.fn(real.decorateCell) };
});

const flush = async (n = 4) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const grids: Datagrid[] = [];
const mkTable = () => document.body.appendChild(document.createElement("table"));
const grid = async (o: DatagridOptions & { data?: Row[] }, t: HTMLTableElement = mkTable()) => {
  const g = new Datagrid(t, { label: "test", ...o });
  grids.push(g);
  await flush();
  return g;
};
const cell = (g: Datagrid, key: string, row = 0) => g.table.tBodies[0]!.rows[row]!.querySelector<HTMLTableCellElement>(`:scope > [data-key="${key}"]`)!;
const copyBtn = (g: Datagrid, key: string, row = 0) => cell(g, key, row).querySelector<HTMLButtonElement>(".dg-copy")!;
const liveText = (g: Datagrid) => g.root.querySelector(".dg-live")!.textContent;

/** yajra server: strings arrive escaped. */
function yajraSource(rows: Row[]) {
  const fetch = vi.fn(async () => {
    const body = { recordsTotal: rows.length, recordsFiltered: rows.length, data: rows };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  return serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch });
}

/* jsdom has no clipboard, secure context or execCommand */
const secure = Object.getOwnPropertyDescriptor(window, "isSecureContext");
function setSecure(on: boolean) {
  Object.defineProperty(window, "isSecureContext", { configurable: true, value: on });
}
function fakeClipboard(writeText = vi.fn(async (_s: string) => {})) {
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  setSecure(true);
  return writeText;
}
/** execCommand("copy") that raises the `copy` event like a browser; collects what was written. */
function fakeExec(ok = true) {
  const written: Record<string, string> = {};
  const exec = vi.fn(() => {
    if (!ok) return false;
    const e = new Event("copy", { bubbles: true, cancelable: true });
    Object.assign(e, { clipboardData: { setData: (type: string, v: string) => (written[type] = v) } });
    document.dispatchEvent(e);
    return true;
  });
  Object.defineProperty(document, "execCommand", { configurable: true, value: exec });
  return { exec, written };
}

beforeEach(() => {
  vi.mocked(decorateCell).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  delete (navigator as unknown as { clipboard?: unknown }).clipboard;
  delete (document as unknown as { execCommand?: unknown }).execCommand;
  if (secure) Object.defineProperty(window, "isSecureContext", secure);
  else delete (window as unknown as { isSecureContext?: unknown }).isSecureContext;
  vi.unstubAllGlobals();
});

describe("cell options", () => {
  it("U1: a column without options draws what 0.2.0 drew", async () => {
    const g = await grid({
      data: [{ id: 1, a: "x <b>&amp;</b>", n: 1234.5, e: "", node: "v", h: "<em>h</em>", l: "go" }],
      columns: [
        { key: "a" },
        column.money("n"),
        { key: "e" },
        {
          key: "node",
          render: (v) => {
            const s = document.createElement("span");
            s.textContent = String(v);
            return s;
          },
        },
        column.html("h"),
        column.link("l", { href: "/x/{id}" }),
        column.text("e2"),
      ],
    });
    expect(g.table.tBodies[0]!.innerHTML).toBe(
      '<tr data-key="1"><td data-key="a" dir="auto">x &lt;b&gt;&amp;amp;&lt;/b&gt;</td>' +
        '<td data-key="n" data-align="end"><span class="dg-money">1.234,50<span class="dg-money-cur">₺</span></span></td>' +
        '<td data-key="e"><span class="dg-empty-value">—</span></td><td data-key="node"><span>v</span></td>' +
        '<td data-key="h"><em>h</em></td><td data-key="l"><a class="dg-link" href="/x/1">go</a></td>' +
        '<td data-key="e2"><span class="dg-empty-value">—</span></td></tr>',
    );
    expect(g.root.querySelector(".dg-cell, .dg-copy, .dg-clamp")).toBeNull();
    expect(g.table.tHead!.querySelector("[data-dg-tip], [aria-description]")).toBeNull();
    expect(decorateCell).not.toHaveBeenCalled();
  });

  it("U2: copy: true draws a button for every value but the empty ones", async () => {
    const values = ["x", 0, false, null, undefined, "", "  "];
    const g = await grid({ data: values.map((v, i) => ({ id: i, v })), columns: [{ key: "v", copy: true }] });
    expect(values.map((_, i) => !!copyBtn(g, "v", i))).toEqual([true, true, true, false, false, false, false]);
    const btn = copyBtn(g, "v");
    expect(btn.getAttribute("aria-label")).toBe("Kopyala: x");
    expect(btn.getAttribute("data-dg-tip")).toBe("Kopyala");
    expect(btn.type).toBe("button");
    expect(copyBtn(g, "v", 1).getAttribute("aria-label")).toBe("Kopyala: 0");
    // a long value is cut in the name only
    g.setData([{ id: 1, v: "a".repeat(70) }]);
    expect(copyBtn(g, "v").getAttribute("aria-label")).toBe(`Kopyala: ${"a".repeat(60)}…`);
  });

  it("U3: a copy function decides the text; null hides the button, a throw costs only the button", async () => {
    const writeText = fakeClipboard();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const g = await grid({
      data: [{ id: 1, v: "a" }, { id: 2, v: "none" }, { id: 3, v: "boom" }],
      columns: [
        {
          key: "v",
          copy: (row) => {
            if (row.v === "boom") throw new Error("boom");
            return row.v === "none" ? null : `id-${row.id}`;
          },
        },
      ],
    });
    expect([0, 1, 2].map((i) => !!copyBtn(g, "v", i))).toEqual([true, false, false]);
    expect(g.table.tBodies[0]!.rows.length).toBe(3);
    expect(error).toHaveBeenCalled();
    copyBtn(g, "v").click();
    await flush();
    expect(writeText).toHaveBeenCalledWith("id-1");
  });

  it("U4: the text is read at click time, decoded on yajra and without tags in html columns", async () => {
    const writeText = fakeClipboard();
    const rows: Row[] = [{ id: 1, a: "A &amp; B", h: "<b>bold</b> text", t: "a&lt;b" }];
    const g = await grid({
      columns: [
        { key: "a", copy: true },
        column.html("h", { copy: true }),
        column.text("t", { copy: true, cellTitle: (v) => String(v) }),
      ],
      use: [yajraSource(rows)],
    });
    for (const k of ["a", "h", "t"]) copyBtn(g, k).click();
    await flush();
    expect(writeText.mock.calls.map((c) => c[0])).toEqual(["A & B", "bold text", "a<b"]);
    expect(cell(g, "t").getAttribute("data-dg-tip")).toBe("a<b");
    g.viewRows()[0]!.a = "new value";
    copyBtn(g, "a").click();
    await flush();
    expect(writeText).toHaveBeenLastCalledWith("new value");
  });

  it("U5: feedback for 1500 ms, restarted by a second click; live region and event", async () => {
    fakeClipboard();
    const g = await grid({ data: [{ id: 7, v: "abc" }], columns: [{ key: "v", copy: true }] });
    const events: unknown[] = [];
    g.on("copy", (d) => events.push(d));
    vi.useFakeTimers();
    const btn = copyBtn(g, "v");
    const icon = btn.innerHTML;
    btn.click();
    await vi.advanceTimersByTimeAsync(30);
    expect(btn.getAttribute("data-state")).toBe("copied");
    expect(btn.getAttribute("data-dg-tip")).toBe("Kopyalandı");
    expect(btn.querySelector(".dg-i-check")).not.toBeNull();
    expect(liveText(g)).toBe("Kopyalandı");
    expect(events).toEqual([{ kind: "cell", text: "abc", count: 1, key: "7", column: "v" }]);
    await vi.advanceTimersByTimeAsync(970);
    btn.click();
    await vi.advanceTimersByTimeAsync(1400);
    expect(btn.getAttribute("data-state")).toBe("copied");
    await vi.advanceTimersByTimeAsync(100);
    expect(btn.hasAttribute("data-state")).toBe(false);
    expect(btn.getAttribute("data-dg-tip")).toBe("Kopyala");
    expect(btn.innerHTML).toBe(icon);
  });

  describe("U6: fallback", () => {
    const setup = async () => {
      const g = await grid({ data: [{ id: 1, v: "abc" }], columns: [{ key: "v", copy: true }] });
      const btn = copyBtn(g, "v");
      btn.focus();
      return { g, btn };
    };

    it("plain HTTP: execCommand writes the text and focus stays on the button", async () => {
      setSecure(false);
      const { written } = fakeExec();
      const { g, btn } = await setup();
      btn.click();
      await flush();
      expect(written).toEqual({ "text/plain": "abc" });
      expect(btn.getAttribute("data-state")).toBe("copied");
      expect(document.activeElement).toBe(btn);
      expect(g.root.querySelector("textarea")).toBeNull();
    });

    it("a refused clipboard API falls back to execCommand", async () => {
      const writeText = fakeClipboard(vi.fn(async (_s: string) => Promise.reject(new Error("denied"))));
      const { exec } = fakeExec();
      const { btn } = await setup();
      btn.click();
      await flush();
      expect(writeText).toHaveBeenCalled();
      expect(exec).toHaveBeenCalledWith("copy");
      expect(btn.getAttribute("data-state")).toBe("copied");
    });

    it("both refused: copyerror and a visible error", async () => {
      fakeClipboard(vi.fn(async (_s: string) => Promise.reject(new Error("denied"))));
      fakeExec(false);
      const { g, btn } = await setup();
      const errors: unknown[] = [];
      g.on("copyerror", (d) => errors.push(d.kind));
      btn.click();
      await flush();
      expect(errors).toEqual(["cell"]);
      expect(btn.hasAttribute("data-state")).toBe(false);
      expect(g.root.querySelector(".dg-banner")!.textContent).toContain("Kopyalanamadı");
    });

    it("writes both flavours as promises; failed data is the error, not a reason to fall back", async () => {
      const written: Record<string, Promise<Blob>>[] = [];
      vi.stubGlobal(
        "ClipboardItem",
        class {
          constructor(items: Record<string, Promise<Blob>>) {
            written.push(items);
          }
        },
      );
      const write = vi.fn(async () => {
        await Promise.all(Object.values(written.at(-1)!));
      });
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { write, writeText: vi.fn() } });
      setSecure(true);
      const { exec } = fakeExec();
      const done = writeClipboard(document.body, Promise.resolve("t"), "<table></table>");
      expect(write).toHaveBeenCalled(); // before the data arrived
      await done;
      expect((await written[0]!["text/plain"]!).type).toBe("text/plain");
      expect((await written[0]!["text/html"]!).type).toBe("text/html");
      await expect(writeClipboard(document.body, Promise.reject(new Error("no rows")), "x")).rejects.toThrow("no rows");
      expect(exec).not.toHaveBeenCalled();
    });
  });

  it("U7: the copy button is not a row click", async () => {
    fakeClipboard();
    const rowClick = vi.fn();
    const delegated = vi.fn();
    const g = await grid({ data: [{ id: 1, v: "abc" }], columns: [{ key: "v", copy: true }], rowClick });
    g.delegate("click", "td", delegated);
    copyBtn(g, "v").querySelector("svg")!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    await flush();
    expect(rowClick).not.toHaveBeenCalled();
    expect(delegated).not.toHaveBeenCalled();
    cell(g, "v").querySelector<HTMLElement>(".dg-cell-value")!.click();
    expect(rowClick).toHaveBeenCalledTimes(1);
    expect(delegated).toHaveBeenCalledTimes(1);
  });

  it("U8: sub as a path (decoded) or a function; empty results draw no second line", async () => {
    const out: Record<number, unknown> = { 1: "text", 2: 0, 4: null, 5: undefined, 6: "" };
    const g = await grid({
      columns: [
        { key: "a", sub: "m.note" },
        {
          key: "b",
          sub: (row) => {
            if (row.id !== 3) return out[row.id as number] as string;
            const s = document.createElement("code");
            s.textContent = "mono";
            return s;
          },
        },
        { key: "c", sub: "m.note" },
      ],
      use: [yajraSource([1, 2, 3, 4, 5, 6].map((id) => ({ id, a: "v", b: "v", c: "", m: { note: id === 4 ? "" : "x &amp; y" } })))],
    });
    const sub = (k: string, i: number) => cell(g, k, i).querySelector(".dg-sub");
    expect(sub("a", 0)!.textContent).toBe("x & y");
    expect(sub("a", 0)!.getAttribute("dir")).toBe("auto");
    expect(sub("a", 3)).toBeNull();
    expect(cell(g, "a", 3).querySelector(".dg-cell")).toBeNull();
    expect([0, 1, 2, 3, 4, 5].map((i) => sub("b", i)?.textContent ?? null)).toEqual(["text", "0", "mono", null, null, null]);
    expect(sub("b", 2)!.firstElementChild!.tagName).toBe("CODE");
    expect(cell(g, "c", 0).querySelector(".dg-cell-value .dg-empty-value")).not.toBeNull();
    expect(sub("c", 0)!.textContent).toBe("x & y");
  });

  it("U9: client search reads a path sub, not a function sub", async () => {
    const g = await grid({
      data: [{ id: 1, a: "one", note: "needle", other: "hidden" }, { id: 2, a: "two", note: null, other: "hidden" }],
      columns: [{ key: "a", sub: "note" }, { key: "id", sub: (row) => String(row.other) }],
    });
    g.search("needle");
    await flush();
    expect(g.viewRows().map((r) => r.id)).toEqual([1]);
    g.search("null");
    await flush();
    expect(g.viewRows()).toEqual([]);
    g.search("hidden");
    await flush();
    expect(g.viewRows()).toEqual([]);
  });

  it("U10: clamp wraps the value; the tooltip exists only while the text is cut", async () => {
    const long = "word ".repeat(200).trim();
    const g = await grid({
      data: [{ id: 1, a: long, b: "" }],
      columns: [
        { key: "a", clamp: 2 },
        { key: "b", clamp: 1 },
        {
          key: "id",
          render: () => {
            const s = document.createElement("span");
            s.className = "dg-clamp";
            s.setAttribute("data-dg-tip", "host");
            return s;
          },
        },
      ],
    });
    const box = cell(g, "a").querySelector<HTMLElement>(":scope > span.dg-clamp")!;
    expect(box.getAttribute("data-lines")).toBe("2");
    expect(box.hasAttribute("style")).toBe(false);
    expect(box.hasAttribute("data-dg-tip")).toBe(false);
    expect(cell(g, "b").querySelector(".dg-clamp")).toBeNull();
    let height = 90;
    Object.defineProperty(box, "scrollHeight", { configurable: true, get: () => height });
    Object.defineProperty(box, "clientHeight", { configurable: true, get: () => 36 });
    const over = (el: Element) => el.dispatchEvent(new Event("pointerover", { bubbles: true }));
    over(box);
    expect(box.getAttribute("data-dg-tip")).toBe(`${long.slice(0, 600)}…`);
    height = 36;
    over(box);
    expect(box.hasAttribute("data-dg-tip")).toBe(false);
    const own = cell(g, "id").firstElementChild!;
    over(own);
    expect(own.getAttribute("data-dg-tip")).toBe("host");
  });

  it("U11: copy + sub + clamp + cellTitle on a link column", async () => {
    const g = await grid({
      data: [{ id: 1, a: "name", s: "second" }],
      columns: [column.link("a", { href: "/x/{id}", copy: true, sub: "s", clamp: 1, cellTitle: (v) => `t:${v}` }), { key: "s", cellTitle: () => "" }],
    });
    const td = cell(g, "a");
    expect(td.querySelector(":scope > .dg-cell > .dg-cell-main > .dg-cell-value > .dg-clamp[data-lines='1'] > a.dg-link")).not.toBeNull();
    expect(td.querySelector(":scope > .dg-cell > .dg-cell-main > .dg-cell-value + button.dg-copy")).not.toBeNull();
    expect(td.querySelector(":scope > .dg-cell > .dg-cell-main + .dg-sub")!.textContent).toBe("second");
    expect(td.getAttribute("data-dg-tip")).toBe("t:name");
    expect(td.getAttribute("aria-description")).toBe("t:name");
    expect(cell(g, "s").hasAttribute("data-dg-tip")).toBe(false);
    expect(cell(g, "s").hasAttribute("aria-description")).toBe(false);
  });

  it("U11b: the value's own direction moves off the cell, so its parts follow the grid", async () => {
    const g = await grid({ data: [{ id: 1, a: "10.0.0.5" }], columns: [{ key: "a", copy: true }] });
    expect(cell(g, "a").hasAttribute("dir")).toBe(false);
    expect(cell(g, "a").querySelector(".dg-cell-value")!.getAttribute("dir")).toBe("auto");
  });

  it("U11c: a reused row keeps its wrapper when the row number is rewritten", async () => {
    const g = await grid({ data: [{ id: 1 }, { id: 2 }], columns: [column.index({ sub: () => "s" }), { key: "id" }] });
    g.sort([["id", "desc"]]);
    await flush();
    const td = g.table.tBodies[0]!.rows[0]!.cells[0]!;
    expect(td.querySelector(".dg-cell-value")!.textContent).toBe("1");
    expect(td.querySelector(".dg-sub")!.textContent).toBe("s");
  });

  it("U12: headerTitle sits on the sort button, else on the header cell; survives re-renders of the head", async () => {
    const columns: ColumnDef[] = [
      { key: "a", headerTitle: "sorted" },
      { key: "b", headerTitle: "plain", sortable: false },
    ];
    const g = await grid({ data: [{ id: 1, a: 1, b: 2 }], columns });
    const check = () => {
      const th = (k: string) => g.table.tHead!.querySelector<HTMLElement>(`th[data-key="${k}"]`)!;
      const btn = th("a").querySelector(".dg-sort")!;
      expect(btn.getAttribute("data-dg-tip")).toBe("sorted");
      expect(btn.getAttribute("aria-description")).toBe("sorted");
      expect(th("a").hasAttribute("data-dg-tip")).toBe(false);
      expect(th("b").getAttribute("data-dg-tip")).toBe("plain");
      expect(th("b").getAttribute("aria-description")).toBe("plain");
      expect(g.root.querySelector("th[title]")).toBeNull();
    };
    check();
    g.columnOrder(["b", "a"]);
    check();
    g.setColumns(columns);
    await flush();
    check();
  });

  it("U13: the copy button in a responsive detail row copies its own row and column", async () => {
    const writeText = fakeClipboard();
    const t = mkTable();
    const g = await grid(
      {
        data: [{ id: 1, a: "a1", b: "b1" }, { id: 2, a: "a2", b: "b2" }],
        columns: [{ key: "a" }, { key: "b", copy: true }],
        use: [responsive()],
      },
      t,
    );
    const frame = t.closest(".dg-scroll") as HTMLElement;
    Object.defineProperty(frame, "clientWidth", { configurable: true, get: () => 150 });
    Object.defineProperty(frame, "scrollWidth", {
      configurable: true,
      get: () => t.querySelectorAll("thead th:not([data-dg-collapsed])").length * 100,
    });
    const api = g.module(responsive) as ResponsiveApi;
    api.refit();
    api.toggle("2", true);
    const clone = t.querySelector<HTMLButtonElement>("tr.dg-detail-row .dg-copy")!;
    const events: unknown[] = [];
    g.on("copy", (d) => events.push([d.key, d.column]));
    clone.click();
    await flush();
    expect(writeText).toHaveBeenCalledWith("b2");
    expect(events).toEqual([["2", "b"]]);
    expect(clone.getAttribute("data-state")).toBe("copied");
  });

  it("U14: adopted DOM rows are left as they are", async () => {
    const error = vi.spyOn(console, "error");
    const t = mkTable();
    t.innerHTML = '<thead><tr><th data-dg-key="a">A</th></tr></thead><tbody><tr><td><b>x</b></td></tr></tbody>';
    const g = await grid({ columns: [{ key: "a", copy: true, sub: "a", clamp: 2, cellTitle: () => "t" }] }, t);
    expect(g.root.querySelector(".dg-cell, .dg-copy, .dg-clamp")).toBeNull();
    expect(t.tBodies[0]!.rows[0]!.cells[0]!.innerHTML).toBe("<b>x</b>");
    expect(t.tBodies[0]!.rows[0]!.cells[0]!.hasAttribute("data-dg-tip")).toBe(false);
    expect(decorateCell).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("U15: the options change nothing in an export", async () => {
    const data = [{ id: 1, a: "name", b: 12.5 }];
    const out = async (extra: Partial<ColumnDef>) => {
      const g = await grid({ data, columns: [column.text("a", extra), column.money("b", extra)], use: [csv()] });
      return (g.module(csv) as CsvApi).text();
    };
    const plain = await out({});
    expect(await out({ copy: true, sub: () => "second", clamp: 1, cellTitle: () => "t", headerTitle: "h" })).toBe(plain);
    expect(plain).toContain("name");
  });

  it("U16: ctx.grid in cells and totals; ctx.footer only in the total", async () => {
    const seen: CellContext[] = [];
    const g = await grid({
      data: [{ id: 1, n: 2 }],
      columns: [
        column.number("n", {
          render: (v, _r, ctx) => {
            seen.push(ctx);
            return String(v);
          },
        }),
      ],
      use: [footer({ cols: { n: "sum" } })],
    });
    const cells = seen.filter((c) => c.index >= 0);
    const totals = seen.filter((c) => c.index < 0);
    expect(cells.length).toBeGreaterThan(0);
    expect(totals.length).toBeGreaterThan(0);
    expect(cells.every((c) => c.grid === g && c.footer === undefined)).toBe(true);
    expect(totals.every((c) => c.grid === g && c.footer === true)).toBe(true);
  });
});
