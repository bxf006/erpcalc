(function(){
  'use strict';
  const C=window.SEERCalculator,Charts=window.SCOPCharts,$=id=>document.getElementById(id),root=$('cooling-panel');
  const fields=['name','climate','source','control','mode','application','sourceApplication','designLoad'];
  const sliders=['cool-temperature-index','cool-energy-index'];
  let pointData={},lastInput=null,lastResult=null,fresh=false,geometry=null;
  let history=null;
  const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fmt=(v,d=3)=>v===null||v===undefined||!Number.isFinite(Number(v))?'—':Number(v).toLocaleString('zh-CN',{minimumFractionDigits:d,maximumFractionDigits:d});
  function collect(){for(const def of C.POINTS){const p={};for(const k of ['capacity','eer','cd','method','capacity2','eer2']){const el=$('cool-point-'+def.id+'-'+k);if(el)p[k]=el.value;else if(pointData[def.id]?.[k]!==undefined)p[k]=pointData[def.id][k];}pointData[def.id]=p;}}
  function input(){collect();const data=Object.fromEntries(fields.map(k=>[k,$('cool-'+k).value]));data.points=JSON.parse(JSON.stringify(pointData));data.aux=Object.fromEntries(['to','sb','off','ck'].map(k=>[k,$('cool-aux-'+k).value]));return data;}
  function clearError(){$('cool-error').hidden=true;root.querySelectorAll('[aria-invalid="true"]').forEach(el=>el.removeAttribute('aria-invalid'));}
  function error(e){$('cool-error').textContent=e.message||'制冷计算失败。';$('cool-error').hidden=false;const el=$(e.field);if(el){el.setAttribute('aria-invalid','true');el.focus();}}
  function stale(){fresh=false;if(lastResult){root.classList.add('stale');root.classList.remove('success');$('cool-status').textContent='制冷输入已修改，请重新计算。';}for(const id of ['cool-details','cool-summary','cool-power-panel','cool-energy-panel'])$(id).hidden=true;$('cool-export').disabled=true;$('cool-print').disabled=true;}
  function sync(){
    const h=C.HOURS[$('cool-climate').value],load=Number($('cool-designLoad').value),valid=$('cool-designLoad').value.trim()!==''&&load>0;
    $('cool-sourceApplication').disabled=!['water','brine'].includes($('cool-source').value);
    for(const k of ['to','sb','off','ck'])$('cool-hours-'+k).textContent=fmt(h['h'+k],0)+' h';
    $('cool-qc-preview').textContent=valid?fmt(load*h.hce,1)+' kWh':'—';$('cool-qc-equation').textContent='Pdesignc × '+h.hce+' h';
    const a=$('cool-point-A-capacity');if(a)a.value=valid?$('cool-designLoad').value:'';
    for(const def of C.POINTS){const el=$('cool-load-'+def.id);if(el)el.innerHTML=(valid?fmt(C.loadAt(def.t,load)):'—')+'<small>'+fmt((def.t-16)/19*100,2)+'%</small>';}
  }
  function numeric(id,key,value,readonly=false){return '<input type="text" class="point-number" inputmode="decimal" autocomplete="off" spellcheck="false" id="cool-point-'+id+'-'+key+'" aria-label="制冷 '+id+' 点 '+key+'" value="'+esc(value)+'"'+(readonly?' readonly':'')+'>';}
  function renderPoints(){
    const variable=$('cool-control').value==='variable',application=$('cool-application').value;
    $('cool-points-body').innerHTML=C.POINTS.map(def=>{
      const p=pointData[def.id]||{},a=def.id==='A',method=p.method||'single';
      let row='<tr><td><span class="point-id">'+def.id+'</span><small class="condition-note">出水 '+C.waterTemperature(def.id,application)+'°C</small></td><td>'+def.t+'</td><td class="load-cell" id="cool-load-'+def.id+'">—</td><td>'+numeric(def.id,'capacity',p.capacity,a)+'</td><td>'+numeric(def.id,'eer',p.eer)+'</td><td>'+numeric(def.id,'cd',p.cd)+'</td></tr>';
      if(variable&&!a)row+='<tr class="method-row"><td colspan="6"><div class="method-line"><label>'+def.id+' 点测试方式<select id="cool-point-'+def.id+'-method" data-seer-method="true">'+[['single','单档 ±10% 匹配'],['minimum','已确认最小档 · 循环'],['bracket','两档跨负荷 · 功率插值']].map(([v,l])=>'<option value="'+v+'"'+(v===method?' selected':'')+'>'+l+'</option>').join('')+'</select></label>'+(method==='bracket'?'<div class="bracket-inputs"><label>另一档能力 kW'+numeric(def.id,'capacity2',p.capacity2)+'</label><label>另一档 EERd'+numeric(def.id,'eer2',p.eer2)+'</label></div>':'')+'</div></td></tr>';
      return row;
    }).join('');sync();
  }
  function apply(data){pointData=JSON.parse(JSON.stringify(data.points||{}));for(const k of fields)if(data[k]!==undefined)$('cool-'+k).value=data[k];for(const k of ['to','sb','off','ck'])$('cool-aux-'+k).value=data.aux?.[k]??0;renderPoints();}
  function show(index){
    if(!lastResult||!geometry)return;index=Math.max(0,Math.min(lastResult.bins.length-1,Math.round(Number(index))));const b=lastResult.bins[index],x=geometry.points[index].x;
    for(const id of sliders){$(id).value=index;$(id).setAttribute('aria-valuetext',b.t+' °C');}
    for(const id of ['seer-chart-cursor','seer-energy-chart-cursor']){$(id).setAttribute('x1',x);$(id).setAttribute('x2',x);}
    $('cool-power-readout').innerHTML='<strong>'+b.t+' °C</strong><span>负荷 '+fmt(b.load)+' kW</span><span>能力 '+fmt(b.capacity)+' kW</span><span>EERbin '+fmt(b.eerbin)+'</span>';
    $('cool-energy-readout').innerHTML='<strong>'+b.t+' °C</strong><span>小时 '+b.h+' h</span><span>参考冷量 '+fmt(b.cooling)+' kWh</span><span>耗电 '+fmt(b.energy)+' kWh</span>';
  }
  function summary(label,value,unit){return '<div class="summary-item"><span>'+label+'</span><strong>'+fmt(value,2)+' <small>'+unit+'</small></strong></div>';}
  function render(r,data){
    $('cool-result-seeron').textContent=fmt(r.seeron);$('cool-result-seer').textContent=fmt(r.seer);$('cool-result-eta').textContent=fmt(r.eta,1);$('cool-result-qce').textContent=fmt(r.qce,1);
    $('cool-eta-caption').textContent='SEER / 2.5 × 100 − 3'+(r.f2?' − 5':'');
    $('cool-status').textContent=(data.name?data.name+' · ':'')+'已计算 · '+C.HOURS[r.climate].name+'小时表';
    $('cool-summary-grid').innerHTML=summary('参考年度冷量 QC',r.qc,'kWh')+summary('运行模式耗电',r.activeEnergy,'kWh')+summary('非运行模式耗电',r.auxEnergy,'kWh')+summary('年度耗电 QCE',r.qce,'kWh')+summary('HCE',r.hours.hce,'h')+summary('F(2) 修正',r.f2,'百分点');
    $('cool-corrected-points').innerHTML=r.points.map(p=>'<tr><td>'+p.id+'</td><td>'+p.t+'</td>'+[p.load,p.capacity,p.eer,p.degradationApplied?p.cr:null,p.cd,p.eerbin].map(n=>'<td>'+fmt(n,4)+'</td>').join('')+'<td>'+p.method+'</td></tr>').join('');
    $('cool-bins-body').innerHTML=r.bins.map(b=>'<tr><td>'+b.t+'</td><td>'+b.h+'</td>'+[b.load,b.capacity,b.eerbin,b.cooling,b.energy].map(n=>'<td>'+fmt(n)+'</td>').join('')+'</tr>').join('');
    $('cool-bins-total').innerHTML='<tr><td>合计</td><td>'+C.BIN_HOURS.reduce((s,h)=>s+h,0)+'</td><td colspan="3">年度归一化前</td><td>'+fmt(r.binCooling)+'</td><td>'+fmt(r.binEnergy)+'</td></tr>';
    const chartData=Charts.coolingData(r);$('cool-power-chart').innerHTML=Charts.render(chartData,'capacity',{cooling:true});$('cool-energy-chart').innerHTML=Charts.render(chartData,'energy',{cooling:true});geometry=Charts.geometry(chartData);
    for(const id of sliders)$(id).max=r.bins.length-1;show(0);
    for(const id of ['cool-details','cool-summary','cool-power-panel','cool-energy-panel'])$(id).hidden=false;
    root.classList.remove('stale');root.classList.add('success');fresh=true;$('cool-export').disabled=false;$('cool-print').disabled=false;
  }
  function run(){clearError();try{const data=input(),r=C.calculate(data);lastInput=data;lastResult=r;render(r,data);if(history)history.save({input:data,result:r,calculatorVersion:C.VERSION},{name:data.name,mode:'制冷 SEER',result:'SEER '+fmt(r.seer)+' · ηs,c '+fmt(r.eta,1)+'%'});}catch(e){stale();error(e);}}
  function download(text,extension,type){const url=URL.createObjectURL(new Blob([text],{type})),a=document.createElement('a');a.href=url;a.download='SEER-'+($('cool-name').value||'工况').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').slice(0,80)+'.'+extension;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  $('cool-form').addEventListener('submit',e=>{e.preventDefault();run();});
  $('cool-form').addEventListener('input',e=>{if(sliders.includes(e.target.id))return;clearError();stale();sync();});
  $('cool-form').addEventListener('change',e=>{if(sliders.includes(e.target.id))return;collect();stale();if(['cool-control','cool-application'].includes(e.target.id)||e.target.dataset.seerMethod)renderPoints();sync();});
  for(const kind of ['demo','constant'])$('cool-example-'+kind).addEventListener('click',()=>{clearError();stale();apply(C.example(kind));run();});
  $('cool-reset').addEventListener('click',()=>{if(!window.confirm('清空制冷工况与结果？供暖页数据会保留。'))return;if(history)history.clearCurrent();clearError();stale();lastInput=null;lastResult=null;geometry=null;root.classList.remove('stale','success');const blank=C.example();blank.name='';blank.designLoad='';blank.points={};blank.aux={to:0,sb:0,off:0,ck:0};apply(blank);for(const id of ['seeron','seer','eta','qce'])$('cool-result-'+id).textContent='—';$('cool-status').textContent='已清空制冷工况。';});
  $('cool-export').addEventListener('click',()=>{if(fresh)download(C.toCSV(lastInput,lastResult),'csv','text/csv;charset=utf-8');});
  $('cool-save').addEventListener('click',()=>download(JSON.stringify({format:'en14825-seer-case',schema:1,calculatorVersion:C.VERSION,input:input()},null,2),'json','application/json;charset=utf-8'));
  $('cool-import').addEventListener('click',()=>$('cool-json-file').click());
  $('cool-json-file').addEventListener('change',async()=>{
    const file=$('cool-json-file').files[0];if(!file)return;
    try{
      if(file.size>1024*1024)throw new Error('制冷工况文件不能大于 1 MB。');const data=JSON.parse((await file.text()).replace(/^\uFEFF/,'')),raw=data.input;
      if(data.format!=='en14825-seer-case'||data.schema!==1||!raw||typeof raw!=='object'||Array.isArray(raw))throw new Error('请导入本工具的制冷工况 JSON；供暖文件请在 SCOP Tab 导入。');
      const scalar=v=>['string','number'].includes(typeof v)&&(typeof v!=='number'||Number.isFinite(v)),clean={aux:{},points:{}};
      for(const k of fields){if(!scalar(raw[k]))throw new Error('制冷工况字段无效：'+k);clean[k]=raw[k];}
      if(!Object.hasOwn(C.HOURS,clean.climate)||!Object.hasOwn(C.SOURCES,clean.source)||!Object.hasOwn(C.APPLICATIONS,clean.application)||!['fixed','variable'].includes(clean.control)||!['cooling','reversible'].includes(clean.mode)||!['ground','tower','dry'].includes(clean.sourceApplication))throw new Error('制冷工况设置无效。');clean.name=String(clean.name).slice(0,100);
      for(const k of ['to','sb','off','ck']){if(!scalar(raw.aux?.[k]))throw new Error('辅助功率无效。');clean.aux[k]=raw.aux[k];}
      for(const def of C.POINTS){const p=raw.points?.[def.id];if(p===undefined)continue;if(!p||typeof p!=='object'||Array.isArray(p))throw new Error('测试点数据无效。');clean.points[def.id]={};for(const k of ['capacity','eer','cd','method','capacity2','eer2'])if(p[k]!==undefined){if(!scalar(p[k]))throw new Error('测试点数值无效。');clean.points[def.id][k]=p[k];}}
      if(history)history.touch();clearError();stale();apply(clean);$('cool-status').textContent='制冷工况已导入，请核对后计算。';
    }catch(e){error(e);}$('cool-json-file').value='';
  });
  let printStates=[];window.addEventListener('beforeprint',()=>{printStates=Array.from($('cool-details').querySelectorAll('details')).map(el=>[el,el.open]);for(const[el]of printStates)el.open=true;});window.addEventListener('afterprint',()=>{for(const[el,open]of printStates)el.open=open;});$('cool-print').addEventListener('click',()=>{if(fresh)window.print();});
  for(const id of sliders)$(id).addEventListener('input',()=>show($(id).value));
  for(const [host,svg]of [['cool-power-chart','seer-temperature-svg'],['cool-energy-chart','seer-energy-svg']])$(host).addEventListener('pointermove',e=>{if(!fresh||!geometry)return;const rect=$(svg).getBoundingClientRect();if(rect.width)show(((e.clientX-rect.left)/rect.width*Charts.WIDTH-Charts.PLOT.left)/(Charts.PLOT.right-Charts.PLOT.left)*(lastResult.bins.length-1));});
  renderPoints();
  if(window.EN14825History)history=window.EN14825History.mount({
    scope:'scop-cooling',host:'cooling-history',forms:['cool-form'],
    restore(data){const result=C.calculate(data.input);clearError();apply(data.input);lastInput=data.input;lastResult=result;render(result,lastInput);}
  });
})();
