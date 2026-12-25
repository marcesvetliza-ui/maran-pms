const fs=require('fs'),assert=require('node:assert/strict'),d=require('./src/datos.json')
const code=['bridge','motor','app','direccion','sim','extras','control','economia','mesa','decision'].map(n=>fs.readFileSync('src/'+n+'.js','utf8')).join('\n')
const {ofertas,stock,def}=new Function('data','document',code+`;return {ofertas,stock:availability(data,cut,series(cut,add(cut,1),add(cut,400))),def:baseMesa.lotForm}`)(d,{addEventListener(){},querySelector(){return this}})
const july={...def,original:'2027-07-13',partial:true}
function calc(changes={},rows=stock){return ofertas(rows,{...july,...changes})}
const dates=['2027-07-13','2027-07-14','2027-07-15']
function ref(k,h){
 let old=0,after=0,used=0
 ;[31,34,35].forEach((q,i)=>{
  const day=h.byDay[dates[i]]??h
  old+=Math.min(day.alt,q)*day.contr
  after+=Math.min(day.alt,q-k)*day.contr+k*(h.offer-h.unit)
  used+=Math.min(day.alt,q)-Math.min(day.alt,q-k)
 })
 const total=h.offer*k*3,fee=Math.floor(total/10000)*h.fee+Math.floor(((total%10000)*h.fee+5000)/10000)
 return [after-old-fee-(3*k>h.limit?h.extra:0),used]
}
let tests=0
console.log('demanda;habitaciones;desplazadas;aporte_centavos;referencia_centavos')
for(const alt of [25,30]){
 const a=calc({alt})
 assert.deepEqual(a.orig.a.quantities,[31,34,35])
 assert.equal(a.orig.a.common,31)
 assert.equal(a.ks.length,30)
 for(let k=0;k<=30;k++){
  const x=a.orig.price(k),[net,lost]=ref(k,{...july,alt})
  assert.deepEqual([x.net,x.displaced],[net,lost])
  console.log([alt,k,lost,x.net,net].join(';'));tests++
 }
 const values=alt===25?{10:1998000,26:1594800,27:1219600,29:1169200,30:1144000}:{5:774000,29:-180800,30:-206000}
 for(const [k,m] of Object.entries(values))assert.equal(a.orig.price(+k).net,m*100)
 assert.equal(a.win.k,alt===25?10:5)
}
for(let offer of [0,10633213,10633214,10633215,12000000,13111111])
for(let extra of [0,35000000,45000000])
for(let fee of [0,700,9999])
for(let alt of [0,25,30,50]){
 const h={...july,offer,extra,fee,alt},a=calc(h)
 let best=0,winner=0
 for(let k=0;k<=30;k++){
  const [net,lost]=ref(k,h),x=a.orig.price(k)
  assert.deepEqual([x.net,x.displaced],[net,lost]);tests++
  if(net>best){winner=k;best=net}
  if(k&&x.floor>0){
   assert(ref(k,{...h,offer:x.floor})[0]>=0,JSON.stringify({k,fee,x,ref:ref(k,{...h,offer:x.floor})}))
   assert(ref(k,{...h,offer:x.floor-1})[0]<0)
  }
 }
 assert.equal(a.win?.k??0,winner)
}
assert.equal(calc().request.floor,10633214)
assert.equal(calc({alt:30,minK:27}).win,null)
assert.equal(calc({partial:false}).win.k,30)
assert.equal(calc({partial:false,alt:30}).win,null)
assert.deepEqual(calc({minK:8,maxK:20,mult:3}).ks,[9,12,15,18])
assert.throws(()=>calc({minK:11,maxK:11,mult:2}))
assert.throws(()=>calc({minK:0}))
assert.equal(calc({flex:160,original:'2027-02-06'}).wins.length,1)
assert.equal(calc({byDay:{[dates[0]]:{alt:30,contr:9000000}}}).request.net,69400000)
const s=Array.from({length:6},(_,i)=>({date:'2027-07-'+(13+i),rooms:Array.from({length:i===0?1:i<=2?30:60},(_,j)=>101+j)}))
const moving=calc({accept:true,flex:3,partial:false},s)
assert.equal(moving.near.dates[0],'2027-07-14');assert.equal(moving.win.dates[0],'2027-07-16')
const disjoint=s.map((r,i)=>({...r,rooms:[101+i]}))
assert.equal(calc({},disjoint).win,null)
assert.equal(calc({keep:false,alt:0},disjoint).win.k,1)
assert.equal(calc({cat:'0',partial:false}).win,null)
console.error('OK',tests,'contrastes de cantidad, rechazo y sensibilidad + restricciones')
