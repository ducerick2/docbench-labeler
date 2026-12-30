// node tests/test_table.js : grid invariants of the table operations (no DOM needed)
const T = require('../static/table.js');
const assert = require('assert');
function check(t, msg) {          // every slot covered exactly once, spans inside the grid
  const cnt = Array.from({length: t.R}, () => Array(t.C).fill(0));
  for (const x of t.cells) {
    assert(x.rs >= 1 && x.cs >= 1 && x.r + x.rs <= t.R && x.c + x.cs <= t.C, msg + ': span out of grid ' + JSON.stringify(x));
    for (let i = x.r; i < x.r + x.rs; i++) for (let j = x.c; j < x.c + x.cs; j++) cnt[i][j]++;
  }
  for (const row of cnt) for (const v of row) assert.strictEqual(v, 1, msg + ': slot covered ' + v + ' times');
}
let t = T.empty(4, 4); check(t, 'empty');
const at = (t, r, c) => t.cells[T.grid(t)[r][c]];
// merge header "Thời gian" over cols 2-3 and "STT" over rows 0-1
t = T.merge(t, T.expandRange(t, at(t, 0, 2), at(t, 0, 3))); check(t, 'merge cols');
t = T.merge(t, T.expandRange(t, at(t, 0, 0), at(t, 1, 0))); check(t, 'merge rows');
assert.strictEqual(at(t, 1, 0), at(t, 0, 0)); assert.strictEqual(at(t, 0, 3).cs, 2);
// a range that cuts a span grows to contain it
const g = T.expandRange(t, at(t, 1, 0), at(t, 1, 1)); assert.deepStrictEqual(g, {r0: 0, c0: 0, r1: 1, c1: 1});
for (const [name, f] of [['rowAbove0', x => T.insertRow(x, 0)], ['rowMid', x => T.insertRow(x, 1)], ['rowEnd', x => T.insertRow(x, x.R)],
  ['colMid', x => T.insertCol(x, 3)], ['colEnd', x => T.insertCol(x, x.C)], ['delRow0', x => T.deleteRow(x, 0)], ['delRow1', x => T.deleteRow(x, 1)],
  ['delCol2', x => T.deleteCol(x, 2)], ['delCol3', x => T.deleteCol(x, 3)], ['split', x => T.split(x, T.grid(x)[0][2])]]) {
  const n = f(t); check(n, name);
}
let n = T.insertRow(t, 1); assert.strictEqual(at(n, 0, 0).rs, 3, 'span grows over inserted row');
n = T.insertCol(t, 3); assert.strictEqual(at(n, 0, 2).cs, 3, 'span grows over inserted col');
n = T.deleteRow(t, 0); assert.strictEqual(n.R, 3); check(n, 'del anchored span row');
n = T.split(t, T.grid(t)[0][2]); assert.strictEqual(n.cells.length, 15);
// html: thead = leading rows whose cells are all <th>
at(t, 0, 0).head = true;
const h = T.toHtml(t); assert(/<th rowspan="2">/.test(h) && /colspan="2"/.test(h) && /<thead>/.test(h), h);
console.log('table tests ok');
