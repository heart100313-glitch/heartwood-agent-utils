// Unit tests for A1 json-repair (worker/heartwood-agent-utils/lib/json_repair.mjs)
// Run: node --test worker/heartwood-agent-utils/json_repair.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { jsonRepair, extractFirst, canonicalize, dedupChanges } from './lib/json_repair.mjs';

test('already-valid JSON passes through unchanged (validBefore=true, no changes)', () => {
  const src = '{"a": 1, "b": [1, 2, 3], "c": null}';
  const r = jsonRepair(src);
  assert.equal(r.ok, true);
  assert.equal(r.validBefore, true);
  assert.deepEqual(r.changes, []);
  assert.equal(r.repaired, '{"a": 1, "b": [1, 2, 3], "c": null}');
});

test('trailing commas + unquoted keys + single quotes', () => {
  const src = "{'name': 'x', 'n': [1, 2,],}";
  const r = jsonRepair(src);
  assert.equal(r.ok, true);
  assert.equal(r.validBefore, false);
  assert.equal(r.repaired, '{"name": "x", "n": [1, 2]}');
  // single-quoted KEYS go through the single-quote branch, not key_quoted
  assert.ok(r.changes.includes('single_quotes_doubled'));
  assert.ok(!r.changes.includes('key_quoted'));
  assert.ok(r.changes.includes('trailing_comma_removed'));
});

test('comments, NaN/Infinity/-Infinity/undefined -> null', () => {
  const src = '{ // comment\n "a": NaN, "b": Infinity, "c": -Infinity, "d": undefined }';
  const r = jsonRepair(src);
  assert.equal(r.ok, true);
  assert.equal(r.repaired, '{"a": null, "b": null, "c": null, "d": null}');
  assert.ok(r.changes.includes('comment_removed'));
  assert.ok(r.changes.includes('number_literal_to_null'));
});

test('prose-wrapped object is extracted (prose_stripped)', () => {
  const src = 'Sure! Here is the JSON you asked for:\n{"x": 1,}\nHope that helps.';
  const r = jsonRepair(src);
  assert.equal(r.ok, true);
  assert.equal(r.repaired, '{"x": 1}');
  assert.ok(r.changes.includes('prose_stripped'));
});

test('double-encoded JSON string is unwrapped', () => {
  const src = '"{\\"a\\": 1,}"';
  const r = jsonRepair(src);
  assert.equal(r.ok, true);
  assert.equal(r.repaired, '{"a": 1}');
  assert.ok(r.changes.includes('outer_string_unwrapped'));
});

test('string content with braces/comments/quotes is never mangled', () => {
  const src = '{"s": "keep { } [ ] // and \\" as-is"}';
  const r = jsonRepair(src);
  assert.equal(r.ok, true);
  assert.equal(r.validBefore, true);
  assert.equal(r.repaired, src);
});

test('bare word value becomes a string', () => {
  const src = '{"a": hello}';
  const r = jsonRepair(src);
  assert.equal(r.ok, true);
  assert.equal(r.repaired, '{"a": "hello"}');
  assert.ok(r.changes.includes('bare_value_stringified'));
});

test('unreparable input -> ok:false with error, validBefore=false', () => {
  const r = jsonRepair('no json here at all');
  assert.equal(r.ok, false);
  assert.equal(r.validBefore, false);
  assert.ok(r.error.startsWith('unreparable:'));
});

test('nested repair with arrays of objects', () => {
  const src = "{ items: [ {id: 1,}, {id: 2,},], total: 2, }";
  const r = jsonRepair(src);
  assert.equal(r.ok, true);
  assert.equal(r.repaired, '{"items": [{"id": 1}, {"id": 2}], "total": 2}');
});

test('numbers untouched: ints, floats, negatives, exponents', () => {
  const src = '{"a": 1, "b": 2.5, "c": -3, "d": 1e10, "e": 2.5E-3}';
  const r = jsonRepair(src);
  assert.equal(r.ok, true);
  assert.deepEqual(JSON.parse(r.repaired), { a: 1, b: 2.5, c: -3, d: 1e10, e: 0.0025 });
});

test('canonicalize is deterministic and stable', () => {
  const v = { b: [1, { d: null }], a: 'x' };
  assert.equal(canonicalize(v), canonicalize(JSON.parse(JSON.stringify(v))));
  assert.equal(canonicalize(v), '{"b": [1, {"d": null}], "a": "x"}');
});

test('extractFirst handles unbalanced tail and none', () => {
  assert.deepEqual(extractFirst('x [1, [2]] y').text, '[1, [2]]');
  assert.equal(extractFirst('no brackets'), null);
  // unbalanced (never closes) -> null, no throw
  assert.equal(extractFirst('[1, 2'), null);
});

test('dedupChanges preserves first-seen order', () => {
  assert.deepEqual(dedupChanges(['a', 'b', 'a', 'c', 'b']), ['a', 'b', 'c']);
});

test('byte-determinism: same input twice -> identical output', () => {
  const src = "{'a': [1, 2,], 'b': NaN,}";
  const r1 = jsonRepair(src);
  const r2 = jsonRepair(src);
  assert.equal(JSON.stringify(r1), JSON.stringify(r2));
});
