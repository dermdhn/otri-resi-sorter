import pdfjs from 'pdfjs-dist/legacy/build/pdf.js';
import fs from 'fs';
import { parseDocument, groupLabels } from '../src/parser.js';
const files = process.argv.slice(2);
let all = [], orphans = 0;
for (const [i, f] of files.entries()) {
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(f)), verbosity: 0 }).promise;
  const r = await parseDocument(doc, i, f.split('/').pop());
  all.push(...r.labels); orphans += r.orphans.length;
  console.log(f.split('/').pop(), 'pages', doc.numPages, 'labels', r.labels.length, 'orphans', r.orphans.length,
    'pagesCovered', r.labels.reduce((s,l)=>s+l.pages.length,0));
}
const warn = all.filter(l => l.warnings.length);
console.log('total labels', all.length, 'warnings', warn.length);
for (const l of warn.slice(0, 20)) console.log(' !', l.fileName, l.firstPage, l.resi, l.warnings, JSON.stringify(l.items));
console.log('continued', all.filter(l=>l.continued).map(l=>`${l.resi}:${l.pages.length}`).join(' '));
const byC = {}; for (const l of all) byC[l.courier] = (byC[l.courier]||0)+1; console.log(byC);
const groups = groupLabels(all, { byCourier: true });
console.log('groups', groups.length);
for (const g of groups) console.log(`${g.courier.padEnd(7)} ${String(g.labels.length).padStart(3)}x  qty=${g.qty} ${g.mixed?'[MIX] ':''}${g.sig.slice(0,150)}`);
if (process.env.DUMP) fs.writeFileSync(process.env.DUMP, JSON.stringify(all, null, 1));
