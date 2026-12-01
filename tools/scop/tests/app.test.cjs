// Offline DOM fixture: verifies event transitions and serialized file contents.
// Does not stand in for native file picker, browser download or print rendering QA.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const C=require('../calculator.js');
const Cooling=require('../seer-calculator.js');
const Charts=require('../charts.js');
const dir=path.resolve(__dirname,'..');
const html=fs.readFileSync(path.join(dir,'index.html'),'utf8');
const script=fs.readFileSync(path.join(dir,'app.js'),'utf8');
function harness(dual=false,historyApi=null){
  const elements={}, downloads=[], events={}; let confirm=true, printOpen=[];
  class Element{
    constructor(tag='div'){this.tagName=tag;this.value='';this.hidden=false;this.disabled=false;this.dataset={};this.attrs={};this.handlers={};this.generated=[];this.textContent='';this.open=false;this.files=[];
      const classes=new Set();this.classList={add:(...v)=>v.forEach(x=>classes.add(x)),remove:(...v)=>v.forEach(x=>classes.delete(x)),contains:x=>classes.has(x)};
    }
    set value(value){this._value=String(value);}
    get value(){return this._value;}
    set innerHTML(value){this.markup=String(value);for(const id of this.generated)delete elements[id];this.generated=parse(this.markup);}
    get innerHTML(){return this.markup||'';}
    setAttribute(k,v){this.attrs[k]=v;}
    removeAttribute(k){delete this.attrs[k];}
    addEventListener(k,f){(this.handlers[k]||=[]).push(f);}
    async dispatch(k,extra={}){for(const f of this.handlers[k]||[])await f({target:this,preventDefault(){},...extra});}
    click(){if(this.tagName==='a'){downloads.push({filename:this.download,blob:blobs.get(this.href)});return;}return this.dispatch('click');}
    append(){} remove(){} focus(){this.focused=true;}
    querySelectorAll(selector){if(selector==='details')return this.id==='cool-details'?coolDetails:details;return Object.values(elements).filter(e=>e.attrs['aria-invalid']==='true'&&(this.id==='cooling-panel'?e.id.startsWith('cool-'):!e.id.startsWith('cool-')));}
  }
  function parse(source){
    const ids=[];
    for(const m of source.matchAll(/<([a-z][\w-]*)\b([^>]*\bid="([^"]+)"[^>]*)>/gi)){
      const [,tag,attrs,id]=m; const el=new Element(tag);el.id=id;
      el.value=(attrs.match(/\bvalue="([^"]*)"/)||[])[1]||'';el.hidden=/\bhidden(?:\s|$|=)/.test(attrs);el.disabled=/\bdisabled(?:\s|$|=)/.test(attrs);
      if(attrs.includes('data-point-method'))el.dataset.pointMethod='true';
      if(attrs.includes('data-seer-method'))el.dataset.seerMethod='true';
      el.readOnly=/\breadonly\b/.test(attrs);
      if(tag==='select'){
        const block=source.slice(m.index+m[0].length).split('</select>')[0];
        const options=[...block.matchAll(/<option\b([^>]*)>/g)];const selected=options.find(x=>/\bselected\b/.test(x[1]))||options[0];
        el.value=(selected?.[1].match(/value="([^"]*)"/)||[])[1]||'';
      }
      elements[id]=el;ids.push(id);
    }
    return ids;
  }
  parse(html);
  const body=new Element('body'), details=[new Element('details'),new Element('details')],coolDetails=[new Element('details'),new Element('details')],blobs=new Map();
  class FakeURL{static createObjectURL(blob){const key='blob:'+blobs.size;blobs.set(key,blob);return key;}static revokeObjectURL(key){blobs.delete(key);}}
  const document={body,getElementById:id=>elements[id]||null,querySelectorAll:()=>Object.values(elements).filter(e=>e.attrs['aria-invalid']==='true'),createElement:tag=>new Element(tag)};
  const window={SCOPCalculator:C,SEERCalculator:Cooling,SCOPCharts:Charts,confirm:()=>confirm,addEventListener:(k,f)=>(events[k]||=[]).push(f),print:()=>{for(const f of events.beforeprint||[])f();printOpen=details.map(d=>d.open);for(const f of events.afterprint||[])f();}};
  if(historyApi)window.EN14825History=historyApi;
  const context=vm.createContext({window,document,Blob,URL:FakeURL,setTimeout:()=>0});
  vm.runInContext(script,context,{filename:'app.js'});
  if(dual)for(const name of ['seer-app.js','tabs.js'])vm.runInContext(fs.readFileSync(path.join(dir,name),'utf8'),context,{filename:name});
  const change=async(id,value)=>{elements[id].value=String(value);const form=id.startsWith('cool-')?'cool-form':'calculator-form';for(const type of ['input','change'])for(const f of elements[form].handlers[type]||[])await f({target:elements[id],preventDefault(){}});};
  const submit=()=>elements['calculator-form'].dispatch('submit');
  const importFile=async content=>{elements['json-file'].files=[{size:content.length,text:async()=>content}];await elements['json-file'].dispatch('change');};
  const importCool=async content=>{elements['cool-json-file'].files=[{size:content.length,text:async()=>content}];await elements['cool-json-file'].dispatch('change');};
  return {e:elements,downloads,change,submit,submitCool:()=>elements['cool-form'].dispatch('submit'),importFile,importCool,details,coolDetails,body,document,setConfirm:v=>confirm=v,get printOpen(){return printOpen;}};
}
test('app loads blank, runs G/H examples and invalidates changed results',async()=>{
  const h=harness(); assert.equal(h.e['export-csv'].disabled,true);
  await h.e['example-g'].click();assert.equal(h.e['result-scopon'].textContent,'3.603');assert.equal(h.e['export-csv'].disabled,false);
  await h.change('aux-ck',10);assert.equal(h.e['export-csv'].disabled,true);assert.equal(h.e['calculation-details'].hidden,true);
  await h.submit();assert.equal(h.e['result-qhe'].textContent,'6,609.9');
  await h.e['example-h'].click();assert.equal(h.e['result-scopon'].textContent,'3.845');assert.equal(h.e.tol.disabled,true);
});

test('successful SCOP and SEER calculations save separate snapshots; restoring does not append duplicates',async()=>{
  const scopes={};
  const historyApi={mount(options){const state=scopes[options.scope]={options,saved:[],cleared:0};return{save(data){state.saved.push(JSON.parse(JSON.stringify(data)));},touch(){},clearCurrent(){state.cleared++;}};}};
  const h=harness(true,historyApi);
  await h.e['example-g'].click();await h.e['example-h'].click();
  await h.e['cool-example-demo'].click();await h.e['cool-example-constant'].click();
  assert.equal(scopes['scop-heating'].saved.length,2);assert.equal(scopes['scop-cooling'].saved.length,2);
  await h.change('point-C-cop',0);await h.submit();assert.equal(scopes['scop-heating'].saved.length,2);
  scopes['scop-heating'].options.restore(scopes['scop-heating'].saved[0]);
  assert.equal(h.e.designLoad.value,'11.46');assert.equal(h.e['result-scop'].textContent,'3.603');assert.equal(h.e['export-csv'].disabled,false);
  scopes['scop-cooling'].options.restore(scopes['scop-cooling'].saved[0]);
  assert.equal(h.e['cool-result-seer'].textContent,'4.488');assert.equal(scopes['scop-cooling'].saved.length,2);
  await h.e.reset.click();assert.equal(scopes['scop-heating'].cleared,1);assert.equal(scopes['scop-heating'].saved.length,2);
});
test('CSV and JSON serialization contain current full-precision results and can round trip',async()=>{
  const h=harness();await h.e['example-g'].click();
  await h.e['export-csv'].click();let csv=await h.downloads[0].blob.text();assert.ok(csv.includes('6571.391904844733'));assert.ok(csv.includes('Pdesignh'));
  await h.e['save-json'].click();const json=await h.downloads[1].blob.text();assert.equal(JSON.parse(json).format,'en14825-scop-case');
  await h.e['example-h'].click();await h.importFile(json);assert.equal(h.e.designLoad.value,'11.46');assert.equal(h.e['export-csv'].disabled,true);
  await h.submit();assert.equal(h.e['result-scopon'].textContent,'3.603');
});
test('import rejects malformed and nested input without replacing the current case',async()=>{
  const h=harness();await h.e['example-g'].click();await h.e['save-json'].click();const saved=JSON.parse(await h.downloads[0].blob.text());
  for(const bad of ['{bad',JSON.stringify({...saved,input:{...saved.input,climate:'constructor'}}),JSON.stringify({...saved,input:{...saved.input,points:{A:{capacity:{nested:1}}}}})]){
    await h.importFile(bad);assert.equal(h.e['form-error'].hidden,false);assert.equal(h.e.designLoad.value,'11.46');
  }
});
test('incomplete draft JSON saves/imports without pretending to be a calculated case',async()=>{
  const h=harness();await h.e['save-json'].click();const saved=await h.downloads[0].blob.text();await h.importFile(saved);
  assert.equal(h.e.designLoad.value,'');assert.equal(h.e['export-csv'].disabled,true);await h.submit();assert.equal(h.e['form-error'].hidden,false);
});
test('input errors focus the offending field and do not enable export',async()=>{
  const h=harness();await h.e['example-g'].click();await h.change('point-C-cop','0');await h.submit();
  assert.equal(h.e['point-C-cop'].attrs['aria-invalid'],'true');assert.equal(h.e['point-C-cop'].focused,true);assert.equal(h.e['export-csv'].disabled,true);
});
test('print expands details temporarily and reset obeys cancellation',async()=>{
  const h=harness();await h.e['example-g'].click();await h.e.print.click();assert.deepEqual(h.printOpen,[true,true]);assert.ok(h.details.every(d=>!d.open));
  h.setConfirm(false);await h.e.reset.click();assert.equal(h.e['result-scopon'].textContent,'3.603');
  h.setConfirm(true);await h.e.reset.click();assert.equal(h.e['result-scopon'].textContent,'—');assert.equal(h.e.designLoad.value,'');
});
test('chart renders stacked SVG and the temperature slider changes readout without invalidating results',async()=>{
  const h=harness();await h.e['example-g'].click();assert.ok(h.e['temperature-chart'].innerHTML.includes('id="aux-area"'));
  h.e['temperature-index'].value='3';await h.e['temperature-index'].dispatch('input');
  assert.ok(h.e['chart-readout'].innerHTML.includes('−7 °C'));assert.ok(h.e['chart-readout'].innerHTML.includes('电辅补热 0.000 kW'));assert.equal(h.e['export-csv'].disabled,false);
});
test('temperature input immediately merges coincident E/F rows and chart slider bubbling stays read-only',async()=>{
  const h=harness();await h.e['example-g'].click();h.e.tbiv.value='-10';
  for(const f of h.e['calculator-form'].handlers.input)await f({target:h.e.tbiv});
  assert.ok(h.e['points-body'].innerHTML.includes('E/F'));assert.equal(h.e['point-F-capacity'],undefined);
  await h.submit();assert.equal(h.e['temperature-chart-panel'].hidden,false);
  for(const f of h.e['calculator-form'].handlers.input)await f({target:h.e['temperature-index']});
  for(const f of h.e['calculator-form'].handlers.change)await f({target:h.e['temperature-index']});
  assert.equal(h.e['export-csv'].disabled,false);assert.equal(h.e['temperature-chart-panel'].hidden,false);
});
test('variable bracket controls retain their two tests when rendering and exporting',async()=>{
  const h=harness();await h.e['example-g'].click();await h.change('control','variable');await h.change('point-C-method','bracket');
  assert.ok(h.e['point-C-capacity2']);await h.change('point-C-capacity',2);await h.change('point-C-cop',2);await h.change('point-C-capacity2',6);await h.change('point-C-cop2',6);
  await h.e['save-json'].click();const saved=JSON.parse(await h.downloads[0].blob.text());assert.equal(saved.input.points.C.method,'bracket');assert.equal(saved.input.points.C.capacity2,'6');
});
test('energy inspection shows kWh, synchronizes both charts, and invalidates together on edits',async()=>{
  const h=harness();await h.e['example-g'].click();
  assert.equal(h.e['energy-chart-panel'].hidden,false);assert.ok(h.e['energy-chart'].innerHTML.includes('id="energy-aux-area"'));
  h.e['energy-temperature-index'].value='1';await h.e['energy-temperature-index'].dispatch('input');
  assert.equal(h.e['temperature-index'].value,'1');assert.ok(h.e['energy-chart-readout'].innerHTML.includes('−9 °C'));
  assert.ok(h.e['energy-chart-readout'].innerHTML.includes('分段小时 25 h'));
  assert.ok(h.e['energy-chart-readout'].innerHTML.includes('热泵供热 209.583 kWh'));
  for(const kind of ['input','change'])for(const f of h.e['calculator-form'].handlers[kind])await f({target:h.e['energy-temperature-index']});
  assert.equal(h.e['export-csv'].disabled,false);
  h.e['temperature-index'].value='3';await h.e['temperature-index'].dispatch('input');assert.equal(h.e['energy-temperature-index'].value,'3');
  await h.change('aux-to',5);assert.equal(h.e['energy-chart-panel'].hidden,true);assert.equal(h.e['temperature-chart-panel'].hidden,true);
});

test('heating/cooling tabs retain both inputs and computed results and support keyboard navigation',async()=>{
  const h=harness(true);assert.equal(h.e['cooling-panel'].hidden,true);
  await h.e['example-g'].click();await h.e['cooling-tab'].click();await h.e['cool-example-demo'].click();
  assert.equal(h.e['heating-panel'].hidden,true);assert.equal(h.e['cooling-tab'].attrs['aria-selected'],'true');
  assert.equal(h.e['cool-result-seer'].textContent,'4.488');assert.equal(h.e['result-scopon'].textContent,'3.603');
  await h.e['cooling-tab'].dispatch('keydown',{key:'Home'});assert.equal(h.e['heating-panel'].hidden,false);assert.equal(h.e['heating-tab'].focused,true);
  assert.equal(h.e.designLoad.value,'11.46');assert.equal(h.e['export-csv'].disabled,false);
  await h.e['heating-tab'].dispatch('keydown',{key:'ArrowRight'});assert.equal(h.e['cool-designLoad'].value,'10');assert.equal(h.e['cool-export'].disabled,false);
  assert.ok(h.document.title.includes('SEER'));
});

test('editing, error clearing and resetting cooling does not invalidate the heating case',async()=>{
  const h=harness(true);await h.e['example-g'].click();await h.e['cool-example-constant'].click();
  await h.change('point-C-cop',0);await h.submit();assert.equal(h.e['point-C-cop'].attrs['aria-invalid'],'true');
  await h.change('cool-point-C-eer',0);await h.submitCool();assert.equal(h.e['cool-point-C-eer'].attrs['aria-invalid'],'true');
  assert.equal(h.e['point-C-cop'].attrs['aria-invalid'],'true');
  await h.e['example-g'].click();assert.equal(h.e['cool-point-C-eer'].attrs['aria-invalid'],'true');
  assert.equal(h.e['export-csv'].disabled,false);assert.equal(h.e['cool-export'].disabled,true);
  await h.e['cool-reset'].click();assert.equal(h.e['result-scopon'].textContent,'3.603');assert.equal(h.e['export-csv'].disabled,false);
  assert.equal(h.e['cool-result-seer'].textContent,'—');assert.equal(h.e['cool-designLoad'].value,'');
});

test('cooling blank drafts and calculated cases round trip independently of heating JSON',async()=>{
  const h=harness(true);await h.e['cool-save'].click();const blank=await h.downloads[0].blob.text();await h.importCool(blank);
  assert.equal(h.e['cool-designLoad'].value,'');assert.equal(h.e['cool-export'].disabled,true);
  await h.e['cool-example-demo'].click();await h.e['cool-save'].click();const json=await h.downloads[1].blob.text();assert.equal(JSON.parse(json).format,'en14825-seer-case');
  await h.e['cool-example-constant'].click();await h.importCool(json);assert.equal(h.e['cool-export'].disabled,true);await h.submitCool();assert.equal(h.e['cool-result-seer'].textContent,'4.488');
  await h.e['cool-export'].click();const csv=await h.downloads[2].blob.text();assert.ok(csv.includes('1336.9785030136725'));assert.ok(csv.includes('Pdesignc'));
  await h.e['save-json'].click();await h.importCool(await h.downloads[3].blob.text());assert.ok(h.e['cool-error'].textContent.includes('SCOP Tab'));assert.equal(h.e['cool-designLoad'].value,'10');
  await h.importFile(json);assert.equal(h.e['form-error'].hidden,false);assert.equal(h.e['cool-result-seer'].textContent,'4.488');
});

test('cooling chart inspection synchronizes both figures and remains read-only',async()=>{
  const h=harness(true);await h.e['cool-example-demo'].click();
  h.e['cool-energy-index'].value='5';await h.e['cool-energy-index'].dispatch('input');assert.equal(h.e['cool-temperature-index'].value,'5');
  assert.ok(h.e['cool-power-readout'].innerHTML.includes('22 °C'));assert.ok(h.e['cool-energy-readout'].innerHTML.includes('小时 215 h'));
  assert.equal(h.e['cool-export'].disabled,false);await h.change('cool-energy-index',8);assert.equal(h.e['cool-export'].disabled,false);
  await h.change('cool-aux-to',1);assert.equal(h.e['cool-power-panel'].hidden,true);assert.equal(h.e['cool-energy-panel'].hidden,true);
});

test('cooling manual performance fields, auto A capacity and variable bracket inputs retain values',async()=>{
  const h=harness(true);await h.e['cool-example-constant'].click();assert.equal(h.e['cool-point-A-capacity'].readOnly,true);
  await h.change('cool-designLoad',12);assert.equal(h.e['cool-point-A-capacity'].value,'12');
  await h.change('cool-control','variable');await h.change('cool-point-B-method','bracket');assert.ok(h.e['cool-point-B-capacity2']);
  await h.change('cool-point-B-capacity2',10);await h.change('cool-point-B-eer2',5);await h.e['cool-save'].click();
  const data=JSON.parse(await h.downloads[0].blob.text());assert.equal(data.input.points.B.capacity2,'10');assert.equal(data.input.points.B.method,'bracket');
  assert.ok(h.e['cool-points-body'].innerHTML.includes('type="text"'));assert.ok(!h.e['cool-points-body'].innerHTML.includes('type="number"'));
});

test('cooling imports reject malformed settings and nested point values without replacing input',async()=>{
  const h=harness(true);await h.e['cool-example-demo'].click();await h.e['cool-save'].click();const saved=JSON.parse(await h.downloads[0].blob.text());
  for(const bad of ['bad',JSON.stringify({...saved,input:{...saved.input,climate:'constructor'}}),JSON.stringify({...saved,input:{...saved.input,points:{A:{eer:{x:1}}}}})]){
    await h.importCool(bad);assert.equal(h.e['cool-error'].hidden,false);assert.equal(h.e['cool-designLoad'].value,'10');
  }
});
