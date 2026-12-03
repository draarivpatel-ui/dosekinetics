(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./pk-engine.js"));
  } else {
    root.DoseKineticsReport = factory(root.DoseKineticsEngine);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Engine) {
  "use strict";

  const REPORT_SCHEMA = "dosekinetics-report/2";
  const HASH_PREFIX = "#pk=";
  const DISCLAIMER =
    "Educational pharmacokinetic simulation fixture output only. Not medical advice.";

  function clamp(v, lo, hi) {
    return Math.min(hi, Math.max(lo, v));
  }

  /* ------------------------------------------------------------------ */
  /* CSV / Markdown cell safety                                          */
  /* ------------------------------------------------------------------ */

  // Text cells need more than the numeric-only path used for the curve CSV: a value
  // starting with =, +, - or @ is executed as a formula on spreadsheet import, and
  // leading whitespace or a control character can smuggle the same effect. Prefixing
  // a single quote marks the cell as text in every common spreadsheet reader.
  function csvTextCell(value) {
    const s = String(value === null || value === undefined ? "" : value);
    if (s === "") return "";
    let out = s.replace(/"/g, '""');
    if (typeof value !== "number" && (/^[\s\p{Cf}\p{Cc}]*[=+\-@\t\r]/u.test(s.normalize("NFKC")) || /^[\s\p{Cf}\p{Cc}]/u.test(s))) out = "'" + out;
    if (/[\r\n"]/.test(s) || s.includes(",") || out !== s) out = `"${out}"`;
    return out;
  }

  // A row of scenario metrics for CSV/TSV-style report embedding. All numbers are
  // rendered via a finite-checked fixed-precision path; labels go through csvTextCell.
  function comparatorCsvRows(comparator) {
    const header = "scenario,dose_mg,cmax_mg_l,cmin_mg_l,auc_tau_mg_h_l,time_in_window_pct,hours_above_mtc,hours_below_mec,accumulation_index,half_life_h";
    const lines = [header];
    const scenarios = comparator && Array.isArray(comparator.scenarios) ? comparator.scenarios : [];
    const f = (v) => (Number.isFinite(v) ? v.toFixed(4) : "");
    for (const sc of scenarios) {
      const m = sc.metrics || {};
      lines.push([
        csvTextCell(sc.label || sc.id),
        f(sc.doseMg),
        f(m.cmax),
        f(m.cmin),
        f(m.aucTau),
        f(m.timeInWindowPct),
        f(m.hoursAboveMtc),
        f(m.hoursBelowMec),
        f(m.accumIndex),
        f(m.halfLifeH)
      ].join(","));
    }
    return lines.join("\n");
  }

  function mdEscape(value) {
    return String(value === null || value === undefined ? "" : value)
      .replace(/\|/g, "\\|")
      .replace(/\r?\n/g, " ");
  }

  function fmtNum(v, digits) {
    return Number.isFinite(v) ? v.toFixed(digits === undefined ? 2 : digits) : "-";
  }

  /* ------------------------------------------------------------------ */
  /* Report builders                                                     */
  /* ------------------------------------------------------------------ */

  /**
   * Canonical report payload. Includes everything needed to replay the simulation
   * offline: the drug fixture id, full regimen, patient covariates, derived PK,
   * headline metrics, optional comparator metrics, and the educational disclaimer.
   */
  function buildReportPayload(input) {
    const drug = input.drug || {};
    const regimen = input.regimen || {};
    const pk = input.pk || {};
    const summary = (input.sim && input.sim.summary) || {};
    const payload = {
      schema: REPORT_SCHEMA,
      disclaimer: DISCLAIMER,
      drug: { id: drug.id || "custom", name: drug.name || "Custom fixture" },
      patient: input.patient || {},
      derivedPK: {
        vdL: round(pk.vdL, 2),
        clLPerH: round(pk.clLPerH, 3),
        kePerH: round(pk.kePerH, 5),
        halfLifeH: round(pk.halfLifeH, 2),
        renalRatio: round(pk.renalRatio, 3),
        hepaticRatio: round(pk.hepaticRatio === undefined ? 1 : pk.hepaticRatio, 3)
      },
      regimen: {
        route: regimen.route || "oral",
        doseMg: regimen.doseMg,
        loadingDoseMg: regimen.loadingDoseMg || 0,
        intervalH: regimen.intervalH,
        numDoses: regimen.numDoses,
        mecMgL: regimen.mecMgL,
        mtcMgL: regimen.mtcMgL
      },
      summary: {
        peakConc: round(summary.peakConc, 3),
        peakTimeH: round(summary.peakTimeH, 2),
        lastIntervalPeak: round(summary.lastIntervalPeak, 3),
        lastIntervalTrough: round(summary.lastIntervalTrough, 3),
        lastIntervalAuc: round(summary.lastIntervalAuc, 3),
        aucTotal: round(summary.aucTotal, 3),
        cssAvg: round(summary.cssAvg, 3),
        accumIndex: round(summary.accumIndex, 3),
        halfLifeH: round(summary.halfLifeH, 2),
        timeInWindowPct: round(summary.timeInWindowPct, 2),
        toxicPct: round(summary.toxicPct, 2),
        subTherapeuticPct: round(summary.subTherapeuticPct, 2)
      }
    };
    if (Array.isArray(input.comparatorScenarios) && input.comparatorScenarios.length) {
      payload.populationComparator = input.comparatorScenarios.map((sc) => ({
        scenario: sc.id,
        label: sc.label,
        doseMg: round(sc.doseMg, 2),
        cmax: round(sc.metrics && sc.metrics.cmax, 3),
        cmin: round(sc.metrics && sc.metrics.cmin, 3),
        aucTau: round(sc.metrics && sc.metrics.aucTau, 3),
        timeInWindowPct: round(sc.metrics && sc.metrics.timeInWindowPct, 2),
        hoursAboveMtc: round(sc.metrics && sc.metrics.hoursAboveMtc, 2),
        hoursBelowMec: round(sc.metrics && sc.metrics.hoursBelowMec, 2),
        accumIndex: round(sc.metrics && sc.metrics.accumIndex, 3),
        halfLifeH: round(sc.metrics && sc.metrics.halfLifeH, 2)
      }));
    }
    if (input.tdm) {
      payload.tdmAdjustment = {
        measuredPeakMgL: input.tdm.measuredPeakMgL,
        measuredTroughMgL: input.tdm.measuredTroughMgL,
        recommendedDoseMg: input.tdm.doseMg,
        recommendedIntervalH: input.tdm.intervalH,
        keEstimateH: round(input.tdm.keEstimateH, 5),
        feasible: !!input.tdm.feasible,
        educationalOnly: true
      };
    }
    return payload;
  }

  function round(v, digits) {
    if (!Number.isFinite(v)) return null;
    const p = Math.pow(10, digits);
    return Math.round(v * p) / p;
  }

  /**
   * Integrity JSON export: canonical bytes hashed with FIPS 180-4 SHA-256 and the unkeyed
   * digest embedded beside the payload, so the payload content is tamper-evident when re-opened.
   */
  function exportSignedReport(payload) {
    const stamped = Object.assign({ schema: REPORT_SCHEMA }, payload);
    return Engine.exportReportJson(stamped);
  }

  /**
   * Re-computes the canonical SHA-256 over a report object (or its JSON text) and
   * compares it with the embedded integrity digest. Any change to the semantic JSON
   * payload is caught; key order and whitespace are canonicalized away by design.
   * A missing or malformed digest fails.
   */
  function verifyReportIntegrity(reportOrJson) {
    let report = reportOrJson;
    if (typeof reportOrJson === "string") {
      try {
        report = JSON.parse(reportOrJson);
      } catch (err) {
        return { valid: false, reason: "report is not valid JSON", expectedSha: null, actualSha: null };
      }
    }
    if (!report || typeof report !== "object") {
      return { valid: false, reason: "report payload is missing", expectedSha: null, actualSha: null };
    }
    const integrity = report.integrity;
    if (!integrity || integrity.algorithm !== "SHA-256" || typeof integrity.canonicalJsonSha256 !== "string") {
      return { valid: false, reason: "report carries no SHA-256 integrity digest", expectedSha: null, actualSha: null };
    }
    const body = Object.create(null);
    for (const key of Object.keys(report)) {
      if (key === "integrity") continue;
      Object.defineProperty(body, key, { value: report[key], enumerable: true, configurable: true, writable: true });
    }
    const canonical = Engine.canonicalJson(body);
    const actual = Engine.sha256Hex(canonical);
    const expected = integrity.canonicalJsonSha256;
    if (!/^[0-9a-f]{64}$/.test(expected)) {
      return { valid: false, reason: "embedded digest is malformed", expectedSha: expected, actualSha: actual };
    }
    return {
      valid: actual === expected,
      reason: actual === expected ? "integrity digest matches the canonical payload" : "payload does not match the embedded digest (tampering or truncation)",
      expectedSha: expected,
      actualSha: actual
    };
  }

  /**
   * Markdown report: the same payload rendered as a portable lab-notebook page with
   * the integrity digest in the footer for manual re-verification.
   */
  function buildMarkdownReport(payload) {
    const p = payload || {};
    const s = p.summary || {};
    const pk = p.derivedPK || {};
    const r = p.regimen || {};
    const lines = [];
    lines.push("# DoseKinetics Simulation Report");
    lines.push("");
    lines.push(`> ${DISCLAIMER}`);
    lines.push("");
    lines.push("## Scenario");
    lines.push("");
    lines.push(`- Drug fixture: ${mdEscape(p.drug && p.drug.name)} (${mdEscape(p.drug && p.drug.id)})`);
    lines.push(`- Route: ${mdEscape(r.route)} | Dose: ${fmtNum(r.doseMg)} mg | Loading: ${fmtNum(r.loadingDoseMg)} mg | Interval: q${fmtNum(r.intervalH)}h | Doses: ${fmtNum(r.numDoses, 0)}`);
    lines.push(`- Window: MEC ${fmtNum(r.mecMgL)} mg/L, MTC ${fmtNum(r.mtcMgL)} mg/L`);
    if (p.patient && Number.isFinite(p.patient.crClMlMin)) {
      lines.push(`- Patient: CrCl ${fmtNum(p.patient.crClMlMin, 1)} mL/min, dosing weight ${fmtNum(p.patient.dosingWeightKg, 1)} kg (${mdEscape(p.patient.weightBasis)})`);
    }
    lines.push(`- Derived PK: Vd ${fmtNum(pk.vdL, 1)} L, CL ${fmtNum(pk.clLPerH)} L/h, ke ${fmtNum(pk.kePerH, 4)} /h, t1/2 ${fmtNum(pk.halfLifeH, 1)} h`);
    lines.push("");
    lines.push("## Headline Metrics");
    lines.push("");
    lines.push("| Metric | Value |");
    lines.push("| --- | --- |");
    lines.push(`| Peak concentration | ${fmtNum(s.peakConc)} mg/L at t=${fmtNum(s.peakTimeH)} h |`);
    lines.push(`| Last-interval peak / trough | ${fmtNum(s.lastIntervalPeak)} / ${fmtNum(s.lastIntervalTrough)} mg/L |`);
    lines.push(`| AUC per interval | ${fmtNum(s.lastIntervalAuc)} mg*h/L |`);
    lines.push(`| Average Css | ${fmtNum(s.cssAvg)} mg/L |`);
    lines.push(`| Accumulation index R_ac | ${fmtNum(s.accumIndex)} |`);
    lines.push(`| Time in therapeutic window | ${fmtNum(s.timeInWindowPct, 1)}% |`);
    lines.push(`| Above MTC / below MEC | ${fmtNum(s.toxicPct, 1)}% / ${fmtNum(s.subTherapeuticPct, 1)}% |`);
    lines.push("");
    if (Array.isArray(p.populationComparator) && p.populationComparator.length) {
      lines.push("## Population Comparator");
      lines.push("");
      lines.push("| Scenario | Dose mg | Cmax | Cmin | AUC_tau | % in window | h > MTC | R_ac | t1/2 h |");
      lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
      for (const sc of p.populationComparator) {
        lines.push(`| ${mdEscape(sc.label)} | ${fmtNum(sc.doseMg)} | ${fmtNum(sc.cmax)} | ${fmtNum(sc.cmin)} | ${fmtNum(sc.aucTau)} | ${fmtNum(sc.timeInWindowPct, 1)} | ${fmtNum(sc.hoursAboveMtc)} | ${fmtNum(sc.accumIndex)} | ${fmtNum(sc.halfLifeH, 1)} |`);
      }
      lines.push("");
    }
    if (p.tdmAdjustment) {
      lines.push("## TDM Dose Adjustment (educational PK math)");
      lines.push("");
      const t = p.tdmAdjustment;
      lines.push(`- Measured peak / trough: ${fmtNum(t.measuredPeakMgL)} / ${fmtNum(t.measuredTroughMgL)} mg/L`);
      lines.push(`- Recommended: ${fmtNum(t.recommendedDoseMg)} mg q${fmtNum(t.recommendedIntervalH)}h (ke estimate ${fmtNum(t.keEstimateH, 4)} /h, feasible grid fit: ${t.feasible ? "yes" : "no"})`);
      lines.push("");
    }
    const digest = p.integrity && p.integrity.canonicalJsonSha256;
    lines.push("## Integrity");
    lines.push("");
    lines.push(`- Algorithm: SHA-256 over canonical JSON (key-sorted, byte-deterministic)`);
    lines.push(`- Digest: ${digest || "missing"}`);
    lines.push(`- Replay: recompute canonical JSON of the payload without the integrity block and compare digests.`);
    lines.push("");
    return lines.join("\n");
  }

  /* ------------------------------------------------------------------ */
  /* URL-hash scenario bookmarking (#pk=)                                */
  /* ------------------------------------------------------------------ */

  function b64urlEncode(text) {
    if (typeof Buffer !== "undefined") {
      return Buffer.from(text, "utf8").toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    }
    const bin = unescape(encodeURIComponent(text));
    let b64 = "";
    if (typeof btoa !== "undefined") b64 = btoa(bin);
    return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function b64urlDecode(text) {
    const b64 = String(text).replace(/-/g, "+").replace(/_/g, "/");
    if (typeof Buffer !== "undefined") {
      return Buffer.from(b64, "base64").toString("utf8");
    }
    const bin = atob(b64);
    return decodeURIComponent(escape(bin));
  }

  // Whitelisted bookmark fields with the same clamp ranges the UI enforces. Anything
  // else in a pasted hash is dropped, never executed or trusted.
  const HASH_RANGES = {
    doseMg: [25, 4000],
    intervalH: [4, 48],
    numDoses: [2, 20],
    loadingDoseMg: [0, 6000],
    mecMgL: [0.1, 50],
    mtcMgL: [1, 100],
    age: [18, 100],
    weightKg: [35, 220],
    heightCm: [130, 220],
    serumCreatinine: [0.4, 10],
    perturbIndex: [1, 20],
    delayHours: [1, 24]
  };
  const HASH_ENUMS = {
    route: ["bolus", "infusion", "oral"],
    sex: ["male", "female"],
    perturbType: ["none", "miss", "double", "delay"]
  };
  const HASH_POPULATION_IDS = new Set(["standard", "pediatric", "renal", "hepatic", "missed", "catchup"]);

  function encodeScenarioHash(state, drugId) {
    const s = state || {};
    const compact = { v: 1 };
    if (typeof drugId === "string" && /^[a-z0-9-]{1,40}$/.test(drugId)) compact.drug = drugId;
    for (const [k, range] of Object.entries(HASH_RANGES)) {
      const n = Number(s[k]);
      if (Number.isFinite(n)) compact[k] = Math.round(clamp(n, range[0], range[1]) * 1000) / 1000;
    }
    for (const [k, allowed] of Object.entries(HASH_ENUMS)) {
      if (allowed.includes(s[k])) compact[k] = s[k];
    }
    if (s.populations && typeof s.populations === "object") {
      const pops = {};
      for (const k of Object.keys(s.populations)) {
        if (/^[a-z]{2,12}$/.test(k)) pops[k] = !!s.populations[k];
      }
      if (Object.keys(pops).length) compact.populations = pops;
    }
    return HASH_PREFIX + b64urlEncode(JSON.stringify(compact));
  }

  /**
   * Decodes a #pk= bookmark. Returns null on any malformed input; every numeric field
   * is clamped into the UI range, enums are whitelisted, unknown keys are dropped.
   */
  function decodeScenarioHash(hash) {
    if (typeof hash !== "string" || !hash.startsWith(HASH_PREFIX)) return null;
    const payload = hash.slice(HASH_PREFIX.length);
    if (!/^[A-Za-z0-9_-]{8,4000}$/.test(payload)) return null;
    let compact;
    try {
      compact = JSON.parse(b64urlDecode(payload));
    } catch (err) {
      return null;
    }
    if (!compact || compact.v !== 1) return null;
    const out = {};
    if (typeof compact.drug === "string" && /^[a-z0-9-]{1,40}$/.test(compact.drug)) {
      out.drugId = compact.drug;
    }
    for (const [k, range] of Object.entries(HASH_RANGES)) {
      const n = Number(compact[k]);
      if (Number.isFinite(n)) out[k] = clamp(n, range[0], range[1]);
    }
    for (const [k, allowed] of Object.entries(HASH_ENUMS)) {
      if (allowed.includes(compact[k])) out[k] = compact[k];
    }

    // The therapeutic window is relational, not two independent numeric fields.
    // Validate it against the referenced fixture (or the default first fixture)
    // so a hostile partial bookmark cannot boot the app into an inverted window.
    const windowDrug = Engine.PRESET_DRUGS.find((x) => x.id === out.drugId) || Engine.PRESET_DRUGS[0];
    const effectiveMec = out.mecMgL === undefined ? windowDrug.mecMgL : out.mecMgL;
    const effectiveMtc = out.mtcMgL === undefined ? windowDrug.mtcMgL : out.mtcMgL;
    if (!(effectiveMtc >= effectiveMec + 0.5)) return null;

    if (compact.populations && typeof compact.populations === "object" && !Array.isArray(compact.populations)) {
      const pops = {};
      for (const [k, v] of Object.entries(compact.populations)) {
        if (HASH_POPULATION_IDS.has(k)) pops[k] = !!v;
      }
      if (Object.keys(pops).length) out.populations = pops;
    }
    return out;
  }

  /* ------------------------------------------------------------------ */
  /* In-page deterministic self-test runner                              */
  /* ------------------------------------------------------------------ */

  /**
   * Runs the closed-form PK invariant checks live in the browser. Every check is a
   * real computation against the shipped engine, not a canned pass.
   */
  function runSelfTests() {
    const results = [];
    const check = (id, name, fn) => {
      try {
        const detail = fn();
        results.push({ id, name, pass: true, detail: detail || "ok" });
      } catch (err) {
        results.push({ id, name, pass: false, detail: String((err && err.message) || err).slice(0, 140) });
      }
    };
    const near = (a, b, rel) => Math.abs(a - b) <= (rel || 1e-6) * Math.max(1, Math.abs(b));
    const must = (cond, msg) => { if (!cond) throw new Error(msg); return msg; };

    check("sha-empty", "SHA-256 FIPS vector: empty string", () =>
      must(Engine.sha256Hex("") === "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855", "digest mismatch"));

    check("sha-abc", "SHA-256 FIPS vector: 'abc'", () =>
      must(Engine.sha256Hex("abc") === "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "digest mismatch"));

    check("sha-448", "SHA-256 FIPS vector: 448-bit message", () =>
      must(Engine.sha256Hex("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq") ===
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1", "digest mismatch"));

    check("halflife", "Half-life identity t1/2 = ln(2)/ke", () => {
      const ke = 0.135;
      const sim = Engine.simulate1Compartment({ vdL: 40, kePerH: ke, route: "bolus", doseMg: 200, intervalH: 12, numDoses: 2 });
      const expect = Math.LN2 / ke;
      return must(near(sim.summary.halfLifeH, expect, 1e-12), `t1/2 ${sim.summary.halfLifeH.toFixed(3)} h vs ${expect.toFixed(3)} h`);
    });

    check("prop-cmax", "Linear dose proportionality of Cmax", () => {
      const base = { vdL: 40, kePerH: 0.12, route: "bolus", intervalH: 24, numDoses: 6 };
      const a = Engine.simulate1Compartment(Object.assign({ doseMg: 100 }, base));
      const b = Engine.simulate1Compartment(Object.assign({ doseMg: 200 }, base));
      return must(near(b.summary.peakConc, 2 * a.summary.peakConc, 1e-9), `peak doubles ${a.summary.peakConc.toFixed(2)} -> ${b.summary.peakConc.toFixed(2)}`);
    });

    check("prop-auc", "Linear dose proportionality of AUC", () => {
      const base = { vdL: 40, kePerH: 0.12, route: "bolus", intervalH: 24, numDoses: 6 };
      const a = Engine.simulate1Compartment(Object.assign({ doseMg: 100 }, base));
      const b = Engine.simulate1Compartment(Object.assign({ doseMg: 200 }, base));
      return must(near(b.summary.aucTotal, 2 * a.summary.aucTotal, 1e-9), `AUC doubles ${a.summary.aucTotal.toFixed(1)} -> ${b.summary.aucTotal.toFixed(1)}`);
    });

    check("accum", "Accumulation converges to 1/(1-e^-ke*tau)", () => {
      const ke = 0.15, tau = 12, vdL = 40, dose = 300;
      const sim = Engine.simulate1Compartment({ vdL, kePerH: ke, route: "bolus", doseMg: dose, intervalH: tau, numDoses: 14 });
      const rac = 1 / (1 - Math.exp(-ke * tau));
      const observed = sim.summary.lastIntervalPeak / (dose / vdL);
      return must(near(observed, rac, 0.01), `R_ac ${observed.toFixed(3)} vs ${rac.toFixed(3)}`);
    });

    check("bateman-mass", "Oral Bateman AUC conserves F*Dose/CL", () => {
      const vdL = 40, ke = 0.1, F = 0.7, dose = 400;
      const sim = Engine.simulate1Compartment({ vdL, kePerH: ke, kaPerH: 1.1, bioavailabilityF: F, route: "oral", doseMg: dose, intervalH: 300, numDoses: 1, horizonH: 300, dtH: 0.25 });
      const expect = (F * dose) / (ke * vdL);
      return must(Math.abs(sim.summary.aucTotal - expect) < 0.02 * expect, `AUC ${sim.summary.aucTotal.toFixed(1)} vs ${expect.toFixed(1)}`);
    });

    check("infusion-css", "Infusion Css,max/Css,min match closed form", () => {
      const ke = Math.LN2 / 6, vdL = 35, tInf = 1, dose = 1000, tau = 12;
      const sim = Engine.simulate1Compartment({ vdL, kePerH: ke, route: "infusion", infusionDurationH: tInf, doseMg: dose, intervalH: tau, numDoses: 12 });
      const cl = ke * vdL;
      const expMax = (dose / tInf / cl) * ((1 - Math.exp(-ke * tInf)) / (1 - Math.exp(-ke * tau)));
      return must(Math.abs(sim.summary.cssMaxAnalytical - expMax) < 1e-9 && Math.abs(sim.summary.lastIntervalPeak - expMax) < 0.3,
        `Css,max ${sim.summary.lastIntervalPeak.toFixed(2)} vs ${expMax.toFixed(2)}`);
    });

    check("mass-2comp", "2-compartment RK4 mass conservation", () => {
      const sim2 = Engine.simulate2Compartment({ v1L: 20, k10PerH: 0.25, k12PerH: 0.5, k21PerH: 0.3, route: "bolus", doseMg: 500, intervalH: 12, numDoses: 4, dtH: 0.05 });
      return must(sim2.massBalanceResidualMg < 1e-3, `residual ${sim2.massBalanceResidualMg.toExponential(2)} mg`);
    });

    check("csv-safe", "CSV cells reject formula-leading characters", () => {
      const bad = csvTextCell("=HYPERLINK(x)");
      const ok = csvTextCell("Standard Adult");
      return must(!bad.startsWith("=") && bad.includes("'=") && ok === "Standard Adult", `guarded: ${bad}`);
    });

    check("hash-roundtrip", "Scenario bookmark hash round-trips state", () => {
      const src = { doseMg: 750, intervalH: 12, mecMgL: 10, mtcMgL: 40, route: "infusion", populations: { standard: true, renal: true } };
      const dec = decodeScenarioHash(encodeScenarioHash(src, "vancomycin-iv"));
      return must(dec && dec.doseMg === 750 && dec.intervalH === 12 && dec.drugId === "vancomycin-iv" && dec.populations.renal === true, "round trip mismatch");
    });

    check("hash-tamper", "Malformed bookmark hashes are rejected safely", () => {
      const bad = ["#pk=", "#pk=!!!!", "#pk=AAAA", "#pk=" + "A".repeat(24), "pk=abc", "#other=abc"];
      for (const h of bad) {
        if (decodeScenarioHash(h) !== null) throw new Error(`accepted malformed hash ${h.slice(0, 18)}`);
      }
      return `${bad.length} malformed hashes rejected`;
    });

    check("report-sign", "SHA-256 integrity report verifies, tampered copy fails", () => {
      const payload = { schema: REPORT_SCHEMA, drug: { id: "fixture" }, summary: { peakConc: 12.5 } };
      const signed = exportSignedReport(payload);
      const intact = verifyReportIntegrity(signed.json);
      const edited = JSON.parse(signed.json);
      edited.summary.peakConc = 99.9;
      const tampered = verifyReportIntegrity(edited);
      return must(intact.valid && !tampered.valid, `intact=${intact.valid} tampered=${tampered.valid}`);
    });

    check("markdown", "Markdown report embeds metrics and disclaimer", () => {
      const md = buildMarkdownReport({ drug: { id: "x", name: "Fixture" }, regimen: { route: "oral", doseMg: 100, intervalH: 12 }, summary: { peakConc: 5 }, disclaimer: DISCLAIMER });
      return must(/DoseKinetics Simulation Report/.test(md) && /Not medical advice/.test(md) && /\| Metric \|/.test(md), "markdown sections missing");
    });

    return results;
  }

  return {
    REPORT_SCHEMA,
    DISCLAIMER,
    HASH_PREFIX,
    csvTextCell,
    comparatorCsvRows,
    buildReportPayload,
    buildMarkdownReport,
    exportSignedReport,
    verifyReportIntegrity,
    encodeScenarioHash,
    decodeScenarioHash,
    b64urlEncode,
    b64urlDecode,
    runSelfTests
  };
});
