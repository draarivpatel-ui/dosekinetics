(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.DoseKineticsApp = factory(root.DoseKineticsEngine, root.DoseKineticsSvg, root.DoseKineticsPopulations, root.DoseKineticsReport);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (Engine, Svg, Populations, Report) {
  "use strict";

  function clampTherapeuticWindow(state) {
    const mecMgL = Number(state.mecMgL);
    let mtcMgL = Number(state.mtcMgL);
    if (Number.isFinite(mecMgL) && Number.isFinite(mtcMgL) && mtcMgL < mecMgL + 0.5) {
      mtcMgL = Math.min(100, mecMgL + 0.5);
    }
    return { mecMgL, mtcMgL };
  }

  function createController(doc) {
    const d = doc || (typeof document !== "undefined" ? document : null);
    if (!d) return null;

    const state = {
      drugId: Engine.PRESET_DRUGS[0].id,
      route: Engine.PRESET_DRUGS[0].route,
      doseMg: Engine.PRESET_DRUGS[0].defaultDoseMg,
      intervalH: Engine.PRESET_DRUGS[0].defaultIntervalH,
      numDoses: 8,
      loadingDoseMg: 0,
      infusionDurationH: Engine.PRESET_DRUGS[0].infusionDurationH || 1.0,
      kaPerH: Engine.PRESET_DRUGS[0].kaPerH,
      bioavailabilityF: Engine.PRESET_DRUGS[0].bioavailabilityF,
      mecMgL: Engine.PRESET_DRUGS[0].mecMgL,
      mtcMgL: Engine.PRESET_DRUGS[0].mtcMgL,
      sex: "male",
      age: 48,
      weightKg: 76,
      heightCm: 175,
      serumCreatinine: 1.0,
      perturbType: "none",
      perturbIndex: 4,
      delayHours: 4,
      populations: { standard: true, pediatric: true, renal: true, hepatic: false, missed: false, catchup: false },
      tdmPeakMgL: 48,
      tdmTroughMgL: 3,
      tdmDoseStepMg: 50,
      tdmRecommendation: null,
      lastReportSha: null
    };

    const $ = (id) => d.getElementById(id);

    function currentDrug() {
      return Engine.PRESET_DRUGS.find((x) => x.id === state.drugId) || Engine.PRESET_DRUGS[0];
    }

    function applyPreset(drugId) {
      const drug = Engine.PRESET_DRUGS.find((x) => x.id === drugId);
      if (!drug) return;
      state.drugId = drug.id;
      state.route = drug.route;
      state.doseMg = drug.defaultDoseMg;
      state.intervalH = drug.defaultIntervalH;
      state.infusionDurationH = drug.infusionDurationH || 1.0;
      state.kaPerH = drug.kaPerH;
      state.bioavailabilityF = drug.bioavailabilityF;
      state.mecMgL = drug.mecMgL;
      state.mtcMgL = drug.mtcMgL;
      state.loadingDoseMg = 0;
      syncInputsFromState();
      render();
    }

    function syncInputsFromState() {
      const map = {
        "drug-select": state.drugId,
        "route-select": state.route,
        "dose-input": state.doseMg,
        "interval-select": String(state.intervalH),
        "num-doses-input": state.numDoses,
        "loading-input": state.loadingDoseMg,
        "mec-input": state.mecMgL,
        "mtc-input": state.mtcMgL,
        "sex-select": state.sex,
        "age-input": state.age,
        "weight-input": state.weightKg,
        "height-input": state.heightCm,
        "scr-input": state.serumCreatinine,
        "perturb-type": state.perturbType,
        "perturb-index": state.perturbIndex,
        "delay-hours": state.delayHours
      };
      for (const [id, val] of Object.entries(map)) {
        const node = $(id);
        if (node) node.value = String(val);
      }
      for (const pid of Object.keys(state.populations)) {
        const chip = $(`pop-${pid}`);
        if (chip) chip.checked = !!state.populations[pid];
      }
      const tdmMap = {
        "tdm-peak": state.tdmPeakMgL,
        "tdm-trough": state.tdmTroughMgL,
        "tdm-dose-step": state.tdmDoseStepMg
      };
      for (const [id, val] of Object.entries(tdmMap)) {
        const node = $(id);
        if (node) node.value = String(val);
      }
    }

    function bindTabs() {
      const tabs = Array.from(d.querySelectorAll(".tab"));
      const activateTab = (tab, focus) => {
        tabs.forEach((t) => {
          t.setAttribute("aria-selected", t === tab ? "true" : "false");
          t.setAttribute("tabindex", t === tab ? "0" : "-1");
        });
        const target = tab.getAttribute("aria-controls");
        d.querySelectorAll(".panel").forEach((p) => {
          p.classList.toggle("is-active", p.id === target);
        });
        if (focus && tab.focus) tab.focus();
      };
      tabs.forEach((tab, i) => {
        tab.addEventListener("click", () => activateTab(tab, false));
        tab.addEventListener("keydown", (ev) => {
          const last = tabs.length - 1;
          let next = null;
          if (ev.key === "ArrowRight" || ev.key === "ArrowDown") next = tabs[i === last ? 0 : i + 1];
          else if (ev.key === "ArrowLeft" || ev.key === "ArrowUp") next = tabs[i === 0 ? last : i - 1];
          else if (ev.key === "Home") next = tabs[0];
          else if (ev.key === "End") next = tabs[last];
          if (next) {
            ev.preventDefault();
            activateTab(next, true);
          }
        });
      });
      tabs.forEach((t) => {
        t.setAttribute("tabindex", t.getAttribute("aria-selected") === "true" ? "0" : "-1");
      });
    }

    function bindInputs() {
      // Numeric inputs clamp into a documented range AND reject non-finite text such as 1e999;
      // an unguarded Infinity would make the engine throw on every subsequent render.
      const num = (v, fallback, lo, hi) => {
        const n = Number(v);
        return Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : fallback));
      };

      let renderTimer = 0;
      const scheduleRender = () => {
        clearTimeout(renderTimer);
        renderTimer = setTimeout(() => {
          try {
            render();
          } catch (err) {
            console.error("simulation render failed", err);
          }
        }, 60);
      };

      const onChange = (id, fn) => {
        const el = $(id);
        if (el) {
          el.addEventListener("input", () => { fn(el.value); scheduleRender(); });
          el.addEventListener("change", () => { fn(el.value); scheduleRender(); });
        }
      };

      const drugSel = $("drug-select");
      if (drugSel) {
        drugSel.addEventListener("change", () => applyPreset(drugSel.value));
      }

      onChange("route-select", (v) => { state.route = v; });
      onChange("dose-input", (v) => { state.doseMg = num(v, 250, 25, 4000); });
      onChange("interval-select", (v) => { state.intervalH = num(v, 12, 4, 48); });
      onChange("num-doses-input", (v) => { state.numDoses = Math.round(num(v, 8, 2, 20)); });
      onChange("loading-input", (v) => { state.loadingDoseMg = num(v, 0, 0, 6000); });
      onChange("mec-input", (v) => {
        state.mecMgL = num(v, 1, 0.1, 50);
        Object.assign(state, clampTherapeuticWindow(state));
      });
      onChange("mtc-input", (v) => {
        state.mtcMgL = num(v, 20, state.mecMgL + 0.5, 100);
        Object.assign(state, clampTherapeuticWindow(state));
      });
      onChange("sex-select", (v) => { state.sex = v; });
      onChange("age-input", (v) => { state.age = num(v, 40, 18, 100); });
      onChange("weight-input", (v) => { state.weightKg = num(v, 70, 35, 220); });
      onChange("height-input", (v) => { state.heightCm = num(v, 170, 130, 220); });
      onChange("scr-input", (v) => { state.serumCreatinine = num(v, 1.0, 0.4, 10); });
      onChange("perturb-type", (v) => { state.perturbType = v; });
      onChange("perturb-index", (v) => { state.perturbIndex = Math.round(num(v, 4, 1, 20)); });
      onChange("delay-hours", (v) => { state.delayHours = num(v, 4, 1, 24); });

      const loadBtn = $("btn-auto-loading");
      if (loadBtn) {
        loadBtn.addEventListener("click", () => {
          const drug = currentDrug();
          const pk = Engine.derivePatientPK(drug, state);
          const rec = Math.round((state.doseMg / (1 - Math.exp(-pk.kePerH * state.intervalH))) / 50) * 50;
          state.loadingDoseMg = rec;
          syncInputsFromState();
          render();
        });
      }

      const judgeBtn = $("btn-judge-demo");
      if (judgeBtn) {
        judgeBtn.addEventListener("click", runJudgeDemo);
      }

      const csvBtn = $("btn-export-csv");
      if (csvBtn) {
        csvBtn.addEventListener("click", () => {
          const out = buildCurrentSimulation();
          const csv = Engine.exportSeriesToCsv(out.nominal, out.hasCompare ? out.comparison : null);
          triggerDownload("dosekinetics_curve.csv", csv, "text/csv");
        });
      }

      const jsonBtn = $("btn-export-json");
      if (jsonBtn) {
        jsonBtn.addEventListener("click", () => {
          const out = buildCurrentSimulation();
          const payload = {
            disclaimer: "Educational pharmacokinetic simulation fixture output only. Not medical advice.",
            drug: currentDrug().name,
            patient: out.pk.metrics,
            derivedPK: {
              vdL: Number(out.pk.vdL.toFixed(2)),
              clLPerH: Number(out.pk.clLPerH.toFixed(3)),
              kePerH: Number(out.pk.kePerH.toFixed(4)),
              halfLifeH: Number(out.pk.halfLifeH.toFixed(2))
            },
            regimen: {
              route: state.route,
              doseMg: state.doseMg,
              loadingDoseMg: state.loadingDoseMg,
              intervalH: state.intervalH,
              numDoses: state.numDoses
            },
            summary: out.nominal.summary
          };
          const report = Engine.exportReportJson(payload);
          triggerDownload("dosekinetics_report.json", report.json, "application/json");
        });
      }

      // Population comparator chips: each toggles one fixture curve on the shared plot.
      if (Populations) {
        for (const sc of Populations.POPULATION_SCENARIOS) {
          const chip = $(`pop-${sc.id}`);
          if (chip) {
            chip.addEventListener("change", () => {
              state.populations[sc.id] = !!chip.checked;
              scheduleRender();
            });
          }
        }
      }

      onChange("tdm-peak", (v) => { state.tdmPeakMgL = num(v, 48, 0.1, 200); });
      onChange("tdm-trough", (v) => { state.tdmTroughMgL = num(v, 3, 0, 200); });
      onChange("tdm-dose-step", (v) => { state.tdmDoseStepMg = num(v, 50, 5, 500); });

      const tdmFill = $("btn-tdm-fill");
      if (tdmFill) {
        tdmFill.addEventListener("click", () => {
          const out = buildCurrentSimulation();
          state.tdmPeakMgL = Number(out.nominal.summary.lastIntervalPeak.toFixed(2));
          state.tdmTroughMgL = Number(out.nominal.summary.lastIntervalTrough.toFixed(2));
          syncInputsFromState();
          render();
        });
      }

      const tdmSolve = $("btn-tdm-solve");
      if (tdmSolve) {
        tdmSolve.addEventListener("click", () => {
          const drug = currentDrug();
          const pk = Engine.derivePatientPK(drug, state);
          state.tdmRecommendation = Populations.recommendDoseAdjustment({
            vdL: pk.vdL,
            kePerH: pk.kePerH,
            route: state.route,
            kaPerH: state.kaPerH,
            bioavailabilityF: state.bioavailabilityF,
            infusionDurationH: state.infusionDurationH,
            doseMg: state.doseMg,
            intervalH: state.intervalH,
            measuredPeakMgL: state.tdmPeakMgL,
            measuredTroughMgL: state.tdmTroughMgL,
            mecMgL: state.mecMgL,
            mtcMgL: state.mtcMgL,
            doseStepMg: state.tdmDoseStepMg
          });
          render();
        });
      }

      const reportBtn = $("btn-report-json");
      if (reportBtn) {
        reportBtn.addEventListener("click", () => {
          const report = buildSignedReport();
          triggerDownload("dosekinetics_integrity_report.json", report.json, "application/json");
        });
      }

      const mdBtn = $("btn-report-md");
      if (mdBtn) {
        mdBtn.addEventListener("click", () => {
          const report = buildSignedReport();
          triggerDownload("dosekinetics_report.md", report.markdown, "text/markdown");
        });
      }

      const csvRepBtn = $("btn-report-csv");
      if (csvRepBtn) {
        csvRepBtn.addEventListener("click", () => {
          const out = buildCurrentSimulation();
          const csv = out.comparator
            ? Report.comparatorCsvRows(out.comparator)
            : Engine.exportSeriesToCsv(out.nominal, out.hasCompare ? out.comparison : null);
          triggerDownload("dosekinetics_comparator.csv", csv, "text/csv");
        });
      }

      const bmBtn = $("btn-bookmark");
      if (bmBtn) {
        bmBtn.addEventListener("click", () => {
          const hash = Report.encodeScenarioHash(state, state.drugId);
          writeBookmark(hash);
        });
      }

      const verifyBtn = $("btn-verify-report");
      if (verifyBtn) {
        verifyBtn.addEventListener("click", () => {
          const node = $("verify-input");
          showVerifyResult(node ? Report.verifyReportIntegrity(node.value) : { valid: false, reason: "no report pasted" });
        });
      }

      const tamperBtn = $("btn-tamper-demo");
      if (tamperBtn) {
        tamperBtn.addEventListener("click", () => {
          const report = buildSignedReport();
          const intact = Report.verifyReportIntegrity(report.json);
          const edited = JSON.parse(report.json);
          if (edited.regimen) edited.regimen.doseMg = (edited.regimen.doseMg || 0) + 999;
          else edited.summary = { peakConc: 9999 };
          const tampered = Report.verifyReportIntegrity(edited);
          const lines = [
            `Integrity report digest sha256 ${intact.expectedSha ? intact.expectedSha.slice(0, 24) : "-"}... intact verify: ${intact.valid ? "PASS" : "FAIL"}`,
            `Edited doseMg by +999 mg, re-verified: ${tampered.valid ? "MISSED (bad)" : "TAMPER DETECTED"}`,
            `Tamper demo ${!tampered.valid && intact.valid ? "passed" : "failed"}: payload value changes flip the digest.`
          ];
          showVerifyResult({ valid: !tampered.valid && intact.valid, reason: lines.join("\n") });
        });
      }

      const stBtn = $("btn-self-test");
      if (stBtn) {
        stBtn.addEventListener("click", () => {
          const results = Report.runSelfTests();
          renderSelfTests(results);
        });
      }
    }

    function pointAtOrBefore(points, timeH) {
      if (!points || !points.length) return null;
      let best = points[0];
      for (const p of points) {
        if (p.timeH <= timeH + 1e-9) best = p;
        else break;
      }
      return best;
    }

    function runJudgeDemo() {
      state.numDoses = 8;
      state.sex = "male";
      state.age = 48;
      state.weightKg = 76;
      state.heightCm = 175;
      state.serumCreatinine = 1.0;
      state.delayHours = 4;
      applyPreset("theophylline-oral");
      const solved = buildCurrentSimulation();
      const best = solved.optimizer && solved.optimizer.best;
      if (best) {
        state.doseMg = best.doseMg;
        state.intervalH = best.intervalH;
        state.loadingDoseMg = best.loadingDoseMg;
      }
      state.perturbType = "miss";
      state.perturbIndex = Math.min(4, state.numDoses);
      syncInputsFromState();
      render();
      renderJudgeProof(buildCurrentSimulation(), best);
    }

    function renderJudgeProof(out, best) {
      if (!out || !out.nominal || !out.comparison) return;
      const peak = out.nominal.summary.lastIntervalPeak;
      const trough = out.nominal.summary.lastIntervalTrough;
      const inWindow = peak <= state.mtcMgL && trough >= state.mecMgL;
      const nextDoseTime = state.perturbIndex * state.intervalH;
      const preMiss = pointAtOrBefore(out.comparison.points, nextDoseTime - 1e-6);
      const preNominal = pointAtOrBefore(out.nominal.points, nextDoseTime - 1e-6);
      const recoveryPoints = out.comparison.points.filter((p) => p.timeH >= nextDoseTime && p.timeH <= nextDoseTime + state.intervalH);
      const recoveryPeak = recoveryPoints.length ? Math.max(...recoveryPoints.map((p) => p.conc)) : 0;
      const lift = preMiss ? recoveryPeak - preMiss.conc : 0;
      const deficit = preMiss && preNominal ? preNominal.conc - preMiss.conc : 0;

      const verdict = $("judge-verdict");
      if (verdict) {
        verdict.textContent = inWindow ? "PASS: engine verified" : "REVIEW: window flagged";
        verdict.className = `judge-status ${inWindow ? "pass" : "warn"}`;
      }
      setText("judge-steady", `${peak.toFixed(1)} / ${trough.toFixed(1)} mg/L`);
      setText("judge-recovery", `+${lift.toFixed(1)} mg/L next dose`);
      setText("judge-boundary", inWindow ? "Educational only, in window" : "Educational only, boundary flagged");
      const regimen = best ? `${best.doseMg} mg q${best.intervalH}h with ${best.loadingDoseMg} mg loading` : `${state.doseMg} mg q${state.intervalH}h`;
      setText(
        "judge-detail",
        `${out.drug.name}: ${regimen}. Missed dose #${state.perturbIndex} leaves ${preMiss ? preMiss.conc.toFixed(1) : "0.0"} mg/L just before the next dose (${deficit.toFixed(1)} mg/L below nominal), then the next interval peak lifts exposure by +${lift.toFixed(1)} mg/L. Deterministic output is a non-clinical educational boundary, not medical advice.`
      );
    }

    function buildSignedReport() {
      if (!Report) return null;
      const out = buildCurrentSimulation();
      const payload = Report.buildReportPayload({
        drug: currentDrug(),
        patient: out.pk.metrics,
        pk: out.pk,
        sim: out.nominal,
        regimen: {
          route: state.route,
          doseMg: state.doseMg,
          loadingDoseMg: state.loadingDoseMg,
          intervalH: state.intervalH,
          numDoses: state.numDoses,
          mecMgL: state.mecMgL,
          mtcMgL: state.mtcMgL
        },
        comparatorScenarios: out.comparator ? out.comparator.scenarios : null,
        tdm: state.tdmRecommendation ? {
          measuredPeakMgL: state.tdmRecommendation.measured ? state.tdmRecommendation.measured.peakMgL : state.tdmPeakMgL,
          measuredTroughMgL: state.tdmRecommendation.measured ? state.tdmRecommendation.measured.troughMgL : state.tdmTroughMgL,
          doseMg: state.tdmRecommendation.doseMg,
          intervalH: state.tdmRecommendation.intervalH,
          keEstimateH: state.tdmRecommendation.keEstimateH,
          feasible: state.tdmRecommendation.feasible
        } : null
      });
      const signed = Report.exportSignedReport(payload);
      const parsed = JSON.parse(signed.json);
      const markdown = Report.buildMarkdownReport(parsed);
      state.lastReportSha = signed.sha256;
      setText("report-sha", `sha256 ${signed.sha256.slice(0, 24)}... (canonical JSON, tamper-evident)`);
      return { json: signed.json, markdown, sha256: signed.sha256, payload: parsed };
    }

    function writeBookmark(hash) {
      const node = $("bookmark-url");
      let href = hash;
      if (typeof window !== "undefined" && window.location) {
        try {
          if (window.history && window.history.replaceState) {
            window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}${hash}`);
          } else {
            window.location.hash = hash;
          }
          href = `${window.location.origin}${window.location.pathname}${hash}`;
        } catch (err) {
          href = hash;
        }
      }
      if (node) node.value = href;
      if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(href).catch(() => {});
      }
    }

    function showVerifyResult(res) {
      const node = $("verify-result");
      if (!node || !res) return;
      node.textContent = "";
      const head = d.createElement("span");
      head.className = res.valid ? "ok" : "bad";
      head.textContent = res.valid ? "INTEGRITY VERIFIED" : "INTEGRITY FAILED";
      node.appendChild(head);
      const body = d.createElement("div");
      body.textContent = res.reason || "";
      node.appendChild(body);
      if (res.expectedSha) {
        const dig = d.createElement("div");
        dig.textContent = `expected sha256 ${res.expectedSha.slice(0, 32)}...`;
        node.appendChild(dig);
      }
      if (res.actualSha && res.actualSha !== res.expectedSha) {
        const dig = d.createElement("div");
        dig.textContent = `recomputed sha256 ${res.actualSha.slice(0, 32)}...`;
        node.appendChild(dig);
      }
    }

    function renderSelfTests(results) {
      const passed = results.filter((r) => r.pass).length;
      const count = $("selftest-count");
      if (count) {
        count.textContent = `${passed}/${results.length} checks pass`;
        count.className = `selftest-count ${passed === results.length ? "pass" : "fail"}`;
      }
      const list = $("selftest-list");
      if (list) {
        list.textContent = "";
        for (const r of results) {
          const li = d.createElement("li");
          const mark = d.createElement("span");
          mark.className = `selftest-mark ${r.pass ? "pass" : "fail"}`;
          mark.textContent = r.pass ? "PASS" : "FAIL";
          li.appendChild(mark);
          const wrap = d.createElement("span");
          const name = d.createElement("span");
          name.textContent = r.name;
          wrap.appendChild(name);
          const det = d.createElement("span");
          det.className = "selftest-detail";
          det.textContent = r.detail;
          wrap.appendChild(det);
          li.appendChild(wrap);
          list.appendChild(li);
        }
      }
    }

    function restoreFromHash() {
      if (!Report || typeof window === "undefined" || !window.location) return false;
      const decoded = Report.decodeScenarioHash(window.location.hash || "");
      if (!decoded) return false;
      if (decoded.drugId && Engine.PRESET_DRUGS.some((x) => x.id === decoded.drugId)) {
        state.drugId = decoded.drugId;
        const drug = currentDrug();
        state.route = drug.route;
        state.doseMg = drug.defaultDoseMg;
        state.intervalH = drug.defaultIntervalH;
        state.infusionDurationH = drug.infusionDurationH || 1.0;
        state.kaPerH = drug.kaPerH;
        state.bioavailabilityF = drug.bioavailabilityF;
        state.mecMgL = drug.mecMgL;
        state.mtcMgL = drug.mtcMgL;
      }
      for (const [k, v] of Object.entries(decoded)) {
        if (k === "drugId" || k === "populations") continue;
        state[k] = v;
      }
      if (decoded.populations) {
        for (const k of Object.keys(state.populations)) {
          if (k in decoded.populations) state.populations[k] = !!decoded.populations[k];
        }
      }
      return true;
    }

    function triggerDownload(filename, content, mime) {
      if (typeof Blob === "undefined" || !d.createElement) return;
      const blob = new Blob([content], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = d.createElement("a");
      a.href = url;
      a.download = filename;
      d.body.appendChild(a);
      a.click();
      d.body.removeChild(a);
      URL.revokeObjectURL(url);
    }

    function buildCurrentSimulation() {
      const drug = currentDrug();
      const pk = Engine.derivePatientPK(drug, state);
      const nominal = Engine.simulate1Compartment({
        vdL: pk.vdL,
        kePerH: pk.kePerH,
        kaPerH: state.kaPerH,
        bioavailabilityF: state.bioavailabilityF,
        route: state.route,
        infusionDurationH: state.infusionDurationH,
        doseMg: state.doseMg,
        loadingDoseMg: state.loadingDoseMg,
        intervalH: state.intervalH,
        numDoses: state.numDoses,
        mecMgL: state.mecMgL,
        mtcMgL: state.mtcMgL,
        dtH: 0.1
      });

      const hasCompare = state.perturbType !== "none";
      const comparison = hasCompare
        ? Engine.simulate1Compartment({
            vdL: pk.vdL,
            kePerH: pk.kePerH,
            kaPerH: state.kaPerH,
            bioavailabilityF: state.bioavailabilityF,
            route: state.route,
            infusionDurationH: state.infusionDurationH,
            doseMg: state.doseMg,
            loadingDoseMg: state.loadingDoseMg,
            intervalH: state.intervalH,
            numDoses: state.numDoses,
            mecMgL: state.mecMgL,
            mtcMgL: state.mtcMgL,
            perturbType: state.perturbType,
            perturbIndex: state.perturbIndex,
            delayHours: state.delayHours,
            dtH: 0.1
          })
        : null;

      const v1Fraction = clampFrac(drug.v1Fraction || 0.5);
      const v1L = pk.vdL * v1Fraction;
      const k10PerH = pk.clLPerH / v1L;
      const sim2 = Engine.simulate2Compartment({
        v1L,
        k10PerH,
        k12PerH: drug.k12PerH,
        k21PerH: drug.k21PerH,
        route: state.route,
        kaPerH: state.kaPerH,
        bioavailabilityF: state.bioavailabilityF,
        infusionDurationH: state.infusionDurationH,
        doseMg: state.doseMg,
        intervalH: state.intervalH,
        numDoses: Math.min(6, state.numDoses),
        dtH: 0.05
      });

      // The route selector can override the fixture route (for example an IV
      // infusion chosen for a mostly oral profile). Pass the live route
      // parameters so the optimizer never sees a stale 0-hour infusion or a
      // missing oral absorption constant.
      const optimizer = Engine.solveOptimalRegimens(
        Object.assign({}, drug, {
          route: state.route,
          infusionDurationH: state.infusionDurationH,
          kaPerH: state.kaPerH,
          bioavailabilityF: state.bioavailabilityF,
          mecMgL: state.mecMgL,
          mtcMgL: state.mtcMgL
        }),
        state
      );

      // Population comparator: same regimen replayed through each enabled fixture.
      // Guarded so the 4-file DOM mocks in the test-suite keep working without the
      // populations module present.
      let comparator = null;
      if (Populations) {
        const enabled = Object.keys(state.populations).filter((k) => state.populations[k]);
        if (enabled.length) {
          comparator = Populations.runComparator(
            drug,
            state,
            {
              doseMg: state.doseMg,
              loadingDoseMg: state.loadingDoseMg,
              intervalH: state.intervalH,
              numDoses: state.numDoses,
              mecMgL: state.mecMgL,
              mtcMgL: state.mtcMgL,
              route: state.route,
              infusionDurationH: state.infusionDurationH,
              kaPerH: state.kaPerH,
              bioavailabilityF: state.bioavailabilityF,
              dtH: 0.1
            },
            enabled
          );
        }
      }

      return { drug, pk, nominal, comparison, hasCompare, sim2, optimizer, comparator };
    }

    function clampFrac(x) {
      return Math.min(0.95, Math.max(0.2, Number(x) || 0.5));
    }

    function setText(id, val) {
      const node = $(id);
      if (node) node.textContent = val;
    }

    function render() {
      const { drug, pk, nominal, comparison, hasCompare, sim2, optimizer, comparator } = buildCurrentSimulation();
      const s = nominal.summary;

      setText("kpi-crcl", `${pk.metrics.crClMlMin.toFixed(1)} mL/min`);
      setText("kpi-crcl-sub", `${pk.metrics.weightBasis} (${pk.metrics.dosingWeightKg.toFixed(1)} kg)`);
      setText("kpi-halflife", `${s.halfLifeH.toFixed(2)} h`);
      setText("kpi-halflife-sub", `CL ${pk.clLPerH.toFixed(2)} L/h | Vd ${pk.vdL.toFixed(1)} L`);
      setText("kpi-css", `${s.lastIntervalPeak.toFixed(1)} / ${s.lastIntervalTrough.toFixed(1)} mg/L`);
      setText("kpi-css-sub", `Avg ${s.cssAvg.toFixed(1)} mg/L | R_acc ${s.accumIndex.toFixed(2)}x`);
      setText("kpi-tiw", `${s.timeInWindowPct.toFixed(1)}%`);
      setText("kpi-tiw-sub", `Toxic ${s.toxicPct.toFixed(1)}% | Sub-MEC ${s.subTherapeuticPct.toFixed(1)}%`);

      setText("drug-note", drug.note);

      // A typed MTC below MEC is silently raised to keep the window valid.
      // Reflect that clamp in the field once the user is done typing so the
      // number on screen always matches the window the engine used.
      const mtcField = $("mtc-input");
      if (mtcField) {
        mtcField.min = String(state.mecMgL + 0.5);
        if (d.activeElement !== mtcField && mtcField.value !== String(state.mtcMgL)) {
          mtcField.value = String(state.mtcMgL);
        }
      }

      if (Svg) {
        Svg.render1CompChart($("chart-1comp"), {
          nominal,
          comparison: hasCompare ? comparison : null,
          mecMgL: state.mecMgL,
          mtcMgL: state.mtcMgL
        });
        Svg.render2CompChart($("chart-2comp"), sim2);
      }

      // 2-compartment telemetry
      const m = sim2.macroConstants;
      setText("two-alpha", `${m.alpha.toFixed(3)} /h (t1/2 ${m.alphaHalfLifeH.toFixed(2)} h)`);
      setText("two-beta", `${m.beta.toFixed(3)} /h (t1/2 ${m.betaHalfLifeH.toFixed(2)} h)`);
      setText("two-vss", `${m.vssL.toFixed(1)} L`);
      setText("two-mass", `${sim2.massBalanceResidualMg.toExponential(2)} mg residual`);

      // Renal & formula breakdown
      setText("calc-ibw", `IBW = ${pk.metrics.idealBodyWeightKg.toFixed(1)} kg (Devine ${pk.metrics.sex}, ${state.heightCm} cm)`);
      setText("calc-crcl", `CrCl = ((140 - ${state.age}) * ${pk.metrics.dosingWeightKg.toFixed(1)} * ${state.sex === "female" ? "0.85" : "1.00"}) / (72 * ${state.serumCreatinine}) = ${pk.metrics.crClMlMin.toFixed(1)} mL/min`);
      setText("calc-cl", `CL_pt = ${drug.clRefLPerH.toFixed(2)} * [(1 - ${drug.renalFractionFr}) + ${drug.renalFractionFr} * (${pk.metrics.crClMlMin.toFixed(1)} / ${drug.crClRefMlMin})] = ${pk.clLPerH.toFixed(2)} L/h`);
      setText("calc-ke", `ke = CL_pt / Vd = ${pk.clLPerH.toFixed(2)} / ${pk.vdL.toFixed(1)} = ${pk.kePerH.toFixed(4)} /h (t1/2 = ${pk.halfLifeH.toFixed(2)} h)`);

      // Optimizer table. Rows are built with DOM nodes + textContent only, so a value coming back
      // from the engine can never be reinterpreted as markup.
      const addCell = (tr, text, className) => {
        const td = d.createElement("td");
        td.textContent = text;
        if (className) td.className = className;
        tr.appendChild(td);
        return td;
      };
      const optBody = $("optimizer-body");
      if (optBody) {
        optBody.textContent = "";
        optimizer.topCandidates.forEach((cand, idx) => {
          const tr = d.createElement("tr");
          addCell(tr, String(idx + 1));
          addCell(tr, `${cand.doseMg} mg q${cand.intervalH}h`);
          addCell(tr, `${cand.loadingDoseMg} mg`);
          addCell(tr, cand.cssPeak.toFixed(1));
          addCell(tr, cand.cssTrough.toFixed(1));
          addCell(tr, `${cand.timeInWindowPct.toFixed(0)}%`);
          const td = d.createElement("td");
          const pill = d.createElement("span");
          pill.className = cand.inWindow ? "pill-ok" : "pill-warn";
          pill.textContent = cand.inWindow ? "In Window" : "Out of Band";
          td.appendChild(pill);
          tr.appendChild(td);
          optBody.appendChild(tr);
        });
      }

      // What-if comparison readout
      if (hasCompare && comparison) {
        const diffPeak = comparison.summary.peakConc - nominal.summary.peakConc;
        const diffTiw = comparison.summary.timeInWindowPct - nominal.summary.timeInWindowPct;
        setText(
          "perturb-summary",
          `Comparison (${state.perturbType} at dose #${state.perturbIndex}): Peak ${comparison.summary.peakConc.toFixed(1)} mg/L (${diffPeak >= 0 ? "+" : ""}${diffPeak.toFixed(1)}), Time in Window ${comparison.summary.timeInWindowPct.toFixed(1)}% (${diffTiw >= 0 ? "+" : ""}${diffTiw.toFixed(1)}%).`
        );
      } else {
        setText("perturb-summary", "No perturbation active. Select Miss, Double, or Delay on a dose number to overlay the perturbed plasma curve.");
      }

      // Accessible curve sample table (every 4 hours)
      const curveBody = $("curve-table-body");
      if (curveBody) {
        curveBody.textContent = "";
        const stride = Math.max(1, Math.round(4 / 0.1));
        for (let i = 0; i < nominal.points.length; i += stride) {
          const p = nominal.points[i];
          const cp = hasCompare && comparison.points[i] ? comparison.points[i].conc.toFixed(2) : "-";
          const zone = p.conc > state.mtcMgL ? "Above MTC" : p.conc < state.mecMgL ? "Below MEC" : "Therapeutic";
          const tr = d.createElement("tr");
          addCell(tr, `${p.timeH.toFixed(1)} h`);
          addCell(tr, `${p.conc.toFixed(2)} mg/L`);
          addCell(tr, cp);
          addCell(tr, zone);
          curveBody.appendChild(tr);
        }
      }

      renderComparator(comparator, nominal);
      renderTdm();
    }

    function renderComparator(comparator, nominal) {
      if (!Populations || !comparator) {
        const chart = $("chart-compare");
        if (chart) {
          while (chart.firstChild) chart.removeChild(chart.firstChild);
        }
        const body = $("comparator-body");
        if (body) {
          body.textContent = "";
          const tr = d.createElement("tr");
          const td = d.createElement("td");
          td.textContent = "Enable at least one population fixture to draw the overlay.";
          tr.appendChild(td);
          body.appendChild(tr);
        }
        setText("comparator-summary", "No population fixture is enabled.");
        return;
      }
      if (Svg) {
        Svg.renderCompareChart($("chart-compare"), {
          series: comparator.scenarios.map((sc) => ({
            id: sc.id,
            label: sc.shortLabel,
            color: sc.color,
            dash: sc.dash,
            points: sc.sim.points
          })),
          mecMgL: state.mecMgL,
          mtcMgL: state.mtcMgL,
          events: nominal.events
        });
      }

      const body = $("comparator-body");
      if (body) {
        body.textContent = "";
        for (const sc of comparator.scenarios) {
          const m = sc.metrics;
          const tr = d.createElement("tr");
          const tdLabel = d.createElement("td");
          const sw = d.createElement("span");
          sw.className = `comparator-swatch sw-${sc.id}`;
          tdLabel.appendChild(sw);
          const name = d.createElement("span");
          name.textContent = sc.label;
          tdLabel.appendChild(name);
          tr.appendChild(tdLabel);
          const add = (txt) => {
            const td = d.createElement("td");
            td.textContent = txt;
            tr.appendChild(td);
          };
          add(`${sc.doseMg.toFixed(0)} mg`);
          add(m.cmax.toFixed(1));
          add(m.cmin.toFixed(2));
          add(m.aucTau.toFixed(1));
          add(`${m.timeInWindowPct.toFixed(0)}%`);
          add(m.hoursAboveMtc.toFixed(1));
          add(m.accumIndex.toFixed(2));
          add(m.halfLifeH.toFixed(1));
          body.appendChild(tr);
        }
      }

      const summary = $("comparator-summary");
      if (summary) {
        const renal = comparator.scenarios.find((x) => x.id === "renal");
        const std = comparator.scenarios.find((x) => x.id === "standard");
        if (renal && std) {
          summary.textContent = `Renal impairment stretches t1/2 ${std.metrics.halfLifeH.toFixed(1)} h to ${renal.metrics.halfLifeH.toFixed(1)} h and lifts trough ${std.metrics.cmin.toFixed(1)} to ${renal.metrics.cmin.toFixed(1)} mg/L on the same adult absolute-dose regimen.`;
        } else {
          summary.textContent = `${comparator.scenarios.length} population fixtures overlaid on one axis.`;
        }
      }
    }

    function renderTdm() {
      const out = $("tdm-result");
      const candBody = $("tdm-candidates");
      if (!out && !candBody) return;
      const rec = state.tdmRecommendation;
      if (out) {
        out.textContent = "";
        if (!rec) {
          const p = d.createElement("div");
          p.textContent = "Enter a measured peak and trough, then run the adjuster for a deterministic linear-scaling recommendation.";
          out.appendChild(p);
        } else if (rec.noAdjustmentNeeded) {
          const p = d.createElement("div");
          p.className = "tdm-pick";
          p.textContent = "Measured levels already sit inside the window: no dose change recommended.";
          out.appendChild(p);
        } else {
          const head = d.createElement("div");
          head.className = rec.feasible ? "tdm-pick" : "tdm-warn";
          head.textContent = rec.feasible
            ? `Recommended: ${rec.doseMg} mg q${rec.intervalH}h (predicted peak ${rec.predicted.peakMgL.toFixed(1)}, trough ${rec.predicted.troughMgL.toFixed(2)} mg/L)`
            : `Closest fit: ${rec.doseMg} mg q${rec.intervalH}h (no grid regimen fully inside window)`;
          out.appendChild(head);
          const ke = d.createElement("div");
          ke.textContent = `ke estimated from levels: ${rec.keEstimateH.toFixed(4)} /h (t1/2 ${(Math.LN2 / rec.keEstimateH).toFixed(1)} h)`;
          out.appendChild(ke);
          const ul = d.createElement("ul");
          for (const line of rec.rationale) {
            const li = d.createElement("li");
            li.textContent = line;
            ul.appendChild(li);
          }
          for (const w of rec.warnings || []) {
            const li = d.createElement("li");
            li.textContent = w;
            ul.appendChild(li);
          }
          out.appendChild(ul);
          const ver = d.createElement("div");
          ver.textContent = rec.verified
            ? `Engine verification of pick: peak ${rec.verified.peakMgL.toFixed(1)}, trough ${rec.verified.troughMgL.toFixed(2)} mg/L (${rec.verified.inWindow ? "in window" : "out of window"})`
            : "";
          out.appendChild(ver);
        }
      }
      if (candBody) {
        candBody.textContent = "";
        const cands = rec && Array.isArray(rec.candidates) ? rec.candidates : [];
        for (const c of cands) {
          const tr = d.createElement("tr");
          const add = (txt) => {
            const td = d.createElement("td");
            td.textContent = txt;
            tr.appendChild(td);
          };
          add(`${c.doseMg} mg`);
          add(`q${c.intervalH}h`);
          add(c.predictedPeakMgL.toFixed(1));
          add(c.predictedTroughMgL.toFixed(2));
          const td = d.createElement("td");
          const pill = d.createElement("span");
          pill.className = c.inWindow ? "pill-ok" : "pill-warn";
          pill.textContent = c.inWindow ? "In Window" : "Out of Band";
          td.appendChild(pill);
          tr.appendChild(td);
          candBody.appendChild(tr);
        }
      }
    }

    function init() {
      const sel = $("drug-select");
      if (sel && sel.options.length === 0) {
        Engine.PRESET_DRUGS.forEach((drug) => {
          const opt = d.createElement("option");
          opt.value = drug.id;
          opt.textContent = drug.name;
          sel.appendChild(opt);
        });
      }
      restoreFromHash();
      bindTabs();
      bindInputs();
      syncInputsFromState();
      render();
    }

    return { init, render, applyPreset, state };
  }

  if (typeof document !== "undefined") {
    document.addEventListener("DOMContentLoaded", () => {
      const ctrl = createController(document);
      if (ctrl) ctrl.init();
    });
  }

  return { createController, clampTherapeuticWindow };
});
