"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../calculator.js");
const close = (a, b, tolerance = 1e-10) => assert.ok(Math.abs(a - b) < tolerance * Math.max(1, Math.abs(b)), `${a} != ${b}`);
function pump(overrides = {}) { return { mode: "external", flow: 1.8, flowUnit: "m3/h", pressure: 30, pressureUnit: "kPa", efficiencyMethod: "auto", type: "glandless", ...overrides }; }
function input(overrides = {}) { return { capacityMethod: "measured", measuredHeatKw: 10, measuredPower: 2.5, powerUnit: "kW", loadPump: pump(), sourceEnabled: false, ...overrides }; }

test("manual efficiency reference: external wet pump adds 45 W heat and 60 W electrical power", () => {
  const r = C.calculate(input({ loadPump: pump({ efficiencyMethod: "manual", efficiency: 25 }) }));
  close(r.load.hydraulicW, 15); close(r.load.heatCorrectionW, 45); close(r.load.powerCorrectionW, 60);
  close(r.heatKw, 10.045); close(r.powerKw, 2.56); close(r.cop, 10.045 / 2.56);
  assert.equal(r.warnings.length, 1);
});
test("integrated wet pump subtracts independent heat and power corrections", () => {
  const r = C.calculate(input({ loadPump: pump({ mode: "integrated", efficiencyMethod: "manual", efficiency: 25 }) }));
  close(r.heatKw, 9.955); close(r.powerKw, 2.44); close(r.cop, 9.955 / 2.44);
});
test("integrated dry pump requires actual motor efficiency, uses (IE - eta)", () => {
  const p = pump({ mode: "integrated", type: "dry", efficiencyMethod: "manual", efficiency: 40, motorEfficiency: 90 });
  const r = C.calculate(input({ loadPump: p }));
  close(r.load.heatCorrectionW, -18.75); close(r.load.powerCorrectionW, -37.5);
  assert.throws(() => C.calculate(input({ loadPump: { ...p, motorEfficiency: "" } })), /请填写/);
  assert.throws(() => C.calculate(input({ loadPump: { ...p, motorEfficiency: 30 } })), /不能高于电机效率/);
});
test("Annex G wet efficiency constants and small-power stability", () => {
  const expected = (0.35844 * 15 / (1.7 * 15 + 17 * (1 - Math.exp(-0.3 * 15)))) * 0.49 / 0.23;
  close(C.calculatePump(pump()).efficiency, expected);
  close(C.glandlessEfficiency(1e-14), (0.35844 / 6.8) * (0.49 / 0.23));
});
test("non-integrated classification and efficiency change strictly above 300 W, dry formula above 500 W", () => {
  const at = (h) => C.calculatePump(pump({ flow: 3.6, pressure: h }));
  assert.equal(at(300).type, "glandless");
  assert.equal(at(300.0001).type, "dry");
  close(at(500).efficiency, 0.0721 * 500 ** 0.3183);
  close(at(500.0001).efficiency, 0.092 * Math.log(500.0001) - 0.0403);
  close(at(600).heatCorrectionW, (600 / at(600).efficiency) * (0.88 - at(600).efficiency));
});
test("integrated wet pump does not switch type above 300 W", () => {
  const p = C.calculatePump(pump({ mode: "integrated", type: "glandless", flow: 3.6, pressure: 600 }));
  assert.equal(p.type, "glandless"); close(p.efficiency, C.glandlessEfficiency(600));
});
test("unit equivalence m3/h, L/min, L/s, m3/s and kPa, Pa, bar, W and kW", () => {
  const base = C.calculate(input());
  for (const [flow, flowUnit] of [[1.8, "m3/h"], [30, "L/min"], [0.5, "L/s"], [0.0005, "m3/s"]]) {
    for (const [pressure, pressureUnit] of [[30, "kPa"], [30000, "Pa"], [0.3, "bar"]]) close(C.calculate(input({ measuredPower: 2500, powerUnit: "W", loadPump: pump({ flow, flowUnit, pressure, pressureUnit }) })).cop, base.cop);
  }
});
test("water-side heat balance uses density and specific heat in kJ, checks shared flow", () => {
  const i = input({ capacityMethod: "water", waterFlow: 30, waterFlowUnit: "L/min", density: 1000, specificHeat: 4.186, inletC: 30, outletC: 35 });
  const r = C.calculate(i); close(r.measuredHeatKw, 10.465);
  assert.throws(() => C.calculate({ ...i, loadPump: pump({ flow: 1.9 }) }), /同一实测体积流量/);
  assert.throws(() => C.calculate({ ...i, outletC: 30 }), /出水温度/);
  assert.throws(() => C.calculate({ ...i, specificHeat: "" }), /请填写/);
});
test("source-side pump only modifies effective electrical input", () => {
  const base = C.calculate(input());
  const r = C.calculate(input({ sourceEnabled: true, sourcePump: pump({ efficiencyMethod: "manual", efficiency: 25 }) }));
  close(r.heatKw, base.heatKw); close(r.powerKw, base.powerKw + 0.060);
  const integrated = C.calculate(input({ sourceEnabled: true, sourcePump: pump({ mode: "integrated", efficiencyMethod: "manual", efficiency: 25 }) }));
  close(integrated.heatKw, base.heatKw); close(integrated.powerKw, base.powerKw - 0.060);
  const sourceDry = C.calculate(input({ sourceEnabled: true, sourcePump: pump({ mode: "integrated", type: "dry", efficiencyMethod: "manual", efficiency: 25, motorEfficiency: "" }) }));
  close(sourceDry.heatKw, base.heatKw); close(sourceDry.powerKw, base.powerKw - 0.060);
  close(sourceDry.source.heatCorrectionW, 0); assert.equal(sourceDry.source.motorEfficiency, null);
});
test("integrated pump without external head uses assistance correction and zero heat correction", () => {
  const r = C.calculate(input({ loadPump: pump({ mode: "assist", efficiencyMethod: "manual", efficiency: 25 }) }));
  close(r.heatKw, 10); close(r.powerKw, 2.56);
  assert.throws(() => C.calculate(input({ loadPump: pump({ mode: "integrated", pressure: 0 }) })), /无可用机外余压/);
  const zero = C.calculate(input({ loadPump: pump({ mode: "assist", pressure: 0 }) }));
  close(zero.heatKw, 10); close(zero.powerKw, 2.5); assert.equal(zero.load.efficiency, null);
});
test("explicit no correction ignores irrelevant hidden pump parameters", () => {
  const r = C.calculate(input({ loadPump: { mode: "none" } }));
  close(r.heatKw, 10); close(r.powerKw, 2.5); close(r.cop, 4); assert.ok(r.warnings.length);
});
test("blank, negative, nonfinite inputs and invalid units fail instead of yielding a plausible COP", () => {
  for (const measuredPower of ["", "   ", -1, 0, Infinity, "abc", true, null, [], {}]) assert.throws(() => C.calculate(input({ measuredPower })), C.InputError);
  for (const flow of ["", " ", -1, 0, Infinity, NaN]) assert.throws(() => C.calculatePump(pump({ flow })), C.InputError);
  assert.throws(() => C.calculatePump(pump({ pressure: -30 })), /不能为负/);
  assert.throws(() => C.calculatePump(pump({ flowUnit: "kg/s" })), /单位无效/);
  assert.throws(() => C.calculatePump(pump({ mode: "__proto__" })), /请选择/);
  assert.throws(() => C.calculatePump(pump({ pressure: 1e308 })), /范围/);
});
test("nonpositive corrected output is rejected", () => {
  const p = pump({ mode: "integrated", efficiencyMethod: "manual", efficiency: 25 });
  assert.throws(() => C.calculate(input({ measuredPower: 0.05, loadPump: p })), /修正后消耗功率/);
  assert.throws(() => C.calculate(input({ measuredHeatKw: 0.01, loadPump: p })), /修正后制热量/);
});
test("CSV records full precision, source boundary, standard and spreadsheet-safe metadata", () => {
  const i = input({ caseName: '=HYPERLINK("https://example.com")', notes: "line1\nline2", sourceEnabled: true, sourcePump: pump() });
  const r = C.calculate(i), csv = C.exportCsv(i, r);
  assert.ok(csv.startsWith("\uFEFF")); assert.ok(csv.includes(String(r.cop)));
  assert.ok(csv.includes("EN 14511-3:2018")); assert.ok(csv.includes("原始输入"));
  assert.ok(csv.includes("'=")); assert.ok(csv.includes("热源侧功率修正"));
  assert.ok(!csv.includes("热源侧制热量修正"));
});

test("cooling external pump subtracts 45 W capacity while adding 60 W electrical power", () => {
  const r = C.calculate(input({ operation: "cooling", measuredCapacityKw: 10, loadPump: pump({ efficiencyMethod: "manual", efficiency: 25 }) }));
  close(r.capacityKw, 9.955); close(r.powerKw, 2.56); close(r.eer, 9.955 / 2.56);
  close(r.load.capacityCorrectionW, -45); assert.equal(r.ratioLabel, "EER");
  assert.equal(r.cop, undefined); assert.equal(r.heatKw, undefined);
});
test("cooling integrated wet and dry pumps increase capacity and reduce electrical power", () => {
  const wet = C.calculate(input({ operation: "cooling", loadPump: pump({ mode: "integrated", efficiencyMethod: "manual", efficiency: 25 }) }));
  close(wet.capacityKw, 10.045); close(wet.powerKw, 2.44); close(wet.eer, 10.045 / 2.44);
  const dry = C.calculate(input({ operation: "cooling", loadPump: pump({ mode: "integrated", type: "dry", efficiencyMethod: "manual", efficiency: 40, motorEfficiency: 90 }) }));
  close(dry.capacityCorrectionKw, 0.01875); close(dry.powerCorrectionKw, -0.0375);
});
test("cooling water balance uses inlet minus outlet; inverse or zero delta is rejected", () => {
  const i = input({ operation: "cooling", capacityMethod: "water", waterFlow: 1.8, waterFlowUnit: "m3/h", density: 1000, specificHeat: 4.186, inletC: 12, outletC: 7 });
  const r = C.calculate(i); close(r.measuredCapacityKw, 10.465); close(r.water.deltaTK, 5);
  assert.ok(r.capacityKw < r.measuredCapacityKw);
  for (const outletC of [12, 17]) assert.throws(() => C.calculate({ ...i, outletC }), /制冷工况出水温度必须低于进水温度/);
});
test("cooling condenser-side pump only changes power; assistance does not change capacity", () => {
  const base = C.calculate(input({ operation: "cooling" }));
  const r = C.calculate(input({ operation: "cooling", sourceEnabled: true, sourcePump: pump({ efficiencyMethod: "manual", efficiency: 25 }) }));
  close(r.capacityKw, base.capacityKw); close(r.powerKw, base.powerKw + 0.06); close(r.source.capacityCorrectionW, 0);
  const assist = C.calculate(input({ operation: "cooling", loadPump: pump({ mode: "assist", efficiencyMethod: "manual", efficiency: 25 }) }));
  close(assist.capacityKw, 10); close(assist.powerKw, 2.56);
});
test("cooling invalid corrected capacity and unknown operating modes are rejected", () => {
  assert.throws(() => C.calculate(input({ operation: "cooling", measuredCapacityKw: 0.01, loadPump: pump({ efficiencyMethod: "manual", efficiency: 25 }) })), /修正后制冷量必须大于 0/);
  for (const operation of ["", null, "bad", "__proto__", "constructor"]) assert.throws(() => C.calculate(input({ operation })), /请选择制热或制冷/);
});
test("cooling CSV identifies EER and condenser side; heating v1 input remains compatible", () => {
  const i = input({ operation: "cooling", sourceEnabled: true, sourcePump: pump() });
  const r = C.calculate(i), csv = C.exportCsv(i, r);
  assert.ok(csv.includes('"运行模式","制冷"')); assert.ok(csv.includes('"EER"')); assert.ok(!csv.includes('"COP"'));
  assert.ok(csv.includes("制冷量修正合计")); assert.ok(csv.includes("冷却侧功率修正"));
  assert.ok(!csv.includes("热源侧")); assert.ok(csv.includes(String(r.efficiencyRatio)));
  const legacy = C.calculate(input()); assert.equal(legacy.operation, "heating"); close(legacy.capacityKw, legacy.heatKw);
});
