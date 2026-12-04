// DOM-level suite for the wave-5 panels: population chips re-render the
// comparator chart/table, TDM solve populates a verified recommendation, signed
// exports flow through the download path, the bookmark writes a #pk= URL, paste
// verification and the tamper demo update the verdict panel, the self-test
// runner renders a full pass list, and a #pk= hash restores state at boot.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const rootDir = path.resolve(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(rootDir, p), "utf8");

function makeEl(tag, id = "") {
  const listeners = {};
  const el = {
    tagName: tag.toUpperCase(),
    id,
    value: "",
    checked: false,
    children: [],
    options: [],
    _text: "",
    get textContent() {
      return this.children.length ? this.children.map((c) => c.textContent).join("") : this._text;
    },
    set textContent(v) {
      this.children = [];
      this._text = String(v);
    },
    get firstChild() {
      return this.children[0] || null;
    },
    focused: false,
    className: "",
    classList: {
      _set: new Set(),
      add(c) { this._set.add(c); },
      remove(c) { this._set.delete(c); },
      toggle(c, force) {
        const on = force === undefined ? !this._set.has(c) : force;
        if (on) this._set.add(c); else this._set.delete(c);
      },
      contains(c) { return this._set.has(c); }
    },
    attributes: {},
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); },
    dispatchEvent(ev) { for (const fn of listeners[ev.type] || []) fn(ev); },
    appendChild(c) {
      this.children.push(c);
      if (this.tagName === "SELECT" && c.tagName === "OPTION") this.options.push(c);
      return c;
    },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); },
    focus() { this.focused = true; },
    click() { this.dispatchEvent({ type: "click" }); },
  };
  return el;
}

const ALL_IDS = [
  "drug-select", "route-select", "dose-input", "interval-select", "num-doses-input",
  "loading-input", "mec-input", "mtc-input", "sex-select", "age-input", "weight-input",
  "height-input", "scr-input", "perturb-type", "perturb-index", "delay-hours",
  "btn-auto-loading", "btn-export-csv", "btn-export-json",
  "kpi-crcl", "kpi-halflife", "kpi-css", "kpi-tiw",
  "chart-1comp", "chart-2comp", "chart-compare", "optimizer-body", "curve-table-body", "perturb-summary",
  "kpi-crcl-sub", "kpi-halflife-sub", "kpi-css-sub", "kpi-tiw-sub", "drug-note",
  "two-alpha", "two-beta", "two-vss", "two-mass",
  "calc-ibw", "calc-crcl", "calc-cl", "calc-ke",
  "pop-standard", "pop-pediatric", "pop-renal", "pop-hepatic", "pop-missed", "pop-catchup",
  "comparator-body", "comparator-summary",
  "tdm-peak", "tdm-trough", "tdm-dose-step", "btn-tdm-fill", "btn-tdm-solve",
  "tdm-result", "tdm-candidates",
  "btn-report-json", "btn-report-md", "btn-report-csv", "report-sha",
  "btn-bookmark", "bookmark-url", "verify-input", "btn-verify-report", "btn-tamper-demo",
  "verify-result", "btn-self-test", "selftest-count", "selftest-list",
];

const TAB_IDS = ["tab-curves", "tab-twocomp", "tab-renal", "tab-optimizer", "tab-populations", "tab-reports"];
const PANEL_IDS = ["panel-curves", "panel-twocomp", "panel-renal", "panel-optimizer", "panel-populations", "panel-reports"];

function buildDom() {
  const byId = new Map();
  for (const id of ALL_IDS) {
    const tag =
      id.startsWith("chart") ? "svg" :
      id.includes("select") || id === "perturb-type" ? "select" :
      id === "verify-input" ? "textarea" :
      id.startsWith("btn") || id.startsWith("pop-") || id.endsWith("-input") || id.startsWith("tdm-") && !id.includes("result") && !id.includes("candidates") || id === "bookmark-url" || id.startsWith("scr") || id.startsWith("age") || id.startsWith("weight") || id.startsWith("height") ? "input" :
      id.endsWith("-body") || id === "tdm-candidates" ? "tbody" :
      id === "selftest-list" ? "ul" : "div";
    byId.set(id, makeEl(tag, id));
  }
  const tabs = TAB_IDS.map((id, i) => {
    const t = makeEl("button", id);
    t.setAttribute("aria-controls", PANEL_IDS[i]);
    t.setAttribute("aria-selected", i === 0 ? "true" : "false");
    return t;
  });
  const panels = PANEL_IDS.map((id, i) => {
    const p = makeEl("div", id);
    if (i === 0) p.classList.add("is-active");
    return p;
  });
  const doc = {
    body: makeEl("body"),
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    querySelectorAll(sel) {
      if (sel === ".tab") return tabs;
      if (sel === ".panel") return panels;
      return [];
    },
    addEventListener() {},
  };
  return { doc, byId, tabs, panels };
}

function loadController(doc, opts = {}) {
  const Engine = require("../js/pk-engine.js");
  const Pop = require("../js/pk-populations.js");
  const Rep = require("../js/pk-report.js");
  const svgCtx = { document: doc, Math, Number, Object, String };
  svgCtx.globalThis = svgCtx;
  vm.runInNewContext(read("js/ui-svg.js"), svgCtx);
  const captured = { downloads: [], bookmarkWrites: [] };
  const FakeBlob = function (parts) { captured.downloads.push(parts.join("")); };
  const FakeURL = { createObjectURL: () => "blob:mock", revokeObjectURL: () => {} };
  const win = {
    location: {
      origin: "https://aariv.xyz",
      pathname: "/dosekinetics/",
      search: "",
      hash: opts.hash || ""
    },
    history: {
      replaceState(_s, _t, url) { captured.bookmarkWrites.push(url); win.location.hash = "#" + url.split("#")[1]; }
    }
  };
  const sandbox = {
    document: doc, Math, Number, Object, String, JSON, Promise,
    URL: FakeURL, Blob: FakeBlob,
    window: win,
    navigator: { clipboard: { writeText() { return Promise.resolve(); } } },
    setTimeout, clearTimeout, console
  };
  sandbox.globalThis = sandbox;
  sandbox.DoseKineticsEngine = Engine;
  sandbox.DoseKineticsSvg = svgCtx.DoseKineticsSvg;
  sandbox.DoseKineticsPopulations = Pop;
  sandbox.DoseKineticsReport = Rep;
  vm.runInNewContext(read("js/app.js"), sandbox);
  const ctrl = sandbox.DoseKineticsApp.createController(doc);
  return { ctrl, captured, win };
}

test("judge demo verifies a reproducible proof after controls have changed", () => {
  const { doc, byId } = buildDom();
  const proofIds = ["judge-verdict", "judge-steady", "judge-recovery", "judge-boundary", "judge-detail"];
  byId.set("btn-judge-demo", makeEl("button", "btn-judge-demo"));
  for (const id of proofIds) byId.set(id, makeEl("div", id));
  const { ctrl, captured } = loadController(doc);
  ctrl.init();
  byId.get("btn-judge-demo").click();

  assert.equal(ctrl.state.drugId, "theophylline-oral");
  assert.equal(ctrl.state.perturbType, "miss");
  assert.equal(ctrl.state.perturbIndex, 4);
  assert.equal(byId.get("judge-verdict").textContent, "PASS: engine verified");
  assert.equal(byId.get("judge-steady").textContent, byId.get("kpi-css").textContent);
  assert.match(byId.get("judge-recovery").textContent, /^\+[0-9.]+ mg\/L next dose$/);
  assert.match(byId.get("judge-boundary").textContent, /Educational only/);
  assert.match(byId.get("judge-detail").textContent, /not medical advice/);
  const proof = proofIds.map((id) => byId.get(id).textContent);

  Object.assign(ctrl.state, { age: 99, numDoses: 20, serumCreatinine: 8, doseMg: 4000, perturbType: "double" });
  ctrl.render();
  byId.get("btn-judge-demo").click();
  assert.deepEqual(proofIds.map((id) => byId.get(id).textContent), proof);
  assert.equal(captured.downloads.length, 0);
});

const delay = (ms) => new Promise((r) => setTimeout(r, ms));
const fire = async (el, type, after) => { if (after) after(); el.dispatchEvent({ type }); await delay(100); };
const paths = (svg) => svg.children.filter((c) => c.tagName === "PATH");

/* ------------------------------------------------------------------ */
/* Comparator panel                                                      */
/* ------------------------------------------------------------------ */

test("comparator table renders one row per enabled fixture at boot", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  const body = byId.get("comparator-body");
  // standard + pediatric + renal are enabled by default
  assert.equal(body.children.length, 3);
  for (const tr of body.children) {
    assert.equal(tr.children.length, 9, `row has ${tr.children.length} cells`);
  }
});

test("comparator chart draws one path per enabled fixture plus a legend", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  const svg = byId.get("chart-compare");
  assert.ok(paths(svg).length >= 3, `expected >=3 curve paths, got ${paths(svg).length}`);
});

test("toggling the renal chip removes its row and curve", async () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  const chip = byId.get("pop-renal");
  await fire(chip, "change", () => { chip.checked = false; });
  const body = byId.get("comparator-body");
  assert.equal(body.children.length, 2);
  const labels = body.children.map((tr) => tr.children[0].textContent);
  assert.ok(!labels.some((l) => /Renal/i.test(l)), "renal row still present");
  assert.ok(paths(byId.get("chart-compare")).length >= 2);
});

test("enabling the missed-dose chip adds a sixth-capable fixture row", async () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  const chip = byId.get("pop-missed");
  await fire(chip, "change", () => { chip.checked = true; });
  assert.equal(byId.get("comparator-body").children.length, 4);
});

test("unchecking every chip draws the empty-state hint row", async () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  for (const id of ["pop-standard", "pop-pediatric", "pop-renal"]) {
    const chip = byId.get(id);
    await fire(chip, "change", () => { chip.checked = false; });
  }
  const body = byId.get("comparator-body");
  assert.equal(body.children.length, 1);
  assert.ok(/Enable at least one population fixture/i.test(body.children[0].textContent));
});

test("comparator summary narrates the renal vs standard half-life shift", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  const s = byId.get("comparator-summary").textContent;
  assert.ok(/Renal impairment stretches t1\/2/i.test(s), s);
  assert.ok(/same adult absolute-dose regimen/i.test(s));
});

test("comparator swatches carry a deterministic scenario class, not inline style", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  const first = byId.get("comparator-body").children[0].children[0];
  const sw = first.children.find((c) => /comparator-swatch/.test(c.className));
  assert.ok(sw, "no swatch");
  assert.ok(/^comparator-swatch sw-[a-z]+$/.test(sw.className), sw.className);
  assert.equal(sw.attributes.style, undefined);
});

/* ------------------------------------------------------------------ */
/* TDM panel                                                             */
/* ------------------------------------------------------------------ */

test("tdm-result starts with the instructional empty state", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  assert.ok(/run the adjuster/i.test(byId.get("tdm-result").textContent));
  assert.equal(byId.get("tdm-candidates").children.length, 0);
});

test("btn-tdm-fill copies simulated levels into the TDM inputs", async () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  byId.get("btn-tdm-fill").click();
  await delay(10);
  const peak = Number(byId.get("tdm-peak").value);
  const trough = Number(byId.get("tdm-trough").value);
  assert.ok(peak > 0 && trough >= 0, `peak ${peak} trough ${trough}`);
  assert.ok(peak > trough);
});

test("btn-tdm-solve on in-window simulated levels reports no change needed", async () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  byId.get("btn-tdm-fill").click();
  byId.get("btn-tdm-solve").click();
  const txt = byId.get("tdm-result").textContent;
  assert.ok(/no dose change recommended/i.test(txt), txt);
});

test("btn-tdm-solve on a supratherapeutic peak proposes a step-rounded dose", async () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  byId.get("tdm-peak").value = "80";
  await fire(byId.get("tdm-peak"), "input");
  byId.get("tdm-trough").value = "12";
  await fire(byId.get("tdm-trough"), "input");
  byId.get("btn-tdm-solve").click();
  const txt = byId.get("tdm-result").textContent;
  assert.ok(/Recommended: \d+ mg q\d+h/i.test(txt) || /Closest fit/i.test(txt), txt);
  assert.ok(/ke estimated from levels/i.test(txt));
  const rows = byId.get("tdm-candidates").children;
  assert.ok(rows.length >= 4, `${rows.length} candidate rows`);
  for (const tr of rows) {
    const doseCell = tr.children[0].textContent;
    const mg = Number(doseCell.match(/(\d+) mg/)[1]);
    assert.equal(mg % 50, 0, `dose ${mg} off step`);
    assert.equal(tr.children.length, 5);
    assert.ok(/pill-(ok|warn)/.test(tr.children[4].children[0].className));
  }
});

test("tdm solve renders rationale bullets and an engine verification line", async () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  byId.get("tdm-peak").value = "75";
  await fire(byId.get("tdm-peak"), "input");
  byId.get("tdm-trough").value = "4";
  await fire(byId.get("tdm-trough"), "input");
  byId.get("btn-tdm-solve").click();
  const txt = byId.get("tdm-result").textContent;
  assert.ok(/Engine verification of pick/i.test(txt), txt);
  assert.ok(/MTC|MEC/.test(txt));
});

/* ------------------------------------------------------------------ */
/* Signed report exports                                                 */
/* ------------------------------------------------------------------ */

test("Signed JSON button downloads a verifiable report and shows its digest", () => {
  const { doc, byId } = buildDom();
  const { ctrl, captured } = loadController(doc);
  ctrl.init();
  byId.get("btn-report-json").click();
  assert.equal(captured.downloads.length, 1);
  const Rep = require("../js/pk-report.js");
  assert.equal(Rep.verifyReportIntegrity(captured.downloads[0]).valid, true);
  assert.ok(/sha256 [0-9a-f]{24}\.\.\./.test(byId.get("report-sha").textContent));
});

test("Markdown button downloads a headed report file", () => {
  const { doc, byId } = buildDom();
  const { ctrl, captured } = loadController(doc);
  ctrl.init();
  byId.get("btn-report-md").click();
  const md = captured.downloads[0];
  assert.ok(/^# DoseKinetics Simulation Report/m.test(md));
  assert.ok(/Not medical advice|not medical advice/i.test(md));
});

test("Comparator CSV button exports the guarded comparator grid", () => {
  const { doc, byId } = buildDom();
  const { ctrl, captured } = loadController(doc);
  ctrl.init();
  byId.get("btn-report-csv").click();
  const csv = captured.downloads[0];
  assert.ok(csv.startsWith("scenario,dose_mg,cmax_mg_l"));
  assert.equal(csv.split("\n").length, 4); // header + 3 enabled fixtures
});

test("CSV button falls back to the curve series when no fixture is enabled", async () => {
  const { doc, byId } = buildDom();
  const { ctrl, captured } = loadController(doc);
  ctrl.init();
  for (const id of ["pop-standard", "pop-pediatric", "pop-renal"]) {
    const chip = byId.get(id);
    await fire(chip, "change", () => { chip.checked = false; });
  }
  byId.get("btn-report-csv").click();
  assert.ok(captured.downloads[0].startsWith("time_h,nominal_conc_mg_l"));
});

/* ------------------------------------------------------------------ */
/* Bookmark, verify, tamper                                              */
/* ------------------------------------------------------------------ */

test("Generate Bookmark Link writes a #pk= URL through history and the field", async () => {
  const { doc, byId } = buildDom();
  const { ctrl, captured } = loadController(doc);
  ctrl.init();
  byId.get("btn-bookmark").click();
  const field = byId.get("bookmark-url").value;
  assert.ok(field.includes("#pk="), field);
  assert.ok(captured.bookmarkWrites.length === 1);
  assert.ok(captured.bookmarkWrites[0].startsWith("/dosekinetics/#pk="));
});

test("bookmark round-trips the customized state through the codec", async () => {
  const { doc, byId } = buildDom();
  const { ctrl, captured } = loadController(doc);
  ctrl.init();
  byId.get("dose-input").value = "750";
  await fire(byId.get("dose-input"), "input");
  byId.get("btn-bookmark").click();
  const Rep = require("../js/pk-report.js");
  const url = captured.bookmarkWrites[0];
  const dec = Rep.decodeScenarioHash(url.slice(url.indexOf("#")));
  assert.equal(dec.doseMg, 750);
  assert.equal(dec.drugId, ctrl.state.drugId);
});

test("a #pk= hash at boot restores dose and fixture selection", () => {
  const Rep = require("../js/pk-report.js");
  const hash = Rep.encodeScenarioHash(
    { doseMg: 1500, intervalH: 8, populations: { standard: true, missed: true, renal: false } },
    "vancomycin-iv"
  );
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc, { hash });
  ctrl.init();
  assert.equal(ctrl.state.doseMg, 1500);
  assert.equal(ctrl.state.intervalH, 8);
  assert.equal(ctrl.state.populations.missed, true);
  assert.equal(ctrl.state.populations.renal, false);
  assert.equal(byId.get("dose-input").value, "1500");
  // comparator now shows standard + pediatric? no: hash forced renal off, missed on,
  // pediatric untouched (default true) -> standard, pediatric, missed
  const labels = byId.get("comparator-body").children.map((tr) => tr.children[0].textContent);
  assert.ok(labels.some((l) => /Missed/i.test(l)), JSON.stringify(labels));
  assert.ok(!labels.some((l) => /Renal/i.test(l)));
});

test("a corrupt #pk= hash at boot leaves the default state intact", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc, { hash: "#pk=%%%bogus" });
  ctrl.init();
  assert.equal(ctrl.state.doseMg, 1000); // vancomycin default
  assert.ok(byId.get("comparator-body").children.length === 3);
});

test("Verify Pasted Report confirms an intact signed report", () => {
  const { doc, byId } = buildDom();
  const { ctrl, captured } = loadController(doc);
  ctrl.init();
  byId.get("btn-report-json").click();
  byId.get("verify-input").value = captured.downloads[0];
  byId.get("btn-verify-report").click();
  const txt = byId.get("verify-result").textContent;
  assert.ok(/INTEGRITY VERIFIED/.test(txt), txt);
});

test("Verify Pasted Report rejects a byte-flipped report", () => {
  const { doc, byId } = buildDom();
  const { ctrl, captured } = loadController(doc);
  ctrl.init();
  byId.get("btn-report-json").click();
  const edited = JSON.parse(captured.downloads[0]);
  edited.summary.peakConc = 777.7;
  byId.get("verify-input").value = JSON.stringify(edited);
  byId.get("btn-verify-report").click();
  const txt = byId.get("verify-result").textContent;
  assert.ok(/INTEGRITY FAILED/.test(txt), txt);
});

test("Verify Pasted Report rejects prose that is not JSON", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  byId.get("verify-input").value = "hello world";
  byId.get("btn-verify-report").click();
  assert.ok(/INTEGRITY FAILED/.test(byId.get("verify-result").textContent));
});

test("tamper demo shows a passing intact check and a caught mutation", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  byId.get("btn-tamper-demo").click();
  const txt = byId.get("verify-result").textContent;
  assert.ok(/intact verify: PASS/.test(txt), txt);
  assert.ok(/TAMPER DETECTED/.test(txt), txt);
  assert.ok(/Tamper demo passed/.test(txt), txt);
});

/* ------------------------------------------------------------------ */
/* Self-test runner panel                                                */
/* ------------------------------------------------------------------ */

test("self-test runner renders a full-pass count and one row per check", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  byId.get("btn-self-test").click();
  const Rep = require("../js/pk-report.js");
  const expected = Rep.runSelfTests().length;
  assert.equal(byId.get("selftest-count").textContent, `${expected}/${expected} checks pass`);
  assert.equal(byId.get("selftest-count").className, "selftest-count pass");
  const items = byId.get("selftest-list").children;
  assert.equal(items.length, expected);
  for (const li of items) {
    const mark = li.children[0];
    assert.equal(mark.textContent, "PASS");
    assert.ok(/selftest-mark pass/.test(mark.className));
  }
});

test("self-test list items are plain text nodes, never markup", () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  byId.get("btn-self-test").click();
  for (const li of byId.get("selftest-list").children) {
    for (const node of li.children) {
      assert.ok(!/</.test(node.textContent));
    }
  }
});

/* ------------------------------------------------------------------ */
/* Tabs still work with six panels                                       */
/* ------------------------------------------------------------------ */

test("six tabs keyboard-navigate to the last panel", () => {
  const { doc, tabs, panels } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  tabs[0].dispatchEvent({ type: "keydown", key: "End", preventDefault() {} });
  assert.equal(tabs[5].getAttribute("aria-selected"), "true");
  assert.ok(panels[5].classList.contains("is-active"));
});

test("chip toggles write straight into state.populations", async () => {
  const { doc, byId } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  const chip = byId.get("pop-hepatic");
  await fire(chip, "change", () => { chip.checked = true; });
  assert.equal(ctrl.state.populations.hepatic, true);
  await fire(chip, "change", () => { chip.checked = false; });
  assert.equal(ctrl.state.populations.hepatic, false);
});

test("a #pk= hash restores an enum field (sex) that numeric clamps would miss", () => {
  const Rep = require("../js/pk-report.js");
  const hash = Rep.encodeScenarioHash({ sex: "female" }, "vancomycin-iv");
  const { doc } = buildDom();
  const { ctrl } = loadController(doc, { hash });
  ctrl.init();
  assert.equal(ctrl.state.sex, "female");
});

test("populations tab maps to the populations panel via aria-controls", () => {
  const { tabs, panels } = buildDom();
  const idx = TAB_IDS.indexOf("tab-populations");
  assert.equal(tabs[idx].getAttribute("aria-controls"), "panel-populations");
  assert.equal(panels[idx].id, "panel-populations");
});

test("renderCompareChart emits one curve path and one legend group per series", () => {
  const { doc } = buildDom();
  const svgCtx = { document: doc, Math, Number, Object, String };
  svgCtx.globalThis = svgCtx;
  vm.runInNewContext(read("js/ui-svg.js"), svgCtx);
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg");
  const pts = Array.from({ length: 40 }, (_, i) => ({ timeH: i, conc: 10 + Math.sin(i / 5) * 5 }));
  svgCtx.DoseKineticsSvg.renderCompareChart(svg, {
    series: [
      { id: "a", label: "Arm A", color: "#fff", dash: null, points: pts },
      { id: "b", label: "Arm B", color: "#f0f", dash: "4 3", points: pts.map((p) => ({ ...p, conc: p.conc * 0.8 })) }
    ],
    mecMgL: 5, mtcMgL: 20, events: []
  });
  assert.equal(svg.children.filter((c) => c.tagName === "PATH").length, 2);
  const dashed = svg.children.filter((c) => c.tagName === "PATH" && c.getAttribute("stroke-dasharray") === "4 3");
  assert.equal(dashed.length, 1);
  const allText = (node) => node.children.flatMap((c) => [c.textContent, ...allText(c)]);
  const labels = allText(svg);
  assert.ok(labels.includes("Arm A") && labels.includes("Arm B"));
});

test("clicking the reports tab activates only its panel", () => {
  const { doc, tabs, panels } = buildDom();
  const { ctrl } = loadController(doc);
  ctrl.init();
  tabs[5].click();
  assert.ok(panels[5].classList.contains("is-active"));
  assert.ok(!panels[0].classList.contains("is-active"));
});
