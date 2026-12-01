(function () {
  "use strict";

  const engine = window.EN14825Calculator;
  const $ = (id) => document.getElementById(id);
  const contextIds = ["climate", "testPoint", "ambientC", "pdesignhKw", "targetC", "capacityControl", "minimumStepConfirmed", "waterMode", "fixedDeltaTK", "minimumFlowKgS", "specificHeatKJPerKgK"];
  const measurementIds = ["capacityKw", "inletC", "outletC"];
  const statusLabels = {
    "continue": "继续迭代",
    "converged": "温度已收敛",
    "not-required": "未超过 110%",
    "confirm-minimum": "待确认最小档位",
    "minimum-flow": "需调整至最小流量"
  };
  let config = null;
  let configSource = "";
  let records = [];
  let currentResult = null;
  let currentRecorded = false;
  let activeRound = 1;
  let demo = false;
  let configLoading = false;
  let history = null;

  function format(value, kind = "temperature") {
    if (value === null || value === undefined) return "—";
    const decimals = config ? config.display[kind + "Decimals"] : ({ temperature: 2, capacity: 3, ratio: 6 })[kind];
    const text = Number(value).toFixed(decimals);
    return /^-0(?:\.0+)?$/.test(text) ? text.slice(1) : text;
  }

  function toleranceText() {
    if (!config) return "—";
    return String(config.convergenceToleranceK);
  }

  function signed(value) {
    const text = format(value);
    return value > 0 && Number(text) !== 0 ? "+" + text : text;
  }

  function readContext() {
    const result = {};
    for (const id of contextIds) result[id] = id === "minimumStepConfirmed" ? $(id).checked : $(id).value;
    return { ...result, ...engine.calculateHeatingLoad(result) };
  }

  function syncTestPoint(changedId) {
    const climate = engine.CLIMATES[$("climate").value];
    for (const option of Array.from($("testPoint").options)) {
      option.disabled = option.value !== "custom" && !climate.points.includes(option.value);
    }
    if (changedId === "testPoint") {
      const point = $("testPoint").value;
      $("ambientC").value = climate.points.includes(point) ? engine.STANDARD_POINTS[point] : "";
    } else {
      const ambient = $("ambientC").value;
      $("testPoint").value = ambient === "" ? "custom" : climate.points.find((point) => engine.STANDARD_POINTS[point] === Number(ambient)) || "custom";
    }
  }

  function updateHeatingLoad() {
    const climate = engine.CLIMATES[$("climate").value];
    $("designTemperatureValue").textContent = (climate.designTemperatureC > 0 ? "+" : "") + climate.designTemperatureC + " °C";
    $("partLoadValue").textContent = "—";
    $("loadKw").textContent = "—";
    $("calculateButton").disabled = true;
    $("loadHint").textContent = "部分负荷能力 = Pdesignh × (环温 − 16) / (设计环温 − 16)";
    if ($("ambientC").value === "" || $("pdesignhKw").value === "") return;
    try {
      const load = engine.calculateHeatingLoad({ climate: $("climate").value, ambientC: $("ambientC").value, pdesignhKw: $("pdesignhKw").value });
      $("partLoadValue").textContent = (load.partLoadRatio * 100).toFixed(2) + "%";
      $("loadKw").textContent = format(load.loadKw, "capacity");
      $("calculateButton").disabled = !config || !load.heatingRequired;
      if (!load.heatingRequired) $("loadHint").textContent = "环温 ≥ 16°C，制热负荷为 0，无需修正。";
      else if (load.testPoint === "G") $("loadHint").textContent = "G 为寒冷气候附加工况，是否需测按 TOL 条件判定。";
      else if (load.partLoadRatio > 1) $("loadHint").textContent = "环温低于设计环温，负荷率按公式计算，可超过 100%。";
    } catch (error) {
      $("loadHint").textContent = error.message;
    }
  }

  function readMeasurement() {
    return Object.fromEntries(measurementIds.map((id) => [id, $(id).value]));
  }

  function updateMode() {
    const variable = $("waterMode").value === "fixed-delta";
    $("variableFlowFields").hidden = !variable;
    $("minimumStepLabel").hidden = $("capacityControl").value === "fixed";
    $("waterModeHint").textContent = variable
      ? "复测保持规定温差，触及最小流量时转固定流量。"
      : "复测时保持原水流量。";
  }

  function updateLock() {
    const locked = records.length > 0;
    $("contextFields").disabled = locked;
    $("conditionLock").textContent = locked ? "已锁定" : "可编辑";
    $("lockedHint").hidden = !locked;
    $("exportCsv").disabled = !locked;
    $("printReport").disabled = !locked;
    $("roundBadge").textContent = "第 " + activeRound + " 轮";
  }

  function clearError() {
    $("errorNotice").hidden = true;
    for (const id of [...contextIds, ...measurementIds]) $(id).removeAttribute("aria-invalid");
  }

  function showError(error) {
    $("errorNotice").textContent = error.message || String(error);
    $("errorNotice").hidden = false;
    if (error.field && $(error.field) && !$(error.field).disabled) {
      $(error.field).setAttribute("aria-invalid", "true");
      $(error.field).focus();
    }
  }

  function clearResult() {
    currentResult = null;
    currentRecorded = false;
    $("emptyResult").hidden = false;
    $("resultContent").hidden = true;
    $("resultStatus").textContent = "待计算";
    $("resultStatus").className = "status-badge neutral";
    $("resultCard").classList.remove("is-converged");
    $("nextRound").hidden = true;
    clearError();
  }

  function resetCase(keepDefaults = true) {
    records = [];
    activeRound = 1;
    demo = false;
    $("testForm").reset();
    if (keepDefaults && config) {
      $("waterMode").value = config.defaults.waterMode;
      $("fixedDeltaTK").value = config.defaults.fixedDeltaTK;
      $("specificHeatKJPerKgK").value = config.defaults.specificHeatKJPerKgK;
    }
    $("demoNotice").hidden = true;
    $("nextSettings").hidden = true;
    clearResult();
    updateMode();
    syncTestPoint("reset");
    updateHeatingLoad();
    updateLock();
    renderHistory();
  }

  function confirmReset(message) {
    const hasDraft = records.length > 0 || [...measurementIds, "ambientC", "pdesignhKw", "targetC"].some((id) => $(id).value !== "");
    return !hasDraft || window.confirm(message);
  }

  function showConfigNotice(message, error = false) {
    $("configNotice").replaceChildren(document.createTextNode(message));
    $("configNotice").hidden = false;
    $("configNotice").classList.toggle("error-notice", error);
    if ((!config && location.protocol === "file:") || (error && location.protocol !== "file:")) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button secondary small";
      button.textContent = location.protocol === "file:" ? "选择 config.json" : "重试";
      button.addEventListener("click", () => location.protocol === "file:" ? $("configFile").click() : loadConfig());
      $("configNotice").appendChild(button);
    }
  }

  function setConfig(candidate, source, restoring = false) {
    const validated = engine.validateConfig(candidate);
    if (!restoring && config && !confirmReset("切换配置将清空当前工况和试验记录，请先导出。是否继续？")) return false;
    if (history && !restoring && config) history.clearCurrent();
    config = validated;
    configSource = source;
    resetCase();
    $("configChipText").textContent = "ε " + toleranceText() + " K";
    $("openConfig").classList.add("ready");
    $("toleranceValue").textContent = "收敛偏差 ε = " + toleranceText() + " K";
    $("dialogTolerance").textContent = toleranceText() + " K（项目配置值）";
    $("configSource").textContent = source;
    updateHeatingLoad();
    $("loadExample").disabled = false;
    $("configNotice").hidden = true;
    $("configMessage").textContent = "已加载配置，收敛允许偏差为 " + toleranceText() + " K。";
    return true;
  }

  async function loadConfig() {
    if (configLoading) return;
    if (location.protocol === "file:") {
      showConfigNotice("本地打开请导入同目录 config.json；部署到 GitHub Pages 后自动加载。");
      $("configMessage").textContent = "请点击「选择配置文件」读取本地 config.json。";
      return;
    }
    configLoading = true;
    $("reloadConfig").disabled = true;
    try {
      const configUrl = new URL("./config.json", document.baseURI);
      configUrl.searchParams.set("v", Date.now().toString());
      const response = await fetch(configUrl, { cache: "no-store" });
      if (!response.ok) throw new Error("读取 config.json 失败（HTTP " + response.status + "）。");
      setConfig(await response.json(), "自动加载：config.json");
    } catch (error) {
      const suffix = config ? " 当前仍使用已加载配置：ε = " + toleranceText() + " K。" : " 请确认 config.json 与 index.html 已一同发布到网站目录，再点击重试。";
      showConfigNotice(error.message + suffix, true);
      $("configMessage").textContent = error.message + suffix;
    } finally {
      configLoading = false;
      $("reloadConfig").disabled = false;
    }
  }

  function renderResult(result, measurement, context, recorded) {
    currentResult = result;
    $("emptyResult").hidden = true;
    $("resultContent").hidden = false;
    $("resultStatus").className = "status-badge " + result.status;
    $("resultStatus").textContent = statusLabels[result.status];
    $("resultCard").classList.toggle("is-converged", result.status === "converged");
    $("coverageValue").textContent = (result.coverageRatio * 100).toFixed(2) + "%";
    $("crValue").textContent = format(result.cr, "ratio");
    $("averageValue").textContent = result.eligible ? format(result.averageC) + " °C" : "不适用";
    $("errorValue").textContent = result.eligible ? signed(result.errorK) + " K" : "不适用";
    $("secondaryResultLabel").textContent = "目标平均出水温度";
    $("secondaryResultValue").textContent = format(Number(context.targetC)) + " °C";
    $("primaryResultUnit").textContent = "°C";

    if (result.status === "converged") {
      $("primaryResultLabel").textContent = "最终采用的实测出水温度";
      $("primaryResultValue").textContent = format(result.finalOutletC);
      $("primaryResultHint").textContent = "本轮温度偏差已满足配置要求，可结束温度迭代。";
      $("secondaryResultLabel").textContent = "平均出水温度 / 目标";
      $("secondaryResultValue").textContent = format(result.averageC) + " / " + format(Number(context.targetC)) + " °C";
    } else if (result.status === "continue") {
      $("primaryResultLabel").textContent = "下一轮建议出水温度";
      $("primaryResultValue").textContent = format(result.nextOutletC);
      $("primaryResultHint").textContent = "本轮实测 " + format(Number(measurement.outletC)) + " °C，修正量 " + signed(result.errorK) + " K。";
      if (result.nextInletC !== null) {
        $("secondaryResultLabel").textContent = "下一轮建议进水温度";
        $("secondaryResultValue").textContent = format(result.nextInletC) + " °C";
      }
    } else {
      $("primaryResultLabel").textContent = result.status === "not-required" ? "本轮实测出水温度" : "待补充试验条件";
      $("primaryResultValue").textContent = result.status === "not-required" ? format(Number(measurement.outletC)) : "—";
      $("primaryResultHint").textContent = result.status === "not-required" ? "当前能力未超过目标负荷 110%，本工具不执行启停水温修正。" : "确认条件后再进行温度迭代。";
    }

    const substitution = "公式（38）：" + format(Number(measurement.inletC)) + " + (" + format(Number(measurement.outletC)) + " − " + format(Number(measurement.inletC)) + ") × " + format(result.cr, "ratio") + " = " + format(result.averageC) + " °C。";
    let explanation = substitution + " |e| = " + format(result.absoluteErrorK) + " K，允许偏差 ε = " + toleranceText() + " K。";
    if (result.status === "converged") explanation += " 判定使用未舍入的数值；最终结果采用本轮实测水温。";
    if (result.status === "continue") explanation += context.waterMode === "fixed-flow" ? " 保持原水流量，在建议出水温度下复测能力和进出水温。" : " 保持规定温差 " + context.fixedDeltaTK + " K，在建议水温下重新测试。";
    if (result.status === "confirm-minimum") explanation = "能力已超过目标负荷 110%。请先确认已使用最小调节档位，再勾选确认框。本次暂不记录。";
    if (result.status === "minimum-flow") explanation = "按本轮能力与规定温差估算的流量低于制造商最小流量。下一轮先固定在制造商最小流量重新测试，再用新的实测数据计算。";
    if (result.status === "not-required") explanation = "本轮实测能力未超过目标负荷的 110%，当前流程不采用公式（38）进行启停水温修正，平均水温与偏差栏不作判定。";
    if (result.capacityRatioRaw > 1) explanation += " 目标负荷高于机组能力，CR 按标准取 1；请另行评估负荷缺口。";
    $("resultExplanation").textContent = explanation;

    $("flowResult").hidden = true;
    if (context.waterMode === "fixed-delta") {
      $("flowResult").hidden = false;
      let flowText = "本轮实测温差 " + format(result.measuredDeltaTK) + " K；规定温差 " + context.fixedDeltaTK + " K。";
      if (result.requiredFlowKgS !== null) {
        flowText += " 按规定温差估算质量流量 " + result.requiredFlowKgS.toFixed(4) + " kg/s，制造商最小流量 " + result.minimumFlowKgS.toFixed(4) + " kg/s。";
      } else flowText += " 未填写最小流量，本次未进行流量下限检查。";
      $("flowResult").textContent = flowText;
    }
    $("recordNotice").textContent = recorded ? "已记录 · 计算保留完整精度" : "尚未记录";
    $("nextRound").hidden = !["continue", "minimum-flow"].includes(result.status);
    $("nextRound").textContent = result.status === "minimum-flow" ? "切换最小流量并复测" : "下一轮";
  }

  function createRecord(context, measurement, result) {
    return {
      round: records.length + 1,
      timestamp: new Date().toISOString(),
      context: { ...context },
      measurement: { ...measurement },
      result: { ...result },
      config: JSON.parse(JSON.stringify(config)),
      configSource,
      demo
    };
  }

  function calculateCurrent(event) {
    event.preventDefault();
    if (!config) return showError(new Error("请先加载 config.json。"));
    clearError();
    try {
      const context = readContext();
      const measurement = readMeasurement();
      const result = engine.calculate(context, measurement, config.convergenceToleranceK);
      if (result.canRecord && !currentRecorded) {
        records.push(createRecord(context, measurement, result));
        currentRecorded = true;
        activeRound = records.length;
        renderHistory();
        updateLock();
      }
      renderResult(result, measurement, context, currentRecorded);
      saveLocalHistory(context, measurement, result, activeRound, currentRecorded);
    } catch (error) {
      clearResult();
      showError(error);
    }
  }

  function textCell(row, value) {
    const cell = document.createElement("td");
    cell.textContent = value;
    row.appendChild(cell);
  }

  function modeLabel(context) {
    return context.waterMode === "fixed-flow" ? "固定水流量" : "固定温差 " + context.fixedDeltaTK + " K";
  }

  function renderHistory() {
    $("historyBody").replaceChildren();
    $("historyCount").textContent = records.length + " 轮";
    if (!records.length) {
      const row = document.createElement("tr");
      row.className = "empty-row";
      const cell = document.createElement("td");
      cell.colSpan = 9;
      cell.textContent = "暂无记录";
      row.appendChild(cell);
      $("historyBody").appendChild(row);
      $("historyContext").textContent = "输入环温和 Pdesignh，自动计算目标负荷。";
      $("printSummary").textContent = "";
      return;
    }
    for (const record of records) {
      const row = document.createElement("tr");
      const m = record.measurement;
      const r = record.result;
      for (const value of [String(record.round).padStart(2, "0"), format(Number(m.capacityKw), "capacity"), format(Number(m.inletC)), format(Number(m.outletC)), format(r.cr, "ratio"), r.eligible ? format(r.averageC) : "—", r.eligible ? signed(r.errorK) : "—", format(r.nextOutletC)]) textCell(row, value);
      const cell = document.createElement("td");
      const badge = document.createElement("span");
      badge.className = "status-badge " + r.status;
      badge.textContent = statusLabels[r.status];
      badge.title = modeLabel(record.context);
      cell.appendChild(badge);
      row.appendChild(cell);
      $("historyBody").appendChild(row);
    }
    const first = records[0];
    const context = first.context;
    const loadContext = context.climateLabel + " · " + (context.testPoint === "custom" ? "自定义" : context.testPoint) + " · 环温 " + context.ambientC + " °C · Pdesignh " + context.pdesignhKw + " kW · 负荷率 " + (context.partLoadRatio * 100).toFixed(2) + "%";
    $("historyContext").textContent = loadContext + " · 目标负荷 " + format(context.loadKw, "capacity") + " kW · ε " + toleranceText() + " K";
    $("printSummary").textContent = "EN 14825:2022 · 公式（20）、（38） · Air-to-Water 制热" + (demo ? " · 附录 E.3 示例数据" : "") + "\n" + loadContext + "\n目标负荷：" + context.loadKw + " kW    目标平均出水温度：" + context.targetC + " °C    收敛允许偏差：" + toleranceText() + " K（项目配置值）\n容量控制：" + (context.capacityControl === "fixed" ? "定容量" : context.minimumStepConfirmed ? "变频 / 分级，已确认最小档位" : "变频 / 分级，最小档位未确认") + "    配置来源：" + configSource + "    记录轮数：" + records.length;
  }

  function startNextRound() {
    if (!currentResult || !["continue", "minimum-flow"].includes(currentResult.status) || !records.length) return;
    const result = currentResult;
    let text;
    if (result.status === "minimum-flow") {
      $("waterMode").value = "fixed-flow";
      updateMode();
      text = "下一轮固定质量流量：" + result.minimumFlowKgS.toFixed(4) + " kg/s。请先在最小流量下完成测试，再录入新的实测能力和进出水温。";
    } else {
      text = "下一轮设定建议：出水 " + format(result.nextOutletC) + " °C";
      if (result.nextInletC !== null) text += "，进水 " + format(result.nextInletC) + " °C，保持规定温差。";
      else text += "，保持原水流量，进水温度以重新测试的实测值为准。";
    }
    $("nextSettings").textContent = text;
    $("nextSettings").hidden = false;
    for (const id of measurementIds) $(id).value = "";
    clearResult();
    activeRound = records.length + 1;
    updateLock();
    $("capacityKw").focus();
    $("measurementTitle").scrollIntoView({ behavior: "smooth", block: "center" });
  }

  function loadExample() {
    if (!config || !confirmReset("载入标准示例将清空当前工况和记录，请先导出。是否继续？")) return;
    resetCase();
    demo = true;
    $("demoNotice").hidden = false;
    $("climate").value = "average";
    $("ambientC").value = "12";
    $("pdesignhKw").value = "40.3";
    syncTestPoint("example");
    updateHeatingLoad();
    $("targetC").value = "30";
    $("capacityControl").value = "fixed";
    $("minimumStepConfirmed").checked = false;
    $("waterMode").value = "fixed-delta";
    $("fixedDeltaTK").value = "8";
    $("minimumFlowKgS").value = "";
    updateMode();
    const context = readContext();
    for (const measurement of [
      { capacityKw: "58", inletC: "22", outletC: "30" },
      { capacityKw: "54", inletC: "29.14", outletC: "37.14" }
    ]) {
      const result = engine.calculate(context, measurement, config.convergenceToleranceK);
      records.push(createRecord(context, measurement, result));
      saveLocalHistory(context, measurement, result, records.length, true);
    }
    const last = records[records.length - 1];
    for (const id of measurementIds) $(id).value = last.measurement[id];
    activeRound = records.length;
    currentRecorded = true;
    updateLock();
    renderHistory();
    renderResult(last.result, last.measurement, last.context, true);
  }

  function exportCsv() {
    if (!records.length) return;
    const first = records[0];
    const rows = [
      ["报告", "EN 14825:2022 公式（38）制热出水温度修正"],
      ["数据类型", demo ? "附录 E.3 示例数据" : "用户录入实测数据"],
      ["收敛允许偏差(K)", config.convergenceToleranceK],
      ["偏差来源", "config.json 项目配置值"],
      ["配置来源", configSource],
      ["气候", first.context.climateLabel],
      ["工况点", first.context.testPoint === "custom" ? "自定义" : first.context.testPoint],
      ["环温(°C)", first.context.ambientC],
      ["设计环温(°C)", first.context.designTemperatureC],
      ["Pdesignh(kW)", first.context.pdesignhKw],
      ["负荷率", first.context.partLoadRatio],
      ["目标部分负荷能力(kW)", first.context.loadKw],
      ["目标平均出水温度(°C)", first.context.targetC],
      ["容量控制", first.context.capacityControl === "fixed" ? "定容量" : first.context.minimumStepConfirmed ? "变频/分级最小档位" : "变频/分级，最小档位未确认"],
      ["说明", "导出数值保留计算精度。温度已收敛时采用本轮实测出水温度。"],
      [],
      ["轮次", "记录时间(ISO 8601)", "水流量方式", "规定温差(K)", "制造商最小流量(kg/s)", "介质比热(kJ/(kg·K))", "实测制热能力(kW)", "实测进水温度(°C)", "实测出水温度(°C)", "能力占目标比例", "容量比CR", "平均出水温度(°C)", "目标偏差e(K)", "允许偏差(K)", "下一轮建议出水温度(°C)", "下一轮建议进水温度(°C)", "最终采用实测出水温度(°C)", "按规定温差估算流量(kg/s)", "判定"]
    ];
    for (const { round, timestamp, context: c, measurement: m, result: r } of records) {
      rows.push([round, timestamp, modeLabel(c), c.waterMode === "fixed-delta" ? c.fixedDeltaTK : "", c.waterMode === "fixed-delta" ? c.minimumFlowKgS : "", c.waterMode === "fixed-delta" && c.minimumFlowKgS !== "" ? c.specificHeatKJPerKgK : "", m.capacityKw, m.inletC, m.outletC, r.coverageRatio, r.cr, r.eligible ? r.averageC : "", r.eligible ? r.errorK : "", r.toleranceK, r.nextOutletC, r.nextInletC, r.finalOutletC, r.requiredFlowKgS, statusLabels[r.status]]);
    }
    const quote = (value) => '"' + String(value === null || value === undefined ? "" : value).replace(/"/g, '""') + '"';
    const csv = "\uFEFF" + rows.map((row) => row.map(quote).join(",")).join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.download = "EN14825-制热温度修正-" + new Date().toISOString().replace(/[:.]/g, "-") + ".csv";
    document.body.appendChild(link);
    link.click();
    const url = link.href;
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  $("testForm").addEventListener("submit", calculateCurrent);
  for (const id of [...contextIds, ...measurementIds]) $(id).addEventListener("input", () => {
    const editingRecordedMeasurement = currentRecorded;
    if (["climate", "testPoint", "ambientC"].includes(id)) syncTestPoint(id);
    if (["climate", "testPoint", "ambientC", "pdesignhKw"].includes(id)) updateHeatingLoad();
    if (["waterMode", "capacityControl"].includes(id)) updateMode();
    clearResult();
    // Editing a recorded measurement begins a new round; earlier records remain immutable.
    if (records.length && measurementIds.includes(id)) {
      activeRound = records.length + 1;
      if (editingRecordedMeasurement) $("nextSettings").hidden = true;
      updateLock();
    }
  });
  $("nextRound").addEventListener("click", startNextRound);
  $("loadExample").addEventListener("click", loadExample);
  $("newCase").addEventListener("click", () => {
    if (!confirmReset("新建工况将清空当前工况和试验记录，请先导出。是否继续？")) return;
    resetCase();
    if (history) history.clearCurrent();
    $("ambientC").focus();
  });
  $("exportCsv").addEventListener("click", exportCsv);
  $("printReport").addEventListener("click", () => {
    if (records.length) {
      renderHistory();
      window.print();
    }
  });
  $("openConfig").addEventListener("click", () => $("configDialog").showModal());
  $("closeConfig").addEventListener("click", () => $("configDialog").close());
  $("configDialog").addEventListener("click", (event) => {
    if (event.target !== $("configDialog")) return;
    const rect = $("configDialog").getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) $("configDialog").close();
  });
  $("reloadConfig").addEventListener("click", loadConfig);
  $("chooseConfig").addEventListener("click", () => $("configFile").click());
  $("configFile").addEventListener("change", async () => {
    const file = $("configFile").files[0];
    if (!file) return;
    try {
      if (file.size > 65536) throw new Error("配置文件过大，请选择本项目的 config.json。");
      setConfig(JSON.parse(await file.text()), "手动选择：" + file.name);
    } catch (error) {
      $("configMessage").textContent = error.message;
      showConfigNotice("配置未加载：" + error.message + (config ? " 当前继续使用已加载配置。" : ""), true);
    } finally {
      $("configFile").value = "";
    }
  });
  if (location.protocol === "file:") {
    $("fileModeHelp").hidden = false;
    $("reloadConfig").hidden = true;
    $("chooseConfig").hidden = false;
  }
  updateMode();
  syncTestPoint("initial");
  updateHeatingLoad();
  const configReady = loadConfig();
  if (window.EN14825History) history = window.EN14825History.mount({
    scope: "temperature", host: "temperature-history", forms: ["testForm"], beforeRestore: configReady,
    restore(data) {
      const restoredConfig = engine.validateConfig(data.config);
      const result = engine.calculate(data.context, data.measurement, restoredConfig.convergenceToleranceK);
      const restoredRecords = data.records.map((row) => ({ ...row, result: engine.calculate(row.context, row.measurement, engine.validateConfig(row.config).convergenceToleranceK) }));
      setConfig(restoredConfig, "历史记录配置：" + String(data.configSource || "config.json").replace(/^历史记录配置：/, ""), true);
      for (const id of contextIds) {
        if (id === "minimumStepConfirmed") $(id).checked = data.context[id] === true;
        else $(id).value = data.context[id] ?? "";
      }
      for (const id of measurementIds) $(id).value = data.measurement[id];
      records = restoredRecords; activeRound = data.activeRound;
      currentRecorded = data.currentRecorded === true; demo = data.demo === true;
      $("demoNotice").hidden = !demo;
      syncTestPoint("history"); updateMode(); updateHeatingLoad(); updateLock(); renderHistory();
      renderResult(result, data.measurement, readContext(), currentRecorded);
    }
  });

  function saveLocalHistory(context, measurement, result, round, recorded) {
    if (!history) return;
    history.save({ context, measurement, result, records, config, configSource, demo, activeRound: round, currentRecorded: recorded }, {
      name: context.climateLabel + " · " + (context.testPoint === "custom" ? "自定义" : context.testPoint) + " · Pdesignh " + context.pdesignhKw + " kW",
      mode: "温度修正 · 第 " + round + " 轮",
      result: statusLabels[result.status] + " · 出水 " + format(result.status === "converged" ? result.finalOutletC : result.nextOutletC) + " °C"
    });
  }
})();
