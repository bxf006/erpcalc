(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.PumpCalculator = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const STANDARD = "EN 14825:2022 / EN 14511-3:2018";
  const OPERATIONS = Object.freeze({ heating: { label: "制热", capacityLabel: "制热量", ratioLabel: "COP" }, cooling: { label: "制冷", capacityLabel: "制冷量", ratioLabel: "EER" } });
  const FLOW_FACTORS = Object.freeze({ "m3/h": 1 / 3600, "L/min": 1 / 60000, "L/s": 0.001, "m3/s": 1 });
  const PRESSURE_FACTORS = Object.freeze({ kPa: 1000, Pa: 1, bar: 100000 });
  const POWER_FACTORS = Object.freeze({ kW: 1, W: 0.001 });
  const MODES = Object.freeze({ external: "非内置泵", integrated: "内置泵 · 有机外余压", assist: "内置泵 · 无可用余压 / 需辅助泵", none: "不作水泵修正" });
  class InputError extends Error {
    constructor(field, message) { super(message); this.name = "InputError"; this.field = field; }
  }
  function number(value, field, label, minimum = -Infinity, exclusive = false) {
    if (value === null || value === undefined || typeof value === "boolean" || (typeof value === "string" && !value.trim())) throw new InputError(field, "请填写" + label + "。");
    if (!["number", "string"].includes(typeof value)) throw new InputError(field, label + "必须为数值。");
    const result = Number(value);
    if (!Number.isFinite(result) || (exclusive ? result <= minimum : result < minimum)) throw new InputError(field, label + (minimum === 0 ? (exclusive ? "必须大于 0。" : "不能为负数。") : "数值无效。"));
    return result;
  }
  function convert(value, unit, factors, field, label) {
    if (!Object.hasOwn(factors, unit)) throw new InputError(field, label + "单位无效。");
    const result = number(value, field, label, 0, true) * factors[unit];
    if (!Number.isFinite(result) || result <= 0) throw new InputError(field, label + "超出可计算范围。");
    return result;
  }
  function flowM3s(value, unit, field = "flow") { return convert(value, unit, FLOW_FACTORS, field, "体积流量"); }
  // EN 14511-3:2018, Annex G.3.1. Preserve the specified constants.
  // expm1 avoids cancellation for very small hydraulic powers.
  function glandlessEfficiency(hydraulicW) {
    return (0.35844 / (1.7 + 17 * (-Math.expm1(-0.3 * hydraulicW) / hydraulicW))) * (0.49 / 0.23);
  }
  function dryEfficiency(hydraulicW) {
    return hydraulicW <= 500 ? 0.0721 * hydraulicW ** 0.3183 : 0.092 * Math.log(hydraulicW) - 0.0403;
  }
  function calculatePump(input, prefix = "load") {
    const field = (name) => prefix + "_" + name;
    const heatRequired = prefix !== "source";
    if (!input || !Object.hasOwn(MODES, input.mode)) throw new InputError(field("mode"), "请选择水泵配置。");
    const common = { mode: input.mode, modeLabel: MODES[input.mode] };
    if (input.mode === "none") return { ...common, flowM3s: null, pressurePa: null, hydraulicW: 0, type: null, efficiency: null, efficiencyMethod: null, motorEfficiency: null, powerCorrectionW: 0, heatCorrectionW: 0, powerClause: null, heatClause: null };
    const q = flowM3s(input.flow, input.flowUnit, field("flow"));
    if (!Object.hasOwn(PRESSURE_FACTORS, input.pressureUnit)) throw new InputError(field("pressureUnit"), "压差单位无效。");
    const dp = number(input.pressure, field("pressure"), "压差绝对值", 0) * PRESSURE_FACTORS[input.pressureUnit];
    const hyd = q * dp;
    if (!Number.isFinite(hyd) || !Number.isFinite(dp)) throw new InputError(field("pressure"), "流量或压差超出可计算范围。");
    if (input.mode === "integrated" && dp === 0) throw new InputError(field("pressure"), "内置泵无可用机外余压时，请选择「无可用余压 / 需辅助泵」，按机组净压降修正输入功率。");
    // For a non-integrated pump (and external assistance), classification is prescribed.
    const type = input.mode === "integrated" ? input.type : (hyd <= 300 ? "glandless" : "dry");
    if (!["glandless", "dry"].includes(type)) throw new InputError(field("type"), "请选择内置泵结构。");
    if (!["auto", "manual"].includes(input.efficiencyMethod)) throw new InputError(field("efficiencyMethod"), "请选择效率计算方式。");
    let eta = null, motor = type === "glandless" ? 1 : 0.88;
    if (type === "dry" && input.mode === "integrated" && heatRequired) {
      motor = number(input.motorEfficiency, field("motorEfficiency"), "内置干转子电机效率 IE", 0, true) / 100;
      if (motor > 1) throw new InputError(field("motorEfficiency"), "电机效率必须大于 0% 且不超过 100%。");
    }
    if (!heatRequired) motor = 1;
    if (hyd > 0) {
      eta = input.efficiencyMethod === "auto" ? (type === "glandless" ? glandlessEfficiency(hyd) : dryEfficiency(hyd)) : number(input.efficiency, field("efficiency"), "水泵总效率", 0, true) / 100;
      if (!Number.isFinite(eta) || eta <= 0 || eta > 1 || eta > motor) throw new InputError(field(input.efficiencyMethod === "manual" ? "efficiency" : "pressure"), "水泵总效率必须大于 0、不超过 100%，且不能高于电机效率；请检查数据。");
    }
    const electrical = hyd === 0 ? 0 : hyd / eta;
    const heat = hyd === 0 ? 0 : electrical * (motor - eta);
    const sign = input.mode === "integrated" ? -1 : 1;
    return {
      ...common, flowM3s: q, pressurePa: dp, hydraulicW: hyd, type,
      efficiency: eta, efficiencyMethod: input.efficiencyMethod, motorEfficiency: heatRequired ? motor : null,
      powerCorrectionW: sign * electrical,
      heatCorrectionW: !heatRequired || input.mode === "assist" ? 0 : sign * heat,
      powerClause: input.mode === "integrated" ? "4.1.5.4.1 / 式 (10)" : "4.1.5.4.2 / 式 (11)",
      heatClause: input.mode === "assist" ? "无可用余压：制热量不修正" : (input.mode === "integrated" ? (type === "glandless" ? "4.1.4.4.3 / 式 (4)" : "4.1.4.4.4 / 式 (5)") : (type === "glandless" ? "4.1.4.4.5 / 式 (6)" : "4.1.4.4.5 / 式 (7)"))
    };
  }
  function capacityMeasurement(input, cooling = input.operation === "cooling") {
    const capacityLabel = cooling ? "制冷量" : "制热量";
    if (input.capacityMethod === "measured") {
      // The legacy field name is retained; capacityUnit now describes its entered value.
      const unit = input.capacityUnit === undefined ? "kW" : input.capacityUnit;
      return { measuredCapacityKw: convert(input.measuredCapacityKw ?? input.measuredHeatKw, unit, POWER_FACTORS, "measuredCapacityKw", "未修正实测" + capacityLabel), water: null };
    }
    if (input.capacityMethod !== "water") throw new InputError("capacityMethod", "请选择" + capacityLabel + "输入方式。");
    const q = flowM3s(input.waterFlow, input.waterFlowUnit, "waterFlow");
    const density = number(input.density, "density", "介质密度", 0, true);
    const cp = number(input.specificHeat, "specificHeat", "介质比热容", 0, true);
    const inlet = number(input.inletC, "inletC", "进水温度");
    const outlet = number(input.outletC, "outletC", "出水温度");
    const deltaTK = cooling ? inlet - outlet : outlet - inlet;
    if (deltaTK <= 0) throw new InputError("outletC", cooling ? "制冷工况出水温度必须低于进水温度。" : "制热工况出水温度必须高于进水温度。");
    const measuredCapacityKw = q * density * cp * deltaTK;
    if (!Number.isFinite(measuredCapacityKw) || measuredCapacityKw <= 0) throw new InputError("waterFlow", "水侧" + capacityLabel + "超出可计算范围。");
    return { measuredCapacityKw, water: { flowM3s: q, density, specificHeat: cp, inletC: inlet, outletC: outlet, deltaTK } };
  }
  function powerMeasurement(input) {
    if (!Object.hasOwn(POWER_FACTORS, input.powerUnit)) throw new InputError("powerUnit", "消耗功率单位无效。");
    return convert(input.measuredPower, input.powerUnit, POWER_FACTORS, "measuredPower", "未修正实测消耗功率");
  }
  function unitWarnings(input) {
    const warnings = [];
    const label = input.operation === "cooling" ? "制冷量" : "制热量";
    const kwText = (value) => value.toLocaleString("zh-CN", { maximumSignificantDigits: 15, useGrouping: false });
    // Validate independently, so an unfinished field does not suppress the other warning.
    try {
      const { measuredCapacityKw } = capacityMeasurement(input);
      if (measuredCapacityKw > 100) {
        const water = input.capacityMethod === "water";
        const entered = input.measuredCapacityKw ?? input.measuredHeatKw;
        const unit = input.capacityUnit === undefined ? "kW" : input.capacityUnit;
        warnings.push({ field: water ? "waterFlowUnit" : "capacityUnit", valueKw: measuredCapacityKw,
          message: water ? "水侧计算的" + label + "为 " + kwText(measuredCapacityKw) + " kW，超过 100 kW，请核对流量单位和进出水温。"
            : label + "输入 " + entered + " " + unit + "，折合 " + kwText(measuredCapacityKw) + " kW，超过 100 kW，请确认 kW/W 单位是否选错。" });
      }
    } catch (_) {}
    try {
      const measuredPowerKw = powerMeasurement(input);
      if (measuredPowerKw > 100) warnings.push({ field: "powerUnit", valueKw: measuredPowerKw,
        message: "输入功率 " + input.measuredPower + " " + input.powerUnit + "，折合 " + kwText(measuredPowerKw) + " kW，超过 100 kW，请确认 kW/W 单位是否选错。" });
    } catch (_) {}
    return warnings;
  }
  function calculate(input) {
    const operation = input?.operation === undefined ? "heating" : input.operation;
    if (!Object.hasOwn(OPERATIONS, operation)) throw new InputError("operation", "请选择制热或制冷模式。");
    const { label: operationLabel, capacityLabel, ratioLabel } = OPERATIONS[operation];
    const cooling = operation === "cooling";
    if (!input || !["measured", "water"].includes(input.capacityMethod)) throw new InputError("capacityMethod", "请选择" + capacityLabel + "输入方式。");
    const load = calculatePump(input.loadPump, "load");
    const source = input.sourceEnabled === true ? calculatePump(input.sourcePump, "source") : null;
    // Pump heat has opposite capacity effects in heating and cooling (4.1.4.4).
    load.capacityCorrectionW = (cooling ? -1 : 1) * load.heatCorrectionW;
    if (source) source.capacityCorrectionW = 0;
    const { measuredCapacityKw, water } = capacityMeasurement(input, cooling);
    if (water && load.flowM3s !== null && Math.abs(water.flowM3s - load.flowM3s) > 1e-9 * Math.max(water.flowM3s, load.flowM3s)) throw new InputError("load_flow", "水侧" + capacityLabel + "与负荷侧水泵修正应使用同一实测体积流量。");
    const measuredPowerKw = powerMeasurement(input);
    const capacityCorrectionKw = load.capacityCorrectionW / 1000;
    // Source/condenser-side pumps correct input power only; useful capacity is measured on the load side.
    const powerCorrectionKw = (load.powerCorrectionW + (source ? source.powerCorrectionW : 0)) / 1000;
    const capacityKw = measuredCapacityKw + capacityCorrectionKw;
    const powerKw = measuredPowerKw + powerCorrectionKw;
    if (capacityKw <= 0) throw new InputError("measuredCapacityKw", "修正后" + capacityLabel + "必须大于 0，请检查" + capacityLabel + "及压差。");
    if (powerKw <= 0) throw new InputError("measuredPower", "修正后消耗功率必须大于 0，请检查总功率是否包含内置泵，以及压差和单位。");
    const efficiencyRatio = capacityKw / powerKw;
    const rawRatio = measuredCapacityKw / measuredPowerKw;
    for (const value of [measuredCapacityKw, measuredPowerKw, capacityCorrectionKw, powerCorrectionKw, capacityKw, powerKw, efficiencyRatio, rawRatio]) if (!Number.isFinite(value)) throw new InputError("measuredPower", "输入超出可计算范围。");
    const magnitudeWarnings = unitWarnings(input);
    const warnings = magnitudeWarnings.map((warning) => warning.message);
    if (load.efficiencyMethod === "manual" || source?.efficiencyMethod === "manual") warnings.push("使用了手动总效率；结果按输入值计算，请核实其与 EN 14511-3:2018 附录 G 的一致性。");
    if (water) warnings.push("水侧" + capacityLabel + "采用输入密度和比热容；物性初始值为工程参考值，需按实际介质、浓度和平均水温确认。");
    if (load.mode === "none" || source?.mode === "none") warnings.push("已选择不修正的回路，请确认适用原因（例如专为有压配水网络设计），并填写工况备注。");
    return { standard: STANDARD, operation, operationLabel, capacityLabel, ratioLabel, measuredCapacityKw, measuredPowerKw, rawRatio, water, load, source, capacityCorrectionKw, powerCorrectionKw, capacityKw, powerKw, efficiencyRatio, warnings, unitWarnings: magnitudeWarnings,
      // Preserve the v1 heating API; cooling exposes EER instead of COP.
      ...(cooling ? { eer: efficiencyRatio, rawEer: rawRatio } : { measuredHeatKw: measuredCapacityKw, rawCop: rawRatio, heatCorrectionKw: capacityCorrectionKw, heatKw: capacityKw, cop: efficiencyRatio }) };
  }
  function csvCell(value) {
    let s = value === null || value === undefined ? "" : String(value);
    if (typeof value === "string" && /^[\s]*[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function exportCsv(input, result) {
    const capacityLabel = result.capacityLabel;
    const rows = [["项目", "数值", "单位 / 说明"], ["计算依据", STANDARD, "单工况水泵修正"], ["运行模式", result.operationLabel, ""], ["工况名称", input.caseName || "未命名工况", ""], ["备注", input.notes || "", ""], ["原始输入", JSON.stringify({ ...input, operation: result.operation }), "JSON / 完整精度"], ["未修正" + capacityLabel, result.measuredCapacityKw, "kW"], ["未修正消耗功率", result.measuredPowerKw, "kW"], ["未修正比值", result.rawRatio, "kW/kW"], [capacityLabel + "修正合计", result.capacityCorrectionKw, "kW / 带方向"], ["功率修正合计", result.powerCorrectionKw, "kW / 带方向"], ["修正后" + capacityLabel, result.capacityKw, "kW"], ["修正后消耗功率", result.powerKw, "kW"], [result.ratioLabel, result.efficiencyRatio, "kW/kW"]];
    if (input.capacityMethod === "measured") rows.push(["实测" + capacityLabel + "录入值", input.measuredCapacityKw ?? input.measuredHeatKw, input.capacityUnit === undefined ? "kW" : input.capacityUnit]);
    rows.push(["实测消耗功率录入值", input.measuredPower, input.powerUnit]);
    for (const [label, p] of [["负荷侧", result.load], [result.operation === "cooling" ? "冷却侧" : "热源侧", result.source]]) {
      if (!p) continue;
      rows.push([label + "水泵配置", p.modeLabel, ""], [label + "流量", p.flowM3s, "m³/s"], [label + "压差绝对值", p.pressurePa, "Pa"], [label + "水力功率", p.hydraulicW, "W"], [label + "总效率", p.efficiency, "0–1"], [label + "效率方式", p.efficiencyMethod, ""], [label + "泵结构", p.type, "glandless=湿转子 / dry=干转子"], [label + "电机效率系数", p.motorEfficiency, "0–1"], [label + "功率修正", p.powerCorrectionW, "W / " + (p.powerClause || "不修正")]);
      if (label === "负荷侧") rows.push(["负荷侧" + capacityLabel + "修正", p.capacityCorrectionW, "W / " + (p.heatClause?.replace("制热量", capacityLabel) || "不修正")]);
    }
    result.warnings.forEach((w) => rows.push(["输入说明", w, ""]));
    return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
  }
  return Object.freeze({ STANDARD, OPERATIONS, MODES, InputError, flowM3s, glandlessEfficiency, dryEfficiency, calculatePump, calculate, unitWarnings, exportCsv });
});
