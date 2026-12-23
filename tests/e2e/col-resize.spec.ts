import { resolve } from "node:path";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { axe } from "./helpers";

const S = "#kolon-genislik";
const entry = `/@fs${resolve("src/index.ts")}`;
const grid = (page: Page, suffix = "") => page.locator(`${S} .dg:has(#g-genislik${suffix})`);
const th = (g: Locator, key: string) => g.locator(`.dg-scroll thead th[data-key="${key}"]`);
const handle = (g: Locator, key: string) => th(g, key).locator(".dg-col-resize");
const width = (l: Locator) => l.evaluate((el) => el.getBoundingClientRect().width);
const frame = (g: Locator) =>
  g.locator(".dg-scroll").evaluate((el) => ({ client: el.clientWidth, scroll: el.scrollWidth, table: el.querySelector("table")!.getBoundingClientRect().width }));
const heads = (g: Locator) => g.locator(".dg-scroll thead th").evaluateAll((ths) => ths.map((t) => t.getAttribute("data-key")));
const widths = (page: Page, name: string) => page.evaluate((n) => (window.grids[n] as unknown as { colResize: { widths(): Record<string, number> } }).colResize.widths(), name);
const setWidth = (page: Page, name: string, key: string, px: number | null) =>
  page.evaluate(([n, k, w]) => (window.grids[n as string] as unknown as { colResize: { set(k: string, w: number | null): void } }).colResize.set(k as string, w as number | null), [name, key, px] as const);

/** Mouse drag of a resize handle by `dx` px. */
async function drag(page: Page, h: Locator, dx: number) {
  await h.scrollIntoViewIfNeeded();
  const b = (await h.boundingBox())!;
  const x = b.x + b.width / 2;
  const y = b.y + b.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y, { steps: 8 });
  await page.mouse.up();
}

let errors: string[] = [];
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
});
test.afterEach(() => expect(errors).toEqual([]));

async function open(page: Page) {
  await page.goto(`/${S}`);
  for (const suffix of ["", "-yapiskan", "-sanal", "-sabit", "-katlanan"]) await expect(grid(page, suffix)).toHaveAttribute("data-state", "ready");
}

test.describe("mouse and keyboard", () => {
  test.beforeEach(async ({ page }) => open(page));

  test("the handle is always drawn; a drag follows the pointer and the frame stays filled", async ({ page }) => {
    const g = grid(page);
    const h = handle(g, "ad");
    await expect(h).toBeVisible();
    await expect(h).toHaveCSS("cursor", "col-resize");
    const line = await h.evaluate((el) => {
      const s = getComputedStyle(el, "::after");
      return { width: s.width, bg: s.backgroundColor, opacity: s.opacity };
    });
    expect(line.width).toBe("2px");
    expect(line.bg).not.toBe("rgba(0, 0, 0, 0)");
    expect(line.opacity).toBe("1");

    const before = await width(th(g, "ad"));
    await drag(page, h, 120);
    await expect.poll(async () => Math.abs((await width(th(g, "ad"))) - before - 120)).toBeLessThanOrEqual(1);
    const wide = await frame(g);
    expect(wide.scroll).toBeGreaterThan(wide.client);

    await page.evaluate(() => (window.grids.genislik as unknown as { colResize: { reset(): void } }).colResize.reset());
    const start = await width(th(g, "ad"));
    await drag(page, h, -80);
    await expect.poll(async () => Math.abs((await width(th(g, "ad"))) - start + 80)).toBeLessThanOrEqual(1);
    const narrow = await frame(g);
    expect(Math.abs(narrow.table - narrow.client)).toBeLessThanOrEqual(1);
  });

  test("no cell gets a width: they live on the <col> elements", async ({ page }) => {
    const g = grid(page);
    await drag(page, handle(g, "ad"), 60);
    await expect(g.locator(".dg-scroll colgroup.dg-cols > col")).toHaveCount(await g.locator(".dg-scroll thead th").count());
    await expect(g.locator(".dg-scroll thead th[style], .dg-scroll tbody td[style]")).toHaveCount(0);
    expect(await g.locator(".dg-scroll colgroup.dg-cols > col[style]").count()).toBeGreaterThan(0);
  });

  test("keyboard: Tab reaches the handle, arrows step, Enter and double click give the automatic width back", async ({ page }) => {
    const g = grid(page);
    const h = handle(g, "ad");
    await th(g, "ad").locator(".dg-sort").focus();
    for (let i = 0; i < 3 && !(await h.evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(h).toBeFocused();
    await expect(h).toHaveCSS("outline-style", "solid");
    const before = await width(th(g, "ad"));
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => Math.abs((await width(th(g, "ad"))) - before - 32)).toBeLessThanOrEqual(1);
    await expect(h).toHaveAttribute("aria-valuenow", String(Math.round(before) + 32));
    await page.keyboard.press("Enter");
    await expect.poll(() => widths(page, "genislik")).toEqual({});
    await expect.poll(async () => Math.abs((await width(th(g, "ad"))) - before)).toBeLessThanOrEqual(1);

    await drag(page, h, 90);
    await expect.poll(async () => Object.keys(await widths(page, "genislik"))).toEqual(["ad"]);
    await h.dblclick();
    await expect.poll(() => widths(page, "genislik")).toEqual({});
  });

  test("a mouse press shows no focus ring; a 56px column keeps a working copy button", async ({ page }) => {
    const g = grid(page);
    const h = handle(g, "ad");
    const b = (await h.boundingBox())!;
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await expect(h).toBeFocused();
    expect(await h.evaluate((el) => el.matches(":focus-visible"))).toBe(false);
    await expect(h).toHaveCSS("outline-color", "rgba(0, 0, 0, 0)");
    await page.mouse.up();

    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    for (const key of ["kayit", "ad"]) {
      await setWidth(page, "genislik", key, 56);
      await expect.poll(async () => Math.abs((await width(th(g, key))) - 56)).toBeLessThanOrEqual(1);
      const td = g.locator(`tbody tr:first-child td[data-key="${key}"]`);
      const btn = td.locator(".dg-copy");
      await expect(btn).toBeVisible();
      // inside its cell, and nothing lies on top of it
      expect(
        await btn.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const c = el.closest("td")!.getBoundingClientRect();
          const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
          return r.left >= c.left - 0.5 && r.right <= c.right + 0.5 && el.contains(top);
        }),
      ).toBe(true);
      await btn.click();
      await expect(btn).toHaveAttribute("data-state", "copied");
      expect(await page.evaluate(() => navigator.clipboard.readText())).not.toBe("");
    }
  });

  test("stateSave: the width survives a reload", async ({ page }) => {
    const g = grid(page);
    await drag(page, handle(g, "ad"), 100);
    const set = await width(th(g, "ad"));
    await open(page);
    await expect.poll(async () => Math.abs((await width(th(grid(page), "ad"))) - set)).toBeLessThanOrEqual(1);
  });

  test("hidden and moved columns keep their width; a handle drag neither moves nor sorts", async ({ page }) => {
    const g = grid(page);
    const order = await heads(g);
    await drag(page, handle(g, "ad"), 70);
    await drag(page, handle(g, "gorev"), 40);
    expect(await heads(g)).toEqual(order);
    await expect(g.locator(".dg-scroll thead th[aria-sort]")).toHaveCount(0);
    const ad = await width(th(g, "ad"));
    const gorev = await width(th(g, "gorev"));
    const same = async (key: string, px: number) => expect.poll(async () => Math.abs((await width(th(g, key))) - px)).toBeLessThanOrEqual(1);

    await g.locator(".dg-toolbar").getByRole("button", { name: /Kolon/ }).click();
    const box = g.locator(".dg-colvis").getByRole("checkbox", { name: "Görev" });
    await box.uncheck();
    await expect(th(g, "gorev")).toBeHidden();
    await same("ad", ad);
    await box.check();
    await expect(th(g, "gorev")).toBeVisible();
    await page.keyboard.press("Escape");
    await same("gorev", gorev);

    // drag the header title past another column
    const from = (await th(g, "ad").locator(".dg-sort-label").boundingBox())!;
    const to = (await th(g, "durum").boundingBox())!;
    await page.mouse.move(from.x + 4, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x - 16, from.y + from.height / 2, { steps: 4 });
    await page.mouse.move(to.x + to.width - 4, to.y + to.height / 2, { steps: 8 });
    await expect(g.locator(".dg-col-drop")).toBeVisible();
    await page.mouse.up();
    await expect.poll(async () => (await heads(g)).indexOf("ad")).toBeGreaterThan(order.indexOf("ad"));
    await same("ad", ad);
    await same("gorev", gorev);
  });

  test("the actions column stays on the frame edge; the sticky header copy follows and resizes", async ({ page }) => {
    const g = grid(page);
    await drag(page, handle(g, "ad"), 200);
    const edges = await g.locator(".dg-scroll").evaluate((el) => ({
      frame: el.getBoundingClientRect().left + el.clientLeft + el.clientWidth,
      actions: el.querySelector('thead th[data-col="actions"]')!.getBoundingClientRect().right,
    }));
    expect(Math.abs(edges.frame - edges.actions)).toBeLessThanOrEqual(1);

    const s = grid(page, "-yapiskan");
    await s.locator("tbody tr").nth(12).evaluate((el) => scrollTo(0, el.getBoundingClientRect().top + scrollY));
    const bar = s.locator(".dg-sticky-bar");
    await expect(bar).toBeVisible();
    const before = await width(th(s, "ad"));
    await drag(page, bar.locator('th[data-key="ad"] .dg-col-resize'), 80);
    await expect.poll(async () => Math.abs((await width(th(s, "ad"))) - before - 80)).toBeLessThanOrEqual(1);
    await expect.poll(async () => Math.abs((await width(bar.locator('th[data-key="ad"]'))) - before - 80)).toBeLessThanOrEqual(1);
  });

  test("virtual rows: the width holds while scrolling", async ({ page }) => {
    const g = grid(page, "-sanal");
    await expect(g).toHaveAttribute("data-dg-virtual", "");
    const before = await width(th(g, "ad"));
    await drag(page, handle(g, "ad"), 90);
    await expect.poll(async () => (await width(th(g, "ad"))) - before).toBeGreaterThan(80);
    const set = await width(th(g, "ad"));
    await g.locator(".dg-scroll").evaluate((el) => (el.scrollTop = el.scrollHeight));
    await expect(g.locator('tbody tr[aria-rowindex="401"]')).toBeVisible();
    expect(Math.abs((await width(th(g, "ad"))) - set)).toBeLessThanOrEqual(1);
    expect(Math.abs((await width(g.locator('tbody tr[aria-rowindex="401"] td[data-key="ad"]'))) - set)).toBeLessThanOrEqual(1);
  });

  test("RTL: the handle is on the left and dragging left widens", async ({ page }) => {
    await page.locator("#ctl-dir").selectOption("rtl");
    const g = grid(page);
    const cell = (await th(g, "ad").boundingBox())!;
    const b = (await handle(g, "ad").boundingBox())!;
    expect(Math.abs(b.x - cell.x)).toBeLessThanOrEqual(2);
    const before = await width(th(g, "ad"));
    await drag(page, handle(g, "ad"), -90);
    await expect.poll(async () => Math.abs((await width(th(g, "ad"))) - before - 90)).toBeLessThanOrEqual(1);
  });

  test("axe in both themes; the handle line shows in forced colors", async ({ page }) => {
    await drag(page, handle(grid(page), "ad"), 40);
    await axe(page, S);
    await page.locator("#ctl-theme").selectOption("dark");
    await axe(page, S);
    await page.locator("#ctl-theme").selectOption("light");

    await page.emulateMedia({ forcedColors: "active" });
    const paint = await handle(grid(page), "ad").evaluate((el) => ({
      line: getComputedStyle(el, "::after").backgroundColor,
      canvas: getComputedStyle(document.body).backgroundColor,
    }));
    expect(paint.line).not.toBe("rgba(0, 0, 0, 0)");
    expect(paint.line).not.toBe(paint.canvas);
    await axe(page, S);
  });

  test("responsive: a column made too wide folds another one, and the folded set holds", async ({ page }) => {
    const g = grid(page, "-katlanan");
    const folded = () => page.evaluate(() => (window.grids.genislikKatlanan as unknown as { responsive: { collapsed(): string[] } }).responsive.collapsed());
    expect(await folded()).toEqual([]);
    const before = await width(th(g, "ad"));
    await drag(page, handle(g, "ad"), 260);
    await expect.poll(async () => (await folded()).length).toBeGreaterThan(0);
    const set = await widths(page, "genislikKatlanan");
    expect(Math.abs(set.ad! - before - 260)).toBeLessThanOrEqual(1);
    // the width the user set is kept as it is, whatever folded
    await expect.poll(async () => Math.abs((await width(th(g, "ad"))) - set.ad!)).toBeLessThanOrEqual(1);
    const gone = await folded();
    const size = await width(th(g, "ad"));
    const check = async () => {
      expect(await folded()).toEqual(gone);
      expect(Math.abs((await width(th(g, "ad"))) - size)).toBeLessThanOrEqual(1);
      expect(await widths(page, "genislikKatlanan")).toEqual(set);
    };
    for (let i = 0; i < 3; i++) {
      await page.evaluate(() => window.grids.genislikKatlanan!.reload({ keepPage: true, silent: true }));
      await expect(g).toHaveAttribute("data-state", "ready");
      await check();
    }
    await th(g, "ad").locator(".dg-sort").click();
    await expect(th(g, "ad")).toHaveAttribute("aria-sort", "ascending");
    await check();
  });
});

test.describe("touch", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("the handle does not scroll the page and is at least 24px wide", async ({ page }) => {
    await open(page);
    expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(true);
    const h = handle(grid(page), "ad");
    await expect(h).toHaveCSS("touch-action", "none");
    expect(await width(h)).toBeGreaterThanOrEqual(24);
  });
});

test.describe("locked widths and what sits inside the cells", () => {
  test("a grid nested in a cell keeps its own layout", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(async (src) => {
      const lib = await import(src);
      document.body.innerHTML = "<main style='padding:16px'><table id='outer'></table></main>";
      const c = lib.column;
      const outer = new lib.Datagrid("#outer", {
        label: "Dış liste",
        columns: [c.text("ad"), c.html("alt", { title: "Alt liste" })],
        data: [{ id: 1, ad: "Jill Valentine", alt: "<div id='nest'></div>" }],
        use: [lib.colResize()],
      });
      await new Promise((r) => requestAnimationFrame(r));
      const t = document.createElement("table");
      t.id = "inner";
      document.querySelector("#nest")!.append(t);
      new lib.Datagrid(t, {
        label: "İç liste",
        search: false,
        paging: false,
        columns: [c.text("ad", { sub: "birim" }), c.text("yer")],
        data: [{ id: 1, ad: "Chris Redfield", birim: "S.T.A.R.S. Alpha", yer: "Raccoon City" }],
        use: [lib.colResize()],
      });
      Object.assign(window, { outer });
    }, entry);
    await expect(page.locator("#inner tbody tr")).toHaveCount(1);
    const inner = () =>
      page.locator("#inner").evaluate((t) => {
        const css = (sel: string, ...props: string[]) => props.map((p) => getComputedStyle(t.querySelector(sel) ?? t).getPropertyValue(p));
        return [
          getComputedStyle(t).tableLayout,
          ...css("tbody td", "overflow", "overflow-wrap"),
          ...css(".dg-cell-value", "overflow"),
          ...css(".dg-sub", "overflow"),
          ...css("th .dg-sort", "min-width"),
          ...css(".dg-sort-label", "overflow"),
        ];
      });
    const before = await inner();
    await page.evaluate(() => (window as unknown as { outer: { colResize: { set(k: string, w: number): void } } }).outer.colResize.set("ad", 300));
    await expect(page.locator("#outer")).toHaveCSS("table-layout", "fixed");
    expect(await inner()).toEqual(before);
    expect(before.slice(0, 2)).toEqual(["auto", "visible"]);
  });

  test("an open host menu in a cell is not cut; the expand button does not count", async ({ page }) => {
    await page.goto("/");
    await page.evaluate(async (src) => {
      const lib = await import(src);
      document.body.innerHTML =
        "<style>.dropdown{position:relative;display:inline-block}.dropdown-menu{position:absolute;top:100%;left:0;z-index:1000;display:none;inline-size:220px;block-size:90px;background:#eee}[aria-expanded=true]+.dropdown-menu{display:block}</style>" +
        "<main style='padding:16px;max-width:640px'><table id='menus'></table><p style='block-size:200px'></p></main>";
      const menu = "<div class='dropdown'><button type='button' class='tg' aria-expanded='false'>İşlem</button><div class='dropdown-menu'>Düzenle</div></div>";
      const c = lib.column;
      const grid = new lib.Datagrid("#menus", {
        label: "Menülü liste",
        // the flexible column comes last, so both menus open well inside the frame
        columns: [c.html("islem", { title: "İşlem" }), c.html("ek", { title: "Ek", sub: "not" }), c.text("ad")],
        // rows below give the menu room inside the scroll frame
        data: [1, 2, 3, 4].map((id) => ({ id, ad: "Jill Valentine", islem: menu, ek: menu, not: "S.T.A.R.S." })),
        use: [lib.colResize()],
      });
      grid.colResize.set("islem", 90);
      grid.colResize.set("ek", 90);
      Object.assign(window, { menus: grid });
    }, entry);
    for (const key of ["islem", "ek"]) {
      const cell = page.locator(`#menus tbody td[data-key="${key}"]`).first();
      await expect(cell).toHaveCSS("overflow", "hidden");
      await cell.locator(".tg").evaluate((b) => b.setAttribute("aria-expanded", "true"));
      await expect(cell).toHaveCSS("overflow", "visible");
      // the far corner of the menu, well outside the 90px column, is really on screen
      const hit = await cell.locator(".dropdown-menu").evaluate((m) => {
        const r = m.getBoundingClientRect();
        return document.elementFromPoint(r.right - 5, r.bottom - 5) === m;
      });
      expect(hit, key).toBe(true);
      await cell.locator(".tg").evaluate((b) => b.setAttribute("aria-expanded", "false"));
      await expect(cell).toHaveCSS("overflow", "hidden");
    }
    const first = page.locator('#menus tbody td[data-key="ad"]').first();
    await first.evaluate((td) => td.insertAdjacentHTML("afterbegin", "<button type='button' class='dg-expand' aria-expanded='true'></button>"));
    await expect(first).toHaveCSS("overflow", "hidden");
  });
});
