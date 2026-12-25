
const fs=require('fs'),assert=require('node:assert/strict')
const {groupMargin,allocate,operating,baseMesa,availability,capacityCheck,econ,clean,economicDefault}=new Function('document',['motor','economia','mesa'].map(n=>fs.readFileSync('src/'+n+'.js','utf8')).join('\n')+';return {groupMargin,allocate,operating,baseMesa,availability,capacityCheck,econ,clean,economicDefault}')({addEventListener(){}})
const d=require('./src/datos.json')
const stock=availability(d,d.end,d.cuts[d.end].map((r,i)=>({date:new Date(Date.parse(d.end)+(i+1)*86400000).toISOString().slice(0,10),free:r[4]})))
function windowAt(date){
 let i=stock.findIndex(n=>n.date===date)
 return capacityCheck(stock.slice(i,i+3),30,'',true)
}
assert.equal(windowAt('2027-02-06').limit,0)
const q=windowAt('2027-07-13')
assert(q.limit>=30)
const h=baseMesa.lotForm,v=groupMargin(q.quantities,30,h)
console.log(q,v)
for(let delta of [-1,0,1]){
 const p=v.floor+delta,n=90*p,net=n-Math.floor((n*7+50)/100)-270000000-35000000-9000000*q.quantities.reduce((s,n)=>s+Math.max(0,25-(n-30)),0)
 assert.equal(net,groupMargin(q.quantities,30,{...h,offer:p}).net)
 assert.equal(net>=0,delta>=0)
 console.log('Centavos',p,net)
}
let sum=a=>a.reduce((s,n)=>s+n,0)
for(let j=1;j<=200;j++){
 let a={...baseMesa.budgetForm,count:j*8,sum:12345678901+j,sat:100*j,tue:101,event:10000+j}
 let z=allocate(a)
 assert.equal(sum(z.qty),a.count);assert.equal(sum(z.cents),a.sum)
 assert(z.qty.every((n,i)=>Number.isInteger(n)&&n<=z.cap[i]&&(n||!z.cents[i])))
}
assert.throws(()=>allocate({...baseMesa.budgetForm,count:1848}))
assert.throws(()=>allocate({...baseMesa.budgetForm,count:0}))
let h0=baseMesa.periodForm
assert.deepEqual(operating(h0).segments.map(s=>s.first),[1342,1415])
assert(operating({...h0,cost:h0.rate}).segments.every(s=>s.first==null))
assert.equal(econ({...clean('X'),n:290,price:11200000},economicDefault()).margin,2378000000)
console.log('OK 200 presupuestos · dos tramos · continuidad · umbral de grupo')

