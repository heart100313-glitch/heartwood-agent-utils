// Unit tests for A2 diff-struct (worker/heartwood-agent-utils/lib/diff_struct.mjs)
// Run: node --test worker/heartwood-agent-utils/diff_struct.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { diffStruct, parseFlatMap, parseScalar } from './lib/diff_struct.mjs';

test('identical values -> empty diff', () => {
  const a = { x: 1, list: [1, { y: true }], s: 'hi' };
  const r = diffStruct(a, JSON.parse(JSON.stringify(a)));
  assert.deepEqual(r, { added: [], removed: [], changed: [], summary: { added: 0, removed: 0, changed: 0 } });
});

test('key added / removed / changed with dotted paths', () => {
  const r = diffStruct({ a: 1, b: { c: 2, d: 3 } }, { b: { c: 9, e: 4 }, f: null });
  // output arrays are sorted lexicographically by path
  assert.deepEqual(r.added, [{ path: 'b.e', value: 4 }, { path: 'f', value: null }]);
  assert.deepEqual(r.removed, [{ path: 'a', value: 1 }, { path: 'b.d', value: 3 }]);
  assert.deepEqual(r.changed, [{ path: 'b.c', from: 2, to: 9 }]);
  assert.deepEqual(r.summary, { added: 2, removed: 2, changed: 1 });
});

test('objects are order-insensitive (key order does not create changes)', () => {
  const r = diffStruct({ a: 1, b: 2 }, { b: 2, a: 1 });
  assert.equal(r.summary.added + r.summary.removed + r.summary.changed, 0);
});

test('arrays are order-sensitive and index-aligned', () => {
  const r = diffStruct([1, 2, 3], [1, 9, 4, 5]);
  assert.deepEqual(r.added, [{ path: '3', value: 5 }]);
  assert.deepEqual(r.changed, [{ path: '1', from: 2, to: 9 }, { path: '2', from: 3, to: 4 }]);
  assert.deepEqual(r.removed, []);
  assert.deepEqual(r.summary, { added: 1, removed: 0, changed: 2 });
});

test('array length shrink -> removed tail', () => {
  const r = diffStruct([1, 2, 3], [1]);
  assert.deepEqual(r.removed, [{ path: '1', value: 2 }, { path: '2', value: 3 }]);
  assert.equal(r.summary.added, 0);
});

test('deeply nested nested-object value change reported at its path', () => {
  const a = { o: { p: { q: { r: [0, { z: 1 }] } } } };
  const b = { o: { p: { q: { r: [0, { z: 2 }] } } } };
  const r = diffStruct(a, b);
  assert.deepEqual(r.changed, [{ path: 'o.p.q.r.1.z', from: 1, to: 2 }]);
  assert.equal(r.summary.added + r.summary.removed, 0);
});

test('shape mismatch (object vs scalar, object vs array) is a single changed at that path', () => {
  const r = diffStruct({ a: { b: 1 }, c: [1, 2] }, { a: 'nope', c: { x: 1 } });
  assert.deepEqual(r.changed, [{ path: 'a', from: { b: 1 }, to: 'nope' }, { path: 'c', from: [1, 2], to: { x: 1 } }]);
});

test('root-level scalars: changed at path ""', () => {
  const r = diffStruct(5, 6);
  assert.deepEqual(r.changed, [{ path: '', from: 5, to: 6 }]);
});

test('nested null vs missing: null value is kept distinct from absent key', () => {
  // present-null on one side, absent on the other -> removed/added, not changed
  const r = diffStruct({ a: null }, {});
  assert.deepEqual(r.removed, [{ path: 'a', value: null }]);
  assert.deepEqual(r.changed, []);
});

test('determinism: two runs are byte-identical; output arrays sorted by path', () => {
  const a = { z: [3, 2, 1], m: { b: true, a: false }, n: 0, s: 'x' };
  const b = { m: { a: true, b: true }, n: 1, t: 'y' };
  const r1 = diffStruct(a, b);
  const r2 = diffStruct(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
  assert.equal(JSON.stringify(r1), JSON.stringify(r2));
  // m: {b:true,a:false} vs {a:true,b:true} -> only m.a changed (b is true on both)
  assert.deepEqual(r1.changed.map((c) => c.path), ['m.a', 'n']);
  assert.deepEqual(r1.added.map((x) => x.path), ['t']);
  assert.deepEqual(r1.removed.map((x) => x.path), ['s', 'z']);
});

test('parseFlatMap: comments, ints, floats, bools, null, quoted + bare strings', () => {
  const m = parseFlatMap([
    '# a comment',
    '',
    'name: heartwood',
    'count: 42',
    'ratio: 0.5',
    'flag: true',
    'off: false',
    'none: null',
    'tilde: ~',
    'quoted: "a b: c"',
    "single: 'd'",
  ].join('\n'));
  assert.deepEqual(m, {
    name: 'heartwood',
    count: 42,
    ratio: 0.5,
    flag: true,
    off: false,
    none: null,
    tilde: null,
    quoted: 'a b: c',
    single: 'd',
  });
});

test('parseFlatMap: non-map line throws with line number; empty -> {}', () => {
  assert.throws(() => parseFlatMap('no colon here'), /line 1/);
  assert.deepEqual(parseFlatMap('# only comment'), {});
});

test('end-to-end: diff two flat maps via parseFlatMap', () => {
  const a = parseFlatMap('a: 1\nb: two\nc: true');
  const b = parseFlatMap('a: 2\nb: two\nd: 3');
  const r = diffStruct(a, b);
  assert.deepEqual(r.added, [{ path: 'd', value: 3 }]);
  assert.deepEqual(r.removed, [{ path: 'c', value: true }]);
  assert.deepEqual(r.changed, [{ path: 'a', from: 1, to: 2 }]);
});

test('parseScalar: bare numbers stay strings when not numeric; negative int ok', () => {
  assert.equal(parseScalar('1.2.3'), '1.2.3');
  assert.equal(parseScalar('-7'), -7);
  assert.equal(parseScalar('v1'), 'v1');
});
