import fs from 'node:fs'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
const src=fs.readFileSync('datos.json','utf8'), html=fs.readFileSync('Executive.html','utf8')
const before=process.argv.includes('--before')
const tests=[
 ['importe', (d,r)=>r[5]+=1000000*(before?1:100)],
 ['traslado',d=>d.events.push(d.events.find(e=>e[2]==='traslado'))],
 ['clase',(d,r)=>{r[2]--;r[3]++}],
 ['movimiento',d=>d.events.splice(d.events.findIndex(e=>e[2]==='tarifa'),1)],
 ['grupo',(d,r)=>{if(before){r[1]++;r[4]--;r[6]++;r[7]++;r[15]++}else{let row=d.source.find(n=>n.group&&n.date==='2027-02-01');d.source.push(row)}}]
]
for(const [name,mutate] of tests){
 const d=JSON.parse(src)
 mutate(d,d.cuts[d.end][31])
 const dir=fs.mkdtempSync('./.test-')
 try{
  const raw=JSON.stringify(d)
  fs.writeFileSync(dir+'/datos.json',raw)
  fs.writeFileSync(dir+'/Executive.html',html.replace(src,()=>raw))
  const res=spawnSync(process.execPath,['../check.mjs'],{cwd:dir,encoding:'utf8'})
  console.log(name,res.status,res.stderr.split('\n').find(x=>x.includes('AssertionError')||x.startsWith('Error:'))||'sin rechazo')
  if(!before){assert.equal(res.status,1);assert(res.stderr.includes('CONTROL: '+name),res.stderr.slice(0,350))}
 }finally{fs.rmSync(dir,{recursive:true})}
}
