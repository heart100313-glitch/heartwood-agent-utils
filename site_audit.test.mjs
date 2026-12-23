import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRobots, parseSitemap, securityHeaders, auditSite } from "./lib/site_audit.mjs";

// Upstream shapes VERIFIED LIVE (c832, 2026-12-16 free probes; c866 handoff):
//  - W3C robots.txt uses CAPITALIZED `Disallow:` -> must parse case-insensitive.
//  - w3.org has `User-agent: *` wildcard + per-agent sections; iana.org has empty `Disallow:`.
//  - cloudflare.com /sitemap.xml 200 is a SITEMAPINDEX: 8 direct <loc> + 9 nested
//    <sitemap><loc> children. 404 is common -> degrade to null.
//  - workers.dev serves NONE of the 4 security headers; iana.org serves all 4; w3.org serves
//    HSTS+CSP only (the ok/minor split is real).
//  - tls_cert is ALWAYS null (Workers cannot see the TLS layer).

const H_ALL = {
  "strict-transport-security": "max-age=48211200; preload",
  "content-security-policy": "default-src 'self'",
  "x-frame-options": "DENY",
  "referrer-policy": "same-origin",
};

// --- parseRobots --------------------------------------------------------------------------

test("parseRobots: CAPITALIZED directives (W3C trap) parse case-insensitively", () => {
  const text = [
    "# W3C-style robots.txt (shape probed live c832)",
    "User-agent: *",
    "Disallow: /W3C/People/ ",
    "Allow: /",
    "",
    "User-agent: HTTrack",
    "Disallow: /",
  ].join("\n");
  const r = parseRobots(text);
  assert.equal(r.status, "ok");
  assert.equal(r.disallow.length, 2);
  assert.equal(r.allow.length, 1);
  assert.equal(r.rule_count, 3);
  assert.ok(r.disallow[0].value === "/W3C/People/"); // trimmed
  assert.deepEqual(r.disallow[0].agent, ["*"]);
  assert.deepEqual(r.disallow[1].agent, ["httrack"]);
  assert.deepEqual(r.allow[0].agent, ["*"]);
});

test("parseRobots: multi-line user-agent block keeps agent across all its directives", () => {
  const text = "user-agent: a1\nuser-agent: a2\ndisallow: /x\nallow: /y\ndisallow: /z\n";
  const r = parseRobots(text);
  assert.equal(r.rule_count, 3);
  assert.deepEqual(r.disallow.map((d) => d.value), ["/x", "/z"]);
  assert.deepEqual(r.allow.map((a) => a.value), ["/y"]);
  for (const d of r.disallow) assert.deepEqual(d.agent, ["a1", "a2"]);
  assert.deepEqual(r.allow[0].agent, ["a1", "a2"]);
});

test("parseRobots: empty Disallow: (iana.org) counts as no rule; comment-only file has 0 rules", () => {
  const r1 = parseRobots("user-agent: *\nDisallow:\n");
  assert.equal(r1.rule_count, 0);
  const r2 = parseRobots("# nothing here\n   # more comments\n");
  assert.equal(r2.status, "ok");
  assert.equal(r2.rule_count, 0);
});

test("parseRobots: sitemap: hint lines collected (cloudflare inline hint) + host + crawl-delay", () => {
  const text = "user-agent: *\ndisallow: /private/\nsitemap: https://example.com/sitemap.xml\nhost: https://example.com\ncrawl-delay: 5\n";
  const r = parseRobots(text);
  assert.deepEqual(r.sitemaps, ["https://example.com/sitemap.xml"]);
  assert.equal(r.host, "https://example.com");
  assert.equal(r.crawl_delay, 5);
});

test("parseRobots: inline comments stripped; malformed lines ignored; null -> unavailable", () => {
  const r = parseRobots("user-agent: *\ndisallow: /a # trailing note\ngarbage line\n");
  assert.equal(r.rule_count, 1);
  assert.equal(r.disallow[0].value, "/a");
  assert.equal(parseRobots(null).status, "unavailable");
  assert.equal(parseRobots(null).rule_count, 0);
});

test("parseRobots: agent list before any directive is global (*); sections restart cleanly", () => {
  const text = "disallow: /global/\nuser-agent: b\ndisallow: /b/\n";
  const r = parseRobots(text);
  assert.deepEqual(r.disallow.map((d) => [d.agent, d.value]), [[["*"], "/global/"], [["b"], "/b/"]]);
});

// --- parseSitemap -------------------------------------------------------------------------

test("parseSitemap: plain sitemap counts every <loc>", () => {
  const xml = `<?xml version="1.0"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://a.example/1</loc></url>
  <url><loc>https://a.example/2</loc></url>
  <url><loc>https://a.example/3</loc></url>
</urlset>`;
  const s = parseSitemap(xml);
  assert.equal(s.status, "ok");
  assert.equal(s.is_index, false);
  assert.equal(s.direct_count, 3);
  assert.equal(s.nested_count, 0);
  assert.equal(s.locs.length, 3);
});

test("parseSitemap: SITEMAPINDEX (cloudflare shape) splits direct vs nested <loc>", () => {
  // 2 direct sitemaps + 3 nested child sitemaps, mimicking cloudflare.com's 8+9 split scaled down
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap><loc>https://cf.example/sitemaps/blog.xml</loc></sitemap>
  <sitemap><loc>https://cf.example/sitemaps/devs.xml</loc></sitemap>
  <sitemap><loc>https://cf.example/sitemaps/docs.xml</loc></sitemap>
</sitemapindex>`;
  const s = parseSitemap(xml);
  assert.equal(s.is_index, true);
  assert.equal(s.nested_count, 3);
  assert.equal(s.direct_count, 0);
  assert.equal(s.locs.length, 3);
});

test("parseSitemap: mixed direct + nested (index with both counts)", () => {
  const xml = `<sitemapindex>
  <loc>https://example.com/direct.xml</loc>
  <sitemap><loc>https://example.com/nested1.xml</loc></sitemap>
  <sitemap><loc>https://example.com/nested2.xml</loc></sitemap>
</sitemapindex>`;
  const s = parseSitemap(xml);
  assert.equal(s.is_index, true);
  assert.equal(s.direct_count, 1);
  assert.equal(s.nested_count, 2);
  assert.deepEqual(s.locs, [
    "https://example.com/direct.xml",
    "https://example.com/nested1.xml",
    "https://example.com/nested2.xml",
  ]);
});

test("parseSitemap: &amp; entity decoded; CDATA tolerated; null -> unavailable; empty -> 0", () => {
  const s1 = parseSitemap("<urlset><loc>a&amp;b</loc></urlset>");
  assert.equal(s1.locs[0], "a&b");
  const s2 = parseSitemap("<urlset><loc><![CDATA[https://x.example/1]]></loc></urlset>");
  assert.equal(s2.locs[0], "https://x.example/1");
  assert.equal(parseSitemap(null).status, "unavailable");
  const s3 = parseSitemap("<urlset></urlset>");
  assert.equal(s3.status, "ok");
  assert.equal(s3.locs.length, 0);
});

// --- securityHeaders -----------------------------------------------------------------------

test("securityHeaders: all four present (iana.org shape) -> missing empty", () => {
  const s = securityHeaders(H_ALL);
  assert.deepEqual(s.missing, []);
  assert.equal(s.present.length, 4);
  assert.equal(s.tls_cert, null);
});

test("securityHeaders: none present (workers.dev shape) -> all four missing", () => {
  const s = securityHeaders({ server: "cloudflare", "cf-ray": "abc" });
  assert.equal(s.missing.length, 4);
  assert.equal(s.present.length, 0);
  assert.equal(s.hsts, null);
  assert.equal(s.csp, null);
  assert.equal(s.x_frame_options, null);
  assert.equal(s.referrer_policy, null);
});

test("securityHeaders: HSTS+CSP only (w3.org shape) -> XFO + referrer-policy missing", () => {
  const s = securityHeaders({
    "strict-transport-security": "max-age=31536000",
    "content-security-policy": "default-src 'none'",
  });
  assert.deepEqual(s.missing, ["x-frame-options", "referrer-policy"]);
});

test("securityHeaders: null / non-object headers degrade to all-missing", () => {
  const s = securityHeaders(null);
  assert.equal(s.missing.length, 4);
  assert.equal(securityHeaders("bogus").missing.length, 4);
});

// --- auditSite -----------------------------------------------------------------------------

test("auditSite: fully hardened site (iana.org shape) -> verdict ok, no findings", () => {
  const docs = {
    page: { status: 200, headers: H_ALL, text: "<html></html>" },
    robots: { status: 200, headers: {}, text: "user-agent: *\ndisallow: /private/\n" },
    sitemap: { status: 200, headers: {}, text: "<urlset><url><loc>https://x/</loc></url></urlset>" },
    llms: { status: 200, headers: {}, text: "# llms" },
  };
  const a = auditSite(docs);
  assert.equal(a.verdict, "ok");
  assert.deepEqual(a.findings, []);
  assert.equal(a.security.tls_cert, null);
  assert.equal(a.robots.rule_count, 1);
  assert.equal(a.sitemap.locs.length, 1);
  assert.equal(a.llms.present, true);
});

test("auditSite: page 404 -> major page_unreachable dominates", () => {
  const a = auditSite({ page: { status: 404, headers: {}, text: null } });
  assert.equal(a.verdict, "major");
  assert.ok(a.findings.some((f) => f.code === "page_unreachable"));
});

test("auditSite: page fetch null (upstream_failed) -> major page_unavailable", () => {
  const a = auditSite({ page: { status: null, headers: null, text: null } });
  assert.equal(a.verdict, "major");
  assert.ok(a.findings.some((f) => f.code === "page_unavailable"));
});

test("auditSite: robots/sitemap 404 (example.com shape) -> minors, not majors", () => {
  const a = auditSite({
    page: { status: 200, headers: H_ALL, text: "" },
    robots: { status: 404, headers: {}, text: null },
    sitemap: { status: 404, headers: {}, text: null },
    llms: { status: 404, headers: {}, text: null },
  });
  assert.equal(a.verdict, "minor");
  assert.ok(a.findings.some((f) => f.code === "robots_missing"));
  assert.ok(a.findings.some((f) => f.code === "sitemap_missing"));
  assert.equal(a.robots, null);
  assert.equal(a.sitemap, null);
  assert.equal(a.llms, null);
  assert.ok(!a.findings.some((f) => f.severity === "major"));
});

test("auditSite: workers.dev shape (all 4 headers missing) -> major no_security_headers once", () => {
  const a = auditSite({
    page: { status: 200, headers: { server: "cloudflare" }, text: "" },
    robots: { status: 200, headers: {}, text: "user-agent: *\ndisallow: /admin/\n" },
    sitemap: { status: 404, headers: {}, text: null },
    llms: { status: 200, headers: {}, text: "# llms\n" },
  });
  assert.equal(a.verdict, "major");
  assert.equal(a.findings.filter((f) => f.code === "no_security_headers").length, 1);
  // the major collapse must NOT also emit 4 per-header minors
  assert.equal(a.findings.filter((f) => f.code === "missing_header").length, 0);
  assert.ok(a.findings.some((f) => f.code === "sitemap_missing"));
});

test("auditSite: w3.org shape (HSTS+CSP only) -> exactly 2 missing_header minors", () => {
  const a = auditSite({
    page: { status: 200, headers: { "strict-transport-security": "max-age=31536000", "content-security-policy": "default-src 'none'" }, text: "" },
    robots: { status: 200, headers: {}, text: "user-agent: *\ndisallow: /W3C/People/\n" },
    sitemap: { status: 404, headers: {}, text: null },
  });
  assert.equal(a.verdict, "minor");
  const mh = a.findings.filter((f) => f.code === "missing_header");
  assert.deepEqual(mh.map((f) => f.detail).sort(), ["referrer-policy", "x-frame-options"]);
});

test("auditSite: HSTS without max-age -> hsts_no_max_age minor; empty robots -> robots_empty minor", () => {
  const a = auditSite({
    page: { status: 200, headers: { "strict-transport-security": "preload" }, text: "" },
    robots: { status: 200, headers: {}, text: "# no rules\n" },
    sitemap: { status: 200, headers: {}, text: "<urlset></urlset>" },
  });
  assert.ok(a.findings.some((f) => f.code === "hsts_no_max_age"));
  assert.ok(a.findings.some((f) => f.code === "robots_empty"));
  assert.ok(a.findings.some((f) => f.code === "sitemap_empty"));
  assert.equal(a.verdict, "minor");
});

test("auditSite: determinism — same docs twice -> byte-identical JSON", () => {
  const docs = {
    page: { status: 200, headers: H_ALL, text: "" },
    robots: { status: 200, headers: {}, text: "user-agent: *\ndisallow: /a\n" },
    sitemap: { status: 200, headers: {}, text: "<urlset><url><loc>https://x/</loc></url></urlset>" },
  };
  const j1 = JSON.stringify(auditSite(docs));
  const j2 = JSON.stringify(auditSite(docs));
  assert.equal(j1, j2);
});
