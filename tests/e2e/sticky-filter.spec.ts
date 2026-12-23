import { test, expect, type Page } from "@playwright/test";

const S = "#kolon-genislik";

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const grid = (page: Page) => page.locator(`${S} .dg:has(#g-genislik-sabit)`);

/** position and viewport top of every filterable header cell */
const heads = (page: Page) =>
  grid(page)
    .locator("thead th.dg-th-filterable")
    .evaluateAll((ths) => ths.map((th) => ({ position: getComputedStyle(th).position, top: Math.round(th.getBoundingClientRect().top) })));

const scrollBody = (page: Page, top: number) =>
  grid(page)
    .locator(".dg-scroll")
    .evaluate((el, y) => {
      el.scrollTop = y;
      return el.scrollTop;
    }, top);

test("maxHeight + column filters: the filterable header cells stay at the top of the scrolling body", async ({ page }) => {
  await page.goto(`/${S}`);
  const g = grid(page);
  await expect(g).toHaveAttribute("data-state", "ready");
  await g.locator(".dg-scroll").scrollIntoViewIfNeeded();
  const before = await heads(page);
  expect(before.length).toBeGreaterThan(0);
  for (const h of before) expect(h.position).toBe("sticky");

  expect(await scrollBody(page, 200)).toBe(200);
  await expect.poll(() => heads(page)).toEqual(before);
  // and on top of the rows passing under them
  const covered = await g.locator("thead th.dg-th-filterable").first().evaluate((th) => {
    const r = th.getBoundingClientRect();
    return th.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  });
  expect(covered).toBe(true);

  // control: with a rule that out-ranks the sticky header the same cells scroll away
  await page.addStyleTag({ content: ".dg-table > thead > tr > th.dg-th-filterable { position: relative; }" });
  await expect.poll(async () => (await heads(page)).map((h) => h.position)).toEqual(before.map(() => "relative"));
  for (const [i, h] of (await heads(page)).entries()) expect(h.top).toBeLessThan(before[i]!.top - 100);
});
