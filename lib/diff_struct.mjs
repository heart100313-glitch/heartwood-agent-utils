// A2 diff-struct: semantic diff of two JS values (JSON, or the flat "key: value"
// YAML-subset parsed by parseFlatMap). Objects are order-insensitive (keys
// visited in sorted order), arrays are order-sensitive (index-aligned).
// Pure and deterministic: same inputs -> same output, no timestamps, no I/O.
//
// Output shape:
//   { added: [{path, value}], removed: [{path, value}],
//     changed: [{path, from, to}],
//     summary: {added, removed, changed} }
// Paths are dotted; root is ''. Array indices are numeric segments. Keys are
// joined literally, so a key containing '.' is ambiguous by design (documented).
// Each output array is sorted lexicographically by path string (so array index
// '10' sorts before '2'; documented quirk, stable and deterministic).

function isArr(v) { return Array.isArray(v); }
function isObj(v) { return v !== null && typeof v === 'object' && !isArr(v); }

function deepEq(x, y) {
  if (Object.is(x, y)) return true;
  if (isArr(x) && isArr(y)) {
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!deepEq(x[i], y[i])) return false;
    return true;
  }
  if (isObj(x) && isObj(y)) {
    const kx = Object.keys(x).sort();
    const ky = Object.keys(y).sort();
    if (kx.length !== ky.length) return false;
    for (let i = 0; i < kx.length; i++) {
      if (kx[i] !== ky[i] || !deepEq(x[kx[i]], y[ky[i]])) return false;
    }
    return true;
  }
  return false;
}

function joinPath(p, k) { return p === '' ? k : p + '.' + k; }

function walk(av, bv, path, added, removed, changed) {
  const aContainer = isArr(av) || isObj(av);
  const bContainer = isArr(bv) || isObj(bv);
  // Leaf or shape mismatch (scalar, or array vs object): compare whole values.
  if (!aContainer || !bContainer || isArr(av) !== isArr(bv)) {
    if (av === undefined) added.push({ path: path, value: bv });
    else if (bv === undefined) removed.push({ path: path, value: av });
    else if (!deepEq(av, bv)) changed.push({ path: path, from: av, to: bv });
    return;
  }
  if (isArr(av)) {
    const n = Math.max(av.length, bv.length);
    for (let i = 0; i < n; i++) {
      const p = joinPath(path, String(i));
      const hasA = i < av.length;
      const hasB = i < bv.length;
      if (hasA && !hasB) removed.push({ path: p, value: av[i] });
      else if (!hasA && hasB) added.push({ path: p, value: bv[i] });
      else walk(av[i], bv[i], p, added, removed, changed);
    }
    return;
  }
  // Plain objects: union of keys in first-seen order, then sorted for
  // determinism (sort of the union preserves first-seen within equals; keys
  // are unique so this is just a stable deterministic order).
  const seen = {};
  const keys = [];
  const all = Object.keys(av).concat(Object.keys(bv));
  for (const k of all) {
    if (!seen[k]) { seen[k] = true; keys.push(k); }
  }
  keys.sort();
  for (const k of keys) {
    const p = joinPath(path, k);
    const hasA = Object.prototype.hasOwnProperty.call(av, k);
    const hasB = Object.prototype.hasOwnProperty.call(bv, k);
    if (hasA && !hasB) removed.push({ path: p, value: av[k] });
    else if (!hasA && hasB) added.push({ path: p, value: bv[k] });
    else walk(av[k], bv[k], p, added, removed, changed);
  }
}

export function diffStruct(a, b) {
  const added = [];
  const removed = [];
  const changed = [];
  walk(a, b, '', added, removed, changed);
  const byPath = (x, y) => (x.path < y.path ? -1 : x.path > y.path ? 1 : 0);
  added.sort(byPath);
  removed.sort(byPath);
  changed.sort(byPath);
  return {
    added: added,
    removed: removed,
    changed: changed,
    summary: { added: added.length, removed: removed.length, changed: changed.length },
  };
}

// Flat "key: value" map parser (the documented YAML subset: no nesting, no
// lists, one key per line; # comments and blank lines allowed). Values:
// null/~/~ , true/false, integers, floats, quoted strings, bare strings.
export function parseFlatMap(text) {
  const out = {};
  const lines = String(text).split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#')) continue;
    const m = line.match(/^([^:]+):\s*(.*)$/);
    if (!m) throw new Error('not a flat map line at line ' + (i + 1) + ': ' + line);
    out[m[1].trim()] = parseScalar(m[2].trim());
  }
  return out;
}

export function parseScalar(s) {
  if (s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (/^-?\d+$/.test(s)) return parseInt(s, 10);
  if (/^-?\d+\.\d*([eE][+-]?\d+)?$/.test(s) || /^-?\.\d+([eE][+-]?\d+)?$/.test(s) || /^-?\d+[eE][+-]?\d+$/.test(s)) {
    return parseFloat(s);
  }
  if ((s.length >= 2 && s.startsWith('"') && s.endsWith('"')) || (s.length >= 2 && s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}
