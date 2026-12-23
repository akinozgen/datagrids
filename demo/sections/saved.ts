// savedFilters: the same module over localStorage (client grid) and over a custom async store (server grid).
import "@/styles/saved-filters.css";
import { Datagrid, arraySource, column, columnFilters, serverSide, yajra, filterPanel, savedFilters } from "@/index";
import type { ColumnDef, Row, SavedFilter, SavedFiltersApi, SavedFiltersStore } from "@/index";
import { people, durumLabels, durumTones } from "../data";
import { section, table, tools, log } from "../shared";

/* demo chrome only */
const style = document.createElement("style");
style.textContent = `
.kf-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px 16px; margin: 0 0 14px; padding: 12px 14px; border: 1px solid var(--page-line); border-radius: 10px; background: var(--page-bg); font-size: 13px; }
.kf-field { display: grid; gap: 4px; color: var(--page-muted); font-weight: 600; font-size: 12px; }
.kf-field select { font: 13px/1.3 inherit; font-family: inherit; color: var(--page-fg); padding: 5px 8px; min-width: 160px; border: 1px solid var(--page-line); border-radius: 6px; background: var(--page-card); }
.kf-check { display: inline-flex; align-items: center; gap: 6px; padding: 6px 0; color: var(--page-fg); font-size: 13px; cursor: pointer; }
.kf-check input { width: 16px; height: 16px; margin: 0; cursor: pointer; }
.kf-sub { margin: 18px 0 8px; font-size: 13px; font-weight: 650; }
`;
document.head.append(style);

const cols = (): ColumnDef[] => [
  column.text("kayit", { title: "Kayıt" }),
  column.text("ad", { title: "Personel" }),
  column.text("birim", { title: "Birim" }),
  column.badge("durum", { title: "Durum", labels: durumLabels, tones: durumTones }),
  column.money("tutar", { title: "Tutar" }),
  column.date("tarih", { title: "Tarih" }),
];

const div = (cls: string, text: string) => Object.assign(document.createElement("div"), { className: cls, textContent: text });

/** A filter form of the page: a status select, plus whatever else the grid's panel reads. */
function form(card: HTMLElement, id: string, label: string, extra = ""): void {
  const f = document.createElement("form");
  f.className = "kf-form";
  f.setAttribute("aria-label", label);
  const options = Object.entries(durumLabels).map(([k, v]) => `<option value="${k}">${v}</option>`);
  f.innerHTML = `<label class="kf-field">Durum<select id="${id}-durum"><option value="">Tümü</option>${options.join("")}</select></label>${extra}`;
  f.addEventListener("submit", (e) => e.preventDefault());
  card.append(f);
}

/** The saved filter events, one log line each. */
function watch(grid: Datagrid, write: (line: string) => void): void {
  grid.on("filterapply", ({ filter }) => write(`filterapply: ${filter.name}`));
  grid.on("filtersave", ({ filter, created }) => write(`filtersave: ${filter.name} · created=${created}`));
  grid.on("filterremove", ({ filter }) => write(`filterremove: ${filter.name}`));
  grid.on("filtererror", ({ op, error }) => write(`filtererror: ${op} · ${(error as Error).message}`));
}

/* ---------- the custom store: an in-memory "backend" ---------- */

const seed: Array<Omit<SavedFilter, "id">> = [
  { name: "Ekip: açık işler", readonly: true, values: { panel: { durum: "acik" } } },
  { name: "Gece vardiyasından kalan, henüz onaylanmamış devriye kayıtları", values: { panel: { durum: "bekliyor" }, search: "Redfield" } },
  { name: "Tamamlananlar", values: { panel: { durum: "tamam" } } },
  { name: "İptaller", values: { panel: { durum: "iptal" } } },
  { name: "Taslaklar", values: { panel: { durum: "taslak" } } },
  ...["Valentine", "Redfield", "Kennedy", "Wesker", "Chambers", "Burton", "Wong", "Vickers", "Oliveira", "Winters"].map((n) => ({
    name: `${n} kayıtları`,
    values: { search: n },
  })),
];
let records: SavedFilter[] = seed.map((f, i) => ({ id: String(i + 1), ...f }));
let lastId = records.length;
let failNext = false;
let failList = false;

/** Answers after 300 ms; the "next call fails" switches of the demo buttons apply here. */
async function answer<T>(list: boolean, fn: () => T): Promise<T> {
  await new Promise((r) => setTimeout(r, 300));
  if (list && failList) {
    failList = false;
    throw new Error("Sunucu listeyi gönderemedi.");
  }
  if (failNext) {
    failNext = false;
    throw new Error("Sunucu kaydı reddetti.");
  }
  return fn();
}

const store: SavedFiltersStore = {
  list: () => answer(true, () => structuredClone(records)),
  save: (draft) =>
    answer(false, () => {
      const record = { ...structuredClone(draft), id: draft.id ?? String(++lastId) };
      const i = records.findIndex((r) => r.id === record.id);
      records = i < 0 ? [...records, record] : records.map((r, j) => (j === i ? record : r));
      return structuredClone(record);
    }),
  remove: (id) =>
    answer(false, () => {
      records = records.filter((r) => r.id !== id);
    }),
};

/* ---------------- kayıtlı filtreler ---------------- */
{
  const card = section(
    "kayitli-filtreler",
    "Kayıtlı filtreler (savedFilters)",
    "Son kullanıcı o anki filtreleri adıyla kaydeder, sonra araç çubuğundaki açılır listeden tek tıkla geri getirir; uygulama tek yükleme yapar. Kayda panel değerleri, kolon filtreleri ve arama girer. Uygulanan kaydın adı düğmede görünür; filtreler ondan uzaklaşırsa “değiştirildi” olur ve güncellenebilir. Üstteki tablo tarayıcıda (localStorage) saklar, alttaki kendi async store'unuzu (sunucu) kullanır.",
    "Modüller",
  );

  card.append(div("kf-sub", "İstemci: localStorage"));
  form(card, "kf", "Kayıtlı filtre paneli", `<label class="kf-check"><input type="checkbox" id="kf-eksi">Yalnız eksi tutar</label>`);
  const t1 = table(card, "g-kayitli");
  const g1 = (window.grids.kayitli = new Datagrid(t1, {
    name: "kayitli",
    label: "Kayıtlı filtreler (istemci)",
    columns: cols(),
    pageSize: 8,
    use: [
      arraySource(people(64, 31) as unknown as Row[]),
      filterPanel({
        fields: {
          durum: "#kf-durum",
          eksi: { el: "#kf-eksi", format: (v) => (v ? (_x: unknown, r: Row) => Number(r.tutar) < 0 : null) },
        },
      }),
      columnFilters(),
      savedFilters(),
    ],
  }));
  const write = log(card);
  const api = g1.module(savedFilters) as SavedFiltersApi;
  let loads = 0;
  g1.on("load", () => write(`yükleme #${++loads} · active() = ${JSON.stringify(api.active())} · list() = ${JSON.stringify(api.list().map((r) => r.name))}`));
  watch(g1, write);

  card.append(div("kf-sub", "Sunucu: kendi store'unuz (300 ms)"));
  form(card, "kf2", "Sunucu tablosunun filtre paneli");
  let write2: (line: string) => void = () => {};
  let requests = 0;
  const box = tools(card, {
    "sonraki işlem hata versin": () => {
      failNext = true;
      write2("(sonraki store çağrısı reddedilecek)");
    },
    "liste hatası + yenile": () => {
      failList = true;
      void (g2.module(savedFilters) as SavedFiltersApi).refresh().catch(() => {});
    },
  });
  const t2 = table(card, "g-kayitli-sunucu");
  const g2: Datagrid = (window.grids.kayitliSunucu = new Datagrid(t2, {
    name: "kayitliSunucu",
    label: "Kayıtlı filtreler (sunucu)",
    columns: cols(),
    sort: [["tarih", "desc"]],
    pageSize: 8,
    host: {
      // counts the data requests; the fake server of the page answers them
      fetch: ((input: RequestInfo | URL, init?: RequestInit) => {
        write2(`istek #${++requests}`);
        return window.fetch(input, init);
      }) as typeof fetch,
    },
    use: [
      serverSide({ url: "/api/yajra/gorevler", protocol: yajra(), csrf: true }),
      filterPanel({ fields: { durum: "#kf2-durum" } }),
      savedFilters({ store, slot: "end" }),
    ],
  }));
  write2 = log(card);
  t2.closest(".dg")!.before(box);
  watch(g2, write2);
}
