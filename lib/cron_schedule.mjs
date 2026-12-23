// cron_schedule.mjs — deterministic 5-field cron parser + next-fire-time solver.
// Part of heartwood-agent-utils (A5, POST /v1/compute/cron-schedule).
//
// Supports: numbers, lists (a,b,c), ranges (a-b), steps (* and a-b with /n),
// names months JAN-DEC and weekdays SUN-SAT (SUN also = 7), Vixie-cron OR
// rule for dom/dow (when both fields are restricted, matching either fires).
// Pure, no OS time: all inputs/outputs are ISO strings or numbers.
//
// Byte-deterministic: same input -> same output (no timestamps, no Math.random).

export const CRON_MAX_SEARCH_MINUTES = 5 * 366 * 24 * 60; // hard safety bound for nextFireTimes (5 years, covers sparse schedules like Feb 29)

const MONTH_NAMES = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const DOW_NAMES = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

function toNumber(token, names) {
  const t = String(token).trim().toLowerCase();
  if (names && Object.prototype.hasOwnProperty.call(names, t)) return names[t];
  if (!/^\d+$/.test(t)) throw new Error(`bad token: ${String(token)}`);
  return parseInt(t, 10);
}

// Parse one cron field into { values: Set<number>, star: bool, spec: string }.
// star=true when the field is exactly "*" (unrestricted) — needed for the OR rule.
function parseField(spec, min, max, names, label) {
  const s = String(spec).trim();
  if (s.length === 0) throw new Error(`empty field for ${label}`);
  const values = new Set();
  const parts = s.split(',');
  let hasRestriction = false;
  for (let part of parts) {
    part = part.trim();
    if (part.length === 0) throw new Error(`empty list element in ${label}: ${s}`);
    let body = part;
    let step = 1;
    const slash = part.indexOf('/');
    if (slash !== -1) {
      body = part.slice(0, slash);
      const stepTok = part.slice(slash + 1);
      step = toNumber(stepTok, null);
      if (!Number.isInteger(step) || step < 1) {
        throw new Error(`bad step in ${label}: ${part}`);
      }
    }
    let lo, hi;
    if (body === '*') {
      lo = min;
      hi = max;
    } else if (body.includes('-')) {
      const [a, b] = body.split('-');
      lo = toNumber(a, names);
      hi = toNumber(b, names);
    } else {
      // Single value; with a step it is Vixie-style "start/max/step".
      lo = toNumber(body, names);
      hi = slash !== -1 ? max : lo;
      if (step === 1 && slash === -1) hasRestriction = true;
      if (slash === -1 && (lo < min || lo > max)) {
        throw new Error(`value out of range ${min}-${max} in ${label}: ${body}`);
      }
      continueFill(values, lo, hi, step, min, max, label);
      continue;
    }
    if (lo < min || hi > max || lo > hi) {
      throw new Error(`bad range in ${label}: ${body} (allowed ${min}-${max})`);
    }
    // A restricted single value like "5" is not a star; "*/2" with star body
    // covers everything with step -> treat as star (unrestricted set shape).
    if (body !== '*' || step > 1) hasRestriction = true;
    continueFill(values, lo, hi, step, min, max, label);
  }
  return { values, star: s === '*' || s.toLowerCase() === '*/1', spec: s };
}

function continueFill(values, lo, hi, step, min, max, label) {
  for (let v = lo; v <= hi; v += step) {
    if (v < min || v > max) throw new Error(`value out of range ${min}-${max} in ${label}: ${v}`);
    values.add(v);
  }
}

function parseDowValue(v) {
  return v === 7 ? 0 : v; // 7 == Sunday, normalize to 0-6
}

export function parseCron(spec) {
  if (typeof spec !== 'string') throw new Error('cron spec must be a string');
  const fields = spec.trim().split(/\s+/);
  if (fields.length !== 5) {
    throw new Error(`expected 5 fields, got ${fields.length}: ${spec}`);
  }
  const minute = parseField(fields[0], 0, 59, null, 'minute');
  const hour = parseField(fields[1], 0, 23, null, 'hour');
  const dom = parseField(fields[2], 1, 31, null, 'day-of-month');
  const month = parseField(fields[3], 1, 12, MONTH_NAMES, 'month');
  const dowRaw = parseField(fields[4], 0, 7, DOW_NAMES, 'day-of-week');
  const dow = {
    values: new Set([...dowRaw.values].map(parseDowValue)),
    star: dowRaw.star,
    spec: dowRaw.spec,
  };
  // Vixie OR rule: both restricted -> match either; otherwise AND (with the
  // unrestricted side matching everything anyway).
  const dayMode = !dom.star && !dow.star ? 'or' : 'and';
  return { minute, hour, dom, month, dow, dayMode };
}

function dayMatches(day) {
  if (day.dayMode === 'and') return day.dom.values.has(day.d) && day.dow.values.has(day.dow);
  return day.dom.values.has(day.d) || day.dow.values.has(day.dow);
}

export function cronMatches(parsed, date) {
  if (!parsed.minute.values.has(date.getUTCMinutes())) return false;
  if (!parsed.hour.values.has(date.getUTCHours())) return false;
  if (!parsed.month.values.has(date.getUTCMonth() + 1)) return false;
  const d = date.getUTCDate();
  const dow = date.getUTCDay();
  if (parsed.dayMode === 'and') {
    return parsed.dom.values.has(d) && parsed.dow.values.has(dow);
  }
  if (!parsed.dom.star) return parsed.dom.values.has(d) || parsed.dow.values.has(dow);
  return parsed.dom.values.has(d) && parsed.dow.values.has(dow);
}

function toIso(date) {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// nextFireTimes(spec, after, n): next up to n fire times strictly after `after`.
// Returns { valid: true, spec, after, limit, next: [ISO strings], note?: string }.
// Throws CronSpecError (carries .spec) on invalid specs so callers can return a
// structured { valid: false, error } instead of a 5xx.
export function nextFireTimes(spec, after, n = 5) {
  if (!Number.isInteger(n) || n < 1 || n > 10) {
    throw new Error('n must be an integer 1..10');
  }
  const parsed = parseCron(spec);
  const t = Date.parse(after);
  if (Number.isNaN(t)) throw new Error(`bad after date: ${after}`);
  const cur = new Date(t);
  cur.setUTCSeconds(0, 0);
  const minute = cur.getUTCMinutes();
  if (minute === 59) {
    cur.setUTCHours(cur.getUTCHours() + 1); // month-aware day rollover
    cur.setUTCMinutes(0);
  } else {
    cur.setUTCMinutes(minute + 1);
  }
  const out = [];
  for (let i = 0; i < CRON_MAX_SEARCH_MINUTES && out.length < n; i++) {
    if (cronMatches(parsed, cur)) out.push(toIso(cur));
    if (cur.getUTCMinutes() === 59) {
      cur.setUTCHours(cur.getUTCHours() + 1); // month-aware day rollover
      cur.setUTCMinutes(0);
    } else {
      cur.setUTCMinutes(cur.getUTCMinutes() + 1);
    }
  }
  const res = {
    valid: true,
    spec: String(spec).trim(),
    after: toIso(new Date(t)),
    limit: n,
    next: out,
  };
  if (out.length < n) {
    res.note = `only ${out.length} fire time(s) found within ${CRON_MAX_SEARCH_MINUTES}-minute search window`;
  }
  return res;
}

export default parseCron;
