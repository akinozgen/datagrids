import { resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";

const S = "#filtre-cipleri";
const entry = `/@fs${resolve("src/index.ts")}`;

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const grid = (page: Page) => page.locator(`${S} .dg`);
const chips = (page: Page) => grid(page).locator(".dg-filter-chip");
const chip = (page: Page, key: string) => grid(page).locator(`.dg-filter-chip[data-chip="${key}"]`);
const remove = (page: Page, key: string) => chip(page, key).locator(".dg-filter-chip-x");
const clearAll = (page: Page) => grid(page).getByRole("button", { name: "Tümünü temizle" });
const region = (page: Page) => grid(page).locator(".dg-scroll");
const button = (page: Page, name: string) => page.locator(S).getByRole("button", { name, exact: true });

async function open(page: Page) {
  await page.goto(`/${S}`);
  await expect(grid(page)).toHaveAttribute("data-state", "ready");
}

async function countLoads(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { loads: number };
    w.loads = 0;
    window.grids.cipler!.on("load", () => w.loads++);
  });
  return () => page.evaluate(() => (window as unknown as { loads: number }).loads);
}

test("chips show the applied values; × and clear all empty the fields with one load each", async ({ page }) => {
  await open(page);
  await expect(chips(page)).toHaveCount(0);
  await page.locator("#fc-durum").selectOption("acik");
  await expect(chip(page, "durum").locator(".dg-filter-chip-col")).toHaveText("Durum");
  await expect(chip(page, "durum").locator(".dg-filter-chip-value")).toHaveText("Açık");
  await expect(clearAll(page)).toHaveCount(0);
  await expect(remove(page, "durum")).toHaveAccessibleName("Kaldır: Durum");
  await expect(remove(page, "durum")).toHaveCSS("cursor", "pointer");
  await expect(remove(page, "durum").locator("svg")).toBeVisible();

  await page.locator("#fc-birim").selectOption({ index: 1 });
  const unit = await page.locator("#fc-birim").inputValue();
  await expect(chip(page, "birim").locator(".dg-filter-chip-value")).toHaveText(unit);
  await page.locator("#fc-min").fill("100");
  await expect(chip(page, "tutar").locator(".dg-filter-chip-value")).toHaveText("en az 100");
  await expect(chips(page)).toHaveCount(3);

  const loads = await countLoads(page);
  await remove(page, "durum").click();
  await expect(page.locator("#fc-durum")).toHaveValue("");
  await expect(chips(page)).toHaveCount(2);
  await expect(remove(page, "birim")).toBeFocused();
  expect(await loads()).toBe(1);

  await clearAll(page).click();
  await expect(chips(page)).toHaveCount(0);
  await expect(page.locator("#fc-birim")).toHaveValue("");
  await expect(page.locator("#fc-min")).toHaveValue("");
  await expect(region(page)).toBeFocused();
  expect(await loads()).toBe(2);
});

test("removing the last chip leaves the focus on the table, not on the body", async ({ page }) => {
  await open(page);
  await page.locator("#fc-durum").selectOption("tamam");
  await expect(chips(page)).toHaveCount(1);
  await remove(page, "durum").focus();
  await page.keyboard.press("Enter");
  await expect(chips(page)).toHaveCount(0);
  await expect(page.locator("#fc-durum")).toHaveValue("");
  await expect(region(page)).toBeFocused();
});

test("clear all empties only the fields that have a chip", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(async (src) => {
    const lib = await import(src);
    document.body.innerHTML = `<main style="padding:16px;max-width:760px">
      <input id="f-ad" aria-label="Ad" value="">
      <select id="f-birim" aria-label="Birim"><option value="">Tümü</option><option value="R.P.D.">R.P.D.</option></select>
      <select id="f-durum" aria-label="Durum"><option value="">Tümü</option><option value="acik">Açık</option></select>
      <input id="f-not" aria-label="Not" value="">
      <table id="fc"></table></main>`;
    new lib.Datagrid("#fc", {
      label: "Çipler",
      columns: [lib.column.text("ad", { title: "Ad" })],
      use: [
        lib.arraySource([{ id: 1, ad: "Jill Valentine", birim: "R.P.D.", durum: "acik", not: "x" }]),
        lib.filterPanel({ fields: { ad: "#f-ad", birim: "#f-birim", durum: "#f-durum", not: "#f-not" } }),
        // `birim` is excluded; `not` belongs to a group that draws no chip
        lib.filterChips({ exclude: ["birim"], groups: { gizli: { label: "Gizli", keys: ["not"], text: () => null } } }),
      ],
    });
  }, entry);
  const g = page.locator(".dg");
  await page.locator("#f-birim").selectOption("R.P.D.");
  await page.locator("#f-durum").selectOption("acik");
  await page.locator("#f-ad").fill("Jill");
  await page.locator("#f-not").fill("x");
  await expect(g.locator(".dg-filter-chip")).toHaveCount(2);
  await g.getByRole("button", { name: "Tümünü temizle" }).click();
  await expect(g.locator(".dg-filter-chip")).toHaveCount(0);
  await expect(page.locator("#f-ad")).toHaveValue("");
  await expect(page.locator("#f-durum")).toHaveValue("");
  await expect(page.locator("#f-birim")).toHaveValue("R.P.D.");
  await expect(page.locator("#f-not")).toHaveValue("x");
});

test("a page element moves into the toolbar, goes home on destroy and returns on a new grid", async ({ page }) => {
  await open(page);
  const inToolbar = grid(page).locator('.dg-slot[data-slot="end"] > #fc-ekstra');
  const atHome = page.locator(`${S} .demo-tools > #fc-ekstra`);
  await expect(inToolbar).toBeVisible();
  await expect(atHome).toHaveCount(0);
  await inToolbar.locator("select").selectOption("Özet görünümü");

  await button(page, "grid'i yok et").click();
  await expect(grid(page)).toHaveCount(0);
  await expect(atHome).toBeVisible();
  await expect(atHome).not.toHaveAttribute("data-dg-order", /.*/);
  await expect(atHome.locator("select")).toHaveValue("Özet görünümü");

  await button(page, "yeniden kur").click();
  await expect(grid(page)).toHaveAttribute("data-state", "ready");
  await expect(inToolbar).toBeVisible();
  await expect(atHome).toHaveCount(0);
  await expect(page.locator("#fc-ekstra")).toHaveCount(1);
});
