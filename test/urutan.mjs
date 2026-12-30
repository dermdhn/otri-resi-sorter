import assert from 'assert';
import { groupLabels } from '../src/parser.js';

let page = 0;
const label = (courier, ...items) => ({
  courier, fileIndex: 0, firstPage: ++page,
  items: items.map(([name, qty, gift = false]) => ({ name, qty, gift })),
});
const times = (n, ...args) => Array.from({ length: n }, () => label(...args));

const labels = [
  ...times(3, 'SPX', ['Apel', 1]),              // Apel: 3 pcs + 1 di campuran
  ...times(2, 'SPX', ['Beras', 1]),             // Beras: 2 + 8 = 10 pcs
  ...times(2, 'SPX', ['Beras', 4]),
  ...times(1, 'SPX', ['Cuka', 6]),
  ...times(1, 'SPX', ['Apel', 1], ['Duku', 9]),
  ...times(1, 'J&T', ['Apel', 20]),
];
const order = (opts) => groupLabels(labels, opts).map((g) => `${g.courier} ${g.sig}`.trim());
const MIX = 'SPX APEL×1 + DUKU×9';
const JNT = 'J&T APEL×20';

const byName = ['SPX APEL×1', 'SPX BERAS×1', 'SPX BERAS×4', 'SPX CUKA×6', MIX, JNT];
assert.deepEqual(order(), byName, 'bawaan tetap urut nama');
assert.deepEqual(order({ sortBy: 'tidak-dikenal' }), byName);
assert.deepEqual(order({ sortBy: 'pcs' }), ['SPX BERAS×1', 'SPX BERAS×4', 'SPX CUKA×6', 'SPX APEL×1', MIX, JNT]);
assert.deepEqual(order({ sortBy: 'qty' }), ['SPX CUKA×6', 'SPX BERAS×4', 'SPX APEL×1', 'SPX BERAS×1', MIX, JNT]);
assert.deepEqual(order({ sortBy: 'resi' }), ['SPX APEL×1', 'SPX BERAS×1', 'SPX BERAS×4', 'SPX CUKA×6', MIX, JNT]);

// Tanpa pemisahan ekspedisi, total Apel gabungan SPX dan J&T (24 pcs) mengalahkan Beras
assert.deepEqual(order({ sortBy: 'pcs', byCourier: false }),
  ['APEL×1', 'APEL×20', 'BERAS×1', 'BERAS×4', 'CUKA×6', 'APEL×1 + DUKU×9']);

for (const sortBy of ['name', 'pcs', 'qty', 'resi']) {
  const n = groupLabels(labels, { sortBy }).reduce((s, g) => s + g.labels.length, 0);
  assert.equal(n, labels.length, `semua resi tetap ada (${sortBy})`);
}
console.log('OK urutan');
