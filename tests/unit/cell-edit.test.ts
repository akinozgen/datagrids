import { afterEach, describe, expect, it, vi } from "vitest";
import { Datagrid, arraySource, column, serverSide, yajra } from "../../src/index";
import type { DatagridOptions, Row } from "../../src/index";
import { choice, toggle, type ChoiceOpts, type ToggleOpts } from "../../src/columns/edit";
import { setWarnings } from "../../src/core/warn";
import { autoRefresh, type AutoRefreshApi } from "../../src/modules/auto-refresh";
import { csv, type CsvApi } from "../../src/modules/export/csv";
import { footer } from "../../src/modules/footer";
import { keyboardGrid } from "../../src/modules/keyboard-grid";
import { responsive, type ResponsiveApi } from "../../src/modules/responsive";

const flush = async (n = 6) => {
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
const sw = (g: Datagrid, key = "active", row = 0) => cell(g, key, row).querySelector<HTMLButtonElement>(".dg-switch")!;
const sel = (g: Datagrid, key = "state", row = 0) => cell(g, key, row).querySelector<HTMLSelectElement>(".dg-cell-select")!;
const checked = (g: Datagrid, row = 0) => sw(g, "active", row).getAttribute("aria-checked");
const optionTexts = (s: HTMLSelectElement) => Array.from(s.options, (o) => o.textContent);
const pick = (s: HTMLSelectElement, value: string) => {
  s.focus();
  s.value = value;
  s.dispatchEvent(new Event("change", { bubbles: true }));
};
const rows = (): Row[] => [
  { id: 1, name: "Jill Valentine", active: true, state: "open" },
  { id: 2, name: "Chris Redfield", active: false, state: "closed" },
];
const STATES = [
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
];

/** A save the test settles by hand. */
function deferred() {
  let resolve!: (v?: unknown) => void;
  let reject!: (e?: unknown) => void;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** yajra server: fresh row objects on every request. */
function yajraSource(data: () => Row[]) {
  const fetch = vi.fn(async () => json({ recordsTotal: data().length, recordsFiltered: data().length, data: data() }));
  return serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch });
}

const one = async (value: unknown, o: ToggleOpts<Row> = {}, extra: DatagridOptions = {}) => {
  const save = vi.fn(async () => {});
  const g = await grid({ columns: [column.text("name"), toggle("active", { title: "Active", save, ...o })], data: [{ id: 1, name: "Jill Valentine", active: value }], ...extra });
  return { g, save };
};

afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  setWarnings(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("column.toggle", () => {
  it("U42: draws a switch for readable values", async () => {
    for (const [value, on] of [[true, "true"], [1, "true"], ["1", "true"], ["evet", "true"], [false, "false"], [0, "false"], ["0", "false"], ["false", "false"]] as const) {
      const { g } = await one(value);
      const b = sw(g);
      expect([value, b.getAttribute("aria-checked")]).toEqual([value, on]);
      expect(b.getAttribute("role")).toBe("switch");
      expect(b.type).toBe("button");
      expect(b.getAttribute("aria-label")).toBe("Active: Jill Valentine");
      expect(b.querySelector(".dg-switch-thumb")).not.toBeNull();
      expect(b.querySelector(".dg-switch-text")).toBeNull();
    }
  });

  it("U42: an unreadable value shows a dash and warns once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const value of [null, "", undefined, "<b>x</b>", "maybe", NaN, {}]) {
      const { g } = await one(value);
      expect(cell(g, "active").querySelector(".dg-switch")).toBeNull();
      expect(cell(g, "active").textContent).toBe("—");
    }
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('column.toggle("active")'))).toHaveLength(1);
  });

  it("shows the word next to the switch, the column's labels first", async () => {
    const a = await one(1, { showLabel: true });
    expect(sw(a.g).querySelector(".dg-switch-text")!.textContent).toBe("Açık");
    const b = await one(0, { showLabel: true, labels: { false: "Pasif" } });
    expect(sw(b.g).querySelector(".dg-switch-text")!.textContent).toBe("Pasif");
    sw(b.g).click();
    await flush();
    expect(sw(b.g).querySelector(".dg-switch-text")!.textContent).toBe("Açık");
  });

  it("U43: saves optimistically on the same node, ignoring clicks while pending", async () => {
    const d = deferred();
    const save = vi.fn((_row: Row, _value: boolean, _ctx: unknown) => d.promise);
    const data = rows();
    const g = await grid({ columns: [column.text("name"), toggle("active", { save })], data });
    const edits: unknown[] = [];
    g.on("edit", (e) => edits.push(e));
    const b = sw(g);
    const tr = b.closest("tr")!;
    b.focus();
    b.click();
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]!.slice(0, 2)).toEqual([data[0], false]);
    expect(save.mock.calls[0]![2]).toMatchObject({ grid: g, key: "1", column: "active", previous: true });
    expect(b.getAttribute("aria-checked")).toBe("false");
    expect(b.getAttribute("aria-busy")).toBe("true");
    expect(b.getAttribute("aria-disabled")).toBe("true");
    expect(b.disabled).toBe(false);
    expect(tr.hasAttribute("data-dg-saving")).toBe(true);
    expect(data[0]!.active).toBe(true);
    b.click();
    b.click();
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(edits).toEqual([]);

    d.resolve({ ok: 1 });
    await flush();
    expect(data[0]!.active).toBe(false);
    expect(sw(g)).toBe(b);
    expect(document.activeElement).toBe(b);
    expect(b.hasAttribute("aria-busy")).toBe(false);
    expect(b.hasAttribute("aria-disabled")).toBe(false);
    expect(tr.hasAttribute("data-dg-saving")).toBe(false);
    expect(edits).toEqual([{ key: "1", column: "active", row: data[0], value: false, previous: true, response: { ok: 1 } }]);
  });

  it("U43: writes a dotted data path and uses `success`", async () => {
    const notify = vi.fn();
    const data: Row[] = [{ id: 1, name: "Jill", flags: { on: 0 } }];
    const g = await grid({ columns: [column.text("name"), toggle("active", { data: "flags.on", save: () => {}, success: "{name} saved" })], data, host: { notify } });
    sw(g).click();
    await flush();
    expect(data[0]!.flags).toEqual({ on: 1 });
    expect(notify.mock.calls).toEqual([["success", "Jill saved"]]);
  });

  it("U44: a failed save goes back and shows the message", async () => {
    const cases: [unknown, string][] = [
      [new Error("x"), "x"],
      ["plain", "plain"],
      [{ message: "from object" }, "from object"],
      [undefined, "Kaydedilemedi"],
      [null, "Kaydedilemedi"],
      ["", "Kaydedilemedi"],
      [{ message: 5 }, "Kaydedilemedi"],
    ];
    for (const [error, message] of cases) {
      const notify = vi.fn();
      const d = deferred();
      const data: Row[] = [{ id: 1, name: "Jill Valentine", active: "0" }];
      const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => d.promise })], data, host: { notify } });
      const errors: unknown[] = [];
      g.on("editerror", (e) => errors.push(e.error));
      const b = sw(g);
      b.click();
      await flush();
      expect(checked(g)).toBe("true");
      d.reject(error);
      await flush();
      expect(sw(g)).toBe(b);
      expect(checked(g)).toBe("false");
      expect(b.hasAttribute("aria-busy")).toBe(false);
      expect(b.closest("tr")!.hasAttribute("data-dg-saving")).toBe(false);
      expect(data[0]!.active).toBe("0");
      expect(errors).toEqual([error]);
      expect(notify.mock.calls).toEqual([["error", message]]);
    }
  });

  it("U44: a synchronous throw fails the same way; an error the grid already showed is not repeated", async () => {
    const notify = vi.fn();
    const g = await grid({
      columns: [
        column.text("name"),
        toggle("active", {
          save: () => {
            throw new Error("sync");
          },
        }),
      ],
      data: rows(),
      host: { notify },
    });
    sw(g).click();
    await flush();
    expect(checked(g)).toBe("true");
    expect(notify.mock.calls).toEqual([["error", "sync"]]);

    notify.mockClear();
    vi.stubGlobal("fetch", vi.fn(async () => json({ message: "nope" }, 422)));
    const g2 = await grid({ columns: [column.text("name"), toggle("active", { save: (_r, v) => g2.action("/a", { body: { v } }) })], data: rows(), host: { notify } });
    sw(g2).click();
    await flush();
    expect(notify.mock.calls).toEqual([["error", "nope"]]);
  });

  it("U45: `request` sends method, body and a filled url", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    const notify = vi.fn();
    const g = await grid({
      columns: [column.text("name"), toggle("aktif", { request: { url: "/users/{id}/active/{code}", method: "PATCH" } })],
      use: [yajraSource(() => [{ id: 7, name: "Jill", code: "a&amp;b", aktif: 0 }])],
      host: { notify },
    });
    const edits: unknown[] = [];
    g.on("edit", (e) => edits.push(e.response));
    sw(g, "aktif").click();
    await flush();
    const [url, init] = fetch.mock.calls[0]!;
    expect(new URL(url).pathname).toBe("/users/7/active/a%26b");
    expect(init.method).toBe("PATCH");
    expect(JSON.parse(init.body as string)).toEqual({ aktif: true });
    expect(edits).toEqual([{ ok: true }]);
    expect(notify).not.toHaveBeenCalled();
    expect(g.rows()[0]!.aktif).toBe(1);
  });

  it("U45: a custom body; 422 and `isError` messages are shown once", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => json({ message: "Not allowed" }, 422));
    vi.stubGlobal("fetch", fetch);
    const notify = vi.fn();
    const g = await grid({
      columns: [column.text("name"), toggle("active", { request: { url: "/a", body: (row, value) => ({ who: row.id, on: value }) } })],
      data: rows(),
      host: { notify },
    });
    const errors: unknown[] = [];
    g.on("editerror", (e) => errors.push(e));
    sw(g).click();
    await flush();
    expect(fetch.mock.calls[0]![1].method).toBe("POST");
    expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toEqual({ who: 1, on: false });
    expect(notify.mock.calls).toEqual([["error", "Not allowed"]]);
    expect(errors).toHaveLength(1);
    expect(checked(g)).toBe("true");

    notify.mockClear();
    vi.stubGlobal("fetch", vi.fn(async () => json({ status: "error" })));
    const g2 = await grid({
      columns: [column.text("name"), toggle("active", { request: { url: "/a" }, isError: (b) => (b as { status: string }).status === "error" && "Server said no" })],
      data: rows(),
      host: { notify },
    });
    sw(g2).click();
    await flush();
    expect(notify.mock.calls).toEqual([["error", "Server said no"]]);
    expect(checked(g2)).toBe("true");
  });

  it("U45: a url the grid refuses is reported", async () => {
    const notify = vi.fn();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const g = await grid({ columns: [column.text("name"), toggle("active", { request: { url: "https://elsewhere.test/a" } })], data: rows(), host: { notify } });
    sw(g).click();
    await flush();
    expect(notify.mock.calls).toEqual([["error", "Kaydedilemedi"]]);
    expect(error).toHaveBeenCalled();
    expect(checked(g)).toBe("true");
  });

  it("U46: 'no' changes nothing; 'yes' saves the value read at click time", async () => {
    const d = deferred();
    const confirm = vi.fn((_m: string, _o: unknown) => d.promise as Promise<boolean>);
    const save = vi.fn(async (_row: Row, _value: boolean) => {});
    const data = rows();
    const g = await grid({ columns: [column.text("name"), toggle("active", { save, confirm: "Turn off {name}?" })], data, host: { confirm } });
    const b = sw(g);
    b.click();
    b.click();
    await flush();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(confirm.mock.calls[0]).toEqual(["Turn off Jill Valentine?", { message: "Turn off Jill Valentine?", subject: "Jill Valentine" }]);
    // nothing optimistic before the answer
    expect(b.getAttribute("aria-checked")).toBe("true");
    expect(b.hasAttribute("aria-busy")).toBe(false);
    d.resolve(false);
    await flush();
    expect(save).not.toHaveBeenCalled();
    expect(checked(g)).toBe("true");

    const d2 = deferred();
    confirm.mockImplementation(() => d2.promise as Promise<boolean>);
    b.click();
    data[0]!.active = false;
    d2.resolve(true);
    await flush();
    expect(save.mock.calls[0]![1]).toBe(false);
  });

  it("U46: a `confirm` function gets row and value; null asks nothing", async () => {
    const confirm = vi.fn(async () => false);
    const ask = vi.fn((row: Row, value: boolean) => (row.id === 1 ? { message: `set ${value}`, tone: "danger" as const } : null));
    const save = vi.fn(async () => {});
    const g = await grid({ columns: [column.text("name"), toggle("active", { save, confirm: ask })], data: rows(), host: { confirm } });
    sw(g).click();
    await flush();
    expect(ask).toHaveBeenLastCalledWith(g.rows()[0], false);
    expect(confirm).toHaveBeenLastCalledWith("set false", { message: "set false", tone: "danger", subject: "Jill Valentine" });
    expect(save).not.toHaveBeenCalled();
    sw(g, "active", 1).click();
    await flush();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("U47: beforeEdit cancels", async () => {
    const { g, save } = await one(1);
    const off = g.on("beforeEdit", (e) => e.cancel());
    sw(g).click();
    await flush();
    expect(save).not.toHaveBeenCalled();
    expect(checked(g)).toBe("true");
    off();
    sw(g).click();
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("U47: not editable → the boolean output", async () => {
    for (const editable of [false, () => false]) {
      const { g } = await one(1, { editable });
      expect(cell(g, "active").querySelector(".dg-switch")).toBeNull();
      expect(cell(g, "active").querySelector(".dg-bool")!.textContent).toBe("Evet");
    }
  });

  it("U47: disabled keeps the switch with its reason and does not save", async () => {
    for (const [value, reason] of [["Locked", "Locked"], [true, null]] as const) {
      const { g, save } = await one(1, { disabled: () => value });
      const b = sw(g);
      expect(b.getAttribute("aria-disabled")).toBe("true");
      expect(b.getAttribute("data-dg-tip")).toBe(reason);
      expect(b.getAttribute("aria-description")).toBe(reason);
      b.click();
      await flush();
      expect(save).not.toHaveBeenCalled();
      expect(checked(g)).toBe("true");
    }
    for (const value of [false, null, undefined, ""]) {
      const { g } = await one(1, { disabled: () => value });
      expect(sw(g).hasAttribute("aria-disabled")).toBe(false);
    }
  });

  it("U47: a row that stops being editable after its own save goes inactive", async () => {
    const save = vi.fn(async () => {});
    const { g } = await one(0, { save, editable: (row) => !row.active });
    sw(g).click();
    await flush();
    expect(sw(g).getAttribute("aria-disabled")).toBe("true");
    sw(g).click();
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("U47: without `save` or `request` the column is read-only and says why", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const g = await grid({ columns: [column.text("name"), toggle("nosave")], data: [{ id: 1, name: "Jill", nosave: 1 }] });
    expect(cell(g, "nosave").querySelector(".dg-switch")).toBeNull();
    expect(cell(g, "nosave").querySelector(".dg-bool")).not.toBeNull();
    expect(warn.mock.calls.some((c) => String(c[0]).includes('column.toggle("nosave")'))).toBe(true);
  });

  it("U48: a reload while pending keeps the pending value and the new row object is written", async () => {
    for (const fail of [false, true]) {
      const d = deferred();
      const g = await grid({
        columns: [column.text("name"), toggle("active", { save: () => d.promise })],
        use: [yajraSource(() => [{ id: 1, name: "Jill", active: 1 }])],
        host: { notify: () => {} },
      });
      sw(g).click();
      await flush();
      const first = g.rows()[0]!;
      await g.reload({ keepPage: true, silent: true });
      await flush();
      const fresh = g.rows()[0]!;
      expect(fresh).not.toBe(first);
      expect(fresh.active).toBe(1);
      expect(checked(g)).toBe("false");
      expect(sw(g).getAttribute("aria-busy")).toBe("true");
      expect(sw(g).closest("tr")!.hasAttribute("data-dg-saving")).toBe(true);
      if (fail) {
        // the server's value shows again
        d.reject(new Error("no"));
        await flush();
        expect(checked(g)).toBe("true");
      } else {
        d.resolve();
        await flush();
        expect(g.rows()[0]!.active).toBe(0);
        expect(first.active).toBe(1);
        expect(checked(g)).toBe("false");
      }
      expect(sw(g).hasAttribute("aria-busy")).toBe(false);
      expect(sw(g).closest("tr")!.hasAttribute("data-dg-saving")).toBe(false);
    }
  });

  it("U48: a load that left before the save cannot bring the old value back", async () => {
    let active = 1;
    const answers: Array<ReturnType<typeof deferred>> = [];
    let hold = false;
    const fetch = vi.fn(async () => {
      const body = { recordsTotal: 1, recordsFiltered: 1, data: [{ id: 1, name: "Jill", active }] };
      if (hold) {
        const d = deferred();
        answers.push(d);
        await d.promise;
      }
      return json(body);
    });
    const save = vi.fn(async () => void (active = 0));
    const g = await grid({
      columns: [column.text("name"), toggle("active", { save })],
      use: [serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch })],
    });
    hold = true;
    void g.reload({ keepPage: true, silent: true }); // reads the old value, answers late
    await flush();
    sw(g).click();
    await flush();
    expect(fetch).toHaveBeenCalledTimes(3);
    answers.forEach((d) => d.resolve());
    await flush();
    expect(checked(g)).toBe("false");
    expect(g.rows()[0]!.active).toBe(0);
  });

  it("U48: a redraw of one row, without a `render` event, keeps the pending value", async () => {
    const d = deferred();
    const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => d.promise })], data: rows() });
    sw(g).click();
    await flush();
    g.refreshRow("1");
    expect(checked(g)).toBe("false");
    expect(sw(g).getAttribute("aria-busy")).toBe("true");
  });

  it("U48: a row the virtual window kept is repainted when it comes back", async () => {
    const d = deferred();
    const data = Array.from({ length: 400 }, (_, i) => ({ id: i + 1, name: `n${i}`, active: 1 }));
    const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => d.promise })], data, pageSize: 400, pageSizes: [400] });
    expect(g.root.hasAttribute("data-dg-virtual")).toBe(true);
    const scroller = g.table.closest<HTMLElement>(".dg-scroll")!;
    let top = 0;
    Object.defineProperty(scroller, "scrollTop", { configurable: true, get: () => top, set: (v: number) => (top = v) });
    const scrollTo = async (v: number) => {
      top = v;
      scroller.dispatchEvent(new Event("scroll"));
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      await flush();
    };
    const first = () => g.table.querySelector<HTMLButtonElement>('tbody tr[data-key="1"] .dg-switch');
    const button = first()!;
    button.click();
    await flush();
    await scrollTo(1_000_000);
    expect(first()).toBeNull();
    d.resolve();
    await flush();
    await scrollTo(0);
    // the very same node: the grid reused the row
    expect(first()).toBe(button);
    expect(button.getAttribute("aria-checked")).toBe("false");
    expect(button.hasAttribute("aria-busy")).toBe(false);
  });

  it("U48: a row without a key is read-only and says why", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const save = vi.fn(async () => {});
    const g = await grid({ columns: [column.text("name"), toggle("active", { save }), choice("state", { options: STATES, save })], data: [{ name: "Jill", active: 1, state: "open" }] });
    expect(cell(g, "active").querySelector(".dg-switch")).toBeNull();
    expect(cell(g, "active").querySelector(".dg-bool")).not.toBeNull();
    expect(cell(g, "state").querySelector("select")).toBeNull();
    expect(cell(g, "state").textContent).toBe("Open");
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('column.toggle("active")') && String(c[0]).includes("rowKey"))).toHaveLength(1);
  });

  it("U49: the row left the page before the save ended", async () => {
    const d = deferred();
    const g = await grid({
      columns: [column.text("name"), toggle("active", { save: () => d.promise })],
      pageSize: 1,
      pageSizes: [1],
      use: [
        serverSide({
          url: "/x",
          protocol: yajra(),
          fetch: (async (_u: string, init: RequestInit) => {
            const start = Number(new URLSearchParams(String(init?.body ?? new URL(_u, location.href).search)).get("start") ?? 0);
            return json({ recordsTotal: 2, recordsFiltered: 2, data: [{ id: start + 1, name: `n${start}`, active: 1 }] });
          }) as unknown as typeof globalThis.fetch,
        }),
      ],
    });
    const edits: Row[] = [];
    g.on("edit", (e) => edits.push(e.row));
    sw(g).click();
    await flush();
    g.page(2);
    await flush();
    expect(g.rows()[0]!.id).toBe(2);
    expect(checked(g)).toBe("true");
    d.resolve();
    await flush();
    expect(edits).toHaveLength(1);
    expect(edits[0]!.id).toBe(1);
    expect(edits[0]!.active).toBe(1);
    expect(g.rows()[0]!.active).toBe(1);
  });

  it("U49: a client page change still writes the row and draws it right", async () => {
    const d = deferred();
    const data = rows();
    const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => d.promise })], data, pageSize: 1, pageSizes: [1] });
    sw(g).click();
    await flush();
    g.page(2);
    await flush();
    d.resolve();
    await flush();
    expect(data[0]!.active).toBe(false);
    g.page(1);
    await flush();
    expect(checked(g)).toBe("false");
  });

  it("U49: destroy aborts the signal; nothing is written or announced afterwards", async () => {
    for (const fail of [false, true]) {
      const d = deferred();
      const notify = vi.fn();
      let signal!: AbortSignal;
      const data = rows();
      const g = await grid({
        columns: [
          column.text("name"),
          toggle("active", {
            success: "ok",
            save: (_r, _v, ctx) => {
              signal = ctx.signal;
              return d.promise;
            },
          }),
        ],
        data,
        host: { notify },
      });
      const b = sw(g);
      b.click();
      await flush();
      g.destroy();
      expect(signal.aborted).toBe(true);
      const before = b.outerHTML;
      if (fail) d.reject(new Error("late"));
      else d.resolve();
      await flush();
      expect(b.outerHTML).toBe(before);
      expect(data[0]!.active).toBe(true);
      expect(notify).not.toHaveBeenCalled();
    }
  });

  it("U49: destroy while the question is open does not save", async () => {
    const d = deferred();
    const save = vi.fn();
    const g = await grid({ columns: [column.text("name"), toggle("active", { save, confirm: "?" })], data: rows(), host: { confirm: () => d.promise as Promise<boolean> } });
    sw(g).click();
    g.destroy();
    d.resolve(true);
    await flush();
    expect(save).not.toHaveBeenCalled();
  });

  it("U50: a thenable without catch works", async () => {
    const data = rows();
    const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => ({ then: (ok: () => void) => ok() }) })], data });
    sw(g).click();
    await flush();
    expect(data[0]!.active).toBe(false);
    expect(sw(g).hasAttribute("aria-busy")).toBe(false);
  });

  it("`reload: true` reloads silently and keeps the page", async () => {
    const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => {}, reload: true })], data: rows() });
    const reload = vi.spyOn(g, "reload");
    sw(g).click();
    await flush();
    expect(reload.mock.calls).toEqual([[{ keepPage: true, silent: true }]]);
  });

  it("the client search follows the saved value", async () => {
    const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => {} })], data: rows() });
    g.search("evet");
    await flush();
    g.search("");
    await flush();
    sw(g, "active", 1).click();
    await flush();
    g.search("evet");
    await flush();
    expect(g.viewRows()).toHaveLength(2);
  });

  it("a footer total draws no control", async () => {
    const g = await grid({ columns: [column.text("name"), toggle("active", { type: "number", save: () => {} })], data: rows(), use: [footer({ cols: { active: "count" } })] });
    const total = g.table.tFoot!.querySelector("[data-key=active]")!;
    expect(total.textContent).toBe("2");
    expect(total.querySelector(".dg-switch")).toBeNull();
  });
});

describe("column.choice", () => {
  const make = async (value: unknown, o: Partial<ChoiceOpts<Row>> = {}) => {
    const save = vi.fn(async (_row: Row, _value: string | number) => {});
    const data: Row[] = [{ id: 1, name: "Jill Valentine", state: value }];
    const g = await grid({ columns: [column.text("name"), choice<Row>("state", { title: "State", options: STATES, save, ...o })], data });
    return { g, save, data };
  };

  it("U51: holds only the selected option until it is used", async () => {
    const { g } = await make("closed");
    const s = sel(g);
    expect(optionTexts(s)).toEqual(["Closed"]);
    expect(s.value).toBe("closed");
    expect(s.getAttribute("aria-label")).toBe("State: Jill Valentine");
    expect(s.classList.contains("dg-select")).toBe(true);
    s.focus();
    expect(optionTexts(s)).toEqual(["Open", "Closed"]);
    expect(s.value).toBe("closed");
    expect(sel(g)).toBe(s);
  });

  it("U51: pointerdown fills it too", async () => {
    const { g } = await make("open");
    sel(g).dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(optionTexts(sel(g))).toEqual(["Open", "Closed"]);
  });

  it("arrows and letters open the list instead of changing the closed select", async () => {
    const { g, save } = await make("open");
    const s = sel(g);
    const showPicker = vi.fn();
    s.showPicker = showPicker;
    s.focus();
    const press = (key: string, o: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...o });
      s.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(["ArrowDown", "ArrowUp", "End", "c"].map((k) => press(k))).toEqual([true, true, true, true]);
    expect(showPicker).toHaveBeenCalledTimes(4);
    // the browser's own keys stay: open, leave, shortcuts
    expect([press(" "), press("Enter"), press("Tab"), press("Escape"), press("ArrowDown", { altKey: true }), press("c", { ctrlKey: true })]).toEqual([false, false, false, false, false, false]);
    s.setAttribute("aria-disabled", "true");
    expect(press("ArrowDown")).toBe(true);
    expect(showPicker).toHaveBeenCalledTimes(4);
    expect(save).not.toHaveBeenCalled();
  });

  it("U51: a number option reaches `save` as a number", async () => {
    const { g, save, data } = await make("1", { options: [{ value: 1, label: "Low" }, { value: 2, label: "High" }] });
    expect(optionTexts(sel(g))).toEqual(["Low"]);
    pick(sel(g), "2");
    await flush();
    expect(save.mock.calls[0]![1]).toBe(2);
    expect(data[0]!.state).toBe(2);
    expect(optionTexts(sel(g))).toEqual(["Low", "High"]);
    expect(sel(g).value).toBe("2");
  });

  it("U51: value shapes — unknown, empty, 0, false, unreadable", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const a = await make("archived");
    expect(optionTexts(sel(a.g))).toEqual(["archived"]);
    sel(a.g).focus();
    expect(optionTexts(sel(a.g))).toEqual(["archived", "Open", "Closed"]);
    for (const value of [null, undefined, ""]) {
      const { g } = await make(value);
      expect([value, optionTexts(sel(g)), sel(g).value]).toEqual([value, ["—"], ""]);
    }
    const p = await make(null, { placeholder: "Pick one" });
    expect(optionTexts(sel(p.g))).toEqual(["Pick one"]);
    pick(sel(p.g), "open");
    // jsdom: a value can only be picked once the options are there
    await flush();
    expect(p.data[0]!.state).toBe("open");
    expect(optionTexts(sel(p.g))).toEqual(["Open", "Closed"]);
    expect(optionTexts(sel((await make(0, { options: { "0": "Zero", "1": "One" } })).g))).toEqual(["Zero"]);
    expect(optionTexts(sel((await make(false)).g))).toEqual(["false"]);
    for (const value of ["<b>x</b>", NaN, {}]) {
      const { g } = await make(value);
      expect(cell(g, "state").querySelector("select")).toBeNull();
      expect(cell(g, "state").textContent).toBe("—");
    }
  });

  it("U51: options as a function, broken entries skipped", async () => {
    const options = (row: Row) => [null, { value: "x" }, { label: "no value" }, "junk", { value: `r${row.id}`, label: `Row ${row.id}` }, { value: "off", label: "Off", disabled: true }] as never;
    const { g, save } = await make("r1", { options });
    sel(g).focus();
    expect(optionTexts(sel(g))).toEqual(["Row 1", "Off"]);
    expect(sel(g).options[1]!.disabled).toBe(true);
    pick(sel(g), "off");
    await flush();
    expect(save).not.toHaveBeenCalled();
    expect(sel(g).value).toBe("r1");
    const broken = await make("a", { options: null as never });
    expect(optionTexts(sel(broken.g))).toEqual(["a"]);
  });

  it("U51: an HTML-default source gets the text once", async () => {
    const save = vi.fn(async (_row: Row, _value: string | number) => {});
    const g = await grid({
      columns: [column.text("name"), choice("state", { options: [{ value: "a&b", label: "A & B" }], save })],
      use: [yajraSource(() => [{ id: 1, name: "Jill", state: "a&amp;b" }])],
    });
    expect(optionTexts(sel(g))).toEqual(["A & B"]);
    expect(sel(g).value).toBe("a&b");
  });

  it("U52: a change saves; failure brings the old choice back", async () => {
    const d = deferred();
    const save = vi.fn((_row: Row, _value: string | number) => d.promise);
    const notify = vi.fn();
    const data: Row[] = [{ id: 1, name: "Jill", state: "open" }];
    const options = [...STATES, { value: "held", label: "Held" }];
    const g = await grid({ columns: [column.text("name"), choice("state", { options, save })], data, host: { notify } });
    const s = sel(g);
    pick(s, "closed");
    await flush();
    expect(save.mock.calls[0]![1]).toBe("closed");
    expect(s.getAttribute("aria-busy")).toBe("true");
    expect(s.getAttribute("aria-disabled")).toBe("true");
    expect(s.disabled).toBe(false);
    // a second change while pending is taken back
    pick(s, "held");
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(s.value).toBe("closed");
    d.reject(new Error("no"));
    await flush();
    expect(sel(g)).toBe(s);
    expect(document.activeElement).toBe(s);
    expect(s.value).toBe("open");
    expect(s.hasAttribute("aria-busy")).toBe(false);
    expect(data[0]!.state).toBe("open");
    expect(notify.mock.calls).toEqual([["error", "no"]]);
  });

  it("U52: a refused question and a cancelled event bring the old choice back", async () => {
    const confirm = vi.fn(async () => false);
    const { g, save } = await make("open", { confirm: "sure?" });
    vi.spyOn(g, "confirm").mockImplementation(confirm);
    pick_(g);
    await flush();
    expect(confirm).toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(sel(g).value).toBe("open");
    g.on("beforeEdit", (e) => e.cancel());
    pick_(g);
    await flush();
    expect(sel(g).value).toBe("open");

    function pick_(grid: Datagrid) {
      sel(grid).focus();
      pick(sel(grid), "closed");
    }
  });

  it("disabled rows stay at one option; not editable shows the label", async () => {
    const { g } = await make("open", { disabled: () => "Closed file" });
    sel(g).focus();
    expect(optionTexts(sel(g))).toEqual(["Open"]);
    expect(sel(g).getAttribute("aria-disabled")).toBe("true");
    expect(sel(g).getAttribute("data-dg-tip")).toBe("Closed file");
    const ro = await make("open", { editable: false });
    expect(cell(ro.g, "state").querySelector("select")).toBeNull();
    expect(cell(ro.g, "state").textContent).toBe("Open");
    const empty = await make(null, { editable: false });
    expect(cell(empty.g, "state").textContent).toBe("—");
  });

  it("`request` sends the option value under the data path", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => json({}));
    vi.stubGlobal("fetch", fetch);
    const { g } = await make("open", { save: undefined, request: { url: "/s/{id}", method: "PUT" } });
    sel(g).focus();
    pick(sel(g), "closed");
    await flush();
    expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toEqual({ state: "closed" });
  });
});

describe("editable cells with modules", () => {
  /** jsdom has no layout: each shown column is 100px wide, the frame 150px. */
  const narrow = (g: Datagrid) => {
    const frame = g.table.closest(".dg-scroll") as HTMLElement;
    Object.defineProperty(frame, "clientWidth", { configurable: true, get: () => 150 });
    Object.defineProperty(frame, "scrollWidth", { configurable: true, get: () => g.table.querySelectorAll("thead th:not([data-dg-collapsed])").length * 100 });
    (g as unknown as { responsive: ResponsiveApi }).responsive.refit();
  };

  it("U53: the responsive copy works and both are painted", async () => {
    const d = deferred();
    const save = vi.fn(() => d.promise);
    const g = await grid({
      columns: [column.text("name"), toggle("active", { save }), choice("state", { options: STATES, save })],
      use: [arraySource(rows()), responsive()],
    });
    narrow(g);
    cell(g, "name").querySelector<HTMLButtonElement>(".dg-expand")!.click();
    const detail = g.table.querySelector("tr.dg-detail-row")!;
    const copy = detail.querySelector<HTMLButtonElement>(".dg-switch")!;
    const copySelect = detail.querySelector<HTMLSelectElement>("select")!;
    expect(copySelect.value).toBe("open");
    copy.click();
    await flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(copy.getAttribute("aria-checked")).toBe("false");
    expect(checked(g)).toBe("false");
    expect(sw(g).getAttribute("aria-busy")).toBe("true");
    d.resolve();
    await flush();
    expect(copy.hasAttribute("aria-busy")).toBe(false);
    expect(sw(g).hasAttribute("aria-busy")).toBe(false);

    pick(copySelect, "closed");
    await flush();
    expect(sel(g).value).toBe("closed");
    expect(copySelect.value).toBe("closed");
  });

  it("keyboardGrid moves between choice cells with the arrows", async () => {
    const save = vi.fn(async () => {});
    const g = await grid({ columns: [column.text("name"), choice("state", { options: STATES, save })], data: rows(), use: [keyboardGrid()] });
    const s = sel(g);
    const showPicker = vi.fn();
    s.showPicker = showPicker;
    s.focus();
    s.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(sel(g, "state", 1));
    expect(showPicker).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("works whatever order the modules come in", async () => {
    for (const reversed of [false, true]) {
      const use = [arraySource(rows()), responsive(), footer({ cols: { name: "count" } })];
      const save = vi.fn();
      const g = await grid({ columns: [column.text("name"), toggle("active", { save })], use: reversed ? use.reverse() : use });
      sw(g).click();
      await flush();
      expect(save).toHaveBeenCalledTimes(1);
      expect(checked(g)).toBe("false");
    }
  });

  it("U54: export, search and sort go by the label", async () => {
    const data: Row[] = [
      { id: 1, name: "Jill", active: 0, state: 2 },
      { id: 2, name: "Chris", active: 1, state: 1 },
    ];
    for (const options of [
      [{ value: 1, label: "Waiting" }, { value: 2, label: "Done" }],
      () => [{ value: 1, label: "Waiting" }, { value: 2, label: "Done" }],
    ]) {
      const g = await grid({
        columns: [column.text("name"), toggle("active", { save: () => {}, copy: true }), choice("state", { options, save: () => {}, copy: true })],
        data: data.map((r) => ({ ...r })),
        use: [csv()],
      });
      const text = (g as unknown as { csv: CsvApi }).csv;
      const out = await text.text();
      expect(out).toContain("Done");
      expect(out).toContain("Waiting");
      expect(out).toContain("Evet");
      expect(cell(g, "state").querySelector(".dg-copy")!.getAttribute("aria-label")).toBe("Kopyala: Done");
      expect(cell(g, "active").querySelector(".dg-copy")!.getAttribute("aria-label")).toBe("Kopyala: Hayır");
      g.search("waiting");
      await flush();
      expect(g.viewRows().map((r) => r.name)).toEqual(["Chris"]);
      g.search("");
      g.sort([["active", "asc"]]);
      await flush();
      expect(g.viewRows().map((r) => r.name)).toEqual(["Jill", "Chris"]);
    }
    // the copy button's name follows the saved value
    const c = await grid({ columns: [column.text("name"), toggle("active", { save: () => {}, copy: true })], data: data.map((r) => ({ ...r })) });
    sw(c).click();
    await flush();
    expect(cell(c, "active").querySelector(".dg-copy")!.getAttribute("aria-label")).toBe("Kopyala: Evet");
    // static options sort by their label (function options have no row in a comparison)
    const g = await grid({ columns: [column.text("name"), choice("state", { options: { "1": "Waiting", "2": "Done" }, save: () => {} })], data: data.map((r) => ({ ...r })) });
    g.sort([["state", "asc"]]);
    await flush();
    expect(g.viewRows().map((r) => r.name)).toEqual(["Jill", "Chris"]);
  });
});

describe("editable cells: rows, focus and requests", () => {
  /** yajra rows built from a store the save can change. */
  const store = (row: Row) => {
    const db = { row };
    return { db, source: yajraSource(() => [{ ...db.row }]) };
  };

  it("a `value` column never writes the row; a client grid is told to update it in `save`", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const data: Row[] = [{ id: 1, name: "Jill", status: "P" }, { id: 2, name: "Chris", status: "P" }];
    const g = await grid({ columns: [column.text("name"), toggle("active", { value: (r: Row) => r.status === "A", save: () => {} })], data });
    sw(g).click();
    await flush();
    sw(g, "active", 1).click();
    await flush();
    expect(data[0]).toEqual({ id: 1, name: "Jill", status: "P" });
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("update the row in `save`"))).toHaveLength(1);
  });

  it("a `value` column whose `save` updated the row needs nothing else", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const data: Row[] = [{ id: 1, name: "Jill", status: "P" }];
    const g = await grid({ columns: [column.text("name"), toggle("active", { value: (r: Row) => r.status === "A", save: (r: Row, v) => void (r.status = v ? "A" : "P") })], data });
    const reload = vi.spyOn(g, "reload");
    sw(g).click();
    await flush();
    expect(data[0]).toEqual({ id: 1, name: "Jill", status: "A" });
    expect(checked(g)).toBe("true");
    expect(reload).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("a `value` column on a server source reloads silently and shows the saved value meanwhile", async () => {
    let status = "P";
    let hold = false;
    const gate = deferred();
    const fetch = vi.fn(async () => {
      const body = { recordsTotal: 1, recordsFiltered: 1, data: [{ id: 1, name: "Jill", status }] };
      if (hold) await gate.promise;
      return json(body);
    });
    const save = vi.fn(async (_r: Row, v: boolean) => void (status = v ? "A" : "P"));
    const g = await grid({
      columns: [column.text("name"), toggle("active", { value: (r: Row) => r.status === "A", save })],
      use: [serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch })],
    });
    const first = g.rows()[0]!;
    const reload = vi.spyOn(g, "reload");
    hold = true;
    sw(g).click();
    await flush();
    expect(reload.mock.calls).toEqual([[{ keepPage: true, silent: true }]]);
    expect(first).toEqual({ id: 1, name: "Jill", status: "P" });
    g.refreshRow("1");
    expect(checked(g)).toBe("true");
    // the next click starts from what is on screen
    sw(g).click();
    await flush();
    expect(save.mock.calls.map((c) => c[1])).toEqual([true, false]);
    hold = false;
    gate.resolve();
    await flush();
    expect(checked(g)).toBe("false");
  });

  it("a redraw hands the focus to the new control of the same cell", async () => {
    for (const reload of [true, false]) {
      const { db, source } = store({ id: 1, name: "Jill", active: 0 });
      const g = await grid({ columns: [column.text("name"), toggle("active", { reload, save: (_r, v) => void (db.row.active = v ? 1 : 0) })], use: [source] });
      const b = sw(g);
      b.focus();
      b.click();
      await flush();
      if (!reload) await g.reload({ keepPage: true, silent: true });
      await flush();
      expect(sw(g)).not.toBe(b);
      expect(document.activeElement).toBe(sw(g));
      expect(checked(g)).toBe("true");
      g.destroy();
      document.body.innerHTML = "";
    }
  });

  it("the focus is not taken back once the user went elsewhere", async () => {
    const outside = document.body.appendChild(document.createElement("button"));
    const { source } = store({ id: 1, name: "Jill", active: 0 });
    const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => {} })], use: [source] });
    const again = async () => {
      await g.reload({ keepPage: true, silent: true });
      await flush();
    };
    sw(g).focus();
    outside.focus();
    outside.blur();
    await again();
    expect(document.activeElement).toBe(document.body);
    // a press outside, on something that takes no focus
    sw(g).focus();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    sw(g).blur();
    await again();
    expect(document.activeElement).toBe(document.body);
    // a press on the control itself keeps it
    sw(g).focus();
    sw(g).dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await again();
    expect(document.activeElement).toBe(sw(g));
  });

  it("in a `role=grid` table (keyboardGrid) the focus is left to the grid module", async () => {
    const { source } = store({ id: 1, name: "Jill", active: 0 });
    const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => {} })], use: [source] });
    g.table.setAttribute("role", "grid");
    sw(g).focus();
    await g.reload({ keepPage: true, silent: true });
    await flush();
    expect(document.activeElement).toBe(document.body);
  });

  it("saving leaves another module's `aria-busy` on the row, and auto refresh still waits", async () => {
    const d = deferred();
    const g = await grid({ columns: [column.text("name"), toggle("active", { save: () => d.promise })], data: rows(), use: [autoRefresh({ every: 5000 })] });
    const tr = sw(g).closest("tr")!;
    tr.setAttribute("aria-busy", "true");
    const reload = vi.spyOn(g, "reload");
    const tick = () => (g as unknown as { autoRefresh: AutoRefreshApi }).autoRefresh.tick();
    sw(g).click();
    await flush();
    tr.removeAttribute("aria-busy");
    expect(tr.hasAttribute("data-dg-saving")).toBe(true);
    tick();
    expect(reload).not.toHaveBeenCalled();
    tr.setAttribute("aria-busy", "true");
    d.resolve();
    await flush();
    expect(tr.getAttribute("aria-busy")).toBe("true");
    expect(tr.hasAttribute("data-dg-saving")).toBe(false);
  });

  it("the saved row keeps the type it had", async () => {
    for (const [before, after] of [[1, 0], [0, 1], ["1", "0"], ["0", "1"], ["true", "false"], ["false", "true"], [true, false], ["evet", false]] as const) {
      const data: Row[] = [{ id: 1, name: "Jill", active: before }];
      const save = vi.fn(async () => {});
      const g = await grid({ columns: [column.text("name"), toggle("active", { save })], data });
      sw(g).click();
      await flush();
      expect([before, data[0]!.active]).toEqual([before, after]);
      expect(typeof (save.mock.calls[0] as unknown[])[1]).toBe("boolean");
    }
    const data: Row[] = [{ id: 1, name: "Jill", state: 1 }];
    const save = vi.fn(async (_r: Row, _v: string | number) => {});
    const g = await grid({ columns: [column.text("name"), choice("state", { options: { "1": "Low", "2": "High" }, save })], data });
    sel(g).focus();
    pick(sel(g), "2");
    await flush();
    expect(data[0]!.state).toBe(2);
    expect(save.mock.calls[0]![1]).toBe("2");
  });

  it("an HTML source gets the written string escaped, so it reads back the same", async () => {
    const value = `a<b & "c" 'd'`;
    const save = vi.fn(async (_r: Row, _v: string | number) => {});
    const g = await grid({
      columns: [column.text("name"), choice("state", { options: [{ value: "x", label: "X" }, { value, label: "Y" }], save })],
      use: [yajraSource(() => [{ id: 1, name: "Jill", state: "x" }])],
    });
    const edits: unknown[] = [];
    g.on("edit", (e) => edits.push(e.value));
    sel(g).focus();
    pick(sel(g), value);
    await flush();
    expect(save.mock.calls[0]![1]).toBe(value);
    expect(edits).toEqual([value]);
    expect(g.rows()[0]!.state).toBe("a&lt;b &amp; &quot;c&quot; &#039;d&#039;");
    g.refreshRow("1");
    expect(sel(g).value).toBe(value);
    expect(optionTexts(sel(g))).toEqual(["Y"]);
  });

  it("an empty url placeholder sends nothing and says which field", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => json({}));
    vi.stubGlobal("fetch", fetch);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const notify = vi.fn();
    const g = await grid({ columns: [column.text("name"), toggle("active", { request: { url: "/users/{uid}/active" } })], data: rows(), host: { notify } });
    const errors: unknown[] = [];
    g.on("editerror", (e) => errors.push(e));
    sw(g).click();
    await flush();
    expect(fetch).not.toHaveBeenCalled();
    expect(errors).toHaveLength(1);
    expect(notify.mock.calls).toEqual([["error", "Kaydedilemedi"]]);
    expect(String(error.mock.calls[0]![0])).toContain("{uid}");
    expect(checked(g)).toBe("true");
    expect(sw(g).hasAttribute("aria-busy")).toBe(false);
  });

  it("a dotted data path sends a nested default body", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => json({}));
    vi.stubGlobal("fetch", fetch);
    const g = await grid({ columns: [column.text("name"), toggle("active", { data: "flags.on", request: { url: "/a" } })], data: [{ id: 1, name: "Jill", flags: { on: true } }] });
    sw(g).click();
    await flush();
    expect(JSON.parse(fetch.mock.calls[0]![1].body as string)).toEqual({ flags: { on: false } });
  });

  it("without `showPicker`, Apple platforms keep their own up / down arrows", async () => {
    const platform = vi.spyOn(navigator, "platform", "get");
    const g = await grid({ columns: [column.text("name"), choice("state", { options: STATES, save: () => {} })], data: rows() });
    const press = (key: string) => {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      sel(g).dispatchEvent(e);
      return e.defaultPrevented;
    };
    platform.mockReturnValue("MacIntel");
    expect(["ArrowDown", "ArrowUp", "End", "c"].map(press)).toEqual([false, false, true, true]);
    platform.mockReturnValue("Linux x86_64");
    expect(["ArrowDown", "ArrowUp"].map(press)).toEqual([true, true]);
  });
});
