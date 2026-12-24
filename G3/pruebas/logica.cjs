const fs=require('node:fs'),assert=require('node:assert/strict'),data=require('../src/datos.json')
const src=name=>fs.readFileSync('src/'+name+'.js','utf8')
const {journal,bridge,sampleBridge,sampleTotals,simulate,clean,parseAR,capacityCheck,availability,reading,groupValue}=new Function(['motor','bridge','direccion'].map(src).join('\n')+'\nfunction sign(x){return String(x)} return {journal,bridge,sampleBridge,sampleTotals,simulate,clean,parseAR,capacityCheck,availability,reading,groupValue}')()
let passed=0,fail=0
function test(t,fn){try{fn();passed++;console.log('OK',t)}catch(e){fail++;console.log('FALLA',t,e.message)}}
const eq=assert.deepEqual
let base={cap:1773,physical:1848,firm:1208,prov:85,pending:28,free:452,rated:1204,amount:12753500000,estimatedAmount:1227200000,estimate:112,missing:4}
const start='2026-12-24',cut='2026-12-31',from='2027-02-01',to='2027-02-28'
const feb=(d,c)=>d.source.filter(n=>n.since<=c&&(!n.until||n.until>c)&&n.date>=from&&n.date<=to)
const rec=(d=data)=>bridge(sampleTotals(feb(d,start),1773),sampleTotals(feb(d,cut),1773),journal(d,start,cut,from,to),from,to)
test('Causas y calendario febrero',()=>{
 const b=rec();eq([b.start.amount,b.end.amount,b.total,b.pickup,b.closed],[11855800000,12753500000,897700000,83,true])
 for(const [type,num,v] of [['alta',89,9665500],['anulación',6,-717000],['fecha',1,20500],['tarifa',1,8000],['traslado',1,0]]){
 let a=b.lines.filter(l=>l.type===type);eq([a.length,a.reduce((s,l)=>s+l.amount,0)],[num,v*100])}
 eq(data.cuts['2026-12-18'],undefined);eq(data.cuts[cut].length,400)
})
const expected=[100,-100,170,20,null,null,100,20,0,150,-150,250,70,2,2,-100,0,0,5,-100,100]
data.cases.forEach((c,i)=>test(c.title,()=>{let b=sampleBridge(c);eq(b.total,expected[i]==null?null:expected[i]*100000);eq(b.closed,![4,5,14,20].includes(i));if(!i)eq([b.trade,b.info,b.pickup],[0,10000000,0])}))
const N=(id,rev,price,quality='known')=>({id:'R',unit:'R/'+id,date:'2027-02-0'+id,room:2,category:1,kind:'firm',cents:price*100000,gross:price*100000,discount:0,rev,quality})
const a=N(1,1,100,'estimated'),b=N(1,2,120),c=N(2,1,100),d=N(2,2,130),e=N(1,3,130),f=N(2,2,80)
const op=(order,...effects)=>({movement:'op'+order,order,day:'2026-12-29',effects})
const i=op(1,['regularizar',a,b]),j=op(2,['tarifa',c,d])
function calc(revisions,S=[a,c],E=[b,d],complete=true){
 let db={source:[],events:[],start:S,end:E,revisions,complete}
 return bridge(sampleTotals(S.filter(n=>n.date>=from&&n.date<=to),66),sampleTotals(E.filter(n=>n.date>=from&&n.date<=to),66),journal(db,start,cut,from,to),from,to)
}
for(const list of [[i,j],[j,i],[j,i,i]])test('R por journal '+list.map(m=>m.order),()=>{let r=calc(list);eq([r.trade,r.info,r.pending,r.pickup,r.closed],[3000000,2000000,0,0,true])})
test('Colisión',()=>assert(!calc([i,j,{...j,effects:[['alta',c,d]]}]).closed))
test('Sin movimiento',()=>assert(!calc([i]).closed))
test('Sin identidad',()=>assert(!calc([{...i,movement:null},j]).closed))
test('Sin cobertura de diario',()=>assert(!calc([],[],[],false).closed))
test('Dos revisiones misma unidad',()=>{let r=calc([op(2,['tarifa',b,e]),i],[a],[e]);eq([r.closed,r.trade,r.info],[true,1000000,2000000])})
test('Operación de dos noches',()=>{let r=calc([op(1,['alta',null,c],['alta',null,b])],[],[c,b]);eq([r.closed,r.trade,r.pickup,new Set(r.lines.map(l=>l.key)).size],[true,22000000,2,1])})
test('Extender y reducir',()=>{let r=calc([op(2,['reducción',b,null]),op(1,['extensión',null,b])],[],[]);eq([r.closed,r.pickup,r.lines.length],[true,0,2])})
test('Oposición',()=>{let r=calc([i,op(2,['tarifa',c,f])],[a,c],[b,f]);eq([r.closed,r.total,r.info,r.trade],[true,0,2000000,-2000000])})
test('Saldo cero no explica',()=>{let r=calc([],[a,c],[b,f]);eq([r.closed,r.total,r.lines.length,r.lines.reduce((s,x)=>s+Math.abs(x.amount),0)],[false,0,2,4000000])})
test('Fecha',()=>{let g={...d,date:'2027-03-01'};let r=calc([op(1,['fecha',c,g])],[c],[g]);eq([r.closed,r.pickup,r.trade],[true,-1,-10000000])})
test('Formato ARS',()=>{eq(parseAR('189.853,81'),18985381);for(const v of ['','-1','4,111','1.2','1e9'])assert.throws(()=>parseAR(v))})
const sim=(patch,t=base)=>simulate(t,{...clean('X'),...patch})
for(const [patch,n,ct] of [[{},211,15386256],[{},220,14756819],[{},290,13721725],[{},300,13637667],[{stop:50},171,18985381],[{convert:85,deal:911650000},126,18530556]]){
 for(const offset of [-1,0,1])test('Precio límite '+n+' '+offset,()=>{const z=sim({...patch,n,price:ct+offset});eq(z.tests.every(Boolean),offset>=0);eq(z.fixed.includes(n),offset>=0);eq(z.need(n).floor,ct)})
}
test('Fronteras y restricciones',()=>{
 eq(sim({}).min,211);eq(sim({stop:50,peso:true}).need(171).floor,18985400)
 eq(sim({}).need(224).driver,'Ingreso');eq(sim({}).need(225).driver,'ADR')
 for(const n of [210,211,212])eq(sim({n,price:17000000}).tests[0],n>=211)
 eq(sim({n:290,price:11200000}).tests,[true,true,false]);eq(sim({n:220}).tests,[true,true,true])
 eq(sim({convert:85,deal:911650000}).L,452)
 eq(sim({release:20}).L,472)
 eq(sim({drop:20,lost:200000000,resell:false}).L,452)
 eq(sim({n:472,drop:20,lost:200000000}).forecast.free,0)
 assert.throws(()=>sim({n:473,drop:20,lost:200000000}));assert.throws(()=>sim({stop:453}))
 eq(sim({stop:452}).fixed,[]);eq(sim({o:10000,price:30000000}).fixed,[])
 eq(sim({g:1,a:1,o:1}).first,0)
})
for(const dir of [-1000,1000])test('Combinación '+dir,()=>{let z=sim({drop:20,lost:200000000,complete:4,added:40000000,swing:dir});eq([z.I,z.L,z.F,z.R],[(127535000-2000000+400000+dir*1227.2)*100,472,1188,1188])})
test('Cierre y falta de precios',()=>{
 const t={...base,cap:0,firm:0,free:0,prov:0,pending:0,rated:0,missing:0,amount:0,estimate:0,estimatedAmount:0}
 eq(sim({},t).tests,[false,false,false]);eq(sim({},{...t,cap:2,free:1,firm:1,missing:1,amount:null}).I,null)
 eq(sim({},{...t,cap:1,free:1}).forecast.amount,0)
})
test('Fecha, categoría y continuidad',()=>{
 const stock=[{date:'1',rooms:[101]},{date:'2',rooms:[102]}]
 eq(capacityCheck(stock,1,'',true).limit,0);eq(capacityCheck(stock,1,'0').limit,0);eq(capacityCheck([...stock,{date:'3',rooms:[]}],1).limit,0)
})
for(let k=1;k<=180;k++)test('Inversa independiente '+k,()=>{
 const x={o:(k*71)%10001,g:k*100000000,a:10000000+(k%4)*1000000,price:[9000000,11000000,16000000][k%3],drop:k%17,lost:k%17*10000000,complete:k%5,added:k%5*10000000,stop:k%51,onO:k%7!==0,onA:k%8!==0,onG:k%9!==0}
 const z=sim(x),ok=[]
 for(let n=0;n<=452-x.stop+x.drop;n++){
 const income=12753500000-x.lost+x.added+n*x.price
 if((!x.onO||(1208-x.drop+n)*10000>=(1773-x.stop)*x.o)&&(!x.onA||income>=x.a*(1204-x.drop+x.complete+n))&&(!x.onG||income>=x.g))ok.push(n)
 }
 eq(z.fixed,ok)
})
for(const [title,prev,b0,expectedText] of [
 ['tranquila',base,{lines:[],total:0},'Sin cambio neto'],
 ['activa',base,{lines:[1,2],total:0},'Hubo movimientos'],
 ['información',base,{lines:[1],total:10000000,closed:true,info:10000000,trade:0},'Cambió la información'],
 ['reapertura',{...base,cap:1723},{lines:[],total:0},'50 vendibles'],
 ['sin valoración',base,{lines:[],total:null},'Importes no comparables'],
 ['sin corte',null,null,'Sin corte comparable']
])test(title,()=>assert(reading(base,prev,b0,7).includes(expectedText)))
test('Desplazamiento',()=>eq(groupValue([2,17,20],2,12000000,4,16000000),{nights:6,net:40000000,displaced:2,threshold:5333334}))
test('Máximo precio bajo',()=>{const z=sim({price:9000000,onG:false,onO:false,a:10500000});eq(z.fixed.at(-1),74)})
test('Tres lados de cantidad',()=>eq([210,211,212].map(n=>sim({n,price:17000000}).tests.every(Boolean)),[false,true,true]))
test('Agotado',()=>eq(sim({stop:452}).fixed,[]))
test('Objetivos ya alcanzados',()=>eq(sim({o:5000,g:10000000,a:10000}).first,0))
console.log({passed,fail});process.exitCode=fail?1:0
