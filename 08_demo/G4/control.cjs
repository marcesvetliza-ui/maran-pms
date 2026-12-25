
const fs=require('fs'),data=require('./src/datos.json'),assert=require('assert/strict')
const code=['bridge','explain','motor','app','direccion','sim','extras','control','economia','mesa','decision'].map(n=>fs.readFileSync('src/'+n+'.js','utf8')).join('\n')
function suite(){
 const c=context(),p=policy()
 function trial(rate,policy=p,ax={},au={},bx={}){
 const plans=newAB(c.t)
 Object.assign(plans[0].x,ax);Object.assign(plans[0].u,{rate},au);Object.assign(plans[1].x,bx)
 return decide(evaluatePair(c,plans,policy),policy)
 }
 for(const rate of [0,669,670,700]){
 const d=trial(rate)
 assert.equal(d.q.delta,218000000-325600*rate)
 assert.equal(d.info[0].eligible,true);assert.equal(d.info[1].eligible,false)
 assert(!d.info.some(i=>i.ready));console.log(rate/100,d.lines)
 }
 assert.equal(trial(700,p,{},{mix:5000}).q.delta,104040000)
 assert.equal(trial(700,p,{},{mix:0}).q.edge,null)
 assert.equal(trial(0,p,{n:290,price:11200000}).high,null)
 assert.equal(trial(0,p,{},{known:false}).q,null)
 assert.equal(trial(0,p,{unrated:1}).q,null)
 assert(trial(0,p,{swing:100}).blocks.length)
 assert(trial(700,{...p,p:[0,0,1]}).info[1].soft[0].includes('ADR'))
 assert.match(trial(700,{...p,p:[2,2,2]}).rule,/Sin metas/)
 assert.match(trial(0,{...p,o:9900}).rule,/Ninguna/)
 assert(trial(0,p,{saleStart:'2027-02-06',saleEnd:'2027-02-06',per:220}).blocks.length)
 assert(trial(0,p,{saleStart:'2027-02-06',saleEnd:'2027-02-06',per:2,n:2}).info[0].ready)
 assert.throws(()=>trial(0,p,{n:5},{split:true,exits:10}))
 for(let n of [0,5]){
 trial(0,p,{n},{split:false,exits:10})
 trial(0,p,{n},{split:true,known:false,exits:10})
 }
 const h=baseMesa.periodForm
 const check=operating(h)
 for(const [n,sign] of [[1341,-1],[1342,1],[1400,1],[1401,-1],[1414,-1],[1415,1]])assert.equal(Math.sign(check.fn(n)),sign)
 let loops=0,pts=0
 for(const v of [0,1,11,1773])for(const m of [-1000000,0,1,7,8200000])for(const fixed of [0,7,11000000000])for(const bound of [0,3,1400])for(const add of [0,20,600000000]){
 const o=operating({v,rate:1000000+m,cost:1000000,sold:0,bound,add,fixed})
 const labels=o.segments.flatMap(s=>s.runs).flatMap(r=>Array.from({length:r.end-r.start+1},(_,i)=>[i+r.start,r.state]))
 assert.equal(labels.length,v+1)
 for(let n=0;n<=v;n++){
 let result=-fixed
 for(let i=1;i<=n;i++){result+=m;if(i===bound+1)result-=add}
 assert.deepEqual(labels[n],[n,result>0?'Ganancia':result===0?'Equilibrio':'Pérdida']);pts++
 }
 loops++
 }
 console.log('Tramos',loops,'casos',pts,'puntos con suma directa')
 const g=baseMesa.lotForm,cap=[31,34,35]
 const ref=groupMargin(cap,30,g)
 assert.equal(ref.displaced,65);assert.equal(ref.net,114400000);assert.equal(ref.floor,10633214)
 const hi=groupMargin(cap,30,{...g,alt:30})
 assert.equal(hi.displaced,80);assert.equal(hi.net,-20600000)
 for(const [p,n] of [[10633213,-72],[10633214,12],[10633215,95]])assert.equal(groupMargin(cap,30,{...g,offer:p}).net,n)
 const r=groupMargin(cap,30,{...g,byDay:{dia:{alt:0,contr:0}}},['dia'])
 assert.equal(r.displaced,41)
 const rooms=[{rooms:[101]},{rooms:[102]},{rooms:[103]}]
 assert.equal(capacityCheck(rooms,1,'',true).limit,0)
 assert.equal(capacityCheck(rooms,1,'',false).limit,1)
 assert.equal(capacityCheck(rooms,1,'0',false).limit,0)
 const b=baseMesa.budgetForm
 assert.throws(()=>allocate({...b,count:0}))
 assert.throws(()=>allocate({...b,count:1762}))
 for(const sum of [0,1,137,16000000001]){
 const y=allocate({...b,sum});assert.equal(y.cents.reduce((a,b)=>a+b),sum)
 }
 from='2027-02-06';to=from
 assert.deepEqual(policy().p,[2,2,2])
 console.log('OK política, comisión, costos, copias, grupo, contexto, tramos, centavos')
}
new Function('data','assert','document',code+'\n('+suite.toString()+')()')(data,assert,{addEventListener(){},querySelector(){return this}})

