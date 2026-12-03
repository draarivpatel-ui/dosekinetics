// Report & bookmark suite: CSV text-cell injection safety, comparator CSV rows,
// report payload shape, signed export + tamper verification, Markdown rendering,
// #pk= hash codec, and the in-page self-test runner.

const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const Engine = require("../js/pk-engine.js");
const Pop = require("../js/pk-populations.js");
const Rep = require("../js/pk-report.js");

const PATIENT = { sex: "male", age: 48, weightKg: 76, heightCm: 175, serumCreatinine: 1.0 };
const VANCO = Engine.PRESET_DRUGS[0];

function comparatorFixture() {
  return Pop.runComparator(VANCO, PATIENT, {
    doseMg: 1000, intervalH: 12, numDoses: 8, mecMgL: 10, mtcMgL: 40,
    route: "infusion", infusionDurationH: 1, kaPerH: 2, bioavailabilityF: 1
  }, ["standard", "renal", "missed"]);
}

function payloadFixture() {
  const pk = Engine.derivePatientPK(VANCO, PATIENT);
  const sim = Engine.simulate1Compartment({
    vdL: pk.vdL, kePerH: pk.kePerH, route: "infusion", infusionDurationH: 1,
    doseMg: 1000, intervalH: 12, numDoses: 8, mecMgL: 10, mtcMgL: 40
  });
  return Rep.buildReportPayload({
    drug: VANCO, patient: pk.metrics, pk, sim,
    regimen: { route: "infusion", doseMg: 1000, loadingDoseMg: 0, intervalH: 12, numDoses: 8, mecMgL: 10, mtcMgL: 40 },
    comparatorScenarios: comparatorFixture().scenarios
  });
}

/* ------------------------------------------------------------------ */
/* CSV text-cell safety                                                  */
/* ------------------------------------------------------------------ */

test("csvTextCell guards every spreadsheet formula leader", () => {
  for (const lead of ["=", "+", "-", "@", "\t", " "]) {
    const out = Rep.csvTextCell(`${lead}SUM(1,2)`);
    assert.ok(!out.startsWith(lead === " " ? " " : lead) || out.startsWith('"'), `${JSON.stringify(lead)} unguarded: ${out}`);
    assert.ok(out.includes("'"), `${JSON.stringify(lead)} missing guard quote: ${out}`);
  }
});

test("csvTextCell passes plain labels through untouched", () => {
  assert.equal(Rep.csvTextCell("Standard Adult"), "Standard Adult");
  assert.equal(Rep.csvTextCell("Renal Impairment"), "Renal Impairment");
  assert.equal(Rep.csvTextCell(-12.5), "-12.5");
  assert.equal(Rep.csvTextCell("\u200B=SUM(1,2)"), '"\'\u200B=SUM(1,2)"');
  assert.equal(Rep.csvTextCell("\u00A0+SUM(1,2)"), '"\'\u00A0+SUM(1,2)"');
  assert.equal(Rep.csvTextCell(" \uFEFF@cmd"), '"\' \uFEFF@cmd"');
});

test("csvTextCell quotes commas, quotes, and newlines per RFC 4180", () => {
  assert.equal(Rep.csvTextCell("a,b"), '"a,b"');
  assert.equal(Rep.csvTextCell('say "hi"'), '"say ""hi"""');
  assert.equal(Rep.csvTextCell("line\nbreak"), '"line\nbreak"');
});

test("csvTextCell null/undefined/empty map to an empty cell", () => {
  assert.equal(Rep.csvTextCell(null), "");
  assert.equal(Rep.csvTextCell(undefined), "");
  assert.equal(Rep.csvTextCell(""), "");
});

test("csvTextCell converts numbers to strings without guarding", () => {
  assert.equal(Rep.csvTextCell(12.5), "12.5");
  assert.equal(Rep.csvTextCell(0), "0");
});

test("comparatorCsvRows emits one guarded row per scenario plus header", () => {
  const csv = Rep.comparatorCsvRows(comparatorFixture());
  const lines = csv.split("\n");
  assert.equal(lines.length, 4);
  assert.equal(lines[0], "scenario,dose_mg,cmax_mg_l,cmin_mg_l,auc_tau_mg_h_l,time_in_window_pct,hours_above_mtc,hours_below_mec,accumulation_index,half_life_h");
});

test("comparatorCsvRows numeric cells are finite-only fixed precision", () => {
  const csv = Rep.comparatorCsvRows(comparatorFixture());
  for (const line of csv.split("\n").slice(1)) {
    const cells = line.split(",");
    assert.equal(cells.length, 10);
    for (const cell of cells.slice(1)) {
      assert.ok(/^-?\d+(\.\d+)?$/.test(cell) || cell === "", `bad numeric cell ${cell}`);
    }
  }
});

test("comparatorCsvRows guards a hostile scenario label", () => {
  const fake = { scenarios: [{ id: "x", label: "=cmd|' /C calc'!A0", doseMg: 1, metrics: {} }] };
  const csv = Rep.comparatorCsvRows(fake);
  const cell = csv.split("\n")[1].split(",")[0];
  assert.ok(!cell.startsWith("="), `formula-leading cell: ${cell}`);
});

test("comparatorCsvRows handles a null comparator without throwing", () => {
  assert.equal(Rep.comparatorCsvRows(null), "scenario,dose_mg,cmax_mg_l,cmin_mg_l,auc_tau_mg_h_l,time_in_window_pct,hours_above_mtc,hours_below_mec,accumulation_index,half_life_h");
});

/* ------------------------------------------------------------------ */
/* Report payload                                                        */
/* ------------------------------------------------------------------ */

test("buildReportPayload stamps schema, disclaimer, and all core blocks", () => {
  const p = payloadFixture();
  assert.equal(p.schema, Rep.REPORT_SCHEMA);
  assert.equal(p.disclaimer, Rep.DISCLAIMER);
  assert.equal(p.drug.id, "vancomycin-iv");
  assert.equal(p.regimen.doseMg, 1000);
  assert.ok(Number.isFinite(p.derivedPK.vdL));
  assert.ok(Number.isFinite(p.summary.peakConc));
  assert.equal(p.populationComparator.length, 3);
});

test("buildReportPayload comparator rows carry the full metric set", () => {
  const p = payloadFixture();
  for (const sc of p.populationComparator) {
    for (const k of ["scenario", "label", "doseMg", "cmax", "cmin", "aucTau", "timeInWindowPct", "hoursAboveMtc", "hoursBelowMec", "accumIndex", "halfLifeH"]) {
      assert.ok(k in sc, `missing ${k}`);
    }
  }
});

test("buildReportPayload renders non-finite numerics as null, never NaN", () => {
  const p = Rep.buildReportPayload({ drug: {}, patient: {}, pk: { vdL: NaN, clLPerH: Infinity }, sim: { summary: { peakConc: Infinity } }, regimen: {} });
  assert.equal(p.derivedPK.vdL, null);
  assert.equal(p.derivedPK.clLPerH, null);
  assert.equal(p.summary.peakConc, null);
  assert.doesNotThrow(() => JSON.stringify(p));
});

test("buildReportPayload includes the TDM block only when supplied", () => {
  const without = Rep.buildReportPayload({ drug: {}, patient: {}, pk: {}, sim: { summary: {} }, regimen: {} });
  assert.equal(without.tdmAdjustment, undefined);
  const withTdm = Rep.buildReportPayload({
    drug: {}, patient: {}, pk: {}, sim: { summary: {} }, regimen: {},
    tdm: { measuredPeakMgL: 48, measuredTroughMgL: 3, doseMg: 300, intervalH: 12, keEstimateH: 0.08, feasible: true }
  });
  assert.equal(withTdm.tdmAdjustment.recommendedDoseMg, 300);
  assert.equal(withTdm.tdmAdjustment.educationalOnly, true);
});

/* ------------------------------------------------------------------ */
/* Signed export + tamper verification                                   */
/* ------------------------------------------------------------------ */

test("exportSignedReport embeds a verifiable canonical SHA-256", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const parsed = JSON.parse(signed.json);
  assert.equal(parsed.schema, Rep.REPORT_SCHEMA);
  assert.equal(parsed.integrity.algorithm, "SHA-256");
  assert.equal(parsed.integrity.canonicalJsonSha256, crypto.createHash("sha256").update(signed.canonical, "utf8").digest("hex"));
});

test("verifyReportIntegrity passes an intact signed report", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const res = Rep.verifyReportIntegrity(signed.json);
  assert.equal(res.valid, true);
  assert.ok(/matches/i.test(res.reason));
  const poisoned = signed.json.replace("{", '{"__proto__":{"polluted":true},');
  assert.equal(Object.hasOwn(JSON.parse(poisoned), "__proto__"), true);
  assert.equal(Rep.verifyReportIntegrity(poisoned).valid, false);
});

test("verifyReportIntegrity accepts a parsed report object too", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const res = Rep.verifyReportIntegrity(JSON.parse(signed.json));
  assert.equal(res.valid, true);
});

test("a single flipped metric value fails verification", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const edited = JSON.parse(signed.json);
  edited.summary.peakConc += 0.001;
  const res = Rep.verifyReportIntegrity(edited);
  assert.equal(res.valid, false);
  assert.notEqual(res.actualSha, res.expectedSha);
});

test("a tampered digest field fails verification", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const edited = JSON.parse(signed.json);
  edited.integrity.canonicalJsonSha256 = "0".repeat(64);
  const res = Rep.verifyReportIntegrity(edited);
  assert.equal(res.valid, false);
});

test("a report with its integrity block stripped fails verification", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const edited = JSON.parse(signed.json);
  delete edited.integrity;
  const res = Rep.verifyReportIntegrity(edited);
  assert.equal(res.valid, false);
  assert.ok(/digest/i.test(res.reason));
});

test("verifyReportIntegrity rejects non-JSON text and non-report objects", () => {
  for (const input of ["not json", "{bad", "", "[]", "42", "null"]) {
    const res = Rep.verifyReportIntegrity(input);
    assert.equal(res.valid, false, `accepted ${JSON.stringify(input)}`);
  }
});

test("a malformed (non-hex) embedded digest fails verification", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const edited = JSON.parse(signed.json);
  edited.integrity.canonicalJsonSha256 = "zzzz";
  const res = Rep.verifyReportIntegrity(edited);
  assert.equal(res.valid, false);
  assert.ok(/malformed/i.test(res.reason));
});

test("a wrong algorithm claim fails verification", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const edited = JSON.parse(signed.json);
  edited.integrity.algorithm = "MD5";
  const res = Rep.verifyReportIntegrity(edited);
  assert.equal(res.valid, false);
});

test("the digest ignores key insertion order (canonical JSON)", () => {
  const a = Rep.exportSignedReport({ b: 1, a: { d: 4, c: 3 } });
  const b = Rep.exportSignedReport({ a: { c: 3, d: 4 }, b: 1 });
  // Same logical payload -> identical canonical hash regardless of write order.
  assert.equal(JSON.parse(a.json).integrity.canonicalJsonSha256, JSON.parse(b.json).integrity.canonicalJsonSha256);
});

/* ------------------------------------------------------------------ */
/* Markdown report                                                       */
/* ------------------------------------------------------------------ */

test("buildMarkdownReport renders scenario, metrics, and digest sections", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const md = Rep.buildMarkdownReport(JSON.parse(signed.json));
  assert.ok(/^# DoseKinetics Simulation Report/m.test(md));
  assert.ok(/Educational pharmacokinetic simulation/.test(md));
  assert.ok(/\| Peak concentration \|/.test(md));
  assert.ok(/Population Comparator/.test(md));
  assert.ok(/sha256|SHA-256/i.test(md));
});

test("buildMarkdownReport escapes pipe characters inside values", () => {
  const md = Rep.buildMarkdownReport({ drug: { id: "x", name: "a|b" }, regimen: {}, summary: {}, disclaimer: "d" });
  assert.ok(md.includes("a\\|b"));
});

test("buildMarkdownReport omits comparator and TDM tables when absent", () => {
  const md = Rep.buildMarkdownReport({ drug: {}, regimen: {}, summary: {} });
  assert.ok(!/Population Comparator/.test(md));
  assert.ok(!/TDM Dose Adjustment/.test(md));
});

test("buildMarkdownReport marks payloads with no integrity digest as missing", () => {
  const md = Rep.buildMarkdownReport({ drug: {}, regimen: {}, summary: {} });
  assert.ok(/Digest: missing/.test(md));
  assert.ok(!/unsigned/i.test(md));
});

/* ------------------------------------------------------------------ */
/* #pk= hash bookmarking                                                 */
/* ------------------------------------------------------------------ */

test("encode/decode round-trips the full scenario state", () => {
  const src = {
    doseMg: 750, intervalH: 12, numDoses: 8, loadingDoseMg: 1500,
    mecMgL: 10, mtcMgL: 40, age: 48, weightKg: 76, heightCm: 175,
    serumCreatinine: 1.2, route: "infusion", sex: "female",
    perturbType: "miss", perturbIndex: 3, delayHours: 6,
    populations: { standard: true, renal: true }
  };
  const hash = Rep.encodeScenarioHash(src, "vancomycin-iv");
  assert.ok(hash.startsWith("#pk="));
  const dec = Rep.decodeScenarioHash(hash);
  assert.equal(dec.drugId, "vancomycin-iv");
  assert.equal(dec.doseMg, 750);
  assert.equal(dec.intervalH, 12);
  assert.equal(dec.route, "infusion");
  assert.equal(dec.sex, "female");
  assert.equal(dec.perturbType, "miss");
  assert.equal(dec.populations.renal, true);
});

test("encoded hash uses only URL-safe base64url characters", () => {
  const hash = Rep.encodeScenarioHash({ doseMg: 123.456, mecMgL: 0.001 }, "vancomycin-iv");
  assert.ok(/^#pk=[A-Za-z0-9_-]+$/.test(hash), hash);
});

test("decode clamps out-of-range numerics into the UI ranges", () => {
  const dec = Rep.decodeScenarioHash(Rep.encodeScenarioHash({ doseMg: 99999, age: 5, mtcMgL: 9000, numDoses: 400 }));
  assert.equal(dec.doseMg, 4000);
  assert.equal(dec.age, 18);
  assert.equal(dec.mtcMgL, 100);
  assert.equal(dec.numDoses, 20);
});

test("decode drops unknown keys and invalid enum values", () => {
  const dec = Rep.decodeScenarioHash(Rep.encodeScenarioHash({ doseMg: 500, route: "bogus", sex: "x", junk: 1, evil: "onclick" }));
  assert.equal(dec.doseMg, 500);
  assert.equal(dec.route, undefined);
  assert.equal(dec.sex, undefined);
  assert.equal(dec.junk, undefined);
  assert.equal(dec.evil, undefined);
});

test("decode rejects malformed, wrong-prefix, and wrong-version hashes", () => {
  for (const h of ["", "#pk=", "#pk=!!!", "#pk=AAAA", "pk=abc", "#other=x", "#pk=" + "A".repeat(5000)]) {
    assert.equal(Rep.decodeScenarioHash(h), null, `accepted ${h.slice(0, 20)}`);
  }
  // wrong version: hand-craft a v=2 payload
  const raw = Buffer.from(JSON.stringify({ v: 2, doseMg: 500 })).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  assert.equal(Rep.decodeScenarioHash(`#pk=${raw}`), null);
});

test("decode drops population keys outside the [a-z] fixture alphabet", () => {
  const raw = Buffer.from(JSON.stringify({ v: 1, populations: { standard: true, EVAL: true, "x-y": true } })).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const dec = Rep.decodeScenarioHash(`#pk=${raw}`);
  assert.deepEqual(dec.populations, { standard: true });
});

test("decode never throws on adversarial payloads", () => {
  const bad = ["#pk=" + Buffer.from("{").toString("base64url"), "#pk=" + Buffer.from("[1,2]").toString("base64url"), "#pk=" + Buffer.from("null").toString("base64url")];
  for (const h of bad) {
    assert.doesNotThrow(() => Rep.decodeScenarioHash(h));
    assert.equal(Rep.decodeScenarioHash(h), null);
  }
});

test("encode skips non-finite and missing fields instead of writing NaN", () => {
  const hash = Rep.encodeScenarioHash({ doseMg: NaN, intervalH: Infinity, mecMgL: 10 });
  const dec = Rep.decodeScenarioHash(hash);
  assert.equal(dec.doseMg, undefined);
  assert.equal(dec.intervalH, undefined);
  assert.equal(dec.mecMgL, 10);
});

test("encode is deterministic for identical state", () => {
  const a = Rep.encodeScenarioHash({ doseMg: 500, intervalH: 12 }, "x-1");
  const b = Rep.encodeScenarioHash({ doseMg: 500, intervalH: 12 }, "x-1");
  assert.equal(a, b);
});

test("drug ids outside the slug alphabet are dropped from the hash", () => {
  const dec = Rep.decodeScenarioHash(Rep.encodeScenarioHash({ doseMg: 500 }, '"; DROP TABLE--'));
  assert.equal(dec.drugId, undefined);
  assert.equal(dec.doseMg, 500);
});

/* ------------------------------------------------------------------ */
/* In-page self-test runner                                              */
/* ------------------------------------------------------------------ */

test("runSelfTests returns a named result for every invariant check", () => {
  const results = Rep.runSelfTests();
  assert.ok(results.length >= 12, `${results.length} checks`);
  for (const r of results) {
    assert.ok(r.id && r.name, `unnamed check ${JSON.stringify(r)}`);
    assert.equal(typeof r.pass, "boolean");
    assert.equal(typeof r.detail, "string");
  }
});

test("runSelfTests currently passes every check against the live engine", () => {
  const results = Rep.runSelfTests();
  const failed = results.filter((r) => !r.pass);
  assert.equal(failed.length, 0, failed.map((f) => `${f.id}: ${f.detail}`).join("; "));
});

test("REPORT_SCHEMA is a stable namespaced version string", () => {
  assert.match(Rep.REPORT_SCHEMA, /^dosekinetics-report\/\d+$/);
});

test("verifyReportIntegrity tolerates surrounding whitespace on the JSON text", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  assert.equal(Rep.verifyReportIntegrity(`\n  ${signed.json}\n`).valid, true);
});

test("encode round-trips enum fields and all six population toggles", () => {
  const pops = { standard: true, pediatric: false, renal: true, hepatic: true, missed: false, catchup: true };
  const dec = Rep.decodeScenarioHash(Rep.encodeScenarioHash({ route: "oral", sex: "male", perturbType: "delay", delayHours: 6, populations: pops }, "dose-1"));
  assert.equal(dec.route, "oral");
  assert.equal(dec.sex, "male");
  assert.equal(dec.perturbType, "delay");
  assert.equal(dec.delayHours, 6);
  assert.deepEqual(dec.populations, pops);
});

test("markdown comparator section names every enabled scenario", () => {
  const signed = Rep.exportSignedReport(payloadFixture());
  const md = Rep.buildMarkdownReport(JSON.parse(signed.json));
  for (const label of ["Standard Adult", "Renal Impairment", "Missed Dose"]) {
    assert.ok(md.includes(label), `missing ${label} in markdown`);
  }
});

test("runSelfTests is deterministic across repeated runs", () => {
  const a = Rep.runSelfTests().map((r) => `${r.id}:${r.pass}`);
  const b = Rep.runSelfTests().map((r) => `${r.id}:${r.pass}`);
  assert.deepEqual(a, b);
});

test("self-test ids are unique and stable", () => {
  const ids = Rep.runSelfTests().map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const expected of ["sha-abc", "halflife", "prop-cmax", "prop-auc", "accum", "bateman-mass", "mass-2comp", "csv-safe", "hash-roundtrip", "hash-tamper", "report-sign", "markdown"]) {
    assert.ok(ids.includes(expected), `missing ${expected}`);
  }
});
