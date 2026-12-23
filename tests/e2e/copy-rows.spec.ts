import { test, expect, type Locator, type Page } from "@playwright/test";
import { ready, axe } from "./helpers";

const S = "#satir-kopyala";
const client = (page: Page) => page.locator(`${S} .dg:has(#g-kopya)`);
const server = (page: Page) => page.locator(`${S} .dg:has(#g-kopya-sunucu)`);
const log2 = (page: Page) => page.locator(`${S} .demo-log`).nth(1);
const copy = (g: Locator) => g.locator(".dg-bulk").getByRole("button", { name: "Kopyala" });
const check = (g: Locator, row: number) => g.locator("tbody tr").nth(row).locator(".dg-check-input");

/** Both flavours as written (the default read sanitizes the HTML one). */
const read = (page: Page) =>
  page.evaluate(async () => {
    const [item] = await (navigator.clipboard.read as (o: unknown) => Promise<ClipboardItems>).call(navigator.clipboard, { unsanitized: ["text/html"] });
    const get = async (type: string) => (await item!.getType(type)).text();
    return { types: [...item!.types], text: await get("text/plain"), html: await get("text/html") };
  });

let errors: string[] = [];
test.use({ permissions: ["clipboard-read", "clipboard-write"] });
test.beforeEach(async ({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(`/${S}`);
  await ready(page, "satir-kopyala");
  await expect(server(page)).toHaveAttribute("data-state", "ready");
});
test.afterEach(() => expect(errors).toEqual([]));

test("copies the selected rows as TSV and as an HTML table", async ({ page }) => {
  const g = client(page);
  for (const i of [0, 1, 2]) await check(g, i).check();
  await copy(g).click();
  await expect(g.locator(".dg-live")).toHaveText("3 satır kopyalandı");
  await expect(copy(g)).toHaveAttribute("data-state", "copied");
  const c = await read(page);
  expect(c.types).toEqual(expect.arrayContaining(["text/plain", "text/html"]));
  const lines = c.text.split("\r\n");
  expect(lines).toHaveLength(4);
  expect(lines[0]).toBe(["Kayıt", "Personel", "Telefon", "Görev", "Durum", "Tutar"].join("\t"));
  for (const line of lines) expect(line.split("\t")).toHaveLength(6);
  expect(c.html).toContain("<table>");
  expect(c.html.match(/<tr>/g)).toHaveLength(4);
});

test("tabs and line breaks stay in one cell, formulas are guarded, leading zeros stay", async ({ page }) => {
  const g = client(page);
  await g.locator("thead .dg-check-input").check();
  await copy(g).click();
  await expect(g.locator(".dg-live")).toHaveText("5 satır kopyalandı");
  const c = await read(page);
  const rows = c.text.split("\r\n").slice(1).map((l) => l.split("\t"));
  expect(rows).toHaveLength(5);
  for (const r of rows) expect(r).toHaveLength(6);
  expect(rows[0]![3]).toBe("'=TOPLA(A1)");
  expect(rows[1]![2]).toBe("'+90 532 000 00 00");
  expect(rows[2]![3]).toBe("Yeşil Ot teslimi");
  expect(rows[3]![3]).toBe("Birinci satır ikinci satır");
  expect(rows[4]![0]).toBe("000123");
  expect(c.html).toMatch(/>(&#39;|')=TOPLA\(A1\)<\/td>/);
  expect(c.html).toContain(">000123</td>");
  expect(c.html).toContain("mso-number-format");
});

test("select all matching on the server: one extra request, every row but the excluded one", async ({ page }) => {
  const g = server(page);
  await g.locator("thead .dg-check-input").check();
  await g.locator(".dg-bulk").getByRole("button", { name: "Filtre sonucunun tümünü seç (120)" }).click();
  await check(g, 2).uncheck();
  await expect(g.locator(".dg-bulk-count")).toHaveText("119");
  await expect(log2(page)).toContainText("istek #1:");
  await expect(log2(page)).not.toContainText("istek #2:");
  const excluded = await g.locator("tbody tr").nth(2).locator('td[data-key="kayit"]').innerText();
  await copy(g).click();
  await expect(log2(page)).toContainText("copy: 119 satır");
  await expect(log2(page)).toContainText("istek #2: start=0");
  await expect(log2(page)).not.toContainText("istek #3:");
  const lines = (await read(page)).text.split("\r\n");
  expect(lines).toHaveLength(120); // titles + 119
  expect(lines.some((l) => l.startsWith(`${excluded}\t`))).toBe(false);
});

test("axe with a selection, in both themes", async ({ page }) => {
  await check(client(page), 0).check();
  await copy(client(page)).click();
  await expect(copy(client(page))).toHaveAttribute("data-state", "copied");
  await axe(page, S);
  await page.locator("#ctl-theme").selectOption("dark");
  await axe(page, S);
});
