// Yenilikler: son sürümdeki her değişiklik için canlı bir örnek; sayfanın en üstünde durur.
import "@/styles/cell-edit.css";
import "@/styles/col-resize.css";
import "@/styles/flash-changes.css";
import "@/styles/saved-filters.css";
import "@/styles/selection.css";
import "@/styles/tabs.css";
import { Datagrid, actions, arraySource, colResize, column, columnFilters, copyRows, flashChanges, reorderColumn, rowReorder, savedFilters, selection, serverSide, tabs, yajra } from "@/index";
import type { Row } from "@/index";
import { durumLabels, durumTones, people } from "../data";
import { log, table, tools } from "../shared";

const VERSION = "0.3.1";

/** One JSON response, as a server would send it. */
const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }));

/** The classic server-side wire on a local array (search, order, paging), plus `extra` filtering. */
function wire(rows: Row[], extra: (row: Row, p: URLSearchParams) => boolean = () => true) {
  return (_u: RequestInfo | URL, init?: RequestInit) => {
    const p = new URLSearchParams(String(init?.body ?? ""));
    const q = (p.get("search[value]") ?? "").toLocaleLowerCase("tr");
    const hits = rows.filter((r) => extra(r, p) && (!q || String(r.ad).toLocaleLowerCase("tr").includes(q)));
    const start = Number(p.get("start") ?? 0);
    const length = Number(p.get("length") ?? 10);
    return json({ draw: Number(p.get("draw")), recordsTotal: rows.length, recordsFiltered: hits.length, data: hits.slice(start, length < 0 ? undefined : start + length) });
  };
}

interface News {
  id: string;
  title: string;
  lead: string;
  build(card: HTMLElement): void;
}

const items: News[] = [
  {
    id: "yeni-hucreler",
    title: "Daha çok şey anlatan hücreler (0.3.0)",
    lead: "Değerin yanında kopyala düğmesi, altında soluk ikinci satır, uzun metni iki satırda kesme, “3 dakika önce” gibi kendini güncelleyen zaman ve ilerleme çubuğu.",
    build(card) {
      const t = table(card, "n-hucreler");
      const write = log(card);
      const rows = people(8, 31).map((p, i) => ({
        ...p,
        kullanim: [42, 86, 97, 112, 10, 65, 80, 55][i]!,
        tarih: new Date(Date.now() - [3, 125, 1560, 4500][i % 4]! * 60_000).toISOString(),
      })) as unknown as Row[];
      const g = new Datagrid(t, {
        name: "n-hucreler",
        label: "Hücre seçenekleri örneği",
        pageSize: 4,
        columns: [
          column.text("ad", { title: "Personel", sub: "birim" }),
          column.phone("telefon", { title: "Telefon", copy: true }),
          column.text("gorev", { title: "Görev", clamp: 2 }),
          column.date("tarih", { title: "Güncelleme", relative: true }),
          column.progress("kullanim", { title: "Kota", tones: { 0: "ok", 80: "warn", 95: "bad" } }),
        ],
        use: [arraySource(rows)],
      });
      g.on("copy", (e) => write(`kopyalandı: ${e.text}`));
    },
  },
  {
    id: "yeni-duzenleme",
    title: "Listeden düzenleme ve kolon genişliği (0.3.0)",
    lead: "Kayda girmeden aç/kapa ve durum seçimi; kayıt başarısız olursa kontrol eski haline döner. Başlık kenarındaki çizgiyi sürükleyerek kolonu genişletin, çift tıkla geri alın.",
    build(card) {
      const t = table(card, "n-duzenleme");
      const write = log(card);
      const rows = people(8, 37).map((p, i) => ({ ...p, aktif: i % 3 !== 1 })) as unknown as Row[];
      const save = () => new Promise<void>((done) => setTimeout(done, 250));
      const g = new Datagrid(t, {
        name: "n-duzenleme",
        label: "Listeden düzenleme örneği",
        pageSize: 4,
        columns: [
          column.text("ad", { title: "Personel" }),
          column.toggle("aktif", { title: "Aktif", showLabel: true, save, rowLabel: (r) => String((r as Row).ad) }),
          column.choice("durum", { title: "Durum", options: durumLabels, save, rowLabel: (r) => String((r as Row).ad) }),
          column.money("tutar", { title: "Tutar" }),
        ],
        use: [arraySource(rows), colResize()],
      });
      g.on("edit", (e) => write(`kaydedildi: ${String(e.row.ad)} · ${e.column} → ${String(e.value)}`));
    },
  },
  {
    id: "yeni-sekmeler",
    title: "Sayılı sekmeler ve değişeni vurgulama (0.3.0)",
    lead: "Durum sekmeleri kayıt sayılarıyla. “sessiz yenile”ye basın: sayfa yerinde kalır, değeri değişen hücreler kısa süre işaretlenir.",
    build(card) {
      const rows = people(24, 41) as unknown as Row[];
      let turn = 0;
      const box = tools(card, {
        "sessiz yenile": () => {
          // the "server" changes two rows of the page on screen
          const shown = g.viewRows();
          turn++;
          for (const step of [0, 2]) {
            const row = shown[(turn + step) % shown.length];
            if (row) row.tutar = Math.round((Number(row.tutar) + 250) * 100) / 100;
          }
          void g.reload({ keepPage: true, silent: true });
        },
      });
      card.prepend(box);
      const t = table(card, "n-sekmeler");
      const count = (all: Row[], durum: string) => all.filter((r) => r.durum === durum).length;
      const g = new Datagrid(t, {
        name: "n-sekmeler",
        label: "Sekmeli örnek",
        pageSize: 4,
        columns: [column.text("ad", { title: "Personel" }), column.badge("durum", { title: "Durum", labels: durumLabels, tones: durumTones }), column.money("tutar", { title: "Tutar" })],
        use: [
          arraySource(rows),
          tabs({
            tabs: [
              { id: "hepsi", label: "Tümü", values: {} },
              { id: "acik", label: "Açık", values: { durum: "acik" }, tone: "info" },
              { id: "bekliyor", label: "Beklemede", values: { durum: "bekliyor" }, tone: "warn" },
              { id: "tamam", label: "Tamamlandı", values: { durum: "tamam" }, tone: "ok" },
            ],
            counts: (_raw, grid) => {
              const all = grid.rows();
              return { hepsi: all.length, acik: count(all, "acik"), bekliyor: count(all, "bekliyor"), tamam: count(all, "tamam") };
            },
          }),
          flashChanges(),
        ],
      });
    },
  },
  {
    id: "yeni-kopyala",
    title: "Seçili satırları kopyalama ve boş durum düğmeleri (0.3.0)",
    lead: "Satır seçip “Kopyala”ya basın, tablolama programına yapıştırın. “eşleşmeyen arama” boş listeyi gösterir: yanında aramayı temizleme ve kendi düğmeniz.",
    build(card) {
      const write = log(card);
      const box = tools(card, { "eşleşmeyen arama": () => g.search("Nemesis") });
      card.prepend(box);
      const t = table(card, "n-kopyala");
      card.append(card.querySelector(".demo-log")!);
      const g = new Datagrid(t, {
        name: "n-kopyala",
        label: "Kopyalama örneği",
        pageSize: 4,
        columns: [column.select(), column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" }), column.money("tutar", { title: "Tutar" })],
        empty: { actions: [{ id: "yeni", label: "Yeni kayıt", variant: "primary", when: "always", onClick: () => write("Yeni kayıt tıklandı") }] },
        use: [arraySource(people(10, 43) as unknown as Row[]), selection({ bulk: { actions: [copyRows()] } })],
      });
      g.on("copy", (e) => write(`${e.count} satır kopyalandı`));
      // two rows picked from the start, so the button has something to copy
      const off = g.on("load", () => {
        off();
        (g as Datagrid & { selection: { select(keys: string[]): void } }).selection.select(g.viewRows().slice(0, 2).map((r) => g.keyOf(r)));
      });
    },
  },
  {
    id: "yeni-kayitli-filtreler",
    title: "Kayıtlı filtreler (0.2.0)",
    lead: "Filtreleri adıyla kaydedin, tek tıkla geri getirin. Bir kolon başlığından filtre uygulayın (ya da arama yapın), “Kayıtlı filtreler” düğmesinden kaydedin; kayıtlar tarayıcıda kalır.",
    build(card) {
      const t = table(card, "n-kayitli");
      new Datagrid(t, {
        name: "n-kayitli",
        label: "Kayıtlı filtre örneği",
        pageSize: 5,
        columns: [column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" }), column.money("tutar", { title: "Tutar" })],
        use: [arraySource(people(30, 19) as unknown as Row[]), columnFilters(), savedFilters({ key: "n-kayitli" })],
      });
    },
  },
  {
    id: "yeni-locale",
    title: "Bozuk dil etiketi grid'i düşürmez",
    lead: "locale (ya da <html lang>) geçersiz bir değer taşıdığında grid artık kurulur: değer DG015 uyarısıyla atlanır, sıradaki aday kullanılır (sayfa dili → tarayıcı dili → en). Bu grid'e bilerek locale: \"tr_TR\" verildi; konsolda uyarıyı görürsünüz.",
    build(card) {
      const t = table(card, "n-locale");
      const write = log(card);
      const g = new Datagrid(t, {
        name: "n-locale",
        label: "Bozuk dil etiketi",
        locale: "tr_TR",
        pageSize: 5,
        columns: [column.text("ad", { title: "Personel" }), column.money("tutar", { title: "Tutar" }), column.date("tarih", { title: "Tarih" })],
        use: [arraySource(people(12, 5) as unknown as Row[])],
      });
      write(`locale: "tr_TR" → geçersiz, atlandı · kullanılan: grid.locale = "${g.locale}"`);
    },
  },
  {
    id: "yeni-ipucu",
    title: "Kendi ipucu: kontrollerde title yok",
    lead: "Pager, temizle, kolon, ⋯ gibi kontroller artık title taşımıyor; ipucu tek bir top-layer elemanda gösteriliyor (hover'da 0,5 sn sonra, klavye odağında hemen). Sayfa geneli bir [title] ipucu eklentisi (Bootstrap tooltip gibi) grid'e dokunamaz, pager yeniden çizilince ipucu asılı kalmaz. Eklentiyi açın, sonra pager'da ileri/geri tıklayın.",
    build(card) {
      let on = false;
      let tip: HTMLElement | null = null;
      // a page-wide [title] tooltip plugin: what used to leave orphans behind
      const over = (e: Event) => {
        const el = (e.target as Element).closest<HTMLElement>("[title]");
        if (!on || !el || !card.contains(el)) return;
        tip?.remove();
        tip = document.createElement("div");
        tip.className = "demo-host-tip";
        tip.textContent = `[title] eklentisi: ${el.title}`;
        const r = el.getBoundingClientRect();
        tip.style.left = `${r.left + window.scrollX}px`;
        tip.style.top = `${r.top + window.scrollY - 30}px`;
        document.body.append(tip);
        el.addEventListener("mouseleave", () => (tip?.remove(), (tip = null)), { once: true });
      };
      document.addEventListener("mouseover", over);
      const box = tools(card, {});
      const toggle = document.createElement("button");
      toggle.type = "button";
      toggle.textContent = "[title] eklentisi: kapalı";
      toggle.addEventListener("click", () => {
        on = !on;
        toggle.textContent = `[title] eklentisi: ${on ? "açık" : "kapalı"}`;
      });
      const host = document.createElement("button");
      host.type = "button";
      host.title = "Host'un kendi düğmesi (eklenti bunu yakalar)";
      host.textContent = "Host düğmesi (title'lı)";
      box.append(toggle, host);
      card.prepend(box);
      const t = table(card, "n-ipucu");
      const write = log(card);
      const g = new Datagrid(t, {
        name: "n-ipucu",
        label: "İpucu örneği",
        pageSize: 5,
        columns: [column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" }), column.phone("telefon", { title: "Telefon", whatsapp: true })],
        use: [arraySource(people(30, 9) as unknown as Row[])],
      });
      g.on("render", () => write(`yeniden çizildi · grid içinde [title] sayısı: ${g.root.querySelectorAll("[title]").length} · [data-dg-tip]: ${g.root.querySelectorAll("[data-dg-tip]").length}`));
    },
  },
  {
    id: "yeni-iserror",
    title: "action(): 200 içindeki hata (isError)",
    lead: "Bazı controller'lar hatayı 200 + { status: false, error } ile döner; eskiden bu \"İşlem tamamlandı\" sayılıp liste yenileniyordu. configure({ isError }) ya da grid'in host.isError kuralı gövdeyi denetler: hata bildirilir, reload olmaz. Tek id'li grupları silmeyi deneyin (sunucu reddeder), çift id'liler başarılı.",
    build(card) {
      const t = table(card, "n-iserror");
      const write = log(card);
      const groups = ["S.T.A.R.S. Alfa", "S.T.A.R.S. Bravo", "U.B.C.S.", "B.S.A.A."].map((ad, i) => ({ id: i + 1, ad, uye: 4 + i * 3 }));
      const g = new Datagrid(t, {
        name: "n-iserror",
        label: "Gruplar",
        columns: [column.text("ad", { title: "Grup" }), column.number("uye", { title: "Üye" }), column.actions()],
        host: {
          fetch: ((u: RequestInfo | URL) => {
            const id = Number(String(u).split("/").pop());
            return id % 2 ? json({ status: false, error: "Grup kullanımda, silinemez." }) : json({ status: true, message: "Grup silindi." });
          }) as typeof fetch,
          isError: (b) => (b as { status?: unknown; error?: string })?.status === false && ((b as { error?: string }).error ?? true),
        },
        use: [
          arraySource(groups),
          actions({ items: [{ id: "sil", label: "Sil", icon: "trash", tone: "danger", request: { url: "/n/grup/{id}", method: "DELETE" }, reload: false }] }),
        ],
      });
      g.on("action", ({ row }) => write(`✓ ${row.ad}: başarı (200, status: true)`));
      g.on("actionerror", ({ row, error }) => write(`✗ ${row.ad}: hata (200, status: false) → ${(error as { message?: string }).message}`));
    },
  },
  {
    id: "yeni-thenable",
    title: "Toplu işlem: catch'siz thenable",
    lead: "Bulk düğmesinin onClick'i yalnız then'i olan bir nesne dönerse (bazı onay penceresi kütüphaneleri böyle) düğme eskiden kalıcı meşgul kalıyordu. Şimdi her thenable beklenir. Birkaç satır seçip Onayla'ya basın: 1,5 sn meşgul, sonra yeniden kullanılabilir.",
    build(card) {
      const t = table(card, "n-thenable");
      const write = log(card);
      new Datagrid(t, {
        name: "n-thenable",
        label: "Toplu işlem",
        pageSize: 5,
        columns: [column.select(), column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" })],
        use: [
          arraySource(people(10, 11) as unknown as Row[]),
          selection({
            bulk: {
              actions: [{
                id: "onayla",
                label: "Onayla",
                icon: "check",
                onClick: (p) => {
                  write(`onClick → { then } döndü (catch/finally yok) · ${p.all ? "tümü" : `${p.keys.length} satır`}`);
                  return { then: (ok: () => void) => void setTimeout(() => (write("thenable çözüldü → düğme yeniden etkin"), ok()), 1500) } as unknown as PromiseLike<void>;
                },
              }],
            },
          }),
        ],
      });
    },
  },
  {
    id: "yeni-reorder",
    title: "Satır taşıma süzülmüş listede kapanır",
    lead: "Arama ya da filtre satır gizlerken sıra kaydedilseydi gizli satırların yeri kaybolurdu. Aramaya \"Redfield\" yazın: tutamaklar pasifleşir, ipucu nedenini söyler. Aramayı temizleyince geri gelir.",
    build(card) {
      const t = table(card, "n-reorder");
      const write = log(card);
      const crew = ["Jill Valentine", "Chris Redfield", "Leon S. Kennedy", "Claire Redfield", "Rebecca Chambers", "Barry Burton"].map((ad, i) => ({ id: i + 1, sira: i + 1, ad }));
      new Datagrid(t, {
        name: "n-reorder",
        label: "Sıralı ekip",
        sort: [["sira", "asc"]],
        columns: [reorderColumn(), column.number("sira", { title: "Sıra" }), column.text("ad", { title: "Personel" })],
        use: [arraySource(crew), rowReorder({ orderKey: "sira", onEnd: (e) => void write(`kaydedildi: ${e.row.ad} → ${e.to + 1}. sıra`) })],
      });
    },
  },
  {
    id: "yeni-params",
    title: "lastRequestParams(): telde ne gittiyse",
    lead: "yajra({ data: fn }) ile eklenen filtreler (DataTables'taki ajax.data alışkanlığı) ve kolon dışı filters() anahtarları artık lastRequestParams()'ta ve \"filtre sonucunun tümü\" yükünde görünüyor; değişince \"tümü\" seçimi sıfırlanır. Birimi değiştirin, 'tümünü seç'i deneyin, Dışa aktar'a basın.",
    build(card) {
      const rows = people(60, 13) as unknown as Row[];
      const units = Array.from(new Set(rows.map((r) => String(r.birim))));
      const sel = document.createElement("select");
      sel.setAttribute("aria-label", "Birim (data fn)");
      sel.innerHTML = `<option value="">Birim: tümü</option>` + units.map((u) => `<option>${u}</option>`).join("");
      const t = table(card, "n-params");
      const write = log(card);
      const g = new Datagrid(t, {
        name: "n-params",
        label: "Telde giden parametreler",
        pageSize: 5,
        columns: [column.select(), column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" })],
        host: { fetch: wire(rows, (r, p) => (!p.get("f_birim") || r.birim === p.get("f_birim")) && (p.get("durum") !== "acik" || r.durum === "acik")) as typeof fetch },
        use: [
          serverSide({ url: "/n/liste", protocol: yajra({ cells: "text", data: (d: Record<string, unknown>) => void (sel.value ? (d.f_birim = sel.value) : null) }) }),
          selection({ bulk: { actions: [{ id: "aktar", label: "Dışa aktar", icon: "download", onClick: (p) => write(`bulk yükü → all=${p.all} query.params=${JSON.stringify(p.all ? p.query?.params : undefined)}`) }] } }),
        ],
      });
      const box = tools(card, {
        "filters({ durum: 'acik' })": () => g.filters({ durum: "acik" }),
        "filtreyi kaldır": () => g.filters({ durum: null }),
      });
      sel.addEventListener("change", () => void g.reload());
      box.append(sel);
      card.prepend(box);
      g.on("load", () => write(`lastRequestParams() → ${JSON.stringify(g.lastRequestParams())}`));
    },
  },
  {
    id: "yeni-link",
    title: "href aksiyonları gerçek bağlantı",
    lead: "href'li satır aksiyonları artık <a href>: orta tık ve Ctrl+tık yeni sekmede açar, sağ tıkta \"Bağlantı adresini kopyala\" var, durum çubuğu adresi gösterir. Düz tık eskisi gibi onaydan ve beforeAction'dan geçer. Pasif (nedenli) öğe düğme olarak kalır.",
    build(card) {
      const t = table(card, "n-link");
      const write = log(card);
      const g = new Datagrid(t, {
        name: "n-link",
        label: "Bağlantılı aksiyonlar",
        pageSize: 5,
        columns: [column.text("ad", { title: "Personel" }), column.text("birim", { title: "Birim" }), column.actions()],
        use: [
          arraySource(people(8, 17) as unknown as Row[]),
          actions({
            items: [
              { id: "detay", label: "Detay", icon: "eye", href: "#kisi-{id}" },
              { id: "rapor", label: "Rapor", href: "?rapor={id}", target: "_blank", confirm: "{ad} raporu yeni sekmede açılsın mı?", disabled: (r) => (r.durum === "iptal" ? "İptal edilmiş kaydın raporu yok" : null) },
            ],
          }),
        ],
      });
      g.on("beforeAction", ({ id, row }) => (write(`beforeAction: ${id} · ${row.ad}`), true));
    },
  },
  {
    id: "yeni-grup",
    title: "Aksiyonlar bitişik buton grubu",
    lead: "Satır içi aksiyonlar artık tek parça bir buton grubu (varsayılan). Pasifleşebilen öğe ⓘ'nin yerini her satırda ayırır, böylece gruplar satırdan satıra hizalı kalır. actions({ buttonGroup: false }) eski ayrı düğmelere döner; düğmeyle karşılaştırın.",
    build(card) {
      let grouped = true;
      let g: Datagrid | null = null;
      const rows = people(10, 23) as unknown as Row[];
      const t = table(card, "n-grup");
      const make = () => {
        g?.destroy();
        g = new Datagrid(t, {
          name: "n-grup",
          label: "Buton grubu",
          pageSize: 5,
          columns: [column.text("ad", { title: "Personel" }), column.badge("durum", { title: "Durum", labels: durumLabels, tones: durumTones }), column.actions()],
          use: [
            arraySource(rows),
            actions({
              buttonGroup: grouped,
              items: [
                { id: "detay", label: "Detay", icon: "eye", href: "#kisi-{id}" },
                { id: "onayla", label: "Onayla", icon: "check", handler: () => {}, disabled: (r) => (r.durum === "tamam" ? "Zaten tamamlandı" : r.durum === "iptal" ? "İptal edilmiş kayıt onaylanamaz" : null) },
              ],
            }),
          ],
        });
      };
      const box = tools(card, {});
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = "buttonGroup: true";
      b.addEventListener("click", () => {
        grouped = !grouped;
        b.textContent = `buttonGroup: ${grouped}`;
        make();
      });
      box.append(b);
      card.prepend(box);
      make();
    },
  },
  {
    id: "yeni-text",
    title: "render içinde ctx.text(row, alan)",
    lead: "yajra her metni sunucuda kaçırır (&amp;). render'a gelen value çözülmüş gelir ama row'daki diğer alanlar ham kalır; ctx.text(row, \"alan\") onları metin olarak verir (row'un kendisi değişmez). Soldaki sütun row.ad'ı ham, sağdaki ctx.text ile basıyor.",
    build(card) {
      const t = table(card, "n-text");
      const names = ["Barry & Moira Burton", "Chris <Redfield>", "Jill \"Valentine\"", "Ada Wong & Leon"];
      const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
      const rows = names.map((ad, i) => ({ id: i + 1, ad: esc(ad), birim: esc(["R&D", "S.T.A.R.S.", "R.P.D.", "Ar-Ge & Lab"][i]!) }));
      new Datagrid(t, {
        name: "n-text",
        label: "Kaçırılmış alanlar",
        columns: [
          { key: "ad", title: "Personel (value)" },
          column.text("ham", { title: "row.ad (ham)", sortable: false, render: (_v, row) => String(row.ad) }),
          column.text("metin", { title: "ctx.text(row, \"ad\") · birim", sortable: false, render: (_v, row, ctx) => `${ctx.text(row, "ad")} · ${ctx.text(row, "birim")}` }),
        ],
        host: { fetch: wire(rows) as typeof fetch },
        use: [serverSide({ url: "/n/kacis", protocol: yajra() })],
      });
    },
  },
];

/** The section on top of the page (above the overview) with one card per change. */
export function buildNews(): void {
  const main = document.getElementById("main")!;
  const nav = document.getElementById("nav")!;
  const s = document.createElement("section");
  s.className = "demo";
  s.id = "yenilikler";
  const h2 = document.createElement("h2");
  h2.textContent = `Yenilikler · ${VERSION}`;
  const lead = document.createElement("p");
  lead.className = "lead";
  lead.textContent = `${VERSION}: dar tabloda ilk kolonun kopyala düğmesi değerin üstüne binmiyor. 0.3.0 ile gelenler en üstte; (0.2.0) yazan kart 0.2.0, sürüm yazmayanlar 0.1.1 değişiklikleri. Her biri için canlı bir örnek. Eski sürümde nasıl davrandığı her kartın açıklamasında.`;
  s.append(h2, lead);
  const list = document.createElement("div");
  list.className = "news-list";
  // a wide table must scroll inside its card, not widen the page
  list.style.gridTemplateColumns = "minmax(0, 1fr)";
  for (const it of items) {
    const box = document.createElement("article");
    box.className = "news-item";
    box.id = it.id;
    const h3 = document.createElement("h3");
    h3.textContent = it.title;
    const p = document.createElement("p");
    p.className = "lead";
    p.textContent = it.lead;
    const card = document.createElement("div");
    card.className = "demo-card";
    box.append(h3, p, card);
    list.append(box);
    it.build(card);
  }
  s.append(list);
  main.prepend(s);
  const g = document.createElement("div");
  g.className = "group";
  g.textContent = "Yeni";
  const a = document.createElement("a");
  a.href = "#yenilikler";
  a.textContent = `Yenilikler ${VERSION}`;
  const first = nav.querySelector(":scope > a, :scope > .group");
  nav.insertBefore(g, first);
  nav.insertBefore(a, first);
}
