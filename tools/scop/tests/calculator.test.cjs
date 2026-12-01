const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../calculator.js');
const copy = x => JSON.parse(JSON.stringify(x));
function near(a,b,tolerance=1e-9) { assert.ok(Math.abs(a-b) <= tolerance, `${a} != ${b} (±${tolerance})`); }
function matched(climate='average', mode='heating') {
  const c=C.CLIMATES[climate];
  const x={name:'恒定COP校核',climate,mode,source:'air',control:'variable',designLoad:10,tbiv:c.design,tol:c.design,backup:'electric',fuelEfficiency:90,aux:{to:0,sb:0,off:0,ck:0},points:{}};
  for(const d of C.getPointDefinitions(x)) x.points[d.id]={capacity:C.loadAt(d.t,10,climate),cop:4,cd:0.9,method:'single'};
  return x;
}
test('Annex B hours and bin totals for all climates and both modes',()=>{
  for(const [key,total] of [['average',4910],['warmer',3590],['colder',6446]]) {
    const c=C.CLIMATES[key]; assert.equal(c.hours.reduce((s,v)=>s+v,0),total);
    near(c.start+c.hours.length-1,15);
    for(const mode of ['heating','reversible']) {
      const h=C.getHours(key,mode); near(h.hck,h.hto+h.hoff+h.hsb);
    }
  }
});
test('constant COP independently checks annual heating demand, annual energy and seasonal efficiency',()=>{
  for(const climate of Object.keys(C.CLIMATES)) for(const mode of ['heating','reversible']) {
    const x=matched(climate,mode), r=C.calculate(x);
    near(r.scopon,4); near(r.scop,4); near(r.qh,10*C.CLIMATES[climate].hhe); near(r.qhe,r.qh/4); near(r.eta,157);
    near(r.psup,0); near(r.electricity,r.qhe);
  }
});
test('Annex G input: point corrections and annual outputs with the confirmed per-bin tolerance',()=>{
  const r=C.calculate(C.example('g'));
  near(r.points.find(p=>p.id==='B').copbin,3.70,0.005);
  near(r.points.find(p=>p.id==='C').copbin,4.03,0.005);
  near(r.points.find(p=>p.id==='D').copbin,3.21,0.005);
  near(r.scopon,3.60294445116638,1e-10); near(r.scopnet,3.645885105526604,1e-10);
  // G.2 prints 23679 / 6582 but labels SCOPon 3.61; the ratio actually rounds to 3.60.
  near(23679/6582,3.60,0.005);
  const a=r.bins.find(b=>b.t===-7); near(a.hpHeat,a.load); near(a.sup,0);
  const b=r.bins.find(b=>b.t===-9); near(b.capacity,8.383333333333333); near(b.copbin,2.82);
  const h=r.bins.find(b=>b.t===15); const c=r.points.find(p=>p.id==='C'), d=r.points.find(p=>p.id==='D');
  near(h.copbin,d.copbin+(d.copbin-c.copbin)*3/5);
});
test('Annex H input: recomputed Cd and current per-bin tolerance outputs',()=>{
  const r=C.calculate(C.example('h'));
  near(r.scopon,3.8449029860549877,1e-10); near(r.scopnet,3.88003497912251,1e-10);
  // Table H.1 PCoff is printed to 0.01 kW; derived COPbin cannot exactly reproduce the printed 4.63.
  const d=r.points.find(p=>p.id==='D'); near(d.copbin,4.666521642249088,1e-10);
  near(d.cd,1-0.01/(10.38/4.82));
  assert.equal(r.f2,5); near(r.eta,r.scop/2.5*100-8);
});
test('user regression: fixed capacity close to demand at -9..-3°C does not create electric supplementary heat',()=>{
  const x={...C.example('g'),designLoad:8.12716,tbiv:-10,tol:-10,mode:'reversible',aux:{to:10,sb:10,off:10,ck:0},points:{}};
  for(const [id,capacity,cop] of [['E',8.13,3.19],['A',7.07,3.61],['B',4.5,5.43],['C',2.95,6.97],['D',3.42,7.98]]) x.points[id]={capacity,cop,cd:0.9};
  const r=C.calculate(x);
  for(const t of [-9,-8,-7,-6,-5,-4,-3]){const b=r.bins.find(b=>b.t===t);assert.ok(b.capacity<b.load);assert.equal(b.loadMatched,true);near(b.hpHeat,b.load);near(b.supElectric,0);}
  near(r.supElectric,0);near(r.psup,0);
  for(const id of ['E','A','B','C']){const p=r.points.find(p=>p.id===id);near(p.copbin,p.cop);assert.equal(p.degradationApplied,false);}
  assert.equal(r.points.find(p=>p.id==='D').degradationApplied,true);
});
test('fixed-capacity supply accepts 90% and 110% inclusively in all climates',()=>{
  for(const climate of Object.keys(C.CLIMATES))for(const ratio of [0.9,1,1.05,1.1]){
    const x=matched(climate);x.control='fixed';for(const p of Object.values(x.points))p.capacity*=ratio;
    const r=C.calculate(x);for(const b of r.bins){near(b.hpHeat,b.load);near(b.sup,0);assert.equal(b.loadMatched,true);}
    near(r.psup,0);
    near(r.scopon,4);
    for(const p of r.points){near(p.copbin,p.cop);near(p.cr,1);assert.equal(p.degradationApplied,false);}
  }
});
test('degradation begins strictly above 110%; smaller or insufficient capacity uses COPd',()=>{
  for(const ratio of [0.8,0.9,1,1.05,1.1,1.100001,1.2]){
    const x=matched();x.control='fixed';for(const p of Object.values(x.points))p.capacity*=ratio;
    const r=C.calculate(x);
    for(const p of r.points){
      if(ratio<=1.1){assert.equal(p.degradationApplied,false);near(p.copbin,4);near(p.cr,1);}
      else{assert.equal(p.degradationApplied,true);near(p.cr,1/ratio);near(p.copbin,4/(0.9+0.1*ratio));assert.ok(p.copbin<4);}
    }
  }
});
test('variable minimum step obeys the same strict 110% degradation threshold',()=>{
  for(const ratio of [1.05,1.1,1.100001]){
    const x=matched();for(const p of Object.values(x.points)){p.capacity*=ratio;p.method='minimum';}
    const r=C.calculate(x);for(const p of r.points){assert.equal(p.degradationApplied,ratio>1.1);near(p.copbin,ratio<=1.1?4:4/(0.9+0.1*ratio));}
  }
});
test('below 90% the actual deficit is supplied; tolerance never overrides TOL',()=>{
  const x=matched();x.control='fixed';for(const p of Object.values(x.points))p.capacity*=0.8999;
  const r=C.calculate(x);for(const b of r.bins){near(b.sup,b.load*0.1001);near(b.hpHeat+b.sup,b.load);assert.equal(b.loadMatched,false);}
  x.tol=-7;x.tbiv=-7;x.points.A={capacity:10,cop:4,cd:0.9};
  const limited=C.calculate(x);for(const b of limited.bins.filter(b=>b.t< -7)){near(b.hpHeat,0);near(b.sup,b.load);assert.equal(b.loadMatched,false);}
});
test('matched fuel segments also have zero fuel input, and CSV explains the supply decision',()=>{
  const x=matched();x.control='fixed';x.backup='fuel';for(const p of Object.values(x.points))p.capacity*=0.95;
  const r=C.calculate(x);near(r.fuelEnergy,0);const csv=C.toCSV(x,r);assert.ok(csv.includes('供热判定'));assert.ok(csv.includes('±10% 匹配，无辅助供热'));
});
test('auxiliary consumption uses W to kW and mode-specific Annex B hours',()=>{
  for(const climate of Object.keys(C.CLIMATES)) for(const mode of ['heating','reversible']) {
    const x=matched(climate,mode); x.aux={to:10,sb:100,off:2,ck:30}; const r=C.calculate(x), h=C.getHours(climate,mode);
    near(r.auxEnergy,(10*h.hto+100*h.hsb+2*h.hoff+30*h.hck)/1000); near(r.qhe,r.qh/4+r.auxEnergy);
    assert.ok(r.scop<r.scopon);
  }
});
test('fuel contribution including below TOL uses seasonal efficiency AND CC',()=>{
  const x=C.example('g'); x.tol=-7; x.tbiv=-6; x.backup='fuel'; x.fuelEfficiency=80;
  x.points.A={capacity:9.55,cop:3.26,cd:0.9};
  const r=C.calculate(x);
  const below=r.bins.find(b=>b.t===-8); near(below.hpElectric,0); near(below.fuel,below.h*below.load/0.8); near(below.energy,below.h*below.load/(0.8*2.5));
  for(const b of r.bins) near(b.energy,b.hpElectric+b.h*b.sup/(0.8*2.5));
  near(r.qhe,r.electricity+r.fuelEnergy/2.5); assert.ok(r.fuelEnergy>0);
});
test('same-temperature conditions share one input and do not divide by zero',()=>{
  const x=matched('warmer'); const defs=C.getPointDefinitions(x);
  assert.deepEqual(defs[0].ids,['B','E','F']); near(C.calculate(x).scop,4);
});
test('G is required only for air sources in colder climate below -20 °C',()=>{
  for(const source of ['air','exhaust','water','brine','dx']) for(const tol of [-22,-20,-15]) {
    const defs=C.getPointDefinitions({climate:'colder',source,tol,tbiv:-7});
    assert.equal(defs.some(p=>p.ids.includes('G')),['air','exhaust'].includes(source)&&tol< -20);
  }
});
test('ηs water pump deduction follows source type for every climate',()=>{
  for(const source of Object.keys(C.SOURCES)) {
    const x=matched(); x.source=source; const r=C.calculate(x);
    near(r.eta,['water','brine'].includes(source)?152:157);
  }
});
test('TOL clamping is explicit and raw input preserved',()=>{
  const r=C.calculate(C.example('g')); near(r.tol,-12); near(r.effectiveTol,-10);
});
test('variable capacity accepts exactly ±10%, rejects insufficient data outside tolerance',()=>{
  for(const ratio of [0.9,1.1]) {
    const x=matched(); for(const p of Object.values(x.points)) p.capacity*=ratio;
    const r=C.calculate(x); near(r.scop,4); assert.ok(r.bins.every(b=>b.sup<1e-9));
  }
  const x=matched(); x.points.C.capacity*=1.1001;
  assert.throws(()=>C.calculate(x),/超出 ±10%/);
  x.points.C.method='minimum'; assert.ok(C.calculate(x).scop<4);
});
test('two-step calculation interpolates electrical power, not COP',()=>{
  const x=matched(), p=x.points.C, load=p.capacity;
  Object.assign(p,{method:'bracket',capacity:load*0.5,cop:2,capacity2:load*1.5,cop2:6});
  const r=C.calculate(x), c=r.points.find(p=>p.ids.includes('C'));
  near(c.capacity,load); near(c.copbin,4); near(c.cr,1);
  x.points.C.capacity2=load*0.8;
  assert.throws(()=>C.calculate(x),/跨越目标负荷/);
});
test('variable below Tbiv cannot exceed heating load',()=>{
  const x=matched(); x.tbiv=-6; x.points.F={capacity:C.loadAt(-6,10,'average'),cop:4,cd:0.9}; x.points.E.capacity*=1.05;
  assert.throws(()=>C.calculate(x),/低于 Tbiv/);
});
test('Cd defaults to 0.9; zero and one are valid physical limits',()=>{
  for(const cd of ['',0,1]) {
    const x=C.example('g'); x.points.B.cd=cd;
    const r=C.calculate(x), p=r.points.find(p=>p.id==='B');
    const used=cd===''?0.9:cd; near(p.copbin,4*p.cr/(used*p.cr+1-used));
  }
});
test('input validation rejects missing, zero, nonfinite, invalid temperatures and Cd',()=>{
  for(const value of ['',0,-1,'Infinity',null,true]) {const x=C.example('g');x.designLoad=value;assert.throws(()=>C.calculate(x));}
  const mutations=[x=>x.tbiv=3,x=>x.tol=-6,x=>x.tbiv=-11,x=>x.points.C.cop=0,x=>x.points.A.cd=1.1,x=>x.aux.ck='',x=>x.aux.off=-1,x=>x.points.F.capacity=0];
  for(const mutate of mutations){const x=C.example('g');mutate(x);assert.throws(()=>C.calculate(x));}
});
test('nonpositive extrapolated COP is reported instead of silently capped',()=>{
  const x=C.example('g'); x.points.C.cop=20; x.points.D.cop=0.1;
  assert.throws(()=>C.calculate(x),/非正能力或 COP/);
});
test('fractional Tbiv/TOL interpolate without integer indexing',()=>{
  const x=C.example('g'); x.tbiv=-6.5; x.tol=-8.5; const r=C.calculate(x);
  near(r.points.find(p=>p.id==='E').t,-8.5); near(r.points.find(p=>p.id==='F').t,-6.5); near(r.bins.find(b=>b.t===-9).capacity,0);
});
test('pure calculation does not mutate inputs; CSV includes context and full precision',()=>{
  const x=C.example('g'); const before=copy(x); const r=C.calculate(x);assert.deepEqual(x,before);
  const csv=C.toCSV(x,r); assert.ok(csv.startsWith('\uFEFF'));assert.ok(csv.includes(String(r.qhe)));assert.ok(csv.includes('Pdesignh'));assert.ok(csv.includes('COPbin'));
});
