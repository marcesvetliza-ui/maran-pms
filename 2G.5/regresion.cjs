const fs=require('fs'),src=process.argv[2]+'/src/',d=JSON.parse(fs.readFileSync(src+'datos.json'))
const code=['bridge','motor','app','direccion','sim','extras','control','economia','mesa','decision'].map(n=>fs.readFileSync(src+n+'.js','utf8')).join('\n')
const {ofertas,stock,def}=new Function('data','document',code+`;return {ofertas,stock:availability(data,cut,series(cut,add(cut,1),add(cut,400))),def:baseMesa.lotForm}`)(d,{addEventListener(){},querySelector(){return this}})
let fails=0
function check(label,x,evidence){console.log(label,x?'OK':'FALLA',evidence);if(!x)fails++}
const a=stock.findIndex(x=>x.date==='2027-07-13'),s=stock.slice(a,a+5)
function calc(h={},rows=s){return ofertas(rows,{...def,original:s[0].date,partial:true,...h})}
const missing=s.map((v,i)=>i===0?{...v,rooms:null}:v)
let r=calc({},missing);check('E1',/Verificar disponibilidad/.test(r.lines[0]),r.lines[0])
r=calc({accept:true,flex:2},missing);check('E1-mixto',r.win&&/comprobada/i.test(r.lines[0])&&/global/i.test(r.lines.join(' ')),r.lines[0])
r=calc({mult:5});check('E2',r.lines.join(' ').includes('126.000')&&r.lines.join(' ').includes('25 → 30'),r.lines.filter(x=>x.includes('habitación más')))
r=calc({fee:9999});check('E3',r.request.floor===98888888834&&/sin solución dentro del rango/i.test(r.lines.join(' ')),r.request.floor)
if(fails)process.exitCode=1
