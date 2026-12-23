// A5 consensus: cluster N agent answer strings into groups and report agreement.
// Pure and deterministic: same inputs -> same output, no timestamps, no I/O.
//
// Pipeline:
//   1. normalize(answer) -> canonical form (NFKC, toLowerCase, non-alphanumeric
//      runs collapsed to single spaces, trimmed).
//   2. Exact clusters on normalized forms (input order: first member wins).
//   3. Greedy merge pass, in input order: an exact group is merged into the
//      first existing cluster whose representative's normalized form is within
//      threshold (inclusive) Levenshtein distance of the group's representative.
//      threshold = max(1, round(pct * maxLen / 100)) where maxLen is the longest
//      normalized form and pct defaults to 20. Merging uses representatives
//      only (the first member seen), so cluster growth is bounded and stable.
//
// Output shape:
//   {
//     groups: [{ representative, size, members: [original answers] }],
//     top: representative string of the winning group,
//     agreement: number  in [0,1] = top group size / total non-empty answers,
//     counts: { total, groups, empty_dropped }
//   }
// Group order: size desc, then normalized representative asc (lexicographic),
// then original-input first-seen order. Members keep input order.
// Empty/whitespace-only answers are dropped and counted, never clustered.
// No answers (or all empty) -> groups: [], top: null, agreement: 0.

export function normalizeAnswer(s) {
  if (typeof s !== 'string') throw new TypeError('answers must be strings');
  return s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;
  let prev = new Array(b.length + 1);
  let curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const t = prev; prev = curr; curr = t;
  }
  return prev[b.length];
}

export function consensus(answers, opts) {
  if (!Array.isArray(answers)) throw new TypeError('answers must be an array of strings');
  const thresholdPct = opts && typeof opts.thresholdPct === 'number' ? opts.thresholdPct : 20;
  if (!(thresholdPct > 0 && thresholdPct <= 100)) throw new RangeError('thresholdPct must be in (0,100]');

  const items = []; // {original, norm}
  let emptyDroppedCount = 0;
  for (const a of answers) {
    const norm = normalizeAnswer(a);
    if (norm === '') emptyDroppedCount++;
    else items.push({ original: a, norm });
  }

  const total = items.length;
  if (total === 0) {
    return { groups: [], top: null, agreement: 0, counts: { total: 0, groups: 0, empty_dropped: emptyDroppedCount } };
  }

  const maxLen = items.reduce((m, it) => Math.max(m, it.norm.length), 0);
  const threshold = Math.max(1, Math.round((thresholdPct / 100) * maxLen));

  // Exact clusters, preserving first-seen order.
  const exactMap = new Map(); // norm -> group
  const exactOrder = [];
  for (const it of items) {
    let g = exactMap.get(it.norm);
    if (!g) { g = { rep: it, members: [] }; exactMap.set(it.norm, g); exactOrder.push(g); }
    g.members.push(it);
  }

  // Greedy merge pass (input order) against existing clusters.
  const clusters = []; // {repNorm, rep, members}
  for (const g of exactOrder) {
    const repNorm = g.rep.norm;
    let target = null;
    for (const c of clusters) {
      if (levenshtein(repNorm, c.repNorm) <= threshold) { target = c; break; }
    }
    if (target) target.members.push(...g.members);
    else clusters.push({ repNorm: repNorm, rep: g.rep, members: g.members });
  }

  const groups = clusters.map(c => ({
    representative: c.rep.original,
    size: c.members.length,
    members: c.members.map(m => m.original),
    _key: c.repNorm,
  }));
  groups.sort((a, b) =>
    b.size - a.size || (a._key < b._key ? -1 : a._key > b._key ? 1 : 0));
  for (const g of groups) delete g._key;

  const top = groups.length ? groups[0].representative : null;
  const agreement = total ? groups[0].size / total : 0;
  return {
    groups: groups,
    top,
    agreement,
    counts: { total, groups: groups.length, empty_dropped: emptyDroppedCount },
  };
}
