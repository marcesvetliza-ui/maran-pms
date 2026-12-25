function groupUI(c){
 const s=session(),stock=availability(data,cut,c.rows)
 const req=s.group||{date:stock.find((r,i)=>r.rooms?.length===2&&i<=stock.length-3)?.date||from,count:8,length:3,tar:12000000,demand:4,other:16000000,same:true,cat:''}
 const {date,count,length,tar,demand,other,same,cat}=req
 const first=stock.findIndex(r=>r.date===date)
 const chunk=stock.slice(first,first+length)
 const setup=`<article class="card pad"><h2>Grupos · comparación ilustrativa de ingresos</h2><p>Este ejemplo no descuenta los costos del grupo. Para negociar por contribución usá la Mesa de decisión.</p>${act('mode','Ir a Mesa de decisión','mesa','solid')}<p>Pedido independiente sobre la base observada. No altera las alternativas de venta.</p>
 <form id="groupForm"><div class="entry"><label>Primera noche<input id="gd" type="date" min="${from}" max="${to}" value="${date}" required></label>
 ${[['count','Habitaciones'],['length','Noches consecutivas'],['tar','Precio grupo ARS'],['demand','Otras ventas posibles por día'],['other','Precio alternativo ARS']].map(([k,l])=>`<label>${l}<input id="g-${k}" inputmode="decimal" value="${numAR(req[k],['tar','other'].includes(k)?'amt':'count')}"></label>`).join('')}
 <label>Flexibilidad aceptada ± días<input id="gflex" inputmode="numeric" value="${req.flex??0}"></label><label>Categoría<select id="gcat">${['','0','1','2'].map(k=>option(k,k===''?'Todas':+k+1,cat)).join('')}</select></label>
 <label class="check"><input id="gsame" type="checkbox" ${same?'checked':''}>Mantener cuarto</label></div>
 <button class="solid">Comparar pedidos</button><span id="groupErr" role="alert"></span></form></article>`
 const a=capacityCheck(chunk,count,cat,same)
 if(chunk.length!==length||a.limit==null)return setup+'<p class="flag">No hay cobertura suficiente para las noches pedidas. Cambiá el período o la fecha de inicio.</p>'
 const alternatives=stock.slice(0,stock.length-length+1).map((r,i)=>({date:r.date,check:capacityCheck(stock.slice(i,i+length),count,cat,same)})).filter(r=>r.date!==date&&Math.abs(days(date,r.date))<=(req.flex??0)&&r.check.limit>=count).sort((x,y)=>Math.abs(days(date,x.date))-Math.abs(days(date,y.date))||x.date.localeCompare(y.date))
 const alt=alternatives[0]
 function offer(title,k,check,d){
  if(!k&&title==='Cupo parcial')return '<article class="card pad"><h3>Cupo parcial</h3>Sin venta parcial viable en estas condiciones.</article>'
  if(!check||k>check.limit)return '<div class="card pad"><h3>'+title+'</h3><p>'+(check?esc(check.msg):'Sin otra ventana suficiente dentro de la flexibilidad aceptada.')+'</p><b>Sin compromiso posible</b></div>'
  const v=groupValue(check.quantities,k,tar,demand,other),sum=(c.t.amount??0)+v.nights*tar
  return `<article class="card pad"><h3>${title}</h3><p>${label(d)} · ${k} × ${length} noches</p>
  ${pair('Nuevas noches',v.nights)}${pair('Sin desplazamiento',peso(v.nights*tar))}
  ${pair('ADR parcial',cash(c.t.amount==null?null:ratio(sum,c.t.rated+v.nights),2))}${pair('RevPAR parcial',cash(c.t.amount==null?null:ratio(sum,c.t.cap),2))}
  ${pair('Desplazadas posibles',v.displaced)}${pair('Incremental con demanda',sign(v.net,peso))}${pair('Equilibrio por noche',peso(v.threshold))}
  <small>Libres por noche · ${check.quantities.join(' / ')}</small></article>`
 }
 return setup+`<div class="flag">${a.msg} · ${a.common} cuartos comunes. ${chunk.map((r,i)=>label(r.date,'tiny')+' · '+a.quantities[i]+' libres').join('  /  ')}</div>
 <div class="compareCards">${offer('Sin grupo',0,a,date)}${offer('Pedido completo',count,a,date)}${offer('Cupo parcial',Math.min(Math.max(0,count-1),a.limit),a,date)}${offer('Otra fecha',count,alt?.check,alt?.date)}</div>
 <p>Base · ADR ${cash(c.t.adr,2)} y RevPAR ${cash(c.t.rev,2)}. Para cada opción se supone la misma demanda alternativa diaria, limitada a la capacidad de cada fecha. El desplazamiento mide cuántas de esas ventas dejarían de caber. Equilibrio = ingreso alternativo desplazado / noches del grupo, elevado al centavo. No hay costos ni rentabilidad acreditada. Categorías según el generador sintético.</p>`
}
function updateGroup(){
 try{
 const g={flex:parseAR($('#gflex').value,'count'),date:$('#gd').value,cat:$('#gcat').value,same:$('#gsame').checked}
 for(const k of ['count','length','tar','demand','other'])g[k]=parseAR($('#g-'+k).value,['tar','other'].includes(k)?'amt':'count')
 if(!g.count||!g.length||g.count>66||g.length>400||Math.max(g.tar,g.other)>100000000000)throw Error('Revisá cantidades y precios del pedido.')
 session().group=g;render();$('.flag')?.scrollIntoView({block:'center'})
 }catch(e){$('#groupErr').textContent=e.message}
}
function compare(c){
 const x=current(),z=simulate(c.t,x,c.rows)
 const sets=[...new Set([Math.max(0,x.n-10),x.n,x.n+10,z.min,Math.min(z.L,z.min+20),Math.min(z.L,z.min+80)])].filter(n=>n<=z.L).sort((a,b)=>a-b)
 return `<div class="compareCards">${[null,...session().list].map(y=>{
  const q=y?simulate(c.t,y,c.rows):null,v=y?metrics(q.forecast):c.t
  return '<article class="card pad"><h3>'+esc(y?.name||'Observado')+'</h3>'+fields2.map((k,i)=>pair(titles[i],fmt2(v[k],i))).join('')+pair('Libres',v.free)+'<p>'+mark(v)+'</p>'+(q?'<p>'+assessment(q,y).status+' · '+assessment(q,y).quality+'</p><small>'+goals(y)+'</small><b>'+assessment(q,y).states.join(' / ')+'</b><p>'+y.n+' nuevas a '+peso(q.price)+' · '+y.convert+' conversiones · bloqueo '+y.stop+' · reapertura '+y.open+' · '+y.drop+' bajas</p><small>'+constraint(y,q).msg+'</small>':'')+'</article>'
 }).join('')}</div>
 <p>Orden de metas · ocupación / ingreso / ADR. Las alternativas son independientes. Un cumplimiento parcial queda condicionado por los precios y las fechas.</p>
 ${act('preset','Cargar Conservador, Base y Ambicioso')}
 <article class="card pad"><h2>Sensibilidad · ${esc(x.name)}</h2><p>Conserva ajustes previos. Cambia solo volumen y precio neto. Todas las nuevas valoradas. Sin validar reparto diario. Tocá para abrir el cálculo.</p><div class="gridSense">
 ${sets.map(n=>[9000,10000,11000].map(bp=>{
 const price=applyPct(z.price,bp)
 if(price>100000000000)return '<span>Precio fuera de escala</span>'
 const q=simulate(c.t,{...x,price,n,unrated:0,disc:0},c.rows)
 return act('sense',n+' × '+peso(price)+'<small>'+q.tests.map((a,i)=>['Oc','Ing','ADR'][i]+(' '+assessment(q,x).states[i])).join(' · ')+' · '+assessment(q,x).status+' · '+constraint({...x,n},q).code+'</small>',n+','+price,assessment(q,x).ok&&!constraint({...x,n},q).kind?'good':'')
 }).join('')).join('')}</div></article>`
}
function previousSeason(week){
 const {rows}=context(),before=add(cut,-364)
 const calendar=d=>{let r=(+d.slice(0,4)-1)+d.slice(4);return add(r,0)===r?r:null}
 const pairs=rows.map((r,i)=>{
 const d=week?add(r.date,-364):calendar(r.date),lead=days(cut,r.date),obs=d?add(d,-lead):null
 if(!d||obs==='2025-12-18'||d==='2026-02-09')return pair(label(r.date),'Sin pareja · no se completa')
 const v=60+(Date.parse(d)/86400000%5),f=Math.min(v,Math.max(0,53-Math.floor(lead/3)+(Date.parse(d)/86400000%9)))
 return '<article class="evidence"><b>'+label(r.date)+' ↔ '+label(d)+'</b><p>'+lead+' días antes · '+label(cut)+' ↔ '+label(obs)+'</p>'+r.firm+' / '+r.cap+' ('+pct(r.occ)+') frente a '+f+' / '+v+' ('+pct(ratio(f,v,100))+')</article>'
 })
 show('Igual anticipación',`<p class="flag">Segunda temporada íntegramente inventada. No es historia recuperada. Solo volumen, sin conclusión de crecimiento real.</p><div class="actions">${act('week','Calendario','0',week?'outline':'solid')}${act('week','Día semanal','1',week?'solid':'outline')}</div>
 <p>${week?'364 días antes para mantener el día semanal.':'Mismo día y mes del año anterior, sin reemplazar el 29/02.'} Restamos la anticipación civil de cada estadía. Sin ajuste por eventos móviles. Los huecos suspenden cualquier conclusión global.</p>${pairs.join('')}`)
}
function recordDecision(){
 const x={...current()},{t,rows}=context(),z=simulate(t,x,rows)
 memo.push({x,cut,from,to,motive:$('#purpose').value,expected:metrics(z.forecast),status:detailsOf(x,z)})
 modal.close();render();extraAction('memo')
}
function report(){
 const c=context(),{t,prior}=c,{line,top,b}=summarize(c),z=simulate(t,fresh(''))
 const meetingLines=session().ab?decide(pairPlan(c),policy()).lines:[]
 const all=session().list.map(x=>{const q=simulate(t,x,c.rows),v=metrics(q.forecast);return detailsOf(x,q)+' · '+pct(v.occ)+' · '+peso(v.amount)+' · ADR '+cash(v.adr,2)}).join('\n')
 if(session().lotForm)meetingLines.push(...exportLot())
 const short='DATOS SIMULADOS · Xenia Executive · Hotel del Faro\n'+label(cut)+' frente a '+label(prior)+' · Estadías '+label(from)+' a '+label(to)+'\n'+line+'\n'+t.firm+' firmes · '+pct(t.occ)+' · '+peso(t.amount)+' ARS · '+mark(t)+'\n'+top.map(s=>label(s.date)+' · '+insight(s,c)).join('\n')+'\n'+requirement(z)+' Alojamiento, no caja. '+planTitle()+' · '+(c.p?'Comparación disponible':'Sin comparación')+' · 06:00 ART\n'+all+'\n'+meetingLines.join('\n')
 const print=`<div class="eyebrow">XENIA EXECUTIVE · HOTEL DEL FARO · DATOS SIMULADOS</div><h1>Informe de dirección</h1><p>Al ${label(cut)} · 06:00 ART · Comparación ${label(prior)}<br>Estadías del ${label(from)} al ${label(to)} inclusive</p><h2>${line}</h2>
 <p>${t.firm} firmes / ${t.cap} vendibles · ${t.free} libres · ${pct(t.occ)} · ${peso(t.amount)}<br>ADR ${cash(t.adr,2)} · RevPAR ${cash(t.rev,2)} · ${mark(t)}</p>
 <p>${b?'Comercial '+sign(b.trade,peso)+' · Información '+sign(b.info,peso)+' · Pendiente '+sign(b.pending,peso)+(b.closed?'':' · sin cierre acreditado'):'Sin comparación válida'}</p>
 <h2>Prioridades</h2>${top.map(s=>'<p>'+label(s.date)+' · '+insight(s,c)+'</p>').join('')||'Sin señal en las reglas evaluables.'}
 <h2>${planTitle()}</h2><p>${requirement(z)}</p>
 <h2>Hipótesis de sesión</h2>${session().list.map(x=>{const q=simulate(t,x,c.rows),v=metrics(q.forecast);return '<p>'+esc(x.name)+' · '+x.n+' nuevas a '+peso(q.price)+' · '+pct(v.occ)+' · '+peso(v.amount)+' · ADR '+cash(v.adr,2)+' · '+mark(v)+' · '+esc(detailsOf(x,q))+'</p>'}).join('')}
 ${meetingLines.length?'<h2>Reunión comercial</h2>'+meetingLines.map(l=>'<p>'+esc(l)+'</p>').join(''):''}<hr><p>${t.rated-t.estimate} conocidas · ${t.estimate} estimadas · ${t.missing} sin precio. Verificar fechas y restricciones antes de decidir. ARS con IVA y descuentos, antes de comisiones, sin extras. Sin evidencia de cobranza o margen.</p>`
 $('#paper').innerHTML=print
 show('Informe · datos simulados',print+'<div class="actions">'+act('print','Imprimir informe')+'</div><h3>Texto para copiar manualmente</h3><textarea readonly id="shortText">'+esc(short)+'</textarea>'+act('copy','Seleccionar texto'))
}
function extraAction(a,v){
 const {t,rows}=context()
 if(a==='preset')return show('Cargar ejemplos',`<p>Reemplaza las alternativas de este período. Las decisiones guardadas quedan en memoria. Se limita cada ejemplo a las libres de la base.</p>${act('presetsOK','Reemplazar alternativas')}`)
 if(a==='presetsOK'){session().list=['Conservador','Base','Ambicioso'].map((name,i)=>({...fresh(name),n:Math.min(t.free,[211,220,300][i]),price:[15386256,14800000,13637667][i]}));session().at=1;modal.close();render();return}
 if(a==='sense'){
 const [n,price]=v.split(',').map(Number),x={...current(),n,price,disc:0,unrated:0},z=simulate(t,x,rows)
 return show('Sensibilidad · '+n+' a '+peso(price),'<p>'+assessment(z,x).status+' · '+constraint(x,z).msg+'</p>'+titles.slice(0,3).map((t,i)=>pair(t,fmt2(metrics(z.forecast)[fields2[i]],i)+' · '+gapLabel(z,x,i))).join('')+pair('Mayor exigencia',z.need(n).driver)+'<p>Sin elasticidad supuesta. Cupo agregado únicamente.</p>')
 }
 if(a==='season'||a==='week')return previousSeason(v==='1')
 if(a==='brief')return report()
 if(a==='print'){modal.close();window.print();return}
 if(a==='copy'){$('#shortText').focus();$('#shortText').select();return}
 if(a==='save')return show('Guardar decisión',`<p>Solo en esta sesión. No ingreses datos personales.</p><form id="decisionForm"><label>Motivo<select id="purpose"><option>Proteger precio</option><option>Revisar ocupación</option><option>Evaluar cupos</option><option>Revisar disponibilidad</option></select></label><button class="solid">Guardar alternativa</button></form>`)
 if(a==='review'){
 const m=memo[+v],later=dates.find(d=>d>m.cut&&d<m.from&&days(d,m.to)<=400),q=later&&sum(series(later,m.from,m.to))
 return show('Revisión simulada','<p>Esperado · '+m.expected.firm+' firmes y '+peso(m.expected.amount)+'</p><p>'+(q?'Siguiente foto ficticia '+label(later)+' · '+q.firm+' firmes y '+peso(q.amount)+' · '+mark(q):'Sin foto posterior comparable. No se fabrica un resultado.')+'</p>La diferencia no demuestra causalidad. El ejercicio no aplicó cambios.')
 }
 if(a==='memo')show('Decisiones de esta sesión',memo.map((m,i)=>'<article class="evidence"><b>'+esc(m.x.name)+' · '+m.motive+'</b><p>'+label(m.cut)+' · '+label(m.from)+' al '+label(m.to)+'<br>'+goals(m.x)+'<br>'+m.x.n+' nuevas a '+peso(m.x.price)+' antes de descuento · '+m.x.convert+' conversiones · '+m.x.drop+' bajas · '+m.x.stop+' bloqueos · '+m.x.open+' reaperturas</p>'+pair('Esperado',m.expected.firm+' firmes · '+peso(m.expected.amount)+' · '+mark(m.expected))+'<small>'+m.status+'</small>'+act('review','Revisar',i)+'</article>').join('')||'Todavía no guardaste decisiones.')
}

