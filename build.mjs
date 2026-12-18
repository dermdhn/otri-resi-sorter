// Membangun aplikasi menjadi SATU file HTML mandiri (bisa dibuka offline dengan double-click).
import fs from 'fs';
const r = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
// Cegah penutupan tag <script> / komentar HTML di dalam kode yang di-inline
const safe = (js) => js.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

const parser = r('./src/parser.js').replace(/^export\s+/gm, '');
const dataUri = (p, type) => `data:${type};base64,${fs.readFileSync(new URL(p, import.meta.url)).toString('base64')}`;
let html = r('./src/index.html');
const parts = {
  // Ikon tab ditanam sebagai data URI supaya tetap muncul saat dibuka offline
  '/*__ICON_SVG__*/': dataUri('./src/icon.svg', 'image/svg+xml'),
  '/*__ICON_PNG__*/': dataUri('./src/icon-32.png', 'image/png'),
  '/*__ICON_APPLE__*/': dataUri('./src/apple-touch-icon.png', 'image/png'),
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

// Portal Gudang Otri: halaman utama "/", memakai gaya dan ikon yang sama
let portal = r('./src/portal.html');
for (const k of ['/*__STYLE__*/', '/*__ICON_SVG__*/', '/*__ICON_PNG__*/', '/*__ICON_APPLE__*/']) portal = portal.split(k).join(parts[k]);
fs.writeFileSync(new URL('./dist/index.html', import.meta.url), portal);
console.log('dist/index.html', (portal.length / 1024).toFixed(0), 'KB');
