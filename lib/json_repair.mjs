// heartwood-agent-utils · A1 json-repair — pure, deterministic.
// No imports, no side effects, no timestamps. Same input bytes -> same output bytes.

// --- small scanner helpers -------------------------------------------------

function isWS(ch) {
  return ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r';
}

function isDigit(ch) {
  return ch >= '0' && ch <= '9';
}

function isIdentStart(ch) {
  if (!ch) return false;
  const c = ch.charCodeAt(0);
  return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || ch === '_' || ch === '$';
}

function isIdentChar(ch) {
  return isIdentStart(ch) || isDigit(ch);
}

// --- repair core -----------------------------------------------------------

/**
 * Repair one level of "JS-ish" JSON in a single string-aware pass:
 *  - strips // line comments
 *  - converts 'single-quoted' strings to double-quoted
 *  - quotes bare object keys (foo: -> "foo":)
 *  - bare NaN / Infinity / -Infinity / undefined tokens -> null
 *  - stray bare words where a value belongs -> string values
 *  - stray unparsable punctuation -> dropped
 * Double-quoted strings are copied verbatim (escapes respected), so string
 * content is never mangled.
 */
export function repairTokens(src, changes) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    if (isWS(ch) || ',{}[]:'.includes(ch)) {
      out += ch;
      i += 1;
      continue;
    }
    // line comment (outside strings by construction of this loop)
    if (ch === '/' && src[i + 1] === '/') {
      changes.push('comment_removed');
      while (i < n && src[i] !== '\n') i += 1;
      continue;
    }
    // double-quoted string: copy verbatim
    if (ch === '"') {
      let j = i + 1;
      while (j < n && src[j] !== '"') {
        if (src[j] === '\\') j += 1;
        j += 1;
      }
      out += src.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    // single-quoted string -> double-quoted
    if (ch === "'") {
      changes.push('single_quotes_doubled');
      let j = i + 1;
      let body = '';
      while (j < n && src[j] !== "'") {
        if (src[j] === '\\' && j + 1 < n) {
          if (src[j + 1] === '"') { body += '\\"'; j += 2; continue; }
          body += src[j] + src[j + 1];
          j += 2;
          continue;
        }
        body += src[j];
        j += 1;
      }
      out += '"' + body + '"';
      i = j + 1;
      continue;
    }
    // bare identifier
    if (isIdentStart(ch)) {
      let j = i;
      while (j < n && isIdentChar(src[j])) j += 1;
      const word = src.slice(i, j);
      let k = j;
      while (k < n && isWS(src[k])) k += 1;
      const after = k < n ? src[k] : '';
      if (word === 'true' || word === 'false' || word === 'null') {
        out += word;
      } else if (word === 'undefined' || word === 'NaN' || word === 'Infinity') {
        changes.push('number_literal_to_null');
        out += 'null';
      } else if (after === ':') {
        changes.push('key_quoted');
        out += JSON.stringify(word);
      } else {
        changes.push('bare_value_stringified');
        out += JSON.stringify(word);
      }
      i = j;
      continue;
    }
    // -Infinity: '-' followed by the word Infinity is one negative token -> null
    if (ch === '-' && src.slice(i + 1, i + 9) === 'Infinity') {
      changes.push('number_literal_to_null');
      out += 'null';
      i += 9;
      continue;
    }
    // number (with optional leading '-')
    if (ch === '-' || isDigit(ch)) {
      let j = i;
      if (src[j] === '-') j += 1;
      while (j < n && isDigit(src[j])) j += 1;
      if (j < n && src[j] === '.') { j += 1; while (j < n && isDigit(src[j])) j += 1; }
      if (j < n && (src[j] === 'e' || src[j] === 'E')) {
        j += 1;
        if (j < n && (src[j] === '+' || src[j] === '-')) j += 1;
        while (j < n && isDigit(src[j])) j += 1;
      }
      out += src.slice(i, j);
      i = j;
      continue;
    }
    // stray punctuation
    changes.push('stray_character_removed');
    i += 1;
  }
  return out;
}

/**
 * Remove trailing commas: , immediately before } or ] (string-aware).
 */
export function stripTrailingCommas(s, changes = []) {
  let out = '';
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < n && s[j] !== '"') {
        if (s[j] === '\\') j += 1;
        j += 1;
      }
      out += s.slice(i, j + 1);
      i = j + 1;
      continue;
    }
    if (ch === ',') {
      let j = i + 1;
      while (j < n && isWS(s[j])) j += 1;
      if (j < n && (s[j] === '}' || s[j] === ']')) {
        changes.push('trailing_comma_removed');
        i += 1;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Extract the first top-level JSON object/array from prose: string-aware
 * bracket balancing from the first { or [. Returns {text, startIndex} or null.
 */
export function extractFirst(src) {
  const start = src.search(/[{[]/);
  if (start === -1) return null;
  const open = src[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let i = start;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '"') {
      i += 1;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') i += 1;
        i += 1;
      }
    } else if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) return { text: src.slice(start, i + 1), startIndex: start };
    }
    i += 1;
  }
  return null;
}

/** JSON.stringify with single-space separators (deterministic, agent-friendly). */
export function canonicalize(v) {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) {
    return '[' + v.map((x) => canonicalize(x)).join(', ') + ']';
  }
  const keys = Object.keys(v);
  return '{' + keys.map((k) => JSON.stringify(k) + ': ' + canonicalize(v[k])).join(', ') + '}';
}

/** Dedup preserving order. */
export function dedupChanges(list) {
  return [...new Set(list)];
}

/**
 * A1 route core.
 * @param {string} raw - request body (raw JSON-ish text; a JSON-encoded string
 *   wrapping the payload is auto-unwrapped)
 * @returns {{ok:boolean, repaired?:string|null, validBefore?:boolean,
 *   changes?:string[], error?:string}}
 */
export function jsonRepair(raw) {
  const changes = [];
  let validBefore = false;
  try {
    JSON.parse(raw);
    const v = JSON.parse(raw);
    // a body that parses only to a plain string is double-encoding, not a result
    validBefore = !(typeof v === 'string');
  } catch {
    validBefore = false;
  }

  let candidate = raw;
  if (!validBefore) {
    const trimmed = raw.trim();
    // agents often double-encode: the body is "..." whose content is the payload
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
