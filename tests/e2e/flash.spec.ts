import { test, expect, type Locator, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { axe, flatten } from "./helpers";

const S = "#degisen";

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const grid = (page: Page) => page.locator(`${S} .dg`);
const button = (page: Page, name: string) => page.locator(S).getByRole("button", { name, exact: true });
const marked = (page: Page) => grid(page).locator("tbody td[data-dg-flash]");

/** Opens the demo with the clock stopped (auto refresh and mark timers wait) and counts loads from there. */
async function open(page: Page) {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.goto(`/${S}`);
  await expect(grid(page)).toHaveAttribute("data-state", "ready");
  await page.clock.pauseAt(new Date("2026-01-01T01:00:00Z"));
  await expect(grid(page)).toHaveAttribute("data-state", "ready");
  await page.evaluate(() => {
    const w = window as unknown as { loads: number };
    w.loads = 0;
    window.grids.degisen!.on("load", () => w.loads++);
  });
  const loads = () => page.evaluate(() => (window as unknown as { loads: number }).loads);
  let seen = 0;
  /** clicks a demo button and waits for the load it causes */
  return async (name: string) => {
    await button(page, name).click();
    await expect.poll(loads).toBe(++seen);
  };
}

/** text of every data cell by "rowKey|colKey" */
const texts = (page: Page) =>
  grid(page)
    .locator("tbody td[data-key]")
    .evaluateAll((tds) => Object.fromEntries(tds.map((td) => [`${td.closest("tr")!.getAttribute("data-key")}|${td.getAttribute("data-key")}`, td.textContent ?? ""])));
const markedIds = (page: Page) => marked(page).evaluateAll((tds) => tds.map((td) => `${td.closest("tr")!.getAttribute("data-key")}|${td.getAttribute("data-key")}`).sort());

/** the contrast verdict on the cell texts, which has to be a real one */
async function cellContrast(page: Page) {
  const r = await new AxeBuilder({ page }).include(`${S} tbody`).withRules(["color-contrast"]).analyze();
  expect(r.violations.flatMap((v) => v.nodes.map((n) => n.html))).toEqual([]);
  // only the currency sign, which has no letters to measure, may stay undecided
  expect(r.incomplete.flatMap((v) => v.nodes.map((n) => n.html)).filter((html) => !html.includes("dg-money-cur"))).toEqual([]);
  const passed = r.passes.flatMap((v) => v.nodes.map((n) => n.html));
  for (const part of ["dg-sub", "dg-link", "dg-money", "dg-cell-value"]) expect(passed.some((html) => html.includes(part)), part).toBe(true);
}

const style = (l: Locator) =>
  l.evaluate((el) => {
    const s = getComputedStyle(el);
    return { animation: s.animationName, outline: s.outlineStyle, width: s.outlineWidth, color: s.outlineColor, background: s.backgroundColor };
  });

test("a silent reload marks exactly the changed cells for a while; paging and sorting mark nothing", async ({ page }) => {
  const press = await open(page);
  const before = await texts(page);
  await press("sessiz yenile");
  const after = await texts(page);
  const changed = Object.keys(after).filter((id) => id in before && before[id] !== after[id]).sort();
  expect(changed.length).toBeGreaterThan(0);
  expect(await markedIds(page)).toEqual(changed);

  await page.clock.runFor(1000);
  await expect(marked(page)).toHaveCount(changed.length);
  await page.clock.runFor(700);
  await expect(marked(page)).toHaveCount(0);

  await press("sayfa 2");
  await expect(grid(page).locator(".dg-pager-input")).toHaveValue("2");
  await expect(marked(page)).toHaveCount(0);

  // the new page is a view of its own: loading it again marks, a new order right after does not
  await press("sessiz yenile");
  expect(await marked(page).count()).toBeGreaterThan(0);
  await press("sırala");
  await expect(grid(page).locator('th[data-key="tutar"]')).toHaveAttribute("aria-sort", /ascending|descending/);
  await expect(marked(page)).toHaveCount(0);
});

test("reduced motion: a static tint and outline instead of the animation", async ({ page }) => {
  const press = await open(page);
  await press("sessiz yenile");
  const cell = marked(page).first();
  const s = await style(cell);
  expect(s.animation).toBe("none");
  expect(s.outline).toBe("solid");
  const plain = await style(grid(page).locator("tbody tr").first().locator('td[data-key="ad"]'));
  expect(s.background).not.toBe(plain.background);
});

test.describe("with motion allowed", () => {
  test.use({ reducedMotion: "no-preference" });

  test("the mark fades with the flash animation", async ({ page }) => {
    const press = await open(page);
    await press("sessiz yenile");
    await expect(marked(page).first()).toHaveCSS("animation-name", "dg-flash");
  });
});

test("axe on the tinted cells in light and dark; a Highlight outline in forced colors", async ({ page }) => {
  // no fake clock here: axe needs running timers, so the mark is put on by hand and nothing takes it off
  await page.goto(`/${S}`);
  await expect(grid(page)).toHaveAttribute("data-state", "ready");
  await page.evaluate(() => (window.grids.degisen as unknown as { autoRefresh: { stop(): void } }).autoRefresh.stop());
  // every data cell, muted text and links included
  await grid(page)
    .locator("tbody tr[data-key] > td[data-key]")
    .evaluateAll((tds) => tds.forEach((td) => td.setAttribute("data-dg-flash", "")));
  const cells = await grid(page).locator("tbody tr[data-key] > td[data-key]").count();
  await expect(marked(page)).toHaveCount(cells);
  await expect(marked(page).locator(".dg-sub").first()).toBeVisible();
  await expect(marked(page).locator("a").first()).toBeVisible();
  await flatten(page);
  await page.mouse.move(0, 0);
  await axe(page, `${S} .dg`);
  await cellContrast(page);
  await page.locator("#ctl-theme").selectOption("dark");
  await axe(page, `${S} .dg`);
  await cellContrast(page);
  await page.locator("#ctl-theme").selectOption("light");
  await expect(marked(page)).toHaveCount(cells);

  await page.emulateMedia({ forcedColors: "active" });
  const highlight = await page.evaluate(() => {
    const probe = document.body.appendChild(document.createElement("div"));
    probe.style.color = "Highlight";
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  const s = await style(marked(page).first());
  expect(s.outline).toBe("solid");
  expect(s.width).toBe("2px");
  expect(s.color).toBe(highlight);
});
