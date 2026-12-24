// Dinero en centavos. Porcentajes en puntos básicos. Solo cantidades enteras.
const up=(x,y)=>Number((BigInt(x)+BigInt(y)-1n)/BigInt(y))
const applyPct=(x,bp)=>Number((BigInt(x)*BigInt(bp)+5000n)/10000n)
function parseAR(v,kind='amt'){
 const s=String(v).trim()
 if(!/^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(s))throw Error('Ingresá números completos con coma decimal y punto de miles.')
 const [a,b='']=s.replaceAll('.','').split(',')
 const x=kind==='count'?Number(a):Number(a.replace('-','')+b.padEnd(2,'0'))*(s.startsWith('-')?-1:1)
 if(!Number.isSafeInteger(x)||kind==='count'&&b||kind!=='swing'&&x<0||kind==='count'&&x>50000||['pct','swing'].includes(kind)&&Math.abs(x)>10000||x>1000000000000)throw Error('Revisá signo, cantidad entera o porcentaje (hasta 100%).')
 return x
}
const plan0={o:8000,g:16000000000,a:11200000,onO:true,onG:true,onA:true}
const clean=name=>({name,allowZero:false,ids:[],dropCat:'',...plan0,n:0,price:14800000,unrated:0,convert:0,deal:0,release:0,drop:0,lost:0,resell:true,stop:0,open:0,reason:'Mantenimiento',complete:0,added:0,swing:0,disc:0,rebate:0,peso:false,start:'',end:'',saleStart:'',saleEnd:'',per:0,cat:'',same:false})
function validate(x){
 for(const [k,v] of Object.entries(clean('')))if(typeof v==='number'&&(!Number.isSafeInteger(x[k])||x[k]<0&&k!=='swing'))throw Error('Entrada inválida · '+k)
 if(x.o>10000||x.disc>10000||Math.abs(x.swing)>10000||x.unrated>x.n)throw Error('Revisá porcentaje o cantidad de noches sin precio.')
}
function simulate(t,x,rows=[]){
 validate(x)
 const loss=rows.length?auditLoss(x):'Sin identidades · hipótesis no acreditada'
 if(x.a>100000000000||x.price>100000000000)throw Error('Precio o meta por noche fuera de escala.')
 const fail=s=>{throw Error(s)}
 if(x.convert+x.release>t.prov||x.drop>t.rated-t.estimate||x.complete>t.missing)fail('El cambio supera las provisionales, conocidas o faltantes del corte.')
 if(!x.allowZero&&(x.convert&&!x.deal||x.complete&&!x.added))fail('Ingresá el total pactado o completado. Para cero, confirmá explícitamente el supuesto.')
 if(!x.convert&&x.deal||!x.complete&&x.added||!x.drop&&x.lost)fail('Cada importe necesita una cantidad de noches correspondiente.')
 const segment=(a,b)=>{if(!rows.length)return []
  if(!a&&!b)return rows
  if(!a||!b||a>b||a<rows[0].date||b>rows.at(-1).date)fail('Indicá ambas fechas dentro de las estadías elegidas.')
  return rows.filter(r=>r.date>=a&&r.date<=b)}
 const sector=segment(x.start,x.end),sales=segment(x.saleStart,x.saleEnd)
 if(x.stop&&x.open)fail('Separá cierre y reapertura en dos escenarios.')
 if(x.stop>t.free||x.open>t.physical-t.cap||rows.length&&(x.stop>sector.reduce((n,r)=>n+r.free,0)||x.open>sector.reduce((n,r)=>n+r.physical-r.cap,0)))fail('Solo podés bloquear noches libres o reabrir noches bloqueadas en esas fechas.')
 const hold=x.resell?0:x.drop
 const V=t.cap-x.stop+x.open-hold,F=t.firm+x.convert-x.drop,R=t.rated+x.convert-x.drop+x.complete
 const L=t.free+x.release+(x.resell?x.drop:0)-x.stop+x.open
 const known=(t.amount??0)-t.estimatedAmount
 const est=applyPct(t.estimatedAmount,10000+x.swing)
 if(x.lost>known||x.drop===t.rated-t.estimate&&x.lost!==known||x.rebate>known-x.lost)fail('La anulación y la rebaja deben reconciliar con las noches conocidas originales.')
 const register=known-x.lost-x.rebate+est+x.deal+x.added
 if(F+L+t.prov-x.convert-x.release+t.pending!==V||Math.min(V,F,R,L,register)<0||R>F||!R&&register)fail('No cierran el inventario o la valoración.')
 const I=F&&!R?null:register
 const min=x.onO?Math.max(0,up(x.o*V,10000)-F):0
 const price=applyPct(x.price,10000-x.disc)
 if(price>100000000000||!Number.isSafeInteger(register+x.n*price))fail('Precio fuera de escala para esta demo.')
 function need(n){
  const budget=x.onG?Math.max(0,x.g-register):0,adr=x.onA?Math.max(0,x.a*(R+n)-register):0,goal=Math.max(budget,adr)
  return {n,goal,budget,adr,driver:goal===0?'Cubierto':adr===budget?'Ingreso y ADR':adr>budget?'ADR':'Ingreso',floor:n&&I!==null?up(goal,n*(x.peso?100:1))*(x.peso?100:1):null}
 }
 function meets(n,money,nRated=n){
  return [!x.onO||V>0&&(F+n)*10000>=x.o*V,!x.onG||(money!=null&&money>=x.g),!x.onA||money!=null&&R+nRated>0&&money>=x.a*(R+nRated)]
 }
 const nr=x.n-x.unrated,nights=F+x.n,rated=R+nr,total=nights&&!rated?null:register+nr*price
 if(x.n>L)fail('Faltan '+(x.n-L)+' noches libres. Reducí la venta o liberá inventario acreditado.')
 const tests=meets(x.n,total,nr),fixed=[]
 if(I!==null&&(x.onO||x.onG||x.onA))for(let n=min;n<=L;n++)if(meets(n,register+n*price).every(Boolean))fixed.push(n)
 const forecast={cap:V,firm:nights,rated,amount:total,free:L-x.n,missing:nights-rated,estimate:t.estimate,estimatedAmount:est,prov:t.prov-x.convert-x.release,pending:t.pending}
 const first=Math.max(min,meets(0,I).every(Boolean)?0:1)
 return {loss,active:x.onO||x.onG||x.onA,V,F,L,R,I,min,first,need,fixed,price,tests,forecast,est,sales,sector,adjustments:[x.deal,-x.lost,x.added,est-t.estimatedAmount,-x.rebate,nr*price]}
}
// La serie ficticia codifica la categoría como índice de cuarto módulo 3.
function availability(db,c,rows){
 const used=new Map()
 for(const n of db.source)if(n.since<=c&&(!n.until||n.until>c)){if(!used.has(n.date))used.set(n.date,new Set());used.get(n.date).add(n.room)}
 return rows.map(r=>{
  const inv=db.inventory[r.date]
  if(!inv)return {date:r.date,rooms:null}
  const rooms=Array.from({length:inv.physical},(_,i)=>101+i).filter(n=>!inv.blocked.includes(n)&&!used.get(r.date)?.has(n))
  return {date:r.date,rooms:rooms.length===r.free?rooms:null}
 })
}
function capacityCheck(stock,k,cat='',same=false){
 if(!stock.length||stock.some(r=>!r.rooms))return {msg:'Sin evidencia de asignación diaria',limit:null}
 const pools=stock.map(r=>r.rooms.filter(n=>cat===''||(n-101)%3===Number(cat)))
 const common=pools[0].filter(n=>pools.every(a=>a.includes(n))).length
 const quantities=pools.map(a=>a.length),bad=quantities.findIndex(n=>n<k),daily=Math.min(...quantities)
 return {quantities,common,daily,limit:same?common:daily,msg:bad!==-1?(cat===''?'Cupo insuficiente':'Categoría insuficiente')+' el '+stock[bad].date+' · faltan '+(k-quantities[bad]):same&&common<k?'Sin continuidad de cuarto · faltan '+(k-common):'Cupo verificado en la base ficticia'}
}
function groupValue(quantities,k,price,demand,other){
 const displaced=quantities.reduce((s,q)=>s+Math.max(0,Math.min(q,demand)-Math.max(q-k,0)),0)
 const nights=k*quantities.length
 return {nights,displaced,net:nights*price-displaced*other,threshold:nights?up(displaced*other,nights):null}
}
