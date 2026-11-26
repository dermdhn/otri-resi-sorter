/* global pdfjsLib, PDFLib */
(function () {
  'use strict';

  // ---------- Setup pdf.js worker (diambil dari script inline agar bisa dibuka offline via file://)
  try {
    const src = document.getElementById('pdfWorkerSrc').textContent;
    const url = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
    pdfjsLib.GlobalWorkerOptions.workerSrc = url;
  } catch (e) {
    console.warn('Worker pdf.js gagal dibuat, memakai main thread', e);
  }

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COURIER_CLASS = { SPX: 'SPX', 'J&T': 'JNT', SiCepat: 'SiCepat', LAINNYA: 'LAINNYA' };
  const COURIER_LABEL = { SPX: 'SPX', 'J&T': 'J&T', SiCepat: 'SiCepat', LAINNYA: 'Lainnya' };

  const state = {
    files: [],        // { name, bytes: Uint8Array, pages, labels }
    labels: [],
    groups: [],
    courierOn: { SPX: true, 'J&T': true, SiCepat: true, LAINNYA: true },
    tab: 'groups',
    query: '',
  };

  // ---------- File input
  const drop = $('drop');
  const fileInput = $('file');
  drop.addEventListener('click', () => fileInput.click());
  drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
  fileInput.addEventListener('change', () => { addFiles([...fileInput.files]); fileInput.value = ''; });
  ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', (e) => addFiles([...e.dataTransfer.files]));
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => { e.preventDefault(); if (e.target !== drop && !drop.contains(e.target)) addFiles([...e.dataTransfer.files]); });

  let busy = false;
  const queue = [];

  async function addFiles(list) {
    const pdfs = list.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    if (!pdfs.length) { toast('Pilih file berformat PDF.'); return; }
    queue.push(...pdfs);
    if (busy) return;
    busy = true;
    $('progress').hidden = false;
    try {
      while (queue.length) {
        const f = queue.shift();
        if (state.files.some((x) => x.name === f.name && x.size === f.size)) { toast(`"${f.name}" sudah dimuat.`); continue; }
        await loadFile(f);
      }
    } finally {
      busy = false;
      $('progress').hidden = true;
      rebuild();
    }
  }

  async function loadFile(f) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const entry = { name: f.name, size: f.size, bytes, pages: 0, labels: [], id: Math.random().toString(36).slice(2) };
    try {
      // pdf.js memindahkan buffer ke worker → kirim salinan, simpan aslinya untuk pdf-lib
      const doc = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      entry.pages = doc.numPages;
      const r = await parseDocument(doc, 0, f.name, (p, n) => setProgress(`Membaca ${f.name}: halaman ${p} dari ${n}`, p / n));
      entry.labels = r.labels;
      await doc.destroy();
      state.files.push(entry);
    } catch (err) {
      console.error(err);
      toast(`Gagal membaca "${f.name}": ${err.message || err}`);
    }
  }

  function setProgress(text, frac) {
    $('progressLabel').textContent = text;
    $('progressBar').style.width = `${Math.round(frac * 100)}%`;
  }

  function renderFiles() {
    const el = $('files');
    el.hidden = !state.files.length;
    drop.classList.toggle('compact', state.files.length > 0);
    drop.querySelector('.drop-title').textContent = state.files.length ? 'Tambah file PDF resi' : 'Tarik & lepas file PDF resi di sini';
    el.innerHTML = state.files.map((f) =>
      `<span class="file-chip"><span class="nm" title="${esc(f.name)}">${esc(f.name)}</span>` +
      `<span class="meta">${f.labels.filter((l) => !l.orphan).length} resi · ${f.pages} hal.</span>` +
      `<button data-rm="${f.id}" aria-label="Hapus ${esc(f.name)}" title="Hapus">×</button></span>`).join('') +
      (state.files.length > 1 ? '<button class="btn-clear" id="clearAll">Hapus semua</button>' : '');
    el.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
      state.files = state.files.filter((f) => f.id !== b.dataset.rm);
      rebuild();
    }));
    const ca = $('clearAll');
    if (ca) ca.addEventListener('click', () => { state.files = []; rebuild(); });
  }

  // ---------- Pengelompokan
  function rebuild() {
    state.labels = [];
    state.files.forEach((f, fi) => {
      for (const l of f.labels) { l.fileIndex = fi; state.labels.push(l); }
    });
    renderFiles();
    $('result').hidden = !state.labels.length;
    if (!state.labels.length) return;
    regroup();
  }

  function opts() {
    return { byCourier: $('optCourier').checked, ignoreGift: $('optGift').checked, separators: $('optSep').checked };
  }

  function activeLabels() {
    return state.labels.filter((l) => state.courierOn[l.courier] !== false);
  }

  function regroup() {
    const o = opts();
    state.groups = groupLabels(activeLabels(), o);
    // Hitung posisi halaman di PDF hasil
    let page = 1;
    for (const g of state.groups) {
      if (o.separators) page += 1;
      g.pageStart = page;
      for (const l of g.labels) { l.outPage = page; page += l.pages.length; }
      g.pageEnd = page - 1;
      g.pageCount = g.pageEnd - g.pageStart + 1;
    }
    state.totalOutPages = page - 1;
    render();
  }

  ['optCourier', 'optGift', 'optSep'].forEach((id) => $(id).addEventListener('change', regroup));

  // ---------- Render
  function render() {
    renderStats();
    renderCourierFilter();
    renderGroups();
    renderProducts();
    renderCheck();
  }

  function renderStats() {
    const ls = state.labels.filter((l) => !l.orphan);
    const by = (c) => ls.filter((l) => l.courier === c).length;
    const pages = state.labels.reduce((s, l) => s + l.pages.length, 0);
    const cont = state.labels.filter((l) => l.pages.length > 1).length;
    const warn = state.labels.filter((l) => l.warnings.length).length;
    const cards = [
      ['Total resi', ls.length],
      ['Total halaman', pages],
      ['SPX', by('SPX')],
      ['J&T', by('J&T')],
      ['SiCepat', by('SiCepat')],
    ];
    if (by('LAINNYA')) cards.push(['Lainnya', by('LAINNYA')]);
    cards.push(['Resi 2+ halaman', cont]);
    cards.push(['Perlu dicek', warn, warn ? 'warn' : '']);
    $('stats').innerHTML = cards.map(([k, v, c]) => `<div class="stat ${c || ''}"><div class="k">${esc(k)}</div><div class="v">${v}</div></div>`).join('');
  }

  function renderCourierFilter() {
    const present = COURIER_ORDER.filter((c) => state.labels.some((l) => l.courier === c));
    const el = $('courierFilter');
    el.innerHTML = present.map((c) => {
      const n = state.labels.filter((l) => l.courier === c && !l.orphan).length;
      return `<label class="cchip"><input type="checkbox" data-c="${esc(c)}" ${state.courierOn[c] !== false ? 'checked' : ''}>` +
        `<span class="badge ${COURIER_CLASS[c]}">${esc(COURIER_LABEL[c])}</span><span class="n">${n}</span></label>`;
    }).join('');
    el.querySelectorAll('input').forEach((i) => i.addEventListener('change', () => { state.courierOn[i.dataset.c] = i.checked; regroup(); }));
  }

  function matches(g) {
    const q = state.query.trim().toUpperCase();
    if (!q) return true;
    if (g.sig.includes(q)) return true;
    return g.labels.some((l) => (l.resi || '').toUpperCase().includes(q) || (l.orderNo || '').toUpperCase().includes(q));
  }

  function qtyLabel(g) {
    if (g.orphan) return '—';
    return `Qty ${g.mainQty || g.qty}`;
  }

  function groupTitle(g) {
    if (g.orphan) return 'Halaman tanpa nomor resi (cek manual)';
    if (g.unreadable) return '(Nama barang tidak terbaca)';
    const mains = g.items.filter((i) => !i.gift);
    if (g.mixed) return mains.map((i) => `${i.name} ×${i.qty}`).join(' + ');
    return g.mainName;
  }

  function renderGroups() {
    const el = $('tab-groups');
    const gs = state.groups.filter(matches);
    if (!gs.length) { el.innerHTML = `<div class="empty">${state.groups.length ? 'Tidak ada yang cocok dengan pencarian.' : 'Tidak ada resi untuk ekspedisi yang dipilih.'}</div>`; return; }
    const byCourier = opts().byCourier;
    let html = '';
    let lastC = null, lastMixed = null;
    gs.forEach((g) => {
      const idx = state.groups.indexOf(g) + 1;
      if (byCourier && g.courier !== lastC) {
        const cg = state.groups.filter((x) => x.courier === g.courier);
        const n = cg.reduce((s, x) => s + x.labels.length, 0);
        html += `<div class="section-h"><h2><span class="badge ${COURIER_CLASS[g.courier]}">${esc(COURIER_LABEL[g.courier])}</span></h2><span class="meta">${n} resi · ${cg.length} grup · hal. ${cg[0].pageStart}–${cg[cg.length - 1].pageEnd}</span></div>`;
        lastC = g.courier; lastMixed = null;
      }
      if (g.mixed && lastMixed === false) html += `<div class="section-h"><h2 style="font-size:14px">Pesanan campuran (lebih dari 1 jenis barang)</h2></div>`;
      lastMixed = g.mixed;
      const gifts = g.items.filter((i) => i.gift);
      const extra = gifts.map((i) => `<span class="gift">+ GIFT</span>${esc(i.name)} ×${i.qty}`).join('<br>');
      const multi = (g.mainQty || g.qty) > 1;
      html += `<details class="grp"><summary>
        <div class="gno">${idx}</div>
        <div><div class="gname">${!byCourier ? `<span class="badge ${COURIER_CLASS[g.labels[0].courier]}">${esc(COURIER_LABEL[g.labels[0].courier])}</span> ` : ''}${esc(groupTitle(g))}${g.mixed ? '<span class="mix">CAMPURAN</span>' : ''}</div>
          ${extra ? `<div class="gextra">${extra}</div>` : ''}</div>
        <div class="gright">
          <span class="qty ${multi ? 'multi' : ''}" title="Qty barang per resi">${esc(qtyLabel(g))}</span>
          <span class="cnt"><b>${g.labels.length}</b> resi</span>
          <span class="pg">hal. ${g.pageStart}${g.pageEnd !== g.pageStart ? '–' + g.pageEnd : ''}</span>
        </div></summary>
        <div class="tbl-wrap"><table><thead><tr><th class="num">Hal.</th><th>No. Resi</th><th>No. Pesanan</th><th>Isi</th><th>Asal file</th></tr></thead><tbody>
        ${g.labels.map((l) => `<tr><td class="num">${l.outPage}${l.pages.length > 1 ? '–' + (l.outPage + l.pages.length - 1) : ''}</td>
          <td class="mono">${esc(l.resi || '—')}${l.pages.length > 1 ? ` <span class="flag-info">(${l.pages.length} hal.)</span>` : ''}${l.warnings.length ? `<div class="flag">${l.warnings.map(esc).join('<br>')}</div>` : ''}</td>
          <td class="mono">${esc(l.orderNo || '—')}</td>
          <td>${l.items.map((i) => `${esc(i.name.replace(/\s+-\s*$/, ''))} <b>×${i.qty}</b>`).join('<br>') || '—'}</td>
          <td class="flag-info">${esc(l.fileName)} · hal. ${l.pages.map((p) => p.pageIndex + 1).join(', ')}</td></tr>`).join('')}
        </tbody></table></div></details>`;
    });
    el.innerHTML = html;
  }

  function renderProducts() {
    const el = $('tab-products');
    const q = state.query.trim().toUpperCase();
    const rows = productSummary(activeLabels()).filter((p) => !q || p.name.toUpperCase().includes(q));
    const total = rows.reduce((s, r) => s + r.pcs, 0);
    el.innerHTML = rows.length ? `<div class="panel tbl-wrap" style="padding:0"><table>
      <thead><tr><th class="num">#</th><th>Nama barang</th><th>SKU</th><th class="num">Jumlah resi</th><th class="num">Total pcs</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr><td class="num">${i + 1}</td><td>${r.gift ? '<span class="gift">GIFT</span>' : ''}${esc(r.name)}</td><td class="mono">${esc(r.sku || '')}</td><td class="num">${r.resi}</td><td class="num"><b>${r.pcs}</b></td></tr>`).join('')}
      <tr><td></td><td><b>Total</b></td><td></td><td></td><td class="num"><b>${total}</b></td></tr></tbody></table></div>`
      : '<div class="empty">Tidak ada data.</div>';
  }

  function renderCheck() {
    const el = $('tab-check');
    const ws = state.labels.filter((l) => l.warnings.length);
    const cont = state.labels.filter((l) => l.pages.length > 1 && !l.warnings.length);
    $('checkCount').textContent = ws.length || '';
    let html = '';
    if (ws.length) {
      html += `<div class="section-h"><h2>Perlu dicek manual</h2><span class="meta">${ws.length} resi</span></div>` + tableFor(ws, true);
    } else {
      html += '<div class="empty">Semua resi terbaca lengkap dan Total Qty cocok dengan jumlah barang.</div>';
    }
    if (cont.length) {
      html += `<div class="section-h"><h2>Resi lebih dari 1 halaman</h2><span class="meta">${cont.length} resi. Halaman lanjutannya ikut tersortir bersama resinya.</span></div>` + tableFor(cont, false);
    }
    el.innerHTML = html;
  }

  function tableFor(list, showWarn) {
    return `<div class="panel tbl-wrap" style="padding:0"><table><thead><tr><th>No. Resi</th><th>Ekspedisi</th><th>Isi terbaca</th><th>Asal</th><th class="num">Hal. hasil</th>${showWarn ? '<th>Catatan</th>' : ''}</tr></thead><tbody>
      ${list.map((l) => `<tr><td class="mono">${esc(l.resi || '—')}</td><td><span class="badge ${COURIER_CLASS[l.courier]}">${esc(COURIER_LABEL[l.courier])}</span></td>
      <td>${l.items.map((i) => `${esc(i.name.replace(/\s+-\s*$/, ''))} <b>×${i.qty}</b>`).join('<br>') || '—'}</td>
      <td class="flag-info">${esc(l.fileName)} · hal. ${l.pages.map((p) => p.pageIndex + 1).join(', ')}</td>
      <td class="num">${l.outPage != null && state.courierOn[l.courier] !== false ? l.outPage : '—'}</td>
      ${showWarn ? `<td class="flag">${l.warnings.map(esc).join('<br>')}</td>` : ''}</tr>`).join('')}
    </tbody></table></div>`;
  }

  // ---------- Tabs & search
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    state.tab = t.dataset.tab;
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    ['groups', 'products', 'check'].forEach((k) => { $('tab-' + k).hidden = k !== state.tab; });
  }));
  let st;
  $('search').addEventListener('input', (e) => {
    clearTimeout(st);
    st = setTimeout(() => { state.query = e.target.value; renderGroups(); renderProducts(); }, 150);
  });

  // ---------- Ekspor PDF
  function ascii(s) {
    return String(s).normalize('NFKD').replace(/[×]/g, 'x').replace(/[–—]/g, '-').replace(/[^\x20-\x7E]/g, '');
  }

  function wrap(text, font, size, maxW) {
    const words = text.split(/\s+/);
    const lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? cur + ' ' + w : w;
      if (font.widthOfTextAtSize(t, size) > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  async function buildPdf(groups, withSep) {
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const out = await PDFDocument.create();
    const srcDocs = new Map();
    const font = withSep ? await out.embedFont(StandardFonts.Helvetica) : null;
    const bold = withSep ? await out.embedFont(StandardFonts.HelveticaBold) : null;
    let done = 0;
    const total = groups.reduce((s, g) => s + g.labels.length, 0);
    for (const g of groups) {
      if (withSep) {
        const first = g.labels[0];
        const ref = await getSrc(srcDocs, first.fileIndex);
        const { width, height } = ref.getPage(first.pages[0].pageIndex).getSize();
        const p = out.addPage([width, height]);
        const m = 16;
        let y = height - m - 22;
        p.drawText(ascii(COURIER_LABEL[g.labels[0].courier] || ''), { x: m, y, size: 22, font: bold });
        p.drawText(ascii(qtyLabel(g).toUpperCase()), { x: width - m - bold.widthOfTextAtSize(ascii(qtyLabel(g).toUpperCase()), 22), y, size: 22, font: bold });
        y -= 14;
        p.drawLine({ start: { x: m, y }, end: { x: width - m, y }, thickness: 1.2, color: rgb(0, 0, 0) });
        y -= 20;
        for (const line of wrap(ascii(groupTitle(g)), bold, 13, width - 2 * m).slice(0, 8)) { p.drawText(line, { x: m, y, size: 13, font: bold }); y -= 16; }
        for (const gi of g.items.filter((i) => i.gift)) {
          y -= 4;
          for (const line of wrap(ascii(`+ ${gi.name} x${gi.qty}`), font, 9, width - 2 * m).slice(0, 3)) { p.drawText(line, { x: m, y, size: 9, font }); y -= 11; }
        }
        y -= 10;
        p.drawText(`${g.labels.length} resi`, { x: m, y: Math.max(y, 40), size: 18, font: bold });
        p.drawText(ascii(`Grup ${groups.indexOf(g) + 1} dari ${groups.length}`), { x: m, y: m, size: 8, font });
      }
      for (const l of g.labels) {
        const src = await getSrc(srcDocs, l.fileIndex);
        const pages = await out.copyPages(src, l.pages.map((p) => p.pageIndex));
        pages.forEach((pg) => out.addPage(pg));
        done++;
        if (done % 25 === 0) { setBtnText(`Menyusun… ${Math.round((done / total) * 100)}%`); await new Promise((r) => setTimeout(r)); }
      }
    }
    return out.save();
  }

  async function getSrc(cache, fi) {
    if (!cache.has(fi)) cache.set(fi, await PDFLib.PDFDocument.load(state.files[fi].bytes, { ignoreEncryption: true }));
    return cache.get(fi);
  }

  let activeBtn = null, activeBtnText = '';
  function setBtnText(t) { if (activeBtn) activeBtn.textContent = t; }
  async function withBusy(btn, fn) {
    if (activeBtn) return;
    activeBtn = btn; activeBtnText = btn.textContent;
    document.querySelectorAll('.actions .btn').forEach((b) => { b.disabled = true; });
    try { await fn(); } catch (e) { console.error(e); toast('Gagal: ' + (e.message || e)); } finally {
      btn.textContent = activeBtnText; activeBtn = null;
      document.querySelectorAll('.actions .btn').forEach((b) => { b.disabled = false; });
    }
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }

  function download(bytes, name, type) {
    const blob = new Blob([bytes], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  $('btnPdf').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    if (!state.groups.length) { toast('Tidak ada resi untuk diunduh.'); return; }
    const bytes = await buildPdf(state.groups, opts().separators);
    download(bytes, `resi-terurut-${stamp()}.pdf`, 'application/pdf');
    toast(`PDF terurut dibuat: ${state.groups.reduce((s, g) => s + g.labels.length, 0)} resi, ${state.totalOutPages} halaman.`);
  }));

  $('btnPdfSplit').addEventListener('click', (e) => withBusy(e.currentTarget, async () => {
    const o = opts();
    const couriers = COURIER_ORDER.filter((c) => state.courierOn[c] !== false && state.labels.some((l) => l.courier === c));
    if (!couriers.length) { toast('Tidak ada resi untuk diunduh.'); return; }
    for (const c of couriers) {
      const gs = groupLabels(state.labels.filter((l) => l.courier === c), o);
      const bytes = await buildPdf(gs, o.separators);
      download(bytes, `resi-${c.replace('&', 'n')}-terurut-${stamp()}.pdf`, 'application/pdf');
      await new Promise((r) => setTimeout(r, 400));
    }
    toast(`${couriers.length} file PDF dibuat (satu per ekspedisi).`);
  }));

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  $('btnCsv').addEventListener('click', () => {
    const rows = [['Urutan', 'Grup', 'Ekspedisi', 'Nama barang', 'Qty barang per resi', 'Free gift', 'No. resi', 'No. pesanan', 'Total Qty resi', 'Halaman di PDF hasil', 'Asal file', 'Halaman asal', 'Catatan']];
    let n = 0;
    state.groups.forEach((g, gi) => {
      for (const l of g.labels) {
        n++;
        rows.push([n, gi + 1, COURIER_LABEL[l.courier], groupTitle(g), g.mainQty || g.qty,
          g.items.filter((i) => i.gift).map((i) => `${i.name} x${i.qty}`).join(' | '),
          l.resi || '', l.orderNo || '', l.totalQty, l.outPage + (l.pages.length > 1 ? '-' + (l.outPage + l.pages.length - 1) : ''),
          l.fileName, l.pages.map((p) => p.pageIndex + 1).join(','), l.warnings.join(' | ')]);
      }
    });
    const csv = '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
    download(new TextEncoder().encode(csv), `rekap-resi-${stamp()}.csv`, 'text/csv;charset=utf-8');
  });

  $('btnPrint').addEventListener('click', () => {
    const w = window.open('', '_blank');
    if (!w) { toast('Izinkan pop-up untuk mencetak rekap.'); return; }
    const gs = state.groups;
    const prod = productSummary(activeLabels());
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Rekap Resi ${stamp()}</title>
      <style>body{font:12px/1.35 system-ui,Arial,sans-serif;margin:16px;color:#000}h1{font-size:16px;margin:0 0 8px}h2{font-size:14px;margin:16px 0 6px}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #999;padding:3px 6px;text-align:left;vertical-align:top}th{background:#eee}
      td.n{text-align:right;white-space:nowrap}.g{font-size:11px;color:#444}</style></head><body>
      <h1>Rekap Resi — ${esc(new Date().toLocaleString('id-ID'))}</h1>
      <h2>Urutan grup (sesuai PDF terurut)</h2>
      <table><thead><tr><th>#</th><th>Ekspedisi</th><th>Nama barang</th><th>Qty/resi</th><th>Resi</th><th>Halaman</th></tr></thead><tbody>
      ${gs.map((g, i) => `<tr><td class="n">${i + 1}</td><td>${esc(COURIER_LABEL[g.labels[0].courier])}</td><td>${esc(groupTitle(g))}${g.items.filter((x) => x.gift).map((x) => `<div class="g">+ ${esc(x.name)} ×${x.qty}</div>`).join('')}</td><td class="n"><b>${esc(qtyLabel(g))}</b></td><td class="n">${g.labels.length}</td><td class="n">${g.pageStart}–${g.pageEnd}</td></tr>`).join('')}
      </tbody></table>
      <h2>Total barang yang perlu diambil</h2>
      <table><thead><tr><th>#</th><th>Nama barang</th><th>Resi</th><th>Pcs</th></tr></thead><tbody>
      ${prod.map((p, i) => `<tr><td class="n">${i + 1}</td><td>${p.gift ? '[GIFT] ' : ''}${esc(p.name)}</td><td class="n">${p.resi}</td><td class="n"><b>${p.pcs}</b></td></tr>`).join('')}
      </tbody></table></body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
  });

  // ---------- Toast
  let tt;
  function toast(msg) {
    const t = $('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(tt);
    tt = setTimeout(() => t.classList.remove('show'), 3500);
  }

  // Ekspos untuk pengujian otomatis
  window.__sortirResi = { state, addFiles };
})();
