// Uji kasus resi terpotong: tabel produk berlanjut ke halaman berikutnya + halaman kosong + halaman yatim.
import pdfjs from 'pdfjs-dist/legacy/build/pdf.js';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import fs from 'fs';
import assert from 'assert';
import { parseDocument, groupLabels } from '../src/parser.js';

const src = await PDFDocument.load(fs.readFileSync(process.argv[2]));
const out = await PDFDocument.create();
const font = await out.embedFont(StandardFonts.Helvetica);
const [w, h] = [283.465, 425.197];
const txt = (pg, s, x, y) => pg.drawText(s, { x, y, size: 7, font });

out.addPage([w, h]);                                      // 1: halaman kosong di awal (yatim)
const [p1, p2] = await out.copyPages(src, [0, 1]);
out.addPage(p1);                                          // 2: label asli (2 item)
const c = out.addPage([w, h]);                            // 3: lanjutan dengan baris produk
txt(c, 'Tea Sachet 9mL -', 21.9, 400);                    //    potongan nama baris sebelumnya (tanpa nomor)
txt(c, 'Produk Lanjutan Uji Coba', 21.9, 380); txt(c, 'Isi 3 pcs -', 21.9, 372);
txt(c, '2', 263.8, 376); txt(c, '81999999', 206.1, 376); txt(c, '3', 7.7, 376);
txt(c, 'PICK-000000001', 7.7, 340); txt(c, 'Total', 218.9, 335); txt(c, 'Qty:', 237.6, 335); txt(c, '4', 263.8, 335);
out.addPage([w, h]);                                      // 4: halaman kosong (setengah resi)
out.addPage(p2);                                          // 5: label berikutnya
fs.writeFileSync('/tmp/claude-0/-home-user/e24005fa-80a0-5a5b-9853-8892c4e22acd/scratchpad/synthetic.pdf', await out.save());

const doc = await pdfjs.getDocument({ data: await out.save(), verbosity: 0 }).promise;
const { labels } = await parseDocument(doc, 0, 'synthetic.pdf');
for (const l of labels) console.log(l.resi, l.pages.map(p => p.pageIndex + 1), l.items.map(i => `${i.name} x${i.qty}`), l.warnings);
assert.equal(labels.length, 3);
assert.ok(labels[0].orphan);
assert.deepEqual(labels[1].pages.map(p => p.pageIndex + 1), [2, 3, 4]);
assert.equal(labels[1].items.length, 3);
assert.ok(labels[1].items[2].name.includes('Produk Lanjutan Uji Coba Isi 3 pcs'));
assert.equal(labels[1].items[2].qty, 2);
assert.deepEqual(labels[2].pages.map(p => p.pageIndex + 1), [5]);
const total = groupLabels(labels).reduce((s, g) => s + g.labels.reduce((t, l) => t + l.pages.length, 0), 0);
assert.equal(total, 5, 'semua halaman harus tetap ada');
console.log('OK synthetic');
