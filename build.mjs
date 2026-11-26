// Membangun aplikasi menjadi SATU file HTML mandiri (bisa dibuka offline dengan double-click).
import fs from 'fs';
const r = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
// Cegah penutupan tag <script> / komentar HTML di dalam kode yang di-inline
const safe = (js) => js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

const parser = r('./src/parser.js').replace(/^export\s+/gm, '');
let html = r('./src/index.html');
const parts = {
  '/*__STYLE__*/': r('./src/style.css'),
  '/*__PDF_WORKER__*/': safe(r('./node_modules/pdfjs-dist/legacy/build/pdf.worker.min.js')),
  '/*__PDFJS__*/': safe(r('./node_modules/pdfjs-dist/legacy/build/pdf.min.js')),
  '/*__PDFLIB__*/': safe(r('./node_modules/pdf-lib/dist/pdf-lib.min.js')),
  '/*__PARSER__*/': safe(parser),
  '/*__APP__*/': safe(r('./src/app.js')),
};
for (const [k, v] of Object.entries(parts)) html = html.split(k).join(v);
fs.mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
fs.writeFileSync(new URL('./dist/sortir-resi.html', import.meta.url), html);
console.log('dist/sortir-resi.html', (html.length / 1024 / 1024).toFixed(2), 'MB');
