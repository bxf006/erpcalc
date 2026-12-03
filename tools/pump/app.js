(function () {
  "use strict";
  const engine = window.PumpCalculator;
  const $ = (id) => document.getElementById(id);
  const keys = ["mode", "flow", "flowUnit", "pressure", "pressureUnit", "type", "efficiencyMethod", "efficiency", "motorEfficiency"];
  const baseFields = ["caseName", "capacityMethod", "capacityUnit", "measuredCapacityKw", "measuredPower", "powerUnit", "waterFlow", "waterFlowUnit", "inletC", "outletC", "density", "specificHeat", "notes"];
  const pumps = {};
  let activeOperation = "heating";
  const drafts = { heating: null, cooling: null };
  let store;
  try { store = window.PumpStorage.createStore(window.indexedDB); }
  catch (_) { store = window.PumpStorage.createStore(null); }
  const storageStates = { heating: "empty", cooling: "empty" };
  const storageErrors = { heating: "", cooling: "" };
  const storageRevisions = { heating: 0, cooling: 0 };
  let storageQueue = Promise.resolve();
  let loading = true;
  let currentResult = null;
  let currentInput = null;
  let history = null;
  let dirty = false;
  let printStates = [];
  const format = (value, decimals = 4) => value === null || value === undefined ? "—" : value.toLocaleString("zh-CN", { minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: false });
  const signed = (value, decimals = 4) => (value > 0 ? "+" : value < 0 ? "−" : "") + format(Math.abs(value), decimals);
  const text = (id, value) => { $(id).textContent = value; };
  function element(tag, content, className) {
    const el = document.createElement(tag);
    if (content !== undefined) el.textContent = content;
    if (className) el.className = className;
    return el;
  }
  for (const prefix of ["load", "source"]) {
    const fragment = $("pumpTemplate").content.cloneNode(true);
    for (const el of fragment.querySelectorAll("[data-key]")) el.id = prefix + "_" + el.dataset.key;
    for (const el of fragment.querySelectorAll("[data-for]")) el.htmlFor = prefix + "_" + el.dataset.for;
    $(prefix + "Pump").appendChild(fragment);
    pumps[prefix] = {
      root: $(prefix + "Pump"),
      section: (name) => $(prefix + "Pump").querySelector('[data-section="' + name + '"]'),
      get: (name) => $(prefix + "_" + name)
    };
  }
  function readPump(prefix) { return Object.fromEntries(keys.map((key) => [key, pumps[prefix].get(key).value])); }
  function readInput() {
    const value = Object.fromEntries(baseFields.map((id) => [id, $(id).value]));
    return { ...value, operation: activeOperation, sourceEnabled: $("sourceEnabled").checked, loadPump: readPump("load"), sourcePump: readPump("source") };
  }
  function sync() {
    const { label, capacityLabel, ratioLabel } = engine.OPERATIONS[activeOperation];
    const cooling = activeOperation === "cooling";
    const otherSide = cooling ? "冷却侧" : "热源侧";
    document.querySelector(".page").dataset.operation = activeOperation;
    for (const operation of Object.keys(engine.OPERATIONS)) {
      $(operation + "Tab").setAttribute("aria-selected", String(operation === activeOperation));
      $(operation + "Tab").tabIndex = operation === activeOperation ? 0 : -1;
    }
    $("calculationPanel").setAttribute("aria-labelledby", activeOperation + "Tab");
    text("capacityMethodLabel", capacityLabel + "输入方式");
    text("measuredOption", "直接输入实测" + capacityLabel);
    text("measuredCapacityLabel", "未修正实测" + capacityLabel);
    $("capacityUnit").setAttribute("aria-label", capacityLabel + "单位");
    $("measuredCapacityKw").placeholder = $("capacityUnit").value === "W" ? "如 10000" : "如 10.000";
    $("measuredPower").placeholder = $("powerUnit").value === "W" ? "如 2500" : "如 2.500";
    text("capacityResultLabel", "修正后" + capacityLabel);
    text("ratioLabel", "修正后 " + ratioLabel);
    text("loadCircuitLabel", cooling ? "冷冻水侧" : "供暖水侧");
    text("sourceToggleLabel", "同时修正" + otherSide + "水泵");
    text("sourceTypeLabel", cooling ? "水冷机组" : "水 / 盐水源机组");
    text("sourceHint", otherSide + "仅修正消耗功率；" + capacityLabel + "按负荷侧测量及修正。" + (cooling ? "远置冷凝器辅助泵按 4.1.7 排除，不计入此选项。" : ""));
    $("caseName").placeholder = cooling ? "如 A35/W7 · A 点" : "如 A7/W35 · B 点";
    $("inletC").placeholder = cooling ? "如 12" : "如 30";
    $("outletC").placeholder = cooling ? "如 7" : "如 35";
    const water = $("capacityMethod").value === "water";
    $("waterFields").hidden = !water;
    $("measuredCapacityField").hidden = water;
    $("sourceFields").hidden = !$("sourceEnabled").checked;
    if (water) {
      pumps.load.get("flow").value = $("waterFlow").value;
      pumps.load.get("flowUnit").value = $("waterFlowUnit").value;
    }
    for (const [prefix, p] of Object.entries(pumps)) {
      const mode = p.get("mode").value;
      p.section("parameters").hidden = mode === "none";
      p.section("typeField").hidden = mode !== "integrated";
      p.section("efficiencyField").hidden = p.get("efficiencyMethod").value !== "manual";
      p.section("motorField").hidden = prefix === "source" || mode !== "integrated" || p.get("type").value !== "dry";
      p.get("flow").readOnly = prefix === "load" && water;
      p.get("flowUnit").disabled = prefix === "load" && water;
      p.section("pressureLabel").textContent = mode === "integrated" ? "机外余压" : mode === "assist" ? "机组净压降" : "内部静压降";
      const hints = {
        external: capacityLabel + (cooling ? " − 泵热" : " + 泵热") + "；功率 + 归属泵功率。压降填正值或 0。",
        integrated: capacityLabel + (cooling ? " + 泵热" : " − 泵热") + "；功率 − 机外余压对应泵功率。",
        assist: capacityLabel + "不修正；功率补加净压降对应份额。压降填正值或 0。",
        none: "请在备注中记录不修正的适用原因。"
      };
      p.section("hint").textContent = prefix === "source" && mode !== "none" ? otherSide + "仅" + (mode === "integrated" ? "扣除" : "补加") + "对应泵功率，不修正" + capacityLabel + "。" : hints[mode];
      if (prefix === "load" && water && mode !== "none") p.section("hint").textContent += " 流量已同步。";
    }
    const modes = [pumps.load.get("mode").value, ...($("sourceEnabled").checked ? [pumps.source.get("mode").value] : [])];
    text("meterHint", "填未修正实测值；总功率含机组" + (modes.some((v) => ["integrated", "assist"].includes(v)) ? "及内置泵" : "运行") + "功率，不含试验台外置泵。");
    updateStorageStatus();
    updateUnitWarning();
  }
  function updateUnitWarning() {
    const warnings = engine.unitWarnings(readInput());
    $("unitWarning").hidden = warnings.length === 0;
    $("unitWarning").textContent = warnings.map((warning) => warning.message).join("\n");
  }
  function updateStorageStatus() {
    const state = storageStates[activeOperation];
    let message = loading ? "读取本地数据…" : {
      empty: "计算后自动保存", saving: "正在保存…", saved: "已自动保存到本机", restored: "已读取本地工况", cleared: "当前页本地记录已清空", error: storageErrors[activeOperation]
    }[state];
    if (!loading && dirty && !["saving", "error"].includes(state)) message = "修改待计算后保存";
    text("storageStatus", message);
    $("storageStatus").dataset.state = state;
  }
  function persist(operation, action, successState, errorMessage) {
    const revision = ++storageRevisions[operation];
    storageStates[operation] = "saving";
    updateStorageStatus();
    // Keep save/delete order even if users calculate or clear several times quickly.
    storageQueue = storageQueue.catch(() => {}).then(action).then(() => {
      if (storageRevisions[operation] !== revision) return;
      storageStates[operation] = successState; storageErrors[operation] = ""; updateStorageStatus();
    }, () => {
      if (storageRevisions[operation] !== revision) return;
      storageStates[operation] = "error"; storageErrors[operation] = errorMessage; updateStorageStatus();
    });
  }
  function clearError() {
    $("error").hidden = true;
    for (const field of document.querySelectorAll(".invalid")) { field.classList.remove("invalid"); field.removeAttribute("aria-invalid"); }
  }
  function showError(error) {
    text("error", error.message || "计算失败，请检查输入。");
    $("error").hidden = false;
    const field = error.field && $(error.field);
    if (field && !field.closest("[hidden]")) { field.classList.add("invalid"); field.setAttribute("aria-invalid", "true"); field.focus(); }
    else $("error").scrollIntoView({ behavior: "smooth", block: "center" });
  }
  function markDirty() {
    clearError();
    sync();
    $("demoNotice").hidden = true;
    dirty = true;
    $("csv").disabled = true;
    $("print").disabled = true;
    if (currentResult) {
      text("status", "待重新计算");
      $("status").className = "badge stale";
      $("resultCard").classList.add("is-stale");
      $("process").replaceChildren(element("p", "输入已修改，重新计算后显示本次明细。", "hint"));
    }
    updateStorageStatus();
  }
  function row(tbody, label, a, b) {
    const tr = element("tr");
    for (const value of [label, a, b]) tr.appendChild(element("td", value));
    tbody.appendChild(tr);
  }
  function detailPair(dl, label, value) { dl.appendChild(element("dt", label)); dl.appendChild(element("dd", value)); }
  function renderPump(label, p, r, source = false) {
    const block = element("div");
    block.appendChild(element("h3", label + " · " + p.modeLabel));
    if (p.mode === "none") { block.appendChild(element("p", "本回路修正量为 0。", "hint")); return block; }
    const dl = element("dl");
    detailPair(dl, "体积流量 q", format(p.flowM3s, 9) + " m³/s");
    detailPair(dl, "压差绝对值 Δp", format(p.pressurePa, 1) + " Pa");
    detailPair(dl, "水力功率 H = q × Δp", format(p.hydraulicW, 4) + " W");
    detailPair(dl, "采用泵结构", p.type === "glandless" ? "湿转子循环泵" : "干转子泵");
    detailPair(dl, "水泵总效率 η", p.efficiency === null ? "零压降，无需效率" : format(p.efficiency * 100, 4) + "%" + (p.efficiencyMethod === "manual" ? "（手动）" : "（自动）"));
    if (p.type === "dry" && !source) detailPair(dl, "电机效率系数 IE", format(p.motorEfficiency * 100, 2) + "%");
    detailPair(dl, "功率修正", signed(p.powerCorrectionW) + " W");
    if (!source) detailPair(dl, r.capacityLabel + "修正", signed(p.capacityCorrectionW) + " W");
    block.appendChild(dl);
    block.appendChild(element("p", "输入功率：EN 14511-3:2018 " + p.powerClause + (source ? "。" : "；" + r.capacityLabel + "：" + p.heatClause.replace("制热量", r.capacityLabel) + "。"), "hint"));
    return block;
  }
  function render(input, r) {
    $("empty").hidden = true;
    $("result").hidden = false;
    $("processDetails").hidden = false;
    $("resultCard").classList.remove("is-stale");
    text("status", "已计算"); $("status").className = "badge";
    text("ratio", format(r.efficiencyRatio));
    text("capacity", format(r.capacityKw)); text("power", format(r.powerKw));
    text("capacityDelta", "修正 " + signed(r.capacityCorrectionKw * 1000, 2) + " W");
    text("powerDelta", "修正 " + signed(r.powerCorrectionKw * 1000, 2) + " W");
    text("ratioCompare", "原始 Q/P " + format(r.rawRatio) + " · 变化 " + signed((r.efficiencyRatio / r.rawRatio - 1) * 100, 2) + "%");
    $("comparison").replaceChildren();
    row($("comparison"), r.capacityLabel + " / kW", format(r.measuredCapacityKw), format(r.capacityKw));
    row($("comparison"), "消耗功率 / kW", format(r.measuredPowerKw), format(r.powerKw));
    row($("comparison"), r.ratioLabel + " / kW·kW⁻¹", format(r.rawRatio), format(r.efficiencyRatio));
    $("warnings").replaceChildren(...r.warnings.map((w) => element("p", w)));
    const process = $("process"); process.replaceChildren();
    process.appendChild(element("p", r.operationLabel + "工况：" + (input.caseName || "未命名工况"), "hint"));
    if (input.notes) process.appendChild(element("p", "备注：" + input.notes, "hint"));
    if (r.water) process.appendChild(element("div", "水侧" + r.capacityLabel + "（ΔT = " + (r.operation === "cooling" ? "T进 − T出" : "T出 − T进") + "）= " + format(r.water.flowM3s, 9) + " × " + format(r.water.density, 3) + " × " + format(r.water.specificHeat, 4) + " × " + format(r.water.deltaTK, 4) + " = " + format(r.measuredCapacityKw, 6) + " kW", "equation"));
    process.appendChild(renderPump("负荷侧", r.load, r));
    if (r.source) process.appendChild(renderPump(r.operation === "cooling" ? "冷却侧" : "热源侧", r.source, r, true));
    const eq = element("div", undefined, "equation");
    const lines = ["Q修正 = " + format(r.measuredCapacityKw, 6) + " " + signed(r.capacityCorrectionKw, 6) + " = " + format(r.capacityKw, 6) + " kW", "P有效 = " + format(r.measuredPowerKw, 6) + " " + signed(r.powerCorrectionKw, 6) + " = " + format(r.powerKw, 6) + " kW", r.ratioLabel + " = " + format(r.capacityKw, 6) + " / " + format(r.powerKw, 6) + " = " + format(r.efficiencyRatio, 6)];
    lines.forEach((line) => eq.appendChild(element("div", line))); process.appendChild(eq);
    process.appendChild(element("p", "显示值已舍入，计算与 CSV 保留完整精度。", "hint"));
    $("csv").disabled = false; $("print").disabled = false;
  }
  function compute(event, demo = false) {
    event?.preventDefault(); clearError(); sync();
    try {
      const input = readInput(); const result = engine.calculate(input);
      if (result.unitWarnings.length && !window.confirm(result.unitWarnings.map((warning) => warning.message).join("\n\n") + "\n\n1 kW = 1000 W。单位正确请点“确定”继续计算；需要修改请点“取消”。")) {
        markDirty();
        $(result.unitWarnings[0].field).focus();
        return;
      }
      currentInput = input; currentResult = result; dirty = false; render(input, result);
      $("demoNotice").hidden = !demo;
      const record = { schemaVersion: 1, calculatorVersion: "1.3", operation: activeOperation, savedAt: new Date().toISOString(), input, result, demo };
      persist(activeOperation, () => store.saveCase(record), "saved", "本地保存失败，本次结果尚未保存");
      if (history) history.save(record, { name: input.caseName, mode: engine.OPERATIONS[activeOperation].label, result: result.ratioLabel + " " + format(result.efficiencyRatio) + " · " + format(result.capacityKw, 3) + " kW" });
    } catch (error) { markDirty(); showError(error); }
  }
  function download(data, name, type) {
    const blob = new Blob([data], { type }); const url = URL.createObjectURL(blob);
    const link = element("a"); link.href = url; link.download = name; document.body.appendChild(link); link.click(); link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function filename(suffix) {
    const name = ($("caseName").value || "水泵修正").replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 80);
    return name + "-" + engine.OPERATIONS[activeOperation].label + suffix;
  }
  function reset() {
    $("form").reset(); clearError(); currentResult = null; currentInput = null; dirty = false;
    $("resultCard").classList.remove("is-stale"); $("result").hidden = true; $("empty").hidden = false;
    $("processDetails").hidden = true;
    $("status").className = "badge neutral"; text("status", "待计算");
    $("csv").disabled = true; $("print").disabled = true; $("demoNotice").hidden = true;
    $("process").replaceChildren(element("p", "计算完成后显示代入过程。", "hint")); sync();
  }
  function applyInput(input) {
    for (const key of baseFields) $(key).value = input[key] ?? (key === "capacityUnit" ? "kW" : $(key).defaultValue);
    $("sourceEnabled").checked = input.sourceEnabled === true;
    for (const prefix of ["load", "source"]) for (const key of keys) if (input[prefix + "Pump"]?.[key] !== undefined) pumps[prefix].get(key).value = String(input[prefix + "Pump"][key]);
    sync();
  }
  function switchOperation(next) {
    if (next === activeOperation) return;
    drafts[activeOperation] = { input: readInput(), result: currentResult, resultInput: currentInput, dirty, demo: !$("demoNotice").hidden, status: $("status").textContent };
    activeOperation = next;
    const saved = drafts[next];
    reset();
    if (saved) {
      applyInput(saved.input);
      currentResult = saved.result; currentInput = saved.resultInput;
      if (currentResult) render(currentInput, currentResult);
      else text("status", saved.status);
      if (saved.dirty) markDirty();
      $("demoNotice").hidden = !saved.demo;
    }
    updateStorageStatus();
  }
  function validateStoredInput(input) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("本地工况格式无效。");
    if (!Object.hasOwn(engine.OPERATIONS, input.operation)) throw new Error("运行模式无效，应为制热或制冷。");
    for (const key of baseFields) if (input[key] !== undefined && !["string", "number"].includes(typeof input[key])) throw new Error("工况字段 " + key + " 格式无效。");
    if (input.sourceEnabled !== undefined && typeof input.sourceEnabled !== "boolean") throw new Error("热源侧启用状态无效。");
    input = { ...input, capacityUnit: input.capacityUnit === undefined ? "kW" : input.capacityUnit };
    const choices = { capacityMethod: ["measured", "water"], capacityUnit: ["kW", "W"], powerUnit: ["kW", "W"], waterFlowUnit: ["m3/h", "L/min", "L/s", "m3/s"] };
    for (const [key, values] of Object.entries(choices)) if (!values.includes(input[key])) throw new Error("工况字段 " + key + " 无效。");
    for (const prefix of ["load", "source"]) {
      const p = input[prefix + "Pump"];
      if (!p || typeof p !== "object" || Array.isArray(p)) throw new Error("缺少水泵参数。");
      for (const key of keys) if (!["number", "string"].includes(typeof p[key])) throw new Error("水泵字段 " + key + " 格式无效。");
      const enums = { mode: Object.keys(engine.MODES), flowUnit: choices.waterFlowUnit, pressureUnit: ["kPa", "Pa", "bar"], type: ["glandless", "dry"], efficiencyMethod: ["auto", "manual"] };
      for (const [key, values] of Object.entries(enums)) if (!values.includes(p[key])) throw new Error("水泵字段 " + key + " 无效。");
    }
    return input;
  }
  async function restoreLocal() {
    try {
      const state = await store.readState();
      for (const record of state.records) {
        const operation = record?.operation;
        if (!["heating", "cooling"].includes(operation)) continue;
        try {
          if (record.schemaVersion !== 1 || record.input?.operation !== operation) throw new Error("工况版本无效。");
          const input = validateStoredInput(record.input);
          // Recompute from saved measurements rather than trust a cached result
          // from a previous calculator version or a modified database.
          const result = engine.calculate(input);
          drafts[operation] = { input, result, resultInput: input, dirty: false, demo: record.demo === true, status: "已恢复" };
          storageStates[operation] = "restored";
        } catch (_) {
          storageStates[operation] = "error"; storageErrors[operation] = "本地工况无法恢复，请重新计算";
        }
      }
      activeOperation = state.activeOperation;
      const saved = drafts[activeOperation];
      reset();
      if (saved) {
        applyInput(saved.input); currentInput = saved.resultInput; currentResult = saved.result;
        render(currentInput, currentResult); text("status", "已恢复"); $("demoNotice").hidden = !saved.demo;
      }
    } catch (_) {
      for (const operation of ["heating", "cooling"]) {
        storageStates[operation] = "error"; storageErrors[operation] = "本地存储不可用，计算后将重试保存";
      }
    } finally {
      loading = false;
      $("inputFields").disabled = false;
      for (const id of ["heatingTab", "coolingTab", "example", "reset"]) $(id).disabled = false;
      sync();
    }
  }
  $("form").addEventListener("submit", compute);
  $("form").addEventListener("input", markDirty);
  $("form").addEventListener("change", markDirty);
  for (const [index, operation] of ["heating", "cooling"].entries()) {
    const tab = $(operation + "Tab");
    tab.addEventListener("click", () => switchOperation(operation));
    tab.addEventListener("keydown", (event) => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? "heating" : event.key === "End" ? "cooling" : ["heating", "cooling"][1 - index];
      switchOperation(next); $(next + "Tab").focus();
    });
  }
  $("reset").addEventListener("click", () => {
    const operation = activeOperation;
    reset(); drafts[operation] = null;
    persist(operation, () => store.deleteCase(operation), "cleared", "本地清空失败，再次打开可能恢复旧工况");
  });
  $("example").addEventListener("click", () => {
    const cooling = activeOperation === "cooling";
    reset(); applyInput({ caseName: cooling ? "示例 · 非内置泵 A35/W7" : "示例 · 非内置泵 A7/W35", capacityMethod: "measured", measuredCapacityKw: "10", measuredPower: "2.5", powerUnit: "kW", density: "1000", specificHeat: "4.186", waterFlowUnit: "m3/h", inletC: cooling ? "12" : "30", outletC: cooling ? "7" : "35", notes: "演示参数：" + (cooling ? "冷冻水侧" : "供暖侧") + "非内置泵，水流量 1.8 m³/h，机组压降 30 kPa；输入功率不含试验台泵。", loadPump: { mode: "external", flow: "1.8", flowUnit: "m3/h", pressure: "30", pressureUnit: "kPa", type: "glandless", efficiencyMethod: "auto", efficiency: "", motorEfficiency: "" } });
    compute(null, true);
  });
  $("csv").addEventListener("click", () => { if (!dirty && currentResult) download(engine.exportCsv(currentInput, currentResult), filename("-计算结果.csv"), "text/csv;charset=utf-8"); });
  $("print").addEventListener("click", () => { if (!dirty && currentResult) window.print(); });
  window.addEventListener("beforeprint", () => { printStates = [...document.querySelectorAll("details")].map((el) => [el, el.open]); printStates.forEach(([el]) => { el.open = true; }); });
  window.addEventListener("afterprint", () => { printStates.forEach(([el, open]) => { el.open = open; }); printStates = []; });
  sync();
  const initialRestore = restoreLocal();
  if (window.EN14825History) history = window.EN14825History.mount({
    scope: "pump", host: "pump-history", forms: ["form"], autoRestore: false, beforeRestore: initialRestore,
    async restore(record) {
      await initialRestore;
      const input = validateStoredInput(record.input);
      const result = engine.calculate(input);
      switchOperation(input.operation); reset(); applyInput(input);
      currentInput = input; currentResult = result; dirty = false;
      render(input, result); text("status", "已恢复"); $("demoNotice").hidden = !record.demo;
      const latest = { ...record, input, result, operation: activeOperation };
      persist(activeOperation, () => store.saveCase(latest), "restored", "恢复成功，但当前工况的本地保存失败");
    }
  });
})();
