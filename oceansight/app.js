/* ===== Kertas Fenomena v2 — GFS (SST / Anomali / Klimatologi / Indeks) ===== */
"use strict";

/* ===== SUMBER DATA =====
   Aturannya SAMA PERSIS dengan Atmosight dan Smokewatch, sengaja, supaya tiga
   app ini tidak punya tiga perilaku berbeda untuk hal yang sama.

   Yang DEKAT, kiriman server cirrus lewat hostingan ini sendiri, jadi utama.
   Yang JAUH, keluaran GitHub Actions di repo kertas-fenomena, jadi cadangan.

   Manifesnya bernama climate.json, BUKAN catalog.json seperti dua app lain.
   Itu disengaja, susunan keluaran kertas-fenomena dipakai apa adanya supaya
   pipeline-nya tidak perlu disentuh sama sekali. */
const DATA_DEKAT = "../backend/oceansight/data/output/";
const DATA_CADANGAN = "https://bungakertas-py.github.io/kertas-fenomena/data/output/";
const MANIFES = "climate.json";
const SEGAR_MAKS_MS = 24 * 60 * 60 * 1000;

let DATA_BASE = DATA_DEKAT;
let SUMBER_CADANGAN = false;
/* Kiriman cirrus sudah mendarat SESUDAH halaman ini dibuka, selagi kita
   berdiri di cadangan. Diisi intaiCirrus(), dibaca tandaiSumber(). */
let cirrusSiap = false;
let manifesMendarat = null;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const MONTHS_FULL = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
const nlng = (l) => ((l % 360) + 360) % 360;
const $ = (id) => document.getElementById(id);
const toWIB = (iso) => new Date(new Date(iso).getTime() + 7 * 3600e3);

const VIEW_CORE = L.latLngBounds([-30, 80], [30, 210]);
const NINO_COLORS = { nino12: "#f76707", nino3: "#f2c037", nino34: "#7048e8", nino4: "#22b8cf" };
const NINO_LABEL = { nino12: "NINO 1+2", nino3: "NINO 3", nino34: "NINO 3.4", nino4: "NINO 4" };
const NINO_ORDER = ["nino12", "nino3", "nino34", "nino4"];

/* Legenda per layer (cocok gradasi kontinu process.py). */
const SST_CELLS = [["0", "#08036b", 1], ["4", "#1e5ba5", 1], ["8", "#3885bc", 1], ["12", "#3cadb6", 0],
  ["16", "#4ecc8b", 0], ["20", "#95d245", 0], ["24", "#ecc317", 0], ["28", "#ef780d", 1], ["32", "#a50026", 1]];
// Anomali: palet SEISMIC (cocok render_anom_png backend), -3..+3 degC; basemap gelap saat anom aktif
const ANOM_CELLS = [["-3", "#00004c", 1], ["-2", "#0000c2", 1], ["-1", "#5555ff", 1], ["-0.5", "#a9a9ff", 0],
  ["0", "#fffdfd", 0], ["+0.5", "#ffa9a9", 0], ["+1", "#ff5555", 1], ["+2", "#d30000", 1], ["+3", "#800000", 1]];
// Arus: palet OCEAN (cocok render_speed_png backend), 0..2 m/s
const SPEED_CELLS = [["0", "#008000", 1], ["0.25", "#005020", 1], ["0.5", "#002040", 1], ["0.75", "#001060", 1],
  ["1", "#004080", 1], ["1.5", "#42a0c0", 1], ["2", "#ffffff", 0]];
// Salinitas: palet HALINE (cocok render_salinity_png backend), 30..38 PSU
const SAL_CELLS = [["30", "#111854", 1], ["31", "#1b397d", 1], ["32", "#1d5c91", 1], ["33", "#197f94", 1],
  ["34", "#1e9c8a", 1], ["35", "#53b670", 0], ["36", "#95cc5b", 0], ["37", "#d4e06f", 0], ["38", "#f5f2aa", 0]];
/* Klorofil-a 0..1,5 mg/m3. Hex-nya HARUS sama persis dengan CHL_RGB di
   backend/pipeline/process.py, kalau tidak legendanya berbohong soal peta. */
const CHL_CELLS = [["0", "#0b183a", 1], ["0.15", "#0e2c52", 1], ["0.3", "#104563", 1], ["0.45", "#115f66", 1],
  ["0.6", "#17775f", 1], ["0.9", "#4ea043", 1], ["1.2", "#aac036", 0], ["1.5", "#f0dd78", 0]];
/* Zona potensi ikan: TIGA kelas, bukan gradasi. Rendah digambar gelap di legenda
   tapi di peta dia tembus pandang penuh, sebab yang perlu menonjol cuma dua teratas. */
const ZONA_CELLS = [["Rendah", "#1a2330", 1], ["Sedang", "#e8b23c", 0], ["Tinggi", "#e0531f", 0]];
const LAYER_LEGEND = {
  sst: { head: "°C", cells: SST_CELLS }, anom: { head: "°C", cells: ANOM_CELLS },
  clim: { head: "°C", cells: SST_CELLS }, index: { head: "°C", cells: ANOM_CELLS },
  current: { head: "m/s", cells: SPEED_CELLS }, sal: { head: "PSU", cells: SAL_CELLS },
  subt: { head: "°C", cells: SST_CELLS },
  chl: { head: "mg/m³", cells: CHL_CELLS },
};
/* Layer -> frame-source di state.layers (current diambil dari state.currents.frames) */
const FRAME_SRC = { sst: "sst", anom: "anom", clim: "clim", index: "anom", sal: "sal", chl: "chl" };
/* Alamat dasar KHUSUS per lapisan. Biasanya kosong dan semua ikut DATA_BASE. Diisi cuma
   kalau satu lapisan diambil dari cadangan sedangkan manifes utamanya dari cirrus, lihat
   lengkapiZonaIkan(). Tanpa ini gambarnya dicari di cirrus yang memang belum punya. */
const BASIS_LAPIS = {};
function basisUntuk(key) { return BASIS_LAPIS[key] || DATA_BASE; }

let state = null;
/* ANOMALI SST yang dibuka duluan, diputuskan pemilik 22 Oktober 2026,
   menggantikan Suhu Muka Laut.

   Alasannya soal apa yang terbaca sekejap. Peta SST mentah di Indonesia
   hampir seluruhnya hangat merata, 28 sampai 31 derajat, jadi yang terlihat
   pertama kali itu pita warna yang nyaris seragam dan tidak memberi tahu
   apa apa. Anomali menunjukkan SELISIHNYA dari biasa, dan di situlah El
   Nino, La Nina, dan kolam hangat kelihatan tanpa perlu diklik dulu. */
let activeLayer = "anom";
let lastLayer = "anom";   // layer parameter terakhir sebelum masuk mode Indeks (buat tombol matikan)
let frames = [];
let frameIdx = 0;
let overlay = null;
let zoneLayer = null;
let zonesLayer = null, zonesOn = false;
let dataBounds = null;
let playing = false, playTimer = null;
let selectedIndex = "nino34";
let selectedDepth = 0;   // indeks kedalaman aktif untuk layer Suhu Bawah Permukaan

/* ---- Peta (tanpa basemap, latar gelap; SST melayang di atas laut) ---- */
const map = L.map("map", {
  zoomControl: false, attributionControl: false,
  minZoom: 2, maxZoom: 9, zoomSnap: 0.25, worldCopyJump: false,
  maxBoundsViscosity: 1.0,   // batas KAKU: tak bisa di-drag ke luar domain data (kiri/kanan/atas/bawah)
}).setView([0, 150], 3);
map.createPane("basemap"); map.getPane("basemap").style.zIndex = 380;
map.createPane("labels"); map.getPane("labels").style.zIndex = 650; map.getPane("labels").style.pointerEvents = "none";   // nama kota DI ATAS data, biar kebaca
map.createPane("sst"); map.getPane("sst").style.zIndex = 390;   // DI BAWAH overlayPane(400): partikel velocity (leaflet-velocity taruh di overlayPane) muncul di ATAS data
/* Batas administrasi. 450 itu DI ATAS data (sst 390, overlayPane 400 untuk
   partikel arus) tapi DI BAWAH kotak indeks (460) dan nama tempat (650).
   Urutan yang sama dengan Atmosight. */
map.createPane("admin"); map.getPane("admin").style.zIndex = 450; map.getPane("admin").style.pointerEvents = "none";
map.createPane("boxes"); map.getPane("boxes").style.zIndex = 460; map.getPane("boxes").style.pointerEvents = "none";
/* Overlay zona ikan: DI ATAS data (390) dan di atas partikel arus (overlayPane 400),
   tapi DI BAWAH batas administrasi (450). Dia memang dimaksudkan menutupi parameter yang
   sedang tampil, itu gunanya overlay, tapi garis pantai harus tetap terbaca di atasnya. */
map.createPane("zonaikan"); map.getPane("zonaikan").style.zIndex = 410; map.getPane("zonaikan").style.pointerEvents = "none";
map.createPane("zones"); map.getPane("zones").style.zIndex = 462;   // zona indeks yang bisa diklik (pointerEvents default: auto)

// Basemap cuma kelihatan di DARAT (laut ketutup data yang transparan tepat di pantai).
// Dipecah DUA lapisan: alas TANPA NAMA di bawah data, dan NAMA di atas data (pane "labels").
// Ini kuncinya. Dulu nama ikut tenggelam di bawah warna laut jadi kota pesisir tak kebaca.
// Basemap Esri World Gray Canvas (GRATIS, tanpa API key). CARTO menghentikan akses
// tanpa-key (tile bertempel watermark "API key required"). Pola URL {z}/{y}/{x},
// tanpa subdomain/{r}, native sampai zoom 16.
const ESRI = (n) => `https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/${n}/MapServer/tile/{z}/{y}/{x}`;
// Alas diredupkan lewat CSS filter jadi abu abu medium. Darat polos rata, jadi warna
// laut yang jadi bintang. (Esri light gray sudah agak gelap, brightness dinaikkan.)
// Esri Gray Base sudah membawa label wilayah (negara/provinsi/kota) sendiri, jadi
// TAK perlu lapisan label terpisah. Dulu CARTO base-nya benar-benar nolabels lalu
// ditambah dark_only_labels; kalau pola itu dipakai di Esri, label jadi GANDA.
const BASEMAPS = {
  batu:  { base: ESRI("World_Light_Gray_Base"), filter: "grayscale(1) brightness(0.82) contrast(0.95)" },
  gelap: { base: ESRI("World_Dark_Gray_Base"), filter: "" },
};

/* Kredit sumber data. Dulu kontrol atribusi Leaflet berdiri di pojok kanan
   bawah, tapi isinya cuma "Tiles (c) Esri" dan asal datanya sendiri tidak
   pernah disebut. Sekarang semuanya ada di kartu .kredit di atas legenda,
   sejajar dengan Atmosight dan Smokewatch. */
const KREDIT_DATA = "Generated using E.U. Copernicus Marine Service Information (CMEMS, Mercator Ocean). Indeks dari NOAA OISST dan NOAA CPC, diolah ulang oleh Envirocircle.";
const KREDIT_ALAS = "Peta dasar \u00a9 Esri";
/* Sumber tingkat LAPISAN. Lapisan ini dipakai semua model, sebab batas wilayah
   tidak berubah waktu model diganti. Diisi sekali seperti dua span lainnya. */
const KREDIT_LAPISAN = "Batas wilayah \u00a9 BIG, batas negara Natural Earth, ramalan musiman SINTEX-F (JAMSTEC)";
/* Taut ke bagian Sumber & Lisensi di halaman About, tempat teks wajib yang
   terlalu panjang untuk kartu. */
const TAUT_LISENSI =
  " \u00b7 <a class=\"kredit-lisensi\" href=\"../about/#sumber\">Sumber &amp; lisensi</a>";
/* Opsi ubin DISAMAKAN dengan Atmosight. updateWhenZooming:false menunda
   permintaan ubin sampai zoom selesai, jadi yang diminta cuma satu
   tingkat yang sudah mapan, bukan tingkat setengah jalan di tengah
   animasi. keepBuffer:4 menahan ubin tetangga supaya tidak berkedip. */
const TILE_OPT = { crossOrigin: true, maxZoom: 16, maxNativeZoom: 16,
  updateWhenZooming: false, keepBuffer: 4 };
/* DUA LAPISAN TERPISAH, ditukar dengan menambah dan membuang dari peta.
   Dulu satu lapisan saja yang alamatnya ditukar pakai setUrl(), dan itu
   SALAH, bukan cuma kurang rapi.

   setUrl() memanggil redraw(), dan redraw() di Leaflet 1.9.4 mengisi
   _tileZoom dari map.getZoom() APA ADANYA, tanpa Math.round, berbeda dengan
   _setView yang membulatkan:

       redraw: function () {
         var tileZoom = this._clampZoom(this._map.getZoom());

   Peta ini memakai zoomSnap 0,25 supaya bingkainya pas mengisi layar, jadi
   zoom-nya memang bisa 3,75. Sesudah setUrl, nomor baris dan kolom ubin
   dihitung dari kisi 2^3,75 yaitu sampai 13, sedangkan server Esri memotong
   level pecahan jadi 3 yang kolomnya cuma sampai 7. Semua yang lewat batas
   dijawab ubin bertuliskan "Map data not yet available", dan seluruh alas
   peta jadi tulisan itu begitu Anomali SST dipilih.

   Menambah dan membuang lapisan lewat API biasa tidak menyentuh redraw(),
   jadi _tileZoom tetap dibulatkan _setView seperti seharusnya. Untungnya
   ganda, ubin yang sudah terunduh tidak dibuang sehingga tukar baliknya
   seketika. Atmosight tidak pernah kena sebab alasnya cuma satu dan tidak
   pernah ditukar. */
const BASE_TILE = {
  batu:  L.tileLayer(BASEMAPS.batu.base,  { ...TILE_OPT, pane: "basemap" }),
  gelap: L.tileLayer(BASEMAPS.gelap.base, { ...TILE_OPT, pane: "basemap" }),
};
let bmNow = "batu";
BASE_TILE.batu.addTo(map);
function applyBasemap() {
  const key = activeLayer === "anom" ? "gelap" : "batu";   // anomali pakai alas gelap (paletnya pusat putih)
  if (key === bmNow) return;
  map.removeLayer(BASE_TILE[bmNow]);
  bmNow = key;
  BASE_TILE[key].addTo(map);
  map.getPane("basemap").style.filter = BASEMAPS[key].filter;
  // Batasnya ikut berganti warna bersama alasnya, kalau tidak dia lenyap.
  gayaAdmin();
}
map.getPane("basemap").style.filter = BASEMAPS.batu.filter;

/* ====================================================================
   BATAS ADMINISTRASI, negara dan provinsi
   Dua GeoJSON statis yang sama persis dengan Atmosight dan Smokewatch,
   disalin dari sana. Negara Natural Earth 50m, provinsi 38 provinsi dari
   ardian28 yang SHP aslinya BIG.

   Indonesia DISARING KELUAR dari layer negara, sebab garis pantainya sudah
   digambar layer provinsi. Kalau tidak, pantainya tergambar dua kali dengan
   kerapatan berbeda dan terlihat kotor.

   JEBAKAN ANTIMERIDIAN, dan ini tidak ada di dua app lain.
   Domain Oceansight membentang 30 sampai 290 BT, jadi dia MELEWATI 180.
   GeoJSON koordinatnya -180 sampai 180, jadi benua Amerika yang di layar
   mestinya muncul di 190 sampai 290 BT sebetulnya tergambar di -170 sampai
   -70, yaitu satu lebar dunia di sebelah barat, di luar layar. Akibatnya
   seperempat timur peta kosong tanpa garis pantai sama sekali.

   Obatnya satu layer TAMBAHAN yang koordinatnya digeser +360 lewat
   coordsToLatLng. Yang digeser cuma fitur yang memang punya bujur negatif,
   68 dari 240, jadi 172 sisanya tidak digambar dua kali percuma. Provinsi
   Indonesia tidak perlu salinan, dia di 95 sampai 141 BT dan geserannya
   akan mendarat di 455 BT, jauh di luar domain.
   ==================================================================== */
const ADMIN_BASE = "data/";
let worldLayer = null, worldLayerGeser = null, provLayer = null;

function _adaBujurNegatif(geom) {
  let ketemu = false;
  (function jalan(c) {
    if (ketemu) return;
    if (typeof c[0] === "number") { if (c[0] < -30) ketemu = true; return; }
    for (const x of c) { jalan(x); if (ketemu) return; }
  })(geom.coordinates);
  return ketemu;
}

/* Warna batas ikut TERANG GELAPNYA ALAS, bukan selera. Layer anom memakai
   alas gelap sehingga daratnya hampir hitam dan garis tinta lenyap di
   atasnya. Layer lain memakai alas terang sehingga garis putih yang lenyap. */
function gayaAdmin() {
  const gelap = activeLayer === "anom";
  const color = gelap ? "#ffffff" : "#1c1b1b";
  const opacity = gelap ? 0.85 : 0.7;
  for (const L2 of [worldLayer, worldLayerGeser, provLayer]) {
    if (L2) L2.setStyle({ color, opacity });
  }
}

/* GeoJSON mentahnya disimpan, bukan cuma dijadikan layer, sebab sarang lebah
   zona ikan memakainya untuk MENUTUP sel yang jatuh di darat. Indonesia
   disaring keluar dari berkas negara, jadi garis pantai Indonesia datang dari
   berkas PROVINSI. Keduanya wajib dipakai, bukan salah satu. */
let geoDunia = null, geoProv = null;
async function loadAdmin() {
  const gayaNegara = { color: "#1c1b1b", weight: 1.0, opacity: 0.7, fill: false,
                       lineJoin: "round", lineCap: "round", interactive: false };
  const gayaProv = { color: "#1c1b1b", weight: 1.0, opacity: 0.7, fill: false,
                     dashArray: "3 2", lineJoin: "round", interactive: false };
  // Renderer kanvas khusus pane ini. Fitur di luar bingkai tidak digambar,
  // dan itu yang membuat pan di domain selebar ini tetap mulus.
  const renderer = L.canvas({ pane: "admin", padding: 0.5 });
  const bukanIndonesia = (f) => !f.properties || f.properties.name !== "Indonesia";
  try {
    const [dunia, prov] = await Promise.all([
      fetch(ADMIN_BASE + "world_countries.geojson").then((r) => (r.ok ? r.json() : null)),
      fetch(ADMIN_BASE + "idn_provinces.geojson").then((r) => (r.ok ? r.json() : null)),
    ]);
    if (dunia) {
      geoDunia = dunia;
      worldLayer = L.geoJSON(dunia, { pane: "admin", renderer, style: gayaNegara,
                                      filter: bukanIndonesia }).addTo(map);
      worldLayerGeser = L.geoJSON(dunia, {
        pane: "admin", renderer, style: gayaNegara,
        filter: (f) => bukanIndonesia(f) && _adaBujurNegatif(f.geometry),
        coordsToLatLng: (c) => L.latLng(c[1], c[0] + 360),
      }).addTo(map);
    }
    if (prov) { geoProv = prov;
      provLayer = L.geoJSON(prov, { pane: "admin", renderer, style: gayaProv }).addTo(map); }
    gayaAdmin();
  } catch (e) {
    console.warn("Batas administrasi gagal dimuat:", e);
  }
}
loadAdmin();

function frameRegion() {
  if (!dataBounds || zonesOn || activeLayer === "index") return;   // mode Zona/Indeks: jangan reset view (zoomZone yg atur)
  const crs = map.options.crs;
  const sw = crs.project(VIEW_CORE.getSouthWest()), ne = crs.project(VIEW_CORE.getNorthEast());
  const cx = (sw.x + ne.x) / 2, cy = (sw.y + ne.y) / 2;
  let halfW = Math.abs(ne.x - sw.x) / 2, halfH = Math.abs(ne.y - sw.y) / 2;
  const size = map.getSize(), sr = size.x / size.y;
  if (sr > halfW / halfH) halfW = halfH * sr;
  else {
    halfH = halfW / sr;
    const dsw = crs.project(dataBounds.getSouthWest()), dne = crs.project(dataBounds.getNorthEast());
    const dHalfH = Math.abs(dne.y - dsw.y) / 2;
    if (halfH > dHalfH) { halfH = dHalfH; halfW = halfH * sr; }
  }
  const box = L.latLngBounds(crs.unproject(L.point(cx - halfW, cy - halfH)), crs.unproject(L.point(cx + halfW, cy + halfH)));
  const z = map.getBoundsZoom(box);
  map.setMinZoom(z);
  map.setMaxBounds(dataBounds);   // pas ke batas data (tak bisa geser ke luar data)
  map.setView(crs.unproject(L.point(cx, cy)), z, { animate: false });
}

/* ---- Legenda ---- */
function renderLegend(layer) {
  const def = LAYER_LEGEND[layer];
  $("legend-head").textContent = def.head;
  $("legend-cells").innerHTML = def.cells.map(([label, bg, dark]) =>
    `<div class="legend-cell${dark ? " dark" : ""}" style="background:${bg}">${label}</div>`).join("");
}

/* ===================================================================
   OVERLAY ZONA POTENSI IKAN

   Bukan parameter, OVERLAY. Dia menumpang di atas parameter apa pun yang sedang
   tampil, jadi orang bisa melihat zonanya berbarengan dengan suhu, klorofil, atau
   anomali, bukan harus memilih salah satu. Itu sebabnya dia tidak ada di panel
   Parameter dan tidak ikut activeLayer sama sekali.

   Bingkai zonanya HARIAN sedangkan parameter bisa per jam. Jadi tanggal frame yang
   sedang tampil dibaca, lalu dicari frame zona di tanggal itu. Kalau tidak ada yang
   sama persis, diambil yang terdekat, BUKAN dibiarkan kosong, sebab horizon zona
   dan horizon SST tidak selalu sama panjang.
   =================================================================== */
let zonaOn = false, zonaSpesies = null;

function zonaInfo() { return state && state.layers && state.layers.zona; }
function isiSpesies() {
  const daftar = spesiesList(), sel = $("spesies-select");
  if (!sel) return;
  if (!daftar.length) { sel.innerHTML = ""; return; }
  if (!daftar.some((sp) => sp.id === zonaSpesies)) zonaSpesies = daftar[0].id;
  /* Lencana keyakinan ditaruh DI DALAM pilihannya, bukan sebagai baris teks
     tersendiri, diminta pemilik supaya tidak mendempet. <option> cuma menerima
     teks polos, jadi lencananya pakai balok, terbaca sebagai takaran kekuatan
     tanpa satu kata pun. */
  /* Takaran didorong ke UJUNG KANAN pilihan. Bisa dengan ganjalan spasi sebab
     `.select-wrap select` memakai var(--font-mono), jadi tiap huruf selebar
     sama dan kolomnya pasti sejajar. Di font proporsional cara ini tidak akan
     bekerja, jadi kalau fontnya suatu saat diganti, ini ikut rusak. */
  const LEBAR = 100;
  sel.innerHTML = daftar.map((sp) => {
    const bar = YAKIN_BALOK[sp.keyakinan] || "";
    const isi = sp.nama + "\u00a0".repeat(Math.max(1, LEBAR - sp.nama.length - bar.length)) + bar;
    return `<option value="${sp.id}"${sp.id === zonaSpesies ? " selected" : ""}>${isi}</option>`;
  }).join("");
  perbaruiIkonSpesies();
}
function tglFrame(f) {
  if (!f) return null;
  if (f.date) return f.date;
  if (f.valid_time) return f.valid_time.slice(0, 10).replace(/-/g, "");
  return null;
}
/* ===== Keterangan spesies zona ikan =====
   Semua isinya SUDAH DIKIRIM backend di layers.zona, tidak ada yang dihitung di
   sini dan tidak ada yang dikarang. Yang ditampilkan, nama latin, tingkat
   keyakinan, kisaran kecocokan tiap parameter, lalu metode dan ambangnya.

   Empat angka sst/chl/sal itu [lo0, lo1, hi1, hi0], kurva kecocokan dua sisi.
   Nol di bawah lo0, naik jadi satu di antara lo1 dan hi1, lalu turun jadi nol
   di atas hi0. Jadi yang dibaca orang "paling cocok lo1 sampai hi1". */
/* Dipakai HANYA untuk aria-label, tidak pernah tampil sebagai teks di layar. */
const YAKIN_LABEL = { kuat: "dasar kuat", sedang: "dasar sedang", lemah: "dasar lemah" };
/* Takaran tiga balok. Penuh berarti dasar penelitiannya kuat. */
const YAKIN_BALOK = { kuat: "\u25b0\u25b0\u25b0", sedang: "\u25b0\u25b0\u25b1", lemah: "\u25b0\u25b1\u25b1" };
const YAKIN_IKON  = { kuat: "verified", sedang: "info", lemah: "warning" };
function spesiesTerpilih() { return spesiesList().find((s) => s.id === zonaSpesies) || null; }
function angkaKisaran(v, sat) {
  if (!Array.isArray(v) || v.length < 4) return "-";
  const f = (x) => String(x).replace(".", ",");
  return `${f(v[1])} sampai ${f(v[2])} ${sat}, memudar di luar ${f(v[0])} dan ${f(v[3])}`;
}
function perbaruiIkonSpesies() {
  const b = $("spesies-info"), sp = spesiesTerpilih();
  if (!b) return;
  const y = sp && sp.keyakinan;
  b.dataset.yakin = y || "";
  const ic = b.querySelector(".material-symbols-outlined");
  if (ic) ic.textContent = YAKIN_IKON[y] || "help";
  b.setAttribute("aria-label", sp ? `${sp.nama}, ${YAKIN_LABEL[y] || "keterangan"}` : "Keterangan spesies");
  isiKartuSpesies();
}
function isiKartuSpesies() {
  const k = $("spesies-kartu"), sp = spesiesTerpilih(), z = zonaInfo();
  if (!k || !sp) return;
  const y = sp.keyakinan;
  let h = `<b>${sp.nama}</b> <span class="sp-latin">${sp.latin || ""}</span>`;
  h += `<div class="sp-baris"><span>Suhu</span><span>${angkaKisaran(sp.sst, "°C")}</span></div>`;
  h += `<div class="sp-baris"><span>Klorofil</span><span>${angkaKisaran(sp.chl, "mg/m³")}</span></div>`;
  h += `<div class="sp-baris"><span>Salinitas</span><span>${angkaKisaran(sp.sal, "PSU")}</span></div>`;
  if (y === "lemah") {
    h += `<div class="sp-awas">Sumber penelitiannya saling bertentangan, dan kisarannya masih perlu
          kalibrasi ulang. Pakai lapisan ini sebagai petunjuk kasar saja.</div>`;
  }
  if (z) {
    const a = z.ambang || {};
    h += `<div class="sp-cara">${z.metode || ""}${z.metode ? ". " : ""}Sedang mulai
          ${String(a.sedang ?? "").replace(".", ",")}, tinggi mulai
          ${String(a.tinggi ?? "").replace(".", ",")}. ${z.resolusi || ""}</div>`;
  }
  k.innerHTML = h;
}

function frameZona() {
  const z = zonaInfo();
  if (!z || !zonaSpesies) return null;
  const daftar = z.frames[zonaSpesies] || [];
  if (!daftar.length) return null;
  const t = tglFrame(frames[frameIdx]);
  if (!t) return daftar[0];
  const pas = daftar.find((fr) => fr.date === t);
  if (pas) return pas;
  let best = daftar[0], bd = Infinity;
  for (const fr of daftar) {
    const d = Math.abs(+fr.date - +t);
    if (d < bd) { bd = d; best = fr; }
  }
  return best;
}
/* ===== Zona Potensi Ikan digambar SENDIRI sebagai sarang lebah =====
   Diminta pemilik 2 Desember 2026. Tapi ini BUKAN sekadar ganti bentuk, dia
   sekaligus memperbaiki DUA GESERAN yang membuat rasternya salah tempat.

   GESERAN 1, MERCATOR, sampai 250 km di lintang Jawa.
   L.imageOverlay merentang gambar LINEAR DI Y MERCATOR, dia cuma memproyeksikan
   dua sudutnya lalu menarik gambarnya ke kotak piksel itu. Gambar Oceansight
   EKUIREKTANGULAR, linear di lintang. Nisbahnya membuktikan, 3123/1563 = 1,998
   sedangkan 260/130 = 2,0. Dengan bounds 65 LU sampai 65 LS, isinya di 7 LS
   tergambar di 9,25 LS, meleset 250 km. Di 20 LS meleset 628 km.

   GESERAN 2, SETENGAH SEL, 14 km.
   Bounds di manifes itu PUSAT sel, bukan tepinya. Buktinya aritmetika, bujur
   260/0,25 + 1 = 1041 sel dikali 3 piksel = 3123, pas dengan lebar gambar, dan
   lintang 130/0,25 + 1 = 521 dikali 3 = 1563, pas dengan tingginya. Kalau bounds
   diperlakukan sebagai tepi, hasilnya meleset setengah sel.

   Jadi tepi gambar yang BENAR itu lonW-0,125 sampai lonE+0,125, dan seterusnya.

   Paletnya TIDAK disentuh. Kelasnya tetap tiga, ambangnya tetap milik pipeline,
   jadi legendanya tetap jujur. Yang berubah cuma BENTUK dan LETAK selnya. */
const ZONA_PALET = [
  { rgba: [0, 0, 0, 0] },            // Rendah, tidak digambar
  { rgba: [232, 178, 60, 165] },     // Sedang
  { rgba: [224, 83, 31, 205] },      // Tinggi
];
const ZONA_SEL = 0.25;      // derajat, sama dengan kisi klorofil
const ZONA_SELA = 0.10;     // pecahan jarak antar sel
let zonaPiksel = null, zonaPikselUrl = null, zonaMuat = null;

/* Baca gambar jadi piksel. Disimpan per URL supaya ganti tanggal atau spesies
   tidak membaca ulang gambar yang sama. */
async function muatPikselZona(url) {
  if (zonaPikselUrl === url && zonaPiksel) return zonaPiksel;
  if (zonaMuat && zonaMuat.url === url) return zonaMuat.p;
  const p = (async () => {
    const img = new Image();
    img.crossOrigin = "anonymous"; img.decoding = "async"; img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width; c.height = img.height;
    const x = c.getContext("2d", { willReadFrequently: true });
    x.drawImage(img, 0, 0);
    return { d: x.getImageData(0, 0, img.width, img.height).data, w: img.width, h: img.height };
  })();
  zonaMuat = { url, p };
  const hasil = await p;
  zonaPiksel = hasil; zonaPikselUrl = url; zonaMuat = null;
  return hasil;
}

/* Kelas di satu titik bumi. Dicocokkan ke warna palet TERDEKAT, bukan sama
   persis, sebab WebP-nya ternyata lossy walau kontraknya meminta lossless, ada
   2.788 warna bukan 3. Terdekat menyerap dengung tepinya ke kelas yang memang
   paling dekat, jadi tidak lahir kelas keempat palsu. */
function kelasZonaDi(px, lat, lon, b) {
  const W0 = b.lonW - ZONA_SEL / 2, W1 = b.lonE + ZONA_SEL / 2;
  const N0 = b.latN + ZONA_SEL / 2, S0 = b.latS - ZONA_SEL / 2;
  let L = lon; if (L < W0) L += 360;
  const fx = (L - W0) / (W1 - W0), fy = (N0 - lat) / (N0 - S0);
  if (fx < 0 || fx >= 1 || fy < 0 || fy >= 1) return 0;
  const i = ((Math.floor(fy * px.h) * px.w) + Math.floor(fx * px.w)) * 4;
  const a = px.d[i + 3];
  if (a < 40) return 0;
  let best = 0, bd = Infinity;
  for (let k = 1; k < ZONA_PALET.length; k++) {
    const q = ZONA_PALET[k].rgba;
    const dd = (px.d[i] - q[0]) ** 2 + (px.d[i + 1] - q[1]) ** 2
             + (px.d[i + 2] - q[2]) ** 2 + (a - q[3]) ** 2;
    if (dd < bd) { bd = dd; best = k; }
  }
  return best;
}

/* Lapisan kanvas. Kisinya dipatok di koordinat BUMI, bukan di layar, supaya
   selnya tidak bergeser dan berkedip waktu peta digeser atau di-zoom. */
const HeksZona = L.Layer.extend({
  initialize() { this._px = null; this._b = null; },
  setData(px, b) { this._px = px; this._b = b; this.redraw(); },
  onAdd(m) {
    this._m = m;
    this._c = L.DomUtil.create("canvas", "leaflet-zoom-animated");
    (m.getPane("zonaikan") || m.getPane("overlayPane")).appendChild(this._c);
    m.on("moveend zoomend resize", this.redraw, this);
    m.on("zoomanim", this._anim, this);
    this.redraw();
  },
  onRemove(m) {
    L.DomUtil.remove(this._c);
    m.off("moveend zoomend resize", this.redraw, this);
    m.off("zoomanim", this._anim, this);
  },
  _anim(e) {
    const s = this._m.getZoomScale(e.zoom, this._m.getZoom());
    const o = this._m._latLngToNewLayerPoint(this._m.getBounds().getNorthWest(), e.zoom, e.center);
    L.DomUtil.setTransform(this._c, o, s);
  },
  redraw() {
    if (!this._m || !this._c) return;
    const m = this._m, sz = m.getSize();
    L.DomUtil.setTransform(this._c, m.containerPointToLayerPoint([0, 0]), 1);
    this._c.width = sz.x; this._c.height = sz.y;
    const g = this._c.getContext("2d");
    g.clearRect(0, 0, sz.x, sz.y);
    if (!this._px || !this._b) return;
    const mask = siapkanMaskDarat(m, sz);
    const px = this._px, b = this._b, S = ZONA_SEL;
    const vb = m.getBounds(), dy = S * 0.75, dx = S * Math.sqrt(3) / 2;
    const j0 = Math.floor((vb.getNorth() - b.latN) / -dy) - 1;
    const j1 = Math.ceil((vb.getSouth() - b.latN) / -dy) + 1;
    for (let j = j0; j <= j1; j++) {
      const lat = b.latN - j * dy;
      if (lat > vb.getNorth() + S || lat < vb.getSouth() - S) continue;
      const geser = (j % 2) ? dx / 2 : 0;
      const i0 = Math.floor((vb.getWest() - b.lonW - geser) / dx) - 1;
      const i1 = Math.ceil((vb.getEast() - b.lonW - geser) / dx) + 1;
      for (let i = i0; i <= i1; i++) {
        const lon = b.lonW + geser + i * dx;
        const k = kelasZonaDi(px, lat, lon, b);
        if (!k) continue;
        const pt = m.latLngToContainerPoint([lat, lon]);
        const ix = pt.x | 0, iy = pt.y | 0;
        if (ix >= 0 && iy >= 0 && ix < sz.x && iy < sz.y
            && mask[(iy * sz.x + ix) * 4 + 3] > 10) continue;      // pusatnya di darat
        const r = Math.abs(m.latLngToContainerPoint([lat + S / 2, lon]).y - pt.y) * (1 - ZONA_SELA);
        if (r < 0.6) continue;
        const q = ZONA_PALET[k].rgba;
        g.fillStyle = `rgba(${q[0]},${q[1]},${q[2]},${q[3] / 255})`;
        g.beginPath();
        for (let v = 0; v < 6; v++) {
          const a = Math.PI / 180 * (60 * v - 90);
          const X = pt.x + r * Math.cos(a), Y = pt.y + r * Math.sin(a);
          v ? g.lineTo(X, Y) : g.moveTo(X, Y);
        }
        g.closePath(); g.fill();
      }
    }
  },
});
/* ===== Mask daratan =====
   KENAPA PERLU. Sel datanya 0,25 derajat, sekitar 28 km, sedangkan Jawa cuma
   sekitar 110 km dari utara ke selatan. Jadi sel pesisir memuat laut DAN darat
   sekaligus, dan segi enam yang digambar di sekelilingnya menimpa pulaunya.
   Itu BUKAN geseran proyeksi, sudah diuji, titik di tengah Kalimantan, Sumatra,
   Sulawesi, dan Papua semuanya mengembalikan transparan dengan benar. Itu murni
   kekasaran data. Tapi peta potensi ikan yang menutupi daratan tetap keliru
   dibaca orang, jadi selnya ditutup.

   Caranya poligon daratan digambar ke kanvas bayangan seukuran layar, sekali per
   penggambaran, lalu pusat tiap segi enam diuji ke alfa kanvas itu. Jauh lebih
   murah daripada uji titik-dalam-poligon per sel. */
let _maskC = null;
function siapkanMaskDarat(m, sz) {
  if (!_maskC) _maskC = document.createElement("canvas");
  _maskC.width = sz.x; _maskC.height = sz.y;
  const g = _maskC.getContext("2d", { willReadFrequently: true });
  g.clearRect(0, 0, sz.x, sz.y);
  g.fillStyle = "#000";
  const gambar = (gj) => {
    if (!gj) return;
    for (const f of (gj.features || [])) {
      const geo = f.geometry; if (!geo) continue;
      const poly = geo.type === "Polygon" ? [geo.coordinates]
                 : geo.type === "MultiPolygon" ? geo.coordinates : [];
      for (const bagian of poly) {
        g.beginPath();
        for (const cincin of bagian) {
          cincin.forEach(([lo, la], i) => {
            const pt = m.latLngToContainerPoint([la, lo]);
            i ? g.lineTo(pt.x, pt.y) : g.moveTo(pt.x, pt.y);
          });
          g.closePath();
        }
        g.fill("evenodd");
      }
    }
  };
  gambar(geoDunia); gambar(geoProv);
  return g.getImageData(0, 0, sz.x, sz.y).data;
}
let zonaHeks = null;

function gambarZona() {
  const z = zonaInfo(), fr = zonaOn ? frameZona() : null;
  if (!fr || !z || !z.bounds) {
    if (zonaHeks) { map.removeLayer(zonaHeks); zonaHeks = null; }
    return;
  }
  const url = basisUntuk("zona") + fr.png;
  if (!zonaHeks) { zonaHeks = new HeksZona(); zonaHeks.addTo(map); }
  muatPikselZona(url)
    .then((px) => { if (zonaOn && zonaHeks) zonaHeks.setData(px, z.bounds); })
    .catch(() => { /* gambar gagal dibaca, peta tetap jalan */ });
}
function renderZonaLegend() {
  $("zona-legend-cells").innerHTML = ZONA_CELLS.map(([label, bg, dark]) =>
    `<div class="legend-cell${dark ? " dark" : ""}" style="background:${bg}">${label}</div>`).join("");
}
function setZonaIkan(on) {
  if (on && !spesiesList().length) { toast("Zona potensi ikan belum tersedia"); return; }
  zonaOn = on;
  if (on && BASIS_LAPIS.zona && !zonaDariCadanganDiberitahu) {
    zonaDariCadanganDiberitahu = true;
    toast("Zona ikan sementara dari cadangan GitAction");
  }
  isiSpesies();
  $("fishzone-btn").classList.toggle("active", on);
  $("zona-spesies").hidden = !on;
  if (!on && $("spesies-kartu")) { $("spesies-kartu").hidden = true;
    $("spesies-info")?.setAttribute("aria-expanded", "false"); }
  $("zona-legend").hidden = !on;
  if (on) renderZonaLegend();
  gambarZona();
}

/* ---- Kotak zona (hanya yang dipilih, mode Indeks) ---- */
function boxRect(b, opts) { return L.rectangle([[b[0], b[2]], [b[1], b[3]]], opts); }
function lblMarker(txt, la, lo, c) {
  return L.marker([la, nlng(lo)], { interactive: false, pane: "boxes",
    icon: L.divIcon({ className: "box-lbl", html: `<span style="color:${c}">${txt}</span>`, iconSize: [64, 14] }) });
}
function clearZone() { if (zoneLayer) { map.removeLayer(zoneLayer); zoneLayer = null; } }
function showZone(key) {
  clearZone();
  const items = [];
  if (key === "iod") {
    const o = { color: "#e64980", weight: 3, fill: true, fillColor: "#e64980", fillOpacity: 0.12, interactive: false, pane: "boxes" };
    items.push(boxRect(state.boxes.iod_west, o), boxRect(state.boxes.iod_east, o),
      lblMarker("IOD BARAT", 12, 60, "#e64980"), lblMarker("IOD TIMUR", 2, 100, "#e64980"));
  } else {
    const c = NINO_COLORS[key], z = state.boxes[key];
    items.push(boxRect(z, { color: c, weight: 3, fill: true, fillColor: c, fillOpacity: 0.16, interactive: false, pane: "boxes" }),
      lblMarker(NINO_LABEL[key], z[1] + 3, (z[2] + z[3]) / 2, c));
  }
  zoneLayer = L.layerGroup(items).addTo(map);
}
function zoomZone(key) {
  // Center di titik-tengah zona, zoom = MAX(zoom yang memuat kotak, zoom yang bikin center TAK ke-clamp batas data).
  let clat, clon, halfLat, halfLon;
  if (key === "iod") { clat = 0; clon = 80; halfLat = 12; halfLon = 32; }   // gabungan 2 kotak IOD
  else { const z = state.boxes[key]; clat = (z[0] + z[1]) / 2; clon = (z[2] + z[3]) / 2; halfLat = (z[1] - z[0]) / 2 + 6; halfLon = (z[3] - z[2]) / 2 + 6; }
  const d = state.domain, sz = map.getSize();
  const eLon = Math.max(2, Math.min(clon - d.lonW, d.lonE - clon));   // jarak ke tepi bujur terdekat
  const eLat = Math.max(2, Math.min(clat - d.latS, d.latN - clat));
  const zFit = map.getBoundsZoom([[clat - halfLat, clon - halfLon], [clat + halfLat, clon + halfLon]], false);
  const zCtr = Math.max(Math.log2(sz.x * 180 / (256 * eLon)), Math.log2(sz.y * 180 / (256 * eLat)));   // setengah-lebar <= jarak tepi
  map.setView([clat, nlng(clon)], Math.max(2, Math.min(9, Math.max(zFit, zCtr))), { animate: true });
}

/* ---- Semua zona indeks (toggle): tiap zona diklik -> buka sidebar indeks (= selectIndex) ---- */
// Urutan penting: nino34 digambar TERAKHIR -> paling atas di area tumpang-tindih dengan nino3/nino4.
const ZONE_DEFS = [
  { key: "nino12", label: "Niño 1+2", boxes: ["nino12"] },
  { key: "nino4",  label: "Niño 4",   boxes: ["nino4"] },
  { key: "nino3",  label: "Niño 3",   boxes: ["nino3"] },
  { key: "nino34", label: "Niño 3.4", boxes: ["nino34"] },
  { key: "dmi",    label: "IOD",      boxes: ["iod_west", "iod_east"] },
];
function zoneColorOf(key) { return key === "dmi" ? "#e64980" : NINO_COLORS[key]; }
function clearZones() { if (zonesLayer) { map.removeLayer(zonesLayer); zonesLayer = null; } }
function drawZones() {
  clearZones();
  const items = [];
  for (const def of ZONE_DEFS) {
    const c = zoneColorOf(def.key);
    for (const bk of def.boxes) {
      const b = state.boxes[bk];
      const rect = L.rectangle([[b[0], b[2]], [b[1], b[3]]], { color: c, weight: 2.5, fill: true, fillColor: c, fillOpacity: 0.14, interactive: true, pane: "zones", className: "zone-rect" });
      rect.on("click", (e) => { L.DomEvent.stopPropagation(e); pickZone(def.key); });
      items.push(rect);
    }
    // label chip = target klik yang PASTI (posisi tiap zona berbeda, tak tumpang-tindih)
    const b0 = state.boxes[def.boxes[0]];
    const lbl = L.marker([(b0[0] + b0[1]) / 2, nlng((b0[2] + b0[3]) / 2)], {
      interactive: true, pane: "zones", riseOnHover: true,
      icon: L.divIcon({ className: "zone-lbl", html: `<span style="border-color:${c}">${def.label}</span>`, iconSize: [0, 0] }),
    });
    lbl.on("click", (e) => { L.DomEvent.stopPropagation(e); pickZone(def.key); });
    items.push(lbl);
  }
  zonesLayer = L.layerGroup(items).addTo(map);
}
function pickZone(key) { setZones(false); selectIndex(key); }   // klik zona -> sidebar indeks
function fitZones() {
  // Isi TINGGI dgn lintang data (tanpa kosong atas/bawah) + tengah di zona -> semua zona muat di layar lebar.
  let lonW = 1e9, lonE = -1e9;
  for (const def of ZONE_DEFS) for (const bk of def.boxes) { const b = state.boxes[bk]; lonW = Math.min(lonW, b[2]); lonE = Math.max(lonE, b[3]); }
  const z = map.getBoundsZoom(dataBounds, true);   // inside=true -> data menutupi viewport (terisi penuh)
  map.setView([0, nlng((lonW + lonE) / 2)], z, { animate: false });
  return z;
}
function setZones(on) {
  zonesOn = on;
  $("zones-btn").classList.toggle("active", on);
  if (on && dataBounds) {
    map.setMaxBounds(dataBounds);   // terkunci PAS ke batas data (tak bisa geser ke luar/abu-abu)
    map.setMinZoom(2);
    const z = fitZones();
    map.setMinZoom(z);                        // kunci: zoom-out paling jauh = tampilan semua-zona
    drawZones();
  } else { clearZones(); frameRegion(); }     // pulihkan framing terkunci (fokus Indonesia)
}

/* ---- Arus laut (Copernicus): velocity partikel SELALU nyala di semua parameter
   (konsep sama angin kertas-cuaca); layer "Arus Laut" tambah kontur kecepatan. ---- */
let currentLayer = null, curCache = {};
function frameDateOf(f) {
  if (!f) return null;
  if (f.date) return f.date;
  if (f.valid_time) return f.valid_time.slice(0, 10).replace(/-/g, "");
  return null;
}
// Indeks frame "kini" (analisis run terkini) - default slider, retensi -24j di kiri
function nowIndex() {
  if (!frames.length) return 0;
  const nowT = state && state.now;
  if (activeLayer === "clim") { const mo = nowT ? +nowT.slice(5, 7) : 1; const i = frames.findIndex((f) => f.month === mo); return i < 0 ? 0 : i; }
  if (!nowT) return 0;
  if (frames[0].valid_time) {
    const target = Date.parse(nowT); let best = 0, bd = Infinity;
    frames.forEach((f, i) => { const d = Math.abs(Date.parse(f.valid_time) - target); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  if (frames[0].date) {
    const nd = nowT.slice(0, 10).replace(/-/g, ""); let best = 0, bd = Infinity;
    frames.forEach((f, i) => { const d = Math.abs(+f.date - +nd); if (d < bd) { bd = d; best = i; } });
    return best;
  }
  return 0;
}
function frameT(f) {   // timestamp frame (per-jam pakai valid_time, harian pakai date)
  if (f && f.valid_time) return Date.parse(f.valid_time);
  if (f && f.date) return Date.UTC(+f.date.slice(0, 4), +f.date.slice(4, 6) - 1, +f.date.slice(6, 8), 12);
  return 0;
}
function curVecFor(f) {
  const c = state.currents; if (!c || !c.frames || !c.frames.length) return null;
  if (f && f.vec) return f.vec;                       // frame INI memang frame arus (layer Arus)
  // velocity "selalu-nyala" di layer lain: ambil arus PERMUKAAN terdekat waktunya (kini per-jam)
  const arr = c._tidx || (c._tidx = c.frames.map((fr) => ({ t: frameT(fr), vec: fr.vec })));
  const ft = frameT(f); let best = arr[0], bd = Infinity;
  for (const a of arr) { const dd = Math.abs(a.t - ft); if (dd < bd) { bd = dd; best = a; } }
  return best.vec;
}
async function updateCurrents() {
  const cf = curVecFor(frames[frameIdx]);
  if (!cf) { if (currentLayer && map.hasLayer(currentLayer)) map.removeLayer(currentLayer); return; }
  let data = curCache[cf];
  if (!data) { data = await fetch(DATA_BASE + cf, { cache: "no-store" }).then((r) => r.json()).catch(() => null); if (!data) return; curCache[cf] = data; }
  if (!currentLayer) currentLayer = L.velocityLayer({
    displayValues: false, data,   // leaflet-velocity render di overlayPane (z400), di atas sst(390)
    velocityScale: 0.12, particleAge: 90, particleMultiplier: 0.006, lineWidth: 1.6,
    colorScale: ["#a5f3ea", "#2dd4bf", "#0d9488"], frameRate: 20,
  });
  else currentLayer.setData(data);
  if (!map.hasLayer(currentLayer)) currentLayer.addTo(map);
}

/* ---- Frame ---- */
function frameTimeLabel(f) {
  if (activeLayer === "clim") return MONTHS_FULL[f.month - 1];
  if (!f.valid_time && f.date) { const d = f.date; return `${+d.slice(6, 8)} ${MONTHS[+d.slice(4, 6) - 1]} ${d.slice(0, 4)}`; }   // frame harian (kedalaman/anom/arus/sal)
  const w = toWIB(f.valid_time);
  return `${w.getUTCDate()} ${MONTHS[w.getUTCMonth()]}, ${String(w.getUTCHours()).padStart(2, "0")}:00 WIB`;
}
/* ---- Loading raster: skeleton peta saat ganti parameter, bar tipis saat scrub ----
   Leaflet imageOverlay.setUrl() menahan gambar LAMA sampai PNG baru selesai; di domain
   besar ini terasa "beku". Jadi kita tutup dgn skeleton (ganti layer) / bar (scrub frame)
   sampai <img> raster benar-benar ter-load. */
let rasterSeq = 0, rasterBarTimer = null;
const LAYER_NAME = { sst: "Suhu Laut", anom: "Anomali SST", clim: "Klimatologi", current: "Arus Laut", index: "Indeks Iklim", sal: "Salinitas", subt: "Suhu Bawah Permukaan", chl: "Klorofil-a" };
function hideSkeleton() {
  const s = $("skeleton");
  if (!s || s.classList.contains("hide")) return;
  s.classList.add("hide");                   // fade-out (transition CSS), lalu dilepas
  setTimeout(() => s.remove(), 500);
}
function clearRasterBar() { if (rasterBarTimer) { clearTimeout(rasterBarTimer); rasterBarTimer = null; } $("raster-bar").classList.remove("show"); }
function trackRaster(full) {
  const img = overlay && overlay.getElement();
  const seq = ++rasterSeq;                    // frame terbaru menang; listener frame lama diabaikan
  const settle = () => {
    if (seq !== rasterSeq) return;
    $("map-loading").classList.remove("show");
    clearRasterBar();
    hideSkeleton();                           // load-awal: lepas skeleton begitu raster pertama siap
  };
  if (!img || (img.complete && img.naturalWidth > 0)) { settle(); return; }   // sudah ter-cache
  if (full) {
    $("map-loading-text").textContent = "Memuat " + (LAYER_NAME[activeLayer] || "data") + "…";
    $("map-loading").classList.add("show");
  } else {
    clearRasterBar();
    rasterBarTimer = setTimeout(() => { if (seq === rasterSeq) $("raster-bar").classList.add("show"); }, 150);   // scrub cepat/ter-cache: jangan flash
  }
  img.addEventListener("load", settle, { once: true });
  img.addEventListener("error", settle, { once: true });
}

function showFrame(i, opts) {
  frameIdx = Math.max(0, Math.min(frames.length - 1, i));
  const f = frames[frameIdx];
  const d = state.domain;
  let bounds = [[d.latS, d.lonW], [d.latN, d.lonE]];
  /* Tiap lapisan Copernicus punya grid sendiri dan membawa bounds sendiri di manifes.
     Dulu ini tiga cabang if yang menyebut sal dan subt satu satu, dan tiap lapisan baru
     wajib menambah satu cabang lagi. Yang lupa menambahkannya tidak akan kena galat,
     petanya cuma akan digambar di bounds domain SST dan melar diam diam. Sekarang satu
     aturan, siapa pun yang punya bounds dipakai bounds-nya. */
  if (activeLayer === "current" && state.currents && state.currents.bounds) {
    const cb = state.currents.bounds; bounds = [[cb.latS, cb.lonW], [cb.latN, cb.lonE]];   // grid arus sendiri
  } else {
    const L = state.layers[activeLayer];
    if (L && L.bounds) bounds = [[L.bounds.latS, L.bounds.lonW], [L.bounds.latN, L.bounds.lonE]];
  }
  const url = basisUntuk(activeLayer) + (f.png || f.spd);   // arus: kontur kecepatan (spd)
  if (overlay) { overlay.setUrl(url); overlay.setBounds(bounds); }
  else overlay = L.imageOverlay(url, bounds, { opacity: 0.9, interactive: false, pane: "sst", className: "sst-overlay" }).addTo(map);
  trackRaster(opts && opts.layerSwitch);           // ganti layer -> skeleton; scrub/putar -> bar tipis
  $("valid-time").textContent = frameTimeLabel(f);
  $("time-slider").value = frameIdx;
  updateRangeFill();
  updateCurrents();
  gambarZona();   // overlay zona ikut geser waktu, frame hariannya dicari dari tanggal frame ini
  if (pointActive && activeLayer !== "index") updatePointPopup();
  if ((activeLayer === "anom" || activeLayer === "index") && f.nino34 != null) liveIndex = f;
  if (activeLayer === "index") renderIndexDetail();
}

/* ---- Kedalaman terpadu: kedalaman 0 = permukaan (per-jam), >0 = lapisan bawah (harian).
   Suhu Laut: 0=SST, >0=subt. Arus: 0=arus permukaan, >0=arus kedalaman. ---- */
function tempFramesForDepth(d) {
  if (d === 0) return state.layers.sst.frames;
  return (state.layers.subt && state.layers.subt.frames[String(d - 1)]) || state.layers.sst.frames;
}
function curFramesForDepth(d) {
  if (d === 0) return state.currents.frames;
  return (state.currents.depth_frames && state.currents.depth_frames[String(d)]) || state.currents.frames;
}
function framesForDepth(d) { return activeLayer === "current" ? curFramesForDepth(d) : tempFramesForDepth(d); }
const SURFACE_LABEL = "0 m";   // dulu "Permukaan", disamakan bentuknya dengan 50 m dst
function depthLabels() {
  // Label kedalaman 0 dinormalkan di sini juga, biar climate.json lama yang
  // masih menulis "Permukaan" tetap tampil seragam.
  if (activeLayer === "current") {
    const d = (state.currents && state.currents.depth_labels) || [SURFACE_LABEL];
    return d.map((lb, i) => (i === 0 ? SURFACE_LABEL : lb));
  }
  if (activeLayer === "sst") return [SURFACE_LABEL, ...((state.layers.subt && state.layers.subt.depth_labels) || [])];
  return [];
}
function spesiesList() { const z = state.layers && state.layers.zona; return (z && z.spesies) || []; }
function hasDepth() { return activeLayer === "sst" || activeLayer === "current"; }

/* ---- Ganti layer (Suhu Laut / Arus / Anomali / ...) ---- */
function setLayer(key) {
  if (key === "current" && (!state.currents || !state.currents.frames || !state.currents.frames.length)) { toast("Data arus belum tersedia"); return; }
  if (key === "sal" && !(state.layers.sal && state.layers.sal.frames && state.layers.sal.frames.length)) { toast("Data salinitas belum tersedia"); return; }
  if (key === "chl" && !(state.layers.chl && state.layers.chl.frames && state.layers.chl.frames.length)) { toast("Data klorofil belum tersedia"); return; }
  activeLayer = key;
  applyBasemap();   // gelap khusus anom, terang selainnya
  if (hasDepth() && selectedDepth >= depthLabels().length) selectedDepth = 0;   // clamp antar-layer
  frames = key === "current" ? curFramesForDepth(selectedDepth)
    : key === "sst" ? tempFramesForDepth(selectedDepth)
    : state.layers[FRAME_SRC[key]].frames;
  updateDepthBar();   // pemilih kedalaman di Suhu Laut & Arus
  document.querySelectorAll(".layer-btn").forEach((b) => b.classList.toggle("active", b.dataset.layer === key));
  document.querySelectorAll(".index-opt").forEach((o) => o.classList.remove("active"));   // keluar mode indeks
  renderLegend(key); buildTicks();
  $("time-slider").max = String(Math.max(0, frames.length - 1));
  clearZone();
  if (!pointActive) frameRegion();   // titik aktif: jangan reset view biar popup tetap di tempat
  openIndex(false);   // sidebar hanya untuk mode Indeks
  if (pointActive) { if (POINT_PARAM[key]) loadPD(POINT_PARAM[key].pd).then(() => updatePointPopup()); else closePoint(); }
  showFrame(nowIndex(), { layerSwitch: true });
}

/* ---- Pemilih kedalaman (Suhu Laut & Arus): tombol bercaret, isinya deret
   pilihan MENDATAR. Nilai yang sedang dipakai ikut ditulis di tombol supaya
   tetap terbaca walau menunya tertutup. ---- */
function updateDepthBar() {
  const labels = hasDepth() ? depthLabels() : [], n = labels.length;
  // Cuma satu pilihan berarti tak ada yang bisa dipilih, pemilihnya disembunyikan.
  $("depth-bar").hidden = n <= 1;
  if (n <= 1) { $("depth-bar").classList.remove("open"); return; }
  const short = (lb) => lb.split(" / ")[0];   // "Permukaan / SST" -> "Permukaan"
  $("depth-cur").textContent = short(labels[selectedDepth] || labels[0]);
  $("depth-menu").innerHTML = labels.map((lb, i) =>
    `<button type="button" class="depth-opt${i === selectedDepth ? " active" : ""}"` +
    ` data-depth="${i}" title="${lb}">${short(lb)}</button>`).join("");
  $("depth-menu").querySelectorAll(".depth-opt").forEach((b) =>
    b.addEventListener("click", () => setDepth(+b.dataset.depth)));
}

function setDepth(i) {
  if (i === selectedDepth) return;
  selectedDepth = i;
  if (pointActive && i > 0) closePoint();   // klik-titik hanya untuk permukaan (pd kedalaman tak disimpan)
  frames = framesForDepth(i);
  $("time-slider").max = String(Math.max(0, frames.length - 1));
  updateDepthBar(); buildTicks();
  showFrame(nowIndex(), { layerSwitch: true });   // cadence bisa beda (per-jam <-> harian) -> resolve "kini"
}

/* ---- Ticks per cadence ---- */
function buildTicks() {
  const wrap = $("tl-ticks"), n = frames.length;
  if (!n) { wrap.innerHTML = ""; return; }
  let prev = null;
  wrap.innerHTML = frames.map((f, i) => {
    const pos = n === 1 ? 0 : (i / (n - 1)) * 100;
    const edge = i === 0 ? " edge-start" : (i === n - 1 ? " edge-end" : "");
    let lbl = "", isDay = false;
    if (activeLayer === "clim") { lbl = MONTHS[f.month - 1]; isDay = true; }
    else if (!f.valid_time && f.date) { lbl = `${+f.date.slice(6, 8)} ${MONTHS[+f.date.slice(4, 6) - 1]}`; isDay = true; }   // frame harian
    else {
      const w = toWIB(f.valid_time), day = w.getUTCDate();
      // Frame 0 hanya dilabeli kalau memang hari tersendiri. Di layer per-jam dulu
      // labelnya dipaksa muncul lalu menyerempet label tengah malam pertama (bertumpuk
      // di awal). Sekarang tanggal cuma di pergantian hari yang sebenarnya.
      const nextDay = (n > 1 && frames[1].valid_time) ? toWIB(frames[1].valid_time).getUTCDate() : null;
      isDay = i === 0 ? (n <= 1 || day !== nextDay) : day !== prev;
      prev = day; lbl = isDay ? `${day} ${MONTHS[w.getUTCMonth()]}` : "";
    }
    return `<div class="tl-tick${isDay ? " day" : ""}${edge}" style="left:${pos}%"><span class="tl-tick-mark"></span>${lbl ? `<span class="tl-tick-lbl">${lbl}</span>` : ""}</div>`;
  }).join("");
}

/* ---- Panel Indeks (selector + detail per-indeks) ---- */
let liveIndex = null;  // frame anomali aktif (nilai indeks live)
function statusChip(s) {
  if (!s) return "chip-neutral";
  if (s.indexOf("El Nino") >= 0 || s.indexOf("Positif") >= 0 || s.indexOf("Hangat") >= 0) return "chip-warm";
  if (s.indexOf("La Nina") >= 0 || s.indexOf("Negatif") >= 0 || s.indexOf("Dingin") >= 0) return "chip-cool";
  return "chip-neutral";
}
function valClass(v) { if (v == null || isNaN(v)) return "v-neutral"; if (v >= 0.5) return "v-warm"; if (v <= -0.5) return "v-cool"; return "v-neutral"; }
function fmtSigned(v) { return (v >= 0 ? "+" : "") + Number(v).toFixed(2); }
function ninoStatus(v) { return v >= 0.5 ? "El Nino" : v <= -0.5 ? "La Nina" : "Netral"; }
const INDEX_COLOR = { nino12: NINO_COLORS.nino12, nino3: NINO_COLORS.nino3, nino34: NINO_COLORS.nino34, nino4: NINO_COLORS.nino4, oni: "#7048e8", dmi: "#e64980" };
const INDEX_LABEL = { nino12: "Nino 1+2", nino3: "Nino 3", nino34: "Nino 3.4", nino4: "Nino 4", oni: "ONI", dmi: "DMI" };
const OBS_COLOR = "#1b5e9c", GFS_COLOR = "#e8590c";
const SINTEX_COLOR = "#2f9e44", SINTEX_FILL = "rgba(47,158,68,.16)";
function zoneKeyOf(k) { return k === "dmi" ? "iod" : k === "oni" ? "nino34" : k; }
function thrOf(k) { return k === "dmi" ? (state.iod_thresh || 0.4) : (state.enso_thresh || 0.5); }
function zoneTone(v, thr) { if (v == null || isNaN(v)) return "rgba(120,120,120,.45)"; if (v >= thr) return "rgba(214,96,77,.55)"; if (v <= -thr) return "rgba(33,102,172,.55)"; return "rgba(110,120,130,.4)"; }
function dnum(d) { return Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)) / 864e5; }
// Sumbu Y "cantik": domain dibulatkan ke kelipatan rapi + tick berjarak sama (konsisten antar indeks)
function niceAxis(lo, hi) {
  let span = hi - lo; if (!(span > 0)) span = 1;
  const raw = span / 4, mag = Math.pow(10, Math.floor(Math.log10(raw))), n = raw / mag;
  const step = (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
  const nlo = Math.floor(lo / step + 1e-9) * step, nhi = Math.ceil(hi / step - 1e-9) * step;
  const ticks = []; for (let v = nlo; v <= nhi + step * 1e-6; v += step) ticks.push(Math.round(v / step) * step);
  const dec = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
  return { lo: nlo, hi: nhi, step, ticks, dec };
}
function nowVal(key) {
  if (key === "dmi") return (liveIndex && liveIndex.dmi != null) ? liveIndex.dmi : state.iod.dmi_now;
  if (key === "oni") return state.enso.oni_latest ? state.enso.oni_latest.anom : null;
  return (liveIndex && liveIndex[key] != null) ? liveIndex[key] : state.enso.regions[key].now;
}

/* ---- Plot time-series indeks: OISST (observasi) + ekor GFS (prakiraan) ---- */
function indexPlotSVG(key) {
  const thr = thrOf(key);
  const W = 340, H = 184, padL = 30, padR = 10, padT = 12, padB = 30;
  const pw = W - padL - padR, ph = H - padT - padB, yTop = padT, yBot = padT + ph;
  let series, pts, oniMode = key === "oni";
  if (oniMode) {
    const off = (state.index_series.oni && state.index_series.oni.official) || [];
    series = [{ color: INDEX_COLOR.oni, dash: false, dots: true, data: off.map((r, i) => ({ x: i, v: r.v, lab: r.label })) }];
    pts = series[0].data;
  } else {
    const S = state.index_series[key] || { obs: [], gfs: [] };
    const obs = (S.obs || []).map((r) => ({ x: dnum(r.date), v: r.v, date: r.date }));
    const gfs = (S.gfs || []).map((r) => ({ x: dnum(r.date), v: r.v, date: r.date }));
    series = [{ color: OBS_COLOR, dash: false, dots: false, data: obs }, { color: GFS_COLOR, dash: true, dots: true, data: gfs }];
    pts = obs.concat(gfs);
  }
  pts = pts.filter((p) => p.v != null && !isNaN(p.v));
  if (!pts.length) return `<div class="ix-plot-empty">Data indeks belum tersedia.</div>`;
  const xmin = Math.min(...pts.map((p) => p.x)), xmax = Math.max(...pts.map((p) => p.x));
  const vals = pts.map((p) => p.v);
  let vlo = Math.min(...vals, -thr * 1.4), vhi = Math.max(...vals, thr * 1.4);
  const ax = niceAxis(vlo, vhi); vlo = ax.lo; vhi = ax.hi;
  const X = (x) => padL + (xmax === xmin ? pw / 2 : (x - xmin) / (xmax - xmin) * pw);
  const Y = (v) => padT + (1 - (v - vlo) / (vhi - vlo)) * ph;
  const cY = (v) => Math.max(yTop, Math.min(yBot, Y(v)));
  // pita zona (latar): hangat / netral / dingin
  const wB = cY(thr), cT = cY(-thr);
  let bands = "";
  if (wB > yTop) bands += `<rect x="${padL}" y="${yTop}" width="${pw}" height="${(wB - yTop).toFixed(1)}" fill="rgba(214,96,77,.10)"/>`;
  if (cT > wB) bands += `<rect x="${padL}" y="${wB.toFixed(1)}" width="${pw}" height="${(cT - wB).toFixed(1)}" fill="rgba(110,120,130,.05)"/>`;
  if (yBot > cT) bands += `<rect x="${padL}" y="${cT.toFixed(1)}" width="${pw}" height="${(yBot - cT).toFixed(1)}" fill="rgba(33,102,172,.10)"/>`;
  const hline = (v, st, dash) => { const y = Y(v); return (y < yTop || y > yBot) ? "" : `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + pw}" y2="${y.toFixed(1)}" stroke="${st}" stroke-width="1"${dash ? ' stroke-dasharray="3 3"' : ""}/>`; };
  const guides = hline(0, "rgba(28,27,27,.35)", false) + hline(thr, "rgba(214,96,77,.5)", true) + hline(-thr, "rgba(33,102,172,.5)", true);
  const poly = (s) => {
    const d = s.data.filter((p) => p.v != null && !isNaN(p.v)); if (!d.length) return "";
    const pl = `<polyline points="${d.map((p) => `${X(p.x).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ")}" fill="none" stroke="${s.color}" stroke-width="2"${s.dash ? ' stroke-dasharray="4 3"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
    const dots = s.dots ? d.map((p) => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="2.3" fill="${s.color}"/>`).join("") : "";
    return pl + dots;
  };
  const lines = series.map(poly).join("");
  // gap seam OISST->GFS, diarsir warna zona
  let seam = "";
  if (!oniMode) {
    const obs = series[0].data.filter((p) => p.v != null), gfs = series[1].data.filter((p) => p.v != null);
    if (obs.length && gfs.length) {
      const a = obs[obs.length - 1], b = gfs[0], sx = (X(a.x) + X(b.x)) / 2, yA = Y(a.v), yB = Y(b.v);
      seam = `<line x1="${X(a.x).toFixed(1)}" y1="${yA.toFixed(1)}" x2="${X(b.x).toFixed(1)}" y2="${yB.toFixed(1)}" stroke="rgba(28,27,27,.3)" stroke-width="1" stroke-dasharray="2 2"/>` +
        `<rect x="${(sx - 3).toFixed(1)}" y="${Math.min(yA, yB).toFixed(1)}" width="6" height="${Math.max(1, Math.abs(yA - yB)).toFixed(1)}" fill="${zoneTone((a.v + b.v) / 2, thr)}"/>`;
    }
  }
  // penanda "kini" (posisi slider)
  let nowm = "";
  if (!oniMode && frames[frameIdx] && frames[frameIdx].date) { const nx = X(dnum(frames[frameIdx].date)); if (nx >= padL && nx <= padL + pw) nowm = `<line x1="${nx.toFixed(1)}" y1="${yTop}" x2="${nx.toFixed(1)}" y2="${yBot}" stroke="rgba(51,51,51,.45)" stroke-width="1.5"/>`; }
  const yfmt = (v) => Math.abs(v) < 1e-9 ? (0).toFixed(ax.dec) : (v > 0 ? "+" : "") + v.toFixed(ax.dec);
  const ylab = (v) => `<text x="${padL - 4}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end" class="ix-axl">${yfmt(v)}</text>`;
  const yaxis = ax.ticks.map(ylab).join("");
  let xaxis;
  if (oniMode) {
    const n = series[0].data.length, step = Math.max(1, Math.round(n / 4));
    const idx = []; for (let i = 0; i < n; i += step) idx.push(i); if (idx[idx.length - 1] !== n - 1) idx.push(n - 1);
    xaxis = idx.map((i) => series[0].data[i] ? `<text x="${X(i).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? "start" : i === n - 1 ? "end" : "middle"}" class="ix-axl">${series[0].data[i].lab}</text>` : "").join("");
  } else {
    // tick tiap hari dari xmin..xmax (termasuk hari tanpa data, biar tak ada lompatan tanggal)
    const d0 = Math.round(xmin), d1 = Math.round(xmax), nd = d1 - d0 + 1;
    const stepD = Math.max(1, Math.ceil(nd / 9));
    const days = []; for (let x = d0; x <= d1; x += stepD) days.push(x);
    if (days[days.length - 1] !== d1) days.push(d1);
    xaxis = days.map((x, i) => {
      const dt = new Date(x * 864e5), dd = dt.getUTCDate(), mo = dt.getUTCMonth() + 1;
      const xx = X(x), anch = i === 0 ? "start" : i === days.length - 1 ? "end" : "middle";
      return `<line x1="${xx.toFixed(1)}" y1="${yBot}" x2="${xx.toFixed(1)}" y2="${(yBot + 3).toFixed(1)}" stroke="rgba(28,27,27,.4)" stroke-width="1"/><text x="${xx.toFixed(1)}" y="${H - 8}" text-anchor="${anch}" class="ix-axl">${dd}/${mo}</text>`;
    }).join("");
  }
  return `<svg class="ix-plot-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${bands}${guides}${seam}${lines}${nowm}${yaxis}${xaxis}</svg>`;
}

/* ---- Plot musiman SINTEX-F (JAMSTEC): observasi + prakiraan + pita ensemble, bulanan ---- */
function seasonPlotSVG(key) {
  const season = state.season_forecast && state.season_forecast[key];
  if (!season) return "";
  const sObs = (season.obs || []).map((r) => ({ x: dnum(r.date), v: r.v, date: r.date }));
  const sFc = (season.fcst || []).map((r) => ({ x: dnum(r.date), v: r.v, date: r.date, lo: r.lo, hi: r.hi }));
  if (!sObs.length && !sFc.length) return "";
  const fcLine = sObs.length ? [sObs[sObs.length - 1]].concat(sFc) : sFc;   // sambung obs -> prakiraan
  const thr = thrOf(key);
  const W = 340, H = 184, padL = 30, padR = 10, padT = 12, padB = 30;
  const pw = W - padL - padR, ph = H - padT - padB, yTop = padT, yBot = padT + ph;
  const pts = sObs.concat(sFc);
  const xmin = Math.min(...pts.map((p) => p.x)), xmax = Math.max(...pts.map((p) => p.x));
  const vals = pts.map((p) => p.v);
  for (const r of sFc) { if (r.lo != null) vals.push(r.lo); if (r.hi != null) vals.push(r.hi); }
  let vlo = Math.min(...vals, -thr * 1.4), vhi = Math.max(...vals, thr * 1.4);
  const ax = niceAxis(vlo, vhi); vlo = ax.lo; vhi = ax.hi;
  const X = (x) => padL + (xmax === xmin ? pw / 2 : (x - xmin) / (xmax - xmin) * pw);
  const Y = (v) => padT + (1 - (v - vlo) / (vhi - vlo)) * ph;
  const cY = (v) => Math.max(yTop, Math.min(yBot, Y(v)));
  const wB = cY(thr), cT = cY(-thr);
  let bands = "";
  if (wB > yTop) bands += `<rect x="${padL}" y="${yTop}" width="${pw}" height="${(wB - yTop).toFixed(1)}" fill="rgba(214,96,77,.10)"/>`;
  if (cT > wB) bands += `<rect x="${padL}" y="${wB.toFixed(1)}" width="${pw}" height="${(cT - wB).toFixed(1)}" fill="rgba(110,120,130,.05)"/>`;
  if (yBot > cT) bands += `<rect x="${padL}" y="${cT.toFixed(1)}" width="${pw}" height="${(yBot - cT).toFixed(1)}" fill="rgba(33,102,172,.10)"/>`;
  const hline = (v, st, dash) => { const y = Y(v); return (y < yTop || y > yBot) ? "" : `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${padL + pw}" y2="${y.toFixed(1)}" stroke="${st}" stroke-width="1"${dash ? ' stroke-dasharray="3 3"' : ""}/>`; };
  const guides = hline(0, "rgba(28,27,27,.35)", false) + hline(thr, "rgba(214,96,77,.5)", true) + hline(-thr, "rgba(33,102,172,.5)", true);
  let band = "";
  const b = sFc.filter((r) => r.lo != null && r.hi != null);
  if (b.length >= 2) {
    const top = b.map((r) => `${X(r.x).toFixed(1)},${cY(r.hi).toFixed(1)}`);
    const bot = b.slice().reverse().map((r) => `${X(r.x).toFixed(1)},${cY(r.lo).toFixed(1)}`);
    band = `<polygon points="${top.concat(bot).join(" ")}" fill="${SINTEX_FILL}" stroke="none"/>`;
  }
  const line = (data, dash, dots) => {
    const d = data.filter((p) => p.v != null && !isNaN(p.v)); if (!d.length) return "";
    const pl = `<polyline points="${d.map((p) => `${X(p.x).toFixed(1)},${Y(p.v).toFixed(1)}`).join(" ")}" fill="none" stroke="${SINTEX_COLOR}" stroke-width="2"${dash ? ' stroke-dasharray="4 3"' : ""} stroke-linejoin="round" stroke-linecap="round"/>`;
    const dd = dots ? d.map((p) => `<circle cx="${X(p.x).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="2.2" fill="${SINTEX_COLOR}"/>`).join("") : "";
    return pl + dd;
  };
  const lines = line(sObs, false, false) + line(fcLine, true, true);
  // penanda "kini" (batas observasi -> prakiraan)
  let nowm = "";
  const nx0 = sObs.length ? sObs[sObs.length - 1].x : (sFc.length ? sFc[0].x : null);
  if (nx0 != null) { const nx = X(nx0); if (nx >= padL && nx <= padL + pw) nowm = `<line x1="${nx.toFixed(1)}" y1="${yTop}" x2="${nx.toFixed(1)}" y2="${yBot}" stroke="rgba(51,51,51,.45)" stroke-width="1.5"/>`; }
  const yfmt = (v) => Math.abs(v) < 1e-9 ? (0).toFixed(ax.dec) : (v > 0 ? "+" : "") + v.toFixed(ax.dec);
  const yaxis = ax.ticks.map((v) => `<text x="${padL - 4}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end" class="ix-axl">${yfmt(v)}</text>`).join("");
  const months = [...new Set(pts.map((p) => p.date.slice(0, 6)))].sort();
  const nm = months.length, target = Math.min(6, nm);
  const pick = new Set();
  for (let i = 0; i < target; i++) pick.add(Math.round(i * (nm - 1) / Math.max(1, target - 1)));
  const xaxis = [...pick].sort((a, b) => a - b).map((mi) => {
    const ym = months[mi], xx = X(dnum(ym + "15")), mo = +ym.slice(4, 6), yr = ym.slice(2, 4);
    const lab = (mo === 1 || mi === 0) ? `${MONTHS[mo - 1]} ${yr}` : MONTHS[mo - 1];
    const anch = mi === 0 ? "start" : mi === nm - 1 ? "end" : "middle";
    return `<line x1="${xx.toFixed(1)}" y1="${yBot}" x2="${xx.toFixed(1)}" y2="${(yBot + 3).toFixed(1)}" stroke="rgba(28,27,27,.4)" stroke-width="1"/><text x="${xx.toFixed(1)}" y="${H - 8}" text-anchor="${anch}" class="ix-axl">${lab}</text>`;
  }).join("");
  return `<svg class="ix-plot-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${bands}${guides}${band}${lines}${nowm}${yaxis}${xaxis}</svg>`;
}
function plotBlock(title, svg, legend) {
  return `<div class="ix-plot-ttl">${title}</div>${svg}<div class="ix-plot-lg">${legend}</div>`;
}
function renderIndexPlot() {
  const box = $("ix-plot"); if (!box) return;
  const k = selectedIndex;
  const season = state.season_forecast && state.season_forecast[k];
  const obsClim = state.obs_clim || "COBE 1991-2020";
  if (k === "oni") {
    const lg = `<span class="ix-lg"><i style="background:${INDEX_COLOR.oni}"></i>ONI resmi CPC (rata 3 bln)</span>`;
    box.innerHTML = plotBlock(`Indeks ${INDEX_LABEL[k]}`, indexPlotSVG(k), lg);
    return;
  }
  // Plot 1: harian OISST (observasi) + GFS (prakiraan)
  const lgDaily = `<span class="ix-lg"><i style="background:${OBS_COLOR}"></i>OISST observasi</span>`
    + `<span class="ix-lg"><i class="dash" style="border-top-color:${GFS_COLOR}"></i>CMEMS prakiraan</span>`
    + `<span class="ix-lg-note">Klimatologi ${obsClim}</span>`;
  const dailyTitle = season ? `Indeks ${INDEX_LABEL[k]} · harian` : `Indeks ${INDEX_LABEL[k]}`;
  let html = plotBlock(dailyTitle, indexPlotSVG(k), lgDaily);
  // Plot 2 (hanya Nino 3.4 & DMI): prakiraan musiman SINTEX-F
  if (season) {
    const lgSeason = `<span class="ix-lg"><i style="background:${SINTEX_COLOR}"></i>Observasi</span>`
      + `<span class="ix-lg"><i class="dash" style="border-top-color:${SINTEX_COLOR}"></i>Prakiraan</span>`
      + `<span class="ix-lg"><i class="band" style="background:${SINTEX_FILL}"></i>sebaran ensemble (10-90%)</span>`
      + `<span class="ix-lg-note">Klimatologi ${state.season_clim || "1983-2015"}, ${state.season_source || "JAMSTEC"}</span>`;
    html += `<div class="ix-plot-sec">` + plotBlock(`Prakiraan musiman ${INDEX_LABEL[k]}`, seasonPlotSVG(k), lgSeason) + `</div>`;
  }
  box.innerHTML = html;
}
function enterIndexMode() {
  if (activeLayer !== "index") lastLayer = activeLayer;   // ingat layer semula
  activeLayer = "index";
  applyBasemap();   // mode Indeks pakai basemap terang (bukan anom)
  closePoint();   // mode Indeks ambil alih panel
  frames = state.layers.anom.frames;
  document.querySelectorAll(".layer-btn").forEach((b) => b.classList.remove("active"));
  renderLegend("anom"); buildTicks();
  $("time-slider").max = String(Math.max(0, frames.length - 1));
  openIndex(true);
  showFrame(nowIndex(), { layerSwitch: true });
}
function buildIndexPanel() {
  $("pt-badge").textContent = "INDEKS IKLIM";
  $("ip-status").textContent = state.data_date ? `${state.data_date.slice(6, 8)} ${MONTHS[+state.data_date.slice(4, 6) - 1]} ${state.data_date.slice(0, 4)}` : "";
  $("ip-cards").innerHTML = `<div class="ix-plot-wrap" id="ix-plot"></div><div class="ip-detail" id="ip-detail"></div>`;
  renderIndexPlot(); renderIndexDetail();
}
function selectIndex(key) {
  if (!key) return;
  selectedIndex = key;
  if (activeLayer !== "index") enterIndexMode();
  document.querySelectorAll(".index-opt").forEach((o) => o.classList.toggle("active", o.dataset.ix === key));
  const zk = zoneKeyOf(key); showZone(zk); zoomZone(zk);
  buildIndexPanel();
}
function exitIndexMode() {
  const bar = $("index-toggle").parentElement; if (bar) bar.classList.remove("open");
  setLayer(lastLayer || "anom");  // balik ke layer parameter semula (bersihkan index-opt, zona, tutup panel)
}
function renderIndexDetail() {
  const box = $("ip-detail"); if (!box) return;
  const k = selectedIndex, v = nowVal(k);
  if (k === "dmi") {
    box.innerHTML = `<div class="ip-row"><span class="label-caps">DMI · Dipol Samudra Hindia</span><span class="chip ${statusChip(state.iod.status)}">${state.iod.status || "-"}</span></div>
      <div class="ip-big"><span class="${valClass(v)}">${fmtSigned(v)}</span><span class="unit">°C</span></div>`;
    return;
  }
  if (k === "oni") {
    const oni = state.enso.oni_latest;
    box.innerHTML = `<div class="ip-row"><span class="label-caps">ONI · ENSO resmi</span><span class="chip ${statusChip(state.enso.status)}">${state.enso.status || "-"}</span></div>
      <div class="ip-big"><span class="${valClass(v)}">${v == null ? "–" : fmtSigned(v)}</span><span class="unit">°C</span></div>`;
    return;
  }
  const reg = state.enso.regions[k];
  box.innerHTML = `<div class="ip-row"><span class="label-caps">${reg.label}</span><span class="chip ${statusChip(ninoStatus(v))}">${ninoStatus(v)}</span></div>
    <div class="ip-big"><span class="${valClass(v)}">${fmtSigned(v)}</span><span class="unit">°C</span></div>`;
}

/* ================= Klik-titik: nilai dari grid mentah (point_data) ================= */
let pdArr = {}, pointActive = false, pointLat = null, pointLon = null, pointPopup = null, pointMarker = null;
async function loadPD(key) {
  if (pdArr[key] !== undefined) return pdArr[key];
  const m = state.point_data && state.point_data[key];
  if (!m) { pdArr[key] = null; return null; }
  try {
    const buf = await fetch(DATA_BASE + m.file, { cache: "no-store" }).then((r) => r.arrayBuffer());
    const stream = new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip")));
    pdArr[key] = new Int16Array(await stream.arrayBuffer());
  } catch (e) { pdArr[key] = null; }
  return pdArr[key];
}
function sampleGrid(arr, m, ti, lat, lon, comp) {
  if (!arr || !m) return null;
  const nx = m.nx, ny = m.ny, nt = m.nt || 1;
  const base = (((comp || 0) * nt) + ti) * ny * nx;
  const fx = (lon - m.west) / (m.east - m.west) * (nx - 1);
  const fy = (m.north - lat) / (m.north - m.south) * (ny - 1);
  if (fx < -0.5 || fx > nx - 0.5 || fy < -0.5 || fy > ny - 0.5) return null;
  const x0 = Math.max(0, Math.min(nx - 1, Math.floor(fx))), y0 = Math.max(0, Math.min(ny - 1, Math.floor(fy)));
  const x1 = Math.min(x0 + 1, nx - 1), y1 = Math.min(y0 + 1, ny - 1), tx = fx - x0, ty = fy - y0;
  const g = (x, y) => { const val = arr[base + y * nx + x]; return val <= -32000 ? null : val * m.scale; };   // sentinel NaN (-32768 atau -32767 hasil clip pack_grid)
  const q = [[g(x0, y0), (1 - tx) * (1 - ty)], [g(x1, y0), tx * (1 - ty)], [g(x0, y1), (1 - tx) * ty], [g(x1, y1), tx * ty]];
  let s = 0, w = 0;
  for (const [val, wt] of q) if (val != null) { s += val * wt; w += wt; }
  return w > 0 ? s / w : null;
}
const COMPASS = ["Utara", "Timur Laut", "Timur", "Tenggara", "Selatan", "Barat Daya", "Barat", "Barat Laut"];
function dirLabel(u, v) {
  const deg = (Math.atan2(u, v) * 180 / Math.PI + 360) % 360;   // arah ALIRAN menuju (0=U, 90=T)
  return `${COMPASS[Math.round(deg / 45) % 8]} (${Math.round(deg)}°)`;
}
/* Parameter yang punya data titik (klim tak ada point_data).
   WARNA GARISNYA DISAMAKAN JADI TINTA, 6 Okt 2026. Tiap grafik di gelembung
   titik cuma punya SATU deret, jadi warnanya tidak membedakan apa apa dari
   apa pun, dia cuma hiasan. Yang membedakan parameter sudah judul di atas
   grafiknya. Aturan yang sama dipakai di Atmosight waktu direbranding.
   Legenda peta TETAP berwarna, itu tangga nilai, beda perkara. */
const GARIS_DERET = "#333333";
const POINT_PARAM = {
  sst:     { pd: "sst",  label: "Suhu Muka Laut", unit: "°C",  color: GARIS_DERET, signed: false },
  anom:    { pd: "anom", label: "Anomali SST",    unit: "°C",  color: GARIS_DERET, signed: true },
  current: { pd: "cur",  label: "Arus Laut",      unit: "m/s", color: GARIS_DERET, signed: false, vector: true },
  clim:    { pd: "clim", label: "Klimatologi SST", unit: "°C", color: GARIS_DERET, signed: false },
  sal:     { pd: "sal",  label: "Salinitas",      unit: "PSU", color: GARIS_DERET, signed: false },
};
// Sumbu waktu deret titik diambil dari pd SENDIRI (harian/bulanan), bukan dari frames tampilan
// (SST kini per-jam tapi pd-nya harian) -> label & indeks-kini dipetakan lewat tanggal.
function pdTimeArr(pd) { return pd.dates || pd.months || pd.times || []; }
function pdLabel(pd, i) {
  if (pd.dates) { const d = pd.dates[i]; return `${+d.slice(6, 8)}/${+d.slice(4, 6)}`; }
  if (pd.months) return MONTHS[pd.months[i] - 1];
  if (pd.times) { const w = toWIB(pd.times[i]); return `${w.getUTCDate()}/${w.getUTCMonth() + 1}`; }
  return "";
}
function pdCurIdx(pd, f) {
  if (pd.dates) {
    const d = frameDateOf(f), j = pd.dates.indexOf(d);
    if (j >= 0) return j;
    let best = pd.dates.length - 1, bd = Infinity;
    pd.dates.forEach((x, k) => { const dd = Math.abs(+x - +d); if (dd < bd) { bd = dd; best = k; } });
    return best;
  }
  if (pd.months) { const j = pd.months.indexOf(f.month); return j < 0 ? 0 : j; }
  return Math.min(frameIdx, pdTimeArr(pd).length - 1);
}
function pointSeries(param) {
  const pd = state.point_data && state.point_data[param.pd], arr = pdArr[param.pd];
  if (!pd || !arr) return null;
  const n = pdTimeArr(pd).length;
  const vals = [];
  for (let i = 0; i < n; i++) {
    if (param.vector) {
      const u = sampleGrid(arr, pd, i, pointLat, pointLon, 0), v = sampleGrid(arr, pd, i, pointLat, pointLon, 1);
      vals.push((u == null || v == null) ? null : { spd: Math.hypot(u, v), u, v });
    } else vals.push(sampleGrid(arr, pd, i, pointLat, pointLon, 0));
  }
  return { pd, vals, n };
}
// Plot time-series di titik: sumbu X waktu (ikut slider), sumbu Y nilai + satuan
function pointPlotSVG(nums, param, curIdx, pd) {
  const n = nums.length, good = nums.filter((v) => v != null && !isNaN(v));
  if (good.length < 2) return `<div class="kf-pop-empty">Tak ada deret di titik ini.</div>`;
  const W = 264, H = 120, padL = 48, padR = 8, padT = 12, padB = 20;
  const pw = W - padL - padR, ph = H - padT - padB, yTop = padT, yBot = padT + ph;
  let vlo = Math.min(...good), vhi = Math.max(...good);
  if (param.signed) { vlo = Math.min(vlo, 0); vhi = Math.max(vhi, 0); }
  if (vhi - vlo < 1e-6) { vhi += 0.5; vlo -= 0.5; }
  const ax = niceAxis(vlo, vhi); vlo = ax.lo; vhi = ax.hi;
  const X = (i) => padL + (n === 1 ? pw / 2 : i / (n - 1) * pw);
  const Y = (v) => padT + (1 - (v - vlo) / (vhi - vlo)) * ph;
  const zero = (param.signed && 0 >= vlo && 0 <= vhi) ? `<line x1="${padL}" y1="${Y(0).toFixed(1)}" x2="${padL + pw}" y2="${Y(0).toFixed(1)}" stroke="rgba(28,27,27,.3)" stroke-width="1"/>` : "";
  const pts = nums.map((v, i) => (v == null || isNaN(v)) ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`).filter(Boolean).join(" ");
  const line = `<polyline points="${pts}" fill="none" stroke="${param.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  const ci = Math.min(curIdx, n - 1), cv = nums[ci], nxp = X(ci);
  const nowm = `<line x1="${nxp.toFixed(1)}" y1="${yTop}" x2="${nxp.toFixed(1)}" y2="${yBot}" stroke="rgba(51,51,51,.45)" stroke-width="1.5"/>` +
    (cv != null && !isNaN(cv) ? `<circle cx="${nxp.toFixed(1)}" cy="${Y(cv).toFixed(1)}" r="2.8" fill="${param.color}" stroke="#fff" stroke-width="1"/>` : "");
  const AX = "rgba(28,27,27,.55)";
  const axisLines = `<line x1="${padL}" y1="${yTop}" x2="${padL}" y2="${yBot}" stroke="${AX}" stroke-width="1"/><line x1="${padL}" y1="${yBot}" x2="${(padL + pw).toFixed(1)}" y2="${yBot}" stroke="${AX}" stroke-width="1"/>`;
  const yfmt = (v) => param.signed ? (Math.abs(v) < 1e-9 ? (0).toFixed(ax.dec) : (v > 0 ? "+" : "") + v.toFixed(ax.dec)) : v.toFixed(ax.dec);
  const yaxis = ax.ticks.map((v) => `<line x1="${padL - 3}" y1="${Y(v).toFixed(1)}" x2="${padL}" y2="${Y(v).toFixed(1)}" stroke="${AX}" stroke-width="1"/><text x="${padL - 5}" y="${(Y(v) + 3).toFixed(1)}" text-anchor="end" class="kf-axl">${yfmt(v)}</text>`).join("");
  const uy = padT + ph / 2;
  const ulab = `<text x="11" y="${uy.toFixed(1)}" text-anchor="middle" transform="rotate(-90 11 ${uy.toFixed(1)})" class="kf-axl kf-axunit">${param.unit}</text>`;
  // satu tick per tanggal (frame pertama tiap label) -> konsisten, tak ada tanggal yang lompat
  const seenD = new Set(); let dayIdx = [];
  for (let i = 0; i < n; i++) { const lab = pdLabel(pd, i); if (lab && !seenD.has(lab)) { seenD.add(lab); dayIdx.push(i); } }
  if (dayIdx.length > 6) { const st = Math.ceil(dayIdx.length / 6); dayIdx = dayIdx.filter((_, j) => j % st === 0 || j === dayIdx.length - 1); }
  const xaxis = dayIdx.map((i) => {
    const anch = i === 0 ? "start" : i >= n - 1 ? "end" : "middle";
    return `<line x1="${X(i).toFixed(1)}" y1="${yBot}" x2="${X(i).toFixed(1)}" y2="${(yBot + 3).toFixed(1)}" stroke="${AX}" stroke-width="1"/><text x="${X(i).toFixed(1)}" y="${H - 4}" text-anchor="${anch}" class="kf-axl">${pdLabel(pd, i)}</text>`;
  }).join("");
  return `<svg class="kf-pop-plot" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">${axisLines}${zero}${line}${nowm}${yaxis}${ulab}${xaxis}</svg>`;
}
function pointPopupHTML() {
  const param = POINT_PARAM[activeLayer];
  const lonDisp = ((pointLon + 540) % 360) - 180;
  const coord = `${pointLat.toFixed(2)}°, ${lonDisp.toFixed(2)}°`;
  if (!param) return `<div class="kf-pop-ttl">Titik</div><div class="kf-pop-empty">Pilih SST, Anomali, atau Arus.</div>`;
  const s = pointSeries(param);
  if (!s) return `<div class="kf-pop-ttl">${param.label}</div><div class="kf-pop-coord">${coord}</div><div class="kf-pop-empty">Data titik belum siap.</div>`;
  const idx = pdCurIdx(s.pd, frames[frameIdx]), cur = s.vals[idx];   // petakan frame tampilan -> indeks pd
  let big, nums, dirLine = "";
  if (param.vector) {
    nums = s.vals.map((o) => o ? o.spd : null);
    big = cur ? cur.spd.toFixed(2) : "–";
    dirLine = cur ? `<div class="kf-pop-sub">Arah aliran ${dirLabel(cur.u, cur.v)} · Copernicus</div>` : `<div class="kf-pop-sub">di darat / luar data</div>`;
  } else {
    nums = s.vals;
    big = (cur == null) ? "–" : (param.signed ? fmtSigned(cur) : cur.toFixed(1));
  }
  const bigCls = (param.signed && cur != null) ? valClass(cur) : "";
  return `<div class="kf-pop-ttl">${param.label}</div>
    <div class="kf-pop-coord">${coord}</div>
    <div class="kf-pop-big"><span class="${bigCls}">${big}</span> <span class="kf-pop-unit">${param.unit}</span></div>
    ${dirLine}${pointPlotSVG(nums, param, idx, s.pd)}`;
}
function setPointMarker(lat, lon) {
  const ll = [lat, nlng(lon)];
  if (pointMarker) pointMarker.setLatLng(ll);
  else pointMarker = L.marker(ll, { icon: L.divIcon({ className: "pt-marker", html: "", iconSize: [16, 16] }), interactive: false, pane: "boxes" }).addTo(map);
}
async function openPoint(lat, lon) {
  if (activeLayer === "index") return;
  if ((activeLayer === "sst" || activeLayer === "current") && selectedDepth > 0) { toast("Klik-titik hanya untuk permukaan"); return; }   // pd kedalaman tak disimpan
  const param = POINT_PARAM[activeLayer];
  if (!param) { toast("Klik titik untuk SST, Anomali SST, atau Arus Laut"); return; }
  pointActive = true; pointLat = lat; pointLon = lon;
  setPointMarker(lat, lon);
  await loadPD(param.pd);
  if (!pointActive) return;
  if (!pointPopup) pointPopup = L.popup({ className: "kf-pop", autoPan: true, maxWidth: 300, minWidth: 282, autoPanPadding: [24, 24], closeOnClick: false, autoClose: false });
  pointPopup.setLatLng([lat, nlng(lon)]).setContent(pointPopupHTML()).openOn(map);
}
function updatePointPopup() {
  if (pointActive && pointPopup && pointPopup.isOpen()) pointPopup.setContent(pointPopupHTML());
}
function closePoint() {
  pointActive = false;
  if (pointMarker) { map.removeLayer(pointMarker); pointMarker = null; }
  if (pointPopup) { const p = pointPopup; pointPopup = null; map.closePopup(p); }
}
map.on("popupclose", (e) => {
  if (e.popup && e.popup.options.className === "kf-pop") {
    pointActive = false; pointPopup = null;
    if (pointMarker) { map.removeLayer(pointMarker); pointMarker = null; }
  }
});
map.on("click", (e) => { if (activeLayer !== "index") openPoint(e.latlng.lat, e.latlng.lng); });

/* ---- Timeline ---- */
/* Dulu mengecat sendiri latar <input range> dengan gradasi lime sebagai
   penanda kemajuan. Di gaya Envirocircle relnya cuma garis rambut setinggi
   1px sedangkan elemennya 18px, jadi gradasi itu tergambar sebagai pita
   tebal yang menutupi seluruh tinggi elemen, bukan mengisi relnya. Atmosight
   dan Smokewatch tidak punya isian ini sama sekali, yang menandai posisi
   cukup kenop dan jam berlaku di atasnya. Dikosongkan, bukan dihapus, sebab
   dia dipanggil dari beberapa tempat. */
function updateRangeFill() {}
function afterFrame() { if (activeLayer === "index") { renderIndexDetail(); renderIndexPlot(); } }
$("time-slider").addEventListener("input", (e) => { if (playing) togglePlay(); showFrame(+e.target.value); afterFrame(); });
$("depth-toggle").addEventListener("click", (e) => e.currentTarget.parentElement.classList.toggle("open"));
function togglePlay() {
  playing = !playing;
  $("play-icon").textContent = playing ? "pause" : "play_arrow";
  if (playing) playTimer = setInterval(() => { showFrame((frameIdx + 1) % frames.length); afterFrame(); }, 900);
  else clearInterval(playTimer);
}
$("play-btn").addEventListener("click", togglePlay);
{ const kd = $("kredit-data"); if (kd) kd.textContent = KREDIT_DATA;
  const kl = $("kredit-lapisan"); if (kl) kl.textContent = KREDIT_LAPISAN;
  const ka = $("kredit-alas"); if (ka) ka.innerHTML = KREDIT_ALAS + TAUT_LISENSI; }
document.querySelectorAll(".layer-btn").forEach((b) => b.addEventListener("click", () => setLayer(b.dataset.layer)));
$("index-toggle").addEventListener("click", (e) => e.currentTarget.parentElement.classList.toggle("open"));
$("model-toggle").addEventListener("click", (e) => e.currentTarget.parentElement.classList.toggle("open"));
document.querySelectorAll(".index-opt").forEach((b) => b.addEventListener("click", () => {
  if (activeLayer === "index" && selectedIndex === b.dataset.ix) exitIndexMode();   // pencet lagi = matikan
  else selectIndex(b.dataset.ix);
}));

/* ---- Panel Indeks show/hide (pakai #point-panel) ---- */
function openIndex(open) {
  const p = $("point-panel");
  p.classList.toggle("open", open); p.classList.toggle("hidden", !open);
  $("pt-reopen").classList.toggle("show", false);
  $("ui").classList.toggle("ip-open", open);
}
$("pt-hide").addEventListener("click", () => { openIndex(false); $("pt-reopen").classList.add("show"); });
$("pt-reopen").addEventListener("click", () => { if (activeLayer === "index") openIndex(true); });
// Tombol X: matikan mode aktif (titik / indeks) lalu tutup panel
$("pt-off").addEventListener("click", () => {
  if (pointActive) { closePoint(); openIndex(false); $("pt-reopen").classList.remove("show"); }
  else if (activeLayer === "index") exitIndexMode();
  else { openIndex(false); $("pt-reopen").classList.remove("show"); }
});

/* ---- Tentang ---- */
const aboutOverlay = $("about-overlay");
/* Panah navigasi sekarang TAUTAN biasa ke Atmosight, bukan tombol pembuka
   daftar saudara, jadi pendengarnya tidak ada lagi.

   PENDENGAR DI BAWAH MEMAKAI ?. SEMUA. Waktu merombak blok merek, satu tombol
   hilang dan barisnya melempar TypeError, dan karena ini berkas skrip tunggal
   galat itu MENGHENTIKAN SELURUH APP sebelum data sempat diambil. Yang
   terlihat cuma skeleton yang tidak pernah selesai, tanpa petunjuk apa pun.
   Satu elemen hilang tidak boleh mematikan seluruh halaman. */
$("about-btn")?.addEventListener("click", () => aboutOverlay?.classList.add("show"));
$("about-close")?.addEventListener("click", () => aboutOverlay?.classList.remove("show"));
aboutOverlay?.addEventListener("click", (e) => { if (e.target === aboutOverlay) aboutOverlay.classList.remove("show"); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape") aboutOverlay?.classList.remove("show"); });

/* ---- Kontrol lain ---- */
$("zoom-in").addEventListener("click", () => map.zoomIn());
$("zoom-out").addEventListener("click", () => map.zoomOut());
$("fs-btn").addEventListener("click", () => {
  $("stage").classList.toggle("immersive");
  if (!document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => {});
  else document.exitFullscreen?.();
  setTimeout(() => map.invalidateSize(), 60);
});
$("zones-btn").addEventListener("click", () => setZones(!zonesOn));
$("fishzone-btn").addEventListener("click", () => setZonaIkan(!zonaOn));
$("spesies-select").addEventListener("change", (e) => {
  zonaSpesies = e.target.value; gambarZona(); perbaruiIkonSpesies();
});
/* Kartunya tertutup bawaan, dibuka dengan klik ikonnya. Diminta pemilik supaya
   tampilannya tidak ramai, jadi rinciannya ada tapi tidak memakan tempat. */
$("spesies-info")?.addEventListener("click", () => {
  const k = $("spesies-kartu"), b = $("spesies-info");
  if (!k) return;
  k.hidden = !k.hidden;
  b.setAttribute("aria-expanded", String(!k.hidden));
});
$("share-btn").addEventListener("click", async () => {
  try { if (navigator.share) await navigator.share({ title: "Kertas Fenomena", url: location.href }); else { await navigator.clipboard.writeText(location.href); toast("Link disalin"); } } catch (_) {}
});
/* aksi opsional, dipasang 13 Oktober 2026 untuk tawaran muat ulang dari
   intaiCirrus(). Toast bertawaran bisa diketuk dan hidup 12 detik, sebab 1,8
   detik tidak cukup untuk disadari lalu diklik. Yang tanpa aksi tidak berubah,
   tetap 1,8 detik dan tetap tembus klik, lihat .toast di CSS yang memakai
   pointer-events none. */
let toastTimer = null;
function toast(m, aksi) {
  const t = $("toast"); if (!t) return;
  t.textContent = m; t.classList.add("show");
  t.classList.toggle("tawar", !!aksi);
  t.onclick = aksi || null;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), aksi ? 12000 : 1800);
}
$("ctrl-toggle").addEventListener("click", (e) => e.currentTarget.parentElement.classList.toggle("ctrl-open"));
$("param-toggle").addEventListener("click", (e) => e.currentTarget.parentElement.classList.toggle("param-open"));

// Sembunyikan/tampilkan panel kiri (Parameter + Kedalaman + Indeks Iklim). Brand
// sengaja TETAP terlihat, jadi identitas, tombol Tentang, dan panah pindah app
// tak ikut hilang.
function togglePanels() {
  const col = document.querySelector("#ui .col:not(.items-end)");
  const btn = $("panel-toggle");
  if (!col || !btn) return;
  const tutup = col.classList.toggle("panels-hidden");
  const ic = btn.querySelector(".material-symbols-outlined");
  if (ic) ic.textContent = tutup ? "chevron_right" : "chevron_left";
  const label = tutup ? "Tampilkan panel" : "Sembunyikan panel";
  btn.setAttribute("aria-label", label);
  btn.title = label;
}
$("panel-toggle").addEventListener("click", togglePanels);
$("data-fresh").addEventListener("click", () => $("data-fresh").classList.toggle("open"));

/* ---- Init ---- */
/* ---- Ringkasan awam otomatis: terjemahkan kondisi ENSO/IOD -> kalimat + dampak Indonesia ---- */
function ensoStrength(oni) {
  const a = Math.abs(oni);
  if (a < 0.5) return ""; if (a < 1.0) return "lemah"; if (a < 1.5) return "sedang";
  if (a < 2.0) return "kuat"; return "sangat kuat";
}
/* STATUS ENSO KOSONG BUKAN BERARTI NETRAL.

   Dilaporkan pemilik, ringkasannya berbunyi ENSO netral padahal anomali
   Nino 3.4 di berkas yang sama +3,25. Sebabnya baris ini dulu berbunyi
   `state.enso.status || "Netral"`, jadi data yang TIDAK ADA diterjemahkan
   jadi pernyataan bahwa keadaannya netral. Itu dua hal yang sangat berbeda,
   dan yang kedua menyesatkan.

   Status resmi datang dari ONI CPC, rata rata tiga bulan anomali Nino 3.4,
   dan dia memang bisa kosong kalau kiriman hari itu belum lengkap. Kalau
   kosong, statusnya DIHITUNG dari anomali Nino 3.4 yang sedang berjalan
   dengan ambang yang sama, dan dasarnya disebutkan terang terangan di
   ringkasannya. Kalau Nino 3.4 pun tidak ada, barulah mengaku belum ada
   data, bukan mengaku netral. */
function laySummary() {
  let es = state.enso.status;
  let oni = state.enso.oni_latest ? state.enso.oni_latest.anom : null;
  let dasar = "";
  if (!es) {
    const reg = state.enso.regions || {};
    const n34 = reg.nino34 ? reg.nino34.now : null;
    const amb = state.enso_thresh || 0.5;
    if (n34 != null) {
      es = n34 >= amb ? "El Nino" : n34 <= -amb ? "La Nina" : "Netral";
      oni = n34;
      dasar = "Dibaca dari anomali Nino 3.4 yang sedang berjalan, ONI resmi belum masuk.";
    }
  }
  const is = state.iod.status || "Netral";                          // IOD Positif / IOD Negatif / Netral
  const strg = oni != null ? ensoStrength(oni) : "";
  const ensoLabel = !es ? "ENSO belum ada data"
    : es === "Netral" ? "ENSO netral" : `${es}${strg ? " " + strg : ""}`;
  let dampak;
  if (!es) dampak = "Status ENSO belum bisa dibaca, data indeksnya belum masuk.";
  else if (es.indexOf("El Nino") >= 0) dampak = "Indonesia cenderung lebih kering dari biasanya (hujan di bawah normal); waspada kekeringan dan kebakaran lahan.";
  else if (es.indexOf("La Nina") >= 0) dampak = "Indonesia cenderung lebih basah dari biasanya (hujan di atas normal); waspada banjir dan longsor.";
  else dampak = "Pola hujan Indonesia cenderung mendekati normal.";
  if (is.indexOf("Positif") >= 0) dampak += " IOD positif memperkuat kecenderungan kering, terutama Indonesia bagian barat.";
  else if (is.indexOf("Negatif") >= 0) dampak += " IOD negatif menambah peluang hujan, terutama Indonesia bagian barat.";
  if (dasar) dampak += " " + dasar;
  return { ensoLabel, es: es || "", is, dampak };
}
function renderBrief() {
  if (!state || !state.enso || !state.iod) return;
  const s = laySummary();
  const iodLabel = s.is === "Netral" ? "IOD Netral" : s.is;
  $("brief-chips").innerHTML =
    `<span class="chip ${statusChip(s.es)}">${s.ensoLabel}</span>` +
    `<span class="chip ${statusChip(s.is)}">${iodLabel}</span>`;
  $("brief-text").textContent = s.dampak + " Ini kecenderungan umum, bukan kepastian.";
  $("climate-brief").hidden = false;
}
$("brief-close").addEventListener("click", () => { $("climate-brief").hidden = true; });

/* PATOKANNYA UMUR, BUKAN CUMA ADA ATAU TIDAK. Keadaan yang sebenarnya terjadi
   bukan berkasnya hilang, melainkan server tetap menjawab 200 sambil
   menyajikan manifes berhari hari lalu.
   1. Galat BUKAN 404 tidak pernah ditutupi cadangan. 500 atau JSON rusak itu
      kerusakan sungguhan, dan menyembunyikannya membuat ia tak pernah ketahuan.
   2. Yang dekat sehat DAN mendarat dalam 24 jam, selesai. Cadangan tidak
      disentuh, nol permintaan tambahan.
   3. Baru kalau yang dekat hilang atau basi, cadangan ditanya.
   4. Cadangan dipakai HANYA kalau benar benar lebih segar, dan "lebih segar"
      itu ada ukurannya, lihat AMBANG_PINDAH_MS. */

/* SELISIH MINIMAL UNTUK PINDAH KE CADANGAN. 13 Oktober 2026.

   Dulu cukup lebih muda sedetik, dan itu membuat situs pindah ke cadangan
   demi data yang cuma sejam lebih segar. Kalau selisihnya tipis, lebih baik
   tetap di cirrus, sebab chip cirrus plus titik merah itu pesan yang benar,
   yaitu kiriman ITERA yang terlambat. Pindah ke cadangan yang sama basinya
   cuma menyamarkan itu. Angkanya sama dengan Atmosight dan Smokewatch.

   umurDekat bisa Infinity, yaitu manifes dekat 404 atau jaringannya mati.
   Infinity tetap kalah berapa pun ambangnya, jadi cadangan tetap menolong
   di keadaan itu. */
const AMBANG_PINDAH_MS = 6 * 60 * 60 * 1000;
/* SATU PENGULANGAN kalau yang gugur itu jaringannya, bukan jawaban server.
   Dipasang 13 Oktober 2026, sama dengan dua app lain. Tanpa ini satu
   permintaan yang gagal, misalnya sambungan direset hostingan waktu dia
   sedang sibuk, sudah cukup untuk menurunkan seluruh halaman ke cadangan
   sampai orangnya menekan F5 sendiri. Jawaban HTTP apa pun TIDAK diulang,
   404 dan 500 itu bukan soal jaringan.

   kepala = true meminta HEAD saja, header tanpa badan, dipakai intaiCirrus(). */
async function fetchUlang(url, opt) {
  try { return await fetch(url, opt); }
  catch (e) {
    if (!(e instanceof TypeError)) throw e;
    await new Promise((r) => setTimeout(r, 400));
    return fetch(url, opt);
  }
}
async function cobaManifes(base, kepala) {
  const opt = { cache: "no-store" };
  if (kepala) opt.method = "HEAD";
  try { return await fetchUlang(base + MANIFES, opt); }
  catch (e) { return null; }
}
function umurManifes(res) {
  const lm = res && res.ok && res.headers.get("last-modified");
  const ms = lm ? Date.parse(lm) : NaN;
  return isFinite(ms) ? Date.now() - ms : Infinity;
}
function pakaiSumber(base) {
  DATA_BASE = base;
  SUMBER_CADANGAN = base !== DATA_DEKAT;
  document.documentElement.dataset.sumber = SUMBER_CADANGAN ? "cadangan" : "dekat";
  console.info("[data] sumber " + (SUMBER_CADANGAN ? "CADANGAN" : "LOKAL") + ", " + base);
  tandaiSumber();
}

/* Chip sumber dan warna titiknya. Kuning berarti situs sedang berdiri di atas
   cadangan, dan itu keadaan yang WAJIB kelihatan. Hijau akan berbohong, sebab
   datanya memang segar tapi bukan dari tempat yang seharusnya. */
function tandaiSumber() {
  const el = $("fresh-src-text"); if (!el) return;
  /* Keadaan KETIGA sejak 13 Oktober 2026, "cirrus siap". Kita masih memakai
     data cadangan, tapi kiriman cirrus sudah mendarat dan tinggal dimuat
     ulang. Chipnya jadi tombol, sebab toast cuma lewat sekejap sedangkan
     chip ini tinggal di bilah bawah. Lihat intaiCirrus(). */
  el.textContent = cirrusSiap ? "cirrus siap" : SUMBER_CADANGAN ? "GitAction" : "cirrus";
  const wadah = $("fresh-src");
  if (wadah) {
    if (cirrusSiap) {
      wadah.title = "Kiriman baru dari server cirrus sudah mendarat. Klik untuk memuat ulang halaman.";
      wadah.style.cursor = "pointer";
      wadah.onclick = () => location.reload();
    } else {
      wadah.title = SUMBER_CADANGAN
        ? "Kiriman server cirrus belum masuk lebih dari 24 jam, jadi situs memakai cadangan yang dimasak GitHub Actions"
        : "Data dari server cirrus, lewat hostingan ini sendiri";
    }
  }
  const badge = $("data-fresh");
  if (badge) {
    badge.dataset.sumber = SUMBER_CADANGAN ? "cadangan" : "cirrus";
    /* Patokan segarnya KAPAN BERKAS MENDARAT di sumber itu, bukan kapan model
       di-run. Sama dengan dua app lain. */
    const ms = manifesMendarat ? Date.parse(manifesMendarat) : NaN;
    const segar = isFinite(ms) && Date.now() - ms <= SEGAR_MAKS_MS;
    badge.dataset.segar = segar ? "ya" : "tidak";
  }
}
/* INTAI CIRRUS SELAGI BERDIRI DI CADANGAN. 13 Oktober 2026.

   Sumber dipilih SEKALI, waktu halaman dibuka. Akibatnya tab yang dibuka
   selagi folder cirrus belum ditukar akan terpaku di cadangan sepanjang hari
   walau kiriman barunya mendarat sepuluh menit kemudian. Jadi selagi kita di
   cadangan, climate.json cirrus diketuk tiap lima menit dengan HEAD, nol bita
   badan. Begitu dia sehat dan umurnya di bawah 24 jam, muat ulang DITAWARKAN,
   bukan dikerjakan sendiri.

   Ambangnya SENGAJA sama dengan aturan nomor 2 di ambilManifes, yaitu segar
   di bawah 24 jam, supaya muat ulang yang ditawarkan pasti betul berpindah ke
   cirrus. TIDAK mengetuk selagi tabnya tersembunyi, dan BERHENTI sesudah
   menawarkan sekali. Penjelasan panjangnya di atmosight/app.js. */
const INTAI_MS = 5 * 60 * 1000;
let intaiTimer = null;
function intaiCirrus() {
  if (!SUMBER_CADANGAN || intaiTimer) return;
  intaiTimer = setInterval(async () => {
    if (document.hidden) return;
    const r = await cobaManifes(DATA_DEKAT, true);
    if (!r || !r.ok || umurManifes(r) > SEGAR_MAKS_MS) return;
    clearInterval(intaiTimer);
    intaiTimer = null;
    cirrusSiap = true;
    tandaiSumber();
    toast("Kiriman cirrus sudah masuk, ketuk untuk memuat ulang", () => location.reload());
  }, INTAI_MS);
}

async function ambilManifes() {
  /* manifesMendarat DIISI DULU, baru pakaiSumber. Urutannya penting, sebab
     pakaiSumber memanggil tandaiSumber yang membaca variabel itu untuk
     menentukan warna titik segar. Dibalik, titiknya selalu merah walau
     datanya baru terbit tujuh jam lalu. Sempat terjadi. */
  const pakai = (base, res) => {
    manifesMendarat = res.headers.get("last-modified");
    pakaiSumber(base);
    return res;
  };
  const dekat = await cobaManifes(DATA_DEKAT);
  if (dekat && !dekat.ok && dekat.status !== 404) { pakaiSumber(DATA_DEKAT); return dekat; }
  const dekatBaik = !!(dekat && dekat.ok);
  const umurDekat = dekatBaik ? umurManifes(dekat) : Infinity;
  if (dekatBaik && umurDekat <= SEGAR_MAKS_MS) return pakai(DATA_DEKAT, dekat);
  const jauh = await cobaManifes(DATA_CADANGAN);
  if (jauh && jauh.ok && umurManifes(jauh) + AMBANG_PINDAH_MS < umurDekat) {
    return pakai(DATA_CADANGAN, jauh);
  }
  if (dekatBaik) return pakai(DATA_DEKAT, dekat);
  return null;
}

let zonaDariCadanganDiberitahu = false;
/* Klorofil dan zona ikan lahir di pipeline GitHub Actions lebih dulu. Selama cirrus masih
   mengirim climate.json versi lama, dua kunci itu tidak ada di sana, dan karena pemilihan
   sumber terjadi SEKALI untuk seluruh folder berdasarkan umur climate.json, cadangan yang
   sudah memuatnya tidak akan pernah dilirik. Fiturnya gelap tanpa sebab yang kelihatan.
   Persis yang pernah terjadi pada AUSMI di Atmosight.

   Jadi khusus dua lapisan ini, kalau yang dekat TIDAK PUNYA kuncinya, cadangan ditanya.
   TIDAK berlaku sebaliknya. Begitu cirrus mengirim climate.json yang sudah lengkap, fungsi
   ini langsung berhenti bekerja dengan sendirinya dan semua kembali satu sumber. */
async function lengkapiZonaIkan() {
  if (!state || !state.layers) return;
  if (state.layers.zona && state.layers.chl) return;
  if (DATA_BASE === DATA_CADANGAN) return;          // sudah di cadangan, tak ada tempat lain
  try {
    const r = await fetch(DATA_CADANGAN + "fishzone.json", { cache: "no-store" });
    if (!r.ok) return;
    const fz = await r.json();
    ["chl", "zona"].forEach((k) => {
      if (!state.layers[k] && fz[k]) { state.layers[k] = fz[k]; BASIS_LAPIS[k] = DATA_CADANGAN; }
    });
  } catch (e) { /* cadangan tidak ada juga, lapisannya diam saja */ }
}

renderLegend("sst");
ambilManifes().then((res) => {
  if (!res) throw new Error("manifes tidak ditemukan di sumber mana pun");
  if (!res.ok) throw new Error("climate.json HTTP " + res.status);
  return res.json();
}).then(async (doc) => {
  state = doc;
  await lengkapiZonaIkan();   // chl + zona dari cadangan kalau cirrus belum mengirimnya
  const d = state.domain;
  dataBounds = L.latLngBounds([d.latS, d.lonW], [d.latN, d.lonE]);
  // Darat = basemap OSM (dipasang di atas, lapisan "basemap"); data laut transparan tepat di pantai.
  /* LABEL MODEL ARUS TIDAK LAGI DIAMBIL DARI MANIFES, 22 Oktober 2026.

     Nama model di tiga app disamakan polanya jadi "Lembaga Model -
     resolusi", dan manifes kertas-fenomena menulis "CMEMS (model laut)"
     yang tidak mengikuti pola itu. Menyetelnya di manifes berarti menyentuh
     pipeline backend cuma untuk urusan tampilan, dan pemilik memang minta
     yang diubah tampilannya saja.

     Jadi labelnya dipatok di markup. KALAU SUATU SAAT MODEL ARUSNYA DIGANTI
     di backend, baris di index.html itu WAJIB ikut diubah, sebab dia tidak
     lagi mengikuti manifes dan tidak akan memberi tahu kalau mulai bohong. */
  document.querySelector('.layer-btn[data-layer="current"]').classList.toggle("disabled", !(state.currents && state.currents.frames && state.currents.frames.length));
  document.querySelector('.layer-btn[data-layer="sal"]').classList.toggle("disabled", !(state.layers.sal && state.layers.sal.frames && state.layers.sal.frames.length));
  document.querySelector('.layer-btn[data-layer="chl"]').classList.toggle("disabled", !(state.layers.chl && state.layers.chl.frames && state.layers.chl.frames.length));
  $("fishzone-btn").disabled = !spesiesList().length;
  isiSpesies();
  setLayer("anom");  // mulai di Anomali SST; panel indeks dibangun saat pilih dari dropdown
  renderBrief();     // ringkasan awam kondisi iklim kini
  frameRegion();
  map.on("resize", frameRegion);
  if (state.run) { const w = toWIB(state.run); $("fresh-text").textContent = `Update: ${String(w.getUTCHours()).padStart(2, "0")}:00 WIB, ${w.getUTCDate()} ${MONTHS[w.getUTCMonth()]}`; }
  $("loading").style.display = "none";
  intaiCirrus();     // kalau kita di cadangan, tunggu cirrus mendarat
}).catch((err) => { hideSkeleton(); $("loading").style.display = "block"; $("loading").textContent = "Gagal memuat data: " + err; console.error(err); });

// Seksi bilah bawah HP. `sel` = pemilih tombol ASLI yang diwakili.
const LB_SEKSI = [
  { judul: "Parameter", sel: ".layer-btn[data-layer]" },
  // Enam indeks iklim. Memilih salah satu masuk mode Indeks dan membuka
  // sidebar, jadi bilahnya langsung ditutup supaya panelnya kelihatan.
  { judul: "Indeks Iklim", sel: ".index-opt[data-ix]", tutup: true },
  { judul: "Penanda", sel: "#zones-btn, #fishzone-btn" },
];
/* Kotak keterangan mengambang yang dikumpulkan ke tumpukan kiri bawah waktu
   layarnya sempit. SENGAJA TETAP KOSONG.

   Kartu Kondisi Iklim sempat dimasukkan ke sini dan hasilnya halaman
   MEMBEKU. susunKeterangan() menentukan sebuah kotak sedang tampil dari
   kelas "show" atau "open", atau dari induknya yang bukan tumpukan. Kartu
   itu munculnya dengan mencabut atribut hidden dan tidak punya kelas apa
   pun, jadi begitu dipindah ke tumpukan ia terbaca tidak tampil lagi dan
   dipindah balik, lalu terbaca tampil, lalu dipindah masuk. MutationObserver
   di bawah memantau atribut kelas, jadi tiap pemindahan memanggil dirinya
   sendiri dan putarannya tidak pernah berhenti.

   Letaknya di HP dibereskan dengan CSS saja, lihat .brief-card di blok
   LAYAR HP. */
const KET_SUMBER = [];

/* ==================================================================
   TATA LETAK HP: bilah bawah, chip parameter, tumpukan keterangan.

   Versi UMUM, dipakai bersama Kertas Cuaca, Kertas Fenomena, dan Kertas
   Emisi. Yang beda antar aplikasi cuma daftar seksi di LB_SEKSI dan daftar
   kotak keterangan di KET_SUMBER, keduanya di atas.

   Prinsip yang dipegang: bilah bawah TIDAK punya tombol sendiri. Isinya
   dibangun dari tombol yang SUDAH ADA di DOM, dan kliknya diteruskan ke
   tombol aslinya. Jadi tak ada dua tempat yang harus disamakan tiap kali
   ada parameter baru, dan status aktif/redup selalu ikut yang asli.
   Penyelarasannya pakai MutationObserver, bukan memanggil ulang dari
   belasan tempat, supaya tak ada jalur yang kelewat.
   ================================================================== */
const HP = () => window.matchMedia("(max-width: 640px)").matches;
const _q = (id) => document.getElementById(id);

function _ikonDari(btn) {
  const i = btn.querySelector(".material-symbols-outlined");
  return i ? i.textContent.trim() : "";
}
function _labelDari(btn) {
  // Urutan: .lb-txt, lalu TEKS TOMBOL ITU SENDIRI, baru data-tip.
  // data-tip sering berisi keterangan panjang ("Daya tampung PM2,5",
  // "Convective Available Potential Energy") yang tak muat di tombol selebar
  // sepertiga layar. Teks tombolnya sendiri sudah ringkas ("PM2.5", "CAPE").
  // Ikon dikeluarkan dulu, kalau tidak nama ligature Material ikut terbaca.
  const t = btn.querySelector(".lb-txt")?.textContent.trim();
  if (t) return t;
  const salin = btn.cloneNode(true);
  salin.querySelectorAll(".material-symbols-outlined").forEach((e) => e.remove());
  const teks = salin.textContent.replace(/\s+/g, " ").trim();
  if (teks) return teks;
  return btn.dataset.tip || btn.getAttribute("aria-label") || "";
}

function bangunLowbar() {
  const body = _q("lowbar-body");
  if (!body) return;
  body.innerHTML = "";
  for (const sec of LB_SEKSI) {
    const asli = [...document.querySelectorAll(sec.sel)];
    if (!asli.length) continue;
    const tiruan = asli.map((src) => {
      const b = document.createElement("button");
      b.type = "button";
      const ik = _ikonDari(src);
      b.innerHTML = (ik ? `<span class="material-symbols-outlined">${ik}</span>` : "")
                  + _labelDari(src);
      b.addEventListener("click", () => {
        if (src.classList.contains("disabled")) return;
        src.click();
        if (sec.tutup) setLowbar(false);   // seksi yang sekali pilih langsung tutup
      });
      return b;
    });
    // Status awal + ikut berubah otomatis kalau kelas tombol asli berubah.
    asli.forEach((src, i) => {
      const cermin = () => {
        tiruan[i].className = "lb-btn"
          + (src.classList.contains("active") ? " active" : "")
          + (src.classList.contains("disabled") ? " disabled" : "");
      };
      cermin();
      new MutationObserver(cermin).observe(src, { attributes: true, attributeFilter: ["class"] });
    });
    const wrap = document.createElement("div");
    wrap.className = "lb-sec";
    wrap.innerHTML = `<div class="lb-head">${sec.judul}</div><div class="lb-rule"></div>`;
    const box = document.createElement("div");
    box.className = "lb-items";
    tiruan.forEach((b) => box.appendChild(b));
    wrap.appendChild(box);
    body.appendChild(wrap);
  }
}

function setLowbar(buka) {
  const lb = _q("lowbar"), h = _q("lowbar-handle"), st = _q("stage");
  if (!lb || !h) return;
  lb.classList.toggle("open", buka);
  h.classList.toggle("open", buka);
  lb.setAttribute("aria-hidden", String(!buka));
  st && st.classList.toggle("lowbar-open", buka);
  // Peta berubah tinggi (jadi 4:3), Leaflet harus diberi tahu.
  setTimeout(() => { try { map.invalidateSize({ animate: false }); } catch (e) {} }, 300);
}

// Chip nama parameter aktif di tengah atas.
/* Badge parameter aktif, di bawah badge Last update.
   Dulu chip mengambang yang CUMA ada di HP. Dipindah dan dihidupkan di
   semua ukuran layar 19 Oktober 2026 atas permintaan pemilik, sekalian
   supaya nama parameter punya satu rumah, bukan dua tempat berbeda
   tergantung lebar layar. Sama persis dengan Atmosight dan Smokewatch. */
function isiParBadge(src) {
  const ik = _q("par-badge-ico"), tx = _q("par-badge-text");
  const ikon = src.querySelector(".material-symbols-outlined");
  if (ik) ik.textContent = ikon ? ikon.textContent.trim() : "tune";
  const lbl = src.querySelector(".lb-txt");
  if (tx) {
    // innerHTML untuk yang punya .lb-txt, sebab nama polutan membawa tulisan
    // bawah seperti SO<sub>2</sub> yang akan jadi "SO2" kalau dipaksa teks.
    if (lbl) tx.innerHTML = "Parameter : " + lbl.innerHTML.trim();
    else tx.textContent = "Parameter : " + src.textContent.trim();
  }
}

function updateParChip() {
  const el = _q("par-badge");
  if (!el) return;
  const src = document.querySelector(".layer-btn.active");
  if (!src) { el.hidden = true; return; }
  el.hidden = false;
  isiParBadge(src);
}

/* NAMA DI BADGE IKUT KURSOR selagi orang memilih di panel parameter, lalu
   kembali ke yang sedang tampil begitu kursornya keluar. Diminta pemilik 19
   Okt sore. Gunanya, nama parameter sering lebih panjang daripada yang muat
   di tombolnya, jadi menyorotnya sudah cukup untuk tahu itu apa tanpa harus
   mengkliknya dulu.

   PENGUNCIANNYA TIDAK PERLU KODE TAMBAHAN. Begitu orang benar benar memilih,
   setActiveLayer memanggil updateParChip dan badge-nya terisi dari layer
   yang aktif, jadi sorotan berikutnya cuma menimpa sementara lalu kembali ke
   pilihan itu.

   Dipasang di document dengan penyaringan, bukan di tiap tombol, sebab
   tombolnya tersebar di lebih dari satu wadah. Pemulihannya menunggu kursor
   betul betul keluar dari semua tombol, kalau tidak badge-nya berkedip tiap
   kali kursor melintas dari satu tombol ke tetangganya.

   HANYA DI ALAT BERTETIKUS. Di layar sentuh mouseover ikut terpicu oleh
   ketukan, dan itu membuat badge-nya berganti sekejap sebelum pilihannya
   diterapkan. */
if (window.matchMedia("(hover: hover)").matches) {
  const sorot = (e) => {
    const b = e.target.closest && e.target.closest(".layer-btn[data-layer]");
    if (!b || b.classList.contains("disabled")) return b;
    const el = _q("par-badge");
    if (el && !el.hidden) isiParBadge(b);
    return b;
  };
  document.addEventListener("mouseover", sorot);
  document.addEventListener("mouseout", (e) => {
    if (!e.target.closest || !e.target.closest(".layer-btn[data-layer]")) return;
    const ke = e.relatedTarget && e.relatedTarget.closest
      && e.relatedTarget.closest(".layer-btn[data-layer]");
    if (!ke) updateParChip();
  });
}

// Keterangan dikumpulkan ke kiri bawah. Elemen ASLINYA yang dipindah, bukan
// disalin, supaya isinya tetap ikut diperbarui oleh kode yang sudah ada.
const _ketAsal = new Map();
function susunKeterangan() {
  const stack = _q("ket-stack"), body = _q("ket-body");
  if (!stack || !body) return;
  if (!HP()) {                       // desktop: kembalikan ke tempat semula
    for (const [id] of KET_SUMBER) {
      const el = _q(id), asal = _ketAsal.get(id);
      if (el && asal && el.parentElement === body) { el.classList.remove("di-ket"); asal.appendChild(el); }
    }
    stack.hidden = true;
    return;
  }
  let ada = 0;
  for (const [id, judul] of KET_SUMBER) {
    const el = _q(id);
    if (!el) continue;
    if (!_ketAsal.has(id)) _ketAsal.set(id, el.parentElement);
    const tampil = el.classList.contains("show") || el.classList.contains("open")
                || (el.parentElement !== body && getComputedStyle(el).display !== "none");
    if (tampil) {
      if (el.parentElement !== body) {
        el.classList.add("di-ket");
        const t = document.createElement("div");
        t.className = "ket-judul"; t.textContent = judul.toUpperCase();
        body.appendChild(t); body.appendChild(el);
      }
      ada++;
    } else if (el.parentElement === body) {
      el.classList.remove("di-ket");
      if (el.previousElementSibling?.classList.contains("ket-judul")) el.previousElementSibling.remove();
      _ketAsal.get(id)?.appendChild(el);
    }
  }
  stack.hidden = ada === 0;
}

function setupHP() {
  bangunLowbar();
  updateParChip();
  _q("lowbar-handle")?.addEventListener("click", () => setLowbar(true));
  _q("lowbar")?.addEventListener("click", (e) => {
    if (e.target === _q("lowbar") || e.target.classList.contains("lowbar-grip")) setLowbar(false);
  });
  _q("ket-toggle")?.addEventListener("click", () => _q("ket-stack").classList.toggle("ciut"));
  /* Badge kesegaran pindah tempat ikut lebar layar. Di layar lebar dia di blok
     status, tepat di bawah identitas. Di HP blok itu ikut dibuang bersama rel
     kiri, jadi badge-nya dikembalikan ke atas legenda, tempat yang memang
     sudah disiapkan aturan HP lama. Pola dan alasannya sama persis dengan
     placeFreshBadge() di Atmosight dan Smokewatch. */
  const taruhBadge = () => {
    const badge = _q("data-fresh");
    if (!badge) return;
    const tuan = document.querySelector(HP() ? ".legend-col" : ".status");
    if (tuan && badge.parentElement !== tuan) tuan.insertBefore(badge, tuan.firstChild);
  };
  taruhBadge();
  window.addEventListener("resize", taruhBadge);
  window.addEventListener("resize", () => { updateParChip(); susunKeterangan(); });
  // Parameter aktif & keterangan bisa berubah dari mana saja; pantau saja.
  new MutationObserver(() => { updateParChip(); susunKeterangan(); })
    .observe(document.body, { attributes: true, subtree: true, attributeFilter: ["class", "style"] });
  susunKeterangan();
}

// Pemicu. Bilah dibangun begitu DOM siap; status aktif/redup yang berubah
// belakangan (saat katalog dimuat) sudah ditangani MutationObserver.
if (document.readyState === "loading")
  document.addEventListener("DOMContentLoaded", setupHP);
else setupHP();

/* Service worker. Menyimpan CANGKANG app, bukan datanya. Data laut tetap
   selalu dari jaringan, sebab yang disajikan di sini keadaan hari ini dan
   menyajikan salinan kemarin diam diam itu lebih buruk daripada kosong.
   VERSION di sw.js dicap otomatis waktu dipasang, lihat
   deploy/pasang-di-hostingan.sh. */
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () =>
    navigator.serviceWorker.register("sw.js").catch((e) => console.warn("SW gagal:", e)));
}
