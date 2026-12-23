import { test, expect, type Locator, type Page } from "@playwright/test";
import { axe, flatten } from "./helpers";

const S = "#hucre-duzenle";
const DENIED = "Sunucu reddetti: bu kayıt için sağlık raporu eksik.";
const LOCKED = "Kilitli kayıt: yalnız yönetici değiştirebilir";

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

const grid = (page: Page) => page.locator(`${S} .dg`);
const banner = (page: Page) => grid(page).locator(".dg-banner[role=alert]");
const dialog = (page: Page) => grid(page).locator("dialog.dg-dialog");
const button = (page: Page, name: string) => page.locator(S).getByRole("button", { name, exact: true });
const toggle = (row: Locator, key: "aktif" | "nobet") => row.locator(`td[data-key="${key}"] .dg-switch`);
const select = (row: Locator) => row.locator('td[data-key="durum"] .dg-cell-select');
/** the save requests the demo server has received so far */
const requests = async (page: Page) => ((await page.locator(`${S} .demo-log`).textContent()) ?? "").match(/istek #\d+/g)?.length ?? 0;

/** `frozen`: the page clock stands still, so a save stays in flight until the test runs it on. */
async function open(page: Page, frozen = false) {
  if (frozen) await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.goto(`/${S}`);
  await expect(grid(page)).toHaveAttribute("data-state", "ready");
  if (frozen) await page.clock.pauseAt(new Date("2026-01-01T01:00:00Z"));
}

/** A row pinned by its key (a row that is saving looks locked for a moment). */
async function pick(page: Page, locked = false) {
  const state = locked ? '[aria-disabled="true"]' : ":not([aria-disabled])";
  const found = grid(page).locator(`tbody tr:has(td[data-key="aktif"] .dg-switch${state})`).first();
  const key = await found.getAttribute("data-key");
  return { key: key!, row: grid(page).locator(`tbody tr[data-key="${key}"]`) };
}

const checked = async (l: Locator) => (await l.getAttribute("aria-checked")) === "true";

async function otherOption(s: Locator) {
  await s.focus(); // the choices are filled in on focus
  return s.evaluate((el: HTMLSelectElement) => Array.from(el.options).find((o) => o.value !== el.value && !o.disabled)!.value);
}

/** Counts the loads of the grid from here on. */
async function countLoads(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { loads: number };
    w.loads = 0;
    window.grids.duzenle!.on("load", () => w.loads++);
  });
  return () => page.evaluate(() => (window as unknown as { loads: number }).loads);
}

test("switch: a click and Space each save once, the focus stays on the switch", async ({ page }) => {
  await open(page);
  const { key, row } = await pick(page);
  const sw = toggle(row, "aktif");
  const was = await checked(sw);
  await expect(sw).toHaveCSS("cursor", "pointer");

  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", String(!was));
  await expect(sw).not.toHaveAttribute("aria-busy", /.*/);
  await expect(sw).toBeFocused();
  expect(await requests(page)).toBe(1);
  await expect(page.locator(`${S} .demo-log`)).toContainText(`aktif: ${String(was)} → ${String(!was)}`);

  await page.keyboard.press("Space");
  await expect(sw).toHaveAttribute("aria-checked", String(was));
  await expect(sw).not.toHaveAttribute("aria-busy", /.*/);
  await expect(sw).toBeFocused();
  expect(await requests(page)).toBe(2);
  await expect(grid(page).locator(`tbody tr[data-key="${key}"]`)).not.toHaveAttribute("data-dg-saving", /.*/);
});

test("a failed save puts the old value back and shows why", async ({ page }) => {
  await open(page, true);
  const { row } = await pick(page);
  const sw = toggle(row, "aktif");
  const was = await checked(sw);

  await button(page, "sıradaki kayıt hata versin").click();
  await sw.click();
  await expect(sw).toHaveAttribute("aria-checked", String(!was));
  await expect(sw).toHaveAttribute("aria-busy", "true");
  await page.clock.runFor(400);
  await expect(sw).toHaveAttribute("aria-checked", String(was));
  await expect(sw).not.toHaveAttribute("aria-busy", /.*/);
  await expect(banner(page)).toContainText("Bağlantı koptu, kayıt yapılamadı.");

  const duty = toggle(row, "nobet");
  const before = await checked(duty);
  await button(page, "422 dönsün").click();
  await duty.click();
  await dialog(page).getByRole("button", { name: "Onayla" }).click();
  await expect(duty).toHaveAttribute("aria-busy", "true");
  await page.clock.runFor(400);
  await expect(duty).toHaveAttribute("aria-checked", String(before));
  await expect(duty).not.toHaveAttribute("aria-busy", /.*/);
  await expect(banner(page)).toContainText(DENIED);
});

test("three quick clicks send a single request", async ({ page }) => {
  await open(page, true);
  const { row } = await pick(page);
  const sw = toggle(row, "aktif");
  const was = await checked(sw);
  await sw.scrollIntoViewIfNeeded();
  const box = (await sw.boundingBox())!;
  for (let i = 0; i < 3; i++) await page.mouse.click(box.x + box.width / 4, box.y + box.height / 2);
  await expect(sw).toHaveAttribute("aria-busy", "true");
  await expect(sw).toHaveAttribute("aria-checked", String(!was));
  expect(await requests(page)).toBe(1);
  await page.clock.runFor(1000);
  await expect(sw).not.toHaveAttribute("aria-busy", /.*/);
  await expect(sw).toHaveAttribute("aria-checked", String(!was));
  expect(await requests(page)).toBe(1);
});

test("a column with a question saves only after the confirmation", async ({ page }) => {
  await open(page);
  const { key, row } = await pick(page);
  const sw = toggle(row, "nobet");
  const was = await checked(sw);

  await sw.click();
  await expect(dialog(page)).toContainText("için nöbet durumu değiştirilsin mi?");
  await dialog(page).getByRole("button", { name: "Vazgeç" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(sw).toHaveAttribute("aria-checked", String(was));
  expect(await requests(page)).toBe(0);

  await sw.click();
  await dialog(page).getByRole("button", { name: "Onayla" }).click();
  await expect(sw).toHaveAttribute("aria-checked", String(!was));
  await expect(sw).not.toHaveAttribute("aria-busy", /.*/);
  await expect(page.locator(`${S} .demo-log`)).toContainText(`POST /v3/personel/${key}/nobet {"nobet":${String(!was)}}`);
  expect(await requests(page)).toBe(1);
});

test("a locked row: inactive switch, the reason in the tooltip, nothing is saved", async ({ page }) => {
  await open(page);
  const locked = await pick(page, true);
  const sw = toggle(locked.row, "aktif");
  const duty = toggle(locked.row, "nobet");
  const was = await checked(sw);
  await expect(sw).toHaveAttribute("aria-disabled", "true");
  await expect(sw).toHaveCSS("cursor", "not-allowed");
  await sw.hover();
  await expect(grid(page).locator(".dg-tip")).toHaveText(LOCKED);

  // forced: an aria-disabled control counts as disabled for Playwright, a person can still click it
  await sw.click({ force: true });
  await sw.focus();
  await page.keyboard.press("Space");
  await duty.click({ force: true });
  await expect(dialog(page)).toHaveCount(0);
  await expect(sw).toHaveAttribute("aria-checked", String(was));

  const free = await pick(page);
  await toggle(free.row, "aktif").click();
  await expect(toggle(free.row, "aktif")).not.toHaveAttribute("aria-busy", /.*/);
  expect(await requests(page)).toBe(1);
});

test("select: a new choice is saved, a failure brings the old one back", async ({ page }) => {
  await open(page);
  const { key, row } = await pick(page);
  const s = select(row);
  const first = await otherOption(s);
  await s.selectOption(first);
  await expect(s).toHaveValue(first);
  await expect(s).not.toHaveAttribute("aria-busy", /.*/);
  await expect(page.locator(`${S} .demo-log`)).toContainText(`PATCH /v3/personel/${key}/durum {"durum":"${first}"}`);
  await expect(page.locator(`${S} .demo-log`)).toContainText(`→ ${first}`);

  await button(page, "sıradaki kayıt hata versin").click();
  const second = await otherOption(s);
  await s.selectOption(second);
  await expect(banner(page)).toBeVisible();
  await expect(s).toHaveValue(first);
  await expect(s).not.toHaveAttribute("aria-busy", /.*/);
  expect(await requests(page)).toBe(2);
});

test("a closed select: arrows and letters save nothing, focusing it does not change its width", async ({ page }) => {
  await open(page);
  const { row } = await pick(page);
  const s = select(row);
  await s.scrollIntoViewIfNeeded();
  const value = await s.inputValue();
  const width = (await s.boundingBox())!.width;

  await s.focus();
  await expect(s).toHaveAttribute("data-filled", "");
  expect(Math.abs((await s.boundingBox())!.width - width)).toBeLessThanOrEqual(2);

  for (const key of ["ArrowDown", "ArrowUp", "End", "Home", "b", "t", "a"]) {
    await s.focus();
    await page.keyboard.press(key);
    await page.keyboard.press("Escape"); // closes the list if the key opened it
    await expect(s).toHaveValue(value);
  }

  // a real choice afterwards is the first and only request
  const next = await otherOption(s);
  await s.selectOption(next);
  await expect(s).toHaveValue(next);
  await expect(s).not.toHaveAttribute("aria-busy", /.*/);
  expect(await requests(page)).toBe(1);
});

test("a silent reload during a save keeps the pending value, which then stays", async ({ page }) => {
  await open(page, true);
  const { row } = await pick(page);
  const sw = toggle(row, "aktif");
  const was = await checked(sw);
  const loads = await countLoads(page);

  await sw.click();
  await expect(sw).toHaveAttribute("aria-busy", "true");
  await button(page, "sessiz yenile").click();
  await expect.poll(loads).toBe(1); // the server still holds the old value
  await expect(sw).toHaveAttribute("aria-checked", String(!was));
  await expect(sw).toHaveAttribute("aria-busy", "true");
  await expect(row).toHaveAttribute("data-dg-saving", "");

  await page.clock.runFor(400);
  await expect(sw).not.toHaveAttribute("aria-busy", /.*/);
  await expect(row).not.toHaveAttribute("data-dg-saving", /.*/);
  await expect(sw).toHaveAttribute("aria-checked", String(!was));

  await button(page, "sessiz yenile").click();
  await expect.poll(loads).toBeGreaterThanOrEqual(2);
  await expect(sw).toHaveAttribute("aria-checked", String(!was));
  expect(await requests(page)).toBe(1);
});

test("a reload after the save redraws the row and the focus stays in the cell", async ({ page }) => {
  await open(page);
  const { row } = await pick(page);
  const sw = toggle(row, "aktif");
  const loads = await countLoads(page);

  await sw.focus();
  await page.keyboard.press("Space");
  await expect(sw).not.toHaveAttribute("aria-busy", /.*/);
  const old = await sw.elementHandle();
  await page.evaluate(() => window.grids.duzenle!.reload({ keepPage: true, silent: true }));
  await expect.poll(loads).toBeGreaterThanOrEqual(1);
  expect(await old!.evaluate((el) => el.isConnected)).toBe(false);
  await expect(sw).toBeFocused();

  // a press elsewhere lets go of it
  await page.locator(`${S} .demo-log`).click();
  await page.evaluate(() => window.grids.duzenle!.reload({ keepPage: true, silent: true }));
  await expect.poll(loads).toBeGreaterThanOrEqual(2);
  await expect(sw).not.toBeFocused();
});

test("axe in light and dark, forced colors, the knob's side in RTL", async ({ page }) => {
  await open(page);
  await flatten(page);
  await axe(page, `${S} .dg`);
  await page.locator("#ctl-theme").selectOption("dark");
  await axe(page, `${S} .dg`);
  await page.locator("#ctl-theme").selectOption("light");

  const on = grid(page).locator('.dg-switch[aria-checked="true"]:not([aria-disabled])').first();
  const off = grid(page).locator('.dg-switch[aria-checked="false"]:not([aria-disabled])').first();
  /** where the knob sits: negative = left half of the track, positive = right half */
  const side = (l: Locator) =>
    l.evaluate((el) => {
      const mid = (s: string) => {
        const r = el.querySelector(s)!.getBoundingClientRect();
        return r.left + r.width / 2;
      };
      return Math.sign(mid(".dg-switch-thumb") - mid(".dg-switch-track"));
    });
  expect(await side(on)).toBe(1);
  expect(await side(off)).toBe(-1);
  await page.locator("#ctl-dir").selectOption("rtl");
  await expect.poll(() => side(on)).toBe(-1);
  await expect.poll(() => side(off)).toBe(1);
  await page.locator("#ctl-dir").selectOption("ltr");

  await page.emulateMedia({ forcedColors: "active" });
  for (const sw of [on, off]) {
    await expect(sw.locator(".dg-switch-track")).toHaveCSS("border-top-style", "solid");
    await expect(sw.locator(".dg-switch-track")).toHaveCSS("border-top-width", "1px");
    await expect(sw.locator(".dg-switch-thumb")).toBeVisible();
    const colors = await sw.evaluate((el) => {
      const track = getComputedStyle(el.querySelector(".dg-switch-track")!);
      return { track: track.backgroundColor, border: track.borderTopColor, thumb: getComputedStyle(el.querySelector(".dg-switch-thumb")!).backgroundColor };
    });
    expect(colors.thumb).not.toBe(colors.track);
    expect(colors.border).not.toBe("rgba(0, 0, 0, 0)");
  }
  await axe(page, `${S} .dg`);
});
