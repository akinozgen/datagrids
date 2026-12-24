import { resolve } from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { ready, axe } from "./helpers";

const S = "#hucreler";
const entry = `/@fs${resolve("src/index.ts")}`;

const g1 = (page: Page) => page.locator(`${S} .dg:has(#g-hucreler)`);
const g2 = (page: Page) => page.locator(`${S} .dg:has(#g-hucreler-2)`);
const log1 = (page: Page) => page.locator(`${S} .demo-log`).nth(0);
const log2 = (page: Page) => page.locator(`${S} .demo-log`).nth(1);
const cell = (g: Locator, row: number, key: string) => g.locator("tbody tr:not(.dg-detail-row)").nth(row).locator(`td[data-key="${key}"]`);
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

let errors: string[] = [];
test.use({ permissions: ["clipboard-read", "clipboard-write"] });
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

async function open(page: Page) {
  await page.goto(`/${S}`);
  await ready(page, "hucreler");
  await expect(g2(page)).toHaveAttribute("data-state", "ready");
}

test("the copy button is always visible, copies the value and says so", async ({ page }) => {
  await open(page);
  const td = cell(g1(page), 0, "telefon");
  const btn = td.locator(".dg-copy");
  await expect(btn).toBeVisible();
  await expect(btn).toHaveCSS("opacity", "1");
  await expect(btn).toHaveCSS("visibility", "visible");
  await expect(btn).toHaveCSS("cursor", "pointer");
  const value = (await td.locator(".dg-cell-value").innerText()).trim();
  const icon = () => btn.evaluate((el) => el.innerHTML);
  const before = await icon();
  await btn.click();
  await expect(btn).toHaveAttribute("data-state", "copied");
  expect(await icon()).not.toBe(before);
  await expect(btn).toBeFocused();
  await expect(g1(page).locator(".dg-live")).toHaveText("Kopyalandı");
  expect(await clipboard(page)).toBe(value);
  await expect(log1(page)).toContainText(`copy: ${JSON.stringify(value)}`);
});

test("without the async clipboard the older way still copies", async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { realClipboard: Clipboard }).realClipboard = navigator.clipboard;
    Object.defineProperty(Navigator.prototype, "clipboard", { configurable: true, get: () => undefined });
  });
  await open(page);
  const td = cell(g1(page), 0, "telefon");
  const value = (await td.locator(".dg-cell-value").innerText()).trim();
  await td.locator(".dg-copy").click();
  await expect(td.locator(".dg-copy")).toHaveAttribute("data-state", "copied");
  expect(await page.evaluate(() => (window as unknown as { realClipboard: Clipboard }).realClipboard.readText())).toBe(value);
});

test("a refused copy shows a visible error", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "clipboard", { configurable: true, get: () => undefined });
    document.execCommand = () => false;
  });
  await open(page);
  const btn = cell(g1(page), 0, "telefon").locator(".dg-copy");
  await btn.click();
  const alert = g1(page).getByRole("alert");
  await expect(alert).toBeVisible();
  await expect(alert).toContainText("Kopyalanamadı");
  await expect(btn).not.toHaveAttribute("data-state", "copied");
  await expect(log1(page)).toContainText("copyerror:");
});

test("two lines and clamping: the full text is a tooltip only while it is cut", async ({ page }) => {
  await open(page);
  const g = g1(page);
  const name = cell(g, 0, "ad");
  const value = name.locator(".dg-cell-value");
  const sub = name.locator(".dg-sub");
  const v = (await value.boundingBox())!;
  const s = (await sub.boundingBox())!;
  expect(s.y).toBeGreaterThanOrEqual(v.y + v.height - 1);
  // muted: lighter than the value (light theme)
  const luminance = (l: Locator) =>
    l.evaluate((el) => {
      const c = document.createElement("canvas").getContext("2d")!;
      c.fillStyle = getComputedStyle(el).color;
      c.fillRect(0, 0, 1, 1);
      const [r, gr, b] = c.getImageData(0, 0, 1, 1).data;
      return 0.2126 * r! + 0.7152 * gr! + 0.0722 * b!;
    });
  expect(await luminance(sub)).toBeGreaterThan(await luminance(value));

  const long = Array.from({ length: 30 }, (_, i) => `görev ${i + 1}`).join(" ");
  await page.evaluate((text) => {
    const grid = window.grids.hucreler!;
    const row = grid.viewRows()[0]!;
    row.gorev = text;
    grid.refreshRow(grid.keyOf(row));
  }, long);
  const cut = cell(g, 0, "gorev").locator(".dg-clamp");
  await expect(cut).toHaveText(long);
  const size = await cut.evaluate((el) => ({ h: el.getBoundingClientRect().height, line: parseFloat(getComputedStyle(el).lineHeight), full: el.scrollHeight }));
  expect(size.h).toBeLessThanOrEqual(size.line * 2 + 1);
  expect(size.full).toBeGreaterThan(size.h + 1);
  await cut.hover();
  await expect(g.locator(".dg-tip")).toBeVisible();
  await expect(g.locator(".dg-tip")).toHaveText(long);

  await page.evaluate(() => {
    const grid = window.grids.hucreler!;
    const row = grid.viewRows()[1]!;
    row.gorev = "Kısa";
    grid.refreshRow(grid.keyOf(row));
  });
  const short = cell(g, 1, "gorev").locator(".dg-clamp");
  await short.hover();
  // the cell's own title is what shows; the clamp adds none
  await expect(g.locator(".dg-tip")).toHaveText(/^Mekân: /);
  await expect(short).not.toHaveAttribute("data-dg-tip", /.*/);
});

test("relative time reads as elapsed time, has the full date and keeps itself up to date", async ({ page }) => {
  await page.clock.install();
  await open(page);
  const g = g1(page);
  const time = cell(g, 0, "tarih").locator("time.dg-reltime");
  await expect(time).toHaveText("3 dakika önce");
  await expect(cell(g, 1, "tarih").locator("time")).toHaveText("2 saat önce");
  // under the installed clock the demo page is still laying itself out: the cell can move away from the pointer
  await expect(async () => {
    await page.mouse.move(0, 0);
    await time.hover();
    await expect(g.locator(".dg-tip")).toHaveText(/^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/, { timeout: 1500 });
  }).toPass();
  await page.clock.fastForward("02:00");
  await expect(time).toHaveText("5 dakika önce");
});

test("progress: the fill follows the percentage, caps at the track and takes its tone", async ({ page }) => {
  await open(page);
  const g = g1(page);
  const rows = await page.evaluate(() => window.grids.hucreler!.viewRows().map((r) => (Number(r.kullanim) / Number(r.kota)) * 100));
  const tones = new Set<string>();
  for (const [i, percent] of rows.entries()) {
    const meter = cell(g, i, "kullanim").locator(".dg-meter");
    const m = await meter.evaluate((el) => ({
      fill: el.querySelector(".dg-meter-fill")!.getBoundingClientRect().width,
      track: el.querySelector(".dg-meter-bar")!.getBoundingClientRect().width,
    }));
    expect(Math.abs((m.fill / m.track) * 100 - Math.min(100, percent))).toBeLessThanOrEqual(2);
    const tone = percent >= 95 ? "bad" : percent >= 80 ? "warn" : "ok";
    tones.add(tone);
    await expect(meter).toHaveAttribute("data-tone", tone);
    if (percent > 100) {
      await expect(meter).toHaveAttribute("data-over", "");
      expect(Math.abs(m.fill - m.track)).toBeLessThanOrEqual(1);
    }
  }
  expect([...tones].sort()).toEqual(["bad", "ok", "warn"]);
  expect(rows.some((p) => p > 100)).toBe(true);
});

test("copy does not open a clickable row; the keyboard grid reaches the button", async ({ page }) => {
  // wide enough for every column whatever font the machine has: responsive() folds the ones that do not fit
  await page.setViewportSize({ width: 1700, height: 900 });
  await open(page);
  const g = g2(page);
  await cell(g, 0, "tutar").locator(".dg-copy").click();
  await expect(log2(page)).toContainText("copy:");
  await expect(log2(page)).not.toContainText("rowClick:");
  await cell(g, 0, "ad").click();
  await expect(log2(page)).toContainText("rowClick:");

  // a cell with one widget: the arrows land on the button itself
  await cell(g, 1, "tutar").locator(".dg-copy").focus();
  await page.keyboard.press("ArrowUp");
  await expect(cell(g, 0, "tutar").locator(".dg-copy")).toBeFocused();

  // a link and a copy button: the cell takes focus, Enter steps in, Tab reaches the copy button
  await cell(g, 1, "ad").click();
  const phone = cell(g, 1, "telefon");
  await page.keyboard.press("ArrowRight");
  await expect(phone).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(phone.locator("a")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(phone.locator(".dg-copy")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(phone.locator(".dg-copy")).toHaveAttribute("data-state", "copied");
});

test("keyboard grid: Enter and Tab walk the controls of a header cell", async ({ page }) => {
  await open(page);
  await page.evaluate(async (src) => {
    const dg = await import(src);
    const table = document.createElement("table");
    table.id = "g-e2e-basliklar";
    document.querySelector("#hucreler .demo-card")!.prepend(table);
    new dg.Datagrid(table, {
      name: "e2e-basliklar",
      label: "Başlık kontrolleri",
      columns: [dg.column.text("ad", { title: "Personel" }), dg.column.text("birim", { title: "Birim" })],
      use: [dg.arraySource([{ id: 1, ad: "Jill Valentine", birim: "S.T.A.R.S." }]), dg.colResize(), dg.columnFilters(), dg.keyboardGrid()],
    });
  }, entry);
  const g = page.locator(`${S} .dg:has(#g-e2e-basliklar)`);
  await expect(g).toHaveAttribute("data-state", "ready");
  const th = g.locator('thead th[data-key="ad"]');
  const controls = th.locator("button, [tabindex]");
  await expect(controls).toHaveCount(3);
  // body cell first, then up into the header cell
  await g.locator('tbody td[data-key="ad"]').click();
  await page.keyboard.press("ArrowUp");
  await expect(th).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(controls.nth(0)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(controls.nth(1)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(controls.nth(2)).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(th).toBeFocused();
});

test("responsive: the expand button leaves room for the value and its copy button", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await open(page);
  await page.evaluate(async (src) => {
    const { Datagrid, column, arraySource, responsive } = await import(src);
    const card = document.querySelector("#hucreler .demo-card")!;
    const rows = [0, 1, 2].map((id) => ({ id, kod: ["RPD-2611-ALFA", "UMB-9", "Işık Kulesi"][id], birim: "Şemsiye A.Ş.", b: "0 543 428 93 45", c: "Yeşil Ot teslimatı", d: "12.249,83", e: "Spencer Mansion" }));
    for (const [name, o] of Object.entries({ copy: { copy: true }, sub: { sub: "birim" }, clamp: { clamp: 2 }, both: { copy: true, sub: "birim" } })) {
      const box = document.createElement("div");
      box.className = "e2e-ilk";
      box.style.width = "380px";
      box.innerHTML = "<table></table>";
      card.prepend(box);
      new Datagrid(box.firstElementChild, {
        name: `ilk-${name}`,
        rowKey: "id",
        pager: false,
        columns: [column.text("kod", { title: "Kod", ...o }), ...["b", "c", "d", "e"].map((k) => column.text(k, { title: `${k} kolonu` }))],
        use: [arraySource(rows), responsive()],
      });
    }
  }, entry);
  await expect(page.locator(".e2e-ilk tbody .dg-expand")).toHaveCount(12);
  const over = await page.locator(".e2e-ilk tbody td:has(> .dg-expand)").evaluateAll((cells) =>
    cells.map((td) => {
      const text = document.createRange();
      text.selectNodeContents(td.querySelector(".dg-cell-value, .dg-clamp")!);
      const value = text.getBoundingClientRect();
      const end = td.querySelector(".dg-copy")?.getBoundingClientRect().left ?? td.getBoundingClientRect().right - parseFloat(getComputedStyle(td).paddingRight);
      return Math.max(value.right - end, td.querySelector(".dg-expand")!.getBoundingClientRect().right - value.left);
    }),
  );
  expect(Math.max(...over)).toBeLessThanOrEqual(0.6);
});

test("responsive: the copy button in the detail row works", async ({ page }) => {
  await page.setViewportSize({ width: 620, height: 900 });
  await open(page);
  const g = g2(page);
  await expect(cell(g, 0, "tutar")).toHaveAttribute("data-dg-collapsed", "");
  await g.locator("tbody tr").first().locator(".dg-expand").click();
  const detail = g.locator('tbody .dg-detail-row [data-key="tutar"]');
  await expect(detail.locator(".dg-copy")).toBeVisible();
  await detail.locator(".dg-copy").click();
  await expect(log2(page)).toContainText("copy:");
  await expect(log2(page)).not.toContainText("rowClick:");
  const amount = await page.evaluate(() => Number(window.grids.hucreler2!.viewRows()[0]!.tutar));
  expect(await clipboard(page)).toBe(new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount));
});

test("axe in both themes; forced colors keep the button and the meter track", async ({ page }) => {
  await open(page);
  await axe(page, S);
  await page.locator("#ctl-theme").selectOption("dark");
  await axe(page, S);
  await page.locator("#ctl-theme").selectOption("light");

  await page.emulateMedia({ forcedColors: "active" });
  const btn = cell(g1(page), 0, "telefon").locator(".dg-copy");
  await expect(btn).toBeVisible();
  const paint = await btn.locator("svg").evaluate((el) => ({ fg: getComputedStyle(el).color, bg: getComputedStyle(document.body).backgroundColor }));
  expect(paint.fg).not.toBe(paint.bg);
  const track = cell(g1(page), 0, "kullanim").locator(".dg-meter-bar");
  await expect(track).toHaveCSS("border-top-style", "solid");
  await expect(track).toHaveCSS("border-top-width", "1px");
  await axe(page, S);
});

test("1000 rows: copy buttons work in the virtual window and only exist there", async ({ page }) => {
  await open(page);
  const g = g1(page);
  await page.evaluate(() => {
    const grid = window.grids.hucreler!;
    const base = grid.viewRows().slice();
    grid.setData(Array.from({ length: 1000 }, (_, i) => ({ ...base[i % base.length]!, id: 5000 + i, telefon: `+90 500 ${String(i).padStart(4, "0")}` })));
    grid.pageSize(1000);
  });
  await expect(g).toHaveAttribute("data-dg-virtual", "");
  const scroller = g.locator(".dg-scroll");
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const last = g.locator('tbody tr[aria-rowindex="1001"] td[data-key="telefon"]');
  await expect(last).toBeVisible();
  await last.locator(".dg-copy").click();
  await expect(last.locator(".dg-copy")).toHaveAttribute("data-state", "copied");
  expect(await clipboard(page)).toBe("+90 500 0999");
  const counts = await g.evaluate((root) => ({
    rows: root.querySelectorAll("tbody tr[data-key]").length,
    copies: root.querySelectorAll("tbody .dg-copy").length,
  }));
  expect(counts.rows).toBeLessThan(200);
  expect(counts.copies).toBe(counts.rows * 3); // record number, phone, amount
});
