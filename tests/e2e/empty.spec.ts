import { test, expect, type Page } from "@playwright/test";
import { ready, axe } from "./helpers";

const S = "#bos-durum";
const none = (page: Page) => page.locator(`${S} .dg:has(#g-bos)`);
const filtered = (page: Page) => page.locator(`${S} .dg:has(#g-bos-suzgec)`);
const log = (page: Page, n: number) => page.locator(`${S} .demo-log`).nth(n);

/** Counts the loads of the filtered grid from now on. */
const countLoads = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { loads: number };
    w.loads = 0;
    window.grids.bosSuzgec!.on("load", () => w.loads++);
  });
const loads = (page: Page) => page.evaluate(() => (window as unknown as { loads: number }).loads);

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

/** `paused`: the clock stands still, so the auto refresh only ticks when a test moves it. */
async function open(page: Page, paused = false) {
  if (paused) await page.clock.install({ time: new Date("2026-05-04T09:00:00") });
  await page.goto(`/${S}`);
  await ready(page, "bos-durum");
  await expect(filtered(page)).toHaveAttribute("data-state", "ready");
  if (paused) await page.clock.pauseAt(new Date("2026-05-04T10:00:00"));
}

test("actions of an empty list: a handler button and a real link that stays a button", async ({ page }) => {
  await open(page);
  const g = none(page);
  await expect(g.locator(".dg-state-title")).toBeVisible();
  await g.getByRole("button", { name: "Yeni kayıt" }).click();
  await expect(log(page, 0)).toContainText("Yeni kayıt tıklandı");

  await page.addStyleTag({ content: "a:hover { color: red; text-decoration: underline; }" });
  const link = g.getByRole("link", { name: "Rehber" });
  await expect(link).toHaveAttribute("href", "#genel-bakis");
  const color = await link.evaluate((el) => getComputedStyle(el).color);
  await link.hover();
  await expect(link).toHaveCSS("cursor", "pointer");
  await expect(link).toHaveCSS("text-decoration-line", "none");
  await expect(link).toHaveCSS("color", color);
});

test("Clear filters brings the rows back with one load and keeps the focus on the table", async ({ page }) => {
  await open(page, true);
  const g = filtered(page);
  await page.getByRole("button", { name: "eşleşmeyen filtre uygula" }).click();
  await expect(g.locator(".dg-state-title")).toBeVisible();
  await expect(page.locator("#bd-ad")).toHaveValue("Nemesis");
  await countLoads(page);
  await g.getByRole("button", { name: "Filtreleri temizle" }).click();
  await expect(g.locator('tbody td[data-key="ad"]')).toHaveCount(5);
  await expect(page.locator("#bd-ad")).toHaveValue("");
  await expect(g.locator(".dg-scroll")).toBeFocused();
  // a debounced reload from the panel would show up now
  await page.clock.runFor(1000);
  expect(await loads(page)).toBe(1);
});

test("a silent refresh leaves the focused button of the empty state alone", async ({ page }) => {
  await open(page, true);
  const g = filtered(page);
  await page.getByRole("button", { name: "eşleşmeyen filtre uygula" }).click();
  const btn = g.getByRole("button", { name: "Arama ipuçları" });
  await btn.focus();
  await expect(btn).toBeFocused();
  await countLoads(page);
  await page.clock.runFor(11_000);
  await expect.poll(() => loads(page)).toBe(2);
  await expect(btn).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(log(page, 1)).toContainText("Arama ipuçları tıklandı");
});

test("axe: both empty states in both themes", async ({ page }) => {
  await open(page);
  await page.getByRole("button", { name: "eşleşmeyen filtre uygula" }).click();
  await expect(filtered(page).locator(".dg-state-title")).toBeVisible();
  await axe(page, S);
  await page.locator("#ctl-theme").selectOption("dark");
  await axe(page, S);
});
