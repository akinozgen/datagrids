import { afterEach, describe, expect, it, vi } from "vitest";
import { Datagrid, arraySource, column, serverSide, yajra } from "../../src/index";
import type { Row } from "../../src/index";
import { filterPanel, type FilterPanelApi, type FilterPanelOptions } from "../../src/modules/filter-panel";
import { filterChips, type FilterChipsApi } from "../../src/modules/filter-chips";
import { stateSave } from "../../src/modules/state-save";
import { parsePhp } from "../fixtures/server/emulator";

const flush = async (n = 5) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
type G = Datagrid & { filterPanel: FilterPanelApi; filterChips: FilterChipsApi };
const grids: Datagrid[] = [];
const grid = async (o: ConstructorParameters<typeof Datagrid>[1]) => {
  const t = document.body.appendChild(document.createElement("table"));
  const g = new Datagrid(t, { label: "test", columns: [column.text("ad", { title: "Ad" }), column.text("durum", { title: "Durum" })], ...o });
  grids.push(g);
  await flush();
  return g as G;
};
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
  localStorage.clear();
});
const html = (s: string) => {
  const d = document.createElement("div");
  d.innerHTML = s;
  document.body.append(d);
  return d;
};

const people: Row[] = [
  { id: 1, ad: "Jill", durum: "acik", tip: "a" },
  { id: 2, ad: "Chris", durum: "kapali", tip: "a" },
  { id: 3, ad: "Leon", durum: "acik", tip: "b" },
];

/** yajra server with a recording fetch; `gate` holds the next answers until it is called. */
function server(rows: Row[] = people) {
  const bodies: Record<string, any>[] = [];
  let hold: Promise<void> | null = null;
  const fetch = vi.fn(async (_u: RequestInfo | URL, init?: RequestInit) => {
    const p = parsePhp(String(init?.body ?? ""));
    bodies.push(p);
    await hold;
    const body = { draw: Number(p.draw), recordsTotal: rows.length, recordsFiltered: rows.length, data: rows };
    return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  });
  const gate = () => {
    let open!: () => void;
    hold = new Promise<void>((r) => (open = r));
    return () => {
      hold = null;
      open();
    };
  };
  return { bodies, gate, source: serverSide({ url: "/x", protocol: yajra(), fetch: fetch as unknown as typeof globalThis.fetch }) };
}

const form = () =>
  html(`
    <label for="durum">Durum:</label>
    <select id="durum"><option value="">Tümü</option><option value="acik">Açık</option><option value="kapali">Kapalı</option></select>
    <label>Tip <select id="tip"><option value="">Tümü</option><option value="a">A sınıfı</option><option value="b">B sınıfı</option></select></label>
    <input id="ad" aria-label="Ad araması">
  `);
const fields: FilterPanelOptions["fields"] = { durum: "#durum", tip: "#tip", ad: "#ad" };

const $ = <T extends HTMLElement = HTMLInputElement>(s: string) => document.querySelector<T>(s)!;
const pick = (selector: string, value: string) => {
  $(selector).value = value;
  $(selector).dispatchEvent(new Event("change", { bubbles: true }));
};
const chipEl = (key: string) => $<HTMLElement>(`.dg-filter-chip[data-chip="${key}"]`);
const chipX = (key: string) => $<HTMLButtonElement>(`.dg-filter-chip[data-chip="${key}"] .dg-filter-chip-x`);
const chipKeys = () => Array.from(document.querySelectorAll<HTMLElement>(".dg-filter-chip[data-chip]"), (c) => c.dataset.chip);
const clearAll = () => document.querySelector<HTMLButtonElement>(".dg-filter-chips .dg-textbtn");

/* ============================== fields() ============================== */

describe("filterPanel.fields() (U68)", () => {
  it("names a field by option, <label>, aria-label, key", async () => {
    html(`
      <label for="a">Etiketli: </label><input id="a">
      <label>Sarmalı <select id="b"><option value="">Tümü</option></select></label>
      <input id="c" aria-label="Aria adı">
      <input id="d">
      <label for="e">Yok sayılır</label><input id="e">
      <fieldset><legend>Grup adı</legend><label><input type="radio" name="r" value="" checked> Hepsi</label></fieldset>
      <div role="radiogroup" aria-label="Aria grubu"><label><input type="radio" name="s" value="" checked> Hepsi</label></div>
      <div id="kap" aria-label="Kapsayıcı"></div>
    `);
    const g = await grid({
      data: people,
      use: [filterPanel({ fields: { a: "#a", b: "#b", c: "#c", d: "#d", e: { el: "#e", label: "Seçenek" }, r: "input[name=r]", s: "input[name=s]", k: "#kap", yok: "#yok" } })],
    });
    expect(g.filterPanel.fields().map((f) => f.label)).toEqual(["Etiketli", "Sarmalı", "Aria adı", "d", "Seçenek", "Grup adı", "Aria grubu", "Kapsayıcı", "yok"]);
  });

  it("reads option and radio texts, comma-joins a multi-select", async () => {
    html(`
      <select id="s"><option value="">Tümü</option><option value="0" selected>Sıfır</option></select>
      <select id="m" multiple><option value="a" selected>Alfa</option><option value="b">Beta</option><option value="c" selected>Gama</option></select>
      <label><input type="radio" name="r" value=""> Hepsi</label><label><input type="radio" name="r" value="1" checked> Evli</label>
      <input type="checkbox" id="c" checked>
      <input id="t" value="0">
    `);
    const g = await grid({ data: people, use: [filterPanel({ fields: { s: "#s", m: "#m", r: "input[name=r]", c: "#c", t: "#t" } })] });
    expect(g.filterPanel.fields().map((f) => [f.key, f.value, f.text, f.empty])).toEqual([
      ["s", "0", "Sıfır", false],
      ["m", ["a", "c"], "Alfa, Gama", false],
      ["r", "1", "Evli", false],
      ["c", "1", "", false],
      ["t", "0", "0", false],
    ]);
  });

  it("knows the empty values: unchecked checkbox, empty array, a custom value, a missing control", async () => {
    html(`
      <input type="checkbox" id="c">
      <input type="checkbox" id="on" value="0" checked>
      <select id="m" multiple><option value="a">A</option></select>
      <select id="o"><option value="all" selected>Hepsi</option><option value="x">X</option></select>
      <input id="t" value="*">
    `);
    const g = await grid({
      data: people,
      use: [filterPanel({ fields: { c: "#c", on: { el: "#on", value: "0" }, m: "#m", o: { el: "#o", empty: "all" }, t: { el: "#t", empty: "*" }, yok: "#yok" } })],
    });
    expect(g.filterPanel.fields().map((f) => [f.key, f.empty])).toEqual([["c", true], ["on", false], ["m", true], ["o", true], ["t", true], ["yok", true]]);
  });

  it("a server-mode unchecked checkbox is empty although \"0\" is sent", async () => {
    html(`<input type="checkbox" id="c">`);
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields: { c: "#c" } }), filterChips()] });
    expect(s.bodies[0]!.c).toBe("0");
    expect(g.filterPanel.fields()[0]).toMatchObject({ value: "0", empty: true });
    expect(g.filterChips.chips()).toEqual([]);
  });
});

/* ============================== clear() ============================== */

describe("filterPanel.clear() (U69)", () => {
  it("empties the given fields with one load, then all", async () => {
    form();
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields })] });
    g.filterPanel.set({ durum: "acik", tip: "a", ad: "Ji" });
    await flush();
    let n = s.bodies.length;
    g.filterPanel.clear(["durum", "tip"]);
    await flush();
    expect(s.bodies).toHaveLength(n + 1);
    expect(s.bodies.at(-1)).toMatchObject({ durum: "", tip: "", ad: "Ji" });
    n = s.bodies.length;
    g.filterPanel.clear();
    await flush();
    expect(s.bodies).toHaveLength(n + 1);
    expect(s.bodies.at(-1)).toMatchObject({ durum: "", tip: "", ad: "" });
  });

  it("fires change only on controls that held a filter; reload: false waits", async () => {
    form();
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields })] });
    g.filterPanel.set({ durum: "acik" });
    await flush();
    const changed: string[] = [];
    const listening = new AbortController();
    document.addEventListener("change", (e) => changed.push((e.target as Element).id), { signal: listening.signal });
    const n = s.bodies.length;
    g.filterPanel.clear(undefined, { reload: false });
    await flush();
    listening.abort();
    expect(changed).toEqual(["durum"]);
    expect($<HTMLSelectElement>("#durum").value).toBe("");
    expect(s.bodies).toHaveLength(n);
  });

  it("a control that cannot be emptied goes back to its opening value", async () => {
    html(`
      <select id="s"><option value="yeni">Yeni</option><option value="eski" selected>Eski</option></select>
      <label><input type="radio" name="r" value="a"> A</label><label><input type="radio" name="r" value="b" checked> B</label>
    `);
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields: { s: "#s", r: "input[name=r]" } }), filterChips()] });
    expect(g.filterPanel.fields().map((f) => f.empty)).toEqual([true, true]);
    expect(g.filterChips.chips()).toEqual([]);

    g.filterPanel.set({ s: "yeni", r: "a" });
    await flush();
    expect(g.filterChips.chips().map((c) => c.text)).toEqual(["Yeni", "A"]);
    g.filterPanel.clear();
    await flush();
    expect($<HTMLSelectElement>("#s").value).toBe("eski");
    expect($("input[name=r][value=b]").checked).toBe(true);
    expect(g.filterChips.chips()).toEqual([]);
  });

  it("options filled in after init never leave a select with nothing selected", async () => {
    html(`<select id="s"></select>`);
    const g = await grid({ data: people, use: [filterPanel({ fields: { s: "#s" }, auto: false })] });
    $("#s").innerHTML = `<option value="a">A</option><option value="b">B</option>`;
    $<HTMLSelectElement>("#s").value = "b";
    g.filterPanel.clear(undefined, { reload: false });
    expect($<HTMLSelectElement>("#s").value).toBe("a");
  });

  it("grid.clearFilters() empties the panel in server mode", async () => {
    form();
    html(`<input type="checkbox" id="c">`);
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields: { ...fields, c: "#c" } }), filterChips()] });
    g.filterPanel.set({ durum: "acik", ad: "Ji", c: true });
    await flush();
    const n = s.bodies.length;
    g.clearFilters();
    await flush();
    expect(s.bodies).toHaveLength(n + 1);
    expect(s.bodies.at(-1)).toMatchObject({ durum: "", tip: "", ad: "", c: "0" });
    expect(g.filterChips.chips()).toEqual([]);
  });

  it("grid.clearFilters() empties the panel in client mode and brings the rows back", async () => {
    form();
    const g = await grid({ data: people, use: [filterPanel({ fields: { durum: "#durum", tip: "#tip" } }), filterChips()] });
    g.filterPanel.set({ durum: "kapali" });
    expect(g.viewRows()).toHaveLength(1);
    g.clearFilters();
    await flush();
    expect(g.viewRows()).toHaveLength(3);
    expect(g.filters()).toEqual({});
    expect(g.filterChips.chips()).toEqual([]);
  });

  it("lets an empty grid see the panel filter (server, `empty`)", async () => {
    form();
    const s = server([]);
    const g = await grid({ empty: {}, use: [s.source, filterPanel({ fields })] });
    expect(g.root.querySelector(".dg-state-row [data-action=clear]")).toBeNull();
    g.filterPanel.set({ durum: "acik" });
    await flush();
    g.root.querySelector<HTMLButtonElement>(".dg-state-row [data-action=clear]")!.click();
    await flush();
    expect(s.bodies.at(-1)).toMatchObject({ durum: "" });
    expect(g.root.querySelector(".dg-state-row [data-action=clear]")).toBeNull();
  });
});

/* ============================== chips ============================== */

describe("filterChips (U70)", () => {
  it("shows the applied filters; × empties the field; clear all from two on", async () => {
    form();
    const s = server();
    const onChange = vi.fn();
    const g = await grid({ use: [s.source, filterPanel({ fields }), filterChips({ onChange })] });
    const box = $<HTMLElement>(".dg-filter-chips");
    expect(box.hidden).toBe(true);
    expect(box.getAttribute("role")).toBe("group");
    expect(box.getAttribute("aria-label")).toBe("Uygulanan filtreler");
    expect(onChange).not.toHaveBeenCalled();

    pick("#durum", "acik");
    await flush();
    expect(box.hidden).toBe(false);
    expect(chipEl("durum").textContent).toBe("Durum Açık");
    expect(chipX("durum").getAttribute("aria-label")).toBe("Kaldır: Durum");
    expect(clearAll()).toBeNull();

    pick("#tip", "b");
    await flush();
    expect(chipKeys()).toEqual(["durum", "tip"]);
    expect(clearAll()!.textContent).toBe("Tümünü temizle");
    expect(box.lastElementChild).toBe(clearAll());

    chipX("durum").click();
    await flush();
    expect($<HTMLSelectElement>("#durum").value).toBe("");
    expect(chipKeys()).toEqual(["tip"]);
    expect(clearAll()).toBeNull();
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(onChange.mock.calls.at(-1)![0]).toEqual([{ key: "tip", label: "Tip", text: "B sınıfı" }]);
    expect(g.filterChips.chips()).toEqual([{ key: "tip", label: "Tip", text: "B sınıfı" }]);

    pick("#durum", "kapali");
    await flush();
    const n = s.bodies.length;
    clearAll()!.click();
    await flush();
    expect(s.bodies).toHaveLength(n + 1);
    expect(box.hidden).toBe(true);
    expect(onChange.mock.calls.at(-1)![0]).toEqual([]);
  });

  it("\"clear all\" leaves the fields without a chip alone", async () => {
    html(`<input id="a"><input id="b"><input id="kapsam" value="alfa">`);
    const g = await grid({
      data: people,
      use: [filterPanel({ fields: { a: "#a", b: "#b", kapsam: "#kapsam" } }), filterChips({ exclude: ["kapsam"] })],
    });
    g.filterChips.clear(); // no chip: nothing to do
    expect($("#kapsam").value).toBe("alfa");
    g.filterPanel.set({ a: "1", b: "2" });
    clearAll()!.click();
    expect([$("#a").value, $("#b").value, $("#kapsam").value]).toEqual(["", "", "alfa"]);
  });

  it("groups fields, honours exclude, clearAll: false and messages", async () => {
    html(`<input id="min"><input id="max"><input id="x" value="gizli"><input type="checkbox" id="c"><input type="checkbox" id="d"><input id="q">`);
    const g = await grid({
      data: people,
      use: [
        filterPanel({ fields: { min: "#min", x: "#x", max: "#max", c: { el: "#c", label: "Silinen" }, d: { el: "#d", label: "Arşiv" }, q: "#q" } }),
        filterChips({
          exclude: ["x"],
          clearAll: false,
          messages: { remove: (l) => `Sil ${l}` },
          groups: {
            tutar: { label: "Tutar", keys: ["min", "max"], text: (v) => (v.min || v.max ? `${v.min || "…"} – ${v.max || "…"}` : null) },
            bayrak: { label: "Bayrak", keys: ["c", "d"] },
            bos: { label: "Boş", keys: ["q"], text: () => "" },
          },
        }),
      ],
    });
    expect(g.filterChips.chips()).toEqual([]);
    g.filterPanel.set({ max: "0", c: true, d: true, q: "z" });
    expect(g.filterChips.chips()).toEqual([
      { key: "tutar", label: "Tutar", text: "… – 0" },
      { key: "bayrak", label: "Bayrak", text: "Silinen · Arşiv" },
    ]);
    expect(clearAll()).toBeNull();
    expect(chipX("tutar").getAttribute("aria-label")).toBe("Sil Tutar");
    g.filterPanel.set({ min: "5" });
    chipX("tutar").click();
    expect($("#min").value).toBe("");
    expect($("#max").value).toBe("");
    expect($("#c").checked).toBe(true);
    expect($("#x").value).toBe("gizli");
    expect(chipKeys()).toEqual(["bayrak"]);
  });

  it("a checked checkbox chip has no value part", async () => {
    html(`<label for="c">Silinenler</label><input type="checkbox" id="c">`);
    const g = await grid({ data: people, use: [filterPanel({ fields: { silinen: "#c" } }), filterChips()] });
    g.filterPanel.set({ silinen: true });
    expect(chipEl("silinen").querySelector<HTMLElement>(".dg-filter-chip-value")!.hidden).toBe(true);
    expect(chipEl("silinen").querySelector(".dg-filter-chip-col")!.textContent).toBe("Silinenler");
  });

  it("restored controls appear, whichever module restores them", async () => {
    form();
    const s = server();
    const opts = () => ({ name: "kalici", use: [s.source, filterChips(), stateSave({ include: ["filters"] }), filterPanel({ fields })] });
    const first = await grid(opts());
    pick("#durum", "acik");
    await flush();
    window.dispatchEvent(new Event("pagehide"));
    first.destroy();
    $<HTMLSelectElement>("#durum").value = "";
    const again = await grid(opts());
    expect(again.filterChips.chips()).toEqual([{ key: "durum", label: "Durum", text: "Açık" }]);
  });
});

describe("filterChips updates in place (U71)", () => {
  it("keeps unchanged nodes and focus across loads", async () => {
    form();
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields }), filterChips()] });
    g.filterPanel.set({ tip: "a" });
    await flush();
    const node = chipEl("tip");
    chipX("tip").focus();
    pick("#durum", "acik"); // a chip added before it
    await flush();
    void g.reload({ keepPage: true, silent: true });
    await flush();
    expect(chipEl("tip")).toBe(node);
    expect(chipKeys()).toEqual(["durum", "tip"]);
    expect(document.activeElement).toBe(chipX("tip"));
    pick("#tip", "b");
    await flush();
    expect(chipEl("tip")).toBe(node);
    expect(node.textContent).toBe("Tip B sınıfı");
  });

  it("moves focus to the next chip, the previous one, then the table", async () => {
    form();
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields }), filterChips()] });
    g.filterPanel.set({ durum: "acik", tip: "a", ad: "Ji" });
    await flush();
    const press = async (key: string) => {
      chipX(key).focus();
      chipX(key).click();
      await flush();
    };
    await press("tip");
    expect(document.activeElement).toBe(chipX("ad"));
    await press("ad");
    expect(document.activeElement).toBe(chipX("durum"));
    const scroll = g.root.querySelector<HTMLElement>(".dg-scroll")!;
    expect(scroll.hasAttribute("tabindex")).toBe(false);
    await press("durum");
    expect(document.activeElement).toBe(scroll);
    // the core drops tabindex when nothing overflows; it must not drop the focus with it
    scroll.removeAttribute("tabindex");
    await flush();
    expect(scroll.getAttribute("tabindex")).toBe("-1");
    $("#ad").focus();
    expect(scroll.hasAttribute("tabindex")).toBe(false);
  });

  it("clear all hands the focus to the table; focus elsewhere is left alone", async () => {
    form();
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields }), filterChips()] });
    g.filterPanel.set({ durum: "acik", tip: "a" });
    await flush();
    clearAll()!.focus();
    clearAll()!.click();
    await flush();
    expect(document.activeElement).toBe(g.root.querySelector(".dg-scroll"));

    g.filterPanel.set({ durum: "acik" });
    await flush();
    const open = s.gate();
    chipX("durum").focus();
    chipX("durum").click();
    $("#ad").focus(); // the user moved on while the request was in flight
    open();
    await flush();
    expect(document.activeElement).toBe($("#ad"));
  });

  it("client mode: × on the last chip focuses the table", async () => {
    form();
    const g = await grid({ data: people, use: [filterPanel({ fields }), filterChips()] });
    g.filterPanel.set({ durum: "acik" });
    chipX("durum").focus();
    chipX("durum").click();
    expect(g.viewRows()).toHaveLength(3);
    expect(document.activeElement).toBe(g.root.querySelector(".dg-scroll"));
  });

  it("a pending typing debounce does not undo or repeat a × click", async () => {
    form();
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields, debounce: 20 }), filterChips()] });
    g.filterPanel.set({ durum: "acik" });
    await flush();
    $("#ad").value = "Ji";
    $("#ad").dispatchEvent(new Event("input", { bubbles: true }));
    const n = s.bodies.length;
    chipX("durum").click();
    await new Promise((r) => setTimeout(r, 60));
    expect(s.bodies).toHaveLength(n + 1);
    expect(s.bodies.at(-1)).toMatchObject({ durum: "", ad: "Ji" });
    expect(chipKeys()).toEqual(["ad"]);
  });

  it("auto: false (client): an unapplied change stays off the chips, also after a sort", async () => {
    form();
    const g = await grid({ data: people, use: [filterPanel({ fields, auto: false }), filterChips()] });
    g.filterPanel.set({ durum: "acik" });
    pick("#durum", "kapali");
    pick("#tip", "a");
    g.sort([["ad", "desc"]]);
    g.filterChips.refresh();
    expect(g.filterChips.chips()).toEqual([{ key: "durum", label: "Durum", text: "Açık" }]);
    g.filterPanel.apply();
    expect(g.filterChips.chips().map((c) => c.text)).toEqual(["Kapalı", "A sınıfı"]);
  });

  it("server: chips show what the request carried, not what the controls show when it is answered", async () => {
    form();
    const s = server();
    const g = await grid({ use: [s.source, filterPanel({ fields, auto: false }), filterChips()] });
    pick("#durum", "acik");
    expect(g.filterChips.chips()).toEqual([]);
    const open = s.gate();
    g.filterPanel.apply();
    await flush();
    pick("#durum", "kapali");
    open();
    await flush();
    g.filterChips.refresh();
    expect(g.filterChips.chips().map((c) => c.text)).toEqual(["Açık"]);
  });
});

describe("filterChips wiring (U72)", () => {
  for (const reversed of [false, true]) {
    it(`works ${reversed ? "before" : "after"} filterPanel`, async () => {
      form();
      $<HTMLSelectElement>("#durum").value = "acik";
      const s = server();
      const pair = [filterPanel({ fields }), filterChips()];
      const g = await grid({ use: [s.source, ...(reversed ? pair.reverse() : pair)] });
      expect(chipKeys()).toEqual(["durum"]);
      chipX("durum").click();
      await flush();
      expect(chipKeys()).toEqual([]);
      expect(g.filterPanel.values().durum).toBe("");
    });
  }

  it("needs filterPanel", () => {
    const t = document.body.appendChild(document.createElement("table"));
    expect(() => new Datagrid(t, { label: "x", use: [filterChips()] })).toThrow(/DG007/);
  });

  it("chained use(), can: false, moduleName", async () => {
    form();
    $<HTMLSelectElement>("#durum").value = "acik";
    const g = await grid({});
    g.use(arraySource(people)).use(filterChips()).use(filterPanel({ fields }));
    await flush();
    expect(chipKeys()).toEqual(["durum"]);
    expect(filterChips.moduleName).toBe(filterChips().name);

    document.querySelectorAll("table").forEach((t) => t.remove());
    const off = await grid({ data: people, use: [filterPanel({ fields, can: false }), filterChips()] });
    expect(off.filterChips.chips()).toEqual([]);
  });

  it("destroy and remount leave one chip row", async () => {
    form();
    $<HTMLSelectElement>("#durum").value = "acik";
    const g = await grid({ data: people, use: [filterPanel({ fields }), filterChips()] });
    const next = g.remount() as G;
    grids.push(next);
    await flush();
    expect(document.querySelectorAll(".dg-filter-chips")).toHaveLength(1);
    expect(chipKeys()).toEqual(["durum"]);
    next.destroy();
    expect(document.querySelector(".dg-filter-chips")).toBeNull();
    // the panel still works on the page
    expect($<HTMLSelectElement>("#durum").value).toBe("acik");
  });
});
