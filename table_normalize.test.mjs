import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCsv, normalizeTable } from './lib/table_normalize.mjs';

const CSV_FIXTURE = 'name,age,score,active\nAlice,30,92.5,true\nBob,,71,false\nCarla,41,88.25,\n';

test('csv: typed rows, first-wins inference, null tokens', () => {
  const r = normalizeTable(CSV_FIXTURE);
  assert.equal(r.source, 'csv');
  assert.deepEqual(r.columns, [
    { name: 'name', type: 'string' },
    { name: 'age', type: 'integer' },
    { name: 'score', type: 'float' },
    { name: 'active', type: 'boolean' },
  ]);
  assert.deepEqual(r.rows, [
    { name: 'Alice', age: 30, score: 92.5, active: true },
    { name: 'Bob', age: null, score: 71, active: false },
    { name: 'Carla', age: 41, score: 88.25, active: null },
  ]);
  assert.equal(r.warnings.length, 0);
});

test('csv: integer column widens to float when a float cell appears', () => {
  const r = normalizeTable('a,b\n1,2\n2.5,4\n');
  assert.deepEqual(r.columns, [{ name: 'a', type: 'float' }, { name: 'b', type: 'integer' }]);
  assert.deepEqual(r.rows[1], { a: 2.5, b: 4 });
});

test('csv: type collision keeps string and warns (no exception)', () => {
  const r = normalizeTable('x\n7\nhello\n');
  assert.deepEqual(r.columns, [{ name: 'x', type: 'integer' }]);
  assert.deepEqual(r.rows, [{ x: 7 }, { x: 'hello' }]);
  assert.equal(r.warnings.length, 1);
  assert.match(r.warnings[0], /row 2/);
  assert.match(r.warnings[0], /does not match type integer/);
});

test('csv: ragged row throws; empty cell count mismatch is an error', () => {
  assert.throws(() => normalizeTable('a,b\n1\n'), /cells, expected 2/);
  assert.throws(() => normalizeTable('a,b\n1,2,3\n'), /3 cells, expected 2/);
});

test('csv: quoted fields with delimiter and embedded newline', () => {
  const r = normalizeTable('note\n"hello, world"\n"line1\nline2"\n');
  assert.deepEqual(r.rows, [{ note: 'hello, world' }, { note: 'line1\nline2' }]);
});

test('csv: CRLF line endings and UTF-8 BOM', () => {
  const r = normalizeTable('\uFEFFa,b\r\n1,true\r\n');
  assert.deepEqual(r.rows, [{ a: 1, b: true }]);
});

test('csv: unterminated quote throws; single line throws', () => {
  assert.throws(() => normalizeTable('a\n"unterminated\n'), /unterminated/);
  assert.throws(() => normalizeTable('a\n'), /no data rows/);
  assert.throws(() => normalizeTable(''), /empty input/);
});

test('csv: null-token family (null/none/n-a/na/-) -> null in every type', () => {
  const r = normalizeTable('a,b,c,d\nnull,none,n/a,-\n');
  assert.deepEqual(r.rows, [{ a: null, b: null, c: null, d: null }]);
  assert.equal(r.warnings.length, 4);
  for (const w of r.warnings) assert.match(w, /no non-empty values/);
});

test('csv: all-empty column -> type any with warning', () => {
  const r = normalizeTable('a,b\n1,\n2,\n');
  assert.deepEqual(r.columns, [{ name: 'a', type: 'integer' }, { name: 'b', type: 'any' }]);
  assert.deepEqual(r.rows, [{ a: 1, b: null }, { a: 2, b: null }]);
});

test('csv: negative numbers, exponent floats, +/- signs', () => {
  const r = normalizeTable('a,b\n-3,-1.5e2\n+4,6.\n');
  assert.deepEqual(r.rows, [{ a: -3, b: -150 }, { a: 4, b: 6 }]);
  assert.deepEqual(r.columns, [{ name: 'a', type: 'integer' }, { name: 'b', type: 'float' }]);
});

test('csv: duplicate header names are NOT renamed (first wins, documented)', () => {
  const r = normalizeTable('a,a\n1,2\n');
  assert.deepEqual(r.rows, [{ a: 2 }]); // JS object: last wins per row; columns list keeps both
});

test('parseCsv: raw grid shape (no phantom empty line after final newline)', () => {
  assert.deepEqual(parseCsv('a,b\n1,"x,y"\n'), [['a', 'b'], ['1', 'x,y']]);
  assert.deepEqual(parseCsv('a,b\n1,2\n\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('a,b'), [['a', 'b']]); // no newline at all
  assert.deepEqual(parseCsv('a,b\n1,'), [['a', 'b'], ['1', '']]); // trailing comma
  assert.deepEqual(parseCsv(''), []);
});

test('html: thead header + th/td cells + entities', () => {
  const html = '<table><thead><tr><th>Name</th><th>Score</th></tr></thead>'
    + '<tr><td>Al &amp; Co</td><td>90</td></tr>'
    + '<tr><td>Bo&#39;s</td><td>85.5</td></tr></table>';
  const r = normalizeTable(html);
  assert.equal(r.source, 'html');
  assert.deepEqual(r.columns, [{ name: 'Name', type: 'string' }, { name: 'Score', type: 'float' }]);
  assert.deepEqual(r.rows, [
    { Name: 'Al & Co', Score: 90 },
    { Name: "Bo's", Score: 85.5 },
  ]);
  assert.equal(r.warnings.length, 0);
});

test('html: no thead -> first row is header; empty header cell named column_N', () => {
  const html = '<table><tr><td></td><td>B</td></tr><tr><td>7</td><td>true</td></tr></table>';
  const r = normalizeTable(html);
  assert.deepEqual(r.columns, [{ name: 'column_1', type: 'integer' }, { name: 'B', type: 'boolean' }]);
  assert.deepEqual(r.rows, [{ column_1: 7, B: true }]);
});

test('html: inline tags stripped; multiple tables throw', () => {
  const r = normalizeTable('<table><tr><td><b>bold</b> and <i>it</i></td></tr><tr><td>x</td></tr></table>');
  assert.deepEqual(Object.keys(r.rows[0]), ['bold and it']);
  assert.deepEqual(Object.values(r.rows[0]), ['x']);
  assert.equal(r.rows.length, 1);
  assert.throws(
    () => normalizeTable('<table><tr><td>a</td></tr></table><table><tr><td>b</td></tr></table>'),
    /expected exactly one/);
});

test('html: no table throws; ragged row throws; unclosed cell throws', () => {
  assert.throws(() => normalizeTable('<p>no table here</p>'), /expected exactly one/);
  assert.throws(
    () => normalizeTable('<table><tr><td>a</td><td>b</td></tr><tr><td>1</td></tr></table>'),
    /1 cells, expected 2/);
  assert.throws(
    () => normalizeTable('<table><tr><td>a</td></tr></table>'.replace('</td>', '')),
    /unclosed/);
});

test('determinism: same input -> byte-identical output (json bytes, double run)', () => {
  const samples = [
    CSV_FIXTURE,
    'x\n7\nhello\n',
    '<table><thead><tr><th>a</th></tr></thead><tr><td>1.5</td></tr></table>',
  ];
  for (const s of samples) {
    const a = JSON.stringify(normalizeTable(s));
    const b = JSON.stringify(normalizeTable(s));
    assert.equal(a, b);
  }
});
