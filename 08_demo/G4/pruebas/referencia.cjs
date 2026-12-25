const fs=require('node:fs'),assert=require('node:assert/strict'),data=require('../src/datos.json')
const src=name=>fs.readFileSync('src/'+name+'.js','utf8')
const {journal,bridge,sampleBridge,sampleTotals,simulate,clean,parseAR,capacityCheck,availability,reading,groupValue}=new Function(['motor','bridge','direccion'].map(src).join('\n')+'\nfunction sign(x){return String(x)} return {journal,bridge,sampleBridge,sampleTotals,simulate,clean,parseAR,capacityCheck,availability,reading,groupValue}')()
let passed=0,fail=0
function test(t,fn){try{fn();passed++;console.log('OK',t)}catch(e){fail++;console.log('FALLA',t,e.message)}}
const eq=assert.deepEqual
let base={cap:1773,physical:1848,firm:1208,prov:85,pending:28,free:452,rated:1204,amount:12753500000,estimatedAmount:1227200000,estimate:112,missing:4}
const list=[
 ['Observado',{}],['Piso', {n:211,price:15386256}],['Reunión',{n:220}],['Volumen',{n:290,price:11200000}],['ADR manda',{n:300,price:13637667}],['Confirmar',{convert:85,deal:911650000}],['Cierre',{stop:50}],['Faltan 20 centavos',{stop:50,n:171,price:18985380}],['Anular',{drop:20,lost:200000000}],['Regularizar',{complete:4,added:40000000}],['Estimación +10',{swing:1000}],['Estimación -10',{swing:-1000}],['Combinado',{complete:4,added:40000000,swing:1000,drop:20,lost:200000000}],['Agotado',{stop:452}]]
console.log(JSON.stringify(list.map(([name,opts])=>{let x={...clean(name),...opts},z=simulate(base,x);return {x,t:z.forecast,minimum:z.min,floor:z.need(z.min).floor,flags:z.tests}})))
