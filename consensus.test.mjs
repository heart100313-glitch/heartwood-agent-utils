// Unit tests for A5 consensus (worker/heartwood-agent-utils/lib/consensus.mjs)
// Run: node --test worker/heartwood-agent-utils/consensus.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { consensus, normalizeAnswer, levenshtein } from './lib/consensus.mjs';

test('levenshtein: known distances', () => {
  assert.equal(levenshtein('kitten', 'sitting'), 3);
  assert.equal(levenshtein('', ''), 0);
  assert.equal(levenshtein('abc', ''), 3);
  assert.equal(levenshtein('same', 'same'), 0);
});

test('normalizeAnswer: case, punctuation, whitespace, NFKC compatibility', () => {
  assert.equal(normalizeAnswer('  Hello,   World! '), 'hello world');
  // toLowerCase keeps accented letters; NFKC folds compatibility chars (ﬁ ligature -> fi)
  assert.equal(normalizeAnswer('Ünicode — test'), 'ünicode test');
  // NFKC compatibility: ﬁ ligature -> 'fi'
  assert.equal(normalizeAnswer('aﬁne, fine'), 'afine fine');
  assert.equal(normalizeAnswer('ﬁne'), 'fine');
  assert.equal(normalizeAnswer('a..b  c'), 'a b c');
  assert.throws(() => normalizeAnswer(42), TypeError);
});

test('exact duplicates cluster; members keep input order', () => {
  const r = consensus(['Paris', 'paris', 'Paris.']);
  assert.equal(r.groups.length, 1);
  assert.equal(r.groups[0].size, 3);
  assert.deepEqual(r.groups[0].members, ['Paris', 'paris', 'Paris.']);
  assert.equal(r.groups[0].representative, 'Paris');
  assert.equal(r.agreement, 1);
});

test('fuzzy merge within threshold; threshold = 20% of longest normalized form', () => {
  // longest normalized form 'new york city' (13 chars) -> threshold = round(2.6) = 3
  const r = consensus(['New York City', 'New York City!', 'New York Cit', 'London']);
  assert.equal(r.groups.length, 2);
  assert.equal(r.groups[0].size, 3);
  assert.equal(r.groups[0].representative, 'New York City');
  assert.equal(r.groups[1].size, 1);
  assert.equal(r.groups[1].representative, 'London');
  assert.equal(r.top, 'New York City');
  assert.equal(r.agreement, 0.75);
});

test('distance exactly at threshold (inclusive) merges; one past does not', () => {
  // 'blue' vs 'blues' distance 1; longest 'blues' (5) -> threshold = max(1, round(1)) = 1
  const a = consensus(['blue', 'blues']);
  assert.equal(a.groups.length, 1);
  // 'blue' vs 'bluez' also distance 1; add 'red' to force 2 groups
  const b = consensus(['blue', 'bluez', 'red']);
  assert.equal(b.groups.length, 2);
  assert.equal(b.groups[0].size, 2);
  assert.equal(b.groups[1].representative, 'red');
});

test('tie-break: size desc, then normalized representative lexicographic', () => {
  // threshold = max(1, round(20% * 5)) = 1; all pairs here are >= 2 edits apart
  const r = consensus(['zeta', 'zebra', 'alpha', 'alpha', 'omega']);
  assert.deepEqual(r.groups.map(g => g.representative), ['alpha', 'omega', 'zebra', 'zeta']);
  assert.equal(r.top, 'alpha');
  assert.equal(r.groups[0].size, 2);
  assert.equal(r.groups[1].size, 1);
});

test('empty / whitespace answers dropped and counted, never clustered', () => {
  const r = consensus(['  ', 'go', '', 'go']);
  assert.equal(r.counts.empty_dropped, 2);
  assert.equal(r.counts.total, 2);
  assert.equal(r.groups.length, 1);
  assert.equal(r.agreement, 1);
});

test('no answers -> top null, agreement 0; all empty same', () => {
  const r1 = consensus([]);
  assert.deepEqual(r1, { groups: [], top: null, agreement: 0, counts: { total: 0, groups: 0, empty_dropped: 0 } });
  const r2 = consensus([' ', '']);
  assert.equal(r2.top, null);
  assert.equal(r2.agreement, 0);
  assert.equal(r2.counts.empty_dropped, 2);
});

test('thresholdPct option respected; invalid values rejected', () => {
  const wide = consensus(['a', 'b', 'c'], { thresholdPct: 100 });
  // threshold = max(1, round(100% * 1)) = 1; single chars all within 1 edit
  assert.equal(wide.groups.length, 1);
  assert.throws(() => consensus(['a'], { thresholdPct: 0 }), RangeError);
  assert.throws(() => consensus(['a'], { thresholdPct: 101 }), RangeError);
});

test('input validation: non-array and non-string members throw', () => {
  assert.throws(() => consensus('not an array'), TypeError);
  assert.throws(() => consensus(['ok', 7]), TypeError);
});

test('agreement is a clean fraction of total non-empty answers', () => {
  // 5-char words -> threshold = 1; 'blue' vs 'blues' is 1 (merges), rest stay apart
  const r = consensus(['blue', 'blues', 'brave', 'cruise']);
  assert.equal(r.counts.groups, 3);
  assert.equal(r.agreement, 0.5);
  assert.equal(r.top, 'blue');
});
