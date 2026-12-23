import { afterEach, describe, expect, it, vi } from "vitest";
import { Datagrid, column } from "../../src/index";
import { toolbarItem } from "../../src/modules/toolbar-item";
import { filterPanel, type FilterPanelApi } from "../../src/modules/filter-panel";

const grids: Datagrid[] = [];
const mk = (o: ConstructorParameters<typeof Datagrid>[1], t = document.querySelector("table")!) => {
  const g = new Datagrid(t, { label: "test", columns: [column.text("ad")], data: [{ id: 1, ad: "Jill" }], ...o });
  grids.push(g);
  return g;
};
afterEach(() => {
  grids.splice(0).forEach((g) => g.destroy());
  document.body.innerHTML = "";
});

const page = () => {
  document.body.innerHTML = `<div id="eski"><span id="once"></span><div id="kutu">kutu</div><span id="sonra"></span></div><table></table>`;
  return { kutu: document.querySelector<HTMLElement>("#kutu")!, eski: document.querySelector<HTMLElement>("#eski")! };
};
const ids = (el: Element) => Array.from(el.children, (c) => c.id);
const slot = (g: Datagrid, name: string) => g.root.querySelector<HTMLElement>(`.dg-slot[data-slot="${name}"]`)!;

describe("toolbarItem (U73)", () => {
  it("moves an element by selector into the filters slot and puts it back", () => {
    const { kutu, eski } = page();
    const g = mk({ use: [toolbarItem("#kutu")] });
    expect(kutu.parentElement).toBe(slot(g, "filters"));
    g.destroy();
    expect(ids(eski)).toEqual(["once", "kutu", "sonra"]);
    expect(kutu.hasAttribute("data-dg-order")).toBe(false);
  });

  it("takes an element, a slot, an order and a name", () => {
    const { kutu } = page();
    const item = toolbarItem(kutu, { slot: "end", order: -5, name: "ekstra" });
    const g = mk({ use: [item] });
    expect(kutu.parentElement).toBe(slot(g, "end"));
    expect(kutu.dataset.dgOrder).toBe("-5");
    expect((g.module(item) as { el: HTMLElement }).el).toBe(kutu);
    expect(toolbarItem(kutu).name).not.toBe(toolbarItem(kutu).name);
  });

  it("restores neighbours moved together, and an element right before or after the table", () => {
    document.body.innerHTML = `<div id="a"></div><div id="b"></div><table id="t"></table><div id="c"></div><p id="d"></p>`;
    const g = mk({ use: [toolbarItem("#b"), toolbarItem("#a"), toolbarItem("#c")] });
    g.destroy();
    expect(ids(document.body)).toEqual(["a", "b", "t", "c", "d"]);
  });

  it("warns and does nothing without an element; can: false leaves it in place", () => {
    const { kutu, eski } = page();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const none = toolbarItem("#yok");
    const g = mk({ use: [none, toolbarItem(kutu, { can: false })] });
    expect((g.module(none) as { el: HTMLElement | null }).el).toBeNull();
    expect(warn.mock.calls.some((c) => String(c[0]).includes("toolbarItem: no element"))).toBe(true);
    expect(kutu.parentElement).toBe(eski);
    warn.mockRestore();
  });

  it("refuses an element that contains the grid", () => {
    document.body.innerHTML = `<div id="sar"><table></table></div>`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(() => mk({ use: [toolbarItem("#sar")] })).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("is moved again after remount()", () => {
    const { kutu, eski } = page();
    const g = mk({ use: [toolbarItem("#kutu")] });
    const next = g.remount();
    grids.push(next);
    expect(kutu.parentElement).toBe(slot(next, "filters"));
    next.destroy();
    expect(ids(eski)).toEqual(["once", "kutu", "sonra"]);
  });

  it("only leaves the toolbar when its old parent left the page", () => {
    const { kutu, eski } = page();
    const g = mk({ use: [toolbarItem("#kutu")] });
    eski.remove();
    expect(() => g.destroy()).not.toThrow();
    expect(kutu.isConnected).toBe(false);
    expect(kutu.parentNode).toBeNull();
  });

  it("appends when the old neighbour is gone, and leaves an element the page removed", () => {
    const { kutu, eski } = page();
    const g = mk({ use: [toolbarItem("#kutu")] });
    document.querySelector("#sonra")!.remove();
    g.destroy();
    expect(ids(eski)).toEqual(["once", "kutu"]);

    const g2 = mk({ use: [toolbarItem("#kutu")] });
    kutu.remove();
    g2.destroy();
    expect(kutu.parentNode).toBeNull();
  });

  it("a moved filter control keeps working, whatever the module order", async () => {
    for (const reversed of [false, true]) {
      document.body.innerHTML = `<div><select id="s"><option value="">Tümü</option><option value="Jill">Jill</option></select></div><table></table>`;
      const pair = [toolbarItem("#s"), filterPanel({ fields: { ad: "#s" } })];
      const g = mk({ use: reversed ? pair.reverse() : pair });
      await new Promise((r) => setTimeout(r, 0));
      const s = document.querySelector<HTMLSelectElement>("#s")!;
      s.value = "Jill";
      s.dispatchEvent(new Event("change", { bubbles: true }));
      expect(g.filters()).toEqual({ ad: "Jill" });
      expect((g as unknown as { filterPanel: FilterPanelApi }).filterPanel.raw().ad).toBe("Jill");
      g.destroy();
    }
  });
});
