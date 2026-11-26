/* global pdfjsLib, PDFLib */
(function () {
  'use strict';

  // pdf.js worker diambil dari script inline agar aplikasi bisa dibuka offline lewat file://
  try {
    const src = document.getElementById('pdfWorkerSrc').textContent;
    pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));
  } catch (e) {
    console.warn('Worker pdf.js gagal dibuat, memakai main thread', e);
  }

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const COURIER_LABEL = { SPX: 'SPX', 'J&T': 'J&T', SiCepat: 'SiCepat', LAINNYA: 'Lainnya' };
  const fmt = (n) => Number(n).toLocaleString('id-ID');
  const range = (a, b) => (a === b ? `${a}` : `${a}-${b}`);
  const cleanName = (s) => String(s || '').replace(/\s+-\s*$/, '');
  // Label "+ FREE GIFT" sudah ditampilkan terpisah, jadi awalan yang sama di nama produk dibuang
  const giftName = (s) => cleanName(s).replace(/^\[?\s*FREE\s*GIFT\s*\]?\s*/i, '');

  const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  const pickKey = (l) => l.pickNo || '';
  const pickLabel = (k) => k || 'Tanpa nomor pick';
  const whenText = (iso) => new Date(iso).toLocaleString('id-ID', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  const state = {
    files: [],
    labels: [],
    groups: [],
    courierOn: { SPX: true, 'J&T': true, SiCepat: true, LAINNYA: true },
    pickOn: {},
    query: '',
    totalOutPages: 0,
    // Satu sesi = satu kumpulan file yang dimuat; riwayat dicatat per sesi saat PDF diunduh
    sessionId: newId(),
  };

  // ---------- Tema
  const themeBtn = $('themeBtn');
  function applyThemeButton() {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    themeBtn.setAttribute('aria-pressed', String(dark));
    $('themeLabel').textContent = dark ? 'Mode terang' : 'Mode gelap';
  }
  themeBtn.addEventListener('click', () => {
    const dark = document.documentElement.getAttribute('data-theme') !== 'dark';
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    try { localStorage.setItem('sortir-resi-tema', dark ? 'dark' : 'light'); } catch (e) { /* penyimpanan diblokir: tema tetap berlaku untuk sesi ini */ }
    applyThemeButton();
  });
  applyThemeButton();

  // ---------- Input file
  const fileInput = $('file');
  $('pickBtn').addEventListener('click', () => fileInput.click());
  $('addBtn').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { addFiles([...fileInput.files]); fileInput.value = ''; });

  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer || ![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault(); dragDepth++; document.body.classList.add('dragging');
  });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', (e) => {
    e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
    if (e.dataTransfer && e.dataTransfer.files.length) addFiles([...e.dataTransfer.files]);
  });

  let busy = false;
  const queue = [];
  const errors = [];

  async function addFiles(list) {
    const pdfs = list.filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
    const others = list.filter((f) => !pdfs.includes(f));
    if (others.length) errors.push(`${others.map((f) => f.name).join(', ')} bukan file PDF, jadi dilewati.`);
    queue.push(...pdfs);
    if (busy) return;
    busy = true;
    setBusyUi(true);
    try {
      while (queue.length) {
        const f = queue.shift();
        if (state.files.some((x) => x.name === f.name && x.size === f.size)) { errors.push(`${f.name} sudah dimuat sebelumnya.`); continue; }
        await loadFile(f);
      }
    } finally {
      busy = false;
      setBusyUi(false);
      rebuild();
    }
  }

  function setBusyUi(on) {
    $('progress').hidden = !on;
    $('pickBtn').disabled = on;
    $('addBtn').disabled = on;
    if (on) setProgress('Menyiapkan file…', 0);
  }

  async function loadFile(f) {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const entry = { name: f.name, size: f.size, bytes, pages: 0, labels: [], id: Math.random().toString(36).slice(2) };
    try {
      // pdf.js memindahkan buffer ke worker, jadi kirim salinan dan simpan aslinya untuk pdf-lib
      const doc = await pdfjsLib.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
      entry.pages = doc.numPages;
      const r = await parseDocument(doc, 0, f.name, (p, n) => setProgress(`Membaca ${f.name}, halaman ${p} dari ${n}`, p / n));
      entry.labels = r.labels;
      await doc.destroy();
      state.files.push(entry);
    } catch (err) {
      console.warn(`File dilewati: ${f.name}`, err && err.name);
      const why = /password/i.test(String(err && err.message)) ? 'file dikunci kata sandi' : 'file rusak atau bukan PDF label';
      errors.push(`${f.name} tidak bisa dibaca (${why}).`);
    }
  }

  function setProgress(text, frac) {
    $('progressLabel').textContent = text;
    $('progressPct').textContent = `${Math.round(frac * 100)}%`;
    $('progressBar').style.width = `${Math.round(frac * 100)}%`;
  }

  function showErrors() {
    const box = state.files.length ? $('fileError') : $('startError');
    const other = state.files.length ? $('startError') : $('fileError');
    other.hidden = true; other.textContent = '';
    if (!errors.length) { box.hidden = true; box.textContent = ''; return; }
    box.innerHTML = errors.map(esc).join('<br>');
    box.hidden = false;
    errors.length = 0;
  }

  // ---------- Data & pengelompokan
  function rebuild() {
    state.labels = [];
    state.files.forEach((f, fi) => { for (const l of f.labels) { l.fileIndex = fi; state.labels.push(l); } });
    // Kumpulan file berubah = batch cetak baru, jadi riwayatnya dicatat terpisah
    state.sessionId = newId();
    applyHistoryFlags();
    const has = state.files.length > 0;
    $('start').hidden = has;
    $('workspace').hidden = !has;
    document.body.classList.toggle('on-start', !has);
    renderFiles();
    showErrors();
    if (has) regroup();
  }

  function opts() {
    return { byCourier: $('optCourier').checked, ignoreGift: $('optGift').checked, separators: $('optSep').checked };
  }
  const activeLabels = () => state.labels.filter((l) => state.courierOn[l.courier] !== false && state.pickOn[pickKey(l)] !== false);
  const needsCheck = (l) => l.warnings.length > 0 || !!l.printedBefore || l.dupCount > 1;

  function regroup() {
    const o = opts();
    state.groups = groupLabels(activeLabels(), o);
    let page = 1;
    for (const g of state.groups) {
      if (o.separators) page += 1;
      g.pageStart = page;
      for (const l of g.labels) { l.outPage = page; page += l.pages.length; }
      g.pageEnd = page - 1;
    }
    state.totalOutPages = page - 1;
    render();
  }
  ['optCourier', 'optGift', 'optSep'].forEach((id) => $(id).addEventListener('change', regroup));

  // ---------- Render
  function render() {
    renderCourierFilter();
    renderPickFilter();
    renderOutSummary();
    renderSummary();
    renderNotice();
    renderGroups();
    renderProducts();
    renderCheck();
  }

  function renderFiles() {
    $('fileList').innerHTML = state.files.map((f) => {
      const n = f.labels.filter((l) => !l.orphan).length;
      const picks = [...new Set(f.labels.map(pickKey).filter(Boolean))];
      const pickText = picks.length === 1 ? `<span class="pick">${esc(picks[0])}</span>, ` : picks.length > 1 ? `${picks.length} nomor pick, ` : '';
      const meta = n ? `${pickText}${fmt(n)} resi, ${fmt(f.pages)} halaman` : `Tidak ada resi terbaca di ${fmt(f.pages)} halaman`;
      return `<li><div style="min-width:0"><div class="file-name" title="${esc(f.name)}">${esc(f.name)}</div>` +
        `<div class="file-meta${n ? '' : ' warn'}">${meta}</div></div>` +
        `<button type="button" class="icon-btn" data-rm="${f.id}" aria-label="Hapus ${esc(f.name)}" title="Hapus file">` +
        '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></li>';
    }).join('');
    $('fileList').querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
      state.files = state.files.filter((f) => f.id !== b.dataset.rm);
      setStatus('');
      rebuild();
      if (state.files.length) $('addBtn').focus(); else $('pickBtn').focus();
    }));
  }

  function renderCourierFilter() {
    const present = COURIER_ORDER.filter((c) => state.labels.some((l) => l.courier === c));
    $('courierFilter').innerHTML = present.map((c) => {
      const n = state.labels.filter((l) => l.courier === c && !l.orphan).length;
      return `<label class="check"><input type="checkbox" data-c="${esc(c)}" ${state.courierOn[c] !== false ? 'checked' : ''}>` +
        `<span>${esc(COURIER_LABEL[c])}</span><span class="n num">${fmt(n)} resi</span></label>`;
    }).join('');
    $('courierFilter').querySelectorAll('input').forEach((i) => i.addEventListener('change', () => {
      state.courierOn[i.dataset.c] = i.checked;
      regroup();
      const again = $('courierFilter').querySelector(`input[data-c="${i.dataset.c}"]`);
      if (again) again.focus();
    }));
  }

  function renderPickFilter() {
    const keys = [...new Set(state.labels.map(pickKey))].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b));
    $('pickFilter').innerHTML = keys.map((k) => {
      const n = state.labels.filter((l) => pickKey(l) === k && !l.orphan).length;
      return `<label class="check"><input type="checkbox" data-p="${esc(k)}" ${state.pickOn[k] !== false ? 'checked' : ''}>` +
        `<span class="${k ? 'pick' : ''}">${esc(pickLabel(k))}</span><span class="n num">${fmt(n)} resi</span></label>`;
    }).join('');
    $('pickFilter').querySelectorAll('input').forEach((i) => i.addEventListener('change', () => {
      state.pickOn[i.dataset.p] = i.checked;
      regroup();
      const again = [...$('pickFilter').querySelectorAll('input')].find((x) => x.dataset.p === i.dataset.p);
      if (again) again.focus();
    }));
  }

  function renderOutSummary() {
    const all = state.groups.flatMap((g) => g.labels);
    const n = all.filter((l) => !l.orphan).length;
    const orphans = all.length - n;
    $('outSummary').innerHTML =
      `<dt>Resi</dt><dd>${fmt(n)}</dd>` +
      (orphans ? `<dt>Halaman tanpa resi</dt><dd>${fmt(orphans)}</dd>` : '') +
      `<dt>Kelompok</dt><dd>${fmt(state.groups.length)}</dd>` +
      `<dt>Halaman</dt><dd>${fmt(state.totalOutPages)}</dd>`;
    const none = all.length === 0;
    ['btnPdf', 'btnPdfSplit', 'btnCsv', 'btnPrint'].forEach((id) => { $(id).disabled = none || !!activeBtn; });
    if (none) setStatus('Centang minimal satu ekspedisi dan satu nomor pick untuk membuat PDF.', true);
    else if ($('status').classList.contains('warn') && /Centang minimal/.test($('status').textContent)) setStatus('');
  }

  function renderSummary() {
    const ls = state.labels.filter((l) => !l.orphan);
    const pages = state.labels.reduce((s, l) => s + l.pages.length, 0);
    const parts = COURIER_ORDER.map((c) => [c, ls.filter((l) => l.courier === c).length]).filter(([, n]) => n);
    const picks = [...new Set(ls.map(pickKey).filter(Boolean))].sort();
    $('summary').textContent = `${fmt(ls.length)} resi dari ${fmt(state.files.length)} file, ${fmt(pages)} halaman. ` +
      parts.map(([c, n]) => `${COURIER_LABEL[c]} ${fmt(n)}`).join(', ') + '.' +
      (picks.length ? ` Nomor pick: ${picks.join(', ')}.` : '');
  }

  function renderNotice() {
    const w = state.labels.filter((l) => l.warnings.length).length;
    const before = state.labels.filter((l) => l.printedBefore);
    const dup = state.labels.filter((l) => l.dupCount > 1);
    const cont = state.labels.filter((l) => l.pages.length > 1).length;
    const el = $('notice');
    if (!state.labels.length) { el.innerHTML = ''; return; }
    let html = '';
    if (before.length) {
      const picks = [...new Set(before.map((l) => l.printedBefore.pick).filter(Boolean))];
      const last = before.map((l) => l.printedBefore.at).sort().pop();
      html += `<div class="callout warn" role="status"><span><strong>${fmt(new Set(before.map((l) => l.resi)).size)} resi sudah pernah dicetak</strong>` +
        `${picks.length ? ` (${esc(picks.join(', '))})` : ''}, terakhir ${esc(whenText(last))}. Pastikan tidak dikemas dua kali.</span>` +
        '<button type="button" class="btn btn-small" data-go-check>Lihat daftarnya</button></div>';
    }
    if (dup.length) {
      html += `<div class="callout warn" role="status"><span><strong>${fmt(new Set(dup.map((l) => l.resi)).size)} nomor resi muncul lebih dari sekali</strong> di file yang dimuat, jadi akan tercetak dobel. Periksa apakah ada file yang termuat dua kali.</span>` +
        '<button type="button" class="btn btn-small" data-go-check>Lihat daftarnya</button></div>';
    }
    if (w) {
      html += `<div class="callout warn" role="status"><span><strong>${fmt(w)} resi perlu dicek manual</strong> karena ada isi yang tidak terbaca lengkap.</span>` +
        '<button type="button" class="btn btn-small" data-go-check>Lihat daftarnya</button></div>';
    }
    if (html) {
      el.innerHTML = html;
      el.querySelectorAll('[data-go-check]').forEach((b) => b.addEventListener('click', () => selectTab('tab-check', true)));
    } else {
      el.innerHTML = `<div class="callout ok"><span>Semua resi terbaca lengkap dan Total Qty cocok dengan jumlah barang.` +
        `${cont ? ` ${fmt(cont)} resi punya halaman lanjutan dan tetap disortir bersama resinya.` : ''}</span></div>`;
    }
  }

  function matches(g) {
    const q = state.query.trim().toUpperCase();
    if (!q) return true;
    if (g.sig.includes(q)) return true;
    return g.labels.some((l) => (l.resi || '').toUpperCase().includes(q) || (l.orderNo || '').toUpperCase().includes(q) || pickKey(l).includes(q));
  }
  const qtyOf = (g) => g.mainQty || g.qty;
  function groupTitle(g) {
    if (g.orphan) return 'Halaman tanpa nomor resi (cek manual)';
    if (g.unreadable) return 'Nama barang tidak terbaca';
    if (g.mixed) return g.items.filter((i) => !i.gift).map((i) => `${i.name} ×${i.qty}`).join(' + ');
    return g.mainName;
  }
  const itemsHtml = (l) => l.items.map((i) => `${esc(cleanName(i.name))} <b>×${i.qty}</b>`).join('<br>') || '<span class="flag">Tidak terbaca</span>';
  // Semua catatan untuk satu resi: hasil baca label, riwayat cetak, dan resi ganda
  function notesOf(l) {
    const n = [...l.warnings];
    if (l.printedBefore) n.push(`Sudah pernah dicetak ${whenText(l.printedBefore.at)}${l.printedBefore.pick ? ` (${l.printedBefore.pick})` : ''}`);
    if (l.dupCount > 1) n.push(`Muncul ${l.dupCount} kali di file yang dimuat`);
    return n;
  }
  const notesHtml = (l) => { const n = notesOf(l); return n.length ? `<div class="flag">${n.map(esc).join('<br>')}</div>` : ''; };

  const COLS = '<div class="gcols" aria-hidden="true"><span>No.</span><span>Barang</span><span>Qty/resi</span><span>Resi</span><span>Halaman</span><span></span></div>';

  function groupRow(g, byCourier) {
    const idx = state.groups.indexOf(g) + 1;
    const gifts = g.items.filter((i) => i.gift);
    const extra = gifts.map((i) => `<span class="gift">+ FREE GIFT</span>${esc(giftName(i.name))} ×${i.qty}`).join('<br>');
    const multi = qtyOf(g) > 1;
    const courier = !byCourier ? `<span class="g-courier">${esc(COURIER_LABEL[g.labels[0].courier])}</span>` : '';
    return `<details class="grp"><summary>
      <span class="g-no num">${idx}</span>
      <span class="g-main"><span class="g-name">${courier}${esc(groupTitle(g))}${g.mixed ? '<span class="g-mix">campuran</span>' : ''}</span>
        ${extra ? `<span class="g-extra" style="display:block">${extra}</span>` : ''}</span>
      <span class="g-qty"><span class="qty${multi ? ' multi' : ''}">${g.orphan ? '-' : `Qty ${qtyOf(g)}`}</span></span>
      <span class="g-count"><b>${fmt(g.labels.length)}</b> resi</span>
      <span class="g-pages">hal. ${range(g.pageStart, g.pageEnd)}</span>
      <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
    </summary>
    <div class="tbl-scroll"><table class="resi-table">
      <thead><tr><th class="r" scope="col">Hal. PDF</th><th scope="col">No. resi</th><th scope="col">No. pesanan</th><th scope="col">No. pick</th><th scope="col">Isi paket</th><th scope="col">Asal</th></tr></thead>
      <tbody>${g.labels.map((l) => `<tr>
        <td class="r" data-label="Hal. PDF"><div>${range(l.outPage, l.outPage + l.pages.length - 1)}</div></td>
        <td class="mono" data-label="No. resi"><div>${esc(l.resi || 'Tidak terbaca')}${l.pages.length > 1 ? `<span class="tag">${l.pages.length} hal.</span>` : ''}${notesHtml(l)}</div></td>
        <td class="mono" data-label="No. pesanan"><div>${esc(l.orderNo || '-')}</div></td>
        <td class="mono nowrap" data-label="No. pick"><div>${esc(l.pickNo || '-')}</div></td>
        <td data-label="Isi paket"><div>${itemsHtml(l)}</div></td>
        <td class="src" data-label="Asal"><div>${esc(l.fileName)}, hal. ${l.pages.map((p) => p.pageIndex + 1).join(', ')}</div></td></tr>`).join('')}
      </tbody></table></div></details>`;
  }

  function renderGroups() {
    const el = $('panel-groups');
    const gs = state.groups.filter(matches);
    if (!state.groups.length) {
      el.innerHTML = '<div class="empty"><strong>Tidak ada resi untuk ditampilkan.</strong>Tidak ada ekspedisi atau nomor pick yang dicentang. Centang minimal satu di panel "Ekspedisi yang dicetak" dan "Nomor pick yang dicetak".</div>';
      return;
    }
    if (!gs.length) {
      el.innerHTML = `<div class="empty"><strong>Tidak ada yang cocok dengan "${esc(state.query)}".</strong>Coba kata lain dari nama barang, nomor resi, atau nomor pick.</div>`;
      return;
    }
    const byCourier = opts().byCourier;
    let html = '';
    const sections = byCourier ? COURIER_ORDER.map((c) => gs.filter((g) => g.courier === c)).filter((a) => a.length) : [gs];
    for (const sec of sections) {
      if (byCourier) {
        const c = sec[0].courier;
        const all = state.groups.filter((x) => x.courier === c);
        const n = all.reduce((s, x) => s + x.labels.length, 0);
        html += `<div class="courier-head"><h3>${esc(COURIER_LABEL[c])}</h3><p>${fmt(n)} resi dalam ${fmt(all.length)} kelompok, halaman ${range(all[0].pageStart, all[all.length - 1].pageEnd)}</p></div>`;
      }
      const single = sec.filter((g) => !g.mixed);
      const mixed = sec.filter((g) => g.mixed);
      if (single.length) html += `<div class="glist">${COLS}${single.map((g) => groupRow(g, byCourier)).join('')}</div>`;
      if (mixed.length) {
        html += '<h4 class="sub-head">Pesanan campuran (lebih dari satu jenis barang)</h4>';
        html += `<div class="glist">${COLS}${mixed.map((g) => groupRow(g, byCourier)).join('')}</div>`;
      }
    }
    el.innerHTML = html;
  }

  function renderProducts() {
    const el = $('panel-products');
    const q = state.query.trim().toUpperCase();
    const all = productSummary(activeLabels());
    const rows = all.filter((p) => !q || p.name.toUpperCase().includes(q));
    if (!all.length) { el.innerHTML = '<div class="empty"><strong>Belum ada barang.</strong>Centang minimal satu ekspedisi dan satu nomor pick untuk melihat total barang.</div>'; return; }
    if (!rows.length) { el.innerHTML = `<div class="empty"><strong>Tidak ada barang yang cocok dengan "${esc(state.query)}".</strong>Coba kata lain.</div>`; return; }
    const total = rows.reduce((s, r) => s + r.pcs, 0);
    el.innerHTML = `<p class="res-summary" style="margin-bottom:10px">Jumlah yang perlu diambil dari rak untuk semua resi di PDF hasil.</p>
      <div class="panel-table tbl-scroll"><table class="resi-table">
      <thead><tr><th class="r" scope="col">No.</th><th scope="col">Nama barang</th><th scope="col">SKU</th><th class="r" scope="col">Resi</th><th class="r" scope="col">Total pcs</th></tr></thead>
      <tbody>${rows.map((r, i) => `<tr><td class="r">${i + 1}</td><td>${r.gift ? `<span class="gift">FREE GIFT</span>${esc(giftName(r.name))}` : esc(r.name)}</td><td class="mono">${esc(r.sku || '-')}</td><td class="r">${fmt(r.resi)}</td><td class="r"><b>${fmt(r.pcs)}</b></td></tr>`).join('')}</tbody>
      <tfoot><tr><td></td><td>Total</td><td></td><td></td><td class="r">${fmt(total)}</td></tr></tfoot></table></div>`;
  }

  function checkTable(list, showWarn) {
    const active = new Set(activeLabels());
    return `<div class="panel-table tbl-scroll"><table class="resi-table"><thead><tr><th scope="col">No. resi</th><th scope="col">Ekspedisi</th><th scope="col">No. pick</th><th scope="col">Isi terbaca</th><th scope="col">Asal</th><th class="r" scope="col">Hal. PDF</th>${showWarn ? '<th scope="col">Yang perlu dicek</th>' : ''}</tr></thead><tbody>
      ${list.map((l) => {
        const inOut = l.outPage != null && active.has(l);
        return `<tr><td class="mono">${esc(l.resi || 'Tidak terbaca')}</td><td>${esc(COURIER_LABEL[l.courier])}</td><td class="mono nowrap">${esc(l.pickNo || '-')}</td><td>${itemsHtml(l)}</td>
        <td class="src">${esc(l.fileName)}, hal. ${l.pages.map((p) => p.pageIndex + 1).join(', ')}</td>
        <td class="r">${inOut ? range(l.outPage, l.outPage + l.pages.length - 1) : 'tidak dicetak'}</td>
        ${showWarn ? `<td class="flag">${notesOf(l).map(esc).join('<br>')}</td>` : ''}</tr>`;
      }).join('')}</tbody></table></div>`;
  }

  function renderCheck() {
    const el = $('panel-check');
    const ws = state.labels.filter(needsCheck);
    const cont = state.labels.filter((l) => l.pages.length > 1 && !needsCheck(l));
    $('checkCount').textContent = ws.length ? fmt(ws.length) : '';
    let html = '';
    if (ws.length) {
      html += `<div><h3 class="sub-head" style="margin-top:0">Perlu dicek manual (${fmt(ws.length)} resi)</h3>` +
        '<p class="res-summary" style="margin-bottom:10px">Cocokkan dengan label fisiknya sebelum dikemas. Resi ini tetap ada di PDF hasil kecuali ekspedisi atau nomor pick-nya tidak dicentang.</p>' + checkTable(ws, true) + '</div>';
    } else {
      html += '<div class="empty"><strong>Tidak ada yang perlu dicek.</strong>Semua resi terbaca lengkap, Total Qty cocok, tidak ada resi ganda, dan belum ada yang pernah dicetak.</div>';
    }
    if (cont.length) {
      html += `<div class="section-gap"><h3>Resi lebih dari satu halaman (${fmt(cont.length)})</h3><p>Halaman lanjutannya ikut disortir dan dicetak tepat setelah resinya.</p>${checkTable(cont, false)}</div>`;
    }
    el.innerHTML = html;
  }

  // ---------- Tab (pola ARIA tabs: panah kiri/kanan, Home, End)
  const tabs = [...document.querySelectorAll('[role="tab"]')];
  function selectTab(id, focusPanel) {
    tabs.forEach((t) => {
      const on = t.id === id;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (focusPanel) $(document.getElementById(id).getAttribute('aria-controls')).focus();
  }
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => selectTab(t.id));
    t.addEventListener('keydown', (e) => {
      let j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = tabs.length - 1;
      if (j == null) return;
      e.preventDefault(); selectTab(tabs[j].id); tabs[j].focus();
    });
  });

  let st;
  $('search').addEventListener('input', (e) => {
    clearTimeout(st);
    st = setTimeout(() => { state.query = e.target.value; renderGroups(); renderProducts(); }, 150);
  });

  // ---------- Status di panel unduhan
  function setStatus(msg, warn) {
    const s = $('status');
    s.textContent = msg;
    s.classList.toggle('warn', !!warn);
  }

  // ---------- Ekspor PDF
  function ascii(s) {
    return String(s).normalize('NFKD').replace(/[×]/g, 'x').replace(/[^\x20-\x7E]/g, '');
  }
  function wrap(text, font, size, maxW) {
    const lines = [];
    let cur = '';
    for (const w of text.split(/\s+/)) {
      const t = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) > maxW && cur) { lines.push(cur); cur = w; } else cur = t;
    }
    if (cur) lines.push(cur);
    return lines;
  }

  async function buildPdf(groups, withSep, onStep) {
    const { PDFDocument, StandardFonts, rgb } = PDFLib;
    const out = await PDFDocument.create();
    const srcDocs = new Map();
    const font = withSep ? await out.embedFont(StandardFonts.Helvetica) : null;
    const bold = withSep ? await out.embedFont(StandardFonts.HelveticaBold) : null;
    const total = groups.reduce((s, g) => s + g.labels.length, 0);
    let done = 0;
    for (const g of groups) {
      if (withSep) {
        const first = g.labels[0];
        const ref = await getSrc(srcDocs, first.fileIndex);
        const { width, height } = ref.getPage(first.pages[0].pageIndex).getSize();
        const p = out.addPage([width, height]);
        const m = 16;
        let y = height - m - 22;
        const qty = g.orphan ? '' : `QTY ${qtyOf(g)}`;
        p.drawText(ascii(COURIER_LABEL[first.courier] || ''), { x: m, y, size: 22, font: bold });
        if (qty) p.drawText(qty, { x: width - m - bold.widthOfTextAtSize(qty, 22), y, size: 22, font: bold });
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
        p.drawText(ascii(`Kelompok ${groups.indexOf(g) + 1} dari ${groups.length}`), { x: m, y: m, size: 8, font });
      }
      for (const l of g.labels) {
        const src = await getSrc(srcDocs, l.fileIndex);
        const pages = await out.copyPages(src, l.pages.map((p) => p.pageIndex));
        pages.forEach((pg) => out.addPage(pg));
        done++;
        if (done % 25 === 0) { onStep(done / total); await new Promise((r) => setTimeout(r)); }
      }
    }
    return out.save();
  }

  async function getSrc(cache, fi) {
    if (!cache.has(fi)) cache.set(fi, await PDFLib.PDFDocument.load(state.files[fi].bytes, { ignoreEncryption: true }));
    return cache.get(fi);
  }

  let activeBtn = null;
  async function withBusy(btn, fn) {
    if (activeBtn) return;
    activeBtn = btn;
    const label = btn.textContent;
    const actions = ['btnPdf', 'btnPdfSplit', 'btnCsv', 'btnPrint'].map($);
    actions.forEach((b) => { b.disabled = true; });
    btn.setAttribute('aria-busy', 'true');
    try {
      await fn((frac) => { btn.textContent = `Menyusun PDF… ${Math.round(frac * 100)}%`; });
    } catch (e) {
      console.error(e);
      setStatus(`Gagal membuat file: ${e.message || e}. Coba muat ulang halaman lalu ulangi.`, true);
    } finally {
      btn.textContent = label;
      btn.removeAttribute('aria-busy');
      activeBtn = null;
      actions.forEach((b) => { b.disabled = false; });
    }
  }

  function stamp() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
  }
  function download(bytes, name, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([bytes], { type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
  }

  $('btnPdf').addEventListener('click', (e) => withBusy(e.currentTarget, async (step) => {
    setStatus('Menyusun PDF terurut…');
    const bytes = await buildPdf(state.groups, opts().separators, step);
    const name = `resi-terurut-${stamp()}.pdf`;
    download(bytes, name, 'application/pdf');
    const n = state.groups.reduce((s, g) => s + g.labels.filter((l) => !l.orphan).length, 0);
    const saved = recordHistory(state.groups.flatMap((g) => g.labels), 'PDF terurut', state.totalOutPages);
    setStatus(`${name} diunduh: ${fmt(n)} resi, ${fmt(state.totalOutPages)} halaman.${saved ? ' Tercatat di riwayat.' : ' Riwayat tidak bisa disimpan di browser ini.'}`, !saved);
  }));

  $('btnPdfSplit').addEventListener('click', (e) => withBusy(e.currentTarget, async (step) => {
    const o = opts();
    const active = activeLabels();
    const couriers = COURIER_ORDER.filter((c) => active.some((l) => l.courier === c));
    const names = [];
    let pages = 0;
    for (const c of couriers) {
      setStatus(`Menyusun PDF ${COURIER_LABEL[c]}…`);
      const gs = groupLabels(active.filter((l) => l.courier === c), o);
      pages += gs.reduce((s, g) => s + g.labels.reduce((t, l) => t + l.pages.length, 0) + (o.separators ? 1 : 0), 0);
      const bytes = await buildPdf(gs, o.separators, step);
      const name = `resi-${COURIER_LABEL[c].replace('&', 'n').toLowerCase()}-terurut-${stamp()}.pdf`;
      download(bytes, name, 'application/pdf');
      names.push(name);
      await new Promise((r) => setTimeout(r, 400));
    }
    const saved = recordHistory(active, 'PDF per ekspedisi', pages);
    setStatus(`${names.length} file diunduh: ${names.join(', ')}.${saved ? ' Tercatat di riwayat.' : ' Riwayat tidak bisa disimpan di browser ini.'}`, !saved);
  }));

  function csvCell(v) {
    const s = String(v == null ? '' : v);
    return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }
  $('btnCsv').addEventListener('click', () => {
    const rows = [['Urutan', 'Kelompok', 'Ekspedisi', 'Nama barang', 'Qty barang per resi', 'Free gift', 'No. resi', 'No. pesanan', 'No. pick', 'Total Qty resi', 'Halaman di PDF hasil', 'Asal file', 'Halaman asal', 'Catatan']];
    let n = 0;
    state.groups.forEach((g, gi) => {
      for (const l of g.labels) {
        n++;
        rows.push([n, gi + 1, COURIER_LABEL[l.courier], groupTitle(g), qtyOf(g),
          g.items.filter((i) => i.gift).map((i) => `${i.name} x${i.qty}`).join(' | '),
          l.resi || '', l.orderNo || '', l.pickNo || '', l.totalQty, range(l.outPage, l.outPage + l.pages.length - 1),
          l.fileName, l.pages.map((p) => p.pageIndex + 1).join(','), notesOf(l).join(' | ')]);
      }
    });
    const name = `rekap-resi-${stamp()}.csv`;
    download(new TextEncoder().encode('﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n')), name, 'text/csv;charset=utf-8');
    setStatus(`${name} diunduh (${fmt(n)} baris). Bisa dibuka di Excel.`);
  });

  $('btnPrint').addEventListener('click', () => {
    const w = window.open('', '_blank');
    if (!w) { setStatus('Browser memblokir jendela cetak. Izinkan pop-up untuk halaman ini, lalu klik lagi.', true); return; }
    const prod = productSummary(activeLabels());
    const picks = [...new Set(activeLabels().map(pickKey).filter(Boolean))].sort();
    w.document.write(`<!doctype html><html lang="id"><head><meta charset="utf-8"><title>Rekap Resi ${stamp()}</title>
      <style>body{font:12px/1.4 "Segoe UI",Arial,sans-serif;margin:16px;color:#000}h1{font-size:16px;margin:0 0 8px}h2{font-size:14px;margin:16px 0 6px}
      table{border-collapse:collapse;width:100%}th,td{border:1px solid #888;padding:3px 6px;text-align:left;vertical-align:top}th{background:#eee}
      td.n{text-align:right;white-space:nowrap}.g{font-size:11px;color:#333}</style></head><body>
      <h1>Rekap Resi, ${esc(new Date().toLocaleString('id-ID'))}</h1>
      ${picks.length ? `<p>Nomor pick: <b>${esc(picks.join(', '))}</b></p>` : ''}
      <h2>Urutan kelompok (sama dengan PDF terurut)</h2>
      <table><thead><tr><th>No.</th><th>Ekspedisi</th><th>Nama barang</th><th>Qty/resi</th><th>Resi</th><th>Halaman</th></tr></thead><tbody>
      ${state.groups.map((g, i) => `<tr><td class="n">${i + 1}</td><td>${esc(COURIER_LABEL[g.labels[0].courier])}</td><td>${esc(groupTitle(g))}${g.items.filter((x) => x.gift).map((x) => `<div class="g">+ ${esc(x.name)} ×${x.qty}</div>`).join('')}</td><td class="n"><b>${g.orphan ? '-' : `Qty ${qtyOf(g)}`}</b></td><td class="n">${g.labels.length}</td><td class="n">${range(g.pageStart, g.pageEnd)}</td></tr>`).join('')}
      </tbody></table>
      <h2>Total barang yang perlu diambil</h2>
      <table><thead><tr><th>No.</th><th>Nama barang</th><th>Resi</th><th>Pcs</th></tr></thead><tbody>
      ${prod.map((p, i) => `<tr><td class="n">${i + 1}</td><td>${p.gift ? '[FREE GIFT] ' : ''}${esc(p.name)}</td><td class="n">${p.resi}</td><td class="n"><b>${p.pcs}</b></td></tr>`).join('')}
      </tbody></table></body></html>`);
    w.document.close();
    w.focus();
    setTimeout(() => w.print(), 300);
    setStatus('Rekap dibuka di jendela baru untuk dicetak.');
  });

  // ---------- Riwayat cetak (localStorage, hanya di browser ini)
  const HKEY = 'sortir-resi-riwayat';
  const HMAX = 100;
  function readHistory() {
    try {
      const v = JSON.parse(localStorage.getItem(HKEY) || '[]');
      return { ok: true, list: Array.isArray(v) ? v.filter((e) => e && e.id && Array.isArray(e.resi)) : [] };
    } catch (e) {
      return { ok: false, list: [] };
    }
  }
  function writeHistory(list) {
    try { localStorage.setItem(HKEY, JSON.stringify(list.slice(0, HMAX))); return true; } catch (e) { return false; }
  }

  // Tandai resi yang pernah dicetak di sesi lain, dan resi yang muncul lebih dari sekali di file yang dimuat
  function applyHistoryFlags() {
    const prior = new Map();
    for (const e of readHistory().list) {
      if (e.id === state.sessionId) continue;
      for (const [resi, pick] of e.resi) if (resi && !prior.has(resi)) prior.set(resi, { at: e.at, pick });
    }
    const count = new Map();
    for (const l of state.labels) if (l.resi) count.set(l.resi, (count.get(l.resi) || 0) + 1);
    for (const l of state.labels) {
      l.printedBefore = l.resi ? prior.get(l.resi) || null : null;
      l.dupCount = l.resi ? count.get(l.resi) : 0;
    }
  }

  function recordHistory(labels, what, pages) {
    const { list } = readHistory();
    const now = new Date().toISOString();
    const old = list.find((e) => e.id === state.sessionId);
    const resi = new Map(old ? old.resi.map((r) => [r[0], r]) : []);
    for (const l of labels) if (!l.orphan && l.resi) resi.set(l.resi, [l.resi, l.pickNo || '', l.courier]);
    const rows = [...resi.values()];
    const couriers = {};
    for (const r of rows) couriers[r[2]] = (couriers[r[2]] || 0) + 1;
    const entry = {
      id: state.sessionId,
      at: old ? old.at : now,
      files: state.files.map((f) => ({ name: f.name, pages: f.pages })),
      picks: [...new Set(rows.map((r) => r[1]).filter(Boolean))].sort(),
      couriers,
      total: rows.length,
      pages,
      actions: [...(old ? old.actions : []), { at: now, what }],
      resi: rows,
    };
    return writeHistory([entry, ...list.filter((e) => e.id !== state.sessionId)]);
  }

  const historyDlg = $('historyDlg');
  const courierText = (c) => COURIER_ORDER.filter((k) => c[k]).map((k) => `${COURIER_LABEL[k]} ${fmt(c[k])}`).join(', ');
  const timeText = (iso) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });

  function renderHistory() {
    const el = $('historyList');
    const { ok, list } = readHistory();
    $('historyClear').disabled = !list.length;
    if (!ok) {
      el.innerHTML = '<div class="empty"><strong>Riwayat tidak bisa dibaca.</strong>Browser ini memblokir penyimpanan data situs (misalnya mode penyamaran). Riwayat baru akan tersimpan setelah penyimpanan diizinkan.</div>';
      return;
    }
    if (!list.length) {
      el.innerHTML = '<div class="empty"><strong>Belum ada riwayat.</strong>Riwayat tercatat otomatis setiap kali Anda mengunduh PDF terurut atau PDF per ekspedisi.</div>';
      return;
    }
    const q = $('historySearch').value.trim().toUpperCase();
    const shown = list.map((e) => {
      if (!q) return { e, hit: null };
      const r = e.resi.find((x) => (x[0] || '').toUpperCase().includes(q));
      if (r) return { e, hit: `Resi ${r[0]} ada di catatan ini` };
      if (e.picks.some((p) => p.includes(q))) return { e, hit: null };
      if (e.files.some((f) => f.name.toUpperCase().includes(q))) return { e, hit: null };
      return null;
    }).filter(Boolean);
    if (!shown.length) {
      el.innerHTML = `<div class="empty"><strong>Tidak ada catatan yang cocok dengan "${esc(q)}".</strong>Resi atau nomor pick ini belum pernah dicetak dari browser ini.</div>`;
      return;
    }
    el.innerHTML = shown.map(({ e, hit }) => `<details class="hist" data-id="${esc(e.id)}"><summary>
        <span class="hist-when">${esc(whenText(e.at))}</span>
        <span class="hist-picks"><span class="pick">${esc(e.picks.join(', ') || 'Tanpa nomor pick')}</span>${hit ? `<span class="hist-hit">${esc(hit)}</span>` : ''}</span>
        <span class="hist-count">${fmt(e.total)} resi, ${fmt(e.pages)} hal.</span>
        <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </summary>
      <div class="hist-body">
        <dl>
          <dt>Diunduh</dt><dd>${e.actions.map((a) => `${esc(timeText(a.at))} ${esc(a.what)}`).join('<br>')}</dd>
          <dt>Ekspedisi</dt><dd>${esc(courierText(e.couriers)) || '-'}</dd>
          <dt>File</dt><dd>${e.files.map((f) => `${esc(f.name)} (${fmt(f.pages)} hal.)`).join('<br>')}</dd>
        </dl>
        <div class="hist-resi" data-resi></div>
        <div class="hist-actions"><button type="button" class="btn btn-small" data-del="${esc(e.id)}">Hapus catatan ini</button></div>
      </div></details>`).join('');
    el.querySelectorAll('details.hist').forEach((d) => d.addEventListener('toggle', () => {
      const box = d.querySelector('[data-resi]');
      if (!d.open || box.childElementCount) return;
      // Daftar resi baru dirender saat catatan dibuka, karena satu catatan bisa berisi ratusan resi
      const e = readHistory().list.find((x) => x.id === d.dataset.id);
      if (!e) return;
      box.innerHTML = `<table class="resi-table"><thead><tr><th class="r" scope="col">No.</th><th scope="col">No. resi</th><th scope="col">No. pick</th><th scope="col">Ekspedisi</th></tr></thead><tbody>` +
        e.resi.map((r, i) => `<tr><td class="r">${i + 1}</td><td class="mono">${esc(r[0])}</td><td class="mono">${esc(r[1] || '-')}</td><td>${esc(COURIER_LABEL[r[2]] || r[2])}</td></tr>`).join('') + '</tbody></table>';
    }));
    el.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
      const e = list.find((x) => x.id === b.dataset.del);
      if (!e || !window.confirm(`Hapus catatan ${whenText(e.at)} (${e.picks.join(', ') || 'tanpa nomor pick'})? Resi di catatan ini tidak akan ditandai "sudah pernah dicetak" lagi.`)) return;
      writeHistory(readHistory().list.filter((x) => x.id !== e.id));
      afterHistoryChange();
      $('historySearch').focus();
    }));
  }

  function afterHistoryChange() {
    renderHistory();
    applyHistoryFlags();
    if (state.labels.length) render();
  }

  $('historyBtn').addEventListener('click', () => {
    renderHistory();
    historyDlg.showModal();
  });
  $('historyClose').addEventListener('click', () => historyDlg.close());
  historyDlg.addEventListener('click', (e) => { if (e.target === historyDlg) historyDlg.close(); });
  historyDlg.addEventListener('close', () => $('historyBtn').focus());
  let hs;
  $('historySearch').addEventListener('input', () => { clearTimeout(hs); hs = setTimeout(renderHistory, 150); });
  $('historyClear').addEventListener('click', () => {
    const n = readHistory().list.length;
    if (!n || !window.confirm(`Hapus semua ${n} catatan riwayat di browser ini? Tindakan ini tidak bisa dibatalkan.`)) return;
    writeHistory([]);
    afterHistoryChange();
    $('historySearch').focus();
  });

  document.body.classList.add('on-start');
  // Untuk pengujian otomatis
  window.__sortirResi = { state, addFiles };
})();
