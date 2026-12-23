// 0.3.0: cell options, empty state actions, copying selected rows, filter chips and host elements in the toolbar.
import "@/styles/keyboard-grid.css";
import "@/styles/responsive.css";
import "@/styles/selection.css";
import {
  Datagrid,
  arraySource,
  autoRefresh,
  column,
  columnFilters,
  copyRows,
  filterChips,
  filterPanel,
  keyboardGrid,
  responsive,
  selection,
  serverSide,
  toolbarItem,
  yajra,
} from "@/index";
import type { ColumnDef, DatagridOptions, Row } from "@/index";
import { durumLabels, durumTones, people } from "../data";
import { log, section, table, tools } from "../shared";

/* demo chrome only */
const style = document.createElement("style");
style.textContent = `
.v3-form { display: flex; flex-wrap: wrap; align-items: flex-end; gap: 12px 16px; margin: 0 0 14px; padding: 12px 14px; border: 1px solid var(--page-line); border-radius: 10px; background: var(--page-bg); font-size: 13px; }
.v3-field { display: grid; gap: 4px; color: var(--page-muted); font-weight: 600; font-size: 12px; }
.v3-field :is(select, input) { font: inherit; font-weight: 400; font-size: 13px; color: var(--page-fg); padding: 5px 8px; min-width: 150px; border: 1px solid var(--page-line); border-radius: 6px; background: var(--page-card); }
.v3-field input[type="number"] { min-width: 0; width: 120px; }
.v3-check { display: inline-flex; align-items: center; gap: 6px; padding: 6px 0; font-size: 13px; cursor: pointer; }
.v3-check input { width: 16px; height: 16px; margin: 0; cursor: pointer; }
.v3-sub { margin: 18px 0 8px; font-size: 13px; font-weight: 650; }
.v3-extra { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; color: var(--page-muted); }
.v3-extra select { font: inherit; color: var(--page-fg); padding: 4px 8px; border: 1px solid var(--page-line); border-radius: 6px; background: var(--page-card); cursor: pointer; }
`;
document.head.append(style);

const sub = (text: string) => Object.assign(document.createElement("div"), { className: "v3-sub", textContent: text });
const unique = (rows: Row[], key: string) => Array.from(new Set(rows.map((r) => String(r[key])))).sort((a, b) => a.localeCompare(b, "tr"));

/** A record number never breaks at its hyphen. */
const kayit = (copy = false): ColumnDef =>
  column.text("kayit", { title: "Kayıt", copy, render: (v) => Object.assign(document.createElement("span"), { className: "dg-id", textContent: String(v) }) });

/* ---------------- hücre seçenekleri ---------------- */
{
  const card = section(
    "hucreler",
    "Hücre seçenekleri",
    "Kolon tanımına eklenen seçenekler: copy (değerin yanında kopyala düğmesi), sub (soluk ikinci satır), clamp (iki satırda kes, kesikse ipucunda tamamı), headerTitle / cellTitle, göreli zaman ve ilerleme çubuğu. Alttaki tabloda aynı kolonlar satır tıklaması, responsive ve klavye gezinmesiyle birlikte.",
    "0.3.0",
  );
  const minute = 60_000;
  const recent = [-3 * minute, -125 * minute, 75 * 60 * minute, -26 * 60 * minute];
  const rows = (): Row[] =>
    people(12, 41).map((p, i) => {
      const kota = [100, 250, 500][i % 3]!;
      const share = [0.42, 0.86, 0.97, 1.12, 0.1, 0.65, 0.8, 0, 0.55, 0.33, 0.93, 0.71][i]!;
      const offset = recent[i];
      return { ...p, kota, kullanim: Math.round(kota * share), ...(offset !== undefined && { tarih: new Date(Date.now() + offset).toISOString() }) };
    });
  const cols = (): ColumnDef[] => [
    kayit(true),
    column.text("ad", { title: "Personel", sub: "birim", headerTitle: "Personel adı; alt satırda bağlı olduğu birim" }),
    column.phone("telefon", { title: "Telefon", copy: true }),
    column.text("gorev", { title: "Görev", clamp: 2, cellTitle: (_v, row) => `Mekân: ${String((row as Row).mekan)}` }),
    column.date("tarih", { title: "Güncelleme", relative: true }),
    column.progress("kullanim", { title: "Kota", max: "kota", label: "both", tones: { 0: "ok", 80: "warn", 95: "bad" } }),
    column.money("tutar", { title: "Tutar", copy: true }),
  ];
  const make = (id: string, name: string, label: string, extra: Partial<DatagridOptions>, use: DatagridOptions["use"] = []) =>
    new Datagrid(table(card, id), { name, label, pageSize: 6, columns: cols(), ...extra, use: [arraySource(rows()), ...use!] });

  const grid = (window.grids.hucreler = make("g-hucreler", "hucreler", "Hücre seçenekleri", {}));
  const write = log(card);
  grid.on("copy", (e) => write(`copy: ${JSON.stringify(e.text)}`));
  grid.on("copyerror", (e) => write(`copyerror: ${String(e.error)}`));

  card.append(sub("Aynı kolonlar + rowClick + responsive() + keyboardGrid()"));
  let write2: (line: string) => void = () => {};
  const other = (window.grids.hucreler2 = make(
    "g-hucreler-2",
    "hucreler2",
    "Hücre seçenekleri, satır tıklamalı",
    { rowClick: (row) => write2(`rowClick: ${String(row.ad)}`) },
    [responsive(), keyboardGrid()],
  ));
  write2 = log(card);
  other.on("copy", (e) => write2(`copy: ${JSON.stringify(e.text)} (satır tıklaması tetiklenmez)`));
}

/* ---------------- boş durum eylemleri ---------------- */
{
  const card = section(
    "bos-durum",
    "Boş durum eylemleri",
    "empty.actions: liste boşken düğme ya da gerçek bağlantı. Süzgeç yüzünden boşsa yerleşik “Filtreleri temizle” düğmesi arama, kolon filtresi ve paneli birlikte temizler.",
    "0.3.0",
  );
  card.append(sub("Hiç kayıt yok"));
  let write: (line: string) => void = () => {};
  const t1 = table(card, "g-bos");
  window.grids.bos = new Datagrid(t1, {
    name: "bos",
    label: "Kayıtsız liste",
    columns: [column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" }), column.money("tutar", { title: "Tutar" })],
    empty: {
      actions: [
        { id: "yeni", label: "Yeni kayıt", variant: "primary", onClick: () => write("Yeni kayıt tıklandı") },
        { id: "rehber", label: "Rehber", href: "#genel-bakis" },
      ],
    },
    use: [arraySource([])],
  });
  write = log(card);

  card.append(sub("Süzgeç yüzünden boş (filterPanel + columnFilters + autoRefresh)"));
  const rows = people(30, 43) as unknown as Row[];
  const form = document.createElement("form");
  form.className = "v3-form";
  form.setAttribute("aria-label", "Boş durum filtre paneli");
  form.innerHTML = `<label class="v3-field" for="bd-ad">Personel<input id="bd-ad" type="search" autocomplete="off"></label>`;
  form.addEventListener("submit", (e) => e.preventDefault());
  card.append(form);
  let write2: (line: string) => void = () => {};
  const box = tools(card, { "eşleşmeyen filtre uygula": () => grid.filterPanel.set({ ad: "Nemesis" }) });
  const t2 = table(card, "g-bos-suzgec");
  const grid = new Datagrid(t2, {
    name: "bosSuzgec",
    label: "Süzülmüş liste",
    pageSize: 5,
    columns: [column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" }), column.money("tutar", { title: "Tutar" })],
    empty: { actions: [{ id: "yardim", label: "Arama ipuçları", when: "filtered", onClick: () => write2("Arama ipuçları tıklandı") }] },
    use: [arraySource(rows), filterPanel({ fields: { ad: "#bd-ad" } }), columnFilters(), autoRefresh({ every: 5000 })],
  }) as Datagrid & { filterPanel: { set(v: Record<string, string>): void } };
  window.grids.bosSuzgec = grid;
  t2.closest(".dg")!.before(box);
  write2 = log(card);
}

/* ---------------- seçili satırları kopyala ---------------- */
{
  const card = section(
    "satir-kopyala",
    "Seçili satırları kopyala",
    "selection({ bulk: { actions: [copyRows()] } }): seçili satırlar panoya hem sekmeyle ayrılmış metin hem HTML tablo olarak gider; tablolama programına yapıştırınca hücrelere dağılır. Formül gibi başlayan metinler ' ile korunur.",
    "0.3.0",
  );
  card.append(sub("İstemci: 25 satır (formül, baştaki sıfır, sekmeli ve çok satırlı metin)"));
  const special: Array<Partial<Row>> = [
    { gorev: "=TOPLA(A1)" },
    { telefon: "+90 532 000 00 00" },
    { gorev: "Yeşil Ot\tteslimi" },
    { gorev: "Birinci satır\nikinci satır" },
    { kayit: "000123" },
  ];
  const client = people(25, 47).map((p, i) => ({ ...p, ...special[i] })) as unknown as Row[];
  const cols = (): ColumnDef[] => [
    column.select(),
    kayit(),
    column.text("ad", { title: "Personel" }),
    column.phone("telefon", { title: "Telefon" }),
    column.text("gorev", { title: "Görev" }),
    column.badge("durum", { title: "Durum", labels: durumLabels, tones: durumTones }),
    column.money("tutar", { title: "Tutar" }),
  ];
  const bulk = () => selection({ label: (row) => String(row.kayit), bulk: { actions: [copyRows()] } });
  const t1 = table(card, "g-kopya");
  const local = (window.grids.kopya = new Datagrid(t1, { name: "kopya", label: "Kopyalanabilir liste", pageSize: 5, columns: cols(), use: [arraySource(client), bulk()] }));
  const write = log(card);
  local.on("copy", (e) => write(`copy (${e.count} satır): ${JSON.stringify(e.text)}`));
  local.on("copyerror", (e) => write(`copyerror: ${String(e.error)}`));

  card.append(sub("Sunucu: 120 satır (“filtre sonucunun tümünü seç” tek istek atar)"));
  const remote = people(120, 53) as unknown as Row[];
  let requests = 0;
  let write2: (line: string) => void = () => {};
  const fetch = (_u: RequestInfo | URL, init?: RequestInit) => {
    const p = new URLSearchParams(String(init?.body ?? ""));
    const q = (p.get("search[value]") ?? "").toLocaleLowerCase("tr");
    const hits = remote.filter((r) => !q || String(r.ad).toLocaleLowerCase("tr").includes(q));
    const start = Number(p.get("start") ?? 0);
    const length = Number(p.get("length") ?? 10);
    write2(`istek #${++requests}: start=${start} length=${length}`);
    const body = { draw: Number(p.get("draw")), recordsTotal: remote.length, recordsFiltered: hits.length, data: hits.slice(start, length < 0 ? undefined : start + length) };
    return Promise.resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
  };
  const t2 = table(card, "g-kopya-sunucu");
  const server = (window.grids.kopyaSunucu = new Datagrid(t2, {
    name: "kopyaSunucu",
    label: "Kopyalanabilir sunucu listesi",
    pageSize: 5,
    columns: cols(),
    host: { fetch: fetch as typeof window.fetch },
    use: [serverSide({ url: "/v3/kopya", protocol: yajra({ cells: "text" }) }), bulk()],
  }));
  write2 = log(card);
  server.on("copy", (e) => write2(`copy: ${e.count} satır`));
}

/* ---------------- filtre çipleri + araç çubuğu öğesi ---------------- */
{
  const card = section(
    "filtre-cipleri",
    "Filtre çipleri + araç çubuğu öğesi",
    "filterChips(): filterPanel'de uygulanan değerler kaldırılabilir çip olur; tutar alanları tek çipte gruplanır. toolbarItem(): sayfada duran bir öğe tablonun araç çubuğuna taşınır, grid yok edilince eski yerine döner.",
    "0.3.0",
  );
  const rows = people(60, 59) as unknown as Row[];
  const options = (values: Array<[string, string]>) => `<option value="">Tümü</option>${values.map(([v, l]) => `<option value="${v}">${l}</option>`).join("")}`;
  const form = document.createElement("form");
  form.className = "v3-form";
  form.setAttribute("aria-label", "Filtre çipleri paneli");
  form.innerHTML = `
    <label class="v3-field" for="fc-durum">Durum<select id="fc-durum">${options(Object.entries(durumLabels))}</select></label>
    <label class="v3-field" for="fc-birim">Birim<select id="fc-birim">${options(unique(rows, "birim").map((u) => [u, u]))}</select></label>
    <label class="v3-field" for="fc-min">En az tutar<input id="fc-min" type="number" step="100"></label>
    <label class="v3-field" for="fc-max">En çok tutar<input id="fc-max" type="number" step="100"></label>
    <label class="v3-check" for="fc-eksi"><input id="fc-eksi" type="checkbox">Yalnız eksi tutar</label>`;
  form.addEventListener("submit", (e) => e.preventDefault());
  card.append(form);

  const home = document.createElement("div");
  home.className = "demo-tools";
  home.innerHTML = `<label class="v3-extra" id="fc-ekstra">Sayfadaki seçici<select><option>Liste görünümü</option><option>Özet görünümü</option></select></label>`;

  const amount = (keep: (tutar: number, limit: number) => boolean) => (v: unknown) =>
    v ? (_x: unknown, r: Row) => keep(Number(r.tutar), Number(v)) : null;
  let count: HTMLElement;
  let t: HTMLTableElement;
  let grid: Datagrid | null = null;
  const make = () => {
    grid = window.grids.cipler = new Datagrid(t, {
      name: "cipler",
      label: "Filtre çipli liste",
      pageSize: 6,
      columns: [
        column.text("ad", { title: "Personel" }),
        column.text("birim", { title: "Birim" }),
        column.badge("durum", { title: "Durum", labels: durumLabels, tones: durumTones }),
        column.money("tutar", { title: "Tutar" }),
      ],
      empty: {},
      use: [
        arraySource(rows),
        filterPanel({
          fields: {
            durum: "#fc-durum",
            birim: { el: "#fc-birim", label: "Birim", empty: "" },
            min: { el: "#fc-min", format: amount((t, min) => t >= min) },
            max: { el: "#fc-max", format: amount((t, max) => t <= max) },
            eksi: { el: "#fc-eksi", format: (v) => (v ? (_x: unknown, r: Row) => Number(r.tutar) < 0 : null) },
          },
        }),
        filterChips({
          groups: { tutar: { label: "Tutar", keys: ["min", "max"], text: (v) => [v.min && `en az ${String(v.min)}`, v.max && `en çok ${String(v.max)}`].filter(Boolean).join(" · ") } },
          onChange: (chips) => (count.textContent = `onChange → ${chips.length} çip`),
        }),
        toolbarItem("#fc-ekstra", { slot: "end" }),
      ],
    });
  };
  tools(card, {
    "grid'i yok et": () => {
      grid?.destroy();
      grid = null;
      count.textContent = "onChange → 0 çip";
    },
    "yeniden kur": () => {
      if (!grid) make();
    },
  });
  card.append(home);
  t = table(card, "g-cipler");
  count = document.createElement("div");
  count.className = "demo-log";
  count.textContent = "onChange → 0 çip";
  card.append(count);
  make();
}
