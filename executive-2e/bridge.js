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
function journal(db,prior,cut,from,to){
 const entries=[],nightIndex=new Map()
 for(const n of db.source){
  if(n.since>cut||n.until&&n.until<=prior)continue
  if(!nightIndex.has(n.unit))nightIndex.set(n.unit,[])
  nightIndex.get(n.unit).push(n)
 }
 const byKey=new Map()
 for(const [when,date,action,id] of db.events){
  if(when<=prior||when>cut)continue
  const key=id+'@'+when
  if(!byKey.has(key))byKey.set(key,[])
  byKey.get(key).push(action)
 }
 for(const [unit,versions] of nightIndex){
  for(const when of new Set(versions.flatMap(n=>[n.since,n.until]))){
   if(!when||when<=prior||when>cut)continue
   const a=versions.find(n=>n.until===when),b=versions.find(n=>n.since===when)
   if(![a,b].some(n=>n&&n.date>=from&&n.date<=to))continue
   const key=(a||b).id+'@'+when,events=byKey.get(key)||[]
   const type=events.length===2&&events.includes('sale por fecha')&&events.includes('entra por fecha')?'fecha':events[0]
   entries.push([type,a,b,key,when])
  }
 }
 return entries.sort((a,b)=>a[4].localeCompare(b[4]))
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
  closed:comparable&&pending===0&&!nightGap&&!lines.some(l=>l.section==='pending')}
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
