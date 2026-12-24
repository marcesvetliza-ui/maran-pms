// Oráculo independiente para el contrato sintético, sin usar el generador ni la UI.
import fs from 'node:fs'
import assert from 'node:assert/strict'
const raw=fs.readFileSync('datos.json','utf8'),db=JSON.parse(raw)
const {cuts,fields,source,inventory,events,start,end,gap}=db
assert(fs.readFileSync('Executive.html','utf8').includes(raw),'El HTML no contiene datos.json')
const day=(d,i)=>new Date(Date.parse(d)+i*86400000).toISOString().slice(0,10)
const ensure=(ok,msg)=>{if(!ok)throw Error('CONTROL: '+msg)}
const versions=new Map(),nights=new Map(),log=[]
for(const n of source){
 const history=versions.get(n.unit)||[]
 ensure(!history.some(s=>s.since===n.since),(n.group?'grupo':'identidad')+' duplicado '+n.unit)
 ensure(n.unit===n.id+'/1'&&n.since<n.date&&(!n.until||n.until>n.since),'identidad o vigencia '+n.unit)
 ensure(({confirmed:'firm',tentative:'provisional',reserved:'pending'})[n.status]===n.kind,'clase fuente '+n.unit)
 ensure(n.quality===(n.gross===null?'missing':n.group?'estimated':'known'),'calidad '+n.unit)
 ensure(n.gross===null?n.cents===null:n.gross-n.discount===n.cents&&Number.isSafeInteger(n.cents)&&n.cents>=0,'importe fuente '+n.unit)
 if(n.cents===0)ensure(n.reason===(n.gross?'descuento completo':'cortesía'),'motivo '+n.unit)
 history.push(n); versions.set(n.unit,history)
 if(!nights.has(n.date))nights.set(n.date,[])
 nights.get(n.date).push(n)
}
for(const history of versions.values()){
 history.sort((a,b)=>a.since.localeCompare(b.since))
 const first=history[0],last=history.at(-1)
 if(first.since>start&&first.since<=end)log.push([first.since,first.date,'alta',first.id])
 if(last.until)log.push([last.until,last.date,'anulación',last.id])
 for(let i=1;i<history.length;i++){
  const a=history[i-1],b=history[i]
  ensure(a.until===b.since&&a.id===b.id,'continuidad '+a.unit)
  if(a.date!==b.date)log.push([b.since,a.date,'sale por fecha',a.id],[b.since,b.date,'entra por fecha',b.id])
  else if(a.room!==b.room)log.push([b.since,a.date,'traslado',a.id,a.room+' → '+b.room])
  else if(a.cents!==b.cents)log.push([b.since,a.date,'tarifa',a.id,a.cents,b.cents])
  else throw Error('versión redundante')
 }
}
const seen=new Set()
for(const e of events){
 const key=JSON.stringify(e.slice(0,4))
 ensure(!seen.has(key),e[2]+' duplicado '+key);seen.add(key)
}
const signatures=rows=>rows.map(e=>JSON.stringify(e)).sort()
const actual=signatures(events)
for(const [i,e] of signatures(log).entries())ensure(actual[i]===e,'movimiento ausente o divergente, esperado '+e)
ensure(events.length===log.length&&events.length===4042,'movimiento adicional o faltante')
const dates=Object.keys(cuts)
assert.deepEqual(dates,Array.from({length:37},(_,i)=>day(start,i)).filter(d=>d!==gap))
let compared=0,validated=0,entries=0,exits=0
for(const [j,c] of dates.entries()){
 const prior=dates[j-1],shift=j?(Date.parse(c)-Date.parse(prior))/86400000:0
 entries+=shift;exits+=shift
 assert.equal(cuts[c].length,400)
 const moves=events.filter(e=>e[0]>prior&&e[0]<=c)
 for(const [i,row] of cuts[c].entries()){
  const d=day(c,i+1),where=c+' / '+d
  const {physical,blocked}=inventory[d]
  const active=(nights.get(d)||[]).filter(n=>n.since<=c&&(!n.until||n.until>c))
  const reserved=[...blocked,...active.map(n=>n.room)]
  ensure(reserved.every(n=>n>=101&&n<101+physical)&&new Set(reserved).size===reserved.length,'inventario '+where)
  const firm=active.filter(n=>n.status==='confirmed'),rated=firm.filter(n=>n.cents!=null),est=firm.filter(n=>n.quality==='estimated')
  const total=arr=>arr.reduce((v,n)=>v+n.cents,0)
  const expected={physical,cap:physical-blocked.length,firm:firm.length,prov:active.filter(n=>n.status==='tentative').length,
   pending:active.filter(n=>n.status==='reserved').length,free:physical-reserved.length,
   amount:firm.length&&!rated.length?null:total(rated),rated:rated.length,estimate:est.length,estimatedAmount:total(est),
   missing:firm.length-rated.length,gift:firm.filter(n=>n.reason==='cortesía').length,
   zero:firm.filter(n=>n.reason==='descuento completo').length,group:firm.filter(n=>n.group).length}
  for(const key of ['ota','agency','direct'])expected[key]=firm.filter(n=>n.channel===key).length
  assert.equal(expected.ota+expected.agency+expected.direct,firm.length)
  assert.equal(fields.length,row.length)
  for(const [k,value] of Object.entries(expected)){
   const msg=k==='amount'?'importe':['prov','pending'] .includes(k)?'clase':k
   ensure(row[fields.indexOf(k)]===value,msg+' '+where+' esperado '+value)
  }
  validated++
  if(!j||i+shift>=400)continue
  const net=moves.filter(e=>e[1]===d).reduce((n,e)=>n+({alta:1,'anulación':-1,'entra por fecha':1,'sale por fecha':-1}[e[2]]||0),0)
  assert.equal(firm.length-cuts[prior][i+shift][1],net,where)
  compared++
 }
}
assert.deepEqual([validated,compared,entries,exits],[14400,13964,36,36])
console.log({validated,compared,entries,exits,versions:source.length,validCuts:dates.length,gap,events:events.length})
