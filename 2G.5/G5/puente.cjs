
const fs=require('fs'),assert=require('node:assert/strict')
const {journal,bridge,sampleTotals}=new Function(fs.readFileSync('src/bridge.js','utf8')+';return {journal,bridge,sampleTotals}')()
const from='2027-02-01',to='2027-02-28'
function check(start,end,revisions,complete=true){
 const lines=journal({start,end,revisions,complete},'2026-12-24','2026-12-31',from,to)
 return bridge(sampleTotals(start,66),sampleTotals(end,66),lines,from,to)
}
let count=0
for(let i=1;i<=40;i++){
 const before=[1,2].map(k=>({unit:`${i}:${k}`,id:'R'+i,date:from,kind:'firm',quality:'known',rev:1,cents:10000000,category:1,room:100+k}))
 const after=before.map((n,k)=>({...n,rev:2,cents:n.cents+(k?-1:1)*i*100}))
 const events=before.map((n,k)=>({movement:`t${k}`,order:1,day:'2026-12-29',effects:[['tarifa',n,after[k]]]}))
 for(const rev of [events,events.slice().reverse()]){
  const r=check(before,after,rev)
  assert(r.closed&&r.total===0&&r.lines.length===2)
  const conflict={...rev[0],effects:[['tarifa',rev[0].effects[0][1],{...rev[0].effects[0][2],rev:5}]]}
  for(const both of [[conflict,...rev],[...rev,conflict]]){
   let q=check(before,after,both)
   assert(!q.closed&&q.grossPending===i*100)
  }
  let q=check(before,after,rev,false)
  assert(!q.closed&&q.pending===0&&q.grossPending===i*200)
  let gap=check(before,after,[])
  assert(!gap.closed&&gap.grossPending===i*200)
  count++
 }
}
console.log(count,'órdenes · contradicción en ambos sentidos, diario incompleto y saldo cero sin eventos')

