
function groupMargin(q,k,h,dates=[]){
 const nights=k*q.length

 let displaced=0,loss=0
 q.forEach((v,i)=>{
 const d=h.byDay?.[dates[i]]||h
 const lost=Math.max(0,Math.min(v,d.alt)-Math.max(0,v-k))
 displaced+=lost;loss+=lost*d.contr
 })
 const shift=nights>h.limit?h.extra:0
 const cost=nights*h.unit+shift+loss
 const net=p=>{const g=BigInt(nights)*BigInt(p);return Number(g-(g*BigInt(h.fee)+5000n)/10000n-BigInt(cost))}
 let floor=null
 if(nights&&h.fee<10000){
 let l=0,r=Number(BigInt(cost)*10000n/BigInt(nights*(10000-h.fee)))+1
 while(l<r){const m=Math.floor((l+r)/2);if(net(m)>=0)r=m;else l=m+1}
 floor=l
 }
 return {nights,loss,displaced,shift,cost,net:net(h.offer),floor}
}
function divide(target,weights,cap){
 const out=weights.map(()=>0)
 let left=target
 while(left){
 const indices=weights.map((w,i)=>i).filter(i=>weights[i]>0&&out[i]<cap[i])
 if(!indices.length)throw Error('Inviable con los topes y pesos indicados. Revisá cupo, cierres o distribución.')
 const den=indices.reduce((a,i)=>a+BigInt(weights[i]),0n)
 const batch=indices.map(i=>{
 const x=BigInt(left)*BigInt(weights[i])
 return {i,qty:Math.min(cap[i]-out[i],Number(x/den)),rem:x%den}
 })
 for(const {i,qty} of batch){out[i]+=qty;left-=qty}
 batch.sort((a,b)=>a.rem===b.rem?a.i-b.i:a.rem>b.rem?-1:1)
 for(const {i} of batch)if(left&&out[i]<cap[i]){out[i]++;left--}
 }
 return out
}
function allocate(h){
 const days=Array.from({length:28},(_,i)=>i+1),cap=days.map(d=>d===8?0:d===9?45:66)
 const weights=days.map(d=>d===14?h.event:d%7===6?h.sat:d%7===2?h.tue:10000)
 if(!h.count&&h.sum)throw Error('Inviable repartir ingresos sin noches.')
 const qty=divide(h.count,weights,cap)
 const cents=divide(h.sum,qty,days.map(()=>h.sum))
 return {days,cap,qty,cents}
}
function operating(h){
 const m=h.rate-h.cost
 const fn=n=>m*n-h.fixed-(n>h.bound?h.add:0)
 const segments=[]
 for(const [lo,hi] of [[0,Math.min(h.bound,h.v)],[h.bound+1,h.v]]){
 if(lo>hi)continue
 const fixed=h.fixed+(lo>h.bound?h.add:0)
 const first=m>0?Math.max(lo,up(fixed,m)):fn(lo)>=0?lo:null
 const last=m<0?Math.min(hi,Math.floor(-fixed/(-m))):hi
 const valid=first!=null&&first<=last
 const runs=[]
 function put(start,end,state){if(start<=end)runs.push({start,end,state})}
 if(!valid)put(lo,hi,'Pérdida')
 else{
  put(lo,first-1,'Pérdida')
  if(m===0)put(first,last,'Equilibrio')
  else{
   const zero=fn(first)===0
   if(zero)put(first,first,'Equilibrio')
   put(first+Number(zero),last,'Ganancia')
  }
  put(last+1,hi,'Pérdida')
 }
 segments.push({lo,hi,first:valid?first:null,last:valid?last:null,runs})
 }
 return {m,segments,amount:fn(h.sold),fn}
}
const baseMesa={
 lotForm:{partial:false,minK:1,maxK:30,mult:1,original:"2027-02-06",flex:0,accept:false,byDay:{},offer:12000000,fee:700,unit:3000000,alt:25,contr:9000000,limit:80,extra:35000000,cat:'',keep:true},
 budgetForm:{count:1419,sum:16000000000,sat:14000,tue:7000,event:18000},
 periodForm:{v:1773,sold:1428,rate:11200000,cost:3000000,fixed:11000000000,bound:1400,add:600000000}}
function deskForm(id,fields,extra=''){
 return `<form id="${id}"><div class="entry">${moneyFields(session()[id]||baseMesa[id],fields,id).slice(19,-6)}${extra}</div><p role="alert" class="deskErr"></p><button class="solid">Aplicar supuestos</button></form>`
}
const topeOferta=1000000000
function pisoDemo(v){
 return 'Equilibrio matemático '+peso(v)+(v>topeOferta?' · sin solución dentro del rango de la demo (máximo '+peso(topeOferta)+').':' · no es tarifa sugerida.')
}
function ofertas(stock,h){
 const i=stock.findIndex(r=>r.date===h.original),rad=h.accept?h.flex:0
 if(i<0||i+3>stock.length||rad>397||h.partial&&(!h.minK||h.minK>h.maxK||h.maxK>30||!h.mult))throw Error('Revisá fechas y límites de 1 a 30 habitaciones.')
 const ks=Array.from({length:30},(_,n)=>n+1).filter(k=>h.partial?k>=h.minK&&k<=h.maxK&&k%h.mult===0:k===30)
 if(!ks.length)throw Error('No hay múltiplos dentro del rango.')
 const wins=[]
 for(let j=Math.max(0,i-rad);j<=Math.min(stock.length-3,i+rad);j++){
  const rows=stock.slice(j,j+3),dates=rows.map(x=>x.date),a=capacityCheck(rows,30,h.cat,h.keep)
  const price=k=>a.limit!=null&&k<=a.limit?{k,dates,a,...groupMargin(a.quantities,k,h,dates)}:null
  const options=ks.map(price).filter(Boolean).sort((x,y)=>y.net-x.net||x.k-y.k)
  wins.push({dist:Math.abs(j-i),dates,a,price,options})
 }
 wins.sort((x,y)=>x.dist-y.dist||x.dates[0].localeCompare(y.dates[0]))
 const viable=wins.filter(w=>w.options.length),near=viable.find(w=>w.dist)
 const optimal=viable.slice().sort((x,y)=>y.options[0].net-x.options[0].net)[0]
 const orig=wins[0],request=orig.price(30)
 const best=optimal?.options[0],win=best?.net>0?best:null
 const fmt=x=>x?`${x.k} × 3 · ${x.dates.join(' / ')} · ${sign(x.net,peso)}`:partial?'Verificar disponibilidad':'Sin cupo compatible'
 const fee=x=>applyPct(x.nights*h.offer,h.fee)
 const reason=x=>`${x.nights} noches · bruto ${peso(x.nights*h.offer)} − comisión ${peso(fee(x))} − variable ${peso(x.nights*h.unit)} − ${x.displaced} desplazadas por ${peso(x.loss)} − turno ${peso(x.shift)}. ${pisoDemo(x.floor)} Libres ${x.a.quantities.join('/')} · comunes ${x.a.common}. ${x.k>x.a.common?'Requiere mudanza':'Sin mudanza necesaria'}.`
 const marginal=x=>{
  if(x.k===30||x.k>=x.a.limit)return 'Otra habitación excede el pedido o el cupo.'
  const y=optimal.price(x.k+1)
  return `Una habitación más (${ks.includes(y.k)?'admitida':'fuera de condiciones'}) cambia el aporte en ${sign(y.net-x.net,peso)}. Costo adicional ${peso(y.cost-x.cost+fee(y)-fee(x))}, incluido refuerzo ${peso(y.shift-x.shift)} y desplazamiento ${peso(y.loss-x.loss)}.`
 }
 const unknown=wins.filter(w=>w.a.limit==null)
 const missing=[...new Set(unknown.flatMap(w=>w.dates.filter(d=>!Array.isArray(stock.find(r=>r.date===d)?.rooms))))]
 const partial=unknown.length>0
 const compare=(a,b)=>`${a.k} → ${b.k} habitaciones · aporte ${peso(a.net)} → ${peso(b.net)} (${sign(b.net-a.net,peso)}). Cambio de costos ${sign(b.cost-a.cost+fee(b)-fee(a),peso)}, de los cuales ${peso(b.shift-a.shift)} son refuerzo.`
 const jump=[]
 if(best){
  const next=ks.find(k=>k>best.k),y=next&&optimal.price(next)
  jump.push(y?'Siguiente cupo negociable · '+compare(best,y):next?`El siguiente tamaño admitido (${next}) excede el cupo.`:'Sin tamaño mayor admitido por el cliente.')
  const step=ks.findIndex(k=>3*k>h.limit)
  if(step>0&&h.extra&&optimal.price(ks[step]))jump.push('Salto de personal · '+compare(optimal.price(ks[step-1]),optimal.price(ks[step])))
 }
 const decision=partial?('Verificar disponibilidad'+(best?' · mejor oferta comprobada '+best.k+' por noche · '+sign(best.net,peso):'')):win?`Negociaría ${win.k} habitaciones por noche · ${sign(win.net,peso)}`:best?.net===0?'Empate con rechazo · renegociar':best?'Rechazar o renegociar · todas pierden':'Rechazar o pedir otras condiciones'
 const gap=request&&(!partial||best)?`${sign((win?.net??0)-request.net,peso)} frente a 30 en origen${partial?' entre opciones verificadas':''}.`:'Sin diferencia comprobable frente al pedido.'
 const warning=partial?`${unknown.length} de ${wins.length} ventanas sin verificar. Falta inventario ${missing.slice(0,5).join(', ')}${missing.length>5?' y '+(missing.length-5)+' fechas más':''}. Sin óptimo global. `:''
 const lines=[decision,warning+gap+' Revisá la demanda desplazada antes de comprometer cupo. Rechazo · $ 0. Aportes estimados, sin disponibilidad real.',
 'Pedido original · '+(request?fmt(request)+(ks.includes(30)?'':' · fuera del rango aceptado'):h.original+' · '+orig.a.msg)+' · libres '+(orig.a.quantities?.join('/')??'sin evidencia')+' · comunes '+(orig.a.common??'—'),
 'Mayor aporte con cupo entre ofertas admitidas · '+fmt(best),
 best?reason(best):partial?'Falta verificar las fechas pendientes.':'Sin combinación de fecha y tamaño.',
 ...(best?[marginal(best)]:[]),...jump,
 ...(request?[`Referencia de 30 · ${reason(request)}`]:[]),
 'Otra ventana más cercana verificada · '+(rad?fmt(near?.options[0]):'sin cambio de fechas autorizado'),
 `Pedido ${h.original} por 3 noches · ${h.partial?h.minK+'–'+h.maxK+' en múltiplos de '+h.mult:'solo 30'} · rango admitido ±${rad} días dentro del horizonte · ${h.keep?'continuidad obligatoria':'admite mudanzas'} · categoría ${h.cat===''?'todas':+h.cat+1}.`,
 `ARS · oferta uniforme ${peso(h.offer)} · comisión ${pct(h.fee/100)} · costo/noche ${peso(h.unit)} · extra ${peso(h.extra)} al superar ${h.limit} noches. Otra demanda diaria ${h.alt} a ${peso(h.contr)} de aporte.`,...Object.entries(h.byDay).map(([d,v])=>d+' · '+v.alt+' a '+peso(v.contr))]
 return {ks,wins,orig,optimal,win,near,request,lines,missing,partial}
}
function lotPlan(h){
 return ofertas(availability(data,cut,series(cut,add(cut,1),add(cut,400))),h)
}
function exportLot(){
 return ['Xenia Executive · 2G.5 · DATOS SIMULADOS · Grupo · corte '+cut,...lotPlan(session().lotForm||baseMesa.lotForm).lines]
}
document.addEventListener('click',ev=>{
 const a=ev.target.closest('[data-a]')?.dataset.a
 if(a==='julio'){
  session().lotForm={...baseMesa.lotForm,original:'2027-07-13',partial:true}
  render();$('.negocia').scrollIntoView()
 }
 if(a==='saveLot'){boardNotes.push({when:'Grupo · '+cut,text:exportLot()});showNotes()}
 if(a==='reportLot'){
  const lines=exportLot()
  $('#paper').innerHTML=lines.map(x=>'<p>'+esc(x)+'</p>').join('')
  show('Informe del grupo',$('#paper').innerHTML+act('print','Imprimir')+'<textarea readonly id="shortText">'+esc(lines.join('\n'))+'</textarea>'+act('copy','Seleccionar texto'))
 }
})
function deskGroup(){
 const h=session().lotForm||baseMesa.lotForm
 const {ks,wins,orig,optimal,win,lines:summary}=lotPlan(h)
 const lines=Object.entries(h.byDay).map(([day,d])=>[day,d.alt,numAR(d.contr,'amt')].join(' | ')).join('\n')
 function table(w){
 return `<details><summary>${w.dates[0]} · ${ks.length} tamaños y rechazo</summary><p>Libres ${w.a.quantities?.join(' / ')} · comunes ${w.a.common??'—'}. Aporte tras desplazamiento y refuerzo.</p>${pair('Rechazar','$ 0')}${ks.map(k=>{
 const z=w.price(k)
 return pair(k+' hab. · '+(z?z.displaced+' despl.'+(z.shift?' · turno':''):''),z?sign(z.net,peso):w.a.limit==null?'Verificar disponibilidad':'Sin cupo acreditado')
 }).join('')}</details>`
 }
 return `<article class="card pad negocia"><div class="eyebrow">GRUPO · ${h.original} AL ${add(h.original,2)} · 3 NOCHES · DATOS SIMULADOS</div>
 <h2>${summary[0]}</h2><p>${summary[1]}</p><div class="duo"><section><h3>Pedido</h3>${summary[2]}</section><section><h3>Comparación por aporte</h3>${summary[3]}</section></div>
 <p>${summary[4]}</p><div class="flag">${summary.slice(5,-2-Object.keys(h.byDay).length).join('<br>')}</div>
 <p>${summary.slice(-2-Object.keys(h.byDay).length).join('<br>')}</p>
 <div class="actions">${act('reportLot','Informe y texto del grupo')}${act('saveLot','Guardar grupo')}${act('notes','Memoria')}${act('julio','Reemplazar por ejemplo de julio · 1 a 30')}</div>
 ${table(orig)}${optimal&&orig!==optimal?table(optimal):''}
 <details><summary>Mejor aporte por ventana · ${wins.length} evaluadas</summary>${wins.map(w=>pair(w.dates[0],w.options.length?w.options[0].k+' hab. · '+sign(w.options[0].net,peso):w.a.limit==null?'Sin evidencia':'Sin cupo')).join('')}</details>
 <p>Rango continuo de inicios aceptados en la simulación. En empate se prefiere la fecha más cercana, luego la anterior y el tamaño menor. El precio sigue pendiente de aceptación.</p></article>`+
 `<article class="card pad"><h3>Supuestos del grupo · ARS</h3>${deskForm('lotForm',[['partial','Cliente admite parciales','bool'],['minK','Mínimo si admite','count'],['maxK','Máximo si admite','count'],['mult','Múltiplo si admite','count'],['flex','Flexibilidad ± días','count'],['accept','Cliente admite este rango','bool'],['offer','Oferta por noche'],['fee','Comisión %','pct'],['unit','Costo unitario'],['alt','Otra demanda diaria','count'],['contr','Aporte alternativo por noche'],['limit','Turno al superar','count'],['extra','Costo extra una vez'],['keep','Mismo cuarto','bool']],`<label>Primera noche<input type="date" id="lotDate" value="${h.original}"></label><label>Por fecha · una línea por excepción (día | demanda | aporte ARS)<textarea id="byDay" placeholder="2027-02-06 | 12 | 90.000">${esc(lines)}</textarea></label><label>Categoría<select id="lotCat">`+['','0','1','2'].map(t=>option(t,t===''?'Todas':+t+1,h.cat)).join('')+'</select></label>')}<p>Equilibrio matemático, sin sugerencia de tarifa. Primer centavo que cubre costo, turno, comisión y contribución desplazada. Demanda hipotética limitada por cupo cada día.</p></article>`
}
function budgetPanel(){
 const h=session().budgetForm||baseMesa.budgetForm,{days,qty,cap,cents}=allocate(h)
 const v=cap.reduce((a,b)=>a+b)
 return `<article class="card pad"><h2>Febrero 2027 · presupuesto de práctica</h2><p>Práctica P1 · ARS · ${v} vendibles · no modifica el observado. 8 cerrado, 9 parcial, evento el 14. Distribución por pesos sobre capacidad física simulada. Lunes normal 100%. El ingreso se reparte según las noches.</p>
 ${pair('Asignado',h.count+' / '+v+' · '+pct(ratio(h.count,v,100)))}${pair('Ingreso / ADR',peso(h.sum)+' / '+cash(ratio(h.sum,h.count),2))}
 ${deskForm('budgetForm',[['count','Noches','count'],['sum','Ingreso ARS'],['sat','Sábado %','weight'],['tue','Martes %','weight'],['event','Evento %','weight']])}
 <details><summary>Conciliar las 28 fechas</summary>${days.map((d,i)=>pair(d+' feb · '+(d===14?'evento':d%7===6?'sáb':d%7===2?'mar':''),qty[i]+' / '+cap[i]+' · '+peso(cents[i]))).join('')}</details></article>`
}
function periodPanel(){
 const h=session().periodForm||baseMesa.periodForm,q=operating(h)
 return `<article class="card pad"><h2>Febrero 2027 · estructura M1</h2><p>ARS · mes de práctica independiente · ${h.v} vendibles. Resultado simplificado de alojamiento. Usá ingreso unitario comparable después de costos del canal. Excluye otros departamentos, financiación e impuestos. No es utilidad neta.</p>
 ${pair('Margen unitario',peso(q.m))}${pair('Resultado del mes',peso(q.amount))}${q.segments.flatMap(s=>s.runs).map(r=>pair((r.start===r.end?'Solo '+r.start:r.start+'–'+r.end)+' noches',r.state)).join('')}
 <p>Con 20 menos y 20 más dentro del cupo · ${peso(q.fn(Math.max(0,h.sold-20)))} / ${peso(q.fn(Math.min(h.v,h.sold+20)))}</p>
 ${deskForm('periodForm',[['v','Capacidad','count'],['sold','Vendidas','count'],['rate','Ingreso / noche'],['cost','Variable / noche'],['fixed','Fijos ARS'],['bound','Escalón al superar','count'],['add','Semifijo adicional']])}
 <p>Margen × noches menos fijos y un solo escalón si corresponde. Si cambia el precio unitario, revisá los dos tramos.</p></article>`
}
function mesa(c){
 return `<section class="brief"><div class="capline">LABORATORIO · FUERA DEL PRESUPUESTO OBSERVADO</div><h2>Mesa de decisión</h2><p>Tres ejercicios independientes. Sus cambios quedan en esta sesión y no modifican el hotel.</p></section>
 ${deskGroup()}<div class="duo">${budgetPanel()}${periodPanel()}</div>`
}
document.addEventListener('submit',ev=>{
 const form=ev.target,id=form.id
 if(!Object.hasOwn(baseMesa,id))return
 ev.stopImmediatePropagation();ev.preventDefault()
 try{
 const h=decode(form)
 if(id==='lotForm'){h.cat=$('#lotCat').value
 h.original=$('#lotDate').value
 const valid=Array.from({length:400},(_,i)=>add(cut,i+1))
 if(!valid.slice(0,398).includes(h.original)||h.flex>397)throw Error('Elegí tres noches dentro de las 400 fechas y hasta 397 días de flexibilidad.')
 h.byDay={}
 for(const l of $('#byDay').value.split('\n').filter(l=>l.trim())){
 const [day,n,v,...rest]=l.split('|').map(s=>s.trim())
 if(!valid.includes(day)||h.byDay[day]||rest.length)throw Error('Fecha repetida, fuera de horizonte o formato inválido.')
 h.byDay[day]={alt:parseAR(n,'count'),contr:parseAR(v)}
 if(h.byDay[day].contr>1000000000)throw Error('Máximo $10 M por alternativa.')
 }
 if(h.fee>=10000||Math.max(h.offer,h.unit,h.contr)>topeOferta)throw Error('Comisión menor a 100% y valores por noche hasta $10 M.');lotPlan(h)}
 if(id==='budgetForm')allocate(h)
 if(id==='periodForm'&&(h.sold>h.v||h.v>2046||Math.max(h.rate,h.cost)>1000000000))throw Error('Revisá ventas y cupo (hasta 66 × 31) y precios hasta $10 M.')
 session()[id]=h;render();(id==='lotForm'?$('.negocia'):$('#'+id).closest('article')).scrollIntoView({block:'start'})
 }catch(e){form.querySelector('.deskErr').textContent=e.message}
},true)
const boardNotes=[]
function saveBoard(){
 const both=pairPlan(context()),d=decide(both,policy())
 boardNotes.push({when:label(cut)+' vs '+label(prev())+' · '+label(from)+' – '+label(to),text:d.lines.concat(both.map(note))})
 showNotes()
}
function showNotes(){
 show('Evaluaciones guardadas · DATOS SIMULADOS',boardNotes.map(m=>'<article class="evidence"><b>'+m.when+'</b>'+m.text.map(t=>'<p>'+esc(t)+'</p>').join('')+'ARS · Hipótesis, sin ejecución.</article>').join('')||'No hay evaluaciones guardadas.')
}
document.addEventListener('click',e=>{
 const action=e.target.closest('[data-a]')?.dataset.a
 if(action==='saveBoard')saveBoard()
 if(action==='notes')showNotes()
})


function note({x,u,z,e},i){
 return 'AB'[i]+' · '+detailsOf(x,z,'Comparar con la política común')+' · '+policyText(policy())+' · '+z.forecast.firm+' firmes / '+z.V+' vendibles · '+z.forecast.free+' libres · registro '+peso(z.forecast.amount)+' · ADR '+cash(ratio(z.forecast.amount,z.forecast.rated),2)+' · aporte esperado '+peso(e.margin)+' · '+(u.known?(u.split?peso(u.room)+' por noche + '+u.persons+' pax × '+peso(u.breakfast)+' por noche + '+u.exits+' salidas × '+peso(u.exitFee):peso(u.cost)+' por noche incluido desayuno')+' · '+pct(u.rate/100)+' comisión sobre '+pct(u.mix/100)+' del neto · cobro '+pct(u.collection/100)+' · extra '+peso(u.step)+' al superar '+u.threshold:'costos incompletos')
}
function abPrint(){
 const c=context(),ab=pairPlan(c),q=summarizePair(...ab.map(o=>o.e))
 const title='Xenia Executive · Hotel del Faro · DATOS SIMULADOS · A/B'
 const p=label(cut)+' 06:00 ART vs '+label(c.prior)+' · '+(c.p?'cortes disponibles':'sin comparación válida')+' · estadías '+label(from)+' — '+label(to)+' · '+planTitle()
 const lines=[title,p,...decide(ab,policy()).lines,...ab.map(note),'ARS · Solo aporte nuevo. Sin conclusión fiscal ni ejecución.']
 const txt=lines.join('\n')
 $('#paper').innerHTML=lines.map(t=>'<p>'+esc(t)+'</p>').join('')
 show('Informe A/B',$('#paper').innerHTML+act('print','Imprimir')+'<textarea id="shortText" readonly>'+esc(txt)+'</textarea>'+act('copy','Seleccionar texto'))
}
document.addEventListener('click',ev=>{if(ev.target.closest('[data-a="printAB"]'))abPrint()})

