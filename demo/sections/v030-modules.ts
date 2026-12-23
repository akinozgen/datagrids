// 0.3.0: tabs with counts, change flash, column resize, editing in the list, and the parts of the release in Arabic (RTL).
import "@/styles/cell-edit.css";
import "@/styles/col-reorder.css";
import "@/styles/col-resize.css";
import "@/styles/colvis.css";
import "@/styles/flash-changes.css";
import "@/styles/responsive.css";
import "@/styles/sticky-header.css";
import "@/styles/tabs.css";
import {
  Datagrid,
  actions,
  arraySource,
  autoRefresh,
  colReorder,
  colResize,
  colVis,
  column,
  columnFilters,
  flashChanges,
  responsive,
  serverSide,
  stateSave,
  stickyHeader,
  tabs,
  urlSync,
  yajra,
} from "@/index";
import type { ColumnDef, Row, TabItem } from "@/index";
import { durumLabels, durumTones, people } from "../data";
import { log, section, table, tools } from "../shared";

/* demo chrome only */
const style = document.createElement("style");
style.textContent = `
.v3m-sub { margin: 18px 0 8px; font-size: 13px; font-weight: 650; }
.v3m-narrow { max-width: 440px; }
`;
document.head.append(style);

const sub = (text: string) => Object.assign(document.createElement("div"), { className: "v3m-sub", textContent: text });

const kayit = (copy = false): ColumnDef =>
  column.text("kayit", { title: "Kayıt", copy, render: (v) => Object.assign(document.createElement("span"), { className: "dg-id", textContent: String(v) }) });

const badge = () => column.badge("durum", { title: "Durum", labels: durumLabels, tones: durumTones });

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

/** The classic server-side wire over a local array: column filters, search, one-column order, paging. */
function answer(rows: Row[], init: RequestInit | undefined) {
  const p = new URLSearchParams(String(init?.body ?? ""));
  const names: string[] = [];
  for (let i = 0; p.has(`columns[${i}][data]`); i++) names.push(p.get(`columns[${i}][data]`)!);
  let hits = rows.filter((r) =>
    names.every((key, i) => {
      const want = (p.get(`columns[${i}][search][value]`) ?? "").replace(/^\^|\$$/g, "").replace(/\\(.)/g, "$1");
      return !want || String(r[key]) === want;
    }),
  );
  const q = (p.get("search[value]") ?? "").toLocaleLowerCase("tr");
  if (q) hits = hits.filter((r) => String(r.ad).toLocaleLowerCase("tr").includes(q));
  const by = names[Number(p.get("order[0][column]") ?? -1)];
  if (by) {
    const dir = p.get("order[0][dir]") === "desc" ? -1 : 1;
    hits = hits.slice().sort((a, b) => dir * (typeof a[by] === "number" ? Number(a[by]) - Number(b[by]) : String(a[by]).localeCompare(String(b[by]), "tr")));
  }
  const start = Number(p.get("start") ?? 0);
  const length = Number(p.get("length") ?? 10);
  const page = hits.slice(start, length < 0 ? undefined : start + length);
  return { start, length, page, body: { draw: Number(p.get("draw")), recordsTotal: rows.length, recordsFiltered: hits.length, data: page } };
}

const countBy = (rows: Row[], key: string, value: string) => rows.filter((r) => r[key] === value).length;

/* ---------------- sayılı sekmeler ---------------- */
{
  const card = section(
    "sekmeler",
    "Sayılı sekmeler",
    "tabs(): hazır filtreler sekme olarak, her birinde kayıt sayısı. Sayılar yanıttaki bir alandan (counts: \"ozet\") ya da bir fonksiyondan gelir; basılı sekme filtrelerden türetilir, urlSync ile bağlantıda taşınır. Dar alanda şerit kendi içinde kayar.",
    "0.3.0",
  );
  const durumTabs: TabItem[] = [
    { id: "hepsi", label: "Tümü", values: {} },
    { id: "acik", label: "Açık", values: { durum: "acik" }, tone: "info" },
    { id: "bekliyor", label: "Beklemede", values: { durum: "bekliyor" }, tone: "warn" },
    { id: "tamam", label: "Tamamlandı", values: { durum: "tamam" }, tone: "ok" },
  ];
  const cols = (): ColumnDef[] => [kayit(), column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" }), badge(), column.money("tutar", { title: "Tutar" })];

  card.append(sub("Sunucu: sayılar yanıtın ozet alanından, sekme URL'de"));
  const remote = people(64, 67) as unknown as Row[];
  let requests = 0;
  let write: (line: string) => void = () => {};
  const fetch = (_u: RequestInfo | URL, init?: RequestInit) => {
    const { body, start, length } = answer(remote, init);
    write(`istek #${++requests}: start=${start} length=${length} · ${body.recordsFiltered} kayıt`);
    const ozet = { hepsi: remote.length, acik: countBy(remote, "durum", "acik"), bekliyor: countBy(remote, "durum", "bekliyor"), tamam: countBy(remote, "durum", "tamam") };
    return json({ ...body, ozet });
  };
  const t1 = table(card, "g-sekmeler");
  write = log(card);
  window.grids.sekmeler = new Datagrid(t1, {
    name: "sekmeler",
    label: "Sekmeli sunucu listesi",
    pageSize: 6,
    columns: cols(),
    host: { fetch: fetch as typeof window.fetch },
    use: [serverSide({ url: "/v3/sekmeler", protocol: yajra({ cells: "text" }) }), tabs({ tabs: durumTabs, counts: "ozet", target: "grid" }), urlSync({ keys: ["durum"], namespace: true })],
  });

  card.append(sub("İstemci: sayılar fonksiyondan (grid.rows()), ton sayıya göre"));
  const t2 = table(card, "g-sekmeler-istemci");
  window.grids.sekmelerIstemci = new Datagrid(t2, {
    name: "sekmelerIstemci",
    label: "Sekmeli istemci listesi",
    pageSize: 5,
    columns: cols(),
    use: [
      arraySource(people(40, 71) as unknown as Row[]),
      tabs({
        tabs: [...durumTabs, { id: "iptal", label: "İptal", values: { durum: "iptal" }, tone: (n) => ((n ?? 0) > 5 ? "bad" : "muted") }, { id: "taslak", label: "Taslak", values: { durum: "taslak" }, tone: "accent" }],
        counts: (_raw, grid) => {
          const rows = grid.rows();
          return Object.fromEntries([["hepsi", rows.length], ...Object.keys(durumLabels).map((k) => [k, countBy(rows, "durum", k)])]);
        },
      }),
    ],
  });

  card.append(sub("Dar alan: dokuz sekme"));
  const narrow = document.createElement("div");
  narrow.className = "v3m-narrow";
  card.append(narrow);
  const staff = people(48, 73) as unknown as Row[];
  const units = Array.from(new Set(staff.map((r) => String(r.birim)))).sort((a, b) => a.localeCompare(b, "tr"));
  const t3 = table(narrow, "g-sekmeler-dar");
  window.grids.sekmelerDar = new Datagrid(t3, {
    name: "sekmelerDar",
    label: "Birim sekmeli liste",
    pageSize: 4,
    columns: [column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" })],
    use: [
      arraySource(staff),
      tabs({
        label: "Birim",
        tabs: [{ id: "hepsi", label: "Tümü", values: {} }, ...units.map((u, i) => ({ id: `birim-${i}`, label: u, values: { birim: u } }))],
        counts: (_raw, grid) => {
          const rows = grid.rows();
          return Object.fromEntries([["hepsi", rows.length], ...units.map((u, i) => [`birim-${i}`, countBy(rows, "birim", u)])]);
        },
      }),
    ],
  });
}

/* ---------------- değişeni vurgulama ---------------- */
{
  const card = section(
    "degisen",
    "Değişeni vurgulama",
    "flashChanges(): aynı görünüm yeniden yüklendiğinde değeri değişen hücreler kısa süre işaretlenir (zemin + çerçeve). Sayfa, sıralama ya da arama değişince işaret konmaz. Burada sunucu her istekte birkaç satırı değiştirir; autoRefresh 5 sn'de bir yeniler.",
    "0.3.0",
  );
  const remote = people(40, 79) as unknown as Row[];
  let seed = 11;
  const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
  const states = Object.keys(durumLabels);
  let requests = 0;
  let write: (line: string) => void = () => {};
  const fetch = (_u: RequestInfo | URL, init?: RequestInit) => {
    const { body, page } = answer(remote, init);
    const changed: string[] = [];
    if (++requests > 1 && page.length) {
      const rows = new Set<Row>();
      for (let want = Math.min(page.length, 2 + next(2)); rows.size < want; ) rows.add(page[next(page.length)]!);
      for (const row of rows) {
        if (next(3) === 0) row.durum = states[(states.indexOf(String(row.durum)) + 1) % states.length];
        else row.tutar = Math.round((Number(row.tutar) + 100 + next(90_000) / 100) * 100) / 100;
        changed.push(String(row.kayit));
      }
    }
    write(`istek #${requests}${changed.length ? ` · sunucuda değişen: ${changed.join(", ")}` : ""}`);
    return json(body);
  };
  const box = tools(card, {
    "sessiz yenile": () => void grid.reload({ keepPage: true, silent: true }),
    "sayfa 2": () => grid.page(2),
    sırala: () => grid.sort([{ key: "tutar", dir: grid.sort()[0]?.dir === "asc" ? "desc" : "asc" }]),
  });
  const t = table(card, "g-degisen");
  write = log(card);
  const grid = (window.grids.degisen = new Datagrid(t, {
    name: "degisen",
    label: "Değişeni vurgulanan liste",
    pageSize: 8,
    columns: [kayit(), column.text("ad", { title: "Personel", sub: "birim" }), column.link("gorev", { title: "Görev", href: "#kisi-{id}" }), badge(), column.money("tutar", { title: "Tutar" })],
    host: { fetch: fetch as typeof window.fetch },
    use: [serverSide({ url: "/v3/degisen", protocol: yajra({ cells: "text" }) }), flashChanges(), autoRefresh({ every: 5000, initial: false })],
  }));
  t.closest(".dg")!.before(box);
}

/* ---------------- kolon genişliği ---------------- */
{
  const card = section(
    "kolon-genislik",
    "Kolon genişliği",
    "colResize(): başlığın kenarındaki çizgiyi sürükleyin; klavyede kulpa gelip ok tuşlarını kullanın (Shift: 1 px, Home: en dar, Enter: otomatik), çift tık otomatik genişliğe döner. Genişlikler hücrelere yazılmaz; stateSave ile saklanır.",
    "0.3.0",
  );
  const items = () => actions({ items: [{ id: "detay", label: "Detay", icon: "eye", href: "#kisi-{id}" }, { id: "not", label: "Not", handler: () => {} }] });
  const wideCols = (): ColumnDef[] => [
    kayit(true),
    column.text("ad", { title: "Personel", sub: "birim", copy: true }),
    column.phone("telefon", { title: "Telefon" }),
    column.text("gorev", { title: "Görev" }),
    badge(),
    column.money("tutar", { title: "Tutar" }),
  ];

  card.append(sub("colResize + stateSave + colVis + colReorder + columnFilters + işlemler kolonu"));
  const box = tools(card, { "genişlikleri sıfırla": () => window.grids.genislik && (window.grids.genislik as unknown as { colResize: { reset(): void } }).colResize.reset() });
  const t1 = table(card, "g-genislik");
  window.grids.genislik = new Datagrid(t1, {
    name: "genislik",
    label: "Boyutlanabilir liste",
    pageSize: 6,
    columns: [...wideCols(), column.actions()],
    use: [arraySource(people(24, 83) as unknown as Row[]), colResize(), stateSave(), colVis(), colReorder(), columnFilters(), items()],
  });
  t1.closest(".dg")!.before(box);

  card.append(sub("Uzun liste + stickyHeader(): sayfa kayınca başlık kopyası da aynı genişliklerde, kulpları çalışır"));
  const t2 = table(card, "g-genislik-yapiskan");
  window.grids.genislikYapiskan = new Datagrid(t2, {
    name: "genislikYapiskan",
    label: "Yapışık başlıklı boyutlanabilir liste",
    pageSize: 30,
    columns: wideCols(),
    use: [arraySource(people(30, 89) as unknown as Row[]), colResize(), stickyHeader()],
  });

  card.append(sub("400 satır (sanal satır)"));
  const t3 = table(card, "g-genislik-sanal");
  window.grids.genislikSanal = new Datagrid(t3, {
    name: "genislikSanal",
    label: "Sanal boyutlanabilir liste",
    pageSize: 400,
    columns: wideCols(),
    use: [arraySource(people(400, 97) as unknown as Row[]), colResize()],
  });

  card.append(sub("maxHeight: \"320px\" + columnFilters(): gövde kayar, filtreli başlık yerinde kalır"));
  const t4 = table(card, "g-genislik-sabit");
  window.grids.genislikSabit = new Datagrid(t4, {
    name: "genislikSabit",
    label: "Sabit yükseklikli boyutlanabilir liste",
    pageSize: 40,
    maxHeight: "320px",
    columns: wideCols(),
    use: [arraySource(people(40, 101) as unknown as Row[]), colResize(), columnFilters()],
  });

  card.append(sub("responsive(): kolon çerçeveden geniş yapılırsa sona yakın bir kolon katlanır"));
  const t5 = table(card, "g-genislik-katlanan");
  window.grids.genislikKatlanan = new Datagrid(t5, {
    name: "genislikKatlanan",
    label: "Katlanan boyutlanabilir liste",
    pageSize: 5,
    columns: wideCols(),
    use: [arraySource(people(12, 103) as unknown as Row[]), colResize(), responsive()],
  });
}

/* ---------------- listeden düzenleme ---------------- */
{
  const card = section(
    "hucre-duzenle",
    "Listeden düzenleme",
    "column.toggle() ve column.choice(): anahtar ve seçim kutusu hücrede kaydeder. Değer hemen görünür, kayıt başarısız olursa eski haline döner. Aktif kolonu kendi save fonksiyonunuzla, Nöbet (onay sorar) ve Durum kolonları istekle kaydeder. Kilitli satırlarda kontrol pasiftir, nedeni ipucunda.",
    "0.3.0",
  );
  const server = people(18, 107).map((p, i) => ({ ...p, aktif: i % 3 !== 1, nobet: i % 4 === 0, kilitli: i % 5 === 3 })) as unknown as Row[];
  let requests = 0;
  let fail: "" | "error" | "422" = "";
  const DENIED = "Sunucu reddetti: bu kayıt için sağlık raporu eksik.";
  let write: (line: string) => void = () => {};
  const takeFailure = () => {
    const f = fail;
    fail = "";
    return f;
  };
  const save = (field: string) => (row: Row, value: unknown) => {
    write(`istek #${++requests}: save() · ${String(row.kayit)} ${field}=${String(value)}`);
    const f = takeFailure();
    return new Promise<void>((resolve, reject) =>
      setTimeout(() => {
        if (f) return reject(new Error(f === "422" ? DENIED : "Bağlantı koptu, kayıt yapılamadı."));
        server.find((r) => r.id === row.id)![field] = value;
        resolve();
      }, 250),
    );
  };
  const fetch = (u: RequestInfo | URL, init?: RequestInit) => {
    const action = /\/v3\/personel\/(\d+)\/(\w+)$/.exec(String(u));
    if (!action) return json(answer(server, init).body);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    write(`istek #${++requests}: ${init?.method} ${new URL(String(u)).pathname} ${String(init?.body)}`);
    const f = takeFailure();
    return new Promise<Response>((resolve) =>
      setTimeout(() => {
        if (f) return resolve(json(f === "422" ? { message: DENIED } : {}, f === "422" ? 422 : 500));
        Object.assign(server.find((r) => String(r.id) === action[1])!, body);
        resolve(json({ status: true }));
      }, 250),
    );
  };
  const locked = (r: Row) => (r.kilitli ? "Kilitli kayıt: yalnız yönetici değiştirebilir" : null);
  const name = (r: Row) => String(r.ad);

  const box = tools(card, {
    "sıradaki kayıt hata versin": () => ((fail = "error"), write("sonraki kayıt hata verecek")),
    "422 dönsün": () => ((fail = "422"), write("sonraki kayıt 422 dönecek")),
    "sessiz yenile": () => void grid.reload({ keepPage: true, silent: true }),
  });
  const t = table(card, "g-duzenle");
  write = log(card);
  const grid = (window.grids.duzenle = new Datagrid(t, {
    name: "duzenle",
    label: "Listeden düzenlenen personel",
    pageSize: 6,
    columns: [
      column.text("ad", { title: "Personel", sub: "birim" }),
      column.toggle("aktif", { title: "Aktif", showLabel: true, save: save("aktif"), disabled: locked, rowLabel: name }),
      column.toggle("nobet", {
        title: "Nöbet",
        request: { url: "/v3/personel/{id}/nobet" },
        confirm: "{ad} için nöbet durumu değiştirilsin mi?",
        disabled: locked,
        rowLabel: name,
      }),
      column.choice("durum", { title: "Durum", options: durumLabels, request: { url: "/v3/personel/{id}/durum", method: "PATCH" }, disabled: locked, rowLabel: name }),
      column.money("tutar", { title: "Tutar" }),
    ],
    host: { fetch: fetch as typeof window.fetch },
    use: [serverSide({ url: "/v3/personel", protocol: yajra({ cells: "text" }) })],
  }));
  t.closest(".dg")!.before(box);
  grid.on("edit", (e) => write(`edit: ${String(e.row.kayit)} ${e.column}: ${String(e.previous)} → ${String(e.value)}`));
  grid.on("editerror", (e) => write(`editerror: ${String(e.row.kayit)} ${e.column}: ${String((e.error as Error)?.message ?? e.error)}`));
}

/* ---------------- Arapça + RTL ---------------- */
{
  const card = section(
    "rtl-ar",
    "Arapça + RTL",
    "dir=\"rtl\" kapsayıcı, locale: \"ar\" ve sayfanın verdiği Arapça messages: kopyala düğmesi, alt satır, göreli zaman, ilerleme çubuğu, anahtar, sekmeler ve kolon kulpları sağdan sola.",
    "0.3.0",
  );
  const hour = 3_600_000;
  const rows = people(14, 109).map((p, i) => ({
    ...p,
    aktif: i % 3 !== 2,
    kullanim: [42, 86, 97, 112, 10, 65, 80, 0, 55, 33, 93, 71, 20, 60][i]!,
    tarih: new Date(Date.now() - [0.05, 2, 26, 75, 400, 900][i % 6]! * hour).toISOString(),
  })) as unknown as Row[];
  const labels = { acik: "مفتوح", bekliyor: "قيد الانتظار", tamam: "مكتمل", iptal: "ملغى", taslak: "مسودة" };
  const wrap = document.createElement("div");
  wrap.dir = "rtl";
  wrap.lang = "ar";
  card.append(wrap);
  const t = table(wrap, "g-rtl-ar");
  window.grids.rtlAr = new Datagrid(t, {
    name: "rtlAr",
    label: "قائمة الموظفين",
    locale: "ar",
    pageSize: 5,
    messages: {
      search: "بحث…",
      searchLabel: "بحث",
      clear: "مسح",
      loading: "جارٍ التحميل…",
      empty: "لا توجد سجلات",
      emptyText: "لا يوجد ما يمكن عرضه بعد.",
      noMatch: "لا توجد نتائج مطابقة",
      noMatchText: "جرّب عبارة بحث أخرى.",
      clearSearch: "مسح البحث",
      clearFilters: "مسح عوامل التصفية",
      records: "سجل",
      info: (from, to, filtered, total) => `${from}–${to} من ${filtered}${total ? ` (الإجمالي ${total})` : ""}`,
      pageSize: "لكل صفحة",
      page: "صفحة",
      pageOf: (n) => `من ${n}`,
      pagination: "ترقيم الصفحات",
      first: "الصفحة الأولى",
      prev: "الصفحة السابقة",
      next: "الصفحة التالية",
      last: "الصفحة الأخيرة",
      all: "الكل",
      skip: "تخطي الجدول",
      sortedAsc: (c) => `الترتيب: ${c}، تصاعدي`,
      sortedDesc: (c) => `الترتيب: ${c}، تنازلي`,
      sortCleared: "أُلغي الترتيب",
      found: (n) => `عدد النتائج: ${n}`,
      pageAnnounce: (p, n) => `صفحة ${p} من ${n}`,
      regionLabel: "جدول البيانات",
      copy: "نسخ",
      copyValue: (v) => `نسخ: ${v}`,
      copied: "تم النسخ",
      copyFailed: "تعذّر النسخ.",
    },
    columns: [
      column.text("kayit", { title: "السجل", copy: true, render: (v) => Object.assign(document.createElement("span"), { className: "dg-id", textContent: String(v) }) }),
      column.text("ad", { title: "الموظف", sub: "birim" }),
      column.badge("durum", { title: "الحالة", labels, tones: durumTones }),
      column.date("tarih", { title: "آخر تحديث", relative: true }),
      column.progress("kullanim", { title: "الحصة", tones: { 0: "ok", 80: "warn", 95: "bad" } }),
      column.toggle("aktif", {
        title: "نشط",
        save: () => new Promise<void>((done) => setTimeout(done, 250)),
        rowLabel: (r) => String((r as Row).ad),
        messages: { on: "مفعّل", off: "متوقف", failed: "تعذّر الحفظ" },
      }),
    ],
    use: [
      arraySource(rows),
      tabs({
        tabs: [
          { id: "hepsi", label: "الكل", values: {} },
          { id: "acik", label: labels.acik, values: { durum: "acik" }, tone: "info" },
          { id: "bekliyor", label: labels.bekliyor, values: { durum: "bekliyor" }, tone: "warn" },
          { id: "tamam", label: labels.tamam, values: { durum: "tamam" }, tone: "ok" },
        ],
        counts: (_raw, grid) => {
          const all = grid.rows();
          return { hepsi: all.length, acik: countBy(all, "durum", "acik"), bekliyor: countBy(all, "durum", "bekliyor"), tamam: countBy(all, "durum", "tamam") };
        },
        messages: { label: "العرض", applied: (l) => `العرض: ${l}` },
      }),
      colResize({
        messages: {
          resize: (c) => `عرض العمود: ${c}`,
          hint: "اسحب أو استخدم مفاتيح الأسهم. نقرتان: عرض تلقائي",
          announce: (c, px) => `${c}: ${px} بكسل`,
          reset: (c) => `${c}: عرض تلقائي`,
        },
      }),
    ],
  });
}
