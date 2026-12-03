// Wave-5 hardening suite: fail-closed edges around the new hepatic covariate,
// comparator scenario selection, TDM measurement sanity, the #pk= hash codec,
// and CSV injection on every shipped surface.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Engine = require("../js/pk-engine.js");
const Pop = require("../js/pk-populations.js");
const Rep = require("../js/pk-report.js");

const rootDir = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(rootDir, p), "utf8");
const PATIENT = { sex: "male", age: 48, weightKg: 76, heightCm: 175, serumCreatinine: 1.0 };
const VANCO = Engine.PRESET_DRUGS[0];
const REGIMEN = {
  doseMg: 1000, intervalH: 12, numDoses: 8, mecMgL: 10, mtcMgL: 40,
  route: "infusion", infusionDurationH: 1, kaPerH: 2, bioavailabilityF: 1
};

/* ------------------------------------------------------------------ */
/* Hepatic covariate edges                                               */
/* ------------------------------------------------------------------ */

test("hepaticRatio = 1 is the explicit identity, never a surprise multiplier", () => {
  const withOne = Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: 1 });
  const without = Engine.derivePatientPK(VANCO, PATIENT);
  assert.deepEqual(
    { vdL: withOne.vdL, clLPerH: withOne.clLPerH, kePerH: withOne.kePerH },
    { vdL: without.vdL, clLPerH: without.clLPerH, kePerH: without.kePerH }
  );
});

test("hepaticRatio undefined/null/NaN are all rejected or defaulted safely", () => {
  assert.doesNotThrow(() => Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: undefined }));
  assert.throws(() => Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: null }));
  assert.throws(() => Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: NaN }));
  assert.throws(() => Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: -0.01 }));
  assert.throws(() => Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: "abc" }));
});

test("extreme hepaticRatio values scale clearance predictably", () => {
  const mild = Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: 2 });
  assert.ok(mild.clLPerH > Engine.derivePatientPK(VANCO, PATIENT).clLPerH);
  // On a low-renal-fraction drug the hepatic share dominates the clearance.
  const theo = Engine.PRESET_DRUGS.find((d) => d.id === "theophylline-oral");
  const tiny = Engine.derivePatientPK(theo, { ...PATIENT, hepaticRatio: 0.01 });
  assert.ok(tiny.clLPerH > 0);
  assert.ok(tiny.halfLifeH > Engine.derivePatientPK(theo, PATIENT).halfLifeH * 1.5);
});

/* ------------------------------------------------------------------ */
/* Comparator selection edges                                            */
/* ------------------------------------------------------------------ */

test("runComparator accepts a single scenario and still returns metrics", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["hepatic"]);
  assert.equal(cmp.scenarios.length, 1);
  assert.equal(cmp.scenarios[0].id, "hepatic");
});

test("runComparator throws on non-array, sparse, and oversized selections", () => {
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, REGIMEN, "standard,renal"));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", , "renal"]));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, REGIMEN, new Array(7).fill("standard")));
});

test("runComparator throws on a null patient object", () => {
  assert.throws(() => Pop.runComparator(VANCO, null, REGIMEN, ["standard"]));
  assert.throws(() => Pop.runComparator(VANCO, undefined, REGIMEN, ["standard"]));
});

test("pediatric fixture is independent of the base patient's covariates", () => {
  const a = Pop.runComparator(VANCO, { ...PATIENT, weightKg: 60 }, REGIMEN, ["pediatric"]);
  const b = Pop.runComparator(VANCO, { ...PATIENT, weightKg: 110, serumCreatinine: 2 }, REGIMEN, ["pediatric"]);
  assert.equal(a.scenarios[0].pk.vdL, b.scenarios[0].pk.vdL);
  assert.equal(a.scenarios[0].pk.clLPerH, b.scenarios[0].pk.clLPerH);
});

/* ------------------------------------------------------------------ */
/* TDM edges                                                             */
/* ------------------------------------------------------------------ */

test("recommendDoseAdjustment throws only when the trough truly exceeds the peak", () => {
  const base = { vdL: 50, kePerH: 0.07, doseMg: 500, intervalH: 24, mecMgL: 10, mtcMgL: 40 };
  assert.throws(() => Pop.recommendDoseAdjustment({ ...base, measuredPeakMgL: 20, measuredTroughMgL: 25 }));
  // A flat draw (peak == trough) is degenerate but consistent: it must not crash.
  const flat = Pop.recommendDoseAdjustment({ ...base, measuredPeakMgL: 20, measuredTroughMgL: 20 });
  assert.equal(flat.keEstimateH, base.kePerH); // ke estimate falls back to the model
});

test("recommendDoseAdjustment handles extreme-but-valid inputs without NaN leaks", () => {
  const base = { vdL: 50, kePerH: 0.07, doseMg: 500, intervalH: 24, mecMgL: 10, mtcMgL: 40, doseStepMg: 50 };
  for (const [p, t] of [[199.9, 0.01], [0.11, 0.001], [150, 149.9]]) {
    if (t >= p) continue;
    const rec = Pop.recommendDoseAdjustment({ ...base, measuredPeakMgL: p, measuredTroughMgL: t });
    assert.ok(rec.candidates.every((c) => Number.isFinite(c.predictedPeakMgL) && Number.isFinite(c.predictedTroughMgL)), `${p}/${t}`);
  }
});

test("doseStepMg edge values stay valid multiples in candidate doses", () => {
  const base = { vdL: 50, kePerH: 0.07, doseMg: 500, intervalH: 24, mecMgL: 10, mtcMgL: 40 };
  for (const step of [5, 12.5, 500]) {
    const rec = Pop.recommendDoseAdjustment({ ...base, doseStepMg: step, measuredPeakMgL: 60, measuredTroughMgL: 10 });
    for (const c of rec.candidates) {
      assert.ok(Math.abs(c.doseMg / step - Math.round(c.doseMg / step)) < 1e-9, `${c.doseMg} vs step ${step}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* Hash codec edges                                                      */
/* ------------------------------------------------------------------ */

test("decodeScenarioHash never throws on hostile strings", () => {
  const hostile = ["#pk=", "#pk=%00", "#pk=\u{1f4a9}", "#pk=" + "A".repeat(4001), "#pk=AB#pk=CD", "#pk=?dose=1"];
  for (const h of hostile) {
    assert.equal(Rep.decodeScenarioHash(h), null, `accepted ${h.slice(0, 24)}`);
  }
  // A valid envelope smuggling a markup field decodes to a fieldless object, never a sink.
  const sneaky = "#pk=" + Buffer.from('{"v":1,"x":"<script>"}').toString("base64url");
  const dec = Rep.decodeScenarioHash(sneaky);
  assert.ok(dec === null || dec.x === undefined);
});

test("decodeScenarioHash ignores extra unknown fields silently", () => {
  const raw = Buffer.from(JSON.stringify({ v: 1, doseMg: 500, adminBackdoor: true, role: "root" })).toString("base64url");
  const dec = Rep.decodeScenarioHash(`#pk=${raw}`);
  assert.equal(dec.doseMg, 500);
  assert.equal(dec.adminBackdoor, undefined);
  assert.equal(dec.role, undefined);
});

test("encoded state never leaks fields outside the whitelist", () => {
  const hash = Rep.encodeScenarioHash({ doseMg: 500, password: "hunter2", apiKey: "secret", populations: { standard: true, HACK: true } });
  const dec = Rep.decodeScenarioHash(hash);
  assert.equal(dec.doseMg, 500);
  assert.equal(dec.password, undefined);
  assert.equal(dec.apiKey, undefined);
  assert.deepEqual(Object.keys(dec.populations), ["standard"]);
});

test("decoded numeric fields are always finite within their clamps", () => {
  const raw = Buffer.from(JSON.stringify({ v: 1, doseMg: -500, mtcMgL: 1e9, numDoses: 0.4, age: "abc" })).toString("base64url");
  const dec = Rep.decodeScenarioHash(`#pk=${raw}`);
  for (const k of ["doseMg", "mtcMgL", "numDoses"]) {
    if (dec[k] !== undefined) assert.ok(Number.isFinite(dec[k]), `${k} = ${dec[k]}`);
  }
  assert.equal(dec.doseMg, 25);          // clamped up from -500
  assert.equal(dec.mtcMgL, 100);         // clamped down
  assert.equal(dec.age, undefined);      // non-numeric dropped
});

/* ------------------------------------------------------------------ */
/* CSV injection on every shipped surface                                */
/* ------------------------------------------------------------------ */

test("comparator CSV cells can never begin with a spreadsheet formula char", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "renal"]);
  const csv = Rep.comparatorCsvRows(cmp);
  for (const line of csv.split("\n")) {
    for (const cell of line.split(",")) {
      const first = cell[0];
      if (first === '"' || first === "'") continue; // guarded or quoted
      assert.ok(!"=+-@\t".includes(first), `dangerous cell ${cell}`);
    }
  }
});

test("series CSV from the engine contains no formula-leading cells", () => {
  const pk = Engine.derivePatientPK(VANCO, PATIENT);
  const sim = Engine.simulate1Compartment({ vdL: pk.vdL, kePerH: pk.kePerH, route: "bolus", doseMg: 500, intervalH: 12, numDoses: 6, mecMgL: 10, mtcMgL: 40 });
  const csv = Engine.exportSeriesToCsv(sim, null);
  for (const line of csv.split("\n")) {
    for (const cell of line.split(",")) {
      const first = (cell || "")[0];
      if (!first) continue;
      assert.ok(!"=+-@\t".includes(first) || /\d/.test(cell), `dangerous cell ${cell}`);
    }
  }
});

/* ------------------------------------------------------------------ */
/* Static hygiene on the new shipped files                               */
/* ------------------------------------------------------------------ */

test("new modules carry no network or fetch capability", () => {
  for (const f of ["js/pk-populations.js", "js/pk-report.js"]) {
    const src = read(f);
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|import\(/.test(src), `${f} has a network sink`);
  }
});

test("new modules are UMD dual-mode like the rest of the bundle", () => {
  for (const f of ["js/pk-populations.js", "js/pk-report.js"]) {
    const src = read(f);
    assert.ok(/module\.exports/.test(src), `${f} lacks CommonJS export`);
    assert.ok(/DoseKinetics(Populations|Report)/.test(src), `${f} lacks browser global`);
  }
});

test("index.html loads the new modules before app.js in dependency order", () => {
  const html = read("index.html");
  const order = ["pk-engine.js", "pk-populations.js", "pk-report.js", "ui-svg.js", "app.js"]
    .map((f) => html.indexOf(`js/${f}`));
  assert.ok(order.every((i) => i >= 0), "missing script tag");
  for (let i = 1; i < order.length; i++) {
    assert.ok(order[i] > order[i - 1], `script order broken at ${i}`);
  }
});

test("app.js never writes inline style attributes that CSP would block", () => {
  const src = read("js/app.js");
  assert.ok(!/setAttribute\(\s*["']style["']/.test(src), "setAttribute('style') found");
  assert.ok(!/\.style\.cssText\s*=/.test(src), "cssText assignment found");
});

test("pk-report hash payload is capped before decode to bound parse cost", () => {
  const src = read("js/pk-report.js");
  assert.ok(/\{8,\d{3,5}\}/.test(src), "no length cap on hash payload regex");
});

test("new DOM ids used by app.js all exist in index.html", () => {
  const html = read("index.html");
  const app = read("js/app.js");
  const ids = new Set([...app.matchAll(/\$\("([a-z0-9-]+)"\)/g)].map((m) => m[1]));
  const missing = [...ids].filter((id) => !html.includes(`id="${id}"`));
  assert.deepEqual(missing, [], `app queries ids absent from index.html: ${missing}`);
});

test("disclaimer text on every new public surface keeps the educational scope", () => {
  const html = read("index.html");
  assert.ok(/Educational/i.test(html) && /not clinical medical advice/i.test(html));
  const rep = Rep.buildMarkdownReport({ drug: {}, regimen: {}, summary: {}, disclaimer: Rep.DISCLAIMER });
  assert.ok(/Not medical advice/i.test(rep));
});

test("npm test enumerates every test file explicitly for Node 22/24 portability", () => {
  const pkg = JSON.parse(read("package.json"));
  const script = pkg.scripts && pkg.scripts.test;
  assert.equal(typeof script, "string");
  assert.ok(!/node --test\s+tests\/?\s*$/.test(script), "bare tests/ directory is version-dependent");
  const files = fs.readdirSync(path.join(rootDir, "tests"))
    .filter((f) => f.endsWith(".test.js"))
    .sort();
  assert.ok(files.length >= 10, "test inventory unexpectedly small");
  for (const f of files) {
    assert.ok(script.includes(`tests/${f}`), `missing explicit test file ${f}`);
  }
});

test("public report copy never presents the unkeyed digest as a signature", () => {
  const readme = read("README.md");
  const html = read("index.html");
  const app = read("js/app.js");
  const report = read("js/pk-report.js");
  for (const text of [readme, html, app]) {
    assert.doesNotMatch(text, /Signed Simulation Report Export|>Signed JSON<|Signed report JSON|Paste a signed report|signs, edits|Signed report digest|dosekinetics_signed_report\.json/i);
  }
  assert.doesNotMatch(readme, /report signed with/i);
  assert.match(readme, /unkeyed/i);
  assert.match(readme, /anyone can edit the payload and recompute it/i);
  assert.match(readme, /not signer identity/i);
  assert.match(html, /SHA-256 Integrity Report Export/);
  assert.match(html, /No private key or signer identity is verified/);
  assert.match(app, /dosekinetics_integrity_report\.json/);
  assert.match(app, /Integrity report digest sha256/);
  assert.doesNotMatch(report, /Digest: .*unsigned/);
});

test("renal scaling documentation separates creatinine clearance from drug clearance", () => {
  const readme = read("README.md");
  const html = read("index.html");
  assert.match(readme, /estimated creatinine clearance/i);
  assert.match(readme, /renal fraction/i);
  assert.match(readme, /hepatic multiplier/i);
  assert.doesNotMatch(readme, /clears the body via the Cockcroft-Gault/i);
  assert.match(html, /Cockcroft-Gault creatinine clearance inside a renal\/hepatic clearance-scaling model/i);
  assert.match(html, /Renal-Adjusted Clearance/);
});

test("population comparator copy does not claim identical absolute dosing", () => {
  const readme = read("README.md");
  const html = read("index.html");
  const app = read("js/app.js");
  for (const text of [readme, html, app]) {
    assert.doesNotMatch(text, /identical regimen/i);
  }
  assert.match(readme, /pediatric arm converts the adult dose to a mg\/kg rate/i);
  assert.match(html, /pediatric arm converts the adult dose to a mg\/kg rate/i);
  assert.match(app, /same adult absolute-dose regimen/i);
});

test("first-run instructions and external browser audit scope are explicit", () => {
  const readme = read("README.md");
  assert.match(readme, /## First run/);
  assert.match(readme, /python3 -m http\.server 8000/);
  assert.match(readme, /historical external Chromium audit/i);
  assert.match(readme, /standalone clone cannot reproduce/i);
  assert.match(readme, /not fresh browser acceptance evidence/i);
  assert.doesNotMatch(readme, /verifies 62 checks in real headless Chromium at 1440x900/i);
});
