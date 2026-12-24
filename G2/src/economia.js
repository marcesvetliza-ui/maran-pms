
const economicDefault=()=>({cost:3000000,rate:0,mix:10000,collection:0,persons:2,breakfast:600000,room:1200000,exits:0,exitFee:0,threshold:250,step:0,split:false,known:true,rigid:true})
function econ(x,u){
 const nights=x.n,guests=nights*u.persons
 if(!u.persons||u.exits>nights||nights>50000||x.price>100000000000||[u.cost,u.breakfast,u.room,u.exitFee,u.step].some(k=>k>1000000000)||u.persons>12)throw Error('Revisá personas (1 a 12), costos, precio o salidas.')
 const gross=nights*x.price,net=nights*applyPct(x.price,10000-x.disc),agency=applyPct(net,u.mix)
 const commission=applyPct(agency,u.rate),pay=applyPct(net,u.collection)
 const variable=u.split?guests*u.breakfast+u.room*nights+u.exits*u.exitFee:u.cost*nights
 const step=nights>u.threshold?u.step:0
 const margin=!u.known||x.unrated?null:net-commission-pay-variable-step
 return {gross,guests,net,agency,commission,pay,variable,step,margin}
}
function summarizePair(a,b){
 if(a.margin==null||b.margin==null)return null
 const delta=a.margin-b.margin
 return {delta,edge:a.agency?(delta+a.commission)*100/a.agency:null,income:a.net-b.net,saving:b.variable+b.pay+b.step+b.commission-a.variable-a.pay-a.step-a.commission}
}
function newAB(t){
 return [220,290].map((n,i)=>({x:{...fresh(i?'B':'A'),n:Math.min(t.free,n),price:i?11200000:14800000},u:economicDefault()}))
}
function pairPlan(c){
 const s=session()
 if(!s.ab)s.ab=newAB(c.t)
 return s.ab.map(({x,u})=>{
 const z=simulate(c.t,x,c.rows),v=metrics(z.forecast),check=constraint(x,z),a=assessment(z,x)
 return {x,u,z,v,check,a,e:econ(x,u)}
 })
}
function moneyFields(obj,defs,prefix=''){
 return `<div class="entry">${defs.map(([k,l,t='amt'])=>`<label>${l}<input id="${prefix+k}" data-field="${k}" data-format="${t}" ${t==='bool'?'type="checkbox" '+(obj[k]?'checked':''):`inputmode="decimal" value="${numAR(obj[k],t)}"`}></label>`).join('')}</div>`
}
function decode(root){
 return Object.fromEntries(Array.from(root.querySelectorAll('[data-field]'),el=>[el.dataset.field,el.type==='checkbox'?el.checked:parseAR(el.value,el.dataset.format)]))
}
const costs=[['known','Costos suficientes','bool'],['rigid','Metas obligatorias','bool'],['cost','Agregado ARS / noche'],['rate','Comisión %','pct'],['mix','Ingreso comisionable %','pct'],['collection','Cobranza %','pct'],['persons','Pax por habitación','count'],['threshold','Turno si supera noches','count'],['step','Turno extra ARS'],['split','Usar solo desglose','bool'],['breakfast','Desayuno / pax-noche'],['room','Otros / noche'],['exits','Salidas','count'],['exitFee','Limpieza / salida']]
function abView(c){
 const both=pairPlan(c),[a,b]=both,q=summarizePair(a.e,b.e)
 const possible=both.every(o=>!o.check.kind)
 const homogeneous=both.every(({x})=>!x.convert&&!x.drop&&!x.release&&!x.stop&&!x.open&&!x.complete&&!x.rebate&&!x.swing)
 const title=!possible?'Resolver disponibilidad antes de comparar':!homogeneous?'Bases distintas · solo negocio nuevo':!q?'Sin base de costos o precios suficiente':!q.delta?'Igual contribución':(q.delta>0?'A':'B')+' aporta '+peso(Math.abs(q.delta))+' más en volumen'
 return `<div class="brief"><div class="capline">CONTRIBUCIÓN INCREMENTAL · BASE HOMOGÉNEA FICTICIA</div><h2>${title}</h2>
 ${q?`<p>A − B · ingreso ${sign(q.income,peso)} y ahorro de costos ${sign(q.saving,peso)}. Diferencia de libres ${sign(a.v.free-b.v.free)}. No implica otra venta.</p><p>${q.edge!=null&&q.edge>=0&&q.edge<=100?'Igualdad teórica con comisión de A al '+number(q.edge,6)+'% de su parte comisionable, manteniendo B.':'Sin cruce por comisión de A entre 0 y 100%.'}</p>`:'Completá información para comparar.'}
 <p>Solo ventas nuevas. No incluye el efecto monetario de otros cambios de la reserva base. Sin utilidad neta ni validación fiscal. Exigí cupo antes de comprometerte.</p></div>
 <div class="duo">${both.map(({x,z,u,v,e,a,check},i)=>`<article class="card pad"><div class="eyebrow">${i?'B':'A'} · ${esc(x.name)} · ${check.code}</div>
 <h2>${e.margin==null?'No evaluable':peso(e.margin)}</h2>
 ${pair('Nuevas / libres finales',x.n+' / '+v.free)}${pair('Pax-noche',e.guests)}${pair('Aporte por nueva',cash(ratio(e.margin,x.n),2))}
 ${pair('ADR del período',cash(v.adr,2))}${pair('Ingreso del período',peso(v.amount))}
 <div class="flag">${a.status} · ${u.rigid?'mínimos obligatorios':'referencia flexible'} · ${mark(v)}<br>${check.msg}</div>
 ${act('breakdown','Ver cálculo y fuentes',i)} ${act('adopt','Copiar escenario seleccionado',i)}
 </article>`).join('')}</div>
 <div class="actions">${act('printAB','Informe A/B')}${act('saveBoard','Guardar A/B')}${act('notes','Revisar evaluaciones')}${act('mode','Evaluar grupo de 30','mesa')}</div><article class="card pad"><h3>Antes de decidir</h3><p>1 · Verificá la comisión y su base. 2 · Contrastá las metas rígidas. 3 · Comprobá cupo por fecha. Tocá Ver cálculo y fuentes en cada alternativa.</p><h2>Negociación y costos</h2><p>Seleccionado arriba · ${esc(current().name)}. Copiar toma su última versión calculada. Las hipótesis A y B quedan separadas. Si desconocés un costo, desmarcá Costos suficientes.</p>
 <form id="econForm"><div class="duo">${both.map(({x,u},i)=>`<section id="ab${i}"><h3>${i?'B':'A'} · ${esc(x.name)}</h3>${moneyFields({...x,...u},[['n','Noches','count'],['price','Oferta / noche'],['disc','Descuento %','pct'],...costs],'p'+i)}</section>`).join('')}</div>
 <p>ARS por período seleccionado · supuestos de Dirección ficticios, sin comprobación externa. Comisión sobre ingreso nuevo neto de descuento. Un único turno adicional si se supera el límite. Desayuno incluido en el agregado o desglosado por persona.</p>
 <div class="apply"><b role="alert" id="econError"></b><button class="solid">Comparar A y B</button> ${act('abReset','Restablecer A/B')}</div></form></article>`
}
function explainAB(i){
 const {x,u,z,v,e,a,check}=pairPlan(context())[i]
 show('Contribución · '+(i?'B':'A'),`<p>${label(cut)} · ${label(from)} al ${label(to)} · ARS · hipótesis ficticias de Dirección vigentes para estas noches. ${a.detail} · ${a.quality}. ${check.msg}</p>
 ${pair('Oferta '+x.n+' × '+peso(x.price),peso(e.gross))}${pair('Descuento',peso(e.gross-e.net))}${pair('Alojamiento adicional',x.unrated?'Parcial, no comparable':peso(e.net))}
 ${u.known&&!x.unrated?pair('Comisión '+pct(u.rate/100)+' sobre '+peso(e.agency),peso(e.commission))+pair('Cobranza '+pct(u.collection/100),peso(e.pay))+pair(u.split?e.guests+' × '+peso(u.breakfast)+' + '+x.n+' × '+peso(u.room)+' + '+u.exits+' × '+peso(u.exitFee):x.n+' × '+peso(u.cost)+' todo incluido',peso(e.variable))+pair('Escalón por encima de '+u.threshold,peso(e.step))+pair('Neto menos costos',peso(e.margin)):'Falta valoración. Sin comparación.'}
 <p>Firmes ${v.firm}/${v.cap} · ADR ${peso(v.amount)} / ${v.rated} valoradas. ${v.estimate} estimadas, ${v.missing} sin tarifa. Las estimaciones anteriores cambian el cumplimiento del mes, no el aporte de ventas nuevas.</p>`)
}
document.addEventListener('submit',ev=>{
 if(ev.target.id!=='econForm')return
 ev.preventDefault();ev.stopImmediatePropagation()
 try{
 const c=context()
 const next=session().ab.map(({x,u},i)=>{
 const {n,price,disc,...opts}=decode($('#ab'+i))
 const proposal={...x,n,price,disc},cost={...u,...opts}
 simulate(c.t,proposal,c.rows);econ(proposal,cost)
 return {x:proposal,u:cost}
 })
 session().ab=next;render();$('.brief').scrollIntoView({block:'center'})
 }catch(e){$('#econError').textContent=e.message}
},true)
document.addEventListener('click',ev=>{
 const el=ev.target.closest('[data-a]');if(!el)return
 const {a,v}=el.dataset
 if(a==='breakdown')explainAB(+v)
 if(a==='adopt'){session().ab[v].x={...current()};render()}
 if(a==='abReset'){session().ab=null;render()}
 if(a==='finance'){goSim();mode='eco';render()}
})

