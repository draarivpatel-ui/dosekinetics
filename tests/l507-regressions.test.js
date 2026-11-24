"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const Engine = require("../js/pk-engine.js");

test("L507: 1-compartment AUC uses the shortened final grid segment width", () => {
  const dose = 100;
  const vdL = 40;
  const kePerH = 0.1;
  const horizonH = 10.05;
  const sim = Engine.simulate1Compartment({
    vdL, kePerH, route: "bolus", doseMg: dose, intervalH: 12,
    events: [{ timeH: 0, doseMg: dose }], horizonH, dtH: 1
  });
  const exact = (dose / (kePerH * vdL)) * (1 - Math.exp(-kePerH * horizonH));
  assert.ok(Math.abs(sim.summary.aucTotal - exact) / exact < 0.01,
    `aucTotal ${sim.summary.aucTotal} should be within 1% of exact ${exact}`);
});

test("L507: 2-compartment infusion input turns off at the infusion end inside a coarse step", () => {
  const shared = {
    v1L: 20, k10PerH: 0.5, k12PerH: 0.02, k21PerH: 0.03,
    route: "infusion", infusionDurationH: 0.5, doseMg: 100,
    intervalH: 12, numDoses: 1, horizonH: 1, dtH: 1
  };
  const coarse = Engine.simulate2Compartment(shared);
  const reference = Engine.simulate2Compartment({ ...shared, dtH: 0.01, horizonH: 1 });
  assert.ok(Math.abs(coarse.peakCentralConc - reference.peakCentralConc) / reference.peakCentralConc < 0.03,
    `coarse-step peak ${coarse.peakCentralConc} should track reference ${reference.peakCentralConc}`);
});
