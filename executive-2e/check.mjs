// Cross-check every adjacent observation against the independent synthetic movement log.
import assert from 'node:assert/strict'
import fs from 'node:fs'
const raw=fs.readFileSync('datos.json','utf8')
const {cuts,fields,events,gap}=JSON.parse(raw)
assert(fs.readFileSync('Executive.html','utf8').includes(raw))
assert(!cuts[gap])
const dates=Object.keys(cuts)
const at=(d,n)=>new Date(Date.parse(d)+n*86400000).toISOString().slice(0,10)
const weights={'alta':1,'anulación':-1,'entra por fecha':1,'sale por fecha':-1,'traslado':0,'tarifa':0}
let compared=0, validated=0
for(const [idx,c] of dates.entries()){
 const prev=dates[idx-1]
 const step=idx?(Date.parse(c)-Date.parse(prev))/86400000:0
 const changes=events.filter(([a])=>a>prev&&a<=c)
 assert.equal(cuts[c].length,400)
 for(const [i,row] of cuts[c].entries()){
  const d=at(c,i+1)
  const r=Object.fromEntries(fields.map((f,j)=>[f,row[j]]))
  assert.equal(r.firm+r.prov+r.pending+r.free,r.cap)
  assert.equal(r.firm,r.rated+r.missing)
  assert.equal(r.firm,r.ota+r.direct+r.agency+r.group)
  assert(r.gift+r.zero<=r.rated-r.estimate)
  assert(r.amount===null?!r.rated:r.amount>=r.estimatedAmount)
  assert(row.every(n=>n===null||Number.isSafeInteger(n)&&n>=0))
  validated++
  if(!idx||i+step>=400)continue
  const movement=changes.filter(e=>e[1]===d).reduce((n,e)=>n+weights[e[2]],0)
  assert.equal(r.firm-cuts[prev][i+step][1],movement,d+' @ '+c)
  compared++
 }
}
console.log({validated,compared,validCuts:dates.length,gap,events:events.length})
