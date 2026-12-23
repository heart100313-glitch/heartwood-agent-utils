import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DOH_BASE,
  DoH_TYPES,
  dohUrl,
  parseMx,
  findSpf,
  findDmarc,
  parseIps,
  parseAaaa,
  parseNs,
  dnsAuthReport,
} from "./lib/dns_auth.mjs";

// Wire shapes VERIFIED LIVE c829:
//  - A/AAAA Answer[].data = raw IP string
//  - MX     Answer[].data = "10 smtp.google.com." (priority SPACE host, trailing dot)
//  - TXT    Answer[].data = string record (SPF "v=spf1 ...", DMARC "v=DMARC1; p=...")
//  - SOA-synthesis no-MX: Answer[].data = "0 ." (host "." => no MX)
//  - Status:3 = NXDOMAIN; Status:0 + empty Answer = valid NODATA.
const A_OK = (ip) => ({ Status: 0, Answer: [{ name: "example.com.", type: 1, data: ip }] });
const MX_OK = (entries) => ({ Status: 0, Answer: entries.map((data) => ({ name: "example.com.", type: 15, data })) });
const TXT_OK = (recs) => ({ Status: 0, Answer: recs.map((data) => ({ name: "example.com.", type: 16, data })) });
const NX = { Status: 3, Answer: [] };

test("dohUrl: name + type name maps to number", () => {
  assert.equal(dohUrl("iana.org", "A"), `${DOH_BASE}?name=iana.org&type=1`);
  assert.equal(dohUrl("dmarc.example", "TXT"), `${DOH_BASE}?name=dmarc.example&type=16`);
  assert.ok(DoH_TYPES.MX === 15 && DoH_TYPES.AAAA === 28 && DoH_TYPES.NS === 2);
});

test("parseMx: sorted by priority, trailing dot trimmed", () => {
  const r = parseMx(MX_OK(["10 smtp.example.com.", "5 aspmx.example.com.", "1 smtp.example.com."]));
  assert.equal(r.status, "ok");
  assert.equal(r.count, 3);
  assert.deepEqual(r.records, [
    { priority: 1, host: "smtp.example.com" },
    { priority: 5, host: "aspmx.example.com" },
    { priority: 10, host: "smtp.example.com" },
  ]);
});

test("parseMx: SOA-synthesis '0 .' => no-MX (count 0, ok not error)", () => {
  const r = parseMx(MX_OK(["0 ."]));
  assert.equal(r.status, "ok");
  assert.equal(r.count, 0);
  assert.deepEqual(r.records, []);
});

test("parseMx: NODATA (Status 0, no Answer) => count 0 ok", () => {
  assert.deepEqual(parseMx({ Status: 0 }), { status: "ok", count: 0, records: [] });
});

test("parseMx: NXDOMAIN => nxdomain", () => {
  assert.equal(parseMx(NX).status, "nxdomain");
});

test("parseMx: null => unavailable", () => {
  assert.equal(parseMx(null).status, "unavailable");
});

test("findSpf: v=spf1 first field, policy from all-mechanism", () => {
  const r = findSpf(TXT_OK(['v=spf1 include:_spf.google.com ~all']));
  assert.equal(r.has_spf, true);
  assert.equal(r.policy, "permerror");
  assert.ok(r.record.startsWith("v=spf1"));
});

test("findSpf: -all => fail; ?all => neutral; absent all => none", () => {
  assert.equal(findSpf(TXT_OK(["v=spf1 -all"])).policy, "fail");
  assert.equal(findSpf(TXT_OK(["v=spf1 ip4:0.0.0.0/8 ?all"])).policy, "neutral");
  assert.equal(findSpf(TXT_OK(["v=spf1 include:x"])).policy, "none");
});

test("findSpf: v=spf1 must be the FIRST field (RFC 7208)", () => {
  // record where v=spf1 is not first is not a valid SPF record
  const r = findSpf(TXT_OK(["foo v=spf1 -all"]));
  assert.equal(r.has_spf, false);
});

test("findSpf: quoted TXT record gets unquoted", () => {
  const r = findSpf(TXT_OK(['"v=spf1 include:_spf.example.com ~all"']));
  assert.equal(r.has_spf, true);
  assert.equal(r.policy, "permerror");
  assert.equal(r.record, "v=spf1 include:_spf.example.com ~all");
});

test("findSpf: no TXT => has_spf false ok; NXDOMAIN => nxdomain", () => {
  assert.equal(findSpf(TXT_OK([])).has_spf, false);
  assert.equal(findSpf(NX).status, "nxdomain");
});

test("findDmarc: v=DMARC1 + p= parsed (semicolon-separated tags)", () => {
  const r = findDmarc(TXT_OK(['"v=DMARC1; p=reject; rua=mailto:dmarc@ex.com"']));
  assert.equal(r.has_dmarc, true);
  assert.equal(r.policy, "reject");
});

test("findDmarc: v=DMARC1 without p= => has_dmarc true, policy null", () => {
  const r = findDmarc(TXT_OK(['v=DMARC1; rua=mailto:d@ex.com']));
  assert.equal(r.has_dmarc, true);
  assert.equal(r.policy, null);
});

test("findDmarc: non-DMARC TXT ignored", () => {
  const r = findDmarc(TXT_OK(["v=spf1 -all"]));
  assert.equal(r.has_dmarc, false);
});

test("parseIps: dedup + sort (deterministic)", () => {
  const resp = { Status: 0, Answer: [{ data: "9.9.9.9", type: 1 }, { data: "1.1.1.1", type: 1 }, { data: "9.9.9.9", type: 1 }] };
  const r = parseIps(resp);
  assert.equal(r.count, 2);
  assert.deepEqual(r.ips, ["1.1.1.1", "9.9.9.9"]);
});

test("parseAaaa: AAAA only", () => {
  const resp = { Status: 0, Answer: [{ data: "::1", type: 28 }, { data: "9.9.9.9", type: 1 }] };
  const r = parseAaaa(resp);
  assert.equal(r.count, 1);
  assert.deepEqual(r.ips, ["::1"]);
});

test("parseNs: trailing dot trimmed, deduped, sorted", () => {
  const resp = { Status: 0, Answer: [{ data: "ns2.ex.com.", type: 2 }, { data: "ns1.ex.com.", type: 2 }, { data: "ns2.ex.com.", type: 2 }] };
  const r = parseNs(resp);
  assert.equal(r.count, 2);
  assert.deepEqual(r.servers, ["ns1.ex.com", "ns2.ex.com"]);
});

test("report: hardened = SPF(non-pass) + DMARC p=", () => {
  const rep = dnsAuthReport("example.com", {
    a: A_OK("1.1.1.1"),
    aaaa: { Status: 0 },
    mx: MX_OK(["10 mail.example.com."]),
    txt: TXT_OK(["v=spf1 include:_spf.example.com ~all"]),
    dmarc: TXT_OK(["v=DMARC1; p=quarantine"]),
  });
  assert.equal(rep.verdict, "hardened");
  assert.equal(rep.spf.policy, "permerror");
  assert.equal(rep.dmarc.policy, "quarantine");
  assert.equal(rep.mx.count, 1);
  assert.equal(rep.a.count, 1);
});

test("report: partial = SPF only, no DMARC", () => {
  const rep = dnsAuthReport("example.com", {
    a: A_OK("1.1.1.1"),
    mx: MX_OK(["0 ."]),
    txt: TXT_OK(["v=spf1 -all"]),
    dmarc: { Status: 0 },
  });
  assert.equal(rep.verdict, "partial");
});

test("report: none = no SPF and no DMARC", () => {
  const rep = dnsAuthReport("example.com", { a: A_OK("1.1.1.1"), mx: { Status: 0 }, txt: { Status: 0 }, dmarc: { Status: 0 } });
  assert.equal(rep.verdict, "none");
});

test("report: SPF with pass (no all-mech) + DMARC => partial not hardened", () => {
  const rep = dnsAuthReport("example.com", {
    a: A_OK("1.1.1.1"),
    mx: { Status: 0 },
    txt: TXT_OK(["v=spf1 ip4:0.0.0.0/0"]), // no all-mechanism => policy none
    dmarc: TXT_OK(["v=DMARC1; p=reject"]),
  });
  assert.equal(rep.verdict, "partial");
});

test("report: domain NXDOMAIN (A + TXT both) => no_records", () => {
  const rep = dnsAuthReport("nope.invalid", { a: NX, aaaa: NX, mx: NX, txt: NX, dmarc: NX });
  assert.equal(rep.verdict, "no_records");
});

test("report: all null => unavailable", () => {
  const rep = dnsAuthReport("x.com", {});
  assert.equal(rep.verdict, "unavailable");
});

test("determinism: same inputs => identical JSON body (no timestamps)", () => {
  const input = { a: A_OK("1.1.1.1"), mx: MX_OK(["0 ."]), txt: TXT_OK(["v=spf1 -all"]), dmarc: { Status: 0 } };
  const a = JSON.stringify(dnsAuthReport("example.com", input));
  const b = JSON.stringify(dnsAuthReport("example.com", input));
  assert.equal(a, b);
  assert.ok(!/timestamp|generatedAt|now/i.test(a));
});
