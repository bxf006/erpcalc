/* EN 14825:2022 Clause 5 / Annex D, water-based comfort cooling.
 * The project's confirmed >110% cycling trigger is retained for fixed units. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.SEERCalculator=api;})(typeof globalThis!=='undefined'?globalThis:this,function(){
  'use strict';
  const VERSION='1.3.0',CC=2.5;
  const HOURS=Object.freeze({
    average:{name:'平均气候',hce:600,hto:659,hsb:1377,hoff:0,hck:2036},
    warmer:{name:'温暖气候',hce:900,hto:767,hsb:1647,hoff:0,hck:2414},
    colder:{name:'寒冷气候',hce:300,hto:436,hsb:828,hoff:0,hck:1264}
  });
  const BIN_HOURS=Object.freeze([205,227,225,225,216,215,218,197,178,158,137,109,88,63,39,31,24,17,13,9,4,3,1,0]);
  const POINTS=Object.freeze([{id:'A',t:35},{id:'B',t:30},{id:'C',t:25},{id:'D',t:20}]);
  const SOURCES=Object.freeze({air:'室外空气—水',exhaust:'排风空气—水',water:'水—水',brine:'盐水—水'});
  const APPLICATIONS=Object.freeze({fixed:'风机盘管 · 固定出水 7°C',variable:'风机盘管 · 变出水温',floor:'地板制冷 · 出水 18°C'});
  class InputError extends Error{constructor(message,field){super(message);this.name='InputError';this.field=field;}}
  function number(v,label,field,min=0,exclusive=false){
    if(v===null||v===undefined||v===''||typeof v==='boolean'||(typeof v==='string'&&!v.trim())||!Number.isFinite(Number(v)))throw new InputError('请填写'+label+'。',field);
    const n=Number(v);if(exclusive?n<=min:n<min)throw new InputError(label+'必须'+(exclusive?'大于 ':'不小于 ')+min+'。',field);return n;
  }
  const tolerance=(a,b)=>1e-10*Math.max(1,a,b);
  const matched=(capacity,load)=>capacity>=load*0.9-tolerance(capacity,load)&&capacity<=load*1.1+tolerance(capacity,load);
  function loadAt(t,designLoad){return Math.max(0,designLoad*(t-16)/19);}
  function waterTemperature(id,application){return application==='floor'?18:application==='variable'?{A:7,B:8.5,C:10,D:11.5}[id]:7;}
  function interpolate(points,t,key,clamp){
    const sorted=points.slice().sort((a,b)=>a.t-b.t);
    if(clamp&&t<=20)return sorted[0][key];if(clamp&&t>=35)return sorted[3][key];
    const exact=sorted.find(p=>p.t===t);if(exact)return exact[key];
    const hi=sorted.findIndex(p=>p.t>t);const a=hi===-1?sorted[2]:hi===0?sorted[0]:sorted[hi-1],b=hi===-1?sorted[3]:hi===0?sorted[1]:sorted[hi];
    return a[key]+(b[key]-a[key])*(t-a.t)/(b.t-a.t);
  }
  function calculate(input){
    if(!input||typeof input!=='object')throw new InputError('制冷工况无效。');
    if(!Object.hasOwn(HOURS,input.climate))throw new InputError('请选择制冷气候。','cool-climate');
    if(!Object.hasOwn(SOURCES,input.source))throw new InputError('请选择机组类型。','cool-source');
    if(!['fixed','variable'].includes(input.control))throw new InputError('请选择容量调节方式。','cool-control');
    if(!['cooling','reversible'].includes(input.mode))throw new InputError('请选择制冷运行模式。','cool-mode');
    if(!Object.hasOwn(APPLICATIONS,input.application))throw new InputError('请选择出水温应用。','cool-application');
    if(['water','brine'].includes(input.source)&&!['ground','tower','dry'].includes(input.sourceApplication))throw new InputError('请选择水侧应用。','cool-sourceApplication');
    const designLoad=number(input.designLoad,'Pdesignc（kW）','cool-designLoad',0,true),hours=HOURS[input.climate];
    const aux={};for(const key of ['to','sb','off','ck'])aux[key]=number(input.aux?.[key],key.toUpperCase()+' 功率（W）','cool-aux-'+key);
    const points=POINTS.map(def=>{
      const p=input.points?.[def.id];const field=key=>'cool-point-'+def.id+'-'+key;
      if(!p)throw new InputError('请填写 '+def.id+' 点性能数据。',field('eer'));
      const load=loadAt(def.t,designLoad);
      let capacity=number(p.capacity,def.id+' 点声明能力',field('capacity'),0,true),eer=number(p.eer,def.id+' 点 EERd',field('eer'),0,true);
      const cdDefault=p.cd===undefined||p.cd===null||p.cd==='';const cd=cdDefault?0.9:number(p.cd,def.id+' 点 Cd',field('cd'));
      if(cd>1)throw new InputError(def.id+' 点 Cd 应在 0～1 之间。',field('cd'));
      let cr=1,eerbin=eer,degradationApplied=false,method='≤110%，直接采用 EERd';
      if(def.id==='A'){
        if(Math.abs(capacity-designLoad)>tolerance(capacity,designLoad))throw new InputError('A 点能力应等于 Pdesignc，EERd 应对应该设计负荷。','cool-designLoad');
        capacity=designLoad;method='设计点，直接采用 EERd';
      }else if(input.control==='variable'&&p.method==='bracket'){
        const capacity2=number(p.capacity2,def.id+' 点另一档能力',field('capacity2'),0,true),eer2=number(p.eer2,def.id+' 点另一档 EERd',field('eer2'),0,true);
        if(Math.abs(capacity-capacity2)<1e-10||load<Math.min(capacity,capacity2)||load>Math.max(capacity,capacity2))throw new InputError(def.id+' 点两档能力必须跨越目标负荷。',field('capacity2'));
        const power=capacity/eer+(capacity2/eer2-capacity/eer)*(load-capacity)/(capacity2-capacity);
        capacity=load;eer=load/power;eerbin=eer;method='两档输入功率插值';
      }else{
        if(input.control==='variable'&&!['single','minimum'].includes(p.method||'single'))throw new InputError('测试方式无效。',field('method'));
        if(capacity<0.9*load-tolerance(capacity,load))throw new InputError(def.id+' 点能力低于需求的 90%。请更正负荷/性能数据，或录入跨负荷的两档测试。',field('capacity'));
        if(!matched(capacity,load)){
          if(input.control==='variable'&&p.method!=='minimum')throw new InputError(def.id+' 点超出 ±10%。请录入两档测试或确认最小档循环。',field('method'));
          cr=load/capacity;eerbin=eer*cr/(cd*cr+1-cd);degradationApplied=true;method=input.control==='fixed'?'定频循环修正':'最小档循环修正';
        }
      }
      return {...def,load,capacity,eer,cd,cdDefault,cr,eerbin,degradationApplied,method,waterOut:waterTemperature(def.id,input.application)};
    });
    const bins=BIN_HOURS.map((h,i)=>{
      const t=17+i,load=loadAt(t,designLoad),capacity=interpolate(points,t,'capacity',false),eerbin=interpolate(points,t,'eerbin',true);
      if(!(capacity>0)||!(eerbin>0)||!Number.isFinite(capacity)||!Number.isFinite(eerbin))throw new InputError(t+'°C 的能力/EER 插值无效，请检查性能数据。','cool-points-table');
      return {t,h,load,capacity,eerbin,cooling:h*load,energy:h*load/eerbin};
    });
    const binCooling=bins.reduce((s,b)=>s+b.cooling,0),binEnergy=bins.reduce((s,b)=>s+b.energy,0),seeron=binCooling/binEnergy;
    const qc=designLoad*hours.hce,auxEnergy=(hours.hto*aux.to+hours.hsb*aux.sb+hours.hoff*aux.off+hours.hck*aux.ck)/1000,qce=qc/seeron+auxEnergy,seer=qc/qce;
    const f2=['water','brine'].includes(input.source)&&input.sourceApplication==='ground'?5:0,eta=seer/CC*100-3-f2;
    if(![qc,qce,seeron,seer,eta].every(Number.isFinite))throw new InputError('制冷输入导致无效结果，请检查数值范围。');
    return {version:VERSION,cc:CC,...Object.fromEntries(['climate','source','control','mode','application','sourceApplication'].map(k=>[k,input[k]])),designLoad,hours,points,bins,binCooling,binEnergy,seeron,seer,qc,qce,auxEnergy,activeEnergy:qc/seeron,f1:3,f2,eta};
  }
  function example(kind='demo'){
    const input={name:kind==='constant'?'恒定 EER 校核':'水系统制冷演示（构造数据）',climate:'average',source:'air',control:'fixed',mode:'reversible',application:'fixed',sourceApplication:'ground',designLoad:10,aux:{to:kind==='constant'?0:10,sb:kind==='constant'?0:5,off:0,ck:0},points:{}};
    const values={A:[10,3.6],B:[8.2,4.2],C:[6.5,5],D:[5,5.5]};
    for(const def of POINTS){const [capacity,eer]=kind==='constant'?[loadAt(def.t,10),4]:values[def.id];input.points[def.id]={capacity,eer,cd:0.9,method:'single'};}
    return input;
  }
  function csv(input,r){
    const rows=[['EN 14825:2022 SEER','版本',VERSION],['工况',input.name||'未命名'],['气候小时表',HOURS[r.climate].name],['机组类型',SOURCES[r.source]],['水侧应用',r.sourceApplication],['出水温应用',APPLICATIONS[r.application]],['容量调节',r.control],['运行模式',r.mode],['Pdesignc (kW)',r.designLoad],['CC',CC],['F1 (百分点)',r.f1],['F2 (百分点)',r.f2],...Object.entries(r.hours).filter(([k])=>k!=='name').map(([k,v])=>[k.toUpperCase(),v]),...Object.entries(input.aux).map(([k,v])=>['P'+k.toUpperCase()+' (W)',v]),['SEERon',r.seeron],['SEER',r.seer],['ηs,c (%)',r.eta],['QC (kWh)',r.qc],['QCE (kWh)',r.qce],['辅助模式 (kWh)',r.auxEnergy],[],['测试点','环温 °C','目标负荷 kW','采用能力 kW','EERd','Cd','CR（仅衰减）','EERbin','处理','原始能力1','原始EER1','原始能力2','原始EER2']];
    for(const p of r.points){const raw=input.points[p.id];rows.push([p.id,p.t,p.load,p.capacity,p.eer,p.cd,p.degradationApplied?p.cr:null,p.eerbin,p.method,raw.capacity,raw.eer,raw.capacity2,raw.eer2]);}
    rows.push([],['Tj °C','hj h','制冷负荷 kW','声明能力 kW','EERbin','分段参考冷量 kWh','分段耗电 kWh']);for(const b of r.bins)rows.push([b.t,b.h,b.load,b.capacity,b.eerbin,b.cooling,b.energy]);
    return '\uFEFF'+rows.map(row=>row.map(v=>'"'+String(v??'').replaceAll('"','""')+'"').join(',')).join('\r\n');
  }
  return {VERSION,CC,HOURS,BIN_HOURS,POINTS,SOURCES,APPLICATIONS,InputError,loadAt,waterTemperature,calculate,example,toCSV:csv};
});
