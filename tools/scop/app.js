(function () {
  'use strict';
  const C = window.SCOPCalculator;
  const Charts = window.SCOPCharts;
  const $ = id => document.getElementById(id);
  const root = $('heating-panel');
  const settings = ['name','climate','source','control','mode','designLoad','tbiv','tol','backup','fuelEfficiency'];
  let pointData = {}, definitions = [], lastInput = null, lastResult = null, fresh = false, chartGeometry = null;
  let history = null;
  const chartControls = ['temperature-index', 'energy-temperature-index'];
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
  const fmt = (v, digits = 2) => v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : Number(v).toLocaleString('zh-CN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const temp = t => (t < 0 ? '−' : t > 0 ? '+' : '') + String(Math.abs(t));
  function collectPoints() {
    for (const def of definitions) {
      const obj = {};
      for (const key of ['capacity','cop','cd','method','capacity2','cop2']) {
        const el = $('point-' + def.id + '-' + key);
        if (el) obj[key] = el.value;
        else if (pointData[def.id]?.[key] !== undefined) obj[key] = pointData[def.id][key];
      }
      for (const id of def.ids) pointData[id] = { ...obj };
    }
  }
  function getInput() {
    collectPoints();
    const input = {};
    for (const id of settings) input[id] = $(id).value;
    input.aux = Object.fromEntries(['to','sb','off','ck'].map(k => [k, $('aux-' + k).value]));
    input.points = JSON.parse(JSON.stringify(pointData));
    return input;
  }
  function clearError() {
    $('form-error').hidden = true;
    root.querySelectorAll('[aria-invalid="true"]').forEach(el => el.removeAttribute('aria-invalid'));
  }
  function showError(error) {
    $('form-error').textContent = error.message || '计算失败，请检查输入。';
    $('form-error').hidden = false;
    const el = error.field ? $(error.field) : null;
    if (el) { el.setAttribute('aria-invalid','true'); el.focus(); }
  }
  function markStale() {
    if (lastResult) {
      root.classList.add('stale'); root.classList.remove('success');
      $('result-status').textContent = '输入已修改，显示的是上次结果。请重新计算。';
    }
    fresh = false;
    $('export-csv').disabled = true; $('print').disabled = true;
    // Hide stale detailed values; the summary cards remain visibly marked.
    $('calculation-details').hidden = true;
    $('temperature-chart-panel').hidden = true; $('energy-summary-panel').hidden = true;
    $('energy-chart-panel').hidden = true;
  }
  function syncLabels() {
    const climate = $('climate').value, c = C.CLIMATES[climate];
    const h = C.getHours(climate, $('mode').value);
    $('design-temperature').textContent = temp(c.design) + ' °C';
    $('tbiv').max = c.tbMax; $('tol').max = c.tolMax;
    $('tol').disabled = !C.airSource($('source').value);
    $('tol-note').textContent = C.airSource($('source').value) ? 'E 点采用 max(TOL, Tdesignh)' : 'E 点采用设计温度；TOL 不参与计算';
    for (const k of ['to','sb','off','ck']) $('hours-' + k).textContent = '标准小时数 ' + fmt(h['h' + k],0) + ' h';
    const fuel = $('backup').value === 'fuel';
    $('fuel-field').hidden = !fuel;
    $('backup-note').textContent = fuel ? '输入季节效率 ηs,fb。QHE 按电当量显示；第 8 章混合机组不适用。' : '需求 ±10% 内不补热；低于 90% 或低于 TOL 时补足。';
    $('control-note').textContent = $('control').value === 'fixed'
      ? '声明能力 > 110% 需求负荷时，计算 CR 并按式（23）修正；≤110% 时直接采用 COPd。先修正测试点，再做温度分段插值。'
      : 'Tbiv 及以上：±10% 匹配可直接使用 COPd；超差时录入跨负荷的两档，或确认最小档后循环修正。Tbiv 以下能力不能超过目标负荷。';
    const validLoad = $('designLoad').value.trim() !== '' && Number($('designLoad').value) > 0;
    $('qh-preview').innerHTML = (validLoad ? fmt(Number($('designLoad').value) * h.hhe, 1) : '—') + ' <small>kWh</small>';
    $('qh-equation').textContent = (validLoad ? $('designLoad').value : 'Pdesignh') + ' × ' + h.hhe + ' h';
    for (const def of definitions) {
      const cell = $('load-' + def.id);
      const ratio = (16 - def.t) / (16 - c.design);
      if (cell) cell.innerHTML = (validLoad ? fmt(C.loadAt(def.t, Number($('designLoad').value), climate), 3) : '—') + '<small>' + fmt(ratio * 100, 2) + '%</small>';
    }
  }
  function pointInput(def, key, value, placeholder) {
    return '<input id="point-' + def.id + '-' + key + '" type="text" class="point-number" inputmode="decimal" autocomplete="off" spellcheck="false" aria-label="' + def.ids.join('/') + ' 点 ' + key + '" value="' + esc(value) + '" placeholder="' + esc(placeholder || '') + '">';
  }
  function renderPoints() {
    const input = Object.fromEntries(settings.map(id => [id, $(id).value]));
    try { definitions = C.getPointDefinitions(input); } catch (_) { return; }
    $('points-count').textContent = definitions.length + ' 组测试数据';
    $('points-body').innerHTML = definitions.map(def => {
      const p = pointData[def.id] || {};
      const variable = input.control === 'variable' && def.t >= Number(input.tbiv);
      const method = p.method || 'single';
      const main = '<tr><td><span class="point-id">' + def.ids.join('/') + '</span></td><td>' + temp(def.t) + '</td><td id="load-' + def.id + '" class="load-cell">—</td>' +
        '<td>' + pointInput(def,'capacity',p.capacity,'kW') + '</td><td>' + pointInput(def,'cop',p.cop,'COPd') + '</td><td>' + pointInput(def,'cd',p.cd,'0.9') + '</td></tr>';
      if (!variable) return main;
      return main + '<tr class="method-row"><td colspan="6"><div class="method-line"><label>' + def.ids.join('/') + ' 点测试方式<select id="point-' + def.id + '-method" data-point-method="true" aria-label="' + def.ids.join('/') + ' 点测试方式">' +
        [['single','单档 ±10% 匹配'],['minimum','已确认最小档 · 循环修正'],['bracket','两档跨负荷 · 功率插值']].map(([v,l]) => '<option value="' + v + '"' + (method === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></label>' +
        (method === 'bracket' ? '<div class="bracket-inputs"><label>另一档能力 kW' + pointInput(def,'capacity2',p.capacity2,'kW') + '</label><label>另一档 COPd' + pointInput(def,'cop2',p.cop2,'COPd') + '</label></div>' : '') + '</div></td></tr>';
    }).join('');
    syncLabels();
  }
  function applyInput(input) {
    definitions = [];
    pointData = JSON.parse(JSON.stringify(input.points || {}));
    for (const id of settings) if (input[id] !== undefined) $(id).value = input[id];
    for (const key of ['to','sb','off','ck']) $('aux-' + key).value = input.aux?.[key] ?? 0;
    renderPoints(); syncLabels();
  }
  function summaryItem(label, value, unit) {
    return '<div class="summary-item"><span>' + label + '</span><strong>' + fmt(value, 2) + ' <small>' + unit + '</small></strong></div>';
  }
  function showTemperature(index) {
    if (!lastResult || !chartGeometry) return;
    index = Math.max(0, Math.min(lastResult.bins.length - 1, Math.round(Number(index))));
    const b = lastResult.bins[index], p = chartGeometry.points[index];
    $('temperature-index').value = index;
    $('temperature-index').setAttribute('aria-valuetext', temp(b.t) + ' °C，' + b.supplyMethod);
    $('chart-cursor').setAttribute('x1', p.x); $('chart-cursor').setAttribute('x2', p.x);
    $('energy-temperature-index').value = index;
    $('energy-temperature-index').setAttribute('aria-valuetext', temp(b.t) + ' °C，分段小时数 ' + b.h + ' h');
    $('energy-chart-cursor').setAttribute('x1', p.x); $('energy-chart-cursor').setAttribute('x2', p.x);
    $('chart-readout').innerHTML = '<strong>' + temp(b.t) + ' °C</strong><span>需求 ' + fmt(b.load,3) + ' kW</span><span>能力 ' + fmt(b.capacity,3) + ' kW</span><span>热泵供热 ' + fmt(b.hpHeat,3) + ' kW</span><span>' + (lastResult.backup === 'fuel' ? '燃料补热 ' : '电辅补热 ') + fmt(b.sup,3) + ' kW</span><span>COP ' + fmt(b.copbin,3) + '</span>';
    $('energy-chart-readout').innerHTML = '<strong>' + temp(b.t) + ' °C</strong><span>分段小时 ' + b.h + ' h</span><span>热泵供热 ' + fmt(b.hpHeat * b.h,3) + ' kWh</span><span>' + (lastResult.backup === 'fuel' ? '燃料补热 ' : '电辅补热 ') + fmt(b.sup * b.h,3) + ' kWh</span><span>供热合计 ' + fmt(b.heat,3) + ' kWh</span>';
  }
  function renderResult(input, r) {
    $('result-scopon').textContent = fmt(r.scopon, 3); $('result-scop').textContent = fmt(r.scop, 3);
    $('result-eta').textContent = fmt(r.eta, 1); $('result-qhe').textContent = fmt(r.qhe, 1);
    $('eta-caption').textContent = 'SCOP / 2.5 × 100 − 3' + (r.f2 ? ' − 5' : '');
    $('qhe-caption').textContent = r.backup === 'fuel' ? '电当量 · 含燃料 / CC 折算' : '参考年度供暖耗电量';
    $('result-status').textContent = (input.name ? input.name + ' · ' : '') + '已计算 · ' + C.CLIMATES[r.climate].name + ' · ' + C.SOURCES[r.source];
    $('detail-caption').textContent = r.backup === 'fuel' ? 'QHE 为实际耗电与燃料 / CC 的合计，不能作为电表耗电量。' : '标准参考供暖季 · QH = Pdesignh × HHE';
    $('summary-grid').innerHTML = summaryItem('参考年度供热量 QH', r.qh, 'kWh') + summaryItem('热泵年度耗电', r.hpElectric, 'kWh') +
      (r.backup === 'fuel' ? summaryItem('燃料年度输入', r.fuelEnergy, 'kWh') : summaryItem('电辅助年度耗电', r.supElectric, 'kWh')) +
      summaryItem('非运行模式耗电', r.auxEnergy, 'kWh') + summaryItem('实际年度总耗电', r.electricity, 'kWh') +
      summaryItem('设计辅助热源能力 Psup', r.psup, 'kW') + summaryItem('SCOPnet', r.scopnet, 'kWh/kWh') +
      '<div class="summary-item"><span>有效下限 / 等效运行小时</span><strong>' + temp(r.effectiveTol) + ' <small>°C /</small> ' + r.hours.hhe + ' <small>h</small></strong></div>';
    $('corrected-points').innerHTML = r.points.map(p => '<tr><td>' + p.ids.join('/') + '</td><td>' + temp(p.t) + '</td>' + [p.load,p.capacity,p.degradationApplied ? p.cr : null,p.cd,p.copbin].map(n => '<td>' + fmt(n,4) + '</td>').join('') + '<td>' + p.method + (p.cdDefault && p.degradationApplied ? ' · 默认 Cd' : '') + '</td></tr>').join('');
    $('bins-body').innerHTML = r.bins.map(b => '<tr><td>' + temp(b.t) + '</td><td>' + b.h + '</td>' + [b.load,b.capacity,b.hpHeat,b.sup,b.copbin,b.heat,b.hpElectric,b.supElectric + b.fuel / r.cc].map(n => '<td>' + fmt(n,3) + '</td>').join('') + '<td>' + b.supplyMethod + '</td></tr>').join('');
    const supEquivalent = r.bins.reduce((s,b) => s + b.supElectric + b.fuel / r.cc,0);
    $('bins-total').innerHTML = '<tr><td>合计</td><td>' + r.bins.reduce((s,b) => s+b.h,0) + '</td><td colspan="5">分段能量（年度归一化前）</td><td>' + fmt(r.binHeat,3) + '</td><td>' + fmt(r.bins.reduce((s,b) => s+b.hpElectric,0),3) + '</td><td>' + fmt(supEquivalent,3) + '</td><td></td></tr>';
    $('temperature-chart').innerHTML = Charts.render(r);
    $('energy-chart').innerHTML = Charts.render(r, 'energy');
    chartGeometry = Charts.geometry(r);
    $('chart-aux-label').textContent = r.backup === 'fuel' ? '燃料辅助供热' : '电辅补热';
    $('energy-chart-aux-label').textContent = r.backup === 'fuel' ? '燃料辅助供热量' : '电辅补热量';
    $('temperature-index').max = r.bins.length - 1;
    $('energy-temperature-index').max = r.bins.length - 1;
    showTemperature(0);
    $('bin-count').textContent = '· ' + r.bins.length + ' 段';
    $('calculation-details').hidden = false;
    $('temperature-chart-panel').hidden = false; $('energy-summary-panel').hidden = false;
    $('energy-chart-panel').hidden = false;
    root.classList.remove('stale'); root.classList.add('success');
    fresh = true; $('export-csv').disabled = false; $('print').disabled = false;
  }
  function run() {
    clearError();
    try {
      const input = getInput(), result = C.calculate(input);
      lastInput = input; lastResult = result; renderResult(input, result);
      if (history) history.save({ input, result, calculatorVersion: C.VERSION }, { name: input.name, mode: '供暖 SCOP', result: 'SCOP ' + fmt(result.scop, 3) + ' · ηs ' + fmt(result.eta, 1) + '%' });
    } catch (error) { markStale(); showError(error); }
  }
  function download(content, filename, type) {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const a = document.createElement('a'); a.href = url; a.download = filename;
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  function filename(ext) {
    const name = ($('name').value || 'SCOP-工况').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0,80);
    return name + '.' + ext;
  }
  $('calculator-form').addEventListener('submit', event => { event.preventDefault(); run(); });
  $('calculator-form').addEventListener('input', event => {
    if (chartControls.includes(event.target.id)) return;
    clearError(); markStale();
    if (['tbiv','tol'].includes(event.target.id)) { collectPoints(); renderPoints(); }
    else syncLabels();
  });
  $('calculator-form').addEventListener('change', event => {
    if (chartControls.includes(event.target.id)) return;
    collectPoints(); markStale();
    if (event.target.id === 'climate') {
      const defaults = { average: [-6,-10], warmer: [2,2], colder: [-14,-22] }[$('climate').value];
      $('tbiv').value = defaults[0]; $('tol').value = defaults[1];
    }
    if (['climate','source','control','tbiv','tol'].includes(event.target.id) || event.target.dataset.pointMethod) renderPoints();
    syncLabels();
  });
  for (const key of ['g','h']) $('example-' + key).addEventListener('click', () => { clearError(); markStale(); applyInput(C.example(key)); run(); });
  $('reset').addEventListener('click', () => {
    if (!window.confirm('清空当前工况和计算结果？需要保留时请先保存工况 JSON。')) return;
    if (history) history.clearCurrent();
    clearError(); lastInput = null; lastResult = null; fresh = false;
    root.classList.remove('success','stale');
    applyInput({ name:'',climate:'average',source:'air',control:'fixed',mode:'heating',designLoad:'',tbiv:-6,tol:-10,backup:'electric',fuelEfficiency:92,aux:{to:0,sb:0,off:0,ck:0},points:{} });
    for (const key of ['scopon','scop','eta','qhe']) $('result-' + key).textContent = '—';
    $('eta-caption').textContent = 'SCOP / 2.5 × 100 − F(1) − F(2)';
    $('qhe-caption').textContent = '按标准参考供暖季计算';
    $('result-status').textContent = '已清空。填写工况后，点击“计算季节能效”。';
    $('calculation-details').hidden = true; $('temperature-chart-panel').hidden = true; $('energy-summary-panel').hidden = true; $('export-csv').disabled = true; $('print').disabled = true;
    $('energy-chart-panel').hidden = true;
  });
  $('export-csv').addEventListener('click', () => { if (fresh) download(C.toCSV(lastInput,lastResult),filename('csv'),'text/csv;charset=utf-8'); });
  $('save-json').addEventListener('click', () => download(JSON.stringify({ format:'en14825-scop-case',schema:1,calculatorVersion:C.VERSION,input:getInput() },null,2),filename('json'),'application/json;charset=utf-8'));
  $('import-json').addEventListener('click', () => $('json-file').click());
  $('json-file').addEventListener('change', async () => {
    const file = $('json-file').files[0]; if (!file) return;
    try {
      if (file.size > 1024 * 1024) throw new Error('工况文件不能大于 1 MB。');
      const data = JSON.parse((await file.text()).replace(/^\uFEFF/,'')), raw = data.input;
      if (data.format !== 'en14825-scop-case' || data.schema !== 1 || !raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('不是本工具支持的工况 JSON。');
      if (!C.CLIMATES[raw.climate] || !Object.hasOwn(C.CLIMATES, raw.climate) || !Object.hasOwn(C.SOURCES,raw.source) || !['fixed','variable'].includes(raw.control) || !['heating','reversible'].includes(raw.mode) || !['electric','fuel'].includes(raw.backup)) throw new Error('工况中的气候或机组设置无效。');
      const clean = {};
      const scalar = v => ['string','number'].includes(typeof v) && (typeof v !== 'number' || Number.isFinite(v));
      for (const id of settings) { if (!scalar(raw[id])) throw new Error('工况字段无效：' + id); clean[id] = raw[id]; }
      clean.name = String(clean.name).slice(0,100); clean.aux = {}; clean.points = {};
      for (const k of ['to','sb','off','ck']) { if (!scalar(raw.aux?.[k])) throw new Error('辅助功率数据无效。'); clean.aux[k] = raw.aux[k]; }
      if (!raw.points || typeof raw.points !== 'object' || Array.isArray(raw.points)) throw new Error('测试点数据无效。');
      for (const id of ['A','B','C','D','E','F','G']) {
        if (raw.points[id] === undefined) continue;
        if (!raw.points[id] || typeof raw.points[id] !== 'object') throw new Error('测试点数据无效：' + id);
        clean.points[id] = {};
        for (const key of ['capacity','cop','cd','method','capacity2','cop2']) if (raw.points[id][key] !== undefined) {
          if (!scalar(raw.points[id][key])) throw new Error('测试点字段无效：' + id + ' ' + key);
          clean.points[id][key] = raw.points[id][key];
        }
      }
      C.getPointDefinitions(clean);
      if (history) history.touch();
      clearError(); markStale(); applyInput(clean);
      $('result-status').textContent = '工况已导入。请核对输入后重新计算。';
    } catch (error) { showError(error); }
    $('json-file').value = '';
  });
  let printStates = [];
  window.addEventListener('beforeprint', () => {
    printStates = Array.from($('calculation-details').querySelectorAll('details')).map(el => [el,el.open]);
    for (const [el] of printStates) el.open = true;
  });
  window.addEventListener('afterprint', () => { for (const [el,open] of printStates) el.open = open; });
  $('print').addEventListener('click', () => { if (fresh) window.print(); });
  for (const control of chartControls) $(control).addEventListener('input', () => showTemperature($(control).value));
  for (const prefix of ['temperature','energy']) {
    $(prefix + '-chart').addEventListener('pointermove', event => {
      if (!fresh || !chartGeometry) return;
      const rect = $(prefix + '-svg').getBoundingClientRect();
      if (!rect.width) return;
      const x = (event.clientX - rect.left) / rect.width * Charts.WIDTH;
      showTemperature((x - Charts.PLOT.left) / (Charts.PLOT.right - Charts.PLOT.left) * (lastResult.bins.length - 1));
    });
  }
  renderPoints(); syncLabels();
  if (window.EN14825History) history = window.EN14825History.mount({
    scope: 'scop-heating', host: 'heating-history', forms: ['calculator-form'],
    restore(data) {
      const result = C.calculate(data.input);
      clearError(); applyInput(data.input);
      lastInput = data.input; lastResult = result; renderResult(lastInput, result);
    }
  });
})();
