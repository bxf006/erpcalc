/* EN 14825:2022, Clause 7 / Annex B. No spreadsheet or network dependency. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SCOPCalculator = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const VERSION = '1.3.0';
  const CC = 2.5;
  const LOAD_TOLERANCE = 0.1;
  const CLIMATES = Object.freeze({
    average: { name: '平均气候', design: -10, tbMax: 2, tolMax: -7, hhe: 2066, hto: 178, hoff: 3672, hck: 3850, start: -10,
      hours: [1,25,23,24,27,68,91,89,165,173,240,280,320,357,356,303,330,326,348,335,315,215,169,151,105,74] },
    warmer: { name: '温暖气候', design: 2, tbMax: 7, tolMax: 2, hhe: 1336, hto: 754, hoff: 4416, hck: 5170, start: 2,
      hours: [3,22,63,63,175,162,259,360,428,430,503,444,384,294] },
    colder: { name: '寒冷气候', design: -22, tbMax: -7, tolMax: -15, hhe: 2465, hto: 106, hoff: 2208, hck: 2314, start: -22,
      hours: [1,6,13,17,19,26,39,41,35,52,37,41,43,54,90,125,169,195,278,306,454,385,490,533,380,228,261,279,229,269,233,230,243,191,146,150,97,61] }
  });
  const SOURCES = Object.freeze({ air: '室外空气—水', exhaust: '排风空气—水', water: '水—水', brine: '盐水—水', dx: '直接膨胀—水' });
  class InputError extends Error {
    constructor(message, field) { super(message); this.name = 'InputError'; this.field = field; }
  }
  function num(v, label, field, minimum = -Infinity, exclusive = false) {
    if (v === '' || v === null || v === undefined || typeof v === 'boolean' ||
        (typeof v === 'string' && !v.trim()) || !Number.isFinite(Number(v))) {
      throw new InputError('请填写' + label + '。', field);
    }
    const n = Number(v);
    if (exclusive ? n <= minimum : n < minimum) throw new InputError(label + '必须' + (exclusive ? '大于 ' : '不小于 ') + minimum + '。', field);
    return n;
  }
  const airSource = source => source === 'air' || source === 'exhaust';
  function matchesLoad(capacity, load) {
    const epsilon = 1e-10 * Math.max(1, Math.abs(load), Math.abs(capacity));
    return load > 0 && capacity >= (1 - LOAD_TOLERANCE) * load - epsilon && capacity <= (1 + LOAD_TOLERANCE) * load + epsilon;
  }
  function loadAt(t, designLoad, climate) { return Math.max(0, designLoad * (16 - t) / (16 - CLIMATES[climate].design)); }
  function getHours(climate, mode) {
    const c = CLIMATES[climate];
    if (!Object.hasOwn(CLIMATES, climate)) throw new InputError('请选择气候。', 'climate');
    if (!['heating', 'reversible'].includes(mode)) throw new InputError('请选择运行模式。', 'mode');
    return { hhe: c.hhe, hto: c.hto, hsb: 0, hoff: mode === 'heating' ? c.hoff : 0, hck: mode === 'heating' ? c.hck : c.hto };
  }
  function getPointDefinitions(input) {
    const c = CLIMATES[input.climate];
    if (!Object.hasOwn(CLIMATES, input.climate)) throw new InputError('请选择气候。', 'climate');
    const tbiv = num(input.tbiv, 'Tbiv', 'tbiv');
    const effectiveTol = airSource(input.source) ? Math.max(num(input.tol, 'TOL', 'tol'), c.design) : c.design;
    const raw = [{ id: 'A', t: -7 }, { id: 'B', t: 2 }, { id: 'C', t: 7 }, { id: 'D', t: 12 },
      { id: 'E', t: effectiveTol }, { id: 'F', t: tbiv }].filter(p => !(p.id === 'A' && input.climate === 'warmer'));
    if (input.climate === 'colder' && airSource(input.source) && effectiveTol < -20) raw.push({ id: 'G', t: -15 });
    const groups = [];
    for (const p of raw) {
      const g = groups.find(x => Math.abs(x.t - p.t) < 1e-10);
      if (g) g.ids.push(p.id);
      else groups.push({ id: p.id, ids: [p.id], t: p.t });
    }
    return groups.sort((a, b) => a.t - b.t);
  }
  function interpolate(points, t, key) {
    const exact = points.find(p => Math.abs(p.t - t) < 1e-10);
    if (exact) return exact[key];
    let a, b;
    if (t > 12) {
      a = points.find(p => p.ids.includes('C')); b = points.find(p => p.ids.includes('D'));
    } else {
      const hi = points.findIndex(p => p.t > t);
      if (hi <= 0) { a = points[0]; b = points[1]; }
      else { a = points[hi - 1]; b = points[hi]; }
    }
    return a[key] + (b[key] - a[key]) * (t - a.t) / (b.t - a.t);
  }
  function calculate(input) {
    if (!input || typeof input !== 'object') throw new InputError('工况数据无效。');
    const c = CLIMATES[input.climate];
    if (!Object.hasOwn(CLIMATES, input.climate)) throw new InputError('请选择气候。', 'climate');
    if (!Object.hasOwn(SOURCES, input.source)) throw new InputError('请选择热泵类型。', 'source');
    if (!['fixed', 'variable'].includes(input.control)) throw new InputError('请选择容量调节方式。', 'control');
    if (!['electric', 'fuel'].includes(input.backup)) throw new InputError('请选择辅助热源。', 'backup');
    const designLoad = num(input.designLoad, 'Pdesignh（kW）', 'designLoad', 0, true);
    const tbiv = num(input.tbiv, 'Tbiv（°C）', 'tbiv');
    const tol = airSource(input.source) ? num(input.tol, 'TOL（°C）', 'tol') : c.design;
    const effectiveTol = Math.max(tol, c.design);
    if (tbiv > c.tbMax) throw new InputError('该气候 Tbiv 不得高于 ' + c.tbMax + ' °C。', 'tbiv');
    if (airSource(input.source) && tol > c.tolMax) throw new InputError('该气候 TOL 不得高于 ' + c.tolMax + ' °C。', 'tol');
    if (tbiv < effectiveTol) throw new InputError('Tbiv 不得低于有效测试下限 ' + effectiveTol + ' °C。', 'tbiv');
    const fuelEfficiency = input.backup === 'fuel' ? num(input.fuelEfficiency, '燃料辅助热源季节效率 ηs,fb（%）', 'fuelEfficiency', 0, true) / 100 : 1;
    const hours = getHours(input.climate, input.mode);
    const aux = {};
    for (const key of ['to', 'sb', 'off', 'ck']) aux[key] = num(input.aux?.[key], key.toUpperCase() + ' 功率（W）', 'aux-' + key, 0);
    const points = getPointDefinitions(input).map(def => {
      const p = input.points?.[def.id];
      if (!p) throw new InputError('请填写 ' + def.ids.join('/') + ' 点数据。', 'point-' + def.id + '-capacity');
      const prefix = def.ids.join('/') + ' 点';
      const field = k => 'point-' + def.id + '-' + k;
      const load = loadAt(def.t, designLoad, input.climate);
      let capacity = num(p.capacity, prefix + '制热能力（kW）', field('capacity'), 0, true);
      let cop = num(p.cop, prefix + ' COPd', field('cop'), 0, true);
      const cdDefault = p.cd === '' || p.cd === null || p.cd === undefined;
      const cd = cdDefault ? 0.9 : num(p.cd, prefix + ' Cd', field('cd'), 0);
      if (cd > 1) throw new InputError(prefix + ' Cd 应在 0～1 之间。', field('cd'));
      const above110 = capacity > (1 + LOAD_TOLERANCE) * load + 1e-10 * Math.max(1, load, capacity);
      let cr = 1, copbin = cop, degradationApplied = false, method = '≤110%，直接采用 COPd';
      if (input.control === 'variable' && def.t >= tbiv) {
        if (!['single', 'minimum', 'bracket'].includes(p.method || 'single')) throw new InputError(prefix + '测试方式无效。', field('method'));
        if (p.method === 'bracket') {
          const capacity2 = num(p.capacity2, prefix + '另一档制热能力', field('capacity2'), 0, true);
          const cop2 = num(p.cop2, prefix + '另一档 COPd', field('cop2'), 0, true);
          if (Math.abs(capacity2 - capacity) < 1e-10 || load < Math.min(capacity, capacity2) || load > Math.max(capacity, capacity2)) {
            throw new InputError(prefix + '两档能力必须跨越目标负荷。', field('capacity2'));
          }
          const power1 = capacity / cop, power2 = capacity2 / cop2;
          const power = power1 + (power2 - power1) * (load - capacity) / (capacity2 - capacity);
          capacity = load; cop = load / power; copbin = cop; cr = 1; method = '两档输入功率插值';
        } else if (matchesLoad(capacity, load)) {
          method = '±10% 匹配，直接采用 COPd';
        } else if (above110 && p.method === 'minimum') {
          cr = load / capacity; degradationApplied = true;
          copbin = cop * cr / (cd * cr + 1 - cd); method = '最小档循环修正';
        } else {
          throw new InputError(prefix + '能力超出 ±10%。请录入跨越负荷的两档测试；若最小档仍大于 110%，请选择“最小档循环”。', field('method'));
        }
      } else if (input.control === 'variable' && def.t < tbiv) {
        if (capacity > load + 1e-9) throw new InputError(prefix + '低于 Tbiv，声明能力不能大于目标负荷。', field('capacity'));
        method = '低于 Tbiv，COPd + 辅助供热';
      } else if (above110) {
        cr = load / capacity; degradationApplied = true;
        copbin = cop * cr / (cd * cr + 1 - cd); method = '定频循环修正';
      }
      return { ...def, load, capacity, cop, cd, cdDefault, cr, copbin, degradationApplied, method };
    });
    const bins = c.hours.map((h, i) => {
      const t = c.start + i, load = loadAt(t, designLoad, input.climate), running = t >= effectiveTol;
      const capacity = running ? interpolate(points, t, 'capacity') : 0;
      const copbin = running ? interpolate(points, t, 'copbin') : null;
      if (running && (!(capacity > 0) || !(copbin > 0))) throw new InputError(t + ' °C 插值/外推得到非正能力或 COP，请检查测试点。', 'points-table');
      // Project rule confirmed by the user: ±10% matching applies to each operating bin,
      // including fixed-capacity units. Preserve the interpolated capacity for traceability.
      const loadMatched = running && matchesLoad(capacity, load);
      const hpHeat = !running ? 0 : (loadMatched || (input.control === 'variable' && t >= tbiv) ? load : Math.min(load, capacity));
      const sup = Math.max(0, load - hpHeat);
      const hpElectric = hpHeat ? h * hpHeat / copbin : 0;
      const supElectric = input.backup === 'electric' ? h * sup : 0;
      const fuel = input.backup === 'fuel' ? h * sup / fuelEfficiency : 0;
      const energy = hpElectric + supElectric + fuel / CC;
      const supplyMethod = !running ? '低于 TOL，全辅助供热' : loadMatched ? '±10% 匹配，无辅助供热' : sup > 0 ? '能力不足，辅助补足' : '热泵满足负荷';
      return { t, h, load, capacity, hpHeat, sup, copbin, loadMatched, supplyMethod, heat: h * load, hpElectric, supElectric, fuel, energy };
    });
    const sum = key => bins.reduce((s, b) => s + b[key], 0);
    const binHeat = sum('heat'), binEnergy = sum('energy');
    const scopon = binHeat / binEnergy;
    const qh = designLoad * hours.hhe, scale = qh / binHeat;
    const auxEnergy = (hours.hto * aux.to + hours.hsb * aux.sb + hours.hoff * aux.off + hours.hck * aux.ck) / 1000;
    const qhe = qh / scopon + auxEnergy, scop = qh / qhe;
    const f2 = ['water', 'brine'].includes(input.source) ? 5 : 0;
    const eta = scop / CC * 100 - 3 - f2;
    const hpElectric = sum('hpElectric') * scale, supElectric = sum('supElectric') * scale, fuelEnergy = sum('fuel') * scale;
    const netHeat = bins.reduce((s, b) => s + b.hpHeat * b.h, 0), netEnergy = sum('hpElectric');
    const designCapacity = c.design < effectiveTol ? 0 : interpolate(points, c.design, 'capacity');
    const result = { version: VERSION, cc: CC, climate: input.climate, source: input.source, control: input.control, mode: input.mode,
      backup: input.backup, fuelEfficiency, designLoad, tbiv, tol, effectiveTol, hours, points, bins, binHeat, binEnergy, qh, qhe, scopon, scop, eta, f1: 3, f2, auxEnergy,
      hpElectric, supElectric, fuelEnergy, electricity: hpElectric + supElectric + auxEnergy,
      loadTolerance: LOAD_TOLERANCE, psup: matchesLoad(designCapacity, designLoad) ? 0 : Math.max(0, designLoad - designCapacity), scopnet: netEnergy > 0 ? netHeat / netEnergy : null };
    if (![scopon, qhe, scop, eta].every(Number.isFinite)) throw new InputError('输入导致无效计算结果，请检查数值范围。');
    return result;
  }
  function example(name = 'g') {
    const base = { name: name === 'h' ? '附录 H · 盐水—水' : '附录 G · 空气—水', climate: name === 'h' ? 'colder' : 'average', source: name === 'h' ? 'brine' : 'air',
      control: 'fixed', mode: 'heating', backup: 'electric', designLoad: name === 'h' ? 12.2 : 11.46, tbiv: name === 'h' ? -14 : -6, tol: name === 'h' ? -22 : -12,
      fuelEfficiency: 92, aux: { to: 0, sb: 0, off: 0, ck: 0 }, points: {} };
    const data = name === 'h' ? { A: [9.83,3.63], B: [10.06,4.07], C: [10.25,4.48], D: [10.38,4.82], E: [9.56,2.98], F: [9.63,3.36] }
      : { A: [9.55,3.26], B: [11.17,4], C: [12.66,4.91], D: [14.3,5.5], E: [7.8,2.6], F: [9.7,3.3] };
    for (const [id, [capacity, cop]] of Object.entries(data)) base.points[id] = { capacity, cop, cd: name === 'h' ? 1 - 0.01 / (capacity / cop) : 0.9, method: 'single' };
    return base;
  }
  function escapeCSV(v) { return '"' + String(v ?? '').replaceAll('"', '""') + '"'; }
  function toCSV(input, r) {
    const rows = [['EN 14825:2022 SCOP', '版本', VERSION], ['工况', input.name || '未命名'], ['气候', CLIMATES[r.climate].name], ['热泵类型', SOURCES[r.source]],
      ['容量调节', r.control], ['运行模式', r.mode], ['辅助热源', r.backup], ['Pdesignh (kW)', r.designLoad], ['Tbiv (°C)', r.tbiv], ['TOL 输入 (°C)', r.tol], ['有效下限 (°C)', r.effectiveTol],
      ['CC',CC], ['逐温度负荷匹配容差 (%)',LOAD_TOLERANCE * 100], ['F1 (百分点)',r.f1], ['F2 (百分点)',r.f2], ['燃料季节效率 (%)',r.backup === 'fuel' ? r.fuelEfficiency * 100 : '不适用'],
      ['HHE',r.hours.hhe], ['HTO',r.hours.hto], ['HSB',r.hours.hsb], ['HOFF',r.hours.hoff], ['HCK',r.hours.hck],
      ...['to','sb','off','ck'].map(k => ['P' + k.toUpperCase() + ' (W)', input.aux[k]]),
      ['SCOPon',r.scopon], ['SCOP',r.scop], ['ηs (%)',r.eta], ['QHE (kWh)',r.qhe], ['QH (kWh)',r.qh], ['辅助模式 (kWh)',r.auxEnergy],
      ['实际耗电 (kWh)',r.electricity], ['燃料输入 (kWh)',r.fuelEnergy], ['QHE口径',r.backup === 'fuel' ? '电当量：耗电 + 燃料/CC，非实际耗电' : '耗电'], [],
      ['测试点','环温 (°C)','目标负荷 (kW)','声明能力 (kW)','COPd','Cd','CR','COPbin','处理方法','原始能力1','原始COP1','原始能力2','原始COP2']];
    for (const p of r.points) { const raw = input.points[p.id]; rows.push([p.ids.join('/'),p.t,p.load,p.capacity,p.cop,p.cd,p.degradationApplied ? p.cr : null,p.copbin,p.method,raw.capacity,raw.cop,raw.capacity2,raw.cop2]); }
    rows.push([], ['Tj (°C)','hj (h)','负荷 (kW)','能力 (kW)','热泵供热 (kW)','辅助供热 (kW)','COPbin','分段热量 (kWh)','热泵耗电 (kWh)','电辅助耗电 (kWh)','燃料输入 (kWh)','分段电当量 (kWh)','供热判定']);
    for (const b of r.bins) rows.push([b.t,b.h,b.load,b.capacity,b.hpHeat,b.sup,b.copbin,b.heat,b.hpElectric,b.supElectric,b.fuel,b.energy,b.supplyMethod]);
    return '\uFEFF' + rows.map(row => row.map(escapeCSV).join(',')).join('\r\n');
  }
  return { VERSION, CC, LOAD_TOLERANCE, CLIMATES, SOURCES, InputError, airSource, matchesLoad, loadAt, getHours, getPointDefinitions, calculate, example, toCSV };
});
