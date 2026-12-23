import { test, expect, type Locator, type Page } from "@playwright/test";
import { axe } from "./helpers";

const S = "#kayitli-filtreler";
const G1 = `${S} .dg:has(#g-kayitli)`;
const G2 = `${S} .dg:has(#g-kayitli-sunucu)`;
const KEY = "dg:sf:1:kayitli:/";

const g1 = (page: Page) => page.locator(G1);
const g2 = (page: Page) => page.locator(G2);
const log1 = (page: Page) => page.locator(`${S} .demo-log`).nth(0);
const log2 = (page: Page) => page.locator(`${S} .demo-log`).nth(1);
const trigger = (g: Locator) => g.locator(".dg-saved-trigger");
const badge = (g: Locator) => trigger(g).locator(".dg-btn-badge");
const triggerText = (g: Locator) => trigger(g).locator(".dg-btn-text");
const panel = (g: Locator) => g.locator(".dg-saved");
const rows = (g: Locator) => panel(g).locator(".dg-saved-row");
const row = (g: Locator, name: string) => rows(g).filter({ has: g.page().locator(".dg-panel-item-label").getByText(name, { exact: true }) });
const saveButton = (g: Locator) => panel(g).locator('[data-act="save"]');
const nameBox = (g: Locator) => panel(g).getByLabel("Filtre adı");
const cells = (g: Locator, key: string) => g.locator(`tbody td[data-key="${key}"]`).allInnerTexts();

const RECORDS = [
  { id: "a", name: "Açık işler", values: { panel: { durum: "acik", eksi: null } } },
  { id: "b", name: "Beklemede", values: { panel: { durum: "bekliyor", eksi: null } } },
  { id: "c", name: "Valentine", values: { search: "Valentine" } },
];

/** Puts records into the client grid's storage before the page loads (once per context). */
const seed = (page: Page) =>
  page.addInitScript(
    ([key, value]) => {
      if (!localStorage.getItem(key!)) localStorage.setItem(key!, value!);
    },
    [KEY, JSON.stringify({ v: 1, items: RECORDS })],
  );

async function open(page: Page, path = `/${S}`) {
  await page.goto(path);
  await expect(g1(page)).toHaveAttribute("data-state", "ready");
  await expect(g2(page)).toHaveAttribute("data-state", "ready");
}

/** Saves the current filters of a grid through its menu. */
async function saveAs(g: Locator, name: string) {
  await trigger(g).click();
  await saveButton(g).click();
  await nameBox(g).fill(name);
  await nameBox(g).press("Enter");
  await expect(panel(g)).toBeHidden();
}

async function applySaved(g: Locator, name: string) {
  await trigger(g).click();
  await row(g, name).locator(".dg-saved-apply").click();
  await expect(panel(g)).toBeHidden();
}

async function amountFilter(g: Locator, min: string) {
  await g.locator('th[data-key="tutar"] .dg-colfilter').click();
  await g.locator(".dg-cf-op").selectOption("gte");
  await g.locator(".dg-cf-input").fill(min);
  await g.getByRole("button", { name: "Uygula" }).click();
}

/** The number on the newest "yükleme #n" / "istek #n" line. */
const counter = async (log: Locator, word: "yükleme" | "istek") => Number(new RegExp(`${word} #(\\d+)`).exec((await log.textContent())!)![1]);

async function insideViewport(page: Page, l: Locator) {
  const { width, height } = page.viewportSize()!;
  await expect
    .poll(async () => {
      const b = (await l.boundingBox())!;
      return b.x >= 0 && b.y >= 0 && b.x + b.width <= width && b.y + b.height <= height;
    })
    .toBe(true);
}

const noSideScroll = async (l: Locator) => expect(await l.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);

test.describe("savedFilters", () => {
  test("save: name form, Enter, the trigger shows the name; the record survives a reload", async ({ page }) => {
    await open(page);
    const g = g1(page);
    await page.locator("#kf-durum").selectOption("acik");
    await amountFilter(g, "1.000");
    await trigger(g).click();
    await expect(panel(g)).toContainText("Henüz kayıtlı filtre yok.");
    await saveButton(g).click();
    await expect(nameBox(g)).toBeFocused();
    await expect(nameBox(g)).toHaveValue("");
    await nameBox(g).fill("Açık ve yüksek tutarlı");
    await page.keyboard.press("Enter");
    await expect(panel(g)).toBeHidden();
    await expect(trigger(g)).toBeFocused();
    await expect(triggerText(g)).toHaveText("Açık ve yüksek tutarlı");
    await expect(trigger(g)).toHaveAttribute("data-active", "");
    await expect(log1(page)).toContainText("filtersave: Açık ve yüksek tutarlı · created=true");

    await page.reload();
    await expect(g).toHaveAttribute("data-state", "ready");
    await expect(badge(g)).toHaveText("1");
    await trigger(g).click();
    await expect(row(g, "Açık ve yüksek tutarlı")).toBeVisible();
  });

  test("apply: controls, column chip and rows come back with exactly one load", async ({ page }) => {
    await open(page);
    const g = g1(page);
    await page.locator("#kf-durum").selectOption("acik");
    await amountFilter(g, "1.000");
    await saveAs(g, "Açık ve yüksek tutarlı");

    await page.locator("#kf-durum").selectOption("");
    await g.locator(".dg-filter-chip-x").click();
    await expect(g.locator(".dg-filter-chip")).toHaveCount(0);
    await expect(trigger(g)).not.toHaveAttribute("data-active", /.*/);
    const before = await counter(log1(page), "yükleme");

    await applySaved(g, "Açık ve yüksek tutarlı");
    await expect(log1(page)).toContainText("filterapply: Açık ve yüksek tutarlı");
    await expect(page.locator("#kf-durum")).toHaveValue("acik");
    await expect(g.locator(".dg-filter-chip")).toContainText("Tutar ≥ 1.000");
    await expect(g).toHaveAttribute("data-state", "ready");
    for (const t of await cells(g, "durum")) expect(t).toBe("Açık");
    for (const t of await cells(g, "tutar")) expect(Number(t.replace(/[^\d,-]/g, "").replace(",", "."))).toBeGreaterThanOrEqual(1000);
    expect(await counter(log1(page), "yükleme")).toBe(before + 1);
    await expect(trigger(g)).toHaveAttribute("data-active", "");
    await expect(trigger(g)).not.toHaveAttribute("data-modified", /.*/);
  });

  test("modified → update: the mark shows on the row and the trigger, updating clears it", async ({ page }) => {
    await seed(page);
    await open(page);
    const g = g1(page);
    await applySaved(g, "Açık işler");
    await g.locator(".dg-search-input").fill("Redfield");
    await expect(trigger(g)).toHaveAttribute("data-modified", "");
    await expect(trigger(g)).toHaveAccessibleName("Açık işler (değiştirildi)");
    await trigger(g).click();
    await expect(row(g, "Açık işler").locator(".dg-panel-item-meta")).toHaveText("değiştirildi");
    await panel(g).getByRole("button", { name: "“Açık işler” kaydını güncelle" }).click();
    await expect(panel(g)).toBeHidden();
    await expect(trigger(g)).not.toHaveAttribute("data-modified", /.*/);
    await expect(triggerText(g)).toHaveText("Açık işler");
    await expect(log1(page)).toContainText("filtersave: Açık işler · created=false");
    await trigger(g).click();
    await expect(panel(g).locator(".dg-panel-item-meta")).toHaveCount(0);
    await expect(panel(g).locator('[data-act="update"]')).toHaveCount(0);
  });

  test("rename keeps the focus on the row; delete asks first", async ({ page }) => {
    await seed(page);
    await open(page);
    const g = g1(page);
    await trigger(g).click();
    await row(g, "Beklemede").locator('[data-act="rename"]').click();
    await expect(nameBox(g)).toHaveValue("Beklemede");
    await nameBox(g).fill("Bekleyen işler");
    await nameBox(g).press("Enter");
    await expect(panel(g)).toHaveAttribute("data-view", "list");
    await expect(row(g, "Bekleyen işler").locator('[data-act="rename"]')).toBeFocused();

    const dialog = g.locator("dialog.dg-dialog");
    await row(g, "Bekleyen işler").locator('[data-act="remove"]').click();
    await expect(dialog).toContainText("“Bekleyen işler” kayıtlı filtresi silinsin mi?");
    await dialog.getByRole("button", { name: "Vazgeç" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(trigger(g)).toBeFocused();
    await expect(badge(g)).toHaveText("3");

    await trigger(g).click();
    await row(g, "Bekleyen işler").locator('[data-act="remove"]').click();
    await dialog.getByRole("button", { name: "Sil" }).click();
    await expect(badge(g)).toHaveText("2");
    await expect(trigger(g)).toBeFocused();
    await expect(log1(page)).toContainText("filterremove: Bekleyen işler");
    await trigger(g).click();
    await expect(rows(g)).toHaveCount(2);
    await expect(row(g, "Bekleyen işler")).toHaveCount(0);
  });

  test("same name: the first submit warns, the second replaces", async ({ page }) => {
    await open(page);
    const g = g1(page);
    await page.locator("#kf-durum").selectOption("acik");
    await saveAs(g, "Günlük");
    await page.locator("#kf-durum").selectOption("tamam");
    await trigger(g).click();
    await saveButton(g).click();
    await nameBox(g).fill("günlük");
    await nameBox(g).press("Enter");
    await expect(panel(g).getByRole("alert")).toHaveText("“günlük” adında bir kayıt var. Üzerine yazmak için yeniden kaydedin.");
    await expect(panel(g).getByRole("button", { name: "Üzerine yaz" })).toBeVisible();
    await nameBox(g).press("Enter");
    await expect(panel(g)).toBeHidden();
    await expect(badge(g)).toHaveText("");
    await trigger(g).click();
    await expect(rows(g)).toHaveCount(1);
  });

  test("nothing to save: the button is aria-disabled, explains why and opens no form", async ({ page }) => {
    await open(page);
    const g = g1(page);
    await trigger(g).click();
    await expect(saveButton(g)).toHaveAttribute("aria-disabled", "true");
    await expect(saveButton(g)).toBeFocused();
    await expect(saveButton(g)).toHaveAccessibleDescription("Kaydedilecek filtre yok. Önce bir filtre uygulayın.");
    await expect(panel(g).locator(".dg-saved-hint")).toBeVisible();
    await saveButton(g).click({ force: true });
    await page.keyboard.press("Enter");
    await expect(panel(g)).toHaveAttribute("data-view", "list");
    await expect(panel(g).locator("form")).toHaveCount(0);
  });

  test("keyboard: arrows between rows, Esc, Tab off the end, Esc in the form", async ({ page }) => {
    await seed(page);
    await open(page);
    const g = g1(page);
    const apply = (name: string) => row(g, name).locator(".dg-saved-apply");
    await expect(badge(g)).toHaveText("3");
    await trigger(g).focus();
    await page.keyboard.press("Enter");
    await expect(apply("Açık işler")).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(apply("Beklemede")).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect(apply("Valentine")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(apply("Açık işler")).toBeFocused();
    await page.keyboard.press("End");
    await expect(apply("Valentine")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(g)).toBeHidden();
    await expect(trigger(g)).toBeFocused();

    await page.keyboard.press("Enter");
    await saveButton(g).focus();
    await page.keyboard.press("Tab");
    await expect(panel(g)).toBeHidden();
    await expect(trigger(g)).toBeFocused();

    await page.keyboard.press("Enter");
    await row(g, "Beklemede").locator('[data-act="rename"]').focus();
    await page.keyboard.press("Enter");
    await expect(nameBox(g)).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel(g)).toHaveAttribute("data-view", "list");
    await expect(panel(g)).toBeVisible();
    await expect(row(g, "Beklemede").locator('[data-act="rename"]')).toBeFocused();
  });

  test("permanent indicators: dot, rename and delete are there without hovering", async ({ page }) => {
    await seed(page);
    await open(page);
    const g = g1(page);
    await trigger(g).click();
    await page.mouse.move(0, 0);
    const r = row(g, "Beklemede");
    await expect(r.locator(".dg-saved-dot")).toBeVisible();
    await expect(r.locator('[data-act="rename"] svg')).toBeVisible();
    await expect(r.locator('[data-act="remove"] svg')).toBeVisible();
    for (const sel of [".dg-saved-apply", '[data-act="rename"]', '[data-act="remove"]']) await expect(r.locator(sel)).toHaveCSS("cursor", "pointer");
    await expect(trigger(g)).toHaveCSS("cursor", "pointer");
  });

  test("async store: busy while listing, one request per apply, read-only, errors and retry", async ({ page }) => {
    // the clock stands still so the 300 ms "listing" state can be observed
    await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
    await page.clock.pauseAt(new Date("2026-01-01T00:00:10Z"));
    await page.goto(`/${S}`);
    const g = g2(page);
    await expect(trigger(g)).toHaveAttribute("aria-busy", "true");
    await page.clock.runFor(1000);
    await page.clock.resume();
    await expect(badge(g)).toHaveText("15");
    await expect(trigger(g)).not.toHaveAttribute("aria-busy", /.*/);
    await expect(g).toHaveAttribute("data-state", "ready");

    const before = await counter(log2(page), "istek");
    await applySaved(g, "Ekip: açık işler");
    await expect(page.locator("#kf2-durum")).toHaveValue("acik");
    await expect(triggerText(g)).toHaveText("Ekip: açık işler");
    await expect(g.locator('tbody td[data-key="durum"]')).toHaveText(Array(8).fill("Açık"));
    await expect(g).toHaveAttribute("data-state", "ready");
    expect(await counter(log2(page), "istek")).toBe(before + 1);

    await trigger(g).click();
    const shared = row(g, "Ekip: açık işler");
    await expect(shared).toHaveAttribute("data-readonly", "");
    await expect(shared.locator(".dg-saved-lock")).toBeVisible();
    await expect(shared.locator(".dg-saved-lock")).toContainText("Salt okunur");
    await expect(shared.locator(".dg-saved-act")).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.locator("#kf2-durum").selectOption("tamam");
    await page.getByRole("button", { name: "sonraki işlem hata versin" }).click();
    await trigger(g).click();
    await saveButton(g).click();
    await nameBox(g).fill("Yeni görünüm");
    await nameBox(g).press("Enter");
    await expect(panel(g).locator("form")).toHaveAttribute("aria-busy", "true");
    await expect(panel(g).getByRole("alert")).toHaveText("Sunucu kaydı reddetti.");
    await expect(panel(g).locator("form")).not.toHaveAttribute("aria-busy", /.*/);
    await expect(nameBox(g)).toBeFocused();
    await expect(nameBox(g)).toHaveValue("Yeni görünüm");
    await expect(log2(page)).toContainText("filtererror: save · Sunucu kaydı reddetti.");
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(panel(g)).toBeHidden();

    await page.getByRole("button", { name: "liste hatası + yenile" }).click();
    await trigger(g).click();
    await expect(panel(g).getByRole("alert")).toContainText("Kayıtlı filtreler yüklenemedi.");
    await expect(saveButton(g)).toHaveAttribute("aria-disabled", "true");
    await expect(badge(g)).toHaveText("");
    await panel(g).getByRole("button", { name: "Yeniden dene" }).click();
    await expect(rows(g)).toHaveCount(15);
  });

  test("two grids: separate records, one open menu at a time", async ({ page }) => {
    await open(page);
    await expect(badge(g2(page))).toHaveText("15");
    await page.locator("#kf-durum").selectOption("acik");
    await saveAs(g1(page), "Yalnız birinci");
    await expect(badge(g2(page))).toHaveText("15");
    await trigger(g1(page)).click();
    await expect(panel(g1(page))).toBeVisible();
    await trigger(g2(page)).click();
    await expect(panel(g2(page))).toBeVisible();
    await expect(panel(g1(page))).toBeHidden();
    await expect(row(g2(page), "Yalnız birinci")).toHaveCount(0);
  });

  test("another tab: a record saved there shows up here without a reload", async ({ page, context }) => {
    await open(page);
    const other = await context.newPage();
    await open(other);
    await other.locator("#kf-durum").selectOption("iptal");
    await saveAs(g1(other), "Öteki sekmeden");
    await expect(badge(g1(page))).toHaveText("1");
    await trigger(g1(page)).click();
    await expect(row(g1(page), "Öteki sekmeden")).toBeVisible();
  });

  test("long list and long name: the list scrolls, the foot stays, nothing overflows sideways", async ({ page }) => {
    await open(page);
    const g = g2(page);
    const long = "Gece vardiyasından kalan, henüz onaylanmamış devriye kayıtları";
    await expect(badge(g)).toHaveText("15");
    await trigger(g).click();
    const p = panel(g);
    const list = p.locator(".dg-saved-list");
    expect(await list.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
    expect(await p.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
    await noSideScroll(p);
    await noSideScroll(list);
    await insideViewport(page, p);
    const footInside = async () => {
      const [outer, foot] = [(await p.boundingBox())!, (await p.locator(".dg-saved-foot").boundingBox())!];
      return foot.y >= outer.y && foot.y + foot.height <= outer.y + outer.height + 0.5;
    };
    expect(await footInside()).toBe(true);
    await rows(g).last().locator(".dg-saved-apply").focus();
    expect(await footInside()).toBe(true);

    await row(g, long).locator(".dg-saved-apply").click();
    await expect(triggerText(g)).toHaveText(long);
    const size = await triggerText(g).evaluate((el) => ({
      box: el.getBoundingClientRect().width,
      max: parseFloat(getComputedStyle(el).maxInlineSize),
      cut: el.scrollWidth > el.clientWidth,
      computed: getComputedStyle(el).textOverflow,
    }));
    expect(size.cut).toBe(true);
    expect(size.computed).toBe("ellipsis");
    expect(size.box).toBeLessThanOrEqual(size.max + 0.5);
    await expect(trigger(g)).toHaveAttribute("data-dg-tip", `Kayıtlı filtreler: ${long}`);
    await trigger(g).hover();
    await expect(g.locator(".dg-tip")).toHaveText(`Kayıtlı filtreler: ${long}`);
  });

  /** The focused control lies inside the visible part of the list: above the foot, under the label. */
  const focusInSight = (page: Page) =>
    page.evaluate(() => {
      const el = document.activeElement!.getBoundingClientRect();
      const p = document.activeElement!.closest(".dg-saved")!;
      const list = p.querySelector(".dg-saved-list")!.getBoundingClientRect();
      const foot = p.querySelector(".dg-saved-foot")!.getBoundingClientRect();
      return el.top >= list.top - 0.5 && el.bottom <= Math.min(list.bottom, foot.top) + 0.5;
    });

  /** Walks the whole list down and up with the arrows, checking every step. */
  async function walk(page: Page, g: Locator) {
    const names = panel(g).locator(".dg-saved-apply");
    const n = await names.count();
    await names.first().focus();
    for (let step = 1; step <= n; step++) {
      await page.keyboard.press("ArrowDown");
      await expect(names.nth(step % n)).toBeFocused();
      expect(await focusInSight(page), `down ${step}`).toBe(true);
    }
    for (let step = n - 1; step >= 0; step--) {
      await page.keyboard.press("ArrowUp");
      await expect(names.nth(step)).toBeFocused();
      expect(await focusInSight(page), `up ${step}`).toBe(true);
    }
  }

  test("long list: the focused row is never under the foot, with the hint or the update button", async ({ page }) => {
    await open(page);
    const g = g2(page);
    await expect(badge(g)).toHaveText("15");
    await trigger(g).click();
    await expect(panel(g).locator(".dg-saved-hint")).toBeVisible();
    await walk(page, g);
    await page.keyboard.press("Escape");

    await applySaved(g, "Ekip: açık işler");
    await page.evaluate(() => window.grids.kayitliSunucu!.search("Valentine"));
    await expect(trigger(g)).toHaveAttribute("data-modified", "");
    await trigger(g).click();
    await walk(page, g);
    await axe(page, G2);
  });

  test("short viewport: the foot and some rows stay on screen", async ({ page }) => {
    await page.setViewportSize({ width: 380, height: 400 });
    await open(page);
    const g = g2(page);
    await expect(badge(g)).toHaveText("15");
    // the trigger at the top of the viewport, and a third of the way down
    for (const top of [12, 130]) {
      await trigger(g).evaluate((el, y) => window.scrollBy(0, el.getBoundingClientRect().top - y), top);
      await trigger(g).click();
      await insideViewport(page, panel(g).locator(".dg-saved-foot"));
      await insideViewport(page, rows(g).nth(0));
      await insideViewport(page, rows(g).nth(1));
      await axe(page, G2);
      await walk(page, g);
      await page.keyboard.press("Escape");
    }
  });

  test("a load while the panel is open leaves the list where it was", async ({ page }) => {
    await open(page);
    const g = g2(page);
    await expect(badge(g)).toHaveText("15");
    await trigger(g).click();
    const list = panel(g).locator(".dg-saved-list");
    const scrollTop = () => list.evaluate((el) => el.scrollTop);
    await list.evaluate((el) => {
      el.scrollTop = 120;
      (el as HTMLElement & { mark?: boolean }).mark = true;
    });
    const same = () => list.evaluate((el) => !!(el as HTMLElement & { mark?: boolean }).mark);

    // nothing to redraw
    await page.evaluate(() => window.grids.kayitliSunucu!.reload());
    expect(await same()).toBe(true);
    expect(await scrollTop()).toBe(120);

    // the save button becomes available: redrawn, at the same place, with the focus kept
    const button = rows(g).nth(6).locator('[data-act="rename"]');
    await button.evaluate((el) => el.focus({ preventScroll: true }));
    await page.evaluate(() => window.grids.kayitliSunucu!.filters({ sayfa: "x" }));
    await expect(panel(g).locator(".dg-saved-hint")).toHaveCount(0);
    expect(await same()).toBe(false);
    expect(await scrollTop()).toBe(120);
    await expect(button).toBeFocused();
  });

  test("the active bookmark keeps the accent on hover; forced colors draw no boxes around the icons", async ({ page }) => {
    await seed(page);
    await open(page);
    const g = g1(page);
    await applySaved(g, "Açık işler");
    const icon = trigger(g).locator("svg").first();
    const accent = await trigger(g).evaluate((el) => getComputedStyle(el).color);
    await trigger(g).hover();
    await expect(icon).toHaveCSS("fill", accent);
    await expect(icon).toHaveCSS("stroke", accent);

    await page.emulateMedia({ forcedColors: "active" });
    await trigger(g).click();
    for (const act of ["rename", "remove"]) await expect(row(g, "Açık işler").locator(`[data-act="${act}"]`)).toHaveCSS("border-top-width", "0px");
    await page.keyboard.press("Tab");
    await expect(row(g, "Açık işler").locator('[data-act="rename"]')).toBeFocused();
    await expect(row(g, "Açık işler").locator('[data-act="rename"]')).toHaveCSS("outline-style", "solid");
  });

  test("axe: client grid closed, list, form and form error", async ({ page }) => {
    await seed(page);
    await open(page);
    const g = g1(page);
    await axe(page, G1);
    await applySaved(g, "Açık işler");
    await g.locator(".dg-search-input").fill("Redfield");
    await expect(trigger(g)).toHaveAttribute("data-modified", "");
    await axe(page, G1);
    await trigger(g).click();
    await expect(panel(g).locator(".dg-panel-item-meta")).toBeVisible();
    await axe(page, G1);
    await saveButton(g).click();
    await axe(page, G1);
    await nameBox(g).press("Enter");
    await expect(panel(g).getByRole("alert")).toHaveText("Bir ad yazın.");
    await expect(nameBox(g)).toHaveAttribute("aria-invalid", "true");
    await axe(page, G1);
  });

  test("axe: server grid closed, list, form, save error and list error", async ({ page }) => {
    await open(page);
    const g = g2(page);
    await expect(badge(g)).toHaveText("15");
    await axe(page, G2);
    await page.locator("#kf2-durum").selectOption("tamam");
    await expect(g).toHaveAttribute("data-state", "ready");
    await trigger(g).click();
    await axe(page, G2);
    await saveButton(g).click();
    await axe(page, G2);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "sonraki işlem hata versin" }).click();
    await trigger(g).click();
    await saveButton(g).click();
    await nameBox(g).fill("Yeni görünüm");
    await nameBox(g).press("Enter");
    await expect(panel(g).getByRole("alert")).toHaveText("Sunucu kaydı reddetti.");
    await axe(page, G2);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "liste hatası + yenile" }).click();
    await trigger(g).click();
    await expect(panel(g).getByRole("alert")).toContainText("Kayıtlı filtreler yüklenemedi.");
    await axe(page, G2);
  });

  test("narrow root: the label is visually hidden but still names the button; the panel fits", async ({ page }) => {
    await page.setViewportSize({ width: 380, height: 800 });
    await seed(page);
    await open(page);
    const g = g1(page);
    await expect(g).toHaveAttribute("data-bp", "xs");
    expect((await triggerText(g).boundingBox())!.width).toBeLessThanOrEqual(1);
    const byName = g.getByRole("button", { name: /Kayıtlı filtreler/ });
    await expect(byName).toBeVisible();
    await byName.click();
    await insideViewport(page, panel(g));
    await noSideScroll(panel(g));
    await row(g, "Açık işler").locator(".dg-saved-apply").click();
    await expect(g.getByRole("button", { name: "Açık işler" })).toBeVisible();
  });

  test("RTL, dark theme and forced colors", async ({ page }) => {
    await seed(page);
    await open(page);
    const g = g1(page);
    await applySaved(g, "Açık işler");

    await page.locator("#ctl-dir").selectOption("rtl");
    for (const grid of [g, g2(page)]) {
      await trigger(grid).click();
      await insideViewport(page, panel(grid));
      await noSideScroll(panel(grid));
      await page.keyboard.press("Escape");
    }
    await page.locator("#ctl-dir").selectOption("ltr");

    await page.locator("#ctl-theme").selectOption("dark");
    await axe(page, G1);
    await trigger(g).click();
    await axe(page, G1);
    await page.keyboard.press("Escape");
    await page.locator("#ctl-theme").selectOption("light");

    await page.emulateMedia({ forcedColors: "active" });
    await expect(trigger(g)).toBeVisible();
    await trigger(g).click();
    await expect(row(g, "Açık işler")).toHaveAttribute("data-active", "");
    await expect(row(g, "Açık işler").locator(".dg-saved-dot")).toBeVisible();
    await axe(page, G1);
  });
});
