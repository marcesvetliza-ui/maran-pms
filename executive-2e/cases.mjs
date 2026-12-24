import fs from 'node:fs'
import assert from 'node:assert/strict'
const read=f=>fs.readFileSync(f,'utf8'),data=JSON.parse(read('datos.json'))
const {journal,bridge,sampleBridge,series,sum,metrics,qualityPanel}=Function('data','document',
 read('bridge.js')+'\n'+read('explain.js')+'\n'+read('app.js').split('const logs=')[0]+
 ';return {journal,bridge,sampleBridge,series,sum,metrics,qualityPanel}')(data,{querySelector(){}})
const end=data.end,start='2026-12-24',feb='2027-02-01',last='2027-02-28'
function compare(a,b,x,y){
 const p=sum(series(a,x,y)),t=sum(series(b,x,y))
 assert(p&&t)
 const r=bridge(p,t,journal(data,a,b,x,y),x,y)
 assert(r.closed&&r.pending===0&&r.balance===0&&!r.nightGap)
 return r
}
const r=compare(start,end,feb,last),t=r.end
assert.deepEqual([r.start.amount,t.amount,r.total,r.trade,r.info,r.pending,r.pickup],[11855800000,12753500000,897700000,897700000,0,0,83])
assert.deepEqual([t.physical,t.cap,t.firm,t.prov,t.pending,t.free,t.rated,t.estimate,t.estimatedAmount,t.missing,t.gift,t.zero],
 [1848,1773,1208,85,28,452,1204,112,1227200000,4,7,3])
assert.equal(t.amount-t.estimatedAmount,11526300000)
assert.deepEqual([r.start.occ,t.occ,t.occ-r.start.occ,t.coverage,1092*100/t.firm,t.adr/100,t.rev/100].map(n=>n.toFixed(2)),['63.45','68.13','4.68','99.67','90.40','105926.08','71931.75'])
for(const [k,num,amt,nights] of [['alta',89,966550000,89],['anulación',6,-71700000,-6],['fecha',1,2050000,0],['tarifa',1,800000,0],['traslado',1,0,0]]){
 const ls=r.lines.filter(l=>l.type===k)
 assert.deepEqual([new Set(ls.map(l=>(l.a||l.b).id)).size,new Set(ls.map(l=>l.key)).size,ls.reduce((n,l)=>n+l.amount,0),ls.reduce((n,l)=>n+l.nights,0)],[num,num,amt,nights])
 console.log(k,num,amt,nights)
}
const move=r.lines.find(l=>l.type==='fecha')
for(const [s,type,amount,n] of [[move.a,'salida',-11300000,-1],[move.b,'entrada',13350000,1]]){
 const c=compare(start,end,s.date,s.date).lines.find(l=>l.type===type)
 assert.deepEqual([c.amount,c.nights],[amount,n])
}
const days=Object.keys(data.cuts)
for(const [i,day] of days.entries()){
 if(!i)continue
 const old=days[i-1],date=(v,n)=>new Date(Date.parse(v)+86400000*n).toISOString().slice(0,10)
 compare(old,day,date(day,1),date(old,400))
}
console.log('35 pares de cortes adyacentes conciliados sobre la intersección; 2 cruces de límite OK')
const expected=[
 [10000000,0,10000000,0,0],[-10000000,0,-10000000,0,0],[17000000,7000000,10000000,0,1],
 [2000000,2000000,0,0,0],[null,0,10000000,null,0],[null,0,-10000000,null,0],
 [10000000,10000000,0,0,1],[2000000,0,2000000,0,0],[0,0,0,0,0],
 [15000000,15000000,0,0,1],[-15000000,-15000000,0,0,-1],[25000000,25000000,0,0,2],
 [7000000,7000000,0,0,1],[200000,0,200000,0,0],[200000,0,0,200000,0],
 [-10000000,-10000000,0,0,1],[0,0,0,0,0],[0,0,0,0,0],[500000,500000,0,0,0],
 [-10000000,-10000000,0,0,-1],[10000000,0,0,10000000,0]]
assert.equal(expected.length,data.cases.length)
const scenarios=data.cases.map((s,i)=>{
 const b=sampleBridge(s)
 assert.deepEqual([b.total,b.trade,b.info,b.pending,b.pickup],expected[i],s.title)
 assert.equal(b.closed,expected[i][3]===0,s.title)
 assert.equal(b.nightGap,0)
 assert.equal(b.balance,b.total===null?null:0)
 const work=new Map(s.before.map(n=>[n.unit,n]))
 for(const [reason,a,z] of s.events){
  const id=(a||z).unit
  assert.deepEqual(work.get(id)??null,a)
  if(!z)work.delete(id);else work.set(id,z)
 }
 if(i!==14)assert.deepEqual([...work.values()],s.after)
 console.log('OK',s.title,JSON.stringify(expected[i]),b.closed?'cierre exacto':b.comparable?'pendiente':'no comparable')
 return b
})
assert.equal(scenarios[3].lines[0].type,'combinada')
assert.equal(scenarios[3].lines.length,1)
assert.deepEqual(scenarios[8].lines.map(l=>l.type),['perder','completar'])
assert.equal(new Set(scenarios[11].lines.map(l=>l.key)).size,1)
assert.equal(new Set(scenarios[11].lines.map(l=>l.b.id)).size,1)
assert.equal(metrics(scenarios[12].end).adr,8500000)
assert(!scenarios[12].lines.some(l=>l.type==='tarifa'))
assert.equal(metrics(scenarios[15].end).adr,0)
assert.equal(metrics(scenarios[16].end).adr,null)
assert.equal(metrics(scenarios[16].end).rev,0)
assert.equal(metrics(scenarios[16].end).occ,0)
assert.equal(metrics(scenarios[17].end).rev,null)
assert.equal(metrics(scenarios[4].start).rev,null)
assert.equal(metrics(scenarios[4].start).adr,null)
assert.match(qualityPanel(scenarios[0].end,scenarios[0].start),/parciales/)
const mixed=sum([scenarios[16].end,scenarios[17].end,scenarios[4].start,scenarios[7].start])
assert.deepEqual([mixed.firm,mixed.cap,mixed.missing,mixed.estimate,mixed.amount,mixed.adr,mixed.rev],[3,198,1,1,18000000,9000000,18000000/198])
assert(data.source.some(n=>n.group&&n.channel==='ota')&&data.source.some(n=>n.group&&n.channel==='direct'))
console.log('OK período mixto, grupo independiente de canal, ADR por mezcla y ceros')
