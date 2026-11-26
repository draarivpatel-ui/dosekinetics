"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Engine = require("../js/pk-engine.js");
const App = require("../js/app.js");

test("L515: therapeutic-window percentages are time weighted, not sample-count weighted", () => {
  const ke = Math.LN2;
  const r = Engine.simulate1Compartment({
    vdL: 1, kePerH: ke, route: "bolus", doseMg: 100,
    intervalH: 2, numDoses: 1, horizonH: 1.05, dtH: 0.2,
    mecMgL: 50, events: [{ timeH: 0, doseMg: 100 }]
  });
  assert.ok(Math.abs(r.summary.timeInWindowPct - (1 / 1.05) * 100) < 1e-9,
    `expected exact duration weighting, got ${r.summary.timeInWindowPct}`);
  assert.ok(Math.abs(r.summary.timeInWindowPct + r.summary.toxicPct + r.summary.subTherapeuticPct - 100) < 1e-9);
});

test("L515: window crossings inside a segment split duration exactly", () => {
  const r = Engine.simulate1Compartment({
    vdL: 1, kePerH: Math.LN2, route: "bolus", doseMg: 100,
    intervalH: 4, numDoses: 1, horizonH: 2.005, dtH: 0.01,
    mecMgL: 25, mtcMgL: 75,
    events: [{ timeH: 0, doseMg: 100 }]
  });
  // C(t)=100*2^-t. It is toxic for t<log2(100/75), in window until t=2.
  const expected = (2 - Math.log2(100 / 75)) / 2.005 * 100;
  assert.ok(Math.abs(r.summary.timeInWindowPct - expected) < 0.02,
    `expected ${expected}, got ${r.summary.timeInWindowPct}`);
});

test("L515: therapeutic-window state helper keeps MTC above a raised MEC", () => {
  assert.equal(typeof App.clampTherapeuticWindow, "function");
  const out = App.clampTherapeuticWindow({ mecMgL: 45, mtcMgL: 40 });
  assert.equal(out.mecMgL, 45);
  assert.equal(out.mtcMgL, 45.5);
  const unchanged = App.clampTherapeuticWindow({ mecMgL: 10, mtcMgL: 40 });
  assert.equal(unchanged.mtcMgL, 40);
});

test("L515: touch targets and reduced motion are real CSS rules", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "styles.css"), "utf8");
  const tab = css.match(/\.tab\s*\{([\s\S]*?)\n\}/);
  const field = css.match(/\.field input\[type="number"\],\s*\n\.field select\s*\{([\s\S]*?)\n\}/);
  assert.ok(tab && /min-height:\s*44px/.test(tab[1]), "tab min-height missing");
  assert.ok(field && /min-height:\s*44px/.test(field[1]), "field min-height missing");
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
  assert.match(css, /--control-border:\s*#557493/);
  assert.match(css, /\.btn-primary\s*\{[\s\S]*?color:\s*#001716;/);
  const print = css.slice(css.indexOf('@media print'));
  assert.match(print, /html, body\s*\{[^}]*background:\s*#fff !important/);
  assert.match(print, /\.card, \.kpi-card, \.formula-item, \.selftest-list li, tr\s*\{[^}]*break-inside:\s*avoid/);
});

test("L515: therapeutic-window edge cases reject an impossible custom band", () => {
  const base = {
    vdL: 40, kePerH: 0.2, route: "oral", kaPerH: 1, doseMg: 100,
    intervalH: 12, numDoses: 2
  };
  assert.throws(() => Engine.simulate1Compartment({ ...base, mecMgL: Number.NaN }), /mecMgL/);
  assert.throws(() => Engine.simulate1Compartment({ ...base, mecMgL: 20, mtcMgL: 20 }), /greater/);
  assert.throws(() => Engine.simulate1Compartment({ ...base, mecMgL: -1 }), /mecMgL/);
});
