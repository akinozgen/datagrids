import { expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

export async function ready(page: Page, section: string) {
  await expect(page.locator(`#${section} .dg`).first()).toHaveAttribute("data-state", /ready|empty|idle|error/);
}

/**
 * axe cannot judge a text over a gradient, and every body cell has two (separator and hover / selection veil) under
 * the frame's edge shades: without them the contrast of the cells is really measured (on the plain row colour).
 */
export async function flatten(page: Page): Promise<() => Promise<void>> {
  const tag = await page.addStyleTag({
    content: ".dg-frame::before, .dg-frame::after { content: none !important; } .dg-table > tbody > tr > :is(td, th) { background-image: none !important; }",
  });
  return () => tag.evaluate((el) => (el as unknown as Element).remove());
}

export async function axe(page: Page, include: string) {
  const restore = await flatten(page);
  const r = await new AxeBuilder({ page }).include(include).analyze();
  await restore();
  const v = r.violations.map((x) => `${x.id}: ${x.nodes.length} — ${x.help} — ${x.nodes.map((n) => n.target.join(" ")).slice(0, 3).join(" | ")}`);
  expect(v, v.join("\n")).toEqual([]);
}
