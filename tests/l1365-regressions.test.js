const test = require("node:test");
const assert = require("node:assert/strict");

const Engine = require("../js/pk-engine.js");
const Report = require("../js/pk-report.js");

function manualHash(payload) {
  const raw = Buffer.from(JSON.stringify(payload), "utf8").toString("base64")
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `#pk=${raw}`;
}

test("L1365: bolus peak is exact when the dose time falls between grid points", () => {
  const doseMg = 100;
  const vdL = 40;
  const kePerH = 0.1;
  const intervalH = 12.05;
  const numDoses = 8;
  const result = Engine.simulate1Compartment({
    vdL,
    kePerH,
    route: "bolus",
    doseMg,
    intervalH,
    numDoses,
    dtH: 0.1
  });
  const exact = (doseMg / vdL)
    * (1 - Math.exp(-numDoses * kePerH * intervalH))
    / (1 - Math.exp(-kePerH * intervalH));
  assert.ok(Math.abs(result.summary.lastIntervalPeak - exact) < 1e-9 * exact,
    `peak ${result.summary.lastIntervalPeak} vs exact ${exact}`);
});

test("L1365: infusion peak is exact when infusion end falls between grid points", () => {
  const doseMg = 600;
  const vdL = 40;
  const kePerH = 0.1;
  const intervalH = 12.05;
  const infusionDurationH = 1.17;
  const numDoses = 8;
  const result = Engine.simulate1Compartment({
    vdL,
    kePerH,
    route: "infusion",
    infusionDurationH,
    doseMg,
    intervalH,
    numDoses,
    dtH: 0.1
  });
  const firstEnd = (doseMg / infusionDurationH) / (kePerH * vdL)
    * (1 - Math.exp(-kePerH * infusionDurationH));
  const exact = firstEnd
    * (1 - Math.exp(-numDoses * kePerH * intervalH))
    / (1 - Math.exp(-kePerH * intervalH));
  assert.ok(Math.abs(result.summary.lastIntervalPeak - exact) < 1e-9 * exact,
    `peak ${result.summary.lastIntervalPeak} vs exact ${exact}`);
});

test("L1365: hostile bookmark windows are rejected fail-closed", () => {
  const badPayloads = [
    { v: 1, mecMgL: 50, mtcMgL: 1 },
    { v: 1, mecMgL: 10, mtcMgL: 10 },
    { v: 1, mecMgL: 10, mtcMgL: 10.4 },
    { v: 1, drug: "vancomycin-iv", mecMgL: 50 },
    { v: 1, drug: "vancomycin-iv", mtcMgL: 1 }
  ];
  for (const payload of badPayloads) {
    assert.equal(Report.decodeScenarioHash(manualHash(payload)), null, JSON.stringify(payload));
  }
});

test("L1365: bookmark population keys are limited to real fixture ids", () => {
  const decoded = Report.decodeScenarioHash(manualHash({
    v: 1,
    populations: { standard: true, constructor: true, prototype: true, renal: true }
  }));
  assert.deepEqual(decoded.populations, { standard: true, renal: true });
});
