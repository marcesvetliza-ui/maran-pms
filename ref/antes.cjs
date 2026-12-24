const fs=require('fs'),data=require('./src/datos.json')
new Function('data','document',['bridge','motor','app','direccion','sim','extras'].map(n=>fs.readFileSync('src/'+n+'.js','utf8')).join('\n')+`
const {rows,t}=context()
const bad={...clean('B'),drop:1,lost:11526300000}
console.log('F1',simulate(t,bad,rows).I,Math.max(...data.source.filter(s=>s.since<=cut&&(!s.until||s.until>cut)&&s.date>=from&&s.date<=to&&s.kind==='firm'&&s.quality==='known').map(s=>s.cents)))
const a={...clean('C'),onO:false,onA:false,onG:false}
console.log('F3',simulate(t,a,rows).tests.every(Boolean))
const gg={...clean(''),n:220,saleStart:'2027-02-06',saleEnd:'2027-02-06'}
let z=simulate(t,gg,rows);console.log('F4',constraint(gg,z),z.tests)
to=from;console.log('F2',requirement(simulate(context().t,current(),context().rows)))
`)(data,{addEventListener(){},querySelector(){return this}})
