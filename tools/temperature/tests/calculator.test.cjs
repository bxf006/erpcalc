"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { calculate, validateConfig, calculateHeatingLoad, CLIMATES, STANDARD_POINTS } = require("../calculator.js");
const projectConfig = JSON.parse(fs.readFileSync(path.join(__dirname, "../config.json"), "utf8"));
const config = validateConfig(projectConfig);
const context = { loadKw: 6.2, targetC: 30, capacityControl: "variable", minimumStepConfirmed: true, waterMode: "fixed-delta", fixedDeltaTK: 8, minimumFlowKgS: "", specificHeatKJPerKgK: 4.186 };
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-10, actual + " != " + expected);

test("all standard climate/point load ratios agree with Table 8 to two decimal percent", () => {
  const reference = {
    average: { A: "88.46", B: "53.85", C: "34.62", D: "15.38" },
    warmer: { B: "100.00", C: "64.29", D: "28.57" },
    colder: { A: "60.53", B: "36.84", C: "23.68", D: "10.53", G: "81.58" }
  };
  for (const [climate, points] of Object.entries(reference)) {
    for (const [point, percentage] of Object.entries(points)) {
      const r = calculateHeatingLoad({ climate, ambientC: STANDARD_POINTS[point], pdesignhKw: 10 });
      assert.equal((r.partLoadRatio * 100).toFixed(2), percentage);
      assert.equal(r.testPoint, point);
      near(r.loadKw, 10 * (16 - STANDARD_POINTS[point]) / (16 - CLIMATES[climate].designTemperatureC));
    }
  }
});

test("custom ambient temperature and exact formula precision determine the target capacity", () => {
  const r = calculateHeatingLoad({ climate: "average", ambientC: 5.5, pdesignhKw: 12 });
  assert.equal(r.testPoint, "custom");
  near(r.loadKw, 12 * 10.5 / 26);
  const standard = calculateHeatingLoad({ climate: "average", ambientC: 2, pdesignhKw: 10 });
  assert.notEqual(standard.loadKw, 10 * 0.5385, "do not use the rounded percentage for calculation");
});

test("climate-specific availability and heating limits do not corrupt custom formulas", () => {
  assert.equal(calculateHeatingLoad({ climate: "warmer", ambientC: -7, pdesignhKw: 10 }).testPoint, "custom");
  assert.equal(calculateHeatingLoad({ climate: "average", ambientC: -15, pdesignhKw: 10 }).testPoint, "custom");
  assert.ok(calculateHeatingLoad({ climate: "average", ambientC: -15, pdesignhKw: 10 }).partLoadRatio > 1);
  for (const ambientC of [16, 20]) {
    const r = calculateHeatingLoad({ climate: "colder", ambientC, pdesignhKw: 10 });
    assert.equal(r.loadKw, 0);
    assert.equal(r.heatingRequired, false);
  }
  for (const input of [{ climate: "other", ambientC: 7, pdesignhKw: 10 }, { climate: "average", ambientC: "", pdesignhKw: 10 }, { climate: "average", ambientC: 7, pdesignhKw: 0 }]) {
    assert.throws(() => calculateHeatingLoad(input));
  }
});

test("correction uses the automatically derived load even if a stale manual load is supplied", () => {
  const c = { ...context, climate: "average", ambientC: 12, pdesignhKw: 40.3, loadKw: 999 };
  const r = calculate(c, { capacityKw: 58, inletC: 22, outletC: 30 }, 0.3);
  near(r.loadKw, 6.2);
  near(r.cr, 6.2 / 58);
  near(r.nextOutletC, 37.1448275862069);
  assert.throws(() => calculate({ ...c, ambientC: 16 }, { capacityKw: 58, inletC: 22, outletC: 30 }, 0.3));
});

test("default tolerance is read from config.json and is 0.3 K", () => {
  assert.equal(config.convergenceToleranceK, 0.3);
  assert.throws(() => validateConfig({ ...projectConfig, convergenceToleranceK: "0.3" }));
  assert.throws(() => validateConfig({ ...projectConfig, convergenceToleranceK: 0 }));
  assert.throws(() => validateConfig({ ...projectConfig, application: "cooling" }));
});

test("Annex E.3 first measurement: CR direction, average and next setpoints", () => {
  const r = calculate(context, { capacityKw: 58, inletC: 22, outletC: 30 }, config.convergenceToleranceK);
  near(r.cr, 6.2 / 58);
  near(r.averageC, 22.855172413793102);
  near(r.nextOutletC, 37.1448275862069);
  near(r.nextInletC, 29.1448275862069);
  assert.equal(r.status, "continue");
});

test("Annex E.3 second measurement: retain tested outlet, not an untested candidate", () => {
  const r = calculate(context, { capacityKw: 54, inletC: 29.14, outletC: 37.14 }, 0.3);
  near(r.averageC, 30.058518518518518);
  near(r.errorK, -0.05851851851851819);
  near(r.candidateOutletC, 37.08148148148148);
  assert.equal(r.status, "converged");
  assert.equal(r.finalOutletC, 37.14);
  assert.equal(r.nextOutletC, null);
});

test("strictly greater than 110%, including decimal equality", () => {
  for (const [load, capacity] of [[10, 11], [1, 1.1], [6.2, 6.82]]) {
    const r = calculate({ ...context, loadKw: load }, { capacityKw: capacity, inletC: 22, outletC: 30 }, 0.3);
    assert.equal(r.status, "not-required");
    assert.equal(r.nextOutletC, null);
  }
  assert.equal(calculate({ ...context, loadKw: 10 }, { capacityKw: 11.000001, inletC: 22, outletC: 30 }, 0.3).status, "continue");
});

test("variable-capacity correction requires the minimum capacity step confirmation", () => {
  const r = calculate({ ...context, minimumStepConfirmed: false }, { capacityKw: 58, inletC: 22, outletC: 30 }, 0.3);
  assert.equal(r.status, "confirm-minimum");
  assert.equal(r.canRecord, false);
  assert.equal(r.nextOutletC, null);
  assert.equal(calculate({ ...context, capacityControl: "fixed", minimumStepConfirmed: false }, { capacityKw: 58, inletC: 22, outletC: 30 }, 0.3).status, "continue");
});

test("fixed-flow example and negative corrections", () => {
  const c = { ...context, loadKw: 4, waterMode: "fixed-flow" };
  const first = calculate(c, { capacityKw: 6, inletC: 27, outletC: 30 }, 0.3);
  assert.equal(first.averageC, 29);
  assert.equal(first.nextOutletC, 31);
  assert.equal(first.nextInletC, null);
  const overshoot = calculate(c, { capacityKw: 6, inletC: 29, outletC: 32 }, 0.3);
  assert.equal(overshoot.errorK, -1);
  assert.equal(overshoot.nextOutletC, 31);
});

test("convergence is inclusive and does not use rounded display values", () => {
  const c = { ...context, loadKw: 4, waterMode: "fixed-flow", targetC: 29.3 };
  assert.equal(calculate(c, { capacityKw: 6, inletC: 27, outletC: 30 }, 0.3).status, "converged");
  assert.equal(calculate({ ...c, targetC: 29.300001 }, { capacityKw: 6, inletC: 27, outletC: 30 }, 0.3).status, "continue");
});

test("configured tolerance changes behavior without changing the algorithm", () => {
  const m = { capacityKw: 54, inletC: 29.14, outletC: 37.14 };
  assert.equal(calculate(context, m, 0.3).status, "converged");
  assert.equal(calculate(context, m, 0.01).status, "continue");
});

test("minimum flow switches to fixed flow before claiming convergence", () => {
  const r = calculate({ ...context, minimumFlowKgS: 2 }, { capacityKw: 54, inletC: 29.14, outletC: 37.14 }, 0.3);
  near(r.requiredFlowKgS, 54 / (4.186 * 8));
  assert.equal(r.temperatureConverged, true);
  assert.equal(r.status, "minimum-flow");
  assert.equal(r.nextWaterMode, "fixed-flow");
  assert.equal(r.finalOutletC, null);
});

test("capacity deficit caps CR at one and does not suggest cycling correction", () => {
  const r = calculate({ ...context, loadKw: 60 }, { capacityKw: 54, inletC: 22, outletC: 30 }, 0.3);
  assert.equal(r.cr, 1);
  assert.equal(r.averageC, 30);
  assert.equal(r.status, "not-required");
  assert.equal(r.nextOutletC, null);
});

test("reject invalid measurements, water modes and unavailable flow properties", () => {
  const valid = { capacityKw: 58, inletC: 22, outletC: 30 };
  for (const patch of [{ capacityKw: 0 }, { capacityKw: "" }, { capacityKw: Infinity }, { capacityKw: NaN }, { inletC: 31 }, { outletC: 22 }]) {
    assert.throws(() => calculate(context, { ...valid, ...patch }, 0.3));
  }
  for (const patch of [{ loadKw: 0 }, { targetC: "" }, { fixedDeltaTK: 0 }, { waterMode: "unknown" }, { minimumFlowKgS: 2, specificHeatKJPerKgK: 0 }]) {
    assert.throws(() => calculate({ ...context, ...patch }, valid, 0.3));
  }
});
