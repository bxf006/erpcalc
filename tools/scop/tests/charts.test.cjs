const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../calculator.js');
const Chart=require('../charts.js');
test('chart auxiliary area is stacked above heat pump, with total height representing demand',()=>{
  const r=C.calculate(C.example('g')),g=Chart.geometry(r),height=Chart.PLOT.bottom-Chart.PLOT.top;
  r.bins.forEach((b,i)=>{
    const p=g.points[i];assert.ok(p.totalY<=p.heatPumpY+0.001);assert.ok(p.heatPumpY<=Chart.PLOT.bottom);
    assert.ok(Math.abs((p.heatPumpY-p.totalY)/height*g.heatMax-b.sup)<0.001);
    assert.ok(Math.abs((Chart.PLOT.bottom-p.totalY)/height*g.heatMax-b.load)<0.001);
  });
});
test('zero supplementary heat produces zero thickness; raw capacity line remains separate',()=>{
  const r=C.calculate(C.example('g')),g=Chart.geometry(r);const i=r.bins.findIndex(b=>b.t===-7);
  assert.equal(g.points[i].totalY,g.points[i].heatPumpY);assert.notEqual(g.points[i].capacityY,g.points[i].heatPumpY);
});
test('chart supports every climate without nonfinite paths and uses separate COP scale',()=>{
  for(const key of ['g','h']){
    const r=C.calculate(C.example(key)),svg=Chart.render(r);assert.ok(!/NaN|Infinity|undefined/.test(svg));assert.ok(svg.includes('id="cop-line"'));assert.ok(svg.includes('viewBox="0 0 1000 310"'));
    const g=Chart.geometry(r);r.bins.forEach((b,i)=>assert.ok(Math.abs((Chart.PLOT.bottom-g.points[i].copY)/(Chart.PLOT.bottom-Chart.PLOT.top)*g.copMax-b.copbin)<0.001));
  }
});
test('below TOL is fully auxiliary, COP has no fabricated zero efficiency; fuel gets its own label',()=>{
  const x=C.example('g');x.tol=-7;x.backup='fuel';const r=C.calculate(x),g=Chart.geometry(r),svg=Chart.render(r);
  assert.equal(g.points[0].heatPumpY,Chart.PLOT.bottom);assert.equal(g.points[0].copY,null);assert.ok(svg.includes('燃料辅助供热'));
});
test('energy chart multiplies supply power by bin hours and preserves heat totals',()=>{
  for(const input of [C.example('g'),C.example('h'),{...C.example('g'),climate:'warmer',tbiv:2,tol:2}]){
    const r=C.calculate(input),g=Chart.geometry(r,'energy'),height=Chart.PLOT.bottom-Chart.PLOT.top;
    let total=0;
    r.bins.forEach((b,i)=>{
      const p=g.points[i],hp=(Chart.PLOT.bottom-p.heatPumpY)/height*g.heatMax,sup=(p.heatPumpY-p.totalY)/height*g.heatMax;
      // SVG coordinates are rounded to 0.001px; use the corresponding physical tolerance.
      const tolerance=g.heatMax/height*0.0011;
      assert.ok(Math.abs(hp-b.hpHeat*b.h)<tolerance);
      assert.ok(Math.abs(sup-b.sup*b.h)<tolerance);
      assert.ok(p.totalY<=p.heatPumpY+0.001);assert.equal(p.copY,null);
      total+=(b.hpHeat+b.sup)*b.h;
    });
    assert.ok(Math.abs(total-r.binHeat)<1e-8);
  }
});
test('energy and capacity charts have independent SVG IDs and appropriate axes',()=>{
  const r=C.calculate(C.example('g')),power=Chart.render(r),energy=Chart.render(r,'energy');
  const powerIDs=new Set([...power.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
  const energyIDs=[...energy.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  assert.ok(energyIDs.every(id=>!powerIDs.has(id)));assert.ok(energy.includes('分段供热量（kWh）'));
  assert.ok(!energy.includes('id="cop-line"'));assert.ok(!energy.includes('id="capacity-line"'));
  assert.ok(!/NaN|Infinity|undefined/.test(energy));
});
test('energy chart handles zero supplement and below-TOL full supplement including fuel',()=>{
  const x=C.example('g');x.tol=-7;x.backup='fuel';const r=C.calculate(x),g=Chart.geometry(r,'energy');
  assert.equal(g.points[0].heatPumpY,Chart.PLOT.bottom);
  const matched=r.bins.findIndex(b=>b.t===2);assert.equal(g.points[matched].heatPumpY,g.points[matched].totalY);
  assert.ok(Chart.render(r,'energy').includes('燃料辅助供热量'));
});
