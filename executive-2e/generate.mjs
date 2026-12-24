import fs from 'node:fs'
import assert from 'node:assert/strict'
import {fixtures} from './fixtures.mjs'
import {createRequire} from 'node:module'
// Expose internal pure functions only in this in-memory compilation.
const require=createRequire(import.meta.url)
const {build}=require('esbuild')
const bundle=await build({nodePaths:process.env.NODE_PATH?.split(':')||[],stdin:{resolveDir:process.cwd(),contents:`
 export {aggregateDay,resolveNightlyRate} from '../server/revenue/metrics'
 export {classify} from '../server/executive/capture-revenue'
 export {isOperationalInventoryRoom} from '../shared/room-availability'`},
 tsconfig:'../tsconfig.json',bundle:true,platform:'node',format:'cjs',write:false,
 plugins:[{name:'isolated',setup(b){
 b.onResolve({filter:/^\.\.\/db$/},()=>({path:'offline',namespace:'lab'}))
 b.onLoad({filter:/.*/,namespace:'lab'},()=>({contents:'export const db={},withDatabaseTransaction=()=>{throw Error("offline")};'}))
 b.onLoad({filter:/(revenue\/metrics|capture-revenue)\.ts$/},({path})=>({contents:fs.readFileSync(path,'utf8')+'\nexport { '+(path.endsWith('metrics.ts')?'aggregateDay':'classify')+' };',loader:'ts'}))
 }}]})
const out={}
new Function('module','require',bundle.outputFiles[0].text)(out,createRequire(import.meta.url))
const {aggregateDay,resolveNightlyRate,classify,isOperationalInventoryRoom}=out.exports
const seed=66027, start='2026-11-25', end='2026-12-31',gap='2026-12-18'
const add=(d,i)=>new Date(Date.parse(d)+86400000*i).toISOString().slice(0,10)
const seq=n=>Array.from({length:n},(_,i)=>i)
const rooms=seq(66).map(i=>({roomNumber:String(i+101),isActive:true,isVirtual:false})).filter(isOperationalInventoryRoom)
const fields='cap firm prov pending free amount rated estimate estimatedAmount missing gift zero direct ota agency group physical'.split(' ')
const events=[],cuts={},byNight={}
const feb=i=>add('2027-02-01',i-1)
for(let i=1;i<=436;i++){
 const d=add(start,i), w=new Date(d).getUTCDay(),weekend=w===5||w===6
 const rnd=k=>((Math.imul(i*seed+k*7919,2654435761)>>>8)%101)
 const blocked=d==='2027-03-24'?66:1+rnd(4)%4, cap=rooms.length-blocked
 const rows=[]
 byNight[d]={cap,rows}
 if(!cap)continue
 const target=d===feb(16)?14:d===feb(6)?56:d===feb(20)?42:
 Math.max(8,Math.min(55,Math.round(39+13*weekend+6*Math.sin(i*.89)+rnd(3)%7-Math.max(0,i-110)*.095)))
 function register(j,status,since,until=null,id=d+'-'+j){
  const grouped=j>=5&&j<=8
  const channel=id==='F-101'?'ota':['direct','ota','agency','direct'][rnd(j)%4]
  const gift=j===1&&i%4===0,zero=j===2&&i%9===0,unknown=d===feb(11)&&j>=9&&j<13
  const discount=zero?90000:j%10===0?3000:0
  const gross=gift?0:zero?90000:85000+(j%3)*14000+weekend*19500+(i%7)*500
  rows.push({id,j,status,since,until,channel,grouped,gift,zero,unknown,discount,gross})
  if(since>start&&since<d&&since<=end&&id!=='F-101')events.push([since,d,'alta',id])
  if(until&&id!=='F-101')events.push([until,d,'anulación',id])
 }
 for(let j=0;j<target;j++){
  let since=add(end,-Math.floor((target-1-j)*(.95+rnd(j)%5/10)*3))
  if(since>=d)since=add(d,-1)
  if(j<14)since='2026-09-01'
  if(d===feb(6)&&j>=38)since=add(end,-(j%6))
  register(j,'confirmed',since)
 }
 if(d===feb(20))for(let j=49;j<=54;j++)register(j,'confirmed','2026-10-10','2026-12-29')
 if(d===feb(10))register(56,'confirmed','2026-11-01','2026-12-27','F-101')
 if(d===feb(12))register(56,'confirmed','2026-12-27',null,'F-101')
 for(let j=0;j<2+i%3;j++)register(61+j,'tentative','2026-11-01')
 register(65,'reserved','2026-11-01')
}
events.push(['2026-12-27',feb(10),'sale por fecha','F-101'],['2026-12-27',feb(12),'entra por fecha','F-101'],['2026-12-28',feb(8),'traslado',feb(8)+'-0','101 → 161'])
const source=[],inventory={},seen=new Set()
  function stay(r,d,cut){
   const rate=r.gross+(d===feb(14)&&r.j===0&&cut>='2026-12-26'?8000:0)
   const room=r.j===0&&d===feb(8)&&cut>='2026-12-28'?60:r.j
   return {id:r.id,roomId:String(room+101),roomTypeId:room%3,status:r.status,checkInDate:d,checkOutDate:add(d,1),
    pricingScheme:r.grouped?'legacy':'nightly_v1',totalRoomAmount:r.unknown?null:String(rate-r.discount),
    nightlyPricing:[{date:d,rateCents:rate*100,discountCents:r.discount*100}]}
  }
  // Las versiones proceden del registro de reservas incluso si falta el corte.
  for(const [d,{rows}] of Object.entries(byNight))for(const r of rows){
   const cutsOfRow=[r.since]
   if(d===feb(8)&&r.j===0)cutsOfRow.push('2026-12-28')
   if(d===feb(14)&&r.j===0)cutsOfRow.push('2026-12-26')
   for(const cut of cutsOfRow){
   const s=stay(r,d,cut)
   const move=d===feb(8)&&r.j===0, price=d===feb(14)&&r.j===0
   const change=move?'2026-12-28':price?'2026-12-26':null
   const since=change&&cut>=change?change:r.since
   const until=change&&cut<change?change:r.until
   const key=s.id+'@'+since
   assert(!seen.has(key))
   seen.add(key)
   const resolved=resolveNightlyRate(s,d,new Map(),[],cut)
   const {rateCents,discountCents}=s.nightlyPricing[0]
   source.push({id:s.id,unit:s.id+'/1',date:d,since,until,status:s.status,kind:classify(s.status),
    room:+s.roomId,category:s.roomTypeId,channel:r.channel,group:r.grouped?'G'+d:null,
    gross:r.unknown?null:rateCents,discount:r.unknown?null:discountCents,
    reason:r.gift?'cortesía':r.zero?'descuento completo':null,
    quality:!resolved.countsForAdr?'missing':resolved.estimated?'estimated':'known',
    cents:resolved.countsForAdr?Math.round(resolved.rate*100):null})
  }
  }
let count=0
for(let cut=start;cut<=end;cut=add(cut,1)){
 if(cut===gap)continue
 cuts[cut]=seq(400).map(k=>{
  const d=add(cut,k+1),{cap,rows}=byNight[d]
  const active=rows.filter(r=>r.since<=cut&&(!r.until||cut<r.until))
  assert(active.length<=cap)
  const occupied=new Set(active.map(r=>d===feb(8)&&r.j===0&&cut>='2026-12-28'?60:r.j))
  const blocked=seq(66).filter(x=>!byNight[d].rows.some(r=>r.j===x)&&x!==60 || !cap).slice(0,66-cap)
  assert(blocked.length===66-cap&&blocked.every(x=>!occupied.has(x)))
  inventory[d]={physical:rooms.length,blocked:blocked.map(x=>101+x)}
  const firm=active.filter(r=>classify(r.status)==='firm')
  const prov=active.filter(r=>classify(r.status)==='provisional').length
  const stays=firm.map(r=>stay(r,d,cut))
  assert.equal(new Set(stays.map(s=>s.roomId)).size,stays.length)
  const result=ss=>aggregateDay(d,true,cap,ss,new Map(),new Map(),[],cut)
  const a=result(stays),est=result(stays.filter((_,i)=>firm[i].grouped))
  assert.equal(est.roomsSold,a.estimatedRoomNights)
  assert.equal(a.ratedRoomNights+a.roomsWithMissingRate,firm.length)
  const values=[cap,firm.length,prov,active.length-firm.length-prov,cap-active.length,a.ratedRoomNights||!firm.length?Math.round(a.totalRevenue*100):null,a.ratedRoomNights,a.estimatedRoomNights,Math.round(est.totalRevenue*100),a.roomsWithMissingRate,...['gift','zero'].map(t=>firm.filter(r=>r[t]).length),...['direct','ota','agency'].map(t=>firm.filter(r=>r.channel===t).length),firm.filter(r=>r.grouped).length,rooms.length]
  assert.equal(values.length,fields.length)
  count++
  return values
 })
}
const base=byNight[feb(14)].rows[0].gross-3000
events.push(['2026-12-26',feb(14),'tarifa',feb(14)+'-0',base*100,(base+8000)*100])
events.sort((a,b)=>a[0].localeCompare(b[0]))
fs.writeFileSync('datos.json',JSON.stringify({seed,start,end,gap,fields,cuts,events,source,inventory,cases:fixtures()}))
console.log({versions:source.length,seed,count,cuts:Object.keys(cuts).length,events:events.length,fields})
