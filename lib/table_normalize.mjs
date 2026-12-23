// A3 table-normalize: CSV or HTML table -> typed JSON rows.
// Pure and deterministic: same input bytes -> same output bytes.
// No timestamps, no I/O, no Math.random.
//
// Type inference is FIRST-WINS: a column's type is set by its first non-empty
// cell (integer > float > boolean > string), with ONE natural widening (an
// integer column that later sees a float cell becomes float), and later
// non-empty cells that do not fit are kept as strings with a warnings[]
// entry. Empty cells (and 'null'/'none'/'n/a'/'na'/'-' tokens) become null in
// EVERY column type. A column with no non-empty cell at all gets type 'any'
// + a warning. Cells are trimmed; integer-looking cells in a float column
// stay integers (JSON number either way).
//
// CSV: first line is the header row; quotes ("" escapes) respected; CRLF / LF;
// UTF-8 BOM stripped. Ragged rows (cell count != header count) throw.
// HTML: one <table> element only (multiple throw); <thead> header if present
// else first row; th/td cells; inline tag text concatenated; entities decoded
// (named set + &#NN; / &#xHH;); multi-line rows fine. A data row with cell
// count != header throws.
//
// Output shape: { source, columns: [{name, type}], rows, warnings }

// --- small helpers ---------------------------------------------------------

function trim(s) { return s.replace(/^\s+|\s+$/g, ''); }

const INT_RE = /^[+-]?\d+$/;
const FLOAT_RE = /^[+-]?(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?$/;

function isInt(v) { return typeof v === 'string' && INT_RE.test(v); }

function isFloat(v) {
  if (typeof v !== 'string' || !FLOAT_RE.test(v)) return false;
  return v.indexOf('.') !== -1 || v.toLowerCase().indexOf('e') !== -1;
}

function isBool(v) {
  return v === 'true' || v === 'false' || v === 'True' || v === 'False' ||
         v === 'TRUE' || v === 'FALSE';
}

const EMPTY_TOKENS = ['', 'null', 'none', 'n/a', 'na', '-'];
const isNullToken = (v) => EMPTY_TOKENS.indexOf(v) !== -1;

// --- value coercion --------------------------------------------------------

function coerceValue(s, type) {
  if (isNullToken(s)) return null;
  if (type === 'integer') {
    if (isInt(s)) return parseInt(s, 10);
    throw new Error('coercion failed for integer');
  }
  if (type === 'float') {
    // int-looking cells fit a float column by definition; only reject non-numeric
    if (isFloat(s)) return parseFloat(s);
    if (isInt(s)) return parseInt(s, 10);
    throw new Error('coercion failed for float');
  }
  if (type === 'boolean') {
    if (isBool(s)) return s.toLowerCase() === 'true';
    throw new Error('coercion failed for boolean');
  }
  return s; // 'string' and 'any'
}

// NOTE: a column typed 'float' accepts integer-looking cells too (1 fits float);

// --- CSV parser ------------------------------------------------------------

/** Parse CSV text into a record grid (array of arrays of cell strings).
 *  Quotes respected: quoted fields may contain the delimiter and newlines;
 *  "" inside quotes is an escaped quote. */
export function parseCsv(text) {
  const chars = text.split('');
  const lines = [];
  let line = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (inQ) {
      if (ch === '"') {
        if (i + 1 < chars.length && chars[i + 1] === '"') { cur += '"'; i++; }
        else { inQ = false; }
      } else { cur += ch; }
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === ',') {
      line.push(cur); cur = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && i + 1 < chars.length && chars[i + 1] === '\n') i++;
      if (line.length > 0 || cur !== '') {
        line.push(cur);
        lines.push(line);
      }
      cur = ''; line = [];
    } else {
      cur += ch;
    }
  }
  if (inQ) throw new Error('unterminated quoted field');
  // trailing flush: a real final line (content without a closing newline, or
  // ending on a comma) is kept; a text ending on a newline is not.
  if (cur !== '' || line.length > 0) {
    line.push(cur);
    lines.push(line);
  }
  if (lines.length === 1 && lines[0].length === 1 && lines[0][0] === '') return [];
  return lines;
}

// --- HTML helpers ----------------------------------------------------------

function decodeEntities(s) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
  s = s.replace(/&(amp|lt|gt|quot|apos|nbsp);/g, function (m, name) { return named[name]; });
  s = s.replace(/&#(\d+);/g, function (m, d) { return String.fromCharCode(parseInt(d, 10)); });
  s = s.replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { return String.fromCharCode(parseInt(h, 16)); });
  return s;
}

function stripTags(s) { return s.replace(/<[^>]+>/g, ''); }

function parseHtmlTable(text) {
  const clean = text.replace(/<!--[\s\S]*?-->/g, '');
  const ntables = (clean.match(/<table\b/gi) || []).length;
  if (ntables !== 1) throw new Error('expected exactly one <table> element, found ' + ntables);
  // extract the single <table>...</table> body (attrs allowed on the tag)
  const tstart = clean.search(/<table\b/i);
  const tend = clean.search(/<\/table>/i);
  if (tend === -1) throw new Error('unclosed <table>');
  const tbody = clean.slice(clean.indexOf('>', tstart) + 1, tend);
  // Split into row segments: each starts at a <tr and runs until the next
  // <tr or the end. A well-formed row segment contains exactly one </tr>
  // (its own). The last segment must close too.
  const rowStarts = [...tbody.matchAll(/<tr\b/gi)].map(function (m) { return m.index; });
  if (rowStarts.length === 0) throw new Error('no rows in table');
  const rowSegments = [];
  for (let i = 0; i < rowStarts.length; i++) {
    const start = tbody.indexOf('>', rowStarts[i]) + 1;
    const end = i + 1 < rowStarts.length ? rowStarts[i + 1] : tbody.length;
    rowSegments.push(tbody.slice(start, end));
  }
  if (rowSegments.some(function (seg) { return seg.indexOf('</tr>') === -1; })) {
    throw new Error('no closing </tr> for a row');
  }
  const cellRe = /<(td|th)\b[\s\S]*?<\/\1>/gi;
  const openCellRe = /<(td|th)\b/gi;
  const cells = rowSegments.map(function (row) {
    const out = [];
    const cm = [...row.matchAll(cellRe)];
    const opens = (row.match(openCellRe) || []).length;
    if (opens !== cm.length) throw new Error('unclosed cell in row');
    for (const cell of cm) {
      const inner = cell[0].slice(cell[0].indexOf('>') + 1, cell[0].lastIndexOf('</'));
      out.push(trim(decodeEntities(stripTags(inner))));
    }
    return out;
  });
  return cells;
}

// --- column type inference ---------------------------------------------------

function inferType(first) {
  if (isInt(first)) return 'integer';
  if (isFloat(first)) return 'float';
  if (isBool(first)) return 'boolean';
  return 'string';
}

// --- main --------------------------------------------------------------------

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
  const names = header.map(function (h, i) {
    return h === '' ? 'column_' + (i + 1) : h;
  });
  // type inference, first non-empty wins per column, with ONE natural
  // widening: an integer column that later sees a float cell becomes float
  // (3 then 2.5 -> float, not a collision).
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
  // coerce
  const rows = [];
  for (let r = 0; r < data.length; r++) {
    const row = {};
    for (let c = 0; c < ncol; c++) {
      const raw = data[r][c];
      const v = trim(raw);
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
  return { source: source, columns: names.map(function (n, i) { return { name: n, type: types[i] }; }), rows: rows, warnings: warnings };
}

export default normalizeTable;
