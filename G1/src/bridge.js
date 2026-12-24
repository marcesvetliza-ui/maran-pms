// Atribución sobre prestaciones ya valoradas. No calcula precios del PMS.
const causes={
 alta:'Altas nuevas',anulación:'Anulaciones explícitas',fecha:'Cambio de fecha',
 entrada:'Entrada por cambio de fecha',salida:'Salida por cambio de fecha',
 tarifa:'Cambio de tarifa',traslado:'Traslado sin efecto económico',
 completar:'Tarifas completadas',perder:'Tarifas perdidas',regularizar:'Estimadas reemplazadas por conocidas',
 administrativa:'Correcciones administrativas',conversión:'Conversión de provisional a firme',
 reclasificación:'Otras reclasificaciones',combinada:'Modificación combinada',
 extensión:'Extensión de estadía',reducción:'Reducción de estadía',categoría:'Cambio de categoría',
 descuento:'Cambio de descuento',pendiente:'Pendiente de explicar'
}
// Datos 2E.1: solo usar hechos singulares, sin fabricar una secuencia.
function journal(db,prior,cut,from,to){
 const out=[],idx=new Map(),buckets=new Map(),edges=new Map()
 const between=d=>d>prior&&d<=cut,inside=n=>n&&n.date>=from&&n.date<=to
 function push(map,k,v){if(!map.has(k))map.set(k,[]);map.get(k).push(v)}
 for(const n of (db.source||[]))if(between(n.since)||between(n.until))push(idx,n.unit,n)
 for(const [at,d,type,id] of (db.events||[]))if(between(at))push(buckets,id+'@'+at,{d,type})
 for(const [unit,vs] of idx)for(const day of new Set(vs.flatMap(n=>[n.since,n.until]).filter(between))){
  const left=vs.filter(n=>n.until===day),right=vs.filter(n=>n.since===day)
  const a=left[0],b=right[0],k=(a||b).id+'@'+day
  push(edges,k,{a,b,day,ok:!!unit&&left.length<=1&&right.length<=1&&(!a||!b||a.id===b.id)})
 }
 for(const [k,group] of edges){
  const acts=buckets.get(k)||[]
  for(const {a,b,day,ok} of group){
   if(!inside(a)&&!inside(b))continue
   let type='pendiente'
   if(group.length===1&&ok){
    if(acts.length===1&&acts[0].d===(a||b).date)type=acts[0].type
    if(a&&b&&acts.length===2&&acts.some(e=>e.type==='sale por fecha'&&e.d===a.date)&&acts.some(e=>e.type==='entra por fecha'&&e.d===b.date))type='fecha'
   }
   out.push([type,a,b,k,day])
  }
 }
 out.issues=(!db.events&&!db.revisions?1:0)+[...buckets].filter(([k,v])=>!edges.has(k)&&v.some(e=>inside({date:e.d}))).length
 if(db.revisions){
  out.length=0
  const units=new Map(),seen=new Map(),bad=new Set(),used=new Set()
  for(const row of db.revisions){
   if(!between(row.day))continue
   const {movement,day,order,effects}=row
   const stamp=JSON.stringify([day,order,effects])
   if(!movement||!effects?.length||!Number.isInteger(order)){out.issues++;continue}
   if(seen.has(movement)){
    if(seen.get(movement)!==stamp){bad.add(movement);out.issues++}
    continue
   }
   seen.set(movement,stamp)
   for(const [action,a,b] of effects){
    const n=a||b
    if(!n){out.issues++;continue}
    push(units,n.unit,{action,a,b,movement,day,order})
   }
  }
  const same=(a,b)=>!a&&!b||!!a&&!!b&&['id','unit','rev','date','kind','cents','quality','gross','discount','category','room'].every(k=>a[k]===b[k])
  for(const [key,seq] of units){
   seq.sort((a,b)=>a.day.localeCompare(b.day)||a.order-b.order)
   const starts=db.start.filter(n=>n.unit===key),ends=db.end.filter(n=>n.unit===key)
   let last=starts[0],ok=!!key&&starts.length<=1&&ends.length<=1
   used.add(key)
   for(const [i,e] of seq.entries()){
    const {a,b}=e,z=seq[i-1]
    if(!same(last,a)||bad.has(e.movement)||z&&z.day===e.day&&z.order===e.order||
     ![a,b].filter(Boolean).every(x=>x.id&&x.unit===key&&Number.isInteger(x.rev))||
     a&&b&&(a.id!==b.id||b.rev!==a.rev+1))ok=false
    last=b
   }
   if(!same(last,ends[0])||!db.complete)ok=false
   if(!ok){
    out.issues++
    if(starts.length<=1&&ends.length<=1&&(inside(starts[0])||inside(ends[0]))&&!same(starts[0],ends[0])){
     out.push(['pendiente',starts[0],ends[0],key,cut]);continue
    }
   }
   for(const e of seq)if(inside(e.a)||inside(e.b))out.push([ok?e.action:'pendiente',e.a,e.b,e.movement,e.day,e.order])
  }
  for(const n of [...db.start,...db.end])if(!used.has(n.unit)&&inside(n)&&!same(db.start.find(s=>s.unit===n.unit),db.end.find(s=>s.unit===n.unit))){used.add(n.unit);out.issues++;out.push(['pendiente',db.start.find(s=>s.unit===n.unit),db.end.find(s=>s.unit===n.unit),n.unit,cut])}
  if(!db.complete)out.issues++
 }
 return out.sort((a,b)=>a[4].localeCompare(b[4])||(a[5]||0)-(b[5]||0)||String(a[3]).localeCompare(String(b[3])))
}
function bridge(start,end,entries,from,to){
 const inside=s=>!!s&&s.date>=from&&s.date<=to
 const eligible=s=>inside(s)&&s.kind==='firm'
 // Contribución a la suma REGISTRADA. El total no disponible nunca se imputa.
 const value=s=>eligible(s)&&s.cents!=null?s.cents:0
 const comparable=start.amount!=null&&end.amount!=null
 const total=comparable?end.amount-start.amount:null
 const lines=[]
 for(const [action,a,b,key,when] of entries){
  if(!inside(a)&&!inside(b))continue
  let type=action,reason=''
  const fields=Object.entries({date:'fecha',room:'habitación',category:'categoría',gross:'tarifa bruta',discount:'descuento',kind:'clasificación',quality:'calidad',cents:'importe'}).filter(([k])=>a&&b&&a[k]!==b[k]).map(([,l])=>l)
  const both=a&&b,quality=both&&a.quality!==b.quality
  if(type==='fecha')type=!inside(a)?'entrada':!inside(b)?'salida':'fecha'
  const info=['completar','perder','regularizar','administrativa'].includes(type)
  const amount=value(b)-value(a)
  if(!causes[type]||type==='pendiente')reason='Falta el movimiento que documenta la causa.'
  else if(info&&both&&(a.date!==b.date||a.kind!==b.kind||a.category!==b.category))reason='Cambio conjunto sin desglose de calidad.'
  else if(type==='regularizar'&&(!both||a.quality!=='estimated'||b.quality!=='known'))reason='No se acredita el reemplazo de una estimación.'
  else if(type==='completar'&&(!both||a.cents!=null||b.cents==null)||type==='perder'&&(!both||a.cents==null||b.cents!=null))reason='La cobertura no respalda esta causa.'
  else if(type==='alta'&&a||type==='anulación'&&b)reason='Transición incompatible.'
  else if(quality&&!info)reason='Cambio comercial y de cobertura sin secuencia que separe los efectos.'
  else if(both&&a.unit!==b.unit)reason='Identidad de prestación incompatible.'
  else if(type==='traslado'&&amount)reason='El traslado no justifica un importe diferente.'
  else if(type==='tarifa'&&(!both||a.date!==b.date||a.category!==b.category||a.discount!==b.discount||a.kind!==b.kind))reason='Falta una prestación comparable.'
  if(reason)type='pendiente'
  lines.push({type,section:reason?'pending':info?'info':'trade',amount,nights:+eligible(b)-eligible(a),a,b,
    key:key||'M'+(lines.length+1),when,fields,reason})
 }
 const roll=kind=>lines.filter(l=>l.section===kind).reduce((n,l)=>n+l.amount,0)
 const trade=roll('trade'),info=roll('info'),pending=comparable?total-trade-info:null
 const balance=comparable?pending-roll('pending'):null
 const pickup=end.firm-start.firm
 const nightGap=pickup-lines.reduce((n,l)=>n+l.nights,0)
 return {start,end,lines,total,trade,info,pending,pickup,nightGap,comparable,balance,
  grossPending:lines.filter(l=>l.section==='pending').reduce((n,l)=>n+Math.abs(l.amount),0),issues:entries.issues||0,closed:!entries.issues&&comparable&&pending===0&&!nightGap&&!lines.some(l=>l.section==='pending')}
}
function sampleTotals(states,cap){
 const rows=states.filter(n=>n.kind==='firm')
 const rated=rows.filter(n=>n.cents!==null)
 const estimated=rated.filter(n=>n.quality==='estimated')
 return {cap,firm:rows.length,rated:rated.length,missing:rows.length-rated.length,
  amount:rows.length&&!rated.length?null:rated.reduce((v,n)=>v+n.cents,0),
  estimate:estimated.length,estimatedAmount:estimated.reduce((v,n)=>v+n.cents,0)}
}
function sampleBridge(sample){
 const {before,after,events,cap}=sample
 const entries=events.slice()
 for(const unit of new Set([...before,...after].map(n=>n.unit))){
  const a=before.find(n=>n.unit===unit),b=after.find(n=>n.unit===unit)
  if(JSON.stringify(a)!==JSON.stringify(b)&&!entries.some(e=>(e[1]||e[2]).unit===unit))entries.push(['pendiente',a,b])
 }
 return bridge(sampleTotals(before,cap),sampleTotals(after,cap),entries,'2027-02-01','2027-02-28')
}
