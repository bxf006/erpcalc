(function (root, factory) {
  "use strict";
  const calculator = factory();
  if (typeof module === "object" && module.exports) module.exports = calculator;
  else root.EN14825Calculator = calculator;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";

  class InputError extends Error {
    constructor(field, message) {
      super(message);
      this.name = "InputError";
      this.field = field;
    }
  }

  function number(value, field, label, positive = false) {
    if (value === "" || value === null || value === undefined || typeof value === "boolean") {
      throw new InputError(field, "请填写" + label + "。");
    }
    const result = Number(value);
    if (!Number.isFinite(result) || (positive && result <= 0)) {
      throw new InputError(field, label + (positive ? "必须是大于 0 的有限数值。" : "必须是有限数值。"));
    }
    return result;
  }

  // Suppress binary floating point noise at equality boundaries only.
  function numericalSlack(...values) {
    return Number.EPSILON * 16 * Math.max(1, ...values.map(Math.abs));
  }

  const STANDARD_POINTS = Object.freeze({ A: -7, B: 2, C: 7, D: 12, G: -15 });
  const CLIMATES = Object.freeze({
    average: Object.freeze({ label: "平均气候", designTemperatureC: -10, points: Object.freeze(["A", "B", "C", "D"]) }),
    warmer: Object.freeze({ label: "温暖气候", designTemperatureC: 2, points: Object.freeze(["B", "C", "D"]) }),
    colder: Object.freeze({ label: "寒冷气候", designTemperatureC: -22, points: Object.freeze(["A", "B", "C", "D", "G"]) })
  });

  function calculateHeatingLoad(input) {
    const climate = Object.prototype.hasOwnProperty.call(CLIMATES, input.climate) ? CLIMATES[input.climate] : null;
    if (!climate) throw new InputError("climate", "请选择平均、温暖或寒冷气候。");
    const ambientC = number(input.ambientC, "ambientC", "环温");
    const pdesignhKw = number(input.pdesignhKw, "pdesignhKw", "Pdesignh", true);
    // Formula (20): preserve full precision, including loads above 100%.
    const partLoadRatio = Math.max(0, (ambientC - 16) / (climate.designTemperatureC - 16));
    const loadKw = pdesignhKw * partLoadRatio;
    if (!Number.isFinite(loadKw)) throw new InputError("pdesignhKw", "输入数值超出可计算范围。");
    const testPoint = climate.points.find((point) => STANDARD_POINTS[point] === ambientC) || "custom";
    return { climate: input.climate, climateLabel: climate.label, ambientC, pdesignhKw, designTemperatureC: climate.designTemperatureC, partLoadRatio, loadKw, testPoint, heatingRequired: partLoadRatio > 0 };
  }

  function validateConfig(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("配置必须是 JSON 对象。");
    if (input.schemaVersion !== 1) throw new Error("config.json 的 schemaVersion 必须为 1。");
    if (input.standard !== "EN 14825:2022" || input.application !== "air-to-water-heating") {
      throw new Error("配置仅支持 EN 14825:2022 的 Air-to-Water 制热应用。");
    }
    if (typeof input.convergenceToleranceK !== "number") throw new Error("convergenceToleranceK 必须是 JSON 数值。");
    const tolerance = number(input.convergenceToleranceK, "convergenceToleranceK", "收敛允许偏差", true);
    const display = {};
    for (const key of ["temperatureDecimals", "capacityDecimals", "ratioDecimals"]) {
      const value = input.display && input.display[key];
      if (!Number.isInteger(value) || value < 0 || value > 8) throw new Error("display." + key + " 必须是 0 至 8 的整数。");
      display[key] = value;
    }
    const defaults = input.defaults;
    if (!defaults || !["fixed-flow", "fixed-delta"].includes(defaults.waterMode)) throw new Error("defaults.waterMode 配置无效。");
    if (typeof defaults.fixedDeltaTK !== "number" || typeof defaults.specificHeatKJPerKgK !== "number") {
      throw new Error("默认温差和比热容必须是 JSON 数值。");
    }
    return {
      schemaVersion: 1,
      standard: input.standard,
      application: input.application,
      convergenceToleranceK: tolerance,
      display,
      defaults: {
        waterMode: defaults.waterMode,
        fixedDeltaTK: number(defaults.fixedDeltaTK, "fixedDeltaTK", "规定温差", true),
        specificHeatKJPerKgK: number(defaults.specificHeatKJPerKgK, "specificHeatKJPerKgK", "比热容", true)
      }
    };
  }

  function calculate(context, measurement, toleranceK) {
    const loadConditions = context.climate === undefined ? null : calculateHeatingLoad(context);
    if (loadConditions && !loadConditions.heatingRequired) throw new InputError("ambientC", "环温达到或超过 16°C，制热负荷为 0，无需进行本温度修正。");
    const load = number(loadConditions ? loadConditions.loadKw : context.loadKw, "loadKw", "目标部分负荷能力", true);
    const target = number(context.targetC, "targetC", "目标平均出水温度");
    const capacity = number(measurement.capacityKw, "capacityKw", "本轮实测制热能力", true);
    const inlet = number(measurement.inletC, "inletC", "本轮实测进水温度");
    const outlet = number(measurement.outletC, "outletC", "本轮实测出水温度");
    const tolerance = number(toleranceK, "convergenceToleranceK", "收敛允许偏差", true);
    if (outlet <= inlet) throw new InputError("outletC", "制热工况的实测出水温度应高于进水温度。");
    if (!["fixed", "variable"].includes(context.capacityControl)) throw new InputError("capacityControl", "请选择容量调节方式。");
    if (!["fixed-flow", "fixed-delta"].includes(context.waterMode)) throw new InputError("waterMode", "请选择水流量方式。");

    const variableFlow = context.waterMode === "fixed-delta";
    const delta = variableFlow ? number(context.fixedDeltaTK, "fixedDeltaTK", "规定温差", true) : null;
    const hasMinimum = variableFlow && context.minimumFlowKgS !== "" && context.minimumFlowKgS !== null && context.minimumFlowKgS !== undefined;
    const minimumFlow = hasMinimum ? number(context.minimumFlowKgS, "minimumFlowKgS", "制造商最小质量流量", true) : null;
    const cp = hasMinimum ? number(context.specificHeatKJPerKgK, "specificHeatKJPerKgK", "介质比热容", true) : null;
    const requiredFlowKgS = hasMinimum ? capacity / (cp * delta) : null;
    const requiresMinFlowSwitch = hasMinimum && minimumFlow - requiredFlowKgS > numericalSlack(minimumFlow, requiredFlowKgS);
    const ratioRaw = load / capacity;
    const cr = Math.min(1, ratioRaw);
    const coverage = capacity / load;
    const over110 = capacity - 1.1 * load > numericalSlack(capacity, 1.1 * load);
    const minimumConfirmed = context.capacityControl === "fixed" || context.minimumStepConfirmed === true;
    const eligible = over110 && minimumConfirmed;
    const average = inlet + (outlet - inlet) * cr;
    const error = target - average;
    const temperatureConverged = Math.abs(error) - tolerance <= numericalSlack(target, average, tolerance);
    let status;
    if (!over110) status = "not-required";
    else if (!minimumConfirmed) status = "confirm-minimum";
    else if (requiresMinFlowSwitch) status = "minimum-flow";
    else status = temperatureConverged ? "converged" : "continue";
    const candidateOutletC = eligible ? outlet + error : null;

    const result = {
      loadKw: load,
      loadConditions,
      coverageRatio: coverage,
      excessPercent: (coverage - 1) * 100,
      capacityRatioRaw: ratioRaw,
      cr,
      over110,
      eligible,
      averageC: average,
      errorK: error,
      absoluteErrorK: Math.abs(error),
      toleranceK: tolerance,
      temperatureConverged,
      status,
      candidateOutletC,
      nextOutletC: status === "continue" ? candidateOutletC : null,
      nextInletC: status === "continue" && variableFlow ? candidateOutletC - delta : null,
      finalOutletC: status === "converged" ? outlet : null,
      fixedDeltaTK: delta,
      measuredDeltaTK: outlet - inlet,
      minimumFlowKgS: minimumFlow,
      requiredFlowKgS,
      requiresMinFlowSwitch,
      nextWaterMode: requiresMinFlowSwitch ? "fixed-flow" : context.waterMode,
      canRecord: status !== "confirm-minimum"
    };
    for (const value of Object.values(result)) {
      if (typeof value === "number" && !Number.isFinite(value)) throw new InputError("capacityKw", "输入数值超出可计算范围，请检查数据。");
    }
    return result;
  }

  return Object.freeze({ InputError, CLIMATES, STANDARD_POINTS, calculateHeatingLoad, validateConfig, calculate });
});
