import { test, expect, type Locator, type Page } from "@playwright/test";
import { axe } from "./helpers";

const S = "#sekmeler";

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const server = (page: Page) => page.locator(`${S} .dg:has(#g-sekmeler)`);
const narrow = (page: Page) => page.locator(`${S} .dg:has(#g-sekmeler-dar)`);
const tab = (g: Locator, id: string) => g.locator(`.dg-tab[data-tab="${id}"]`);
const count = (g: Locator, id: string) => tab(g, id).locator(".dg-tab-count");
const statuses = (g: Locator) => g.locator('tbody td[data-key="durum"]');
const log = async (page: Page) => (await page.locator(`${S} .demo-log`).textContent()) ?? "";
const requests = async (page: Page) => (await log(page)).match(/istek #\d+/g)?.length ?? 0;

async function open(page: Page) {
  await page.goto(`/${S}`);
  await expect(server(page)).toHaveAttribute("data-state", "ready");
  await expect(narrow(page)).toHaveAttribute("data-state", "ready");
}

test("badges carry the counts of the response; a tab loads once, filters and keeps the focus", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await open(page);
  const g = server(page);
  await expect(count(g, "hepsi")).toHaveText("64");
  for (const id of ["acik", "bekliyor", "tamam"]) await expect(count(g, id)).toHaveText(/^[1-9]\d*$/);
  const total = Number(await count(g, "acik").textContent());
  expect(await requests(page)).toBe(1);

  await tab(g, "acik").click();
  await expect(tab(g, "acik")).toHaveAttribute("aria-pressed", "true");
  await expect(tab(g, "hepsi")).toHaveAttribute("aria-pressed", "false");
  await expect(statuses(g)).toHaveText(Array(6).fill("Açık"));
  await expect(g).toHaveAttribute("data-state", "ready");
  await expect(tab(g, "acik")).toBeFocused();
  await page.clock.runFor(1000); // a late, debounced second load would show up here
  expect(await requests(page)).toBe(2);
  // the badge and the filtered total of that one request agree
  expect(await log(page)).toContain(`istek #2: start=0 length=6 · ${total} kayıt`);
});

test("the tab is in the URL and pressed again after a reload", async ({ page }) => {
  await open(page);
  const g = server(page);
  await tab(g, "bekliyor").click();
  await expect(tab(g, "bekliyor")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/sekmeler\.f\.durum=bekliyor/);

  await page.reload();
  await expect(g).toHaveAttribute("data-state", "ready");
  await expect(tab(g, "bekliyor")).toHaveAttribute("aria-pressed", "true");
  await expect(tab(g, "hepsi")).toHaveAttribute("aria-pressed", "false");
  await expect(statuses(g).first()).toHaveText("Beklemede");
  for (const t of await statuses(g).allInnerTexts()) expect(t).toBe("Beklemede");

  await tab(g, "hepsi").click();
  await expect(tab(g, "hepsi")).toHaveAttribute("aria-pressed", "true");
  await expect(page).not.toHaveURL(/f\.durum/);
});

test("380 px: the strip scrolls by itself and keeps the pressed tab in sight", async ({ page }) => {
  await page.setViewportSize({ width: 380, height: 800 });
  await open(page);
  const g = narrow(page);
  const strip = g.locator(".dg-tabs");
  await expect(count(g, "hepsi")).toHaveText("48");
  expect(await strip.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
  const pageOverflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await pageOverflow()).toBeLessThanOrEqual(0);

  /** the tab lies inside the visible part of the strip */
  const inSight = (id: string) =>
    tab(g, id).evaluate((el) => {
      const a = el.getBoundingClientRect();
      const box = el.parentElement!.getBoundingClientRect();
      return a.left >= box.left - 0.5 && a.right <= box.right + 0.5;
    });
  const last = (await g.locator(".dg-tab").last().getAttribute("data-tab"))!;
  expect(await inSight(last)).toBe(false);
  // applied through the API: nothing but the module itself scrolls the strip
  await page.evaluate((id) => (window.grids.sekmelerDar as unknown as { tabs: { apply(id: string): void } }).tabs.apply(id), last);
  await expect(tab(g, last)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => inSight(last)).toBe(true);
  expect(await strip.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
  expect(await pageOverflow()).toBeLessThanOrEqual(0);
});

test("axe in light and dark; buttons without hovering; the pressed tab in forced colors", async ({ page }) => {
  await open(page);
  const g = server(page);
  await expect(count(g, "hepsi")).toHaveText("64");
  await tab(g, "acik").click();
  await expect(statuses(g).first()).toHaveText("Açık");
  await expect(g).toHaveAttribute("data-state", "ready");
  await page.mouse.move(0, 0);
  await axe(page, `${S} .dg`);
  await page.locator("#ctl-theme").selectOption("dark");
  await axe(page, `${S} .dg`);
  await page.locator("#ctl-theme").selectOption("light");

  const idle = tab(g, "tamam");
  await expect(idle).toHaveCSS("cursor", "pointer");
  await expect(idle).toHaveCSS("border-top-style", "solid");
  await expect(idle).toHaveCSS("border-top-width", "1px");
  await expect(idle).not.toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");

  await page.emulateMedia({ forcedColors: "active" });
  const pressed = tab(g, "acik");
  await expect(pressed).toHaveCSS("border-bottom-width", "3px");
  await expect(idle).toHaveCSS("border-bottom-width", "1px");
  const color = (l: Locator) => l.evaluate((el) => getComputedStyle(el).borderBottomColor);
  expect(await color(pressed)).not.toBe(await color(idle));
  await axe(page, `${S} .dg`);
});
