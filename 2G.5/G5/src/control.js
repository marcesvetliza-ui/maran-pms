
const plan={hotel:'Faro',currency:'ARS',basis:'IVA incluido · alojamiento',revision:'F27/v1',since:'2026-11-25',until:'2027-02-28',start:'2027-02-01',end:'2027-02-28'}
function inPlan(){return cut>=plan.since&&cut<=plan.until&&from===plan.start&&to===plan.end}
function fresh(name){return {...clean(name),...inPlan()?{}:{o:0,a:0,g:0,onO:false,onA:false,onG:false}}}
const planTitle=()=>inPlan()?'Original F27/v1 · 80% · $160 M · ADR $112.000':'Sin presupuesto aplicable · definí tus mínimos'
const active=x=>x.onO||x.onA||x.onG
const titlesM=['ocupación','ingreso','ADR']
function assessment(z,x){
 const v=z.forecast,keys=[x.onO,x.onG,x.onA],labels=[number(x.o/100,2).replace(/,00$/,'')+'%',peso(x.g),peso(x.a)]
 const states=keys.map((a,i)=>!a?'Inactiva':[!v.cap,v.amount==null,!v.rated][i]?'No evaluable':z.tests[i]?'Cumple':'Incumple')
 const enabled=keys.filter(Boolean).length
 const detail=states.map((s,i)=>s==='Inactiva'?titlesM[i]+' inactiva':s+' '+titlesM[i]+' '+labels[i]).join(' · ')
 const status=!enabled?'Sin metas activas':enabled===1?detail.split(' · ')[keys.indexOf(true)]:states.includes('Incumple')?'Incumple '+titlesM.filter((_,i)=>states[i]==='Incumple').join(' y '):states.includes('No evaluable')?'No evaluable':'Cumple bajo supuestos'
 const quality=v.amount==null?'Sin valoración':v.missing?'Parcial':v.estimate?'Con estimaciones':'Valorado'
 return {status,detail,states,quality,ok:enabled>0&&states.every(s=>['Cumple','Inactiva'].includes(s))}
}
function eligible(x){
 return data.source.filter(n=>n.kind==='firm'&&n.quality==='known'&&Number.isSafeInteger(n.cents)&&n.date>=from&&n.date<=to&&n.since<=cut&&(!n.until||cut<n.until)&&(x.dropCat===''||String(n.category)===x.dropCat)).sort((a,b)=>a.cents-b.cents)
}
function auditLoss(x){
 if(!x.drop&&!x.ids.length)return 'Sin bajas'
 const a=eligible(x),m=new Map(a.map(n=>[n.unit,n])),k=x.drop
 if(!a.length||m.size!==a.length||a.some(n=>!n.unit))throw Error('Sin identidad suficiente para validar bajas.')
 if(k>a.length)throw Error('No hay tantas conocidas en la categoría.')
 const total=ls=>ls.reduce((s,n)=>s+n.cents,0)
 if(x.ids.length){
  if(x.ids.length!==k||new Set(x.ids).size!==k||x.ids.some(id=>!m.has(id))||total(x.ids.map(id=>m.get(id)))!==x.lost)throw Error('Selección de bajas repetida, incompatible o fuera de corte.')
  return 'Importe verificado en '+k+' prestaciones ficticias'
 }
 const lo=total(a.slice(0,k)),hi=total(a.slice(-k))
 const msg='Límites '+peso(lo)+' a '+peso(hi)
 if(x.lost<lo||x.lost>hi)throw Error('Baja imposible. '+msg)
 if(k===1&&!a.some(n=>n.cents===x.lost))throw Error('No existe una noche conocida por ese importe en la selección.')
 return 'Hipótesis agregada sin validar combinación. '+msg
}
function picker(x){
 return `<details class="picker"><summary>Elegir bajas por prestación · ${x.ids.length}</summary><p>Solo conocidas. Marcá noches para tomar el importe original. Sin selección, ingresá cantidad y total como hipótesis.</p><label>Categoría de la baja<select id="dropCat">${['','0','1','2'].map(n=>option(n,n===''?'Todas':'Categoría '+(+n+1),x.dropCat)).join('')}</select></label><div id="pick"></div><button type="button" class="outline" id="unpick">Vaciar selección</button></details>`
}
function buildPick(ids=[]){
 const list=eligible({dropCat:$('#dropCat').value})
 $('#pick').innerHTML=list.sort((a,b)=>a.date.localeCompare(b.date)).map(n=>`<label><input type="checkbox" value="${esc(n.unit)}" data-cent="${n.cents}" ${ids.includes(n.unit)?'checked':''}> ${label(n.date,'tiny')} · ${esc(n.unit)} · ${peso(n.cents)} ${esc(n.reason||'')}</label>`).join('')
}
const picked=()=>Array.from(document.querySelectorAll('#pick input:checked'))
function countPick(){
 const a=picked()
 for(const key of ['drop','lost'])$('#f-'+key).readOnly=!!a.length
 $('#f-drop').value=a.length
 $('#f-lost').value=numAR(a.reduce((s,i)=>s+Number(i.dataset.cent),0),'amt')
 $('.picker summary').textContent='Elegir bajas por prestación · '+a.length
}
let dirty=null
function edit(f){
 dirty=f;$('#paper').innerHTML=''
 if(!modal.open)modal.replaceChildren()
 $('#pending').hidden=false
}
document.addEventListener('input',e=>{
 const f=e.target.closest('#inputs,#groupForm,#econForm,#lotForm,#budgetForm,#periodForm')
 if(f)edit(f)
 if(e.target.closest('#pick'))countPick()
 if(e.target.id==='dropCat'){buildPick();countPick()}
},true)
document.addEventListener('click',e=>{
 if(e.target.id==='unpick'){buildPick();countPick();edit($('#inputs'));return}
 if(!dirty)return
 if(e.target.id==='undoDraft'){dirty=null;render();return}
 if(e.target.closest('[data-a]')||e.target.closest('button')&&!dirty.contains(e.target)){
  e.preventDefault();e.stopImmediatePropagation();$('#pending').focus();$('#pending').scrollIntoView({block:'center'})
 }
},true)
function after(){
 dirty=null;$('#paper').innerHTML=''
 ui.insertAdjacentHTML('afterbegin','<aside tabindex="-1" id="pending" hidden>Edición pendiente · resultados anteriores. Aplicá el formulario antes de salir. <button class="outline" id="undoDraft">Descartar edición</button></aside>')
 if($('#pick')){buildPick(current().ids);if(current().ids.length)countPick()}
}
document.addEventListener('change',e=>{
 if(dirty&&['cut','back'].includes(e.target.id)){e.stopImmediatePropagation();e.target.value=e.target.id==='cut'?cut:String(back);$('#pending').focus();$('#pending').scrollIntoView({block:'center'})}
},true)
function detailsOf(x,z,verdict=null){
 const a=assessment(z,x)
 return [x.name,goals(x),verdict??a.status,a.detail,a.quality,constraint(x,z).msg,z.loss,z.forecast.rated+' valoradas / '+z.forecast.firm+' firmes · '+z.forecast.estimate+' estimadas · '+z.forecast.missing+' desconocidas',x.n+' nuevas · bruto '+peso(x.price)+' → neto '+peso(z.price),x.unrated+' nuevas sin valor',(x.allowZero?'Cero autorizado · ':'')+x.convert+' confirmadas '+peso(x.deal),x.release+' liberadas',x.drop+' bajas '+peso(x.lost)+(x.resell?' revendibles':' sin reventa'),x.stop+' cierres / '+x.open+' reaperturas '+x.reason+' '+(x.start||from)+'–'+(x.end||to),x.complete+' completadas '+peso(x.added),'estimaciones '+pct(x.swing/100),'rebaja existente '+peso(x.rebate),'pedido '+(x.saleStart||from)+'–'+(x.saleEnd||to)+' · '+(x.per||'sin reparto')+' · categoría '+(x.cat===''?'todas':+x.cat+1)+(x.same?' · continuidad':'')].join(' · ')
}

