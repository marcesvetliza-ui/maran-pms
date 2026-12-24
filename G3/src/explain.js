let currentBridge,returnView=null
const keyNames={firm:'Firme',provisional:'Provisional',pending:'Pendiente'}
const mark=t=>!t?'Sin comparación':!t.cap?'Cierre total':t.firm&&!t.rated?'Sin valoración':t.missing?'Parcial':t.estimate?'Con estimaciones':'Completo'
function coverageRow(t,title){
 if(!t)return ''
 const known=t.rated-t.estimate
 return `<div class="coverage"><b>${title} · ${mark(t)}</b><span>Conocidas <b>${number(known)}</b> · ${cash(t.amount==null?null:t.amount-t.estimatedAmount)}</span>
 <span>Estimadas <b>${number(t.estimate)}</b> · ${cash(t.amount==null?null:t.estimatedAmount)}</span><span>Sin tarifa <b>${t.missing}</b></span>
 <span>Valorada <b>${pct(ratio(t.rated,t.firm,100))}</b> · Conocida <b>${pct(ratio(known,t.firm,100))}</b></span></div>`
}
function qualityPanel(t,p){
 return `<section class="card qualities">${coverageRow(t,label(cut))}${p?coverageRow(p,label(prev())):''}
 <small>${t.missing||p?.missing?'Comparación de importes parciales. Revisá las noches afectadas, aunque coincida el número de faltantes. ':''}${!t.cap?'Cierre por bloqueo total. ':!t.firm?'Sin ventas. ADR no aplicable. ':!t.rated?'Todas las tarifas firmes son desconocidas. ':''}
 Corte actual · ${t.gift} cortesías y ${t.zero} descuentos completos dentro de las conocidas.</small></section>`
}
function headline(b){
 if(!b.comparable)return 'Sin variación monetaria comparable. Un corte carece de valoración. Se muestran solo movimientos documentados.'
 if(b.issues||b.pending||b.lines.some(l=>l.reason))return 'Hay diferencias sin explicar. Revisá la evidencia antes de atribuir el cambio a ventas.'
 if(b.lines.length===1&&b.lines[0].type==='completar')return 'Se completó una tarifa por '+cash(b.info)+'. Sin cambio comercial.'
 if(b.lines.length===1&&b.lines[0].type==='perder')return 'Se perdió una tarifa por '+cash(-b.info)+'. Sin cambio comercial.'
 if(!b.lines.length)return 'Sin movimientos documentados en las noches elegidas.'
 const subtotal=k=>b.lines.filter(l=>l.type===k).reduce((n,l)=>n+l.amount,0)
 const adds=subtotal('alta'),loss=subtotal('anulación')
 const changes=b.trade-adds-loss
 if(adds||loss)return 'Altas '+sign(adds,cash)+' · Anulaciones '+sign(loss,cash)+' · Otros cambios comerciales '+sign(changes,cash)+'. '+(b.info?'También hubo regularizaciones.':'')
 return 'Cambio neto de '+sign(b.pickup)+' noches firmes. '+(b.lines.some(l=>l.section==='info')?'Hay cambios de información.':'Sin regularizaciones registradas.')
}
function overview(b){
 return `<div class="summary"><div><small>Comercial acreditado</small><strong>${sign(b.trade,cash)}</strong></div>
 <div><small>Información y correcciones</small><strong>${sign(b.info,cash)}</strong></div>
 <div><small>Pendiente de explicar</small><strong>${sign(b.pending,cash)}</strong></div></div>`
}
function contribution(b){
 const groups=Object.keys(causes).filter(k=>b.lines.some(l=>l.type===k))
 const part=b.start.missing||b.end.missing?' · cobertura incompleta':''
 return `<div class="reasons"><p class="lead">${headline(b)}</p>${overview(b)}${uncertain(b)}
 ${pair('Importe inicial · '+mark(b.start),cash(b.start.amount))}
 ${['trade','info','pending'].map((s,i)=>{
 const keys=groups.filter(k=>b.lines.some(l=>l.type===k&&l.section===s))
 if(!keys.length)return ''
 return '<h3>'+['Efectos comerciales','Cambios en la información','Sin atribución suficiente'][i]+'</h3>'+keys.map(k=>{
 const ls=b.lines.filter(l=>l.type===k)
 const ids=new Set(ls.map(l=>(l.a||l.b).id)),moves=new Set(ls.map(l=>l.key))
 return button('cause',k,`<span><b>${causes[k]}</b><small>Reservas: ${ids.size} · Movimientos: ${moves.size} · Noches: ${sign(ls.reduce((n,l)=>n+l.nights,0))}</small></span><strong>${sign(ls.reduce((n,l)=>n+l.amount,0),cash)}</strong>${icon('ChevronRight')}`,'cause')
 }).join('')
 }).join('')}
 ${b.balance?pair('Sin registro suficiente',sign(b.balance,cash)):''}
 ${pair('Importe al cierre · '+mark(b.end),cash(b.end.amount))}
 ${pair('Variación registrada'+part,sign(b.total,cash))}
 ${pair('Pickup de habitaciones-noche',sign(b.pickup))}
 ${b.lines.some(l=>l.reason)?'<p>'+[...new Set(b.lines.map(l=>l.reason).filter(Boolean))].join(' ')+'</p>':''}
 <small>${b.closed?'Conciliación exacta de lo registrado.':b.comparable?'Sin conciliación acreditada. Falta evidencia de los cambios.':'Sin total comparable. Los importes individuales no representan una variación total.'} Los conteos por causa no son aditivos. Un movimiento puede incluir varias noches.</small></div>`
}
function why(t,p){
 if(!p)return '<p>Explicación global suspendida hasta elegir dos cortes con horizonte completo.</p>'
 mainBridge=currentBridge=bridge(p,t,journal(data,prev(),cut,from,to),from,to)
 const missingAt=c=>new Set(data.source.filter(n=>n.kind==='firm'&&n.cents==null&&n.date>=from&&n.date<=to&&n.since<=c&&(!n.until||n.until>c)).map(n=>n.unit))
 const lost=missingAt(prev()),now=missingAt(cut),common=[...now].filter(k=>lost.has(k)).length
 return `<details class="card why"  id="why"><summary>¿Por qué cambió el ingreso? <span>${sign(currentBridge.total,cash)} ${icon('ChevronDown')}</span></summary>${previousSales?button('salesReturn','','← Volver al origen','text'):''}${contribution(currentBridge)}${now.size||lost.size?'<p>Prestaciones sin tarifa en ambos cortes: '+common+'. Solo al inicio: '+(lost.size-common)+'. Solo al cierre: '+(now.size-common)+'.</p>':''}</details>`
}
function state(n){
 if(!n)return 'Sin prestación'
 return `<b>${label(n.date)} · ${keyNames[n.kind]}</b><br>Hab. ${n.room} · Categoría ${n.category+1} · ${({direct:'Directo',agency:'Agencia',ota:'OTA'})[n.channel]||'Ejemplo'} ${n.group?'· Grupo '+n.group:''}
 <br>${n.cents==null?'Tarifa desconocida':(n.quality==='estimated'?'Estimada':'Conocida')+' · '+cash(n.cents,2)}
 ${n.reason?' · '+n.reason:''}
 ${n.gross!=null?'<br>Bruto '+cash(n.gross,2)+' · Descuento '+cash(n.discount,2):''}`
}
function causeView(k){
 const list=currentBridge.lines.filter(l=>l.type===k)
 const content=list.map(l=>`<article class="evidence"><h3>Reserva ${(l.a||l.b).id}</h3>
 <small>Prestación ${(l.a||l.b).unit} · ${l.when?label(l.when):l.key}</small>
 ${l.fields.length?'<p>Cambios · '+l.fields.join(', ')+'</p>':''}
 <div class="state">Antes<br>${state(l.a)}</div><div class="state">Después<br>${state(l.b)}</div>
 ${pair('Dentro del período · '+sign(l.nights)+' noches',sign(l.amount,cash))}
 ${l.reason?'<p>'+l.reason+'</p>':''}</article>`).join('')
 show(causes[k],button('backWhy','','← Volver a la explicación','outline')+(k==='fecha'?'<p>La reserva se reprogramó con el precio de la nueva noche. El registro lo acredita como un solo cambio de fecha.</p>':'')+content)
}
function samples(idx=0){
 const sample=data.cases[idx]
 currentBridge=sampleBridge(sample)
 show('Ejemplos aislados',`<label>Elegí un caso de prueba<select id="sample">${data.cases.map((s,i)=>option(i,s.title,+idx)).join('')}</select></label>
 <p>Febrero de 2027 · Dos cortes ficticios independientes del hotel. Solo se muestran las prestaciones del caso.</p>
 ${contribution(currentBridge)}
 ${[currentBridge.start,currentBridge.end].map((t,i)=>{const m=metrics(t);return pair((i?'Cierre':'Inicio')+' · Ocupación / ADR / RevPAR',pct(m.occ)+' / '+cash(m.adr,2)+' / '+cash(m.rev,2))}).join('')}
 <small>— indica que falta valoración o que no hay denominador. Un cierre total no tiene capacidad vendible.</small>
 ${coverageRow(currentBridge.start,'Inicio')}${coverageRow(currentBridge.end,'Cierre')}`)
}
function onCause(k){
 const idx=$('#sample')?.value
 if(idx==null)currentBridge=mainBridge
 returnView={idx,k,scroll:modal.scrollTop,trigger:document.activeElement}
 causeView(k)
}
let mainBridge
function restoreExplanation(){
 const last=returnView
 if(!last)return
 returnView=null
 if(last.idx!=null){
  samples(last.idx)
  modal.scrollTop=last.scroll
  modal.querySelector('[data-v="'+last.k+'"][data-a="cause"]')?.focus({preventScroll:true})
 }else{
  modal.close()
  last.trigger?.focus({preventScroll:true})
 }
}
