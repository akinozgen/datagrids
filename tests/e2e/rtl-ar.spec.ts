import { test, expect, type Locator, type Page } from "@playwright/test";
import { axe, flatten } from "./helpers";

const S = "#rtl-ar";

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const grid = (page: Page) => page.locator(`${S} .dg`);
const box = async (l: Locator) => (await l.boundingBox())!;

async function open(page: Page) {
  await page.goto(`/${S}`);
  await expect(grid(page)).toHaveAttribute("data-state", "ready");
}

test("Arabic search box, pager and empty state; mirrored pager buttons", async ({ page }) => {
  await open(page);
  const g = grid(page);
  const search = g.locator(".dg-search-input");
  await expect(search).toHaveAttribute("placeholder", "بحث…");
  await expect(search).toHaveAccessibleName("بحث");

  const next = g.locator('.dg-pager-btn[data-go="next"]');
  const prev = g.locator('.dg-pager-btn[data-go="prev"]');
  await expect(next).toHaveAccessibleName("الصفحة التالية");
  await expect(next.locator("svg")).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)");
  await expect(prev.locator("svg")).toHaveCSS("transform", "matrix(-1, 0, 0, 1, 0, 0)");
  expect((await box(next)).x).toBeLessThan((await box(prev)).x);

  await search.fill("zzzz");
  await expect(g).toHaveAttribute("data-state", "empty");
  await expect(g.locator(".dg-state-title")).toHaveText("لا توجد نتائج مطابقة");
  await expect(g.locator(".dg-state-text")).toHaveText("جرّب عبارة بحث أخرى.");
  await expect(g.getByRole("button", { name: "مسح البحث" }).last()).toBeVisible();
});

test("the parts run right to left and pass axe", async ({ page }) => {
  await open(page);
  const g = grid(page);
  const first = g.locator("tbody tr").first();

  const copy = await box(first.locator('td[data-key="kayit"] .dg-copy'));
  const value = await box(first.locator('td[data-key="kayit"] .dg-cell-value'));
  expect(copy.x + copy.width).toBeLessThanOrEqual(value.x + 0.5);

  // a partly filled bar: the fill starts at the right edge
  const meters = await g.locator("tbody .dg-meter-bar").evaluateAll((bars) =>
    bars.map((bar) => {
      const b = bar.getBoundingClientRect();
      const f = bar.firstElementChild!.getBoundingClientRect();
      return { share: f.width / b.width, right: b.right - f.right, left: f.left - b.left };
    }),
  );
  const partial = meters.filter((m) => m.share > 0.05 && m.share < 0.95);
  expect(partial.length).toBeGreaterThan(0);
  for (const m of partial) {
    expect(Math.abs(m.right)).toBeLessThanOrEqual(0.5);
    expect(m.left).toBeGreaterThan(1);
  }

  const time = first.locator('td[data-key="tarih"] time.dg-reltime');
  await expect(time).toHaveCSS("direction", "rtl");
  await expect(time).toHaveText(/[\u0600-\u06FF]/);

  const tabs = g.locator(".dg-tab");
  await expect(tabs.first()).toContainText("الكل");
  expect((await box(tabs.first())).x).toBeGreaterThan((await box(tabs.nth(1))).x);

  await page.mouse.move(0, 0);
  await flatten(page);
  await axe(page, `${S} .dg`);
});
