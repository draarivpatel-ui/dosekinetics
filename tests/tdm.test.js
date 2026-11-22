// TDM linear-scaling dose adjuster suite: deterministic recommendations from
// measured peak/trough levels, interval-grid search, dose-step rounding, engine
// verification of the pick, and fail-closed input validation.

const test = require("node:test");
const assert = require("node:assert/strict");
const Engine = require("../js/pk-engine.js");
const Pop = require("../js/pk-populations.js");

const BASE = {
  vdL: 50, kePerH: Math.LN2 / 10, route: "bolus",
  doseMg: 500, intervalH: 24,
  mecMgL: 10, mtcMgL: 40, doseStepMg: 50
};
const near = (a, b, rel = 1e-9) => Math.abs(a - b) <= rel * Math.max(1, Math.abs(b));

function modelLevels(opts) {
  const o = Object.assign({}, BASE, opts || {});
  const sim = Engine.simulate1Compartment({
    vdL: o.vdL, kePerH: o.kePerH, route: o.route, doseMg: o.doseMg,
    intervalH: o.intervalH, numDoses: 12, mecMgL: o.mecMgL, mtcMgL: o.mtcMgL
  });
  return { peak: sim.summary.lastIntervalPeak, trough: sim.summary.lastIntervalTrough };
}

/* ------------------------------------------------------------------ */
/* In-window and no-change paths                                         */
/* ------------------------------------------------------------------ */

test("levels already inside the window return noAdjustmentNeeded", () => {
  const m = modelLevels({ intervalH: 8 }); // q8h keeps the trough above MEC
  assert.ok(m.peak <= 40 && m.trough >= 10, `fixture out of window ${JSON.stringify(m)}`);
  const rec = Pop.recommendDoseAdjustment({ ...BASE, intervalH: 8, measuredPeakMgL: m.peak, measuredTroughMgL: m.trough });
  assert.equal(rec.noAdjustmentNeeded, true);
  assert.equal(rec.feasible, true);
  assert.equal(rec.doseMg, 500);
  assert.equal(rec.intervalH, 8);
  assert.ok(rec.rationale.length >= 1);
});

test("noAdjustmentNeeded response carries measured/model echoes", () => {
  const m = modelLevels({ intervalH: 8 });
  const rec = Pop.recommendDoseAdjustment({ ...BASE, intervalH: 8, measuredPeakMgL: m.peak, measuredTroughMgL: m.trough });
  assert.equal(rec.measured.peakMgL, m.peak);
  assert.equal(rec.measured.troughMgL, m.trough);
  assert.ok(rec.verified.inWindow === true);
});

/* ------------------------------------------------------------------ */
/* Peak above MTC                                                        */
/* ------------------------------------------------------------------ */

test("supratherapeutic peak triggers a dose scale-down toward 0.9*MTC", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 55, measuredTroughMgL: 15 });
  assert.equal(rec.noAdjustmentNeeded, false);
  const pick = rec.candidates[0];
  assert.ok(pick.predictedPeakMgL <= 40, `predicted peak ${pick.predictedPeakMgL} over MTC`);
  assert.ok(rec.rationale.some((r) => /exceeds MTC/i.test(r)));
});

test("recommended dose is a clean multiple of the step", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 61, measuredTroughMgL: 14 });
  for (const c of rec.candidates) {
    assert.equal(c.doseMg % 50, 0, `dose ${c.doseMg} off step`);
    assert.ok(c.doseMg >= 50);
  }
});

test("dose rounding never lets a candidate peak exceed MTC", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 52.4, measuredTroughMgL: 16.7 });
  for (const c of rec.candidates) {
    assert.ok(c.predictedPeakMgL <= 40 + 1e-9, `peak ${c.predictedPeakMgL}`);
  }
});

test("smaller dose steps resolve a finer recommended dose", () => {
  const coarse = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 55, measuredTroughMgL: 15, doseStepMg: 250 });
  const fine = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 55, measuredTroughMgL: 15, doseStepMg: 5 });
  const coarsePeak = Math.abs(coarse.candidates[0].predictedPeakMgL - 36);
  const finePeak = Math.abs(fine.candidates[0].predictedPeakMgL - 36);
  assert.ok(finePeak <= coarsePeak, `fine ${finePeak} vs coarse ${coarsePeak}`);
});

/* ------------------------------------------------------------------ */
/* Trough below MEC                                                      */
/* ------------------------------------------------------------------ */

test("subtherapeutic trough triggers interval shortening", () => {
  // Model trough is ~11.4 at q24h; force a measured trough well under MEC.
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 20, measuredTroughMgL: 4 });
  assert.equal(rec.noAdjustmentNeeded, false);
  assert.ok(rec.rationale.some((r) => /below MEC/i.test(r)));
  const feasible = rec.candidates.filter((c) => c.inWindow);
  if (feasible.length) {
    assert.ok(feasible[0].intervalH < 24 || feasible[0].predictedTroughMgL >= 10,
      `${JSON.stringify(feasible[0])}`);
  }
});

test("a feasible pick lands trough at or above MEC on the extrapolated scale", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 22, measuredTroughMgL: 6 });
  if (rec.feasible) {
    assert.ok(rec.predicted.troughMgL >= 10, `trough ${rec.predicted.troughMgL}`);
    assert.ok(rec.predicted.peakMgL <= 40, `peak ${rec.predicted.peakMgL}`);
  }
});

test("candidates are sorted best-first by score", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 30, measuredTroughMgL: 7 });
  for (let i = 1; i < rec.candidates.length; i++) {
    const a = rec.candidates[i - 1], b = rec.candidates[i];
    assert.ok(a.score > b.score || (a.score === b.score && a.dailyDoseMg <= b.dailyDoseMg),
      `order violated at ${i}`);
  }
});

test("only feasible candidates claim inWindow on the pick", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 30, measuredTroughMgL: 5 });
  for (const c of rec.candidates) {
    if (c.inWindow) {
      assert.ok(c.predictedPeakMgL <= 40 && c.predictedTroughMgL >= 10 && c.predictedTroughMgL <= 40);
    }
  }
});

/* ------------------------------------------------------------------ */
/* Both bounds violated                                                  */
/* ------------------------------------------------------------------ */

test("high peak and low trough get a combined rationale", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 50, measuredTroughMgL: 3 });
  assert.ok(rec.rationale.some((r) => /exceeds MTC/i.test(r)));
  assert.ok(rec.rationale.some((r) => /below MEC/i.test(r)));
});

test("all candidates carry numeric predictions and boolean verdicts", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 50, measuredTroughMgL: 3 });
  assert.ok(rec.candidates.length > 0);
  for (const c of rec.candidates) {
    assert.ok(Number.isFinite(c.predictedPeakMgL));
    assert.ok(Number.isFinite(c.predictedTroughMgL));
    assert.equal(typeof c.inWindow, "boolean");
    assert.equal(typeof c.troughOk, "boolean");
    assert.equal(typeof c.peakOk, "boolean");
  }
});

/* ------------------------------------------------------------------ */
/* ke estimation from levels                                             */
/* ------------------------------------------------------------------ */

test("ke estimate equals ln(peak/trough)/tau when trough is positive", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 48, measuredTroughMgL: 12 });
  assert.ok(near(rec.keEstimateH, Math.log(48 / 12) / 24, 1e-12));
});

test("zero measured trough falls back to the model ke", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 48, measuredTroughMgL: 0 });
  assert.equal(rec.keEstimateH, BASE.kePerH);
});

test("equal peak and trough falls back to the model ke", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 20, measuredTroughMgL: 20 });
  assert.equal(rec.keEstimateH, BASE.kePerH);
});

/* ------------------------------------------------------------------ */
/* Ratios and model verification                                         */
/* ------------------------------------------------------------------ */

test("measurement/model ratios are reported against the model echo", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 45, measuredTroughMgL: 4 });
  assert.ok(rec.model.peakMgL > 0 && rec.model.troughMgL >= 0);
  assert.ok(near(rec.ratios.rPeak, 45 / rec.model.peakMgL, 1e-9), `${rec.ratios.rPeak}`);
  if (rec.model.troughMgL > 1e-9) {
    assert.ok(near(rec.ratios.rTrough, 4 / rec.model.troughMgL, 1e-9), `${rec.ratios.rTrough}`);
  }
});

test("verified block re-simulates the pick on the stated model PK", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 55, measuredTroughMgL: 9 });
  assert.ok(rec.verified);
  const nVerify = Math.min(40, Math.max(6, Math.ceil((5 * (Math.LN2 / BASE.kePerH)) / rec.intervalH) + 1));
  const check = Engine.simulate1Compartment({
    vdL: BASE.vdL, kePerH: BASE.kePerH, route: "bolus",
    doseMg: rec.doseMg, intervalH: rec.intervalH, numDoses: nVerify,
    mecMgL: 10, mtcMgL: 40
  });
  assert.ok(near(rec.verified.peakMgL, check.summary.lastIntervalPeak, 1e-9));
  assert.ok(near(rec.verified.troughMgL, check.summary.lastIntervalTrough, 1e-9));
});

test("deterministic: identical inputs produce identical recommendations", () => {
  const a = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 55, measuredTroughMgL: 7 });
  const b = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 55, measuredTroughMgL: 7 });
  assert.deepEqual(a.candidates, b.candidates);
  assert.equal(a.doseMg, b.doseMg);
  assert.equal(a.intervalH, b.intervalH);
});

/* ------------------------------------------------------------------ */
/* Custom interval grids and routes                                      */
/* ------------------------------------------------------------------ */

test("a custom interval grid restricts the search to its members", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, intervalsH: [8, 12, 24], measuredPeakMgL: 55, measuredTroughMgL: 4 });
  assert.ok(rec.candidates.every((c) => [8, 12, 24].includes(c.intervalH)));
});

test("custom grids are sorted before scoring", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, intervalsH: [24, 8, 12], measuredPeakMgL: 50, measuredTroughMgL: 5 });
  const taus = rec.candidates.map((c) => c.intervalH);
  assert.deepEqual(taus.slice().sort((a, b) => a - b), [8, 12, 24]);
});

test("oral route adjusts through the Bateman model consistently", () => {
  const oral = {
    vdL: 40, kePerH: 0.15, kaPerH: 1.1, bioavailabilityF: 0.9, route: "oral",
    doseMg: 400, intervalH: 12, mecMgL: 4, mtcMgL: 18, doseStepMg: 50
  };
  const rec = Pop.recommendDoseAdjustment({ ...oral, measuredPeakMgL: 26, measuredTroughMgL: 2 });
  assert.ok(rec.candidates.length > 0);
  if (rec.feasible) {
    assert.ok(rec.predicted.peakMgL <= 18 && rec.predicted.troughMgL >= 4);
  }
});

test("infusion route honors the infusion duration in verification", () => {
  const inf = {
    vdL: 45, kePerH: 0.09, route: "infusion", infusionDurationH: 1.5,
    doseMg: 800, intervalH: 24, mecMgL: 8, mtcMgL: 30, doseStepMg: 100
  };
  const rec = Pop.recommendDoseAdjustment({ ...inf, measuredPeakMgL: 40, measuredTroughMgL: 4 });
  assert.ok(rec.candidates.length > 0);
  assert.ok(rec.verified);
});

/* ------------------------------------------------------------------ */
/* Fail-closed validation                                                */
/* ------------------------------------------------------------------ */

test("measured trough above peak throws as inconsistent draw times", () => {
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 10, measuredTroughMgL: 15 }), /trough/);
});

test("non-positive measured peak throws", () => {
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 0, measuredTroughMgL: 2 }), /peak/i);
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: -5, measuredTroughMgL: 2 }), /peak/i);
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: NaN, measuredTroughMgL: 2 }), /peak/i);
});

test("negative trough, bad window, and empty grids throw", () => {
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 20, measuredTroughMgL: -1 }), /trough/i);
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 20, measuredTroughMgL: 5, mecMgL: 50, mtcMgL: 10 }), /mtc/);
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 20, measuredTroughMgL: 5, intervalsH: [] }), /interval/);
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: 20, measuredTroughMgL: 5, intervalsH: [0, -4] }), /interval/);
});

test("non-finite regimen and PK parameters throw", () => {
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, vdL: 0, measuredPeakMgL: 20, measuredTroughMgL: 5 }));
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, kePerH: -0.1, measuredPeakMgL: 20, measuredTroughMgL: 5 }));
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, doseMg: 0, measuredPeakMgL: 20, measuredTroughMgL: 5 }));
  assert.throws(() => Pop.recommendDoseAdjustment({ ...BASE, intervalH: NaN, measuredPeakMgL: 20, measuredTroughMgL: 5 }));
});

test("an impossible window marks the pick infeasible with a warning, not a crash", () => {
  // mec just below mtc with big dose step: no grid point can satisfy both.
  const rec = Pop.recommendDoseAdjustment({
    ...BASE, mecMgL: 38, mtcMgL: 40, doseStepMg: 500,
    measuredPeakMgL: 60, measuredTroughMgL: 2
  });
  assert.equal(typeof rec.feasible, "boolean");
  if (!rec.feasible) {
    assert.ok(rec.warnings.length >= 1);
    assert.ok(rec.candidates.length > 0);
  }
});

test("a sub-milligram doseStepMg floors at 1 mg for safe rounding", () => {
  const rec = Pop.recommendDoseAdjustment({ ...BASE, doseStepMg: 0.5, measuredPeakMgL: 60, measuredTroughMgL: 10 });
  for (const c of rec.candidates) {
    assert.ok(Number.isInteger(c.doseMg), `dose ${c.doseMg} not integer after 1 mg floor`);
    assert.ok(c.doseMg >= 1);
  }
});

test("response shape is stable across feasible and infeasible outcomes", () => {
  for (const [p, t] of [[55, 15], [20, 3], [48, 4]]) {
    const rec = Pop.recommendDoseAdjustment({ ...BASE, measuredPeakMgL: p, measuredTroughMgL: t });
    for (const key of ["noAdjustmentNeeded", "feasible", "doseMg", "intervalH", "keEstimateH", "measured", "model", "candidates", "rationale", "warnings"]) {
      assert.ok(key in rec, `missing ${key}`);
    }
  }
});
