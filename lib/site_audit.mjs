// B8 /v1/web/site-audit — pure analysis of the 4 fetched docs.
//
// The route layer fetches (url, /robots.txt, /sitemap.xml, optional /llms.txt) and hands
// in {page, robots, sitemap, llms} where each doc is {status:number|null, headers:Object|null,
// text:string|null} (headers = lower-cased name -> value map; text = null on non-200 or binary).
// This lib is NO fetch and NO clock: fully offline, byte-deterministic.
//
// Upstream shapes VERIFIED LIVE (c832, 2026-12-16 free probes; c866 handoff notes):
//  - robots.txt: W3C uses CAPITALIZED `Disallow:`/`Allow:` -> match keys case-insensitive.
//    `User-agent: *` wildcard sections exist (w3.org); per-agent sections too (python.org).
//    `Disallow:` with empty value is legal (iana.org) and means nothing. ~3.8 KB w3.org file
//    has 6+ real rules; a lowercase-only regex counted 0.
//  - sitemap.xml 200 can be a SITEMAPINDEX: cloudflare.com = 8 direct <loc> + 9 nested
//    <sitemap><loc> children. Count ALL <loc>; a 200 with only nested sitemaps is NOT 8
//    crawlable URLs. 404s are common (example.com/python.org/iana.org/w3.org) -> null.
//  - workers.dev response headers expose NONE of the 4 security headers (only server/cf-ray)
//    -> tls_cert is ALWAYS null (Workers cannot see the TLS layer; honest note, not a finding).
//  - iana.org serves all 4 headers; w3.org serves HSTS+CSP only -> the ok/minor split is real.

// --- robots.txt --------------------------------------------------------------------------

// Aggregate all sections: returns {user_agents:[], allow:[], disallow:[], sitemaps:[],
// crawl_delay:null|number, host:null|string, rule_count, status:"ok"|"error"|"unavailable"}.
// rule_count = allow.length + non-empty disallow.length (empty Disallow: counts as 0).
export function parseRobots(text) {
  if (text === null || text === undefined) {
    return { status: "unavailable", user_agents: [], allow: [], disallow: [], sitemaps: [],
      crawl_delay: null, host: null, rule_count: 0 };
  }
  const allow = [];
  const disallow = [];
  const sitemaps = [];
  let host = null;
  let crawl_delay = null;
  let currentAgents = null; // null = global (no section header seen yet)
  let lastKey = null; // consecutive-user-agent detection
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.split("#")[0]; // strip comments (full-line or inline)
    const m = line.match(/^\s*(user-agent|allow|disallow|sitemap|crawl-delay|host)\s*:\s*(.*)$/i);
    if (!m) continue; // blank, unknown directive, or malformed
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === "user-agent") {
      // A section = CONSECUTIVE user-agent lines (its full agent list), followed
      // by its directives; the NEXT user-agent line after any directive starts
      // a fresh section. Directives inside a section keep its agent list.
      if (lastKey !== "user-agent") currentAgents = [];
      currentAgents.push(value.toLowerCase());
      lastKey = key;
      continue;
    }
    if (key === "sitemap") { if (value) sitemaps.push(value); continue; }
    if (key === "host") { if (value && host === null) host = value; continue; }
    if (key === "crawl-delay") {
      const n = Number(value);
      if (value !== "" && Number.isFinite(n) && crawl_delay === null) crawl_delay = n;
      continue;
    }
    // allow / disallow belong to the agent section above them; a multi-line
    // `user-agent` block keeps its agent list until the next user-agent line.
    if (value !== "") { // `Disallow:` empty is legal and means no rule
      const target = key === "allow" ? allow : disallow;
      target.push({ agent: currentAgents, value });
    }
    lastKey = key;
  }
  const agents = [...new Set(allow.concat(disallow).flatMap((r) => (r.agent === null ? ["*"] : r.agent)))];
  return {
    status: "ok",
    user_agents: agents.sort(),
    allow: allow.map((r) => ({ agent: r.agent === null ? ["*"] : r.agent, value: r.value })),
    disallow: disallow.map((r) => ({ agent: r.agent === null ? ["*"] : r.agent, value: r.value })),
    sitemaps,
    crawl_delay,
    host,
    rule_count: allow.length + disallow.length,
  };
}

// --- sitemap.xml -------------------------------------------------------------------------

// {is_index, locs:[], direct_count, nested_count, status:"ok"|"error"|"unavailable"}
// direct = <loc> NOT inside a <sitemap> child; nested = <loc> inside one (SITEMAPINDEX shape).
export function parseSitemap(text) {
  if (text === null || text === undefined) {
    return { is_index: false, locs: [], direct_count: 0, nested_count: 0, status: "unavailable" };
  }
  const s = String(text);
  const is_index = /<sitemapindex[\s>]/i.test(s);
  const direct = [];
  const nested = [];
  // strip CDATA wrappers so <loc> inside CDATA is still text
  const cleaned = s.replace(/<!\[CDATA\[/gi, "").replace(/\]\]>/g, "");
  const locRe = /<loc>([\s\S]*?)<\/loc>/gi;
  let m;
  while ((m = locRe.exec(cleaned)) !== null) {
    const url = m[1].replace(/&amp;/g, "&").trim();
    const locStart = cleaned.lastIndexOf("<loc>", m.index);
    // nested iff this <loc> sits inside a <sitemap>...</sitemap> window
    const openBefore = cleaned.lastIndexOf("<sitemap>", locStart);
    const closeAfter = cleaned.indexOf("</sitemap>", locStart);
    if (!url) continue;
    if (openBefore !== -1 && (closeAfter === -1 || closeAfter > locStart) && openBefore < locStart) {
      nested.push(url);
    } else {
      direct.push(url);
    }
  }
  return {
    is_index,
    locs: [...direct, ...nested],
    direct_count: direct.length,
    nested_count: nested.length,
    status: "ok",
  };
}

// --- security headers --------------------------------------------------------------------
// headers = { [lower-cased-name]: value } (route layer lower-cases them).
// Returns {hsts, csp, x_frame_options, referrer_policy, present, missing, tls_cert:null}.
// tls_cert is ALWAYS null: Workers see no TLS layer (empirically c832). Callers must say so,
// and it is never a finding.
export function securityHeaders(headers) {
  const h = headers && typeof headers === "object" ? headers : {};
  const hsts = h["strict-transport-security"] || null;
  const csp = h["content-security-policy"] || null;
  const xfo = h["x-frame-options"] || null;
  const rp = h["referrer-policy"] || null;
  const present = [];
  if (hsts) present.push("strict-transport-security");
  if (csp) present.push("content-security-policy");
  if (xfo) present.push("x-frame-options");
  if (rp) present.push("referrer-policy");
  const missing = [];
  if (!hsts) missing.push("strict-transport-security");
  if (!csp) missing.push("content-security-policy");
  if (!xfo) missing.push("x-frame-options");
  if (!rp) missing.push("referrer-policy");
  return {
    hsts, csp, x_frame_options: xfo, referrer_policy: rp,
    present, missing,
    tls_cert: null,
    tls_note: "worker cannot inspect the TLS layer; cert fields are always null",
  };
}

// --- verdict -----------------------------------------------------------------------------
// docs = {page:{status,headers,text}, robots?, sitemap?, llms?} — the 4 route fetches.
// severity ladder per finding: "minor" | "major". verdict = worst finding, or "ok".
// A 404 on robots/sitemap/llms is NORMAL (degrade to null), never a finding.
// page non-200 => one major finding "page_unreachable" (status).
export function auditSite(docs) {
  const findings = [];
  const page = docs.page || { status: null, headers: null, text: null };
  const sec = securityHeaders(page.headers);
  const robotsDoc = docs.robots || null;
  const sitemapDoc = docs.sitemap || null;
  const llmsDoc = docs.llms || null;

  if (page.status === null || page.status === undefined) {
    findings.push({ severity: "major", code: "page_unavailable", detail: "page fetch returned no status (upstream_failed)" });
  } else if (page.status < 200 || page.status >= 300) {
    findings.push({ severity: "major", code: "page_unreachable", detail: `page responded ${page.status}` });
  }

  // robots: missing file = browsers treat as allow-all -> minor, not major.
  if (!robotsDoc || robotsDoc.status !== 200) {
    findings.push({ severity: "minor", code: "robots_missing", detail: `no robots.txt (status ${robotsDoc ? robotsDoc.status : "null"})` });
  } else {
    const r = parseRobots(robotsDoc.text);
    if (r.status !== "ok" || r.rule_count === 0) {
      findings.push({ severity: "minor", code: "robots_empty", detail: "robots.txt has no allow/disallow rules" });
    }
  }

  // sitemap: 404s are common; degrade to null with a minor note.
  if (!sitemapDoc || sitemapDoc.status !== 200) {
    findings.push({ severity: "minor", code: "sitemap_missing", detail: `no sitemap.xml (status ${sitemapDoc ? sitemapDoc.status : "null"})` });
  } else {
    const s = parseSitemap(sitemapDoc.text);
    if (s.status !== "ok" || s.locs.length === 0) {
      findings.push({ severity: "minor", code: "sitemap_empty", detail: "sitemap.xml has no <loc> entries" });
    }
  }

  // llms.txt: optional; its absence is informational only (no finding, surfaced in the body).

  // security headers: each missing header is minor on its own; missing ALL four is major
  // (nothing at all is configured). HSTS present but malformed (no max-age) -> minor.
  if (sec.missing.length === 4) {
    findings.push({ severity: "major", code: "no_security_headers", detail: "none of HSTS/CSP/X-Frame-Options/Referrer-Policy present" });
  } else {
    for (const name of sec.missing) {
      findings.push({ severity: "minor", code: `missing_header`, detail: name });
    }
  }
  if (sec.hsts && !/max-age=/i.test(sec.hsts)) {
    findings.push({ severity: "minor", code: "hsts_no_max_age", detail: `strict-transport-security lacks max-age: ${sec.hsts}` });
  }

  const verdict = findings.some((f) => f.severity === "major") ? "major"
    : findings.length > 0 ? "minor"
    : "ok";

  const robots = (!robotsDoc || robotsDoc.status !== 200) ? null : parseRobots(robotsDoc.text);
  const sitemap = (!sitemapDoc || sitemapDoc.status !== 200) ? null : parseSitemap(sitemapDoc.text);
  const llms = llmsDoc && llmsDoc.status === 200
    ? { status: 200, present: true, bytes: (llmsDoc.text || "").length }
    : null;

  return {
    verdict,
    findings,
    page: { status: page.status ?? null },
    security: sec,
    robots,
    sitemap,
    llms,
  };
}

export default { parseRobots, parseSitemap, securityHeaders, auditSite };
