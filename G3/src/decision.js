
const policyNames=['Obligatorio','Preferido','Inactivo']
const polKeys=['o','g','a']
const indicators=['Ocupación','Ingreso','ADR']
function policy(){
 const base=fresh('')
 return session().policy||{o:base.o,g:base.g,a:base.a,p:inPlan()?[0,0,0]:[2,2,2]}
}
function common(x,p){
 return {...x,o:p.o,g:p.g,a:p.a,onO:p.p[0]!==2,onG:p.p[1]!==2,onA:p.p[2]!==2}
}
function policyText(p){
 return polKeys.map((key,i)=>indicators[i]+' '+(p.p[i]===2?'inactivo':(i===0?pct(p.o/100):peso(p[key]))+' · '+policyNames[p.p[i]])).join('   /   ')
}
function policyUI(p){
 return `<section class="policy"><h3>Condiciones comunes de A y B</h3><p>Política de esta reunión · ${planTitle()}. Copiar una venta conserva estos mínimos. No importa las metas de otra alternativa.</p><div class="pgrid">${polKeys.map((k,i)=>`<label>${indicators[i]} ${i?'ARS':'%'}<select id="pol${i}">${policyNames.map((l,j)=>option(j,l,p.p[i])).join('')}</select><input inputmode="decimal" id="goal${i}" value="${numAR(p[k],i?'amt':'pct')}"></label>`).join('')}</div></section>`
}
function readPolicy(){
 const p={p:polKeys.map((_,i)=>Number($('#pol'+i).value))}
 polKeys.forEach((k,i)=>p[k]=p.p[i]===2?policy()[k]:parseAR($('#goal'+i).value,i?'amt':'pct'))
 return p
}
function evaluatePair(c,items,p){
 return items.map(({x:raw,u})=>{
 const x=common(raw,p),z=simulate(c.t,x,c.rows),v=metrics(z.forecast),check=constraint(x,z),a=assessment(z,x)
 return {x,u,z,v,check,a,e:econ(x,u)}
 })
}
function sameStart(a,b){
 return ['convert','release','deal','drop','lost','resell','stop','open','start','end','complete','added','swing','rebate','dropCat'].every(k=>a[k]===b[k])&&JSON.stringify([...a.ids].sort())===JSON.stringify([...b.ids].sort())
}
function decide(both,p){
 const [a,b]=both,q=summarizePair(a.e,b.e),off=p.p.every(t=>t===2)
 const info=both.map(({x,z,a,check,v},i)=>{
  const hard=[],soft=[],unknown=[]
  for(let j=0;j<3;j++){
   if(p.p[j]===2)continue
   if(a.states[j]==='No evaluable'){unknown.push(indicators[j]);continue}
   if(!z.tests[j]){
    const gap=[()=>Math.max(0,z.min-x.n)+' noches',()=>peso(p.g-v.amount),()=>cash((p.a*v.rated-v.amount)/v.rated,2)+' por valorada'][j]()
    ;(p.p[j]===0?hard:soft).push(indicators[j]+' · faltan '+gap)
   }
  }
  const status=off?'Sin metas activas':hard.length?'Excluida por '+hard.join(', '):unknown.length?'No evaluable':p.p.includes(0)?'Elegible bajo supuestos':'Sin mínimos obligatorios'
  const why=status+(soft.length?' · sacrifica '+soft.join(', '):'')+(unknown.length?' · falta evidencia de '+unknown.join(', '):'')
  return {why,hard,unknown,soft,eligible:!off&&!hard.length&&!unknown.length,ready:check.code==='Cupo verificado'&&x.n>0}
 })
 const blocks=[]
 if(!sameStart(a.x,b.x))blocks.push('ajustes de base diferentes')
 if(!q)blocks.push('costos o precios nuevos incompletos')
 if(both.some(o=>o.check.kind))blocks.push('restricción de cupo o evidencia insuficiente')
 if(info.some(o=>o.unknown.length))blocks.push('indicadores sin valorar')
 if(both.some(o=>o.x.drop&&!o.x.ids.length))blocks.push('bajas agregadas sin identificar')
 const high=q&&q.delta!==0?(q.delta>0?0:1):null
 const title=!q?'Aporte no comparable':high===null?'A y B aportan lo mismo':'AB'[high]+' aporta '+peso(Math.abs(q.delta))+' más en volumen'
 const eligible=info.flatMap((o,i)=>o.eligible?[i]:[])
 const rule=off?'Sin metas activas':info.every(o=>o.hard.length)?'Ninguna cumple los mínimos':eligible.length===1?'Solo '+'AB'[eligible[0]]+' es elegible':eligible.length===2?'Ambas pasan el filtro obligatorio':'Elegibilidad sin resolver'
 const decision=blocks.length?'Sin elección global · '+blocks.join(' · '):off?'Sin filtro comercial activo · revisar el cupo por fecha':!eligible.length?'Revisar mínimos o propuestas':!info.some(o=>o.eligible&&o.ready)?'Falta acreditar disponibilidad por noche':eligible.filter(i=>info[i].ready).map(i=>'AB'[i]).join(' y ')+' con cupo ficticio y condiciones compatibles'
 const edge=q&&q.edge!==null&&q.edge>=0&&q.edge<=100?'Igualdad teórica con comisión de A al '+number(q.edge,6)+'% de su parte comisionable, manteniendo B.':'Sin cruce identificable entre 0% y 100%.'
 const lines=[title,rule,...info.map((o,i)=>'AB'[i]+' · '+o.why+' · '+both[i].check.code+' · '+mark(both[i].v)+' · ADR '+cash(both[i].v.adr,2)+' · aporte '+peso(both[i].e.margin)),decision,edge,policyText(p)]
 return {q,info,title,rule,decision,edge,lines,blocks,high}
}
function meeting(c){
 if(!session().ab)return ''
 const d=decide(pairPlan(c),policy())
 return `<article class="card pad"><div class="eyebrow">REUNIÓN · SIMULACIÓN GUARDADA EN ESTA SESIÓN</div><h3>${d.title}</h3>${d.lines.slice(1).map(t=>'<p>'+esc(t)+'</p>').join('')}</article>`
}
function adoptSafe(i){
 try{
 const s=session(),draft=s.ab.map((item,j)=>j===i?{x:{...current(),ids:[...current().ids]},u:{...item.u}}:item)
 evaluatePair(context(),draft,policy())
 s.ab=draft;render()
 $('#copyStatus').textContent='Copia aplicada en '+ 'AB'[i]+'. Metas comunes conservadas. Salidas ignoradas si el desglose está inactivo.'
 }catch(e){
 $('#copyStatus').textContent='No se aplicó la copia. Conservamos el cálculo anterior. '+e.message
 }
 $('#copyStatus').focus()
}

