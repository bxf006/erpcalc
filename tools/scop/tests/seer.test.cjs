const {test}=require('node:test');
const assert=require('node:assert/strict');
const C=require('../seer-calculator.js');
const Charts=require('../charts.js');
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9*Math.max(1,Math.abs(b)),`${a} ≠ ${b}`);

test('cooling bins and all three annual hour tables follow Annex D',()=>{
  assert.equal(C.BIN_HOURS.length,24);assert.equal(C.BIN_HOURS.reduce((s,v)=>s+v,0),2602);
  assert.deepEqual(C.HOURS.average,{name:'平均气候',hce:600,hto:659,hsb:1377,hoff:0,hck:2036});
  assert.deepEqual(C.HOURS.warmer,{name:'温暖气候',hce:900,hto:767,hsb:1647,hoff:0,hck:2414});
  assert.deepEqual(C.HOURS.colder,{name:'寒冷气候',hce:300,hto:436,hsb:828,hoff:0,hck:1264});
  const r=C.calculate(C.example('constant'));assert.deepEqual([r.bins[0].t,r.bins.at(-1).t,r.bins.at(-1).h],[17,40,0]);
});

test('constant EER gives the analytic SEER and annual cooling energy in every climate',()=>{
  for(const climate of Object.keys(C.HOURS)){
    const input=C.example('constant');input.climate=climate;const r=C.calculate(input);
    close(r.seeron,4);close(r.seer,4);close(r.eta,157);close(r.qc,10*C.HOURS[climate].hce);close(r.qce,r.qc/4);
    close(r.binCooling,10*18124/19);close(r.binEnergy,r.binCooling/4);
  }
});

test('auxiliary powers use W and climate hours, with identical cooling/reversible hours',()=>{
  for(const climate of Object.keys(C.HOURS)){
    const input=C.example('constant');input.climate=climate;input.aux={to:10,sb:5,off:100,ck:3};
    const r=C.calculate(input),h=C.HOURS[climate],expected=(h.hto*10+h.hsb*5+h.hck*3)/1000;
    close(r.auxEnergy,expected);close(r.qce,r.qc/4+expected);close(r.seer,r.qc/r.qce);
    input.mode='cooling';assert.deepEqual(C.calculate(input).hours,r.hours);
  }
});

test('A equals design load; B/C/D at 90%, 100% and 110% retain EERd',()=>{
  for(const ratio of [0.9,1,1.1]){
    const input=C.example('constant');for(const id of ['B','C','D'])input.points[id].capacity*=ratio;
    const r=C.calculate(input);for(const p of r.points){assert.equal(p.degradationApplied,false);assert.equal(p.cr,1);assert.equal(p.eerbin,4);}
  }
  const input=C.example('constant');input.points.A.capacity=11;assert.throws(()=>C.calculate(input),/A 点能力应等于/);
});

test('cycling starts strictly above 110% and uses the water-system equation with default Cd',()=>{
  const input=C.example('constant');const load=C.loadAt(30,10);input.points.B.capacity=load*1.100001;input.points.B.cd='';
  const p=C.calculate(input).points[1],cr=1/1.100001;
  assert.equal(p.degradationApplied,true);assert.equal(p.cdDefault,true);assert.equal(p.cd,0.9);close(p.cr,cr);close(p.eerbin,4*cr/(0.9*cr+0.1));
  input.points.B.cd=0;close(C.calculate(input).points[1].eerbin,4*cr);
  input.points.B.cd=1;close(C.calculate(input).points[1].eerbin,4);
});

test('insufficient single-test cooling capacity is rejected instead of inventing electric backup',()=>{
  for(const control of ['fixed','variable']){
    const input=C.example('constant');input.control=control;input.points.C.capacity*=0.8999;
    assert.throws(()=>C.calculate(input),/低于需求的 90%/);
  }
});

test('variable capacity requires a confirmed minimum or power interpolation outside tolerance',()=>{
  const input=C.example('constant');input.control='variable';input.points.B.capacity*=1.2;
  assert.throws(()=>C.calculate(input),/确认最小档循环/);
  input.points.B.method='minimum';const p=C.calculate(input).points[1];assert.equal(p.degradationApplied,true);close(p.cr,1/1.2);
  input.points.B={capacity:5,eer:3,capacity2:10,eer2:5,method:'bracket',cd:0.9};
  const q=C.calculate(input).points[1],load=C.loadAt(30,10),power=5/3+(10/5-5/3)*(load-5)/5;
  close(q.capacity,load);close(q.eerbin,load/power);assert.equal(q.degradationApplied,false);
  input.points.B.capacity2=6;assert.throws(()=>C.calculate(input),/必须跨越目标负荷/);
});

test('corrected EER interpolates internally and remains at A/D outside 20–35°C',()=>{
  const r=C.calculate(C.example()),at=t=>r.bins.find(b=>b.t===t),p=id=>r.points.find(p=>p.id===id);
  for(const t of [17,18,19,20])close(at(t).eerbin,p('D').eerbin);
  for(const t of [35,36,37,38,39,40])close(at(t).eerbin,p('A').eerbin);
  close(at(27).eerbin,p('C').eerbin+(p('B').eerbin-p('C').eerbin)*2/5);
  close(at(17).capacity,4.1);close(at(40).capacity,11.8);
  close(r.binCooling,r.bins.reduce((s,b)=>s+b.h*b.load,0));close(r.seeron,r.binCooling/r.binEnergy);
});

test('F2 is five points only for ground-coupled water and brine sources',()=>{
  for(const source of Object.keys(C.SOURCES))for(const sourceApplication of ['ground','tower','dry']){
    const input=C.example('constant');Object.assign(input,{source,sourceApplication});const r=C.calculate(input);
    const f2=['water','brine'].includes(source)&&sourceApplication==='ground'?5:0;assert.equal(r.f2,f2);close(r.eta,157-f2);
  }
});

test('water temperature application uses the cooling test table values',()=>{
  assert.deepEqual(C.POINTS.map(p=>C.waterTemperature(p.id,'variable')),[7,8.5,10,11.5]);
  for(const p of C.POINTS){assert.equal(C.waterTemperature(p.id,'fixed'),7);assert.equal(C.waterTemperature(p.id,'floor'),18);}
});

test('cooling numeric validation rejects missing, nonfinite, negative and invalid Cd values',()=>{
  for(const v of ['',null,Infinity,'abc',false,0,-1]){const input=C.example();input.designLoad=v;assert.throws(()=>C.calculate(input),C.InputError);}
  for(const v of [-0.1,1.1,'bad']){const input=C.example();input.points.C.cd=v;assert.throws(()=>C.calculate(input),C.InputError);}
  const input=C.example();delete input.points.D;assert.throws(()=>C.calculate(input),/D 点性能/);
});

test('cooling SVGs use separate IDs and cooling labels and do not add a heat backup area',()=>{
  const r=C.calculate(C.example()),data=Charts.coolingData(r),svg=Charts.render(data,'capacity',{cooling:true}),energy=Charts.render(data,'energy',{cooling:true});
  assert.ok(svg.includes('seer-eer-line'));assert.ok(svg.includes('制冷负荷 / 能力（kW）'));assert.ok(energy.includes('分段参考冷量（kWh）'));
  for(const text of ['aux-area','电辅','供热','COPbin'])assert.ok(!svg.includes(text)&&!energy.includes(text));
  const ids=s=>[...s.matchAll(/id="([^"]+)"/g)].map(m=>m[1]);assert.equal(new Set([...ids(svg),...ids(energy)]).size,ids(svg).length+ids(energy).length);
  const g=Charts.geometry(data,'energy');data.bins.forEach((b,i)=>{close(b.hpHeat*b.h,r.bins[i].cooling);assert.equal(g.points[i].totalY,g.points[i].heatPumpY);});
});

test('cooling CSV includes full precision, raw tests, hours and every temperature bin',()=>{
  const input=C.example(),r=C.calculate(input),csv=C.toCSV(input,r);
  assert.ok(csv.startsWith('\uFEFF'));for(const text of [String(r.seeron),String(r.qce),'EERbin','Pdesignc','HCE','原始能力1','参考冷量'])assert.ok(csv.includes(text));
  assert.ok(csv.includes('"17","205"'));assert.ok(csv.includes('"40","0"'));assert.ok(!csv.includes('SCOPon'));
});
