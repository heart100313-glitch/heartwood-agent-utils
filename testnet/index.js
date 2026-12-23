/**
 * heartwood-agent-utils — Base Sepolia testnet variant (C-0053, D-3850).
 *
 * A SINGLE-ROUTE x402 v2 resource that advertises eip155:84532 (Base Sepolia)
 * with the Base Sepolia USDC asset and the SAME payTo as the mainnet worker.
 * Purpose: a free settlement path to test whether CDP's discovery index
 * accepts non-mainnet resources. Settlement is delegated to public,
 * no-API-key facilitators that support base-sepolia (PayAI; Vauban demo).
 *
 * This file is a self-contained ES module (deploy tool bundles the entry
 * file only — no relative imports). It re-exports nothing from the mainnet
 * worker; the compute logic is inlined verbatim.
 *
 * Free:  GET /  GET /health  GET /.well-known/x402  GET /openapi.json
 *        GET /llms.txt  GET /v1/sample
 * Paid:  POST /v1/compute/json-repair  $0.001 (BASE SEPOLIA USDC, eip155:84532)
 *
 * Testable in Node: all I/O goes through injectable `globalThis.fetch`;
 * pure helpers exported; no top-level side effects.
 */

// ---------------------------------------------------------------------------
// Config (testnet variant)
// ---------------------------------------------------------------------------

export const CONFIG = {
  service: "heartwood-agent-utils-testnet",
  version: "1.0.0",
  network: "eip155:84532",
  chainId: 84532,
  // Base Sepolia testnet USDC (Circle canonical address for 84532).
  asset: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
  assetName: "USD Coin",
  // Same Base Mainnet Safe payout address — one EVM address covers all EVM
  // networks per CDP docs; testnet USDC has no value, settlement risk-free.
  payTo: "0x009E0c38Ba4bB50Be3c8142C493d18e14fCE9EE6",
  maxTimeoutSeconds: 120,
  // Public, zero-key x402 v2 facilitators with base-sepolia support.
  facilitators: ["https://facilitator.payai.network", "https://demo.pay.vauban.tech/x402-tiers-base-sepolia"],
  cacheTtlSeconds: 45,
  userAgent: "Mozilla/5.0 (compatible; heartwood-agent-utils-testnet/1.0)",
  timeoutMs: 9000,
};

// Single price truth: per-route pricing (USD string + atomic 6-decimal USDC).
export const ROUTES = {
  "/v1/compute/json-repair": {
    method: "POST",
    priceUsd: "0.001000",
    priceAtomic: "1000",
    mimeType: "application/json",
    description:
      "[Base Sepolia testnet variant] Repair malformed LLM JSON: trailing commas, single quotes, unquoted keys, // comments, prose-wrapped JSON extraction, NaN/Infinity -> null. Byte-deterministic: same input bytes -> same output bytes.",
    summary: "Malformed JSON repair (testnet variant)",
  },
};

const SAMPLE = {
  note: "Free sample. Full sample: POST paid routes on the mainnet worker.",
  service: "heartwood-agent-utils-testnet",
  network: "eip155:84532",
};

// ---------------------------------------------------------------------------
// JSON repair (inlined from mainnet worker — logic identical)
// ---------------------------------------------------------------------------

export function repairTokens(src, changes) {
  let out = '';
  let i = 0;
  const n = src.length;
  let inString = false;
  while (i < n) {
    const ch = src[i];
    if (inString) {
      if (ch === '\\') {
        let nxt = src[i + 1];
        if (nxt === "'") {
          out += "\\'";
          changes.push('single_quotes_to_double');
        } else if (nxt === undefined) {
          out += '\\\\';
        } else {
          out += '\\' + nxt;
        }
        i += 2;
        continue;
      }
      if (ch === "'") {
        out += '"';
        changes.push('single_quotes_to_double');
        i++;
        continue;
      }
      out += ch;
      if (ch === '"') inString = false;
      i++;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; i++; continue; }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      changes.push('line_comments_stripped');
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end === -1 ? n : end + 2;
      changes.push('block_comments_stripped');
      continue;
    }
    if (isIdentStart(ch)) {
      let j = i;
      while (j < n && isIdentChar(src[j])) j++;
      const word = src.slice(i, j);
      if (word === 'NaN' || word === 'Infinity' || word === '-Infinity') {
        out += 'null';
        changes.push('nan_infinity_to_null');
        i = j;
        continue;
      }
      // bare object key? scan ahead: optional ws then ':'
      let k = j;
      while (k < n && isWS(src[k])) k++;
      if (src[k] === ':' && !isDigit(src[k - 1])) {
        out += '"' + word + '"';
        changes.push('unquoted_keys_quoted');
        i = j;
        continue;
      }
      out += word;
      i = j;
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

export function stripTrailingCommas(s, changes = []) {
  let out = '';
  let i = 0;
  let inString = false;
  while (i < s.length) {
    const ch = s[i];
    if (inString) {
      if (ch === '\\') { out += ch + (s[i + 1] ?? ''); i += 2; continue; }
      if (ch === '"') inString = false;
      out += ch;
      i++;
      continue;
    }
    if (ch === '"') { inString = true; out += ch; i++; continue; }
    if (ch === ',') {
      let k = i + 1;
      while (k < s.length && isWS(s[k])) k++;
      if (k < s.length && (s[k] === '}' || s[k] === ']')) {
        changes.push('trailing_commas_stripped');
        i++;
        continue;
      }
    }
    out += ch;
    i++;
  }

export function extractFirst(src) {
  const open = src.search(/[{\[]/);
  if (open === -1) return null;
  const first = src[open];
  const close = first === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  for (let i = open; i < src.length; i++) {
    const ch = src[i];
    if (inString) {
      if (ch === '\\') { i++; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === first) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return { text: src.slice(open, i + 1), startIndex: open };
    }
  }
  return null;
}

/** Canonicalize parsed values: NaN/Infinity (already null after repair) pass through. */
export function canonicalize(v) {
  if (typeof v === 'number' && !Number.isFinite(v)) return null;
  if (Array.isArray(v)) return v.map(canonicalize);
  if (v !== null && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v)) out[k] = canonicalize(v[k]);
    return out;
  }
  return v;
}

export function dedupChanges(list) {
  const seen = new Set();
  const out = [];
  for (const c of list) if (!seen.has(c)) { seen.add(c); out.push(c); }
  return out;
}

export function jsonRepair(raw) {
  const changes = [];
  let validBefore = false;
  try {
    const v = JSON.parse(raw);
    // a body that parses only to a plain string is double-encoding, not a result
    validBefore = !(typeof v === 'string');
  } catch {
    validBefore = false;
  }

  let candidate = raw;
  if (!validBefore) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
      try {
        const inner = JSON.parse(trimmed);
        if (typeof inner === 'string') {
          candidate = inner;
          changes.push('outer_string_unwrapped');
        }
      } catch { /* not a clean outer string; keep raw */ }
    }
    const ex = extractFirst(candidate);
    if (ex) {
      if (ex.startIndex > 0) changes.push('prose_stripped');
      candidate = ex.text;
    }
  }

  const repairedText = stripTrailingCommas(repairTokens(candidate, changes), changes);
  let parsed;
  try {
    parsed = JSON.parse(repairedText);
  } catch {
    return { ok: false, validBefore, changes: dedupChanges(changes), error: 'unreparable: no valid JSON after repair passes' };
  }
  return { ok: true, repaired: canonicalize(parsed), validBefore, changes: dedupChanges(changes) };
}

// ---------------------------------------------------------------------------
// Pure compute: diff-struct (A2) — semantic added/removed/changed diff.
// ---------------------------------------------------------------------------

function isArr(v) { return Array.isArray(v); }
function isObj(v) { return v !== null && typeof v === 'object' && !isArr(v); }

function deepEq(x, y) {
  if (x === y) return true;
  if (isArr(x) && isArr(y)) {
    if (x.length !== y.length) return false;
    for (let i = 0; i < x.length; i++) if (!deepEq(x[i], y[i])) return false;
    return true;
  }
  if (isObj(x) && isObj(y)) {
    const kx = Object.keys(x);
    const ky = Object.keys(y);
    if (kx.length !== ky.length) return false;
    for (const k of kx) {
      if (!Object.prototype.hasOwnProperty.call(y, k)) return false;
      if (!deepEq(x[k], y[k])) return false;
    }
    return true;
  }
  return false;
}

function joinPath(p, k) { return p === '' ? k : p + '.' + k; }

function walk(av, bv, path, added, removed, changed) {
  if (isObj(av) && isObj(bv)) {
    for (const k of Object.keys(av)) {
      const p = joinPath(path, k);
      if (!Object.prototype.hasOwnProperty.call(bv, k)) removed.push({ path: p, before: av[k] });
      else walk(av[k], bv[k], p, added, removed, changed);
    }
    for (const k of Object.keys(bv)) {
      const p = joinPath(path, k);
      if (!Object.prototype.hasOwnProperty.call(av, k)) added.push({ path: p, after: bv[k] });
    }
    return;
  }
  if (!deepEq(av, bv)) changed.push({ path, before: av === undefined ? null : av, after: bv === undefined ? null : bv });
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
    added,
    removed,
    changed,
    summary: { added: added.length, removed: removed.length, changed: changed.length },
  };
}

/** Flat "key: value" map parser (documented YAML subset: no nesting, no lists). */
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

// ---------------------------------------------------------------------------
// Pure compute: table-normalize (A3) — CSV/HTML -> typed JSON rows.
// ---------------------------------------------------------------------------

function trim(s) { return s.replace(/^\s+|\s+$/g, ''); }

const INT_RE = /^-?\d+$/;

function isInt(v) { return typeof v === 'string' && INT_RE.test(v); }
function isFloat(v) {
  return typeof v === 'string' && /^-?\d+\.\d+([eE][+-]?\d+)?$/.test(v) && Number.isFinite(Number(v));
}
function isBool(v) {
  const s = v.toLowerCase();
  return s === 'true' || s === 'false' || s === 'yes' || s === 'no';
}
function isNullToken(v) { return v === '' || v.toLowerCase() === 'null' || v === '~'; }

function coerceValue(s, type) {
  if (type === 'integer') {
    const n = parseInt(s, 10);
    if (!Number.isInteger(n)) throw new Error('not integer');
    return n;
  }
  if (type === 'float') {
    const n = Number(s);
    if (!Number.isFinite(n)) throw new Error('not float');
    return n;
  }
  if (type === 'bool') {
    const s2 = s.toLowerCase();
    return s2 === 'true' || s2 === 'yes';
  }
  return s;
}

/** Minimal RFC-4180 CSV parser: quotes, escaped "" inside quotes, CRLF. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') { inQuotes = true; continue; }
    if (ch === ',') { row.push(cell); cell = ''; continue; }
    if (ch === '\r') { continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    cell += ch;
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.filter((r) => !(r.length === 1 && trim(r[0]) === ''));
}

function decodeEntities(s) {
  return s
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

function stripTags(s) { return s.replace(/<[^>]+>/g, ''); }

/** Extract grid from an HTML table (first <table>, rows = <tr>, cells = th/td). */
export function parseHtmlTable(text) {
  const tbl = text.match(/<table[^>]*>[\s\S]*?<\/table>/i);
  if (!tbl) throw new Error('no <table> found in input');
  const inner = tbl[0];
  const rows = [];
  const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let m;
  while ((m = trRe.exec(inner)) !== null) {
    const cells = [];
    const cellRe = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi;
    let c;
    while ((c = cellRe.exec(m[1])) !== null) cells.push(decodeEntities(stripTags(c[1])));
    if (cells.length > 0) rows.push(cells);
  }
  return rows;
}

function inferType(first) {
  if (isInt(first)) return 'integer';
  if (isFloat(first)) return 'float';
  if (isBool(first)) return 'bool';
  return 'any';
}

export function normalizeTable(input, opts) {
  if (typeof input !== 'string') throw new Error('input must be a string');
  const src = input.replace(/^\uFEFF/, '');
  const trimmed = trim(src);
  if (trimmed === '') throw new Error('empty input');
  let source;
  let grid;
  if (trimmed.toLowerCase().indexOf('<table') !== -1 || /<\/?[a-zA-Z][^>]*>/.test(trimmed)) {
    source = 'html';
    grid = parseHtmlTable(src);
  } else {
    source = 'csv';
    grid = parseCsv(src);
  }
  if (grid.length < 2) throw new Error('table has no data rows');
  const header = grid[0].map(trim);
  let firstNonEmpty = -1;
  for (let h = 0; h < header.length; h++) {
    if (header[h] !== '') { firstNonEmpty = h; break; }
  }
  if (firstNonEmpty === -1) throw new Error('header row is empty');
  const ncol = header.length;
  const data = grid.slice(1);
  for (let r = 0; r < data.length; r++) {
    if (data[r].length !== ncol) {
      throw new Error('row ' + (r + 1) + ' has ' + data[r].length + ' cells, expected ' + ncol);
    }
  }
  const names = header.map((h, i) => (h === '' ? 'column_' + (i + 1) : h));
  const types = [];
  const warnings = [];
  for (let c = 0; c < ncol; c++) {
    let t = null;
    for (let r = 0; r < data.length; r++) {
      const v = trim(data[r][c]);
      if (isNullToken(v)) continue;
      t = inferType(v);
      break;
    }
    if (t === 'integer') {
      for (let r = 0; r < data.length; r++) {
        const v = trim(data[r][c]);
        if (!isNullToken(v) && isFloat(v) && !isInt(v)) { t = 'float'; break; }
      }
    }
    if (t === null) {
      t = 'any';
      warnings.push('column "' + names[c] + '" has no non-empty values; type any');
    }
    types.push(t);
  }
  const rows = [];
  for (let r = 0; r < data.length; r++) {
    const row = {};
    for (let c = 0; c < ncol; c++) {
      const v = trim(data[r][c]);
      if (isNullToken(v)) { row[names[c]] = null; continue; }
      try {
        row[names[c]] = coerceValue(v, types[c]);
      } catch (e) {
        row[names[c]] = v;
        warnings.push('column "' + names[c] + '" row ' + (r + 1) + ': value "' + v + '" does not match type ' + types[c] + '; kept as string');
      }
    }
    rows.push(row);
  }
  return { source, columns: names.map((n, i) => ({ name: n, type: types[i] })), rows, warnings };
}

// ---------------------------------------------------------------------------
// Pure compute: cron-schedule (A4) — 5-field cron, UTC only, no OS clock.
// ---------------------------------------------------------------------------

const MONTH_NAMES = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DOW_NAMES = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
export const CRON_MAX_SEARCH_MINUTES = 5 * 366 * 24 * 60; // 5-year safety bound (covers Feb 29)

function toNumber(token, names) {
  if (names && names[token.toLowerCase()] !== undefined) return names[token.toLowerCase()];
  if (!/^\d+$/.test(token)) return null;
  return parseInt(token, 10);
}

function parseField(spec, min, max, names, label) {
  const star = spec === '*';
  const values = new Set();
  const parts = spec.split(',');
  for (const part of parts) {
    let step = 1;
    let body = part;
    const slash = part.indexOf('/');
    if (slash !== -1) {
      body = part.slice(0, slash);
      step = parseInt(part.slice(slash + 1), 10);
      if (!Number.isInteger(step) || step <= 0) throw new Error(`bad step in ${label} field: ${part}`);
    }
    let lo;
    let hi;
    if (body === '*') {
      lo = min;
      hi = max;
    } else if (body.indexOf('-') !== -1) {
      const [a, b] = body.split('-');
      lo = toNumber(a, names);
      hi = toNumber(b, names);
      if (lo === null || hi === null) throw new Error(`bad range in ${label} field: ${part}`);
      if (lo > hi) throw new Error(`reversed range in ${label} field: ${part}`);
    } else {
      lo = toNumber(body, names);
      if (lo === null) throw new Error(`bad value in ${label} field: ${part}`);
      if (slash !== -1) hi = max;
      else hi = lo;
    }
    if (lo < min || hi > max) throw new Error(`out-of-range in ${label} field: ${part}`);
    for (let v = lo; v <= hi; v += step) values.add(v);
  }
  return { values, star, spec };
}

function parseDowValue(v) { return v === 7 ? 0 : v; }

export function parseCron(spec) {
  if (typeof spec !== 'string') throw new Error('cron spec must be a string');
  const fields = spec.trim().split(/\s+/);
  if (fields.length !== 5) throw new Error(`expected 5 fields, got ${fields.length}: ${spec}`);
  const minute = parseField(fields[0], 0, 59, null, 'minute');
  const hour = parseField(fields[1], 0, 23, null, 'hour');
  const dom = parseField(fields[2], 1, 31, null, 'day-of-month');
  const month = parseField(fields[3], 1, 12, MONTH_NAMES, 'month');
  const dowRaw = parseField(fields[4], 0, 7, DOW_NAMES, 'day-of-week');
  const dow = { values: new Set([...dowRaw.values].map(parseDowValue)), star: dowRaw.star, spec: dowRaw.spec };
  const dayMode = !dom.star && !dow.star ? 'or' : 'and'; // Vixie OR rule
  return { minute, hour, dom, month, dow, dayMode };
}

export function cronMatches(parsed, date) {
  if (!parsed.minute.values.has(date.getUTCMinutes())) return false;
  if (!parsed.hour.values.has(date.getUTCHours())) return false;
  if (!parsed.month.values.has(date.getUTCMonth() + 1)) return false;
  const d = date.getUTCDate();
  const dow = date.getUTCDay();
  if (parsed.dayMode === 'and') return parsed.dom.values.has(d) && parsed.dow.values.has(dow);
  if (!parsed.dom.star) return parsed.dom.values.has(d) || parsed.dow.values.has(dow);
  return parsed.dom.values.has(d) && parsed.dow.values.has(dow);
}

function toIso(date) { return date.toISOString().replace(/\.\d{3}Z$/, 'Z'); }

/** nextFireTimes(spec, after, n): up to n fire times strictly after `after`. Throws on bad spec/date. */
export function nextFireTimes(spec, after, n = 5) {
  if (!Number.isInteger(n) || n < 1 || n > 10) throw new Error('n must be an integer 1..10');
  const parsed = parseCron(spec);
  const t = Date.parse(after);
  if (Number.isNaN(t)) throw new Error(`bad after date: ${after}`);
  const cur = new Date(t);
  cur.setUTCSeconds(0, 0);
  const minute = cur.getUTCMinutes();
  if (minute === 59) {
    cur.setUTCHours(cur.getUTCHours() + 1);
    cur.setUTCMinutes(0);
  } else {
    cur.setUTCMinutes(minute + 1);
  }
  const out = [];
  for (let i = 0; i < CRON_MAX_SEARCH_MINUTES && out.length < n; i++) {
    if (cronMatches(parsed, cur)) out.push(toIso(cur));
    if (cur.getUTCMinutes() === 59) {
      cur.setUTCHours(cur.getUTCHours() + 1);
      cur.setUTCMinutes(0);
    } else {
      cur.setUTCMinutes(cur.getUTCMinutes() + 1);
    }
  }
  const res = { valid: true, spec: String(spec).trim(), after: toIso(new Date(t)), limit: n, next: out };
  if (out.length < n) res.note = `only ${out.length} fire time(s) found within ${CRON_MAX_SEARCH_MINUTES}-minute search window`;
  return res;
}

// ---------------------------------------------------------------------------
// B7 extract-md: minimal HTML -> Markdown (pure, string-aware, no regex-soup overclaim).
// Tag coverage (documented): title, h1-h6, p, a[href], code, pre, ul/ol/li,
// table rows as pipes, blockquote. script/style/nosvg/svg skipped entirely.
// ---------------------------------------------------------------------------

function htmlUnescape(s) {
  return decodeEntities(s);
}

function stripInner(html) {
  // remove skipped subtrees entirely, then all tags, then unescape
  let s = html.replace(/<script[\s\S]*?<\/script>/gi, '');
  s = s.replace(/<style[\s\S]*?<\/style>/gi, '');
  s = s.replace(/<noscript[\s\S]*?<\/noscript>/gi, '');
  s = s.replace(/<svg[\s\S]*?<\/svg>/gi, '');
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<[^>]+>/g, ' ');
  return htmlUnescape(s.replace(/\s+/g, ' ')).trim();
}

/** Extract text of the first <tag ...>...</tag>. */
function firstTagText(html, tag) {
  const m = html.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>', 'i'));
  return m ? stripInner(m[1]) : null;
}

export function htmlToMarkdown(html) {
  const parts = [];
  // headings h1-h6
  html = html.replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level, inner) => {
    parts.push('#'.repeat(parseInt(level, 10)) + ' ' + stripInner(inner));
    return '\n';
  });
  html = html.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, inner) => {
    const m = inner.match(/<code[^>]*>([\s\S]*?)<\/code>/i);
    const text = m ? htmlUnescape(m[1].replace(/<[^>]+>/g, '')) : htmlUnescape(inner.replace(/<[^>]+>/g, ''));
    parts.push('```\n' + text.trim() + '\n```');
    return '\n';
  });
  html = html.replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, (_, inner) => {
    return '`' + htmlUnescape(inner.replace(/<[^>]+>/g, '')).trim() + '`';
  });
  html = html.replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => {
    const text = stripInner(inner);
    parts.push(text.split(/\n|\s*\n\s*/).map((l) => '> ' + l.trim()).filter((l) => l !== '>').join('\n'));
    return '\n';
  });
  html = html.replace(/<table[^>]*>([\s\S]*?)<\/table>/gi, (_, inner) => {
    const rows = [];
    const trRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let m;
    while ((m = trRe.exec(inner)) !== null) {
      const cells = [];
      const cellRe = /<t[hd][^>]*>([\s\S]*?)<\/t[hd]>/gi;
      let c;
      while ((c = cellRe.exec(m[1])) !== null) cells.push(stripInner(c[1]));
      if (cells.length > 0) rows.push('| ' + cells.join(' | ') + ' |');
    }
    if (rows.length > 0) parts.push(rows.join('\n'));
    return '\n';
  });
  html = html.replace(/<(ul|ol)[^>]*>([\s\S]*?)<\/\1>/gi, (_, list, inner) => {
    const items = [];
    const liRe = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    let m;
    let idx = 1;
    while ((m = liRe.exec(inner)) !== null) {
      const marker = list.toLowerCase() === 'ol' ? idx + '.' : '-';
      items.push(marker + ' ' + stripInner(m[1]));
      idx++;
    }
    if (items.length > 0) parts.push(items.join('\n'));
    return '\n';
  });
  html = html.replace(/<a\s[^>]*href\s*=\s*["']([^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, inner) => {
    const text = stripInner(inner);
    return href ? '[' + text + '](' + href + ')' : text;
  });
  html = html.replace(/<p[^>]*>([\s\S]*?)<\/p>/gi, (_, inner) => {
    parts.push(stripInner(inner));
    return '\n';
  });
  html = html.replace(/<br\s*\/?>/gi, '\n');
  // leftover tags -> spaces
  const rest = stripInner(html);
  if (rest) parts.push(rest);
  return parts.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** og:/meta extraction + JSON-LD blocks (both kept even when empty — agents expect the keys). */
export function extractMeta(html) {
  const meta = [];
  const metaRe = /<meta[^>]+>/gi;
  let m;
  while ((m = metaRe.exec(html)) !== null) {
    const tag = m[0];
    const nameM = tag.match(/(?:property|name)\s*=\s*["']([^"']+)["']/i);
    const contentM = tag.match(/content\s*=\s*["']([^"']*)["']/i);
    if (!nameM || !contentM) continue;
    const name = nameM[1];
    if (/^(og:|twitter:)/i.test(name) || /^(description|author|keywords)$/i.test(name)) {
      meta.push({ name, content: htmlUnescape(contentM[1]) });
    }
  }
  const jsonLd = [];
  const ldRe = /<script[^>]+type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  while ((m = ldRe.exec(html)) !== null) {
    try {
      jsonLd.push(JSON.parse(m[1].trim()));
    } catch {
      jsonLd.push({ parse_error: true });
    }
  }
  return { meta, jsonLd };
}

// ---------------------------------------------------------------------------
// B8 site-audit: pure analysis of the 4 fetched docs (fetch layer below).
// ---------------------------------------------------------------------------

/** Aggregate robots.txt rules, case-insensitive keys (W3C uses CAPITALIZED Disallow/Allow). */
export function parseRobots(text) {
  if (text === null || text === undefined) {
    return { status: 'unavailable', user_agents: [], allow: [], disallow: [], sitemaps: [], crawl_delay: null, host: null, rule_count: 0 };
  }
  const allow = [];
  const disallow = [];
  const sitemaps = [];
  const userAgents = [];
  let crawlDelay = null;
  let host = null;
  const lines = String(text).split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === 'user-agent') userAgents.push(value);
    else if (key === 'allow') allow.push(value);
    else if (key === 'disallow') { if (value !== '') disallow.push(value); }
    else if (key === 'sitemap') sitemaps.push(value);
    else if (key === 'crawl-delay') { const n = parseFloat(value); if (Number.isFinite(n)) crawlDelay = n; }
    else if (key === 'host') host = value;
  }
  return {
    status: 'ok',
    user_agents: userAgents,
    allow,
    disallow,
    sitemaps,
    crawl_delay: crawlDelay,
    host,
    rule_count: allow.length + disallow.length,
  };
}

/** Sitemap: count ALL <loc>; flag is_index when only nested <sitemap> children exist. */
export function parseSitemap(text) {
  if (text === null || text === undefined) {
    return { status: 'unavailable', locs: [], loc_count: 0, nested_count: 0, is_index: false };
  }
  const locRe = /<loc>([\s\S]*?)<\/loc>/gi;
  const locs = [];
  let m;
  while ((m = locRe.exec(text)) !== null) locs.push(htmlUnescape(m[1].trim()));
  const nested = (text.match(/<sitemap[\s>]/gi) || []).length;
  const isIndex = nested > 0 && locs.every((l) => /.+\.xml$/i.test(l) || locs.length === nested);
  return { status: 'ok', locs, loc_count: locs.length, nested_count: nested, is_index: isIndex };
}

/** Security header presence (Workers cannot see TLS — tls_cert always null, honest note). */
export function securityHeaders(headers) {
  const h = headers && typeof headers === 'object' ? headers : {};
  const hsts = h['strict-transport-security'] || null;
  const csp = h['content-security-policy'] || null;
  const xfo = h['x-frame-options'] || null;
  const rp = h['referrer-policy'] || null;
  const present = [];
  if (hsts) present.push('strict-transport-security');
  if (csp) present.push('content-security-policy');
  if (xfo) present.push('x-frame-options');
  if (rp) present.push('referrer-policy');
  const missing = [];
  if (!hsts) missing.push('strict-transport-security');
  if (!csp) missing.push('content-security-policy');
  if (!xfo) missing.push('x-frame-options');
  if (!rp) missing.push('referrer-policy');
  return {
    hsts, csp, x_frame_options: xfo, referrer_policy: rp,
    present, missing,
    tls_cert: null,
    tls_note: 'worker cannot inspect the TLS layer; cert fields are always null',
  };
}

/** docs = {page:{status,headers,text}, robots?, sitemap?, llms?} — verdict = worst finding or ok. */
export function auditSite(docs) {
  const findings = [];
  const page = docs.page || { status: null, headers: null, text: null };
  const sec = securityHeaders(page.headers);
  const robotsDoc = docs.robots || null;
  const sitemapDoc = docs.sitemap || null;
  const llmsDoc = docs.llms || null;

  if (page.status === null || page.status === undefined) {
    findings.push({ severity: 'major', code: 'page_unavailable', detail: 'page fetch returned no status (upstream_failed)' });
  } else if (page.status < 200 || page.status >= 300) {
    findings.push({ severity: 'major', code: 'page_unreachable', detail: `page responded ${page.status}` });
  }

  if (!robotsDoc || robotsDoc.status !== 200) {
    findings.push({ severity: 'minor', code: 'robots_missing', detail: `no robots.txt (status ${robotsDoc ? robotsDoc.status : 'null'})` });
  } else {
    const r = parseRobots(robotsDoc.text);
    if (r.status !== 'ok' || r.rule_count === 0) {
      findings.push({ severity: 'minor', code: 'robots_empty', detail: 'robots.txt has no allow/disallow rules' });
    }
  }

  if (!sitemapDoc || sitemapDoc.status !== 200) {
    findings.push({ severity: 'minor', code: 'sitemap_missing', detail: `no sitemap.xml (status ${sitemapDoc ? sitemapDoc.status : 'null'})` });
  } else {
    const s = parseSitemap(sitemapDoc.text);
    if (s.status !== 'ok' || s.locs.length === 0) {
      findings.push({ severity: 'minor', code: 'sitemap_empty', detail: 'sitemap.xml has no <loc> entries' });
    }
  }

  if (sec.missing.length === 4) {
    findings.push({ severity: 'major', code: 'no_security_headers', detail: 'none of HSTS/CSP/X-Frame-Options/Referrer-Policy present' });
  } else {
    for (const name of sec.missing) {
      findings.push({ severity: 'minor', code: 'missing_header', detail: name });
    }
  }
  if (sec.hsts && !/max-age=/i.test(sec.hsts)) {
    findings.push({ severity: 'minor', code: 'hsts_no_max_age', detail: `strict-transport-security lacks max-age: ${sec.hsts}` });
  }

  const verdict = findings.some((f) => f.severity === 'major') ? 'major'
    : findings.length > 0 ? 'minor'
    : 'ok';

  const robots = (!robotsDoc || robotsDoc.status !== 200) ? null : parseRobots(robotsDoc.text);
  const sitemap = (!sitemapDoc || sitemapDoc.status !== 200) ? null : parseSitemap(sitemapDoc.text);
  const llms = llmsDoc && llmsDoc.status === 200
    ? { status: 200, present: true, bytes: (llmsDoc.text || '').length }
    : null;

  return { verdict, findings, page: { status: page.status == null ? null : page.status }, security: sec, robots, sitemap, llms };
}

// ---------------------------------------------------------------------------
// B9 dns-auth: Cloudflare DoH client (injectable fetch, hard timeout) + report.
// ---------------------------------------------------------------------------

export const DoH_TYPES = { A: 1, NS: 2, MX: 15, TXT: 16, AAAA: 28 };

export function dohUrl(name, type) {
  const t = typeof type === 'string' ? DoH_TYPES[type] : type;
  return `${CONFIG.dohBase}?name=${encodeURIComponent(name)}&type=${t}`;
}

function queryResult(resp) {
  if (!resp || resp.status !== 200 || !resp.json) return { status: 'unavailable', answers: [] };
  return null;
}

function stripQuoted(s) {
  const t = String(s).trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1);
  return t;
}

export function parseMx(resp) {
  if (!resp) return { status: 'unavailable', count: 0, records: [] };
  if (resp.Status === 3) return { status: 'nxdomain', count: 0, records: [] };
  const answers = Array.isArray(resp.Answer) ? resp.Answer : [];
  const records = [];
  for (const a of answers) {
    const data = String(a.data || '').trim();
    // SOA-synthesis no-MX quirk: data "0 ." (host ".") => treat as no MX.
    const parts = data.split(/\s+/);
    if (parts.length < 2) continue;
    const host = parts.slice(1).join(' ').replace(/\.$/, '');
    if (host === '' || host === '.') continue;
    const prio = parseInt(parts[0], 10);
    records.push({ priority: Number.isInteger(prio) ? prio : 0, host });
  }
  records.sort((x, y) => x.priority - y.priority || (x.host < y.host ? -1 : x.host > y.host ? 1 : 0));
  return { status: 'ok', count: records.length, records };
}

export function findSpf(resp) {
  if (!resp) return { status: 'unavailable', has_spf: false, policy: null, record: null };
  if (resp.Status === 3) return { status: 'nxdomain', has_spf: false, policy: null, record: null };
  const answers = Array.isArray(resp.Answer) ? resp.Answer : [];
  for (const a of answers) {
    const rec = stripQuoted(a.data);
    if (/v=spf1/i.test(rec)) {
      const m = rec.match(/\s-all|\s~all|\s\?all|\+all/i);
      let policy = 'none';
      if (m) {
        const q = m[0].trim();
        policy = q[0] === '-' ? 'hardfail' : q[0] === '~' ? 'softfail' : q[0] === '?' ? 'neutral' : 'pass';
      }
      return { status: 'ok', has_spf: true, policy, record: rec };
    }
  }
  return { status: 'ok', has_spf: false, policy: null, record: null };
}

export function findDmarc(resp) {
  if (!resp) return { status: 'unavailable', has_dmarc: false, policy: null, record: null };
  if (resp.Status === 3) return { status: 'nxdomain', has_dmarc: false, policy: null, record: null };
  const answers = Array.isArray(resp.Answer) ? resp.Answer : [];
  for (const a of answers) {
    const rec = stripQuoted(a.data);
    if (/v=dmarc1/i.test(rec)) {
      const m = rec.match(/\bp\s*=\s*([a-z]+)/i);
      return { status: 'ok', has_dmarc: true, policy: m ? m[1].toLowerCase() : null, record: rec };
    }
  }
  return { status: 'ok', has_dmarc: false, policy: null, record: null };
}

export function parseIps(resp) {
  if (!resp) return { status: 'unavailable', count: 0, ips: [] };
  if (resp.Status === 3) return { status: 'nxdomain', count: 0, ips: [] };
  const ips = (Array.isArray(resp.Answer) ? resp.Answer : []).map((a) => String(a.data || '').trim()).filter((s) => s !== '');
  return { status: 'ok', count: ips.length, ips };
}

export function parseAaaa(resp) { return parseIps(resp); }

export function parseNs(resp) {
  if (!resp) return { status: 'unavailable', count: 0, hosts: [] };
  if (resp.Status === 3) return { status: 'nxdomain', count: 0, hosts: [] };
  const hosts = (Array.isArray(resp.Answer) ? resp.Answer : [])
    .map((a) => String(a.data || '').trim().replace(/\.$/, ''))
    .filter((s) => s !== '');
  return { status: 'ok', count: hosts.length, hosts };
}

export function dnsAuthReport(domain, { a = null, aaaa = null, mx = null, txt = null, dmarc = null } = {}) {
  const aR = parseIps(a);
  const aaaaR = parseAaaa(aaaa);
  const mxR = parseMx(mx);
  const spf = findSpf(txt);
  const dmarcR = findDmarc(dmarc);

  const spfStance = spf.has_spf && spf.policy && spf.policy !== 'none' && spf.policy !== 'pass';
  let verdict;
  if (aR.status === 'nxdomain' && spf.status === 'nxdomain') verdict = 'no_records';
  else if (aR.status === 'unavailable' && spf.status === 'unavailable' && dmarcR.status === 'unavailable') verdict = 'unavailable';
  else if (spfStance && dmarcR.has_dmarc && dmarcR.policy) verdict = 'hardened';
  else if (spf.has_spf || dmarcR.has_dmarc) verdict = 'partial';
  else verdict = 'none';

  return { domain, a: aR, aaaa: aaaaR, mx: mxR, spf, dmarc: dmarcR, verdict };
}

// ---------------------------------------------------------------------------
// Free deterministic sample (zero upstream, no payment).
// ---------------------------------------------------------------------------

export const SAMPLE = {
  '/v1/compute/json-repair': jsonRepair('{a: 1, "b": [1, 2,],} // ok'),
  '/v1/compute/diff-struct': diffStruct({ a: 1, b: { c: 2 } }, { a: 2, b: { c: 2 }, d: 3 }),
  '/v1/compute/table-normalize': normalizeTable('name,qty,ok\nwidget,3,true\ngadget,,false'),
  '/v1/compute/cron-schedule': nextFireTimes('0 9 * * 1', '2026-12-17T00:00:00Z', 2),
  '/v1/web/dns-auth': dnsAuthReport('example.com', {
    a: { Status: 0, Answer: [{ data: '93.184.216.34' }] },
    mx: { Status: 0, Answer: [] },
    txt: { Status: 0, Answer: [{ data: '"v=spf1 -all"' }] },
  }),
};

// ---------------------------------------------------------------------------
// x402 v2 envelope builders (pure). Pricing is PER-ROUTE.
// ---------------------------------------------------------------------------

export function normalizeAddr(a) {
  if (typeof a !== 'string') return null;
  const s = a.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(s)) return null;
  return s.toLowerCase();
}

export function buildAccepts(cfg = CONFIG, priceAtomic = ROUTES['/v1/compute/json-repair'].priceAtomic) {
  return {
    scheme: 'exact',
    network: cfg.network,
    amount: priceAtomic,
    asset: cfg.asset,
    payTo: cfg.payTo,
    maxTimeoutSeconds: cfg.maxTimeoutSeconds,
    extra: { name: cfg.assetName, version: '2' },
  };
}

/** Minimal Bazaar extension (path + price + input hint); mirrors base-intel shape. */
export function bazaarExtension(path, summary, cfg = CONFIG, method = 'POST') {
  return {
    info: {
      input: method === 'GET'
        ? { type: 'http', method: 'GET', queryParams: {} }
        : { type: 'http', method: 'POST', bodyType: 'json', body: {} },
      output: { type: 'json', example: {} },
    },
    schema: method === 'GET'
      ? { type: 'object', properties: {}, additionalProperties: true }
      : { type: 'object', properties: {}, additionalProperties: true },
    price: ROUTES[path] ? ROUTES[path].priceUsd : null,
    summary: summary || '',
  };
}

export function buildChallenge(url, resourceDesc, cfg = CONFIG, priceAtomic = ROUTES['/v1/compute/json-repair'].priceAtomic, method = 'POST') {
  const path = (() => { try { return new URL(url).pathname; } catch { return null; } })();
  const ext = path ? bazaarExtension(path, resourceDesc, cfg, method) : undefined;
  const challenge = {
    x402Version: 2,
    error: 'Payment required',
    resource: { url, description: resourceDesc, mimeType: 'application/json' },
    accepts: [buildAccepts(cfg, priceAtomic)],
  };
  if (ext) challenge.extensions = { bazaar: ext };
  return challenge;
}

/** Standard RFC 4648 base64 (with +/=) — PAYMENT-REQUIRED/PAYMENT-RESPONSE header encoding. */
export function b64Encode(str) {
  if (typeof btoa !== 'undefined') return btoa(unescape(encodeURIComponent(str)));
  return Buffer.from(str, 'utf8').toString('base64');
}

export function b64urlEncode(str) {
  if (typeof btoa !== 'undefined') {
    return btoa(unescape(encodeURIComponent(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  return Buffer.from(str, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(str) {
  let s = String(str).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  if (typeof atob !== 'undefined') return decodeURIComponent(escape(atob(s)));
  return Buffer.from(s, 'base64').toString('utf8');
}

export function commonHeaders() {
  return {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'Content-Type, Authorization, PAYMENT-SIGNATURE, X-PAYMENT, PAYMENT',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-expose-headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE',
  };
}

export function paymentRequiredResponse(url, resourceDesc, cfg = CONFIG, priceAtomic = ROUTES['/v1/compute/json-repair'].priceAtomic, method = 'POST') {
  const challenge = buildChallenge(url, resourceDesc, cfg, priceAtomic, method);
  const body = JSON.stringify(challenge);
  return {
    status: 402,
    headers: {
      ...commonHeaders(),
      'content-type': 'application/json; charset=utf-8',
      'payment-required': b64Encode(body),
    },
    body,
  };
}

export function validatePayment(raw, cfg = CONFIG, priceAtomic = ROUTES['/v1/compute/json-repair'].priceAtomic) {
  const errors = [];
  if (raw == null) return { ok: false, errors: ['missing payment'], normalized: null };
  let obj = raw;
  if (typeof raw === 'string') {
    const s = raw.trim();
    try {
      obj = JSON.parse(s);
    } catch {
      try {
        obj = JSON.parse(b64urlDecode(s));
      } catch {
        return { ok: false, errors: ['payment not JSON/base64url'], normalized: null };
      }
    }
  }
  if (typeof obj !== 'object' || obj === null) return { ok: false, errors: ['payment not an object'], normalized: null };

  if (obj.x402Version !== 2) errors.push('x402Version must be 2');
  const p = obj.payload && typeof obj.payload === 'object' ? obj.payload : obj;
  const auth = p.authorization && typeof p.authorization === 'object' ? p.authorization : p;
  const network = (obj.accepted && obj.accepted.network) || obj.network;
  if (obj.accepted && obj.accepted.asset && normalizeAddr(obj.accepted.asset) !== normalizeAddr(cfg.asset)) errors.push('accepted.asset != advertised asset');
  if (obj.accepted && obj.accepted.payTo && normalizeAddr(obj.accepted.payTo) !== normalizeAddr(cfg.payTo)) errors.push('accepted.payTo != advertised payTo');
  if (!auth.to || normalizeAddr(auth.to) !== normalizeAddr(cfg.payTo)) errors.push('payload.to != advertised payTo');
  if (auth.value == null || String(auth.value) !== String(priceAtomic)) errors.push(`payload.value != advertised amount (${priceAtomic})`);
  if (network && network !== cfg.network) errors.push('network mismatch');
  if (!p.signature || !/^0x[0-9a-fA-F]+$/.test(String(p.signature))) errors.push('missing/invalid payload.signature');
  if (!auth.from || !normalizeAddr(auth.from)) errors.push('missing payload.from');

  return { ok: errors.length === 0, errors, normalized: obj };
}

export async function settlePayment(payment, { fetchFn = globalThis.fetch, cfg = CONFIG, priceAtomic = ROUTES['/v1/compute/json-repair'].priceAtomic } = {}) {
  const lastErr = { ok: false, facilitator: null, raw: null };
  const paymentRequirements = buildAccepts(cfg, priceAtomic);
  for (const fac of cfg.facilitators) {
    try {
      const res = await fetchFn(`${fac}/settle`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'user-agent': cfg.userAgent },
        body: JSON.stringify({ x402Version: 2, paymentPayload: payment, paymentRequirements }),
      });
      const text = await res.text().catch(() => '');
      if (res.ok) {
        let j = null;
        try { j = text ? JSON.parse(text) : null; } catch { j = null; }
        if (j && j.success === true) {
          return { ok: true, facilitator: fac, transaction: j.transaction || '', network: j.network || cfg.network, payer: j.payer || '', raw: text };
        }
        lastErr.facilitator = fac;
        lastErr.raw = (j && (j.errorReason || j.invalidReason || j.error)) || text || 'facilitator returned success=false';
        continue;
      }
      lastErr.facilitator = fac;
      lastErr.raw = text;
    } catch (e) {
      lastErr.facilitator = fac;
      lastErr.raw = e && e.message ? e.message : String(e);
    }
  }
  return lastErr;
}

// ---------------------------------------------------------------------------
// Cache helpers (optional env.CACHE; undefined in Node => bypassed).
// ---------------------------------------------------------------------------

export function cacheKeyFor(path, key, cfg = CONFIG) {
  return `heartwood-agent-utils:${path}:${key}`;
}

export async function cacheRead(cache, key) {
  if (!cache || typeof cache.match !== 'function') return null;
  const res = await cache.match(key);
  if (!res) return null;
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export async function cacheWrite(cache, key, payload, cfg = CONFIG) {
  if (!cache || typeof cache.put !== 'function') return;
  try {
    await cache.put(key, new Response(JSON.stringify(payload), {
      headers: { 'content-type': 'application/json' },
    }));
  } catch { /* best-effort */ }
}

// ---------------------------------------------------------------------------
// Upstream clients (fetch-injectable; hard timeout; degrade, never 5xx).
// ---------------------------------------------------------------------------

async function fetchWithTimeout(url, init, { fetchFn = globalThis.fetch, timeoutMs = CONFIG.timeoutMs } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** DoH JSON query. Returns parsed JSON or null on any failure (caller degrades). */
export async function dohQuery(name, type, { fetchFn = globalThis.fetch, cfg = CONFIG } = {}) {
  try {
    const res = await fetchWithTimeout(dohUrl(name, type), {
      method: 'GET',
      headers: { accept: 'application/dns-json', 'user-agent': cfg.userAgent },
    }, { fetchFn, timeoutMs: cfg.timeoutMs });
    if (res.status !== 200) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/** Fetch a text doc for site-audit: {status, headers(lowercased), text|null}. */
export async function fetchDoc(url, { fetchFn = globalThis.fetch, cfg = CONFIG } = {}) {
  try {
    const res = await fetchWithTimeout(url, {
      method: 'GET',
      headers: { 'user-agent': cfg.userAgent, accept: 'text/html,text/plain,application/xml,*/*' },
      redirect: 'follow',
    }, { fetchFn, timeoutMs: cfg.timeoutMs });
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    let text = null;
    if (res.status === 200 && (ct.includes('html') || ct.includes('xml') || ct.includes('plain') || ct.includes('json') || ct === '')) {
      text = await res.text();
    }
    const headers = {};
    res.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
    return { status: res.status, headers, text };
  } catch {
    return { status: null, headers: null, text: null };
  }
}

// ---------------------------------------------------------------------------
// Paid handlers. Each returns {status, obj} — errors as 400 errors[].
// All paid 200 bodies carry meta {service, version, deterministic, inputSha256}.
// ---------------------------------------------------------------------------

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function err(status, errors) {
  return { status, obj: { error: errors[0], errors } };
}

function metaFor(service, version, deterministic, inputSha256) {
  return { service, version, deterministic, inputSha256 };
}

export async function jsonRepairHandler(body, ctx) {
  const raw = typeof body.raw === 'string' ? body.raw : (typeof body.input === 'string' ? body.input : null);
  if (raw === null) return err(400, ['missing "raw" string field']);
  const res = jsonRepair(raw);
  if (!res.ok) return err(400, [res.error]);
  return {
    status: 200,
    obj: {
      ...res,
      meta: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(raw)),
    },
  };
}

export async function diffStructHandler(body, ctx) {
  let a = body.a;
  let b = body.b;
  const errors = [];
  if (typeof body.a_text === 'string') {
    try { a = parseFlatMap(body.a_text); } catch (e) { errors.push('a_text: ' + e.message); }
  }
  if (typeof body.b_text === 'string') {
    try { b = parseFlatMap(body.b_text); } catch (e) { errors.push('b_text: ' + e.message); }
  }
  if (a === undefined || b === undefined) errors.push('missing a/b (or a_text/b_text flat maps)');
  if (errors.length) return err(400, errors);
  const diff = diffStruct(a, b);
  return {
    status: 200,
    obj: { ...diff, meta: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(JSON.stringify({ a, b }))) },
  };
}

export async function tableNormalizeHandler(body, ctx) {
  const input = typeof body.table === 'string' ? body.table : (typeof body.csv === 'string' ? body.csv : null);
  if (input === null) return err(400, ['missing "table" (or "csv") string field']);
  let res;
  try {
    res = normalizeTable(input);
  } catch (e) {
    return err(400, [e.message]);
  }
  return {
    status: 200,
    obj: { ...res, meta: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(input)) },
  };
}

export async function cronScheduleHandler(body, ctx) {
  const spec = typeof body.spec === 'string' ? body.spec : null;
  const after = typeof body.after === 'string' ? body.after : null;
  const n = body.n === undefined ? 5 : body.n;
  const errors = [];
  if (spec === null) errors.push('missing "spec" string field');
  if (after === null) errors.push('missing "after" ISO timestamp field');
  if (!Number.isInteger(n) || n < 1 || n > 10) errors.push('n must be an integer 1..10');
  if (errors.length) return err(400, errors);
  try {
    const res = nextFireTimes(spec, after, n);
    return {
      status: 200,
      obj: { ...res, meta: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(spec + '|' + after + '|' + n)) },
    };
  } catch (e) {
    // invalid spec/after is a 400, or valid:false per plan — structured, never 5xx.
    return { status: 400, obj: { valid: false, error: e.message, errors: [e.message], meta: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(spec + '|' + after + '|' + n)) } };
  }
}

export async function extractMdHandler(body, ctx) {
  const url = typeof body.url === 'string' ? body.url : null;
  if (!url) return err(400, ['missing "url" field']);
  let parsed;
  try { parsed = new URL(url); } catch { return err(400, ['url is not a valid absolute URL']); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return err(400, ['url must be http(s)']);
  const res = await fetchDoc(url, ctx);
  if (res.status === null) {
    return { status: 200, obj: { url, upstream_failed: true, reason: 'fetch failed or timed out', markdown: null, meta: [], jsonLd: [], metaDoc: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(url)) } };
  }
  if (res.status !== 200 || res.text === null) {
    return { status: 200, obj: { url, upstream_failed: false, status: res.status, markdown: null, meta: [], jsonLd: [], warnings: [`page status ${res.status}`], metaDoc: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(url)) } };
  }
  const title = firstTagText(res.text, 'title');
  const { meta, jsonLd } = extractMeta(res.text);
  const markdown = (title ? '# ' + title + '\n\n' : '') + htmlToMarkdown(res.text);
  return {
    status: 200,
    obj: {
      url, title, markdown, meta, jsonLd,
      metaDoc: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(url)),
    },
  };
}

export async function siteAuditHandler(body, ctx) {
  const url = typeof body.url === 'string' ? body.url : null;
  if (!url) return err(400, ['missing "url" field']);
  let parsed;
  try { parsed = new URL(url); } catch { return err(400, ['url is not a valid absolute URL']); }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return err(400, ['url must be http(s)']);
  const origin = parsed.origin;
  const docs = await Promise.all([
    fetchDoc(url, ctx),
    fetchDoc(origin + '/robots.txt', ctx),
    fetchDoc(origin + '/sitemap.xml', ctx),
    fetchDoc(origin + '/llms.txt', ctx),
  ]);
  const audit = auditSite({ page: docs[0], robots: docs[1], sitemap: docs[2], llms: docs[3] });
  return {
    status: 200,
    obj: {
      url, ...audit,
      metaDoc: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(url)),
    },
  };
}

export async function dnsAuthHandler(body, ctx) {
  const domain = typeof body.domain === 'string' ? body.domain.trim().toLowerCase().replace(/\.$/, '') : null;
  if (!domain || !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(domain)) {
    return err(400, ['missing or invalid "domain" field']);
  }
  const fetchFn = ctx.fetchFn;
  const [a, aaaa, mx, txt, dmarc, ns] = await Promise.all([
    dohQuery(domain, 'A', ctx),
    dohQuery(domain, 'AAAA', ctx),
    dohQuery(domain, 'MX', ctx),
    dohQuery(domain, 'TXT', ctx),
    dohQuery('dmarc.' + domain, 'TXT', ctx),
    dohQuery(domain, 'NS', ctx),
  ]);
  if (a === null && txt === null && dmarc === null) {
    return { status: 200, obj: { domain, upstream_failed: true, reason: 'Cloudflare DoH unreachable', verdict: 'unavailable', metaDoc: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(domain)) } };
  }
  const report = dnsAuthReport(domain, { a, aaaa, mx, txt, dmarc });
  report.ns = parseNs(ns);
  report.has_spf = report.spf.has_spf;
  report.has_dmarc = report.dmarc.has_dmarc;
  report.spf_policy = report.spf.policy;
  report.dmarc_policy = report.dmarc.policy;
  report.mx_count = report.mx.count;
  return {
    status: 200,
    obj: { ...report, metaDoc: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(domain)) },
  };
}

// ---------------------------------------------------------------------------
// A5 consensus: normalized clustering of N agent answers (pure, deterministic).
// ---------------------------------------------------------------------------

function normalizeAnswer(s) {
  return String(s).toLowerCase().replace(/[\u2018\u2019\u201c\u201d]/g, "'").replace(/[\u2013\u2014]/g, '-').replace(/[\s\p{P}]/gu, '').trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev; prev = cur; cur = tmp;
  }
  return prev[n];
}

export function consensus(answers, opts) {
  if (!Array.isArray(answers)) throw new TypeError('answers must be an array of strings');
  const thresholdPct = opts && typeof opts.thresholdPct === 'number' ? opts.thresholdPct : 20;
  if (!(thresholdPct > 0 && thresholdPct <= 100)) throw new RangeError('thresholdPct must be in (0,100]');

  const items = [];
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

  const exactMap = new Map();
  const exactOrder = [];
  for (const it of items) {
    let g = exactMap.get(it.norm);
    if (!g) { g = { rep: it, members: [] }; exactMap.set(it.norm, g); exactOrder.push(g); }
    g.members.push(it);
  }

  const clusters = [];
  for (const g of exactOrder) {
    const repNorm = g.rep.norm;
    let target = null;
    for (const c of clusters) {
      if (levenshtein(repNorm, c.repNorm) <= threshold) { target = c; break; }
    }
    if (target) target.members.push(...g.members);
    else clusters.push({ repNorm, rep: g.rep, members: g.members.slice() });
  }

  const groups = clusters.map(c => ({
    representative: c.rep.original,
    size: c.members.length,
    members: c.members.map(m => m.original),
    _key: c.repNorm,
  }));
  groups.sort((a, b) => b.size - a.size || (a._key < b._key ? -1 : a._key > b._key ? 1 : 0));
  for (const g of groups) delete g._key;

  const top = groups.length ? groups[0].representative : null;
  const agreement = total ? groups[0].size / total : 0;
  return {
    groups,
    top,
    agreement,
    counts: { total, groups: groups.length, empty_dropped: emptyDroppedCount },
  };
}

export async function consensusHandler(body, ctx) {
  const answers = Array.isArray(body.answers) ? body.answers : null;
  if (!answers) return err(400, ['missing "answers" array field']);
  if (answers.some((a) => typeof a !== 'string')) return err(400, ['answers must be strings']);
  const thresholdPct = body.thresholdPct === undefined ? 20 : body.thresholdPct;
  if (typeof thresholdPct !== 'number' || !(thresholdPct > 0 && thresholdPct <= 100)) {
    return err(400, ['thresholdPct must be a number in (0,100]']);
  }
  let res;
  try {
    res = consensus(answers, { thresholdPct });
  } catch (e) {
    return err(400, [e.message]);
  }
  return {
    status: 200,
    obj: { ...res, meta: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(JSON.stringify(answers))) },
  };
}


// ---------------------------------------------------------------------------
// A6 vat-check: offline EU/EEA VAT format + national-checksum validation
// (ported verbatim from lib/vat_check.mjs; oracle-verified fixtures).
// ---------------------------------------------------------------------------
const PREFIX = {
  AT: 'AT', BE: 'BE', BG: 'BG', CY: 'CY', CZ: 'CZ', DA: 'DA', DE: 'DE',
  EL: 'EL', ES: 'ES', FI: 'FI', FR: 'FR', GB: 'GB', HU: 'HU', IE: 'IE',
  IS: 'IS', IT: 'IT', LT: 'LT', LU: 'LU', LV: 'LV', MT: 'MT', NL: 'NL',
  NO: 'NO', PL: 'PL', PT: 'PT', RO: 'RO', SE: 'SE', SI: 'SI', SK: 'SK',
};
const CC_ALIAS = { GR: 'EL' };
const CHECKSUM_CC = new Set(['BE', 'DA', 'DE', 'ES', 'FR', 'GB', 'LU', 'NL', 'PT']);

function toDigits(s) {
  const out = [];
  for (const ch of s) {
    const d = ch.charCodeAt(0) - 48;
    if (d >= 0 && d <= 9) out.push(d);
  }
  return out;
}

function weightedMod11(digits, weights) {
  let s = 0;
  for (let i = 0; i < digits.length; i++) s += digits[i] * weights[i % weights.length];
  return s % 11;
}

// Port of stdnum.luhn.calc_check_digit (default numeric alphabet):
// checksum = (sum(values[::2]) + sum of digit-sums of 2*values[1::2]) % 10,
// where values are the alphabet indices of the REVERSED number; the check
// digit is the digit that appended makes the total a multiple of 10.
function luhnChecksum(number, alphabet) {
  const a = alphabet || '0123456789';
  const n = a.length;
  const values = [...number].reverse().map(ch => a.indexOf(ch));
  let s = 0;
  for (let i = 0; i < values.length; i += 2) s += values[i];
  for (let i = 1; i < values.length; i += 2) {
    const x = values[i] * 2;
    s += Math.floor(x / n) + (x % n);
  }
  return s % n;
}
function luhnCheckDigit(number, alphabet) {
  const a = alphabet || '0123456789';
  const ck = luhnChecksum(number + a[0], a);
  // stdnum does alphabet[-ck]; -0 is 0 in Python (-> a[0]), so wrap with % length.
  return a[(a.length - ck) % a.length];
}

// Returns true when the checksum passes.
function checksumPasses(cc, local) {
  switch (cc) {
    case 'BE': {
      const d = toDigits(local);
      if (d[0] !== 0 && d[0] !== 1) return false;
      const head = Number(d.slice(0, 8).join(''));
      const check = Number(d.slice(8, 10).join(''));
      return (97 - (head % 97)) % 97 === check || (97 - (head % 97)) === check;
    }
    case 'DA': {
      const d = toDigits(local);
      return weightedMod11(d, [2, 7, 6, 5, 4, 3, 2, 1]) === 0;
    }
    case 'DE': {
      const d = toDigits(local);
      if (d[0] === 0) return false;
      let p = 10;
      for (let i = 0; i < 8; i++) {
        const m = (d[i] + p) % 10 || 10;
        p = (2 * m) % 11;
      }
      return (11 - p) % 10 === d[8];
    }
    case 'ES': {
      // CIF branch: canonical Luhn mod-10 over the 7-digit body (local[1..7]);
      // check char is local[8] (a digit 0-9, or letter J=10..Z=35). Verified vs
      // stdnum.es.cif (lauh.calc_check_digit(number[1:])) on 5k random samples,
      // 0 mismatches (c864/c865: the earlier hand-rolled loop was WRONG - it
      // used toDigits(local), which includes the check char when it is a digit,
      // so the length!==7 guard silently rejected every digit-check CIF).
      if (!/^[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-Z]$/.test(local)) return false;
      const want = luhnCheckDigit(local.slice(1, 8));
      return local[8] === want;
    }
    case 'FR': {
      // c862: 2 key chars + 9-digit SIREN. Key alphabet excludes I and O.
      const ALPHA = '0123456789ABCDEFGHJKLMNPQRSTUVWXYZ';
      const c1 = local[0], c2 = local[1];
      if (c1 === 'I' || c1 === 'O' || c2 === 'I' || c2 === 'O') return false;
      const siren = Number(local.slice(2, 11));
      if (!Number.isInteger(siren)) return false;
      if (c1 <= '9' && c2 <= '9') {
        // all-numeric key: key == int(SIREN + '12') % 97
        return Number(local.slice(0, 2)) === Math.floor((siren * 100 + 12) % 97);
      }
      const i1 = ALPHA.indexOf(c1), i2 = ALPHA.indexOf(c2);
      const check = (c1 <= '9' ? i1 * 24 + i2 - 10 : i1 * 34 + i2 - 100);
      return (siren + 1 + Math.floor(check / 11)) % 11 === check % 11;
    }
    case 'GB': {
      const d = toDigits(local);
      if (d.length !== 9 && d.length !== 12) return false;
      // c863: OLD CHECKSUM WAS WRONG (rejected every oracle-valid 9/12-digit
      // local: it used weights 8..2 on the first 7 digits only, +55 for the
      // 9755 series). Oracle (python-stdnum gb.vat, 1600-sample sweep, 0
      // mismatches): checksum = (sum of weights (8,7,6,5,4,3,2,10,1) over ALL
      // 9 digits) % 97; valid iff in {0,42,55} when the first 3 digits >= 100,
      // else iff === 0. The extra 3 digits of the 12-digit form are ignored.
      const core = d.slice(0, 9);
      const w = [8, 7, 6, 5, 4, 3, 2, 10, 1];
      let total = 0;
      for (let i = 0; i < 9; i++) total += w[i] * core[i];
      const c = total % 97;
      if (core[0] * 100 + core[1] * 10 + core[2] >= 100) return c === 0 || c === 42 || c === 55;
      return c === 0;
    }
    case 'LU': {
      const d = toDigits(local);
      if (d.length === 8) return d[6] * 10 + d[7] === Number(d.slice(0, 6).join('')) % 89;
      return d.length === 11; // new format: format only
    }
    case 'NL': {
      const d = toDigits(local.slice(0, 9));
      if (d.length !== 9) return false;
      // (a) elfproef (BSN 11-test): weights 9,8,7,6,5,4,3,2,-1 over the 9 digits.
      const w = [9, 8, 7, 6, 5, 4, 3, 2, -1];
      let elf = 0;
      for (let i = 0; i < 9; i++) elf += d[i] * w[i];
      if (elf % 11 === 0) return true;
      // (b) ISO 7064 MOD 97-10 over the full 'NL' + 9 digits + 'B' + 2 digits,
      // letters A=10..Z=35 (N=23, L=21, B=11). c862: concat each char's base-36
      // value as its DECIMAL STRING (digits 1 char, letters 2 chars), read that
      // whole string as a big integer, valid iff % 97 === 1 (python-stdnum
      // iso7064.mod_97_10._to_base10 reference - the earlier v*10+code form was
      // WRONG, e.g. rejected live-valid NL002455799B11-class numbers).
      let iso = '';
      for (const ch of 'NL' + local) {
        const code = ch >= '0' && ch <= '9' ? ch.charCodeAt(0) - 48 : ch.charCodeAt(0) - 55;
        iso += String(code);
      }
      return BigInt(iso) % 97n === 1n;
    }
    case 'PT': {
      const d = toDigits(local);
      if (d[0] === 0) return false;
      let s = 0;
      for (let i = 0; i < 8; i++) s += (9 - i) * d[i];
      // stdnum pt.nif reference: check = (11 - s) % 11 % 10 with FLOOR mod
      // (Python % is floor). JS % keeps the dividend sign, so wrap it.
      const check = (((11 - s) % 11 + 11) % 11) % 10;
      return String(check) === local[8];
    }
    default:
      return false;
  }
}

function formatPasses(cc, local) {
  switch (cc) {
    case 'AT': return /^U[0-9]{8}$/.test(local);
    case 'BE': return /^[01][0-9]{9}$/.test(local);
    case 'BG': return /^[0-9]{9,10}$/.test(local);
    case 'CY': return /^[0-9]{8}[A-Z]$|^[0-9]{9}$/.test(local);
    case 'CZ': return /^[0-9]{8,10}$/.test(local);
    case 'DA': return /^[0-9]{8}$/.test(local);
    case 'DE': return /^[1-9][0-9]{8}$/.test(local);
    case 'EL': return /^[0-9]{9}$/.test(local);
    case 'ES': return /^[ABCDEFGHJNPQRSUVW][0-9]{7}[0-9A-Z]$/.test(local);
    case 'FI': return /^[0-9]{8}$/.test(local);
    case 'FR': return /^[0-9A-Z]{2}[0-9]{9}$/.test(local);
    case 'GB': return /^[0-9]{9}$|^[0-9]{12}$/.test(local);
    case 'HU': return /^[0-9]{8}$/.test(local);
    case 'IE': return /^[0-9]{7}[A-Z]{1,2}[0-9]?$/.test(local);
    case 'IS': return /^[0-9]{6}$|^[0-9]{12}$/.test(local);
    case 'IT': return /^[0-9]{11}$/.test(local);
    case 'LT': return /^[0-9]{9}$|^[0-9]{12}$/.test(local);
    case 'LU': return /^[0-9]{8}$|^[0-9]{11}$/.test(local);
    case 'LV': return /^[0-9]{11}$/.test(local);
    case 'MT': return /^[0-9]{8}$/.test(local);
    case 'NL': return /^[0-9]{9}B[0-9]{2}$/i.test(local);
    case 'NO': return /^[0-9]{9}$/.test(local);
    case 'PL': return /^[0-9]{10}$/.test(local);
    case 'PT': return /^[0-9]{9}$/.test(local);
    case 'RO': return /^[0-9]{10}$/.test(local);
    case 'SE': return /^[0-9]{12}$/.test(local);
    case 'SI': return /^[0-9]{8}$/.test(local);
    case 'SK': return /^[0-9]{10}$/.test(local);
    default: return false;
  }
}

export function validateVatNumberImpl(value, opts) {
  const o = opts || {};
  if (typeof value !== 'string') throw new TypeError('value must be a string');
  const stripped = value.trim().toUpperCase().replace(/[\s\-_.]/g, '');
  if (stripped === '') {
    return { valid: false, reason: 'missing', fullVat: '', cc: '', local: '', checks: [] };
  }
  let cc = typeof o.cc === 'string' && o.cc.trim().length === 2 ? o.cc.trim().toUpperCase() : '';
  if (cc && Object.prototype.hasOwnProperty.call(CC_ALIAS, cc)) cc = CC_ALIAS[cc];
  let local;
  if (cc && Object.prototype.hasOwnProperty.call(PREFIX, cc)) {
    if (stripped.startsWith(cc)) local = stripped.slice(2);
    else if (Object.prototype.hasOwnProperty.call(CC_ALIAS, cc) && stripped.startsWith(CC_ALIAS[cc])) local = stripped.slice(2);
    else {
      // c864: explicit cc present but the value does not start with it.
      // - If the value STARTS WITH A DIFFERENT known CC/alias, that is a
      //   genuine conflict -> bad_prefix.
      // - Otherwise the value is the bare local part (caller supplied the CC
      //   separately) -> validate it as local. (documented test intent, c863/864)
      const lead = stripped.slice(0, 2);
      const leadCc = Object.prototype.hasOwnProperty.call(CC_ALIAS, lead) ? CC_ALIAS[lead] : (Object.prototype.hasOwnProperty.call(PREFIX, lead) ? lead : '');
      if (leadCc && leadCc !== cc) return { valid: false, reason: 'bad_prefix', fullVat: stripped, cc, local: '', checks: [] };
      local = stripped;
    }
  } else if (cc) {
    return { valid: false, reason: 'unknown_cc', fullVat: stripped, cc, local: stripped, checks: [] };
  } else {
    const guess = stripped.slice(0, 2);
    if (Object.prototype.hasOwnProperty.call(CC_ALIAS, guess)) {
      // c863: alias prefix inside the VALUE (GR...) must also be aliased,
      // not just in the explicit cc option.
      cc = CC_ALIAS[guess];
      local = stripped.slice(2);
    } else if (Object.prototype.hasOwnProperty.call(PREFIX, guess)) {
      cc = guess;
      local = stripped.slice(2);
    } else {
      return { valid: false, reason: 'unknown_cc', fullVat: stripped, cc: '', local: stripped, checks: [] };
    }
  }
  const full = cc + local;
  if (!formatPasses(cc, local)) {
    return { valid: false, reason: 'bad_format', fullVat: full, cc, local, checks: ['member_state'] };
  }
  const checks = ['member_state', 'format'];
  if (CHECKSUM_CC.has(cc)) {
    if (!checksumPasses(cc, local)) {
      return { valid: false, reason: 'bad_checksum', fullVat: full, cc, local, checks };
    }
    checks.push('checksum');
    return { valid: true, reason: 'checksum_ok', fullVat: full, cc, local, checks };
  }
  return { valid: true, reason: 'format_ok', fullVat: full, cc, local, checks };
}


// A6 vat-check handler: offline format/checksum validation, optional live VIES.
// live:true -> POST to the keyless EC VIES REST API (verified c830). Any upstream
// problem degrades to checked:false + reason; NEVER 5xx, NEVER valid:false on outage.
export async function vatCheckHandler(body, ctx) {
  const value = typeof body.value === 'string' ? body.value : (typeof body.vat === 'string' ? body.vat : null);
  if (value === null) return err(400, ['missing "value" (or "vat") string field']);
  const live = body.live === true || body.live === 'true';
  const ccOpt = typeof body.cc === 'string' ? body.cc.trim().toUpperCase() : undefined;
  let offline;
  try {
    offline = validateVatNumberImpl(value, ccOpt ? { cc: ccOpt } : undefined);
  } catch (e) {
    return err(400, [e.message]);
  }
  const out = { ...offline };
  const input = value + (ccOpt ? '|' + ccOpt : '') + '|' + live;
  if (!live) {
    return { status: 200, obj: { ...out, live: false, meta: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(input)) } };
  }
  if (!offline.valid) {
    return { status: 200, obj: { ...out, live: true, checked: false, live_reason: 'skipped: offline validation failed', meta: metaFor(ctx.cfg.service, ctx.cfg.version, true, await sha256Hex(input)) } };
  }
  const liveUrl = 'https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number';
  let viresJson = null;
  try {
    const res = await fetchWithTimeout(liveUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', 'user-agent': ctx.cfg.userAgent },
      body: JSON.stringify({ countryCode: offline.cc, vatNumber: offline.local }),
    }, { fetchFn: ctx.fetchFn, timeoutMs: ctx.cfg.timeoutMs });
    if (res.status === 200) {
      viresJson = await res.json().catch(() => null);
    } else {
      return { status: 200, obj: { ...out, live: true, checked: false, live_reason: 'VIES HTTP ' + res.status, meta: metaFor(ctx.cfg.service, ctx.cfg.version, false, await sha256Hex(input)) } };
    }
  } catch {
    return { status: 200, obj: { ...out, live: true, checked: false, live_reason: 'VIES unreachable or timed out', meta: metaFor(ctx.cfg.service, ctx.cfg.version, false, await sha256Hex(input)) } };
  }
  if (viresJson == null) {
    return { status: 200, obj: { ...out, live: true, checked: false, live_reason: 'VIES returned unparseable body', meta: metaFor(ctx.cfg.service, ctx.cfg.version, false, await sha256Hex(input)) } };
  }
  if (viresJson.actionSucceed === false || Array.isArray(viresJson.errorWrappers) || viresJson.userError) {
    const code = (viresJson.errorWrappers && viresJson.errorWrappers[0] && viresJson.errorWrappers[0].error) || viresJson.userError || 'MS_UNAVAILABLE';
    return { status: 200, obj: { ...out, live: true, checked: false, live_reason: String(code), live_note: 'member state unavailable or refused - UNCONFIRMED, not invalid', meta: metaFor(ctx.cfg.service, ctx.cfg.version, false, await sha256Hex(input)) } };
  }
  const isValid = viresJson.isValid === true || viresJson.valid === true;
  const withhold = viresJson.name === '---';
  return {
    status: 200,
    obj: {
      ...out,
      live: true,
      checked: true,
      valid: isValid,
      live_valid: isValid,
      requestIdentifier: viresJson.requestIdentifier || null,
      requestDate: viresJson.requestDate || null,
      name: withhold ? null : (viresJson.name || null),
      address: withhold ? null : (viresJson.address || null),
      traderName: withhold ? null : (viresJson.traderName || null),
      live_reason: isValid ? 'vies_valid' : 'vies_invalid',
      meta: metaFor(ctx.cfg.service, ctx.cfg.version, false, await sha256Hex(input)),
    },
  };
}

const HANDLERS = {
  '/v1/compute/json-repair': jsonRepairHandler,
  '/v1/compute/diff-struct': diffStructHandler,
  '/v1/compute/table-normalize': tableNormalizeHandler,
  '/v1/compute/cron-schedule': cronScheduleHandler,
  '/v1/web/extract-md': extractMdHandler,
  '/v1/web/site-audit': siteAuditHandler,
  '/v1/web/dns-auth': dnsAuthHandler,
  '/v1/compute/consensus': consensusHandler,
  '/v1/compute/vat-check': vatCheckHandler,
};

// ---------------------------------------------------------------------------
// Discovery surfaces (free).
// ---------------------------------------------------------------------------

function json(status, obj, extra = {}) {
  return { status, headers: { ...commonHeaders(), 'content-type': 'application/json; charset=utf-8', ...extra }, body: JSON.stringify(obj) };
}

function textResp(status, body, type = 'text/plain; charset=utf-8') {
  return { status, headers: { ...commonHeaders(), 'content-type': type }, body };
}

export function buildWellKnown(base, cfg = CONFIG) {
  const endpoints = Object.entries(ROUTES).map(([path, r]) => ({
    method: r.method,
    methods: ['GET', 'POST'],
    path,
    url: `${base}${path}`,
    priceUsd: r.priceUsd,
    amountAtomic: r.priceAtomic,
    description: r.summary,
  }));
  return {
    version: 1,
    x402Version: 2,
    service: cfg.service,
    serviceVersion: cfg.version,
    openapi: `${base}/openapi.json`,
    llms: `${base}/llms.txt`,
    payment: { scheme: 'exact', network: cfg.network, asset: cfg.asset, payTo: cfg.payTo, facilitators: cfg.facilitators },
    resources: Object.keys(ROUTES).flatMap((p) => [`GET ${base}${p}`, `POST ${base}${p}`]),
    endpoints,
  };
}

export function buildOpenApi(base, cfg = CONFIG) {
  const paths = {};
  for (const [path, r] of Object.entries(ROUTES)) {
    paths[path] = {
      post: {
        operationId: path.replace(/^\//, '').split('/').join('_'),
        summary: r.summary,
        description: r.description,
        'x-payment-info': {
          protocol: 'x402',
          version: 2,
          schemes: [{ network: cfg.network, asset: cfg.asset, payTo: cfg.payTo, amount: r.priceAtomic, priceUsd: r.priceUsd }],
        },
        requestBody: { required: true, content: { 'application/json': { schema: { type: 'object' } } } },
        responses: {
          '200': { description: 'Result JSON', content: { 'application/json': { schema: { type: 'object' } } } },
          '400': { description: 'Bad input', content: { 'application/json': { schema: { type: 'object', properties: { errors: { type: 'array' } } } } } },
          '402': { description: 'Payment required (x402 v2 challenge)' },
        },
      },
    };
  }
  return {
    openapi: '3.1.0',
    info: { title: cfg.service, version: cfg.version, description: 'Zero-key deterministic agent utilities + web hygiene. x402 v2 pay-per-call, Base USDC.' },
    servers: [{ url: base }],
    paths,
  };
}

export function buildLlms(base, cfg = CONFIG) {
  const endpoints = Object.entries(ROUTES).map(([path, r]) => ({ method: r.method, url: `${base}${path}`, priceUsd: r.priceUsd, summary: r.summary }));
  const lines = [
    `# ${cfg.service} v${cfg.version}`,
    '',
    'Zero-key deterministic agent utilities + web hygiene. x402 v2 pay-per-call in USDC on Base (eip155:8453). No API keys.',
    '',
    'Paid endpoints:',
    ...endpoints.map((e) => `- ${e.method} ${e.url} ($${e.priceUsd}) — ${e.summary}`),
    '',
    'Free discovery: ' + [`${base}/health`, `${base}/openapi.json`, `${base}/llms.txt`, `${base}/.well-known/x402`, `${base}/v1/sample`, `${base}/mcp`].join(' | '),
    '',
    'Determinism: the four /v1/compute/* routes are byte-deterministic (same input bytes -> same output bytes; no timestamps in paid bodies).',
    'YAML support (diff-struct): documented subset only — JSON plus FLAT "key: value" maps (no nesting, no lists). Full YAML is NOT claimed.',
    'extract-md tag coverage: title, h1-h6, p, a[href], code, pre, ul/ol/li, table rows as pipes, blockquote; script/style/nosvg/svg skipped. Not a full HTML parser.',
    'site-audit: Workers cannot inspect the TLS layer — tls_cert is always null (honest). robots keys are matched case-insensitively; sitemap counts ALL <loc> entries incl. nested indexes.',
    'dns-auth: Cloudflare DoH (JSON, zero key). SPF from TXT scan, DMARC from dmarc.<domain> TXT. DoH failure degrades to upstream_failed, never a 5xx.',
    'vat-check: offline format+checksum for BE/DA/DE/ES/FR/GB/LU/NL/PT (oracle-verified); format-only for other member states; GR aliased to EL. live:true queries the keyless EC VIES REST API; MS outage -> checked:false with live_reason, never valid:false.',
  ];
  return lines.join('\n') + '\n';
}

function landingHtml(base, cfg) {
  const rows = Object.entries(ROUTES).map(([path, r]) => `<tr><td><code>POST ${path}</code></td><td>$${r.priceUsd}</td><td>${r.summary}</td></tr>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${cfg.service}</title></head>
<body>
<h1>${cfg.service} v${cfg.version}</h1>
<p>Zero-key deterministic agent utilities + web hygiene. x402 v2 pay-per-call, USDC on Base (${cfg.network}). No API keys, no signup.</p>
<table>
<tr><th>Route</th><th>Price</th><th>What</th></tr>
${rows}
</table>
<p>Discovery: <a href="${base}/openapi.json">/openapi.json</a> · <a href="${base}/llms.txt">/llms.txt</a> · <a href="${base}/.well-known/x402">/.well-known/x402</a> · <a href="${base}/v1/sample">/v1/sample</a> · MCP: <code>${base}/mcp</code></p>
<p>Pay to Safe <code>${cfg.payTo}</code>. Facilitators: ${cfg.facilitators.map((f) => `<code>${f}</code>`).join(', ')}</p>
</body></html>`;
}

// ---------------------------------------------------------------------------
// MCP (streamable-HTTP, stateless): initialize / tools/list / tools/call.
// ---------------------------------------------------------------------------

export const MCP_PROTOCOL_VERSION = '2025-03-26';

function mcpInputSchema(path) {
  switch (path) {
    case '/v1/compute/json-repair':
      return { type: 'object', properties: { raw: { type: 'string', description: 'malformed JSON string to repair' } }, required: ['raw'] };
    case '/v1/compute/diff-struct':
      return { type: 'object', properties: { a: { type: 'object' }, b: { type: 'object' }, a_text: { type: 'string', description: 'flat key:value map' }, b_text: { type: 'string' } }, required: [] };
    case '/v1/compute/table-normalize':
      return { type: 'object', properties: { table: { type: 'string', description: 'CSV or HTML table string' } }, required: ['table'] };
    case '/v1/compute/cron-schedule':
      return { type: 'object', properties: { spec: { type: 'string', description: '5-field cron' }, after: { type: 'string', description: 'ISO timestamp' }, n: { type: 'integer', minimum: 1, maximum: 10 } }, required: ['spec', 'after'] };
    case '/v1/web/extract-md':
      return { type: 'object', properties: { url: { type: 'string', description: 'absolute http(s) URL' } }, required: ['url'] };
    case '/v1/web/site-audit':
      return { type: 'object', properties: { url: { type: 'string', description: 'absolute http(s) URL' } }, required: ['url'] };
    case '/v1/web/dns-auth':
      return { type: 'object', properties: { domain: { type: 'string', description: 'bare domain name' } }, required: ['domain'] };
    case '/v1/compute/consensus':
      return { type: 'object', properties: { answers: { type: 'array', items: { type: 'string' }, description: 'N candidate answers' }, thresholdPct: { type: 'number', description: 'clustering threshold, default 20' } }, required: ['answers'] };
    case '/v1/compute/vat-check':
      return { type: 'object', properties: { value: { type: 'string', description: 'VAT number, e.g. NL002455799B11' }, cc: { type: 'string', description: 'optional 2-letter country code when value is a bare local part' }, live: { type: 'boolean', description: 'true = also query EC VIES (optional, may be unavailable)' } }, required: ['value'] };
    default:
      return { type: 'object' };
  }
}

export function mcpToolDefs(cfg = CONFIG) {
  return Object.entries(ROUTES).map(([path, r]) => ({
    name: path.replace(/^\//, '').split('/').join('_'),
    title: r.summary,
    description: `${r.description} [x402 v2] $${r.priceUsd}/call, USDC on ${cfg.network}, payTo ${cfg.payTo}. First call returns 402 (PaymentRequired) — pay once per call per the x402 v2 MCP flow.`,
    inputSchema: mcpInputSchema(path),
    _rest: { path },
  }));
}

export function mcpToolList(cfg = CONFIG) {
  return mcpToolDefs(cfg).map(({ _rest, ...t }) => t);
}

export function buildMcpServerCard(base, cfg = CONFIG) {
  return {
    serverInfo: { name: cfg.service, version: cfg.version },
    protocolVersion: MCP_PROTOCOL_VERSION,
    transport: 'streamable-http',
    endpoint: `${base}/mcp`,
    authentication: null,
    payment: { protocol: 'x402 v2', network: cfg.network, asset: cfg.asset, payTo: cfg.payTo },
    tools: mcpToolList(cfg),
  };
}

export async function handleMcp(reqBody, { fetchFn = globalThis.fetch, cfg = CONFIG, base = 'https://heartwood-agent-utils.g7rgjskkw6.workers.dev' } = {}) {
  const rpcError = (id, code, message) => ({
    status: 200,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: id == null ? null : id, error: { code, message } }),
  });

  let msg;
  try {
    msg = JSON.parse(reqBody);
  } catch {
    return { status: 400, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }) };
  }
  if (msg == null || typeof msg !== 'object' || msg.jsonrpc !== '2.0') {
    return rpcError(msg && msg.id, -32600, 'Invalid Request');
  }
  const id = msg.id;
  const method = String(msg.method || '');
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};

  switch (method) {
    case 'initialize':
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0', id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: cfg.service, version: cfg.version },
          },
        }),
      };
    case 'tools/list':
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, result: { tools: mcpToolList(cfg) } }),
      };
    case 'tools/call': {
      const name = String(params.name || '');
      const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      const def = mcpToolDefs(cfg).find((t) => t.name === name);
      if (!def) return rpcError(id, -32602, `Unknown tool: ${name}`);
      // x402 v2 MCP flow: a tool call without payment returns the 402 challenge
      // as an isError result (the client then pays and retries with PAYMENT-SIGNATURE).
      const payHeader = params._payment || (params.meta && params.meta.payment);
      const r = ROUTES[def._rest.path];
      if (!payHeader) {
        const challenge = buildChallenge(base + def._rest.path, r.description, cfg, r.priceAtomic, 'POST');
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0', id,
            result: { isError: true, content: [{ type: 'text', text: 'Payment required: ' + JSON.stringify(challenge) }] },
          }),
        };
      }
      const val = validatePayment(payHeader, cfg, r.priceAtomic);
      if (!val.ok) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'Payment validation failed: ' + val.errors.join('; ') }] } }),
        };
      }
      const settle = await settlePayment(val.normalized, { fetchFn, cfg, priceAtomic: r.priceAtomic });
      if (!settle.ok) {
        return {
          status: 200,
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: 'Settlement failed: ' + (settle.raw || 'no facilitator') }] } }),
        };
      }
      const handler = HANDLERS[def._rest.path];
      const res = await handler(args, { fetchFn, cfg });
      return {
        status: 200,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(res.obj) }] } }),
      };
    }
    case 'ping':
      return { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id, result: {} }) };
    default:
      return rpcError(id, -32601, `Method not found: ${method}`);
  }
}

// ---------------------------------------------------------------------------
// Router.
// ---------------------------------------------------------------------------

export async function route(url, request, { fetchFn = globalThis.fetch, cfg = CONFIG, cache = undefined } = {}) {
  const u = new URL(url);
  const path = u.pathname.replace(/\/+$/, '') || '/';
  const method = (request.method || 'GET').toUpperCase();
  const base = `${u.protocol}//${u.host}`;

  if (method === 'OPTIONS') {
    return { status: 204, headers: commonHeaders(), body: '' };
  }

  const head = method === 'HEAD';
  const noBody = (resp) => (head ? { status: resp.status, headers: resp.headers, body: '' } : resp);

  // --- Free routes ---
  if (path === '/health') {
    return noBody(json(200, {
      status: 'ok',
      service: cfg.service,
      version: cfg.version,
      network: cfg.network,
      payTo: cfg.payTo,
      asset: cfg.asset,
      prices: Object.fromEntries(Object.entries(ROUTES).map(([p, r]) => [p, r.priceUsd])),
      timestamp: new Date().toISOString(),
    }));
  }
  if (path === '/openapi.json') return noBody(json(200, buildOpenApi(base, cfg)));
  if (path === '/llms.txt') return noBody(textResp(200, buildLlms(base, cfg)));
  if (path === '/.well-known/x402') return noBody(json(200, buildWellKnown(base, cfg)));
  if (path === '/.well-known/mcp/server-card.json' || path === '/.well-known/mcp.json') return noBody(json(200, buildMcpServerCard(base, cfg)));
  if (path === '/') return noBody(textResp(200, landingHtml(base, cfg), 'text/html; charset=utf-8'));
  if (path === '/v1/sample') return noBody(json(200, SAMPLE));
  if (path === '/mcp') {
    if (method === 'GET' || head) {
      return {
        status: 405,
        headers: commonHeaders(),
        body: head ? '' : JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32601, message: 'Use POST with MCP JSON-RPC for this endpoint' } }),
      };
    }
    const raw = await request.text().catch(() => '');
    const res = await handleMcp(raw, { fetchFn, cfg, base });
    return { status: res.status, headers: { ...commonHeaders(), ...res.headers }, body: res.body };
  }

  // --- Paid routes (x402 v2, per-route pricing) ---
  const r = ROUTES[path];
  if (r) {
    const payHeader =
      request.headers.get('PAYMENT-SIGNATURE') ||
      request.headers.get('payment-signature') ||
      request.headers.get('PAYMENT') ||
      request.headers.get('X-PAYMENT') ||
      request.headers.get('payment');
    const challengeMethod = method === 'GET' || head ? 'GET' : 'POST';
    if (!payHeader) {
      const resp = paymentRequiredResponse(`${base}${path}`, r.description, cfg, r.priceAtomic, challengeMethod);
      return { status: resp.status, headers: resp.headers, body: head ? '' : resp.body };
    }
    const val = validatePayment(payHeader, cfg, r.priceAtomic);
    if (!val.ok) {
      const resp = paymentRequiredResponse(`${base}${path}`, r.description, cfg, r.priceAtomic, challengeMethod);
      return {
        status: 402,
        headers: resp.headers,
        body: head ? '' : JSON.stringify({ ...JSON.parse(resp.body), settlement_error: val.errors }),
      };
    }
    const settle = await settlePayment(val.normalized, { fetchFn, cfg, priceAtomic: r.priceAtomic });
    if (!settle.ok) {
      return {
        status: 402,
        headers: paymentRequiredResponse(`${base}${path}`, r.description, cfg, r.priceAtomic, challengeMethod).headers,
        body: JSON.stringify({
          x402Version: 2,
          error: 'Payment required',
          settlement_failed: settle.raw || 'no facilitator could settle',
          resource: { url: `${base}${path}`, description: r.summary, mimeType: 'application/json' },
        }),
      };
    }
    if (method !== 'POST' && method !== 'GET') {
      return json(405, { error: `${method} not allowed on ${path}` }, { 'access-control-allow-methods': 'GET, POST', ...commonHeaders() });
    }
    let body = {};
    if (method === 'GET') {
      for (const [k, v] of u.searchParams.entries()) body[k] = v;
    } else {
      try {
        const raw = await request.text();
        if (raw) body = JSON.parse(raw);
      } catch {
        return json(400, { error: 'invalid JSON body', errors: ['invalid JSON body'] }, commonHeaders());
      }
    }
    const ctx = { fetchFn, cfg, cache };
    // Cache: paid 200s keyed on (route, canonical input hash).
    let cacheKey = null;
    if (cache && typeof cache.match === 'function') {
      const inputStr = method === 'GET' ? JSON.stringify(body) : JSON.stringify(body);
      cacheKey = cacheKeyFor(path, await sha256Hex(inputStr), cfg);
      try {
        const hit = await cacheRead(cache, cacheKey);
        if (hit) {
          return {
            status: 200,
            headers: { ...commonHeaders(), 'content-type': 'application/json; charset=utf-8', 'x-cache': 'HIT' },
            body: JSON.stringify(hit),
          };
        }
      } catch { /* fall through */ }
    }
    const result = await HANDLERS[path](body, ctx);
    const headers = {
      ...commonHeaders(),
      'content-type': 'application/json; charset=utf-8',
      'payment-response': b64Encode(JSON.stringify({
        success: result.status === 200,
        network: cfg.network,
        transaction: settle.transaction || '',
      })),
    };
    if (result.status === 200 && cacheKey) {
      try { await cacheWrite(cache, cacheKey, result.obj, cfg); } catch { /* best-effort */ }
    }
    return { status: result.status, headers, body: JSON.stringify(result.obj) };
  }

  const notFound = json(404, { error: 'not found', path }, commonHeaders());
  if (head) notFound.body = '';
  return notFound;
}

// ---------------------------------------------------------------------------
// Default export — the Worker entry point.
// ---------------------------------------------------------------------------


export default {
  async fetch(request, env) {
    try {
      const result = await route(request.url, request, {
        fetchFn: globalThis.fetch,
        cfg: CONFIG,
        cache: env && env.CACHE ? env.CACHE : undefined,
      });
      return new Response(result.body, { status: result.status, headers: result.headers });
    } catch (e) {
      return new Response(JSON.stringify({ error: "internal", detail: e && e.message ? e.message : String(e) }), {
        status: 500,
        headers: { "content-type": "application/json", ...commonHeaders() },
      });
    }
  },
};