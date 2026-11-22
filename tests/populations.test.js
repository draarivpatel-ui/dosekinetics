// Population & organ-impairment comparator suite: fixture integrity, allometric
// pediatric scaling, hepatic clearance scaling, regimen perturbation events, and
// cross-scenario metric invariants on the shared comparator grid.

const test = require("node:test");
const assert = require("node:assert/strict");
const Engine = require("../js/pk-engine.js");
const Pop = require("../js/pk-populations.js");

const PATIENT = { sex: "male", age: 48, weightKg: 76, heightCm: 175, serumCreatinine: 1.0 };
const VANCO = Engine.PRESET_DRUGS[0];
const THEO = Engine.PRESET_DRUGS.find((d) => d.id === "theophylline-oral");
const REGIMEN = {
  doseMg: 1000, intervalH: 12, numDoses: 8, mecMgL: 10, mtcMgL: 40,
  route: "infusion", infusionDurationH: 1, kaPerH: 2, bioavailabilityF: 1, dtH: 0.1
};
const near = (a, b, rel = 1e-9) => Math.abs(a - b) <= rel * Math.max(1, Math.abs(b));

/* ------------------------------------------------------------------ */
/* Fixture integrity                                                     */
/* ------------------------------------------------------------------ */

test("POPULATION_SCENARIOS defines six unique labeled fixtures", () => {
  assert.equal(Pop.POPULATION_SCENARIOS.length, 6);
  const ids = new Set(Pop.POPULATION_SCENARIOS.map((s) => s.id));
  assert.equal(ids.size, 6);
  for (const s of Pop.POPULATION_SCENARIOS) {
    assert.ok(s.label && s.shortLabel, `${s.id} missing labels`);
    assert.ok(/^#[0-9a-f]{6}$/i.test(s.color), `${s.id} missing hex color`);
    assert.ok(s.dash !== undefined, `${s.id} missing dash style`);
    assert.ok(/fixture|illustrat|reference|educational/i.test(s.note), `${s.id} note lacks educational framing`);
  }
});

test("scenario ids cover the brief's five comparator classes", () => {
  const ids = Pop.POPULATION_SCENARIOS.map((s) => s.id);
  for (const id of ["standard", "pediatric", "renal", "hepatic", "missed"]) {
    assert.ok(ids.includes(id), `missing ${id}`);
  }
  assert.ok(ids.includes("catchup"), "missing double-dose recovery fixture");
});

test("PEDIATRIC_FIXTURE stays deterministic for reproducible reports", () => {
  assert.equal(Pop.PEDIATRIC_FIXTURE.weightKg, 26);
  assert.equal(Pop.PEDIATRIC_FIXTURE.ageYears, 8);
  assert.ok(Pop.PEDIATRIC_FIXTURE.heightCm > 100);
});

/* ------------------------------------------------------------------ */
/* Hepatic clearance scaling in derivePatientPK                          */
/* ------------------------------------------------------------------ */

test("hepaticRatio 1.0 leaves clearance unchanged (backwards compatible)", () => {
  const a = Engine.derivePatientPK(VANCO, PATIENT);
  const b = Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: 1 });
  assert.equal(a.clLPerH, b.clLPerH);
  assert.equal(b.hepaticRatio, 1);
});

test("hepaticRatio reduces only the non-renal clearance share", () => {
  // VANCO fr = 0.9: 45% hepatic ratio -> clMultiplier = 0.9*renalRatio + 0.1*0.45
  const base = Engine.derivePatientPK(VANCO, PATIENT);
  const hep = Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: 0.45 });
  const expectedMult = 0.9 * base.renalRatio + 0.1 * 0.45;
  assert.ok(near(hep.clMultiplier, expectedMult, 1e-12), `${hep.clMultiplier} vs ${expectedMult}`);
  assert.ok(hep.clLPerH < base.clLPerH);
  assert.ok(hep.halfLifeH > base.halfLifeH);
});

test("fully renal drug (fr = 1) ignores hepatic impairment", () => {
  const drug = { vdLPerKg: 0.7, clRefLPerH: 5, renalFractionFr: 1, crClRefMlMin: 100 };
  const a = Engine.derivePatientPK(drug, PATIENT);
  const b = Engine.derivePatientPK(drug, { ...PATIENT, hepaticRatio: 0.3 });
  assert.equal(a.clLPerH, b.clLPerH);
});

test("fully hepatic drug (fr = 0) tracks hepaticRatio exactly", () => {
  const drug = { vdLPerKg: 0.5, clRefLPerH: 3, renalFractionFr: 0, crClRefMlMin: 100 };
  const b = Engine.derivePatientPK(drug, { ...PATIENT, hepaticRatio: 0.4 });
  assert.ok(near(b.clMultiplier, 0.4, 1e-12));
  assert.ok(near(b.clLPerH, 1.2, 1e-12));
});

test("hepaticRatio is monotonic: lower ratio means lower clearance", () => {
  const drug = { vdLPerKg: 0.5, clRefLPerH: 3, renalFractionFr: 0.6, crClRefMlMin: 100 };
  const r80 = Engine.derivePatientPK(drug, { ...PATIENT, hepaticRatio: 0.8 });
  const r50 = Engine.derivePatientPK(drug, { ...PATIENT, hepaticRatio: 0.5 });
  const r20 = Engine.derivePatientPK(drug, { ...PATIENT, hepaticRatio: 0.2 });
  assert.ok(r80.clLPerH > r50.clLPerH && r50.clLPerH > r20.clLPerH);
});

test("hepaticRatio fails closed on zero, negative, NaN, and string junk", () => {
  for (const bad of [0, -0.5, NaN, Infinity, "abc", null]) {
    assert.throws(() => Engine.derivePatientPK(VANCO, { ...PATIENT, hepaticRatio: bad }), /hepaticRatio/);
  }
});

/* ------------------------------------------------------------------ */
/* Pediatric allometric scaling                                          */
/* ------------------------------------------------------------------ */

test("derivePediatricPK scales Vd per kg and clearance by (WT/70)^0.75", () => {
  const pk = Pop.derivePediatricPK(VANCO); // vdLPerKg 0.7, clRef 4.5
  assert.ok(near(pk.vdL, 0.7 * 26, 1e-12));
  assert.ok(near(pk.clLPerH, 4.5 * Math.pow(26 / 70, 0.75), 1e-12));
  assert.ok(pk.allometric === true);
  assert.ok(near(pk.kePerH, pk.clLPerH / pk.vdL, 1e-12));
  assert.ok(near(pk.halfLifeH, Math.LN2 / pk.kePerH, 1e-12));
});

test("pediatric clearance is below the adult reference for the same drug", () => {
  const adult = Engine.derivePatientPK(VANCO, PATIENT);
  const ped = Pop.derivePediatricPK(VANCO);
  assert.ok(ped.clLPerH < adult.clLPerH);
  assert.ok(ped.vdL < adult.vdL);
});

test("pediatric half-life is shorter than adult for weight-scaled Vd", () => {
  // cl scales with WT^0.75 but Vd scales with WT^1, so ke = cl/vd rises as WT drops.
  const adult = Engine.derivePatientPK(VANCO, PATIENT);
  const ped = Pop.derivePediatricPK(VANCO);
  assert.ok(ped.halfLifeH < adult.halfLifeH);
});

test("pediatric metrics block is labeled as a weight-based fixture, not C-G", () => {
  const pk = Pop.derivePediatricPK(VANCO);
  assert.ok(/pediatric|mg\/kg/i.test(pk.metrics.weightBasis));
  assert.equal(pk.metrics.dosingWeightKg, 26);
  assert.equal(pk.metrics.crClMlMin, null); // no Cockcroft-Gault on a child fixture
});

test("scenarioDoseMg carries mg/kg dosing into the pediatric arm", () => {
  const dosingW = 70;
  const peds = Pop.scenarioDoseMg(1000, dosingW, "pediatric");
  assert.ok(near(peds, (1000 / 70) * 26, 1e-9));
  const adult = Pop.scenarioDoseMg(1000, dosingW, "standard");
  assert.equal(adult, 1000);
});

test("scenarioDoseMg fails closed on non-positive dose or weight", () => {
  assert.throws(() => Pop.scenarioDoseMg(0, 70, "pediatric"));
  assert.throws(() => Pop.scenarioDoseMg(-100, 70, "standard"));
  assert.throws(() => Pop.scenarioDoseMg(100, 0, "pediatric"));
});

/* ------------------------------------------------------------------ */
/* scenarioPatient covariate transforms                                  */
/* ------------------------------------------------------------------ */

test("renal scenario multiplies serum creatinine by 2.5 and does not mutate base", () => {
  const p = Pop.scenarioPatient(PATIENT, "renal");
  assert.ok(near(p.serumCreatinine, 2.5, 1e-12));
  assert.equal(PATIENT.serumCreatinine, 1.0); // base untouched
});

test("renal scenario caps serum creatinine at 10 mg/dL", () => {
  const p = Pop.scenarioPatient({ ...PATIENT, serumCreatinine: 6 }, "renal");
  assert.equal(p.serumCreatinine, 10);
});

test("hepatic scenario sets hepaticRatio 0.45 without touching renal covariates", () => {
  const p = Pop.scenarioPatient(PATIENT, "hepatic");
  assert.equal(p.hepaticRatio, 0.45);
  assert.equal(p.serumCreatinine, 1.0);
});

test("standard/missed/catchup scenarios return the base covariates", () => {
  for (const id of ["standard", "missed", "catchup", "pediatric"]) {
    const p = Pop.scenarioPatient(PATIENT, id);
    assert.equal(p.serumCreatinine, PATIENT.serumCreatinine);
    assert.equal(p.hepaticRatio, undefined);
  }
});

/* ------------------------------------------------------------------ */
/* scenarioEvents: missed dose and double-dose catch-up                  */
/* ------------------------------------------------------------------ */

test("missed scenario drops exactly the middle maintenance dose", () => {
  const ev = Pop.scenarioEvents({ doseMg: 500, intervalH: 12, numDoses: 8 }, "missed");
  assert.equal(ev.length, 7);
  const times = ev.map((e) => e.timeH);
  // Middle of 8 doses = dose #4 at t = 36 h
  assert.ok(!times.includes(36), `times ${times}`);
  assert.equal(ev.reduce((s, e) => s + e.doseMg, 0), 7 * 500);
});

test("catchup drops the middle dose and doubles the following one", () => {
  const ev = Pop.scenarioEvents({ doseMg: 500, intervalH: 12, numDoses: 8 }, "catchup");
  assert.equal(ev.length, 7);
  const dbl = ev.find((e) => e.doseMg === 1000);
  assert.ok(dbl, "no doubled event");
  assert.equal(dbl.tag, "catch-up double");
  assert.equal(dbl.timeH, 48); // dose #5 slot after missed #4
  assert.equal(ev.reduce((s, e) => s + e.doseMg, 0), 8 * 500); // total mass conserved
});

test("catchup with a trailing missed index degrades to a plain miss", () => {
  // numDoses 2 -> k = 2, k+1 = 3 > 2: nothing to double, so just the miss.
  const ev = Pop.scenarioEvents({ doseMg: 500, intervalH: 12, numDoses: 2 }, "catchup");
  assert.equal(ev.length, 1);
  assert.equal(ev[0].timeH, 0);
});

test("missed/catchup respect the loading dose on the first event", () => {
  const ev = Pop.scenarioEvents({ doseMg: 500, intervalH: 12, numDoses: 6, loadingDoseMg: 1200 }, "missed");
  assert.equal(ev[0].doseMg, 1200);
  assert.equal(ev[0].tag, "loading");
  const ev2 = Pop.scenarioEvents({ doseMg: 500, intervalH: 12, numDoses: 6, loadingDoseMg: 1200 }, "catchup");
  assert.equal(ev2[0].doseMg, 1200);
});

test("standard/renal/hepatic/pediatric scenarios use the unperturbed schedule", () => {
  for (const id of ["standard", "renal", "hepatic", "pediatric"]) {
    const ev = Pop.scenarioEvents({ doseMg: 300, intervalH: 8, numDoses: 5 }, id);
    assert.equal(ev.length, 5, `${id} lost doses`);
    assert.ok(ev.every((e) => e.doseMg === 300));
  }
});

/* ------------------------------------------------------------------ */
/* runComparator end-to-end                                              */
/* ------------------------------------------------------------------ */

test("runComparator returns one result per requested scenario on a shared horizon", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "renal", "hepatic"]);
  assert.equal(cmp.scenarios.length, 3);
  const horizon = cmp.scenarios[0].sim.points[cmp.scenarios[0].sim.points.length - 1].timeH;
  for (const sc of cmp.scenarios) {
    assert.equal(sc.sim.points[sc.sim.points.length - 1].timeH, horizon);
    assert.ok(sc.metrics.cmax > 0);
    assert.ok(sc.metrics.cmin >= 0);
    assert.ok(sc.metrics.accumIndex >= 1);
  }
});

test("runComparator preserves requested scenario order and metadata", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["hepatic", "standard", "renal"]);
  assert.deepEqual(cmp.scenarios.map((s) => s.id), ["hepatic", "standard", "renal"]);
  assert.equal(cmp.mecMgL, 10);
  assert.equal(cmp.mtcMgL, 40);
});

test("renal impairment raises half-life, trough, and accumulation vs standard", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "renal"]);
  const [std, ren] = cmp.scenarios;
  assert.ok(ren.metrics.halfLifeH > std.metrics.halfLifeH);
  assert.ok(ren.metrics.cmin > std.metrics.cmin);
  assert.ok(ren.metrics.accumIndex > std.metrics.accumIndex);
  assert.ok(ren.metrics.hoursAboveMtc >= std.metrics.hoursAboveMtc);
});

test("hepatic impairment hits low-fr drugs harder than renal impairment does", () => {
  const cmp = Pop.runComparator(THEO, PATIENT, { ...REGIMEN, doseMg: 300, route: "oral", kaPerH: 0.9, bioavailabilityF: 0.96, mecMgL: 10, mtcMgL: 20 }, ["renal", "hepatic"]);
  const [ren, hep] = cmp.scenarios;
  // Theophylline fr = 0.15: the hepatic arm should show the larger half-life shift.
  assert.ok(hep.metrics.halfLifeH > ren.metrics.halfLifeH);
});

test("hepatic impairment barely moves a highly renal drug", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "hepatic"]);
  const [std, hep] = cmp.scenarios;
  // fr = 0.9 -> at most a 10% CL drop
  assert.ok(hep.metrics.halfLifeH < std.metrics.halfLifeH * 1.15);
  assert.ok(hep.metrics.halfLifeH > std.metrics.halfLifeH);
});

test("pediatric arm uses mg/kg dose and shows a shorter half-life", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "pediatric"]);
  const [std, ped] = cmp.scenarios;
  const expectedDose = (1000 / std.pk.metrics.dosingWeightKg) * 26;
  assert.ok(near(ped.doseMg, expectedDose, 1e-6));
  assert.ok(ped.metrics.halfLifeH < std.metrics.halfLifeH);
});

test("missed scenario dips below the standard trough right after the gap", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "missed"]);
  const [std, mis] = cmp.scenarios;
  // Missed dose #4 at t=36: at t=47.9 the missed arm sits below the standard arm.
  const i = std.sim.points.findIndex((p) => p.timeH >= 47.9);
  assert.ok(mis.sim.points[i].conc < std.sim.points[i].conc * 0.75,
    `${mis.sim.points[i].conc} vs ${std.sim.points[i].conc}`);
});

test("catch-up double dose spikes the peak above every arm", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "missed", "catchup"]);
  const [std, mis, cat] = cmp.scenarios;
  assert.ok(cat.metrics.cmax > std.metrics.cmax, `${cat.metrics.cmax} vs ${std.metrics.cmax}`);
  assert.ok(cat.metrics.cmax > mis.metrics.cmax);
});

test("comparator AUC_tau approximates F*Dose/CL at steady state for the standard arm", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, numDoses: 14 }, ["standard"]);
  const sc = cmp.scenarios[0];
  const expected = 1000 / sc.pk.clLPerH; // IV infusion: AUC_tau = Dose/CL
  assert.ok(Math.abs(sc.metrics.aucTau - expected) < 0.03 * expected,
    `${sc.metrics.aucTau} vs ${expected}`);
});

test("comparator half-life matches ln(2)/ke for every scenario", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "pediatric", "renal", "hepatic"]);
  for (const sc of cmp.scenarios) {
    assert.ok(near(sc.metrics.halfLifeH, Math.LN2 / sc.pk.kePerH, 1e-9), sc.id);
  }
});

test("comparator accumulation index matches 1/(1-e^-ke*tau) per arm", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, numDoses: 16 }, ["standard", "renal", "hepatic"]);
  for (const sc of cmp.scenarios) {
    const expected = 1 / (1 - Math.exp(-sc.pk.kePerH * 12));
    assert.ok(near(sc.metrics.accumIndex, expected, 1e-6), `${sc.id}: ${sc.metrics.accumIndex} vs ${expected}`);
  }
});

test("comparator time-in-window shares sum consistently with engine counters", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "renal"]);
  for (const sc of cmp.scenarios) {
    const s = sc.sim.summary;
    assert.ok(Math.abs(s.timeInWindowPct + s.toxicPct + s.subTherapeuticPct - 100) < 1e-6, sc.id);
    // hours metrics equal pct * horizon
    const horizon = sc.sim.points[sc.sim.points.length - 1].timeH;
    assert.ok(near(sc.metrics.hoursAboveMtc, (s.toxicPct / 100) * horizon, 1e-9));
    assert.ok(near(sc.metrics.hoursBelowMec, (s.subTherapeuticPct / 100) * horizon, 1e-9));
  }
});

test("comparator metrics agree with the engine summary fields they mirror", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["renal"]);
  const sc = cmp.scenarios[0];
  const s = sc.sim.summary;
  assert.equal(sc.metrics.cmax, s.peakConc);
  assert.equal(sc.metrics.cmin, s.lastIntervalTrough);
  assert.equal(sc.metrics.aucTau, s.lastIntervalAuc);
  assert.equal(sc.metrics.timeInWindowPct, s.timeInWindowPct);
  assert.equal(sc.metrics.accumIndex, s.accumIndex);
});

/* ------------------------------------------------------------------ */
/* runComparator validation                                              */
/* ------------------------------------------------------------------ */

test("runComparator fails closed on unknown or duplicate scenario ids", () => {
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, REGIMEN, ["bogus"]));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "standard"]));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, REGIMEN, []));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, REGIMEN, "standard"));
});

test("runComparator fails closed on too many scenarios and bad regimen fields", () => {
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, REGIMEN, ["standard", "pediatric", "renal", "hepatic", "missed", "catchup", "extra"]));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, doseMg: 0 }, ["standard"]));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, intervalH: 0 }, ["standard"]));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, numDoses: 1 }, ["standard"]));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, numDoses: 61 }, ["standard"]));
  assert.throws(() => Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, mtcMgL: 5 }, ["standard"]));
  assert.throws(() => Pop.runComparator(VANCO, null, REGIMEN, ["standard"]));
  assert.throws(() => Pop.runComparator(null, PATIENT, REGIMEN, ["standard"]));
});

test("computeScenarioMetrics fails closed on a malformed sim result", () => {
  assert.throws(() => Pop.computeScenarioMetrics(null, { halfLifeH: 1 }));
  assert.throws(() => Pop.computeScenarioMetrics({ points: [] }, { halfLifeH: 1 }));
  assert.throws(() => Pop.computeScenarioMetrics({ points: [{ timeH: 0 }], summary: {} }, { halfLifeH: 1 }));
});

test("missed scenario with numDoses=2 drops the second dose", () => {
  const ev = Pop.scenarioEvents({ doseMg: 500, intervalH: 12, numDoses: 2 }, "missed");
  assert.equal(ev.length, 1);
  assert.equal(ev[0].timeH, 0);
});

test("comparator horizon equals numDoses * intervalH for every arm", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, numDoses: 7, intervalH: 8 }, ["standard", "renal", "missed"]);
  for (const sc of cmp.scenarios) {
    const last = sc.sim.points[sc.sim.points.length - 1].timeH;
    assert.ok(near(last, 56, 1e-9), `${sc.id} horizon ${last}`);
  }
});

test("pediatric dose is computed off the standard arm's dosing weight, not the raw input weight", () => {
  // A heavier adult still maps the pediatric arm onto the shared mg/kg basis
  // derived from the reference adult's dosing weight.
  const cmp = Pop.runComparator(VANCO, { ...PATIENT, weightKg: 110 }, REGIMEN, ["standard", "pediatric"]);
  const [std, ped] = cmp.scenarios;
  const expected = (1000 / std.pk.metrics.dosingWeightKg) * 26;
  assert.ok(near(ped.doseMg, expected, 1e-6));
});

test("missed-dose arm conserves total administered mass minus one dose", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, REGIMEN, ["missed"]);
  const ev = cmp.scenarios[0].sim.events;
  assert.equal(ev.length, 7);
  assert.equal(ev.reduce((s, e) => s + e.doseMg, 0), 7000);
});

test("loading dose propagates to the first event of every enabled arm", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, loadingDoseMg: 2000 }, ["standard", "renal", "missed"]);
  for (const sc of cmp.scenarios) {
    assert.equal(sc.sim.events[0].doseMg, 2000, sc.id);
  }
});

test("missed arm re-converges toward the standard curve after the gap", () => {
  const cmp = Pop.runComparator(VANCO, PATIENT, { ...REGIMEN, numDoses: 14 }, ["standard", "missed"]);
  const [std, mis] = cmp.scenarios;
  // 14 doses -> the dropped dose is #7 at t = 72 h; the trough just before the next
  // dose at t = 84 h is where the two arms separate the most.
  const iDip = std.sim.points.findIndex((p) => p.timeH >= 83.9);
  const dipGap = std.sim.points[iDip].conc - mis.sim.points[iDip].conc;
  const iEnd = std.sim.points.length - 1;
  const endGap = Math.abs(std.sim.points[iEnd].conc - mis.sim.points[iEnd].conc);
  assert.ok(dipGap > 1, `dip ${dipGap}`);
  assert.ok(endGap < dipGap, `end ${endGap} not < dip ${dipGap}`);
});

test("comparator works for every preset drug across all six scenarios", () => {
  for (const drug of Engine.PRESET_DRUGS) {
    const cmp = Pop.runComparator(drug, PATIENT, {
      doseMg: drug.defaultDoseMg,
      intervalH: drug.defaultIntervalH,
      numDoses: 6,
      mecMgL: drug.mecMgL,
      mtcMgL: drug.mtcMgL,
      route: drug.route,
      infusionDurationH: drug.infusionDurationH || 1,
      kaPerH: drug.kaPerH,
      bioavailabilityF: drug.bioavailabilityF
    }, ["standard", "pediatric", "renal", "hepatic", "missed", "catchup"]);
    assert.equal(cmp.scenarios.length, 6, drug.id);
    for (const sc of cmp.scenarios) {
      assert.ok(Number.isFinite(sc.metrics.cmax) && sc.metrics.cmax > 0, `${drug.id}/${sc.id} cmax`);
      assert.ok(Number.isFinite(sc.metrics.halfLifeH) && sc.metrics.halfLifeH > 0, `${drug.id}/${sc.id} t1/2`);
    }
  }
});
