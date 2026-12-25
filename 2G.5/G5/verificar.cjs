
const fs=require('fs'),assert=require('node:assert/strict'),data=require('./src/datos.json')
let code=['bridge','motor','app','direccion','sim','extras','explain','control'].map(f=>fs.readFileSync(`src/${f}.js`,'utf8')).join('\n')
function cases(){
 const {t,rows}=context()
 const calc=p=>simulate(t,{...current(),...p},rows)
 const a=eligible(current())
 assert.equal(a.length,1092)
 assert.equal(a.filter(n=>n.reason==='cortesía').length,7)
 assert.equal(a.filter(n=>n.reason==='descuento completo').length,3)
 for(let k of [1,3,10,32,900,1092]){
  const low=a.slice(0,k).reduce((s,n)=>s+n.cents,0),high=a.slice(-k).reduce((s,n)=>s+n.cents,0)
  assert.throws(()=>calc({drop:k,lost:high+1}))
  if(low)assert.throws(()=>calc({drop:k,lost:low-1}))
  assert.match(calc({drop:k,lost:low}).loss,/sin validar/)
  assert.match(calc({drop:k,lost:high,ids:a.slice(-k).map(n=>n.unit)}).loss,/verificado/)
 }
 assert.throws(()=>calc({drop:1,lost:11526300000}))
 assert.throws(()=>calc({drop:2,ids:[a[0].unit,a[0].unit]}))
 assert.throws(()=>calc({drop:1,ids:[a[0].unit],dropCat:String((a[0].category+1)%3)}))
 for(let quality of ['estimated','missing']){
 const u=data.source.find(n=>n.quality===quality&&n.date>=from&&n.date<=to)
 assert(u);assert.throws(()=>calc({drop:1,ids:[u.unit]}))
 }
 assert.throws(()=>calc({complete:5}))
 assert.throws(()=>calc({convert:1}));assert.throws(()=>calc({complete:1}));assert.equal(calc({convert:1,allowZero:true}).F,1209);assert.throws(()=>calc({drop:1,lost:10000000}))
 assert.throws(()=>calc({drop:1092,lost:11526300000,rebate:1}))
 const off={...current(),onO:false,onG:false,onA:false}
 assert.equal(assessment(calc(off),off).status,'Sin metas activas')
 let x={...off,onO:true,o:6500}
 assert.equal(assessment(calc(x),x).status,'Cumple ocupación 65%')
 let bad={...current(),n:220,saleStart:'2027-02-06',saleEnd:'2027-02-06'}
 assert.equal(constraint(bad,calc(bad)).code,'Inviable')
 assert.equal(assessment(calc(bad),bad).ok,true)
 for(const [n,price] of [[220,14800000],[290,11200000]])for(let swing of [-1000,0,1000]){
  const z=calc({n,price,swing})
  assert.equal(z.forecast.amount,12753500000+n*price+swing*122720)
  console.log(n,swing,z.forecast.amount,z.tests)
 }
 const base=current()
 for(const [f,l] of [['2027-01-01',31],['2027-02-01',1],['2028-02-01',2],['2027-01-01',400]]){
 from=f;to=add(f,l-1);assert(!active(current()))
 }
 from='2027-02-01';to='2027-02-28';assert.equal(base,current())
 cut='2026-12-24';assert.notEqual(base,current())
 let seed=66027;const rand=m=>((seed=Math.imul(seed,1664525)+1013904223>>>0)%m)
 for(let j=0;j<500;j++){
 const stop=rand(180),n=rand(453-stop),price=rand(24000000),swing=rand(41)*100-2000
 const z=simulate(t,{...clean(''),stop,n,price,swing})
 const money=11526300000+122720*(10000+swing)+n*price
 assert.equal(z.forecast.amount,money)
 assert.equal(z.forecast.free+z.forecast.firm+113,1773-stop)
 assert.deepEqual(z.tests,[5*(1208+n)>=4*(1773-stop),money>=16000000000,money>=(1204+n)*11200000])
 if(n)assert.equal(z.need(n).floor,Math.ceil(Math.max(0,16000000000-money+n*price,11200000*(1204+n)-money+n*price)/n))
 }
 console.log('OK bajas, alcance, estados, restricciones y 500 escenarios semilla 66027')
}
new Function('data','assert','document',code+'\n('+cases.toString()+')()')(data,assert,{addEventListener(){},querySelector(){return this}})

