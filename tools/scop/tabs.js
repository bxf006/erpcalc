(function(){
  'use strict';
  const ids=['heating','cooling'];
  function activate(id,focus=false){
    for(const key of ids){const active=key===id;const tab=document.getElementById(key+'-tab');tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;document.getElementById(key+'-panel').hidden=!active;}
    if(focus)document.getElementById(id+'-tab').focus();
    document.title=id==='cooling'?'SEER · 季节制冷能效计算':'SCOP · 季节供暖能效计算';
  }
  for(const id of ids){
    const tab=document.getElementById(id+'-tab');tab.addEventListener('click',()=>activate(id));
    tab.addEventListener('keydown',event=>{if(['ArrowLeft','ArrowRight','Home','End'].includes(event.key)){event.preventDefault();activate(event.key==='Home'?'heating':event.key==='End'?'cooling':id==='heating'?'cooling':'heating',true);}});
  }
})();
