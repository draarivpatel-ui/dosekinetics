(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./pk-engine.js"));
  } else {
    root.DoseKineticsPopulations = factory(root.DoseKineticsEngine);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Engine) {
  "use strict";

  // Side-by-side educational population fixtures. Every scenario is a synthetic
  // illustration of a classic PK covariate effect, never a clinical patient model.
  const POPULATION_SCENARIOS = [
    {
      id: "standard",
      label: "Standard Adult",
      shortLabel: "Adult",
      color: "#38bdf8",
      dash: "",
      note: "Reference adult dosed on the Devine/ABW weight basis with Cockcroft-Gault renal scaling."
    },
    {
      id: "pediatric",
      label: "Pediatric Weight-Based",
      shortLabel: "Peds",
      color: "#2dd4bf",
      dash: "7 3",
      note: "8-year-old 26 kg fixture: clearance scaled allometrically by (WT/70)^0.75, Vd per kg, dose in mg/kg."
    },
    {
      id: "renal",
      label: "Renal Impairment (SCr x2.5)",
      shortLabel: "Renal",
      color: "#f59e0b",
      dash: "5 4",
      note: "Same adult fixture with serum creatinine multiplied by 2.5, lowering Cockcroft-Gault CrCl and renal clearance share."
    },
    {
      id: "hepatic",
      label: "Hepatic Clearance Reduced",
      shortLabel: "Hepatic",
      color: "#fb7185",
      dash: "3 3",
      note: "Illustrative hepatic fixture: non-renal clearance fraction scaled to 45% of reference, driving accumulation."
    },
    {
      id: "missed",
      label: "Missed Dose (No Make-Up)",
      shortLabel: "Missed",
      color: "#a78bfa",
      dash: "9 4",
      note: "Adherence fixture: the middle maintenance dose is dropped entirely, showing sub-therapeutic trough drift and re-accumulation time."
    },
    {
      id: "catchup",
      label: "Double-Dose Catch-Up",
      shortLabel: "Catch-Up",
      color: "#94a3b8",
      dash: "2 3",
      note: "The dose after the missed one is doubled, illustrating the transient peak excursion the practice can cause."
    }
  ];

  const SCENARIO_IDS = new Set(POPULATION_SCENARIOS.map((s) => s.id));

  // Fixed pediatric fixture (kept deterministic so reports reproduce byte-for-byte).
  const PEDIATRIC_FIXTURE = { ageYears: 8, weightKg: 26, heightCm: 128 };

  function assertPositive(value, name) {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`${name} must be a positive finite number`);
    }
  }

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  function assertScenarioIds(ids) {
    if (!Array.isArray(ids) || ids.length === 0) {
      throw new Error("scenarioIds must be a non-empty array of known population ids");
    }
    if (ids.length > POPULATION_SCENARIOS.length) {
      throw new Error(`at most ${POPULATION_SCENARIOS.length} scenarios can be compared`);
    }
    const seen = new Set();
    for (const id of ids) {
      if (!SCENARIO_IDS.has(id)) {
        throw new Error(`unknown population scenario "${id}"`);
      }
      if (seen.has(id)) {
        throw new Error(`duplicate population scenario "${id}"`);
      }
      seen.add(id);
    }
    return ids.slice();
  }

  /**
   * Allometric pediatric scaling: Vd scales per kg, clearance scales by (WT/70)^0.75.
   * A healthy pediatric renal fraction ratio of 1 is assumed; the fixture is an
   * educational mg/kg dosing illustration, not a clinical pediatric model.
   */
  function derivePediatricPK(drug) {
    const vdLPerKg = Number(drug.vdLPerKg);
    const clRefLPerH = Number(drug.clRefLPerH);
    assertPositive(vdLPerKg, "vdLPerKg");
    assertPositive(clRefLPerH, "clRefLPerH");
    const weightKg = PEDIATRIC_FIXTURE.weightKg;
    const vdL = vdLPerKg * weightKg;
    const clLPerH = clRefLPerH * Math.pow(weightKg / 70, 0.75);
    const kePerH = clLPerH / vdL;
    return {
      metrics: {
        sex: "pediatric",
        age: PEDIATRIC_FIXTURE.ageYears,
        weightKg,
        heightCm: PEDIATRIC_FIXTURE.heightCm,
        serumCreatinine: null,
        bmi: weightKg / Math.pow(PEDIATRIC_FIXTURE.heightCm / 100, 2),
        idealBodyWeightKg: null,
        dosingWeightKg: weightKg,
        weightBasis: "Actual Body Weight (mg/kg pediatric fixture)",
        crClMlMin: null
      },
      vdL,
      clLPerH,
      kePerH,
      halfLifeH: Math.LN2 / kePerH,
      clMultiplier: Math.pow(weightKg / 70, 0.75),
      renalRatio: 1,
      hepaticRatio: 1,
      allometric: true
    };
  }

  /**
   * Resolves a population scenario into {patient, pk, doseMg, eventsBuilder}.
   * The renal and hepatic scenarios reuse the base patient with covariates adjusted;
   * the pediatric scenario swaps in the mg/kg fixture and rescales the dose.
   */
  function scenarioPatient(basePatient, scenarioId) {
    const p = Object.assign({}, basePatient);
    if (scenarioId === "renal") {
      const scr = Number(p.serumCreatinine);
      assertPositive(scr, "serumCreatinine");
      p.serumCreatinine = Math.min(10, scr * 2.5);
      return p;
    }
    if (scenarioId === "hepatic") {
      p.hepaticRatio = 0.45;
      return p;
    }
    return p;
  }

  function derivePopulationPK(drug, basePatient, scenarioId) {
    if (scenarioId === "pediatric") {
      return derivePediatricPK(drug);
    }
    return Engine.derivePatientPK(drug, scenarioPatient(basePatient, scenarioId));
  }

  /**
   * Dose carried into each scenario: identical mg for adult scenarios, mg/kg for the
   * pediatric fixture (per-kg rate copied from the adult dosing weight).
   */
  function scenarioDoseMg(doseMg, adultDosingWeightKg, scenarioId) {
    assertPositive(doseMg, "doseMg");
    if (scenarioId === "pediatric") {
      assertPositive(adultDosingWeightKg, "adultDosingWeightKg");
      const mgPerKg = doseMg / adultDosingWeightKg;
      return mgPerKg * PEDIATRIC_FIXTURE.weightKg;
    }
    return doseMg;
  }

  /**
   * Regimen event lists per scenario. Missed drops the middle dose; catch-up drops the
   * middle dose and doubles the following one, which is the classic (and risky)
   * self-correction pattern this fixture makes visible.
   */
  function scenarioEvents(regimen, scenarioId) {
    const numDoses = Math.round(Number(regimen.numDoses ?? 8));
    const base = {
      doseMg: regimen.doseMg,
      intervalH: regimen.intervalH,
      numDoses,
      loadingDoseMg: Number(regimen.loadingDoseMg || 0)
    };
    if (scenarioId === "missed") {
      const k = Math.max(2, Math.ceil(numDoses / 2));
      return Engine.buildDoseSchedule(Object.assign({}, base, {
        perturbType: "miss",
        perturbIndex: k
      }));
    }
    if (scenarioId === "catchup") {
      const k = Math.max(2, Math.ceil(numDoses / 2));
      if (k + 1 > numDoses) {
        return Engine.buildDoseSchedule(Object.assign({}, base, {
          perturbType: "miss",
          perturbIndex: k
        }));
      }
      const events = [];
      for (let i = 1; i <= numDoses; i++) {
        if (i === k) continue;
        const isLoading = i === 1 && base.loadingDoseMg > 0;
        const amt = (i === k + 1 ? 2 : 1) * (isLoading ? base.loadingDoseMg : base.doseMg);
        events.push({
          index: i,
          timeH: (i - 1) * base.intervalH,
          doseMg: amt,
          tag: i === k + 1 ? "catch-up double" : isLoading ? "loading" : "maintenance"
        });
      }
      return events;
    }
    return Engine.buildDoseSchedule(base);
  }

  /**
   * Pulls the headline metrics off a simulated scenario curve.
   * hoursAboveMtc / hoursBelowMec are exact point-fraction shares of the horizon,
   * consistent with the toxicPct / subTherapeuticPct counters in the engine summary.
   */
  function computeScenarioMetrics(sim, pk) {
    if (!sim || !sim.summary || !Array.isArray(sim.points) || sim.points.length < 2) {
      throw new Error("sim result with points and summary is required");
    }
    const s = sim.summary;
    const horizonH = sim.points[sim.points.length - 1].timeH - sim.points[0].timeH;
    return {
      cmax: s.peakConc,
      cmaxTimeH: s.peakTimeH,
      cssPeak: s.lastIntervalPeak,
      cmin: s.lastIntervalTrough,
      aucTau: s.lastIntervalAuc,
      aucTotal: s.aucTotal,
      cssAvg: s.cssAvg,
      timeInWindowPct: s.timeInWindowPct,
      hoursAboveMtc: (s.toxicPct / 100) * horizonH,
      hoursBelowMec: (s.subTherapeuticPct / 100) * horizonH,
      accumIndex: s.accumIndex,
      halfLifeH: pk && Number.isFinite(pk.halfLifeH) ? pk.halfLifeH : s.halfLifeH
    };
  }

  /**
   * Runs the same regimen through each requested population scenario on a shared
   * concentration-time grid so the curves overlay honestly on one chart.
   */
  function runComparator(drug, basePatient, regimen, scenarioIds) {
    if (!drug || typeof drug !== "object") {
      throw new Error("a drug fixture is required");
    }
    if (!basePatient || typeof basePatient !== "object") {
      throw new Error("a base patient is required");
    }
    const ids = assertScenarioIds(scenarioIds);
    const doseMg = Number(regimen.doseMg);
    assertPositive(doseMg, "doseMg");
    const intervalH = Number(regimen.intervalH);
    assertPositive(intervalH, "intervalH");
    const numDoses = Math.round(Number(regimen.numDoses ?? 8));
    if (!(Number.isFinite(numDoses) && numDoses >= 2 && numDoses <= 60)) {
      throw new Error("numDoses must be an integer between 2 and 60");
    }
    const mecMgL = Number(regimen.mecMgL ?? 0);
    const mtcMgL = regimen.mtcMgL === undefined ? Infinity : Number(regimen.mtcMgL);
    if (!(Number.isFinite(mecMgL) && mecMgL >= 0)) throw new Error("mecMgL must be a non-negative finite number");
    if (!(mtcMgL > mecMgL)) throw new Error("mtcMgL must be greater than mecMgL");
    const horizonH = regimen.horizonH === undefined ? numDoses * intervalH : Number(regimen.horizonH);
    assertPositive(horizonH, "horizonH");

    // Adult reference PK sets the mg/kg rate for the pediatric arm.
    const adultPk = Engine.derivePatientPK(drug, basePatient);
    const scenarios = [];
    for (const id of ids) {
      const def = POPULATION_SCENARIOS.find((s) => s.id === id);
      const pk = id === "pediatric" ? derivePediatricPK(drug) : Engine.derivePatientPK(drug, scenarioPatient(basePatient, id));
      const scenDoseMg = scenarioDoseMg(doseMg, adultPk.metrics.dosingWeightKg, id);
      const baseLoading = Number(regimen.loadingDoseMg || 0);
      const scenLoadingMg = id === "pediatric" && baseLoading > 0
        ? scenarioDoseMg(baseLoading, adultPk.metrics.dosingWeightKg, id)
        : baseLoading;
      const events = scenarioEvents(
        {
          doseMg: scenDoseMg,
          intervalH,
          numDoses,
          loadingDoseMg: scenLoadingMg
        },
        id
      );
      const sim = Engine.simulate1Compartment({
        vdL: pk.vdL,
        kePerH: pk.kePerH,
        kaPerH: Number(regimen.kaPerH ?? drug.kaPerH ?? 1.2),
        bioavailabilityF: Number(regimen.bioavailabilityF ?? drug.bioavailabilityF ?? 1),
        route: regimen.route || drug.route || "oral",
        infusionDurationH: Number(regimen.infusionDurationH ?? drug.infusionDurationH ?? 1),
        doseMg: scenDoseMg,
        intervalH,
        numDoses,
        mecMgL,
        mtcMgL,
        dtH: Number(regimen.dtH || 0.1),
        horizonH,
        events
      });
      scenarios.push({
        id,
        label: def.label,
        shortLabel: def.shortLabel,
        color: def.color,
        dash: def.dash,
        note: def.note,
        pk,
        doseMg: scenDoseMg,
        events,
        sim,
        metrics: computeScenarioMetrics(sim, pk)
      });
    }
    return {
      drugId: drug.id || null,
      mecMgL,
      mtcMgL,
      horizonH,
      intervalH,
      scenarios
    };
  }

  const DEFAULT_INTERVALS = [6, 8, 12, 24, 36, 48];

  /**
   * Deterministic linear-scaling TDM dose adjustment. Given a measured peak and trough
   * outside the therapeutic window, the model simulates the current regimen, computes
   * measurement/model ratios, then sweeps the allowed interval grid and linearly
   * rescales the dose to land peak <= 0.9*MTC and trough >= 1.05*MEC.
   * Educational PK math only, never a prescribing recommendation.
   */
  function recommendDoseAdjustment(options) {
    const vdL = Number(options.vdL);
    const kePerH = Number(options.kePerH);
    const route = options.route ?? "oral";
    const doseMg = Number(options.doseMg);
    const intervalH = Number(options.intervalH);
    const measPeak = Number(options.measuredPeakMgL);
    const measTrough = Number(options.measuredTroughMgL);
    const mec = Number(options.mecMgL);
    const mtc = Number(options.mtcMgL);
    const doseStep = Math.max(1, Number(options.doseStepMg || 25));
    const intervals = Array.isArray(options.intervalsH)
      ? options.intervalsH.map(Number).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b)
      : DEFAULT_INTERVALS;

    assertPositive(vdL, "vdL");
    assertPositive(kePerH, "kePerH");
    assertPositive(doseMg, "doseMg");
    assertPositive(intervalH, "intervalH");
    assertPositive(measPeak, "measuredPeakMgL");
    if (!(Number.isFinite(measTrough) && measTrough >= 0)) {
      throw new Error("measuredTroughMgL must be a non-negative finite number");
    }
    if (!(Number.isFinite(mec) && mec >= 0)) throw new Error("mecMgL must be a non-negative finite number");
    if (!(mtc > mec)) throw new Error("mtcMgL must be greater than mecMgL");
    if (!intervals.length) throw new Error("at least one candidate interval is required");
    if (measTrough > measPeak + 1e-9) {
      throw new Error("measured trough cannot exceed measured peak (inconsistent draw times)");
    }

    const simOpts = {
      vdL,
      kePerH,
      kaPerH: Number(options.kaPerH ?? 1.2),
      bioavailabilityF: Number(options.bioavailabilityF ?? 1),
      route,
      infusionDurationH: Number(options.infusionDurationH ?? 1),
      mecMgL: mec,
      mtcMgL: mtc,
      dtH: Number(options.dtH || 0.1)
    };
    const numDosesSS = Math.max(6, Math.ceil((5 * (Math.LN2 / kePerH)) / intervalH) + 1);
    const current = Engine.simulate1Compartment(Object.assign({}, simOpts, {
      doseMg,
      intervalH,
      numDoses: Math.min(40, numDosesSS)
    }));
    const modelPeak = current.summary.lastIntervalPeak;
    const modelTrough = current.summary.lastIntervalTrough;

    // Measurement/model ratios: how far the patient's levels deviate from the model
    // prediction under the current regimen. Linear PK scales them into every candidate.
    const rPeak = modelPeak > 0 ? measPeak / modelPeak : 1;
    const rTrough = modelTrough > 1e-9 ? measTrough / modelTrough : rPeak;

    const keEstimateH = measTrough > 0 && measPeak > measTrough
      ? Math.log(measPeak / measTrough) / intervalH
      : kePerH;

    const inWindow = measPeak <= mtc && measTrough >= mec;
    const rationale = [];
    if (inWindow) {
      return {
        noAdjustmentNeeded: true,
        feasible: true,
        doseMg,
        intervalH,
        keEstimateH,
        measured: { peakMgL: measPeak, troughMgL: measTrough },
        model: { peakMgL: modelPeak, troughMgL: modelTrough },
        predicted: { peakMgL: measPeak, troughMgL: measTrough },
        verified: { peakMgL: modelPeak, troughMgL: modelTrough, inWindow: true },
        candidates: [],
        rationale: ["Measured peak and trough already sit inside [MEC, MTC]; no change recommended."],
        warnings: []
      };
    }

    if (measPeak > mtc) {
      rationale.push(`Measured peak ${fmt(measPeak)} exceeds MTC ${fmt(mtc)}: dose is scaled down toward a 0.9*MTC target.`);
    }
    if (measTrough < mec) {
      rationale.push(`Measured trough ${fmt(measTrough)} is below MEC ${fmt(mec)}: interval shortening raises the floor without raising the peak.`);
    }

    const targetPeak = Math.min(0.9 * mtc, Math.max(1.05 * mec, measPeak > mtc ? 0.9 * mtc : measPeak));
    const targetTrough = 1.05 * mec;
    const candidates = [];

    for (const tau of intervals) {
      const nTau = Math.max(6, Math.ceil((5 * (Math.LN2 / kePerH)) / tau) + 1);
      const probe = Engine.simulate1Compartment(Object.assign({}, simOpts, {
        doseMg: 100,
        intervalH: tau,
        numDoses: Math.min(40, nTau)
      }));
      const peakPerMg = probe.summary.lastIntervalPeak / 100;
      const troughPerMg = probe.summary.lastIntervalTrough / 100;
      if (!(peakPerMg > 0)) continue;

      let dose = Math.max(doseStep, Math.round((targetPeak / (peakPerMg * rPeak)) / doseStep) * doseStep);
      // If the rounded dose overshoots the peak target, step down once; dose rounding
      // must never push a candidate over MTC on the measurement-extrapolated scale.
      if (dose * peakPerMg * rPeak > mtc) {
        dose = Math.max(doseStep, dose - doseStep);
      }
      for (let guard = 0; guard < 3 && dose * peakPerMg * rPeak > mtc; guard++) {
        dose = Math.max(doseStep, dose - doseStep);
      }
      const predPeak = dose * peakPerMg * rPeak;
      const predTrough = dose * troughPerMg * rTrough;
      const troughOk = predTrough >= mec && predTrough <= mtc;
      const peakOk = predPeak <= mtc && predPeak >= 0;
      const margin = Math.min(mtc - predPeak, predTrough - mec);
      candidates.push({
        doseMg: dose,
        intervalH: tau,
        dailyDoseMg: (dose * 24) / tau,
        predictedPeakMgL: predPeak,
        predictedTroughMgL: predTrough,
        troughOk,
        peakOk,
        inWindow: troughOk && peakOk,
        score: (troughOk && peakOk ? 1000 : 0) + Math.min(400, margin * 20) + tau * 0.1
      });
    }

    candidates.sort((a, b) => b.score - a.score || a.dailyDoseMg - b.dailyDoseMg);
    const feasible = candidates.find((c) => c.inWindow) || null;
    const pick = feasible || candidates[0] || null;
    const warnings = [];
    if (!feasible) {
      warnings.push("No dose/interval combination inside the allowed grid lands both peak and trough in window; showing the closest candidate. Widening the interval set or the dose step may help.");
    } else {
      if (pick.doseMg !== doseMg) {
        rationale.push(`Maintenance dose ${fmt(pick.doseMg)} mg (was ${fmt(doseMg)} mg) targets peak ${fmt(pick.predictedPeakMgL)} mg/L.`);
      }
      if (pick.intervalH !== intervalH) {
        rationale.push(`Interval q${fmt(pick.intervalH)}h (was q${fmt(intervalH)}h) targets trough ${fmt(pick.predictedTroughMgL)} mg/L.`);
      }
      if (pick.doseMg === doseMg && pick.intervalH === intervalH) {
        rationale.push("Current regimen is already the best grid candidate; measurement-to-model drift explains the out-of-window levels.");
      }
    }

    // Verify the pick against the stated model (not the measurement extrapolation), so
    // the report shows both what the math predicts and what the engine reproduces.
    let verified = null;
    if (pick) {
      const nVerify = Math.max(6, Math.ceil((5 * (Math.LN2 / kePerH)) / pick.intervalH) + 1);
      const check = Engine.simulate1Compartment(Object.assign({}, simOpts, {
        doseMg: pick.doseMg,
        intervalH: pick.intervalH,
        numDoses: Math.min(40, nVerify)
      }));
      verified = {
        peakMgL: check.summary.lastIntervalPeak,
        troughMgL: check.summary.lastIntervalTrough,
        inWindow: check.summary.lastIntervalPeak <= mtc && check.summary.lastIntervalTrough >= mec
      };
    }

    return {
      noAdjustmentNeeded: false,
      feasible: !!feasible,
      doseMg: pick ? pick.doseMg : doseMg,
      intervalH: pick ? pick.intervalH : intervalH,
      keEstimateH,
      measured: { peakMgL: measPeak, troughMgL: measTrough },
      model: { peakMgL: modelPeak, troughMgL: modelTrough },
      ratios: { rPeak, rTrough },
      predicted: pick ? { peakMgL: pick.predictedPeakMgL, troughMgL: pick.predictedTroughMgL } : null,
      verified,
      candidates,
      rationale,
      warnings
    };
  }

  function fmt(v) {
    return Number.isFinite(v) ? Number(v.toFixed(2)).toString() : "-";
  }

  return {
    POPULATION_SCENARIOS,
    PEDIATRIC_FIXTURE,
    derivePediatricPK,
    derivePopulationPK,
    scenarioPatient,
    scenarioDoseMg,
    scenarioEvents,
    computeScenarioMetrics,
    runComparator,
    recommendDoseAdjustment,
    DEFAULT_INTERVALS
  };
});
