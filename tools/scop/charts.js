/* Native SVG chart. Values come directly from the same bins used by tables and CSV. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SCOPCharts = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const WIDTH = 1000, HEIGHT = 310;
  const PLOT = { left: 62, right: 938, top: 30, bottom: 266 };
  const n = value => Number(value.toFixed(3));
  function ceiling(max) {
    if (!(max > 0)) return 1;
    const magnitude = 10 ** Math.floor(Math.log10(max));
    const step = magnitude / 2;
    return Math.ceil(max * 1.06 / step) * step;
  }
  function geometry(result, mode = 'capacity') {
    const bins = result.bins;
    const energy = mode === 'energy';
    const heatMax = ceiling(Math.max(...bins.map(b => energy ? b.load * b.h : Math.max(b.load, b.capacity))));
    const copMax = ceiling(Math.max(...bins.map(b => b.copbin || 0)));
    const x = i => PLOT.left + i / Math.max(1, bins.length - 1) * (PLOT.right - PLOT.left);
    const y = heat => PLOT.bottom - heat / heatMax * (PLOT.bottom - PLOT.top);
    const copY = cop => PLOT.bottom - cop / copMax * (PLOT.bottom - PLOT.top);
    const points = bins.map((b, i) => {
      const hours = energy ? b.h : 1;
      return { x: n(x(i)), heatPumpY: n(y(b.hpHeat * hours)), totalY: n(y((b.hpHeat + b.sup) * hours)), capacityY: energy ? null : n(y(b.capacity)), copY: energy || b.copbin === null ? null : n(copY(b.copbin)) };
    });
    return { heatMax, copMax, points };
  }
  function line(points, key) {
    let started = false;
    return points.map(p => {
      if (p[key] === null) { started = false; return ''; }
      const command = started ? 'L' : 'M'; started = true;
      return command + p.x + ',' + p[key];
    }).join(' ');
  }
  function area(points, upper, lower) {
    const top = points.map(p => p.x + ',' + p[upper]);
    const bottom = points.slice().reverse().map(p => p.x + ',' + (lower ? p[lower] : PLOT.bottom));
    return 'M' + top.concat(bottom).join(' L') + ' Z';
  }
  function render(result, mode = 'capacity', options = {}) {
    const energy = mode === 'energy';
    const cooling = options.cooling === true;
    const { heatMax, copMax, points } = geometry(result, mode);
    const bins = result.bins;
    const auxiliary = result.backup === 'fuel' ? '燃料辅助供热' : '电辅补热';
    const prefix = (cooling ? 'seer-' : '') + (energy ? 'energy' : 'temperature');
    const areaPrefix = (cooling ? 'seer-' : '') + (energy ? 'energy-' : '');
    const efficiency = cooling ? 'EERbin' : 'COPbin';
    const title = cooling ? (energy ? '逐温度参考冷量' : '逐温度制冷能力与能效') : energy ? '逐温度供热量' : '逐温度供热能力与能效';
    const description = cooling
      ? (energy ? '横轴为室外温度，纵轴为分段参考冷量 kWh，按制冷需求功率乘分段小时数计算。' : '横轴为室外温度，左轴 kW 为制冷负荷和声明能力，右轴为 EERbin。')
      : energy
      ? '横轴为室外温度，纵轴为该温度分段供热量，单位 kWh，由供热功率乘以分段小时数计算。热泵供热量在下，' + auxiliary + '量堆叠在上。'
      : '横轴为室外温度，左轴为 kW，右轴为 COP。热泵供热在下，' + auxiliary + '堆叠在上；虚线显示热泵声明能力，紫线显示 COPbin。';
    const ticks = Array.from({ length: 5 }, (_, i) => {
      const f = i / 4, y = n(PLOT.bottom - f * (PLOT.bottom - PLOT.top));
      return '<line class="chart-grid" x1="62" x2="938" y1="' + y + '" y2="' + y + '"/>' +
        '<text class="chart-tick" text-anchor="end" x="52" y="' + (y + 5) + '">' + n(heatMax * f) + '</text>' +
        (energy ? '' : '<text class="chart-tick cop-tick" x="948" y="' + (y + 5) + '">' + n(copMax * f) + '</text>');
    }).join('');
    const step = Math.ceil((bins.length - 1) / 10);
    const temperatures = bins.map((b, i) => i % step && i !== bins.length - 1 ? '' :
      '<text class="chart-tick" text-anchor="middle" x="' + points[i].x + '" y="287">' + b.t + '</text>').join('');
    return '<svg id="' + prefix + '-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + WIDTH + ' ' + HEIGHT + '" role="img" aria-labelledby="' + prefix + '-chart-title ' + prefix + '-chart-desc">' +
      '<title id="' + prefix + '-chart-title">' + title + '</title><desc id="' + prefix + '-chart-desc">' + description + '</desc>' +
      '<text class="chart-axis-label" x="62" y="17">' + (energy ? (cooling ? '分段参考冷量（kWh）' : '分段供热量（kWh）') : (cooling ? '制冷负荷 / 能力（kW）' : '供热 / 能力（kW）')) + '</text>' +
      (energy ? '' : '<text class="chart-axis-label cop-tick" text-anchor="end" x="938" y="17">' + efficiency + '</text>') + ticks +
      '<path id="' + areaPrefix + 'hp-area" class="chart-hp-area" d="' + area(points,'heatPumpY') + '"/>' +
      (cooling ? '' : '<path id="' + areaPrefix + 'aux-area" class="chart-aux-area" d="' + area(points,'totalY','heatPumpY') + '"/>') +
      '<path class="chart-heat-edge" d="' + line(points,'heatPumpY') + '"/>' +
      (energy ? '' : '<path id="' + (cooling ? 'seer-' : '') + 'capacity-line" class="chart-capacity-line" d="' + line(points,'capacityY') + '"/><path id="' + (cooling ? 'seer-eer' : 'cop') + '-line" class="chart-cop-line" d="' + line(points,'copY') + '"/>') +
      '<line id="' + (cooling ? 'seer-' : '') + (energy ? 'energy-chart-cursor' : 'chart-cursor') + '" class="chart-cursor" x1="62" x2="62" y1="30" y2="266"/>' +
      '<line class="chart-baseline" x1="62" x2="938" y1="266" y2="266"/>' + temperatures +
      '<text class="chart-axis-label" text-anchor="middle" x="500" y="309">室外温度（°C）</text></svg>';
  }
  function coolingData(result) {
    return {bins:result.bins.map(b=>({t:b.t,h:b.h,load:b.load,capacity:b.capacity,hpHeat:b.load,sup:0,copbin:b.eerbin,heat:b.cooling}))};
  }
  return { WIDTH, HEIGHT, PLOT, geometry, render, coolingData };
});
