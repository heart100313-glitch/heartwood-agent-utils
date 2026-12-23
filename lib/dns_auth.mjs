// B9 /v1/web/dns-auth — pure DoH (DNS-over-HTTPS) auth-record verifier.
//
// Parses Cloudflare DoH JSON responses (GET https://cloudflare-dns.com/dns-query?name=..&type=..)
// and produces SPF / DMARC / MX presence + a verdict. NO fetch in this lib: the route layer
// performs the 5 queries and hands the raw response objects in (or passes fetchFn elsewhere),
// so the whole thing is offline-testable and byte-deterministic.
//
// Wire shapes VERIFIED LIVE (c829, 2026-12-16 probes, recorded in the build plan):
//  - Response: {Status, TC, RD, RA, Question[], Answer[]?}; Status 0 = OK, 3 = NXDOMAIN.
//  - Answer[].data is a PLAIN STRING:
//      A/AAAA -> raw IP ("93.184.216.34")
//      MX     -> "10 smtp.google.com." (priority SPACE host, trailing dot)
//      TXT    -> string record, sometimes double-quoted inside the string itself
//      NS     -> "ns1.example.com."
//  - Quirk: a genuinely absent MX can come back as a SOA-synthesis record whose data is
//    "0 ." — host === "." is NO-MX, never a real MX record.
//  - Status:0 with empty/absent Answer is a valid NODATA answer (a real no-MX site), not an
//    error.

export const DOH_BASE = "https://cloudflare-dns.com/dns-query";
export const DoH_TYPES = { A: 1, NS: 2, MX: 15, TXT: 16, AAAA: 28 };

export function dohUrl(name, type) {
  const t = typeof type === "string" ? DoH_TYPES[type] : type;
  return `${DOH_BASE}?name=${encodeURIComponent(name)}&type=${t}`;
}

// --- per-query classification ---------------------------------------------------------
// returns {status:"ok"|"nxdomain"|"error"|"unavailable", answers:[{name,type,data}]}
function queryResult(resp) {
  if (resp === null || resp === undefined || typeof resp !== "object") {
    return { status: "unavailable", answers: [] };
  }
  const s = resp.Status;
  if (s === 3) return { status: "nxdomain", answers: [] };
  if (s !== 0) return { status: "error", answers: [] };
  const answers = Array.isArray(resp.Answer)
    ? resp.Answer.filter((a) => a && typeof a.data === "string")
    : [];
  return { status: "ok", answers };
}

function stripQuoted(s) {
  const t = s.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1);
  return t;
}

// --- individual record parsers (pure, exported for tests) ------------------------------

// MX: "10 smtp.google.com." -> {priority:10, host:"smtp.google.com"} (trailing dot trimmed).
// The SOA-synthesis no-MX record ("0 .") is filtered: host === "" after trim => dropped.
// Output sorted by priority asc, then host asc (deterministic).
export function parseMx(resp) {
  const q = queryResult(resp);
  if (q.status !== "ok") return { status: q.status, count: 0, records: [] };
  const records = [];
  for (const a of q.answers) {
    if (a.type !== 15) continue;
    const sp = a.data.indexOf(" ");
    if (sp === -1) continue; // malformed; skip rather than guess
    const priority = parseInt(a.data.slice(0, sp), 10);
    let host = a.data.slice(sp + 1).trim();
    if (host.endsWith(".")) host = host.slice(0, -1);
    if (host === "") continue; // SOA-synthesis "0 ." => no-MX marker
    if (!Number.isFinite(priority)) continue;
    records.push({ priority, host });
  }
  records.sort((x, y) => (x.priority - y.priority) || x.host.localeCompare(y.host));
  return { status: "ok", count: records.length, records };
}

const SPF_POLICY = { "-all": "fail", "~all": "permerror", "?all": "neutral", "+all": "pass" };

// SPF: per RFC 7208 the "v=spf1" tag MUST be the first field of the record.
// Returns {has_spf, record, policy} where policy maps the all-mechanism
// (-all fail, ~all permerror, ?all neutral, +all/absent pass... absent => "none").
// Absent all-mechanism is the RFC default "pass", reported as "none" to mean
// "no explicit mechanism" (callers checking for hardening care about explicit ones).
export function findSpf(resp) {
  const q = queryResult(resp);
  if (q.status !== "ok") return { has_spf: false, record: null, policy: null, status: q.status };
  for (const a of q.answers) {
    if (a.type !== 16) continue;
    const rec = stripQuoted(a.data);
    const m = rec.match(/^v=spf1(\s+|$)/i);
    if (!m) continue;
    const all = rec.match(/[-+~?]all\b/);
    return {
      has_spf: true,
      record: rec,
      policy: all ? SPF_POLICY[all[0].toLowerCase()] : "none",
      status: "ok",
    };
  }
  return { has_spf: false, record: null, policy: null, status: "ok" };
}

// DMARC: first TXT record on dmarc.<domain> containing a "v=DMARC1" and a p= tag.
// Returns {has_dmarc, policy, record}.
export function findDmarc(resp) {
  const q = queryResult(resp);
  if (q.status !== "ok") return { has_dmarc: false, policy: null, record: null, status: q.status };
  for (const a of q.answers) {
    if (a.type !== 16) continue;
    const rec = stripQuoted(a.data);
    if (!/v=DMARC1/i.test(rec)) continue;
    const p = rec.match(/(?:^|[\s;])p=([a-z]+)/i);
    return { has_dmarc: true, policy: p ? p[1].toLowerCase() : null, record: rec, status: "ok" };
  }
  return { has_dmarc: false, policy: null, record: null, status: "ok" };
}

// A/AAAA: count + the IP strings, deduped, sorted (deterministic).
export function parseIps(resp) {
  const q = queryResult(resp);
  if (q.status !== "ok") return { status: q.status, count: 0, ips: [] };
  const ips = [...new Set(q.answers.filter((a) => a.type === 1).map((a) => a.data))];
  ips.sort();
  return { status: "ok", count: ips.length, ips };
}

export function parseAaaa(resp) {
  const q = queryResult(resp);
  if (q.status !== "ok") return { status: q.status, count: 0, ips: [] };
  const ips = [...new Set(q.answers.filter((a) => a.type === 28).map((a) => a.data))];
  ips.sort();
  return { status: "ok", count: ips.length, ips };
}

export function parseNs(resp) {
  const q = queryResult(resp);
  if (q.status !== "ok") return { status: q.status, count: 0, servers: [] };
  const servers = [...new Set(
    q.answers
      .filter((a) => a.type === 2)
      .map((a) => a.data.replace(/\.$/, ""))
      .filter(Boolean),
  )];
  servers.sort();
  return { status: "ok", count: servers.length, servers };
}

// --- full report -----------------------------------------------------------------------
// inputs: the 5 raw DoH response objects (null/absent => "unavailable" for that query)
//   { a, aaaa, mx, txt, dmarc }  (txt/dmarc are TXT queries: root TXT holds SPF, dmarc.<domain>
//   TXT holds DMARC; NS is optional and out of the verdict)
// verdict: "no_records" (domain itself NXDOMAIN on A), "unavailable" (no usable data at all),
//          "hardened" (SPF with a non-pass policy AND DMARC with p=), "partial", "none".
export function dnsAuthReport(domain, { a = null, aaaa = null, mx = null, txt = null, dmarc = null } = {}) {
  const aR = parseIps(a);
  const aaaaR = parseAaaa(aaaa);
  const mxR = parseMx(mx);
  const spf = findSpf(txt);
  const dmarcR = findDmarc(dmarc);

  // "hardened" needs an EXPLICIT hardening stance: an SPF policy that is neither the
  // absent default ("none") nor "pass", plus a DMARC record carrying a p= policy.
  const spfStance = spf.has_spf && spf.policy && spf.policy !== "none" && spf.policy !== "pass";

  let verdict;
  if (aR.status === "nxdomain" && spf.status === "nxdomain") {
    verdict = "no_records";
  } else if (aR.status === "unavailable" && spf.status === "unavailable" && dmarcR.status === "unavailable") {
    verdict = "unavailable";
  } else if (spfStance && dmarcR.has_dmarc && dmarcR.policy) {
    verdict = "hardened";
  } else if (spf.has_spf || dmarcR.has_dmarc) {
    verdict = "partial";
  } else {
    verdict = "none";
  }

  return {
    domain,
    a: aR,
    aaaa: aaaaR,
    mx: mxR,
    spf,
    dmarc: dmarcR,
    verdict,
  };
}
