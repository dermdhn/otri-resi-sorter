// Parser label resi (format Telerik Reporting: SPX / J&T / SiCepat).
// Bekerja di browser maupun Node: hanya butuh objek dokumen pdf.js.

const NUM_RE = /^\d{1,3}$/;

/** Deteksi ekspedisi dari nomor resi. */
export function detectCourier(resi, pageText = '') {
  if (!resi) {
    if (/SPXID/i.test(pageText)) return 'SPX';
    return 'LAINNYA';
  }
  const r = resi.toUpperCase();
  if (r.startsWith('SPX')) return 'SPX';
  if (/^J[A-Z]\d{8,}$/.test(r)) return 'J&T';
  if (/^00\d{10}$/.test(r) || /^\d{12}$/.test(r)) return 'SiCepat';
  return 'LAINNYA';
}

/** Kelompokkan item teks pdf.js menjadi baris berdasarkan koordinat y. */
function toLines(items, tol = 2) {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const it of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - it.y) <= tol) last.items.push(it);
    else lines.push({ y: it.y, items: [it] });
  }
  for (const l of lines) {
    l.items.sort((a, b) => a.x - b.x);
    l.text = l.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim();
  }
  return lines;
}

const joinWords = (arr) => arr.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim();

/**
 * Ekstrak item teks dari satu halaman pdf.js.
 * Mengembalikan item dengan koordinat (x, y) dan urutan stream (idx).
 */
export async function extractPageItems(page) {
  const tc = await page.getTextContent();
  const vp = page.getViewport({ scale: 1 });
  const items = [];
  tc.items.forEach((it, idx) => {
    if (!it.str || !it.str.trim()) return;
    items.push({ str: it.str.trim(), x: it.transform[4], y: it.transform[5], h: it.height || 7, idx });
  });
  return { items, width: vp.width, height: vp.height };
}

/** Tentukan batas kolom tabel produk dari header (fallback: proporsi lebar halaman). */
function columnBounds(items, width, headerY) {
  const at = (s) => items.find((i) => i.str.toUpperCase() === s && Math.abs(i.y - headerY) < 3);
  const nama = at('NAMA');
  const rak = at('NO') && items.find((i) => i.str.toUpperCase() === 'NO' && Math.abs(i.y - headerY) < 3 && i.x > width * 0.3);
  const sku = at('SKU');
  const qty = at('QTY');
  const s = width / 283.465;
  const nameStart = nama ? nama.x - 3 : 18 * s;
  const rakStart = rak ? rak.x - 3 : 168 * s;
  const skuStart = sku ? Math.min(sku.x - 8, rakStart + 28 * s) : 200 * s;
  const qtyStart = qty ? qty.x - 6 : 250 * s;
  return { nameStart, rakStart, skuStart, qtyStart };
}

/**
 * Pecah item tabel menjadi baris produk.
 * Strategi utama: tiap baris diwakili angka di kolom "#". Setiap sel (nama, SKU, qty)
 * dirata-tengah vertikal terhadap barisnya, sehingga baris sel nama dibagi ke nomor
 * terdekat dengan batas tengah antar nomor yang diseimbangkan jumlah barisnya.
 */
function parseRows(tableItems, cols, isContinuation = false) {
  const leading = [];
  if (isContinuation) {
    // Potongan sel di atas baris bernomor pertama (sisa baris terakhir halaman sebelumnya),
    // dipisahkan oleh jarak vertikal yang lebih besar dari jarak antar baris teks biasa.
    const firstNum = tableItems.filter((i) => i.x < cols.nameStart && NUM_RE.test(i.str)).sort((a, b) => b.y - a.y)[0];
    if (firstNum) {
      const above = toLines(tableItems.filter((i) => i.x >= cols.nameStart && i.x < cols.rakStart && i.y > firstNum.y));
      const lh = (firstNum.h || 7) * 1.6;
      for (let k = above.length - 1; k > 0; k--) {
        if (above[k - 1].y - above[k].y > lh + 2) {
          const cutY = (above[k - 1].y + above[k].y) / 2;
          for (const it of tableItems) if (it.y > cutY) leading.push(it);
          tableItems = tableItems.filter((it) => it.y <= cutY);
          break;
        }
      }
    }
  }
  const lead = leading.length ? parseRows(leading, cols, false) : [];
  return [...lead, ...parseRowsCore(tableItems, cols)];
}

function parseRowsCore(tableItems, cols) {
  const numItems = tableItems.filter((i) => i.x < cols.nameStart && NUM_RE.test(i.str)).sort((a, b) => b.y - a.y);
  const nameItems = tableItems.filter((i) => i.x >= cols.nameStart && i.x < cols.rakStart);
  const skuItems = tableItems.filter((i) => i.x >= cols.skuStart && i.x < cols.qtyStart);
  const qtyItems = tableItems.filter((i) => i.x >= cols.qtyStart && /^\d+$/.test(i.str));

  if (!numItems.length) {
    // Tidak ada nomor baris (mis. potongan nama produk di halaman lanjutan)
    const name = joinWords(toLines(nameItems).flatMap((l) => l.items));
    const qty = qtyItems.length ? qtyItems.reduce((s, i) => s + +i.str, 0) : null;
    return name || qty != null ? [{ no: null, name, sku: joinWords(skuItems), qty, partial: true }] : [];
  }

  // Penugasan berbasis urutan stream (Telerik menulis sel per baris lalu nomor barisnya),
  // divalidasi secara geometris; jika tidak konsisten pakai penugasan geometris.
  const byStream = assignByStream(tableItems, numItems);
  const rows = numItems.map((n) => ({ no: +n.str, y: n.y, name: [], sku: [], qty: [] }));
  const ok = !globalThis.__FORCE_GEOM && byStream && validateAssignment(byStream, numItems, cols);
  const assignment = ok ? byStream : assignByGeometry(tableItems, numItems, cols);

  for (const it of tableItems) {
    const r = assignment.get(it);
    if (r == null) continue;
    const row = rows[r];
    if (it.x < cols.nameStart) continue;
    if (it.x < cols.rakStart) row.name.push(it);
    else if (it.x >= cols.skuStart && it.x < cols.qtyStart) row.sku.push(it);
    else if (it.x >= cols.qtyStart && /^\d+$/.test(it.str)) row.qty.push(it);
  }
  return rows.map((r) => ({
    no: r.no,
    name: joinWords(toLines(r.name).flatMap((l) => l.items)),
    sku: joinWords(toLines(r.sku).flatMap((l) => l.items)).replace(/\s+/g, ''),
    qty: r.qty.length ? r.qty.reduce((s, i) => s + +i.str, 0) : null,
  }));
}

function assignByStream(tableItems, numItems) {
  const numSet = new Set(numItems);
  const ordered = [...tableItems].sort((a, b) => a.idx - b.idx);
  const rowOfNum = new Map(numItems.map((n, i) => [n, i]));
  const map = new Map();
  let pending = [];
  for (const it of ordered) {
    if (numSet.has(it)) {
      const r = rowOfNum.get(it);
      for (const p of pending) map.set(p, r);
      map.set(it, r);
      pending = [];
    } else pending.push(it);
  }
  if (pending.length) return null; // sisa item setelah nomor terakhir → pola tidak cocok
  return map;
}

function validateAssignment(map, numItems, cols) {
  // Setiap baris: qty harus sejajar nomor, dan sel nama harus "mengapit" nomor baris.
  const groups = numItems.map(() => []);
  for (const [it, r] of map) groups[r].push(it);
  for (let r = 0; r < numItems.length; r++) {
    const n = numItems[r];
    const g = groups[r];
    const names = g.filter((i) => i.x >= cols.nameStart && i.x < cols.rakStart);
    const qtys = g.filter((i) => i.x >= cols.qtyStart);
    if (!names.length || qtys.length !== 1) return false;
    if (Math.abs(qtys[0].y - n.y) > 3) return false;
    const top = Math.max(...names.map((i) => i.y));
    const bot = Math.min(...names.map((i) => i.y));
    if (n.y > top + 6 || n.y < bot - 6) return false;
  }
  return true;
}

function assignByGeometry(tableItems, numItems, cols) {
  // Kelompokkan baris teks sel nama menjadi blok berurutan, lalu bagi ke nomor baris
  // sehingga titik tengah blok paling dekat dengan y nomor (pemrograman dinamis sederhana).
  const nameLines = toLines(tableItems.filter((i) => i.x >= cols.nameStart && i.x < cols.rakStart));
  const n = numItems.length, m = nameLines.length;
  const map = new Map();
  // dp[i][j] = biaya minimum menugaskan j baris pertama ke i nomor pertama
  const INF = 1e18;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(INF));
  const cut = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(-1));
  dp[0][0] = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = i; j <= m - (n - i); j++) {
      for (let k = i - 1; k < j; k++) {
        if (dp[i - 1][k] === INF) continue;
        const seg = nameLines.slice(k, j);
        // Nomor baris Telerik sedikit di atas titik tengah sel multi-baris
        const top = seg[0].y, bot = seg[seg.length - 1].y;
        const mid = (top + bot) / 2 + 0.2 * (top - bot);
        const c = dp[i - 1][k] + (mid - numItems[i - 1].y) ** 2;
        if (c < dp[i][j]) { dp[i][j] = c; cut[i][j] = k; }
      }
    }
  }
  let j = m;
  for (let i = n; i >= 1; i--) {
    const k = cut[i][j] < 0 ? Math.max(0, j - 1) : cut[i][j];
    for (let t = k; t < j; t++) for (const it of nameLines[t].items) map.set(it, i - 1);
    j = k;
  }
  // Kolom lain: nomor terdekat secara y
  const nearest = (y) => {
    let best = 0;
    numItems.forEach((nm, i) => { if (Math.abs(nm.y - y) < Math.abs(numItems[best].y - y)) best = i; });
    return best;
  };
  for (const it of tableItems) if (!map.has(it)) map.set(it, nearest(it.y));
  return map;
}

/**
 * Analisis satu halaman → info label atau penanda halaman lanjutan/kosong.
 */
export function analyzePage({ items, width, height }, prevCols = null) {
  const text = items.map((i) => i.str).join(' ');
  const lines = toLines(items);
  const findLine = (re) => lines.find((l) => re.test(l.text));

  const isLabel = /Kode\s+Pengambilan/i.test(text) || /Penerima\s*:/i.test(text);
  const result = {
    kind: items.length === 0 ? 'blank' : isLabel ? 'label' : 'continuation',
    resi: null, courier: null, service: null, orderNo: null, pickupCode: null,
    pickNo: null, totalQty: null, items: [], text,
  };

  // Nomor pick (batch picking gudang) tercetak di bagian bawah label, mis. PICK-000707158
  const pick = items.find((i) => /^PICK-\d+$/i.test(i.str)) || (text.match(/\bPICK-\d+\b/i) && { str: text.match(/\bPICK-\d+\b/i)[0] });
  if (pick) result.pickNo = pick.str.toUpperCase();

  // Resi: baris tepat di atas "Penerima"
  const penerimaIdx = lines.findIndex((l) => /^Penerima/i.test(l.text));
  if (penerimaIdx > 0) {
    for (let k = penerimaIdx - 1; k >= 0; k--) {
      const t = lines[k].text.replace(/\s/g, '');
      if (/^[A-Z0-9]{8,}$/i.test(t)) { result.resi = t; break; }
    }
  }
  if (!result.resi) {
    const m = text.match(/\b(SPXID\w+|J[A-Z]\d{9,}|00\d{10})\b/);
    if (m) result.resi = m[1];
  }
  if (result.kind === 'label') {
    result.courier = detectCourier(result.resi, text);
    const top = lines[0];
    if (top && /^[A-Z]{2,5}$/.test(top.text)) result.service = top.text;
    const kp = lines.findIndex((l) => /Kode\s+Pengambilan/i.test(l.text));
    if (kp >= 0 && lines[kp + 1]) result.pickupCode = lines[kp + 1].text.replace(/\s/g, '');
  }
  // No. Pesanan: teks pertama di kanan label "Pesanan" (baseline bisa sedikit berbeda)
  const pes = items.find((i) => /^Pesanan$/i.test(i.str) && items.some((j) => /^No$/i.test(j.str) && Math.abs(j.y - i.y) < 3 && j.x < i.x));
  if (pes) {
    const cand = items.filter((i) => i.x > pes.x && Math.abs(i.y - pes.y) < 5 && !/^:$/.test(i.str)).sort((a, b) => a.x - b.x)[0];
    if (cand) result.orderNo = cand.str.replace(/^:\s*/, '');
  }
  const tq = findLine(/Total\s+Qty/i);
  if (tq) {
    const m = tq.text.match(/Total\s+Qty\s*:?\s*(\d+)/i) || tq.text.match(/(\d+)\s*Total/i);
    if (m) result.totalQty = +m[1];
  }

  // Area tabel produk
  const header = items.find((i) => i.str === '#' && i.x < width * 0.15);
  const headerY = header ? header.y : null;
  const footerCandidates = items.filter((i) => /^PICK-|^Total$|^Tanggal$|^Pesan$/i.test(i.str));
  const footerY = footerCandidates.length ? Math.max(...footerCandidates.filter((i) => headerY == null || i.y < headerY).map((i) => i.y), -Infinity) : -Infinity;

  let cols = null;
  if (headerY != null) cols = columnBounds(items, width, headerY);
  else if (result.kind === 'continuation') cols = prevCols;

  if (cols && (headerY != null || result.kind === 'continuation')) {
    const topY = headerY != null ? headerY - 2 : Infinity;
    const tableItems = items.filter((i) => i.y < topY && i.y > footerY + 1 &&
      !/^(PICK-|Total|Qty:|Tanggal|Pesanan|Pesan)/i.test(i.str));
    // Di halaman lanjutan, buang teks yang jelas bukan tabel
    result.items = parseRows(tableItems, cols, result.kind === 'continuation');
  }
  result.cols = cols;
  return result;
}

/** Normalisasi nama produk untuk kunci pengelompokan. */
export function normName(s) {
  return (s || '')
    .replace(/\s+-\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}

export const isGift = (it) => /FREE\s*GIFT|\bHADIAH\b|\bBONUS\b/i.test(it.name) || /^FREEGIFT/i.test(it.sku || '');

/**
 * Proses seluruh dokumen pdf.js → daftar label (resi) dengan halaman-halamannya.
 * Halaman lanjutan / kosong SELALU ikut ke label sebelumnya (tidak dilewati).
 */
export async function parseDocument(pdf, fileIndex = 0, fileName = '', onProgress) {
  const labels = [];
  const orphans = [];
  let cur = null;
  let prevCols = null;
  for (let p = 1; p <= pdf.numPages; p++) {
    const page = await pdf.getPage(p);
    const data = await extractPageItems(page);
    const a = analyzePage(data, prevCols);
    page.cleanup?.();
    if (a.cols) prevCols = a.cols;
    const ref = { fileIndex, fileName, pageIndex: p - 1, kind: a.kind };

    if (a.kind === 'label') {
      cur = {
        id: `${fileIndex}-${p}`,
        fileIndex, fileName,
        firstPage: p,
        pages: [ref],
        resi: a.resi, courier: a.courier, service: a.service,
        orderNo: a.orderNo, pickupCode: a.pickupCode, pickNo: a.pickNo,
        totalQty: a.totalQty,
        items: a.items,
        warnings: [],
      };
      labels.push(cur);
    } else if (cur) {
      cur.pages.push(ref);
      if (a.kind === 'blank') cur.hasBlankPage = true;
      if (a.items.length) mergeContinuationItems(cur, a.items);
      // Footer "Total Qty" ada di halaman terakhir resi → utamakan yang paling akhir
      if (a.totalQty != null) cur.totalQty = a.totalQty;
      if (!cur.pickNo && a.pickNo) cur.pickNo = a.pickNo;
    } else {
      // Halaman tanpa resi di awal file: jangan dibuang, jadikan entri khusus untuk dicek manual
      cur = {
        id: `${fileIndex}-${p}`, fileIndex, fileName, firstPage: p, pages: [ref],
        resi: null, courier: 'LAINNYA', service: null, orderNo: null, pickupCode: null, pickNo: a.pickNo,
        totalQty: null, items: a.items, warnings: ['Halaman tanpa nomor resi di awal file'], orphan: true,
      };
      labels.push(cur);
      orphans.push(ref);
    }
    onProgress?.(p, pdf.numPages);
  }
  for (const l of labels) finalizeLabel(l);
  return { labels, orphans };
}

function mergeContinuationItems(label, items) {
  for (const it of items) {
    const last = label.items[label.items.length - 1];
    if (it.partial && last) {
      // Potongan sel dari baris terakhir yang terbelah halaman
      if (it.name) last.name = `${last.name} ${it.name}`.trim();
      if (it.sku) last.sku = `${last.sku || ''}${it.sku}`;
      if (last.qty == null && it.qty != null) last.qty = it.qty;
    } else {
      label.items.push({ ...it, partial: undefined });
    }
  }
}

function finalizeLabel(l) {
  l.items = l.items.filter((i) => i.name || i.qty != null);
  for (const it of l.items) {
    if (it.qty == null) it.qty = 1, l.warnings.push(`Qty item "${it.name}" tidak terbaca (dianggap 1)`);
    it.gift = isGift(it);
  }
  const sum = l.items.reduce((s, i) => s + i.qty, 0);
  if (!l.items.length && !l.orphan) l.warnings.push('Nama barang tidak terbaca');
  if (l.totalQty != null && sum !== l.totalQty) l.warnings.push(`Total Qty di label ${l.totalQty}, tetapi barang yang terbaca ${sum}`);
  if (l.totalQty == null) l.totalQty = sum;
  if (!l.resi && !l.orphan) l.warnings.push('Nomor resi tidak terbaca');
  if (l.hasBlankPage) l.warnings.push('Ada halaman lanjutan kosong (ikut disertakan)');
  if (l.pages.length > 1) l.continued = true;
}

/**
 * Bangun kunci grup & urutkan label.
 * Urutan: [ekspedisi] → nama barang utama → qty barang utama → (dengan/tanpa free gift).
 * Qty berbeda SELALU jadi grup sendiri (qty 1 tidak digabung dengan qty 2, 3, 4, ...).
 * opts.byCourier  : kelompokkan per ekspedisi lebih dulu
 * opts.ignoreGift : abaikan item FREE GIFT saat menentukan grup
 * opts.sortBy     : 'name' (A sampai Z), atau terbanyak dulu menurut 'pcs' (total pcs barang),
 *                   'qty' (qty per resi), 'resi' (jumlah resi). Nilai seri kembali ke urutan nama.
 */
export const COURIER_ORDER = ['SPX', 'J&T', 'SiCepat', 'LAINNYA'];

const SORT_VALUE = {
  name: () => 0,
  pcs: (g) => g.totalPcs,
  qty: (g) => g.mainQty || g.qty,
  resi: (g) => g.labels.length,
};

export function groupLabels(labels, opts = {}) {
  const { byCourier = true, ignoreGift = false, sortBy = 'name' } = opts;
  const sortValue = SORT_VALUE[sortBy] || SORT_VALUE.name;
  const rank = (c) => { const i = COURIER_ORDER.indexOf(c); return i < 0 ? 99 : i; };
  const groups = new Map();
  for (const l of labels) {
    let its = l.items.filter((i) => !(ignoreGift && i.gift));
    if (!its.length) its = l.items;
    // gabungkan item yang sama dalam satu resi
    const agg = new Map();
    for (const i of its) {
      const k = normName(i.name);
      const prev = agg.get(k);
      agg.set(k, { name: i.name.replace(/\s+-\s*$/, ''), qty: (prev ? prev.qty : 0) + i.qty, gift: i.gift });
    }
    const list = [...agg.entries()].sort((a, b) => (a[1].gift - b[1].gift) || a[0].localeCompare(b[0]));
    const mains = list.filter(([, v]) => !v.gift);
    const qty = list.reduce((s, [, v]) => s + v.qty, 0);
    const mainQty = mains.reduce((s, [, v]) => s + v.qty, 0);
    const sig = list.map(([k, v]) => `${k}×${v.qty}`).join(' + ') || '(TIDAK TERBACA)';
    const courier = byCourier ? l.courier : '';
    const key = `${courier}|${l.orphan ? 'ORPHAN' : sig}`;
    if (!groups.has(key)) {
      const main = mains[0] || list[0];
      groups.set(key, {
        key, courier, sig,
        mainName: main ? main[1].name : '(Nama barang tidak terbaca)',
        mainKey: main ? main[0] : '~~~',
        itemCount: list.length,
        mixed: mains.length > 1,
        hasGift: list.some(([, v]) => v.gift),
        items: list.map(([, v]) => v),
        qty, mainQty,
        unreadable: !list.length || !!l.orphan,
        orphan: !!l.orphan,
        labels: [],
      });
    }
    groups.get(key).labels.push(l);
  }
  const arr = [...groups.values()];
  // Total pcs satu barang mencakup semua qty dan pesanan campuran, supaya sama dengan tab Total barang
  const pcsKey = (courier, name) => `${byCourier ? courier : ''}|${normName(name)}`;
  const itemPcs = new Map();
  for (const l of labels) for (const i of l.items) {
    const k = pcsKey(l.courier, i.name);
    itemPcs.set(k, (itemPcs.get(k) || 0) + i.qty);
  }
  for (const g of arr) g.totalPcs = g.mixed ? g.mainQty * g.labels.length : itemPcs.get(pcsKey(g.courier, g.mainKey)) || 0;
  arr.sort((a, b) =>
    (byCourier ? rank(a.courier) - rank(b.courier) : 0) ||
    (a.unreadable - b.unreadable) ||
    (a.mixed - b.mixed) ||
    sortValue(b) - sortValue(a) ||
    a.mainKey.localeCompare(b.mainKey) ||
    a.mainQty - b.mainQty ||
    a.qty - b.qty ||
    a.itemCount - b.itemCount ||
    a.sig.localeCompare(b.sig));
  for (const g of arr) g.labels.sort((x, y) => x.fileIndex - y.fileIndex || x.firstPage - y.firstPage);
  return arr;
}

/** Rekap total barang (pcs) per nama produk untuk daftar ambil barang. */
export function productSummary(labels) {
  const m = new Map();
  for (const l of labels) for (const i of l.items) {
    const k = normName(i.name);
    const e = m.get(k) || { name: i.name.replace(/\s+-\s*$/, ''), sku: i.sku, gift: i.gift, pcs: 0, resi: 0 };
    e.pcs += i.qty; e.resi += 1; m.set(k, e);
  }
  return [...m.values()].sort((a, b) => a.gift - b.gift || b.pcs - a.pcs || a.name.localeCompare(b.name));
}
