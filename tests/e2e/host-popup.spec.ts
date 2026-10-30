import { resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";

const entry = `/@fs${resolve("src/index.ts")}`;

// A host dropdown in a cell (Popper's fixed strategy) must escape the scroller: one short row,
// horizontal overflow, card surface and maxHeight all keep `.dg-scroll` from trapping fixed boxes.
async function mount(page: Page, opts: Record<string, unknown>, width: string, rows = 1, sticky?: "start") {
  await page.goto("/");
  await page.evaluate(async ([src, opts, width, rows, sticky]) => {
    const lib = await import(src as string);
    document.body.innerHTML = `<main style='padding:16px;max-width:${width}'><table id='hp'></table><p>after</p></main>`;
    const menu = "<span class='dd'><button type='button' class='tg' aria-expanded='false'>Aktif</button><span class='mn' hidden style='position:fixed;inline-size:160px;block-size:120px;background:#eee'>Paket Uzat</span></span>";
    const crew = ["Jill Valentine", "Chris Redfield", "Leon S. Kennedy", "Claire Redfield"].slice(0, rows as number);
    const text = [lib.column.text("ad", { title: "Ad" }), lib.column.text("not", { title: "Not" })];
    const status = lib.column.html("durum", { title: "Durum", sticky });
    new lib.Datagrid("#hp", {
      label: "Kayıt",
      // the popup column is last (scrolled into view) or a sticky first column
      columns: sticky ? [status, ...text] : [...text, status],
      use: [lib.arraySource(crew.map((ad, i) => ({ id: i + 1, ad, not: "S.T.A.R.S. Alpha, Raccoon City", durum: menu })))],
      ...(opts as object),
    });
  }, [entry, opts, width, rows, sticky]);
  await expect(page.locator(".dg tbody tr")).toHaveCount(rows);
}

async function open(page: Page) {
  return page.locator(".tg").first().evaluate((tg) => {
    const mn = tg.nextElementSibling as HTMLElement;
    const r = tg.getBoundingClientRect();
    Object.assign(mn.style, { top: `${r.bottom + 2}px`, left: `${r.left}px` });
    mn.hidden = false;
    tg.setAttribute("aria-expanded", "true");
    const scroll = tg.closest(".dg-scroll")!;
    const m = mn.getBoundingClientRect();
    const x = m.left + m.width / 2;
    return {
      below: m.bottom > scroll.getBoundingClientRect().bottom,
      hit: [m.top + 8, m.top + m.height / 2, m.bottom - 4].every((y) => document.elementFromPoint(x, y) === mn),
      grew: scroll.scrollHeight > scroll.clientHeight,
    };
  });
}

for (const [name, opts, width] of [
  ["plain", {}, "900px"],
  ["horizontal overflow", { wrap: false }, "260px"],
  ["card surface + maxHeight", { surface: "card", maxHeight: "300px" }, "900px"],
] as const) {
  test(`fixed host popup in a cell escapes the scroller: ${name}`, async ({ page }) => {
    await mount(page, opts, width);
    if (name === "horizontal overflow") {
      const s = page.locator(".dg-scroll");
      expect(await s.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true);
      await s.evaluate((e) => (e.scrollLeft = e.scrollWidth));
    }
    expect(await open(page)).toEqual({ below: true, hit: true, grew: false });
  });
}

test("an open popup in a sticky cell stays above the sticky cells of the rows below", async ({ page }) => {
  await mount(page, { wrap: false }, "320px", 4, "start");
  await expect(page.locator("tbody td[data-sticky]")).toHaveCount(4);
  await open(page);
  // probe where the menu overlaps the sticky cells of rows 2 and 3
  const hits = await page.locator("tbody td[data-sticky]").evaluateAll((tds) => {
    const m = document.querySelector<HTMLElement>(".mn:not([hidden])")!.getBoundingClientRect();
    return tds.slice(1, 3).map((td) => {
      const c = td.getBoundingClientRect();
      const x = (Math.max(m.left, c.left) + Math.min(m.right, c.right)) / 2;
      const y = (Math.max(m.top, c.top) + Math.min(m.bottom, c.bottom)) / 2;
      return c.top < m.bottom && document.elementFromPoint(x, y)?.className === "mn";
    });
  });
  expect(hits).toEqual([true, true]);
  if (process.env.DG_SHOT) await page.locator("main").screenshot({ path: process.env.DG_SHOT });
});
