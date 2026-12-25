const groups=[
 ['targets','Mínimos simultáneos',[['o','Ocupación %','pct','onO'],['g','Ingresos ARS','amt','onG'],['a','ADR ARS','amt','onA'],['peso','Piso al peso entero','bool']]],
 ['sales','Nuevas ventas',[['n','Noches nuevas','count'],['price','Precio medio ARS'],['disc','Descuento nuevo %','pct'],['unrated','Nuevas sin tarifa','count']]],
 ['stock','Retenciones y bajas',[['convert','Confirmar provisionales','count'],['deal','Total pactado ARS'],['release','Liberar provisionales','count'],['drop','Anular conocidas','count'],['lost','Total anulado ARS'],['resell','Permitir reventa','bool'],['allowZero','Confirmar cero en conversión o regularización','bool']]],
 ['blocks','Mantenimiento',[['stop','Bloquear libres','count'],['open','Reabrir noches','count'],['start','Desde','date'],['end','Hasta inclusive','date'],['reason','Motivo','select']]],
 ['quality','Valoración',[['complete','Completar tarifas','count'],['added','Total completado ARS'],['swing','Estimaciones ± %','swing'],['rebate','Rebaja existentes ARS']]],
 ['limits','Distribución diaria',[['saleStart','Desde','date'],['saleEnd','Hasta inclusive','date'],['per','Cuartos por noche','count'],['cat','Categoría','cat'],['same','Mismo cuarto toda la estadía','bool']]]
]
const numAR=(x,kind)=>number(x/(kind==='count'?1:100),kind==='count'?0:x%100?2:0)
function controls(x){
 function field([k,l,kind='amt',on]){
  const id='f-'+k
  const value=x[k]
  if(kind==='bool')return `<label class="check"><input id="${id}" type="checkbox" ${value?'checked':''}>${l}</label>`
  const inp=kind==='date'?`<input id="${id}" type="date" min="${from}" max="${to}" value="${value}">`:['select','cat'].includes(kind)?`<select id="${id}">${(kind==='cat'?['','0','1','2']:['Mantenimiento','Obra','Cierre comercial']).map(z=>option(z,kind==='cat'?z===''?'Todas':'Categoría '+(+z+1):z,value)).join('')}</select>`:`<input type="text" id="${id}" inputmode="${kind==='swing'?'text':'decimal'}" value="${numAR(value,kind)}">`
  return '<div><div class="lbl">'+(on?`<input aria-label="Activar ${l}" type="checkbox" id="f-${on}" ${x[on]?'checked':''}>`:'')+'<label for="'+id+'">'+l+'</label></div>'+inp+'</div>'
 }
 return `<form id="inputs">${groups.map(([key,title,fields])=>`<details data-panel="${key}" ${panels.includes(key)?'open':''}><summary>${title}</summary><div class="entry">${fields.map(field).join('')}</div>${key==='stock'?picker(x):''}<small>${({targets:'' + planTitle() + ' · Ajustes de escenario.',sales:'Todas valoradas excepto las indicadas. Precio antes del descuento nuevo.',stock:'Totales para el conjunto elegido. Sin reventa, la noche cancelada queda fuera de oferta.',blocks:'Sin fechas, todo el período. Solo capacidad libre. Una acción por escenario.',quality:'La rebaja solo afecta conocidas vigentes. Completar precios no suma noches. Para cero, confirmar en Retenciones y bajas.',limits:'Opcional. Para un pedido uniforme, nuevas = cuartos × fechas. Las restricciones se verifican contra la base.'})[key]}</small></details>`).join('')}
 <div class="apply"><div id="err" role="alert"></div><div class="actions">${act('clear','Restablecer')}<button class="solid" type="submit">Calcular →</button></div></div></form>`
}
function readForm(){
 const x={...current(),ids:picked().map(i=>i.value),dropCat:$('#dropCat').value}
 for(const [key,title,fields] of groups)for(const [k,l,kind='amt',on] of fields){
  const el=$('#f-'+k)
  if(on)x[on]=$('#f-'+on).checked
  try{x[k]=kind==='bool'?el.checked:['date','cat','select'].includes(kind)?el.value:parseAR(el.value,kind)}
  catch(e){el.closest('details').open=true;el.focus();throw Error(l+' · '+e.message)}
 }
 return x
}
function constraint(x,z){
 const r=cupo(x,z)
 const code=r.kind?(/insuficiente|equivale|Sin continuidad/i.test(r.msg)?'Inviable':'Sin evidencia'):x.per?'Cupo verificado':'Solo volumen'
 return {...r,code,msg:code+' · '+r.msg}
}
function cupo(x,z){
 if(!x.same&&!x.per&&!x.saleStart&&!x.saleEnd&&x.cat==='')return {msg:'Posible por volumen del período. Sin reparto diario comprobado.',kind:0}
 if(x.stop||x.open||x.drop||x.release)return {msg:'Reparto sin verificar por ajustes agregados de capacidad. Probá separar las decisiones.',kind:1}
 const stock=availability(data,cut,z.sales)
 if(x.per&&x.per*z.sales.length!==x.n)return {msg:'El pedido por día equivale a '+(x.per*z.sales.length)+' noches. Ajustá las nuevas.',kind:1}
 const check=capacityCheck(stock,x.per,x.cat,x.same)
 if(check.limit==null)return {msg:check.msg,kind:1}
 const count=check.quantities.reduce((a,b)=>a+b,0)
 if(!x.per&&x.same)return {msg:'Indicá cuántos cuartos necesitás cada día para comprobar continuidad.',kind:1}
 return {kind:x.per?+(check.limit<x.per):+(x.n>count),msg:(x.per?check.msg:x.n>count?'Cupo insuficiente para esas fechas y categoría':'Cupo total compatible, sin asignación por noche')+' · '+count+' libres en la selección · '+check.common+' cuartos comunes.'}
}
function gapLabel(z,x,i){
 const v=metrics(z.forecast)
 if(i===3)return 'Sin meta'
 if(![x.onO,x.onG,x.onA][i])return 'Inactiva'
 if(v[fields2[i]]==null)return 'No evaluable'
 if(z.tests[i])return '✓ Alcanza'
 return 'Faltan '+[Math.max(0,z.min-x.n)+' noches',peso(x.g-v.amount),cash(Math.ceil((x.a*z.forecast.rated-v.amount)/z.forecast.rated),2)+' / noche'][i]
}
function resultBox(t,x,z){
 const v=metrics(z.forecast),check=constraint(x,z),on=x.onA||x.onG||x.onO
 const st=assessment(z,x).status
 const q=z.need(x.n),fixed=z.fixed
 return `<div class="card pad result" id="resultado" tabindex="-1">
 <div class="flex"><h2>${esc(x.name)} · hipótesis</h2>${pill(st,assessment(z,x).ok&&!check.kind?'green':'orange')}</div>
 <div class="metricsTable"><div><b>Indicador</b><b>Observado</b><b>Escenario</b><b>Objetivo</b></div>${fields2.map((k,i)=>`<div><button data-a="calc" data-v="${i}">${titles[i]} ⓘ</button><span>${fmt2(t[k],i)}</span><b>${fmt2(v[k],i)}</b><span>${gapLabel(z,x,i)}</span></div>`).join('')}</div>
 <p>${v.firm} firmes / ${v.cap} vendibles · ${v.free} libres · ${v.prov} provisionales · ${v.pending} pendientes</p>
 <div class="flag">${mark(v)} · ${v.rated-v.estimate} conocidas · ${v.estimate} estimadas · ${v.missing} sin precio. ${check.msg} · ${z.loss} · ${assessment(z,x).quality}</div>
 <p>Precio ofrecido ${peso(x.price)} · neto ${peso(z.price)} · ${assessment(z,x).detail}</p><h3>${mode==='meta'?'¿Qué necesito vender?':'¿Qué cambia con esta decisión?'}</h3>
 ${mode==='meta'?'<p>'+requirement(z)+'</p>':'<p>'+sign(v.firm-t.firm)+' firmes · '+sign(diff(v.amount,t.amount),peso)+' en el registro · '+sign(v.cap-t.cap)+' de capacidad.</p>'}
 ${!on?'Sin metas activas':z.I==null?'Sin precio inicial para evaluar el piso.':`<p>Al precio futuro neto de <b>${cash(z.price,2)}</b>, ${fixed.length?'cumplen por volumen <b>'+fixed[0]+(fixed.length>1?' a '+fixed.at(-1):'')+' noches</b>.':'ninguna cantidad libre alcanza todos los mínimos. Revisá precio o metas.'} ${fixed.length&&fixed.at(-1)<z.L?'Más volumen diluye el ADR.':''}</p>`}
 ${x.unrated?'<p class="flag">La búsqueda inversa supone todas las nuevas valoradas. El resultado directo excluye las desconocidas del ADR.</p>':''}
 ${on&&x.n&&q.floor!=null?'<p>Para '+x.n+' nuevas valoradas manda '+q.driver+' · piso neto '+cash(q.floor,2)+(x.n<z.min?' · aun así falta ocupación.':'.')+'</p>':''}
 <div class="actions">${act('calc','Cómo se calculó')}${act('save','Guardar decisión')}</div></div>`
}
function mathView(){
 const {t,rows}=context(),x=current(),z=simulate(t,x,rows),v=z.forecast,q=z.need(x.n||z.first)
 show('Cómo se calculó',`<p>ARS · base observada ${cash(t.amount,2)}. Antes de nuevas ventas, ${z.F} firmes, ${z.V} vendibles, ${z.R} valoradas y ${z.L} libres.</p>
 ${['Conversión de provisionales','Anulaciones','Información completada','Revisión de estimaciones','Descuentos vigentes','Negocio nuevo valorado'].map((s,i)=>pair(s,sign(z.adjustments[i],n=>cash(n,2)))).join('')}
 ${pair('Ingreso registrado',cash(v.amount,2))}${pair('Ocupación',v.firm+' / '+v.cap)}${pair('ADR · media por valorada',cash(v.amount,2)+' / '+v.rated)}${pair('RevPAR · por vendible',cash(v.amount,2)+' / '+v.cap)}
 <h3>${goals(x)} · Antes de vender · ${q.n} nuevas valoradas</h3>
 ${pair('Por ocupación, mínimo adicional',z.min)}${!active(x)?'Sin metas activas':z.I===null?'Sin valoración previa.':pair('Exigencia de ingreso',peso(q.budget))+pair('Exigencia de ADR',peso(q.adr))+pair('Promedio teórico',q.n?cash(q.goal/q.n,6):'No aplica')+pair('Piso uniforme neto',cash(q.floor,2))}
 <p>Tomamos la mayor brecha positiva entre meta de ingreso menos registro y ADR mínimo por valoradas finales menos registro. Se divide por ventas nuevas, elevando al siguiente ${x.peso?'peso':'centavo'} si hay resto. Se redondea el precio unitario tras descuento al centavo. No es pronóstico ni tarifa recomendada.</p>
 <p>Bloqueos ${x.stop} · reaperturas ${x.open} · ${x.reason} · ${x.start||from} a ${x.end||to}. Cobertura ${mark(v)}. Cero sin motivo no acredita cortesía. Con ventas sin precio, los resultados son condicionales.</p>`)
}
function curve(z,x){
 if(!active(x))return ''
 if(constraint(x,z).kind)return '<p class="flag">Sin propuestas para este reparto. Revisá las restricciones de cupo.</p>'
 if(!z.L||!z.V||z.I===null||z.first>z.L)return '<article class="card pad">Sin curva viable. Revisá capacidad, valoración y metas.</article>'
 const lo=Math.max(1,z.min),hi=z.L
 const ns=[...new Set([lo,x.n,hi,...Array.from({length:9},(_,i)=>lo+Math.round((hi-lo)*i/8)),...[Math.floor(x.g/x.a)-z.R,Math.floor(x.g/x.a)-z.R+1]].filter(n=>n>=lo&&n<=hi))].sort((a,b)=>a-b)
 const ps=ns.map(z.need),max=Math.max(1,...ps.map(q=>q.floor)),min=Math.min(...ps.map(q=>q.floor))
 const X=n=>12+(n-lo)*566/(hi-lo||1),Y=p=>118-(p-min)*99/(max-min||1)
 return `<article class="card pad"><div class="flex"><h2>Piso medio por volumen</h2><small>ARS netos</small></div><p>Ventas nuevas valoradas · sin asignar por día. Tocá un punto para llevarlo al escenario sin descuento nuevo.</p>
 <div class="plot2"><svg viewBox="0 0 590 140" width="100%" aria-label="Piso uniforme por cantidad, con tabla debajo"><path d="M${ps.map(q=>X(q.n)+','+Y(q.floor)).join(' L')}" fill="none" stroke="#008476" stroke-width="3"/>${ps.map(q=>`<circle data-a="use" data-v="${q.n}" cx="${X(q.n)}" cy="${Y(q.floor)}" r="${q.n===x.n?8:5}" fill="${q.n===x.n?'#10283e':'#008476'}"/>`).join('')}</svg></div>
 <div class="flex"><b>${lo} · ${peso(ps[0].floor)}</b><b>${hi} · ${peso(ps.at(-1).floor)}</b></div>
 <div class="actions">${ps.filter((q,i)=>!i||i===ps.length-1||i===Math.floor(ps.length/2)).map(q=>act('use',q.n+' × '+peso(q.floor),q.n)).join('')}</div>
 <details><summary>Tabla de combinaciones</summary>${ps.map(q=>act('use',q.n+' noches · '+peso(q.floor)+' · '+q.driver,q.n,'rowBtn')).join('')}</details></article>`
}

function simView(c){
 const s=session(),x=current(),z=simulate(c.t,x,c.rows)
 return `<div class="actions subtabs">${[['meta','¿Qué necesito vender?'],['if','¿Qué pasaría si…?'],['compare','Comparar'],['group','Grupos · ingresos'],['eco','Resultado económico'],['mesa','Mesa de decisión']].map(([k,l])=>act('mode',l,k,k===mode?'solid':'outline')).join('')}${act('return','← Volver','','text')}</div>
 <div class="actions choose"><b>Escenario</b>${s.list.map((v,i)=>act('switch',esc(v.name),i,i===s.at?'solid':'outline')).join('')}${s.list.length<3?act('new','+ Crear')+act('clone','Duplicar'):''}${act('rename','Renombrar','','text')}${s.list.length>1?act('discard','Descartar','','text'):''}</div>
 <p class="baseLine">${mode==='mesa'?'Mesa independiente · el grupo usa el horizonte de la foto. P1 y M1 tienen inventarios propios.':`Base observada · ${c.t.firm} firmes / ${c.t.cap} vendibles · ${peso(c.t.amount)} · ${c.t.free} libres. ${planTitle()} · ${mode==='eco'?'Para A/B rigen las condiciones comunes de la reunión':'Metas del escenario · '+goals(x)}`}</p>
 ${mode==='mesa'?mesa(c):mode==='eco'?abView(c):mode==='compare'?compare(c):mode==='group'?groupUI(c):`<div class="labor"><div class="card pad adjust"><h2>Ajustar supuestos</h2>${controls(x)}</div><div class="rightSim">${resultBox(c.t,x,z)}${curve(z,x)}</div></div>`}`
}
const goals=x=>[x.onO?pct(x.o/100):'',x.onG?peso(x.g):'',x.onA?'ADR '+peso(x.a):''].filter(Boolean).join(' · ')||'Sin metas activas'
function goSim(){remember();tab=4;mode='meta';render();window.scrollTo(0,0)}
function backView(){
 if(origin){({cut,from,to,back,tab,page,filter}=origin);const y=origin.scroll;origin=null;render();window.scrollTo(0,y)}
 else {tab=3;render();window.scrollTo(0,0)}
}
function redraw(focus){
 render();if(focus){const el=$(focus);el?.focus({preventScroll:true});el?.scrollIntoView({block:'nearest'})}
}
function put(x){const s=session();s.list[s.at]=x;redraw('#resultado')}
function nameView(action){
 const x=current()
 show('Escenario de sesión','<form id="nameForm" data-action="'+action+'"><label>Nombre sin datos personales<input id="scenarioName" maxlength="28" required value="'+esc(action==='rename'?x.name:'Alternativa '+(session().list.length+1))+'"></label><button class="solid">Aceptar</button><p id="msg"></p></form>')
}
document.addEventListener('submit',e=>{
 const f=e.target
 if(!['inputs','nameForm','decisionForm','groupForm'].includes(f.id))return
 e.stopImmediatePropagation();e.preventDefault()
 if(f.id==='nameForm'){
  const s=session(),a=f.dataset.action,name=$('#scenarioName').value.trim()
  if(!name||s.list.some((v,i)=>v.name===name&&(a!=='rename'||i!==s.at))){$('#msg').textContent='Elegí un nombre distinto.';return}
  if(a==='rename')current().name=name
  else if(s.list.length<3)s.at=s.list.push(a==='clone'?{...current(),name}:fresh(name))-1
  modal.close();render();return
 }
 if(f.id==='decisionForm')return recordDecision()
 if(f.id==='groupForm')return updateGroup()
 try{
  const x=readForm(),{t,rows}=context()
  simulate(t,x,rows);panels=Array.from(f.querySelectorAll('[open]'),d=>d.dataset.panel)
  put(x)
 }catch(err){$('#err').textContent=err.message}
},true)
document.addEventListener('input',e=>{
 if(e.target.closest('#inputs'))$('#err').textContent='Cambios sin aplicar. Usá Calcular antes de salir.'
})
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-a]');if(!b)return
 const {a,v}=b.dataset
 switch(a){
 case 'all':filter='Todas';tab=2;render();window.scrollTo(0,0);break
 case 'def':explainKpi(+v);break
 case 'simulate':goSim();break
 case 'return':backView();break
 case 'mode':mode=v;panels=mode==='if'?['sales','stock']:['targets','sales'];render();break
 case 'calc':mathView();break
 case 'clear':put(fresh(current().name));break
 case 'discard':session().list.splice(session().at,1);session().at=0;render();break
 case 'new':case 'clone':case 'rename':nameView(a);break
 case 'switch':session().at=+v;render();break
 case 'use':{const {t,rows}=context(),x=current(),z=simulate(t,x,rows);put({...x,n:+v,price:z.need(+v).floor,disc:0,unrated:0});break}
 case 'rich':richExample();break
 case 'brief':case 'save':case 'memo':case 'season':case 'presetsOK':case 'preset':case 'sense':case 'week':case 'review':case 'print':case 'copy':extraAction(a,v);break
 }
})
document.addEventListener('keydown',e=>{if(!dirty&&e.key==='Escape'&&!modal.open&&tab===4)backView()})
function richExample(){
 const state=(i,r,n,q)=>({id:'R',unit:'R/'+i,rev:r,date:'2027-02-0'+i,cents:n*100,gross:n*100,discount:0,quality:q,kind:'firm',room:101,category:0,channel:'direct'})
 const start=[state(1,1,100000,'estimated'),state(2,1,100000,'known')],end=[state(1,2,120000,'known'),state(2,2,130000,'known')]
 const revisions=start.map((n,i)=>({movement:'M'+i,order:i+1,day:'2026-12-29',effects:[[i?'tarifa':'regularizar',n,end[i]]]}))
 const b=bridge(sampleTotals(start,66),sampleTotals(end,66),journal({start,end,revisions:revisions.reverse(),complete:true,source:[],events:[]},'2026-12-24','2026-12-31','2027-02-01','2027-02-28'),'2027-02-01','2027-02-28')
 show('Dos hechos en la misma reserva','<p>Caso enriquecido aparte · R · 24 al 31 de diciembre. Ambas revisiones del 29 llegaron en orden inverso.</p>'+overview(b)+b.lines.map(l=>pair(l.a.unit+' · '+causes[l.type],peso(l.a.cents)+' → '+peso(l.b.cents))).join('')+pair('Cambio registrado',peso(b.total))+pair('Noches netas',b.pickup)+act('samples','Ver $100.000 sin venta'))
}
