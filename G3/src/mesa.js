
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
 lotForm:{original:"2027-02-06",flex:0,accept:false,byDay:{},offer:12000000,fee:700,unit:3000000,alt:25,contr:9000000,limit:80,extra:35000000,cat:'',keep:true},
 budgetForm:{count:1419,sum:16000000000,sat:14000,tue:7000,event:18000},
 periodForm:{v:1773,sold:1428,rate:11200000,cost:3000000,fixed:11000000000,bound:1400,add:600000000}}
function deskForm(id,fields,extra=''){
 return `<form id="${id}"><div class="entry">${moneyFields(session()[id]||baseMesa[id],fields,id).slice(19,-6)}${extra}</div><p role="alert" class="deskErr"></p><button class="solid">Aplicar supuestos</button></form>`
}
function deskGroup(){
 const h=session().lotForm||baseMesa.lotForm
 const days=availability(data,cut,series(cut,add(cut,1),add(cut,400)))
 const at=d=>days.findIndex(r=>r.date===d)
 const test=i=>capacityCheck(days.slice(i,i+3),30,h.cat,h.keep)

 const i=at(h.original),j=h.accept&&h.flex?days.map((_,n)=>n).filter(n=>n!==i&&n<=397&&Math.abs(n-i)<=h.flex).sort((a,b)=>Math.abs(a-i)-Math.abs(b-i)||a-b).find(n=>test(n).limit>=30):-1
 const lines=Object.entries(h.byDay).map(([day,d])=>[day,d.alt,numAR(d.contr,'amt')].join(' | ')).join('\n')
 function offer(title,index,partial=false){
 if(!(index>=0))return '<article class="card pad"><h3>'+title+'</h3>Sin reprogramación. Se requiere flexibilidad aceptada y cupo dentro del rango.</article>'
 const a=test(index),k=partial?Math.min(29,a.limit):30
 const dates=days.slice(index,index+3).map(d=>d.date);const head=`<h3>${title} · ${dates.join(" · ")}</h3><p>Cupos ${a.quantities?.join(' / ')??'—'} · comunes ${a.common??'—'}</p>`
 if(!k||a.limit==null||k>a.limit)return '<article class="card pad">'+head+(partial?'Sin opción parcial viable.':a.msg)+'</article>'
 const z=groupMargin(a.quantities,k,h,dates)
 return `<article class="card pad">${head}<p>${k>a.common?'Requiere mudanza':'Sin mudanza necesaria'} · ${z.nights} noches. Aceptación final pendiente.</p><h2>${sign(z.net,peso)}</h2>${pair('Cuartos × 3',k)}${pair('Negocio bruto',peso(z.nights*h.offer))}${pair('Comisión',peso(applyPct(z.nights*h.offer,h.fee)))}${pair('Costo / turno',peso(h.unit*z.nights)+' / '+peso(z.shift))}${pair('Desplazo '+z.displaced,peso(z.loss))}${pair('Piso por noche',peso(z.floor))}</article>`
 }
 return `<h2>Grupo · 30 habitaciones por tres noches</h2><p>Ejercicio aparte del período seleccionado. Foto del ${label(cut)}, horizonte de 400 días. Rango consentido ±${h.accept?h.flex:0} días. Se muestra el inicio viable más cercano, priorizando el anterior en empate. No acredita aceptación del precio. Sin ingresos complementarios. Al desmarcar continuidad se permiten mudanzas.</p>
 <div class="compareCards"><article class="card pad"><h3>Rechazar</h3><h2>$ 0</h2>Referencia incremental. Se conservan las otras oportunidades hipotéticas.</article>${offer('Completo',i)}${offer('Parcial',i,true)}${offer('Otra ventana',j)}</div>
 <article class="card pad"><h3>Supuestos del grupo · ARS</h3>${deskForm('lotForm',[['flex','Flexibilidad ± días','count'],['accept','Cliente admite este rango','bool'],['offer','Oferta por noche'],['fee','Comisión %','pct'],['unit','Costo unitario'],['alt','Otra demanda diaria','count'],['contr','Aporte alternativo por noche'],['limit','Turno al superar','count'],['extra','Costo extra una vez'],['keep','Mismo cuarto','bool']],`<label>Primera noche<input type="date" id="lotDate" value="${h.original}"></label><label>Por fecha · una línea por excepción (día | demanda | aporte ARS)<textarea id="byDay" placeholder="2027-02-06 | 12 | 90.000">${esc(lines)}</textarea></label><label>Categoría<select id="lotCat">`+['','0','1','2'].map(t=>option(t,t===''?'Todas':+t+1,h.cat)).join('')+'</select></label>')}<p>Piso = primer centavo que cubre costo, turno, comisión y contribución desplazada. Demanda hipotética limitada por cupo cada día.</p></article>`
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
 if(h.fee>=10000||Math.max(h.offer,h.unit,h.contr)>1000000000)throw Error('Comisión menor a 100% y valores por noche hasta $10 M.')}
 if(id==='budgetForm')allocate(h)
 if(id==='periodForm'&&(h.sold>h.v||h.v>2046||Math.max(h.rate,h.cost)>1000000000))throw Error('Revisá ventas y cupo (hasta 66 × 31) y precios hasta $10 M.')
 session()[id]=h;render();$('#'+id).closest('article').scrollIntoView({block:'center'})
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

