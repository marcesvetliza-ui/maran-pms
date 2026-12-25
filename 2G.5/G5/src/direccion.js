const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;')
const act=(key,title,v='',cls='outline')=>button(key,v,title,cls)
const peso=v=>cash(v,v%100?2:0)
const scope=()=>[cut,from,to].join('/')
let origin=null,mode='meta',sessions=new Map(),memo=[],panels=['targets','sales']
function remember(){origin={tab,cut,from,to,back,page,filter,scroll:window.scrollY}}
function session(){
 if(!sessions.has(scope()))sessions.set(scope(),{list:[fresh('Base')],at:0})
 return sessions.get(scope())
}
function current(){const s=session();return s.list[s.at]}
function uncertain(b){
 const bad=b.lines.filter(l=>l.section==='pending')
 return bad.length||b.issues||b.balance||b.nightGap?'<div class="flag">Sin cierre acreditado · '+bad.length+' efectos sin causa · magnitud bruta '+peso(bad.reduce((a,l)=>a+Math.abs(l.amount),0))+' · brecha de noches '+b.nightGap+' · alertas de integridad '+(b.issues||0)+'</div>':''
}
function explainKpi(k){
 const {t}=context()
 show(['Ocupación firme','Ingreso registrado','ADR · tarifa media','RevPAR · ingreso por noche vendible','Pickup neto'][k],[
  t.firm+' firmes / '+t.cap+' vendibles. Provisionales y reserved retienen lugar sin contar como venta firme.',
  cash(t.amount)+' en alojamiento. Incluye estimaciones. '+t.missing+' sin valorar. No es cobranza.',
  cash(t.amount)+' / '+t.rated+' firmes valoradas, con ceros acreditados. Las desconocidas se excluyen.',
  cash(t.amount)+' / '+t.cap+' vendibles, incluidas libres. Si faltan tarifas es parcial.',
  'Firmes al cierre menos firmes al inicio sobre las mismas estadías. Puede incluir altas, bajas y cambios. No equivale a ventas brutas.'
 ][k])
}
const fields2=['occ','amount','adr','rev'],titles=['Ocupación firme','Alojamiento','ADR','RevPAR']
const fmt2=(v,i)=>i===0?pct(v):i===1?peso(v):cash(v,2)
function reading(t,p,b,distance){
 if(!p)return 'Hay '+t.firm+' noches firmes. Sin corte comparable, no podemos medir cambios.'
 const dn=t.firm-p.firm,dc=t.cap-p.cap
 let main=dn?sign(dn)+' noches firmes netas en '+distance+' día'+(distance===1?'':'s'):b?.lines.length?'Hubo movimientos sin cambio neto de noches':'Sin cambio neto de noches'
 if(dc)main+=' · '+sign(dc)+' vendibles'
 if(b?.closed&&b.info&&!b.trade&&!dn)main='Cambió la información, sin venta neta adicional'
 return main+'. '+(b?.total==null?'Importes no comparables.':b.total?'Registro '+sign(b.total,peso)+'.':'Mismo importe registrado.')
}
function rank(ctx){
 const points=s=>{
  const r=ctx.rows.find(r=>r.date===s.date)
  return [20,60,62,70][s.type]+(s.type===1&&r.free<=3?22:0)+Math.min(12,(r.amount||0)/60000000)+Math.min(10,120/(days(cut,s.date)+1))
 }
 return [...ctx.signals].sort((a,b)=>points(b)-points(a)||a.date.localeCompare(b.date)).filter((s,i,all)=>all.findIndex(x=>x.type===s.type)===i)
}
function insight(s,ctx){
 const r=ctx.rows.find(r=>r.date===s.date)
 return [s.value+' · '+r.free+' libres. Revisá la exposición de las categorías.',s.value+' · '+r.free+' libres. Verificá cupos antes de cotizar.',s.value+' · '+ctx.events.filter(e=>e[1]===s.date&&e[2]==='alta').length+' altas. Revisá bajas y lista de espera.',s.value+' · ingreso parcial. Pedí el valor contratado.'][s.type]
}
function summarize(ctx){
 const {t,p,prior}=ctx,b=p?bridge(p,t,journal(data,prior,cut,from,to),from,to):null
 return {b,line:reading(t,p,b,days(prior,cut)),top:rank(ctx).slice(0,3)}
}
function todayView(c){
 const {rows,t,p,prior,signals}=c,{line,b,top}=summarize(c),z=simulate(t,fresh('')),dist=days(prior,cut)
 
 return `<section class="brief">
 <div class="capline">HOY SIMULADO · ${label(cut)} · 06:00 ART · antigüedad 0 h al corte</div>
 <h2>${line}</h2>
 ${b?`<div class="story"><span>Comercial <b>${sign(b.trade,peso)}</b></span><span>Información <b>${sign(b.info,peso)}</b></span><span>Sin explicar <b>${sign(b.pending,peso)}</b></span>${act('why','Ver movimientos →','','text')}</div>${uncertain(b)}<div class="mini">${label(prior)} → ${label(cut)} · ${dist} días · ${number(b.pickup/dist,2)} noches netas/día · capacidad ${p.cap} → ${t.cap} · ${act('def','Pickup','4','text')}</div>`:''}
 <div class="four">${fields2.map((k,i)=>act('def','<span>'+titles[i]+(t.missing&&[1,3].includes(i)?' · parcial':'')+' ⓘ</span><b>'+fmt2(t[k],i)+'</b><small>'+[t.firm+' / '+t.cap+' noches','ARS · '+mark(t),t.rated+' valoradas',t.free+' libres'][i]+'</small>',i,'metric')).join('')}</div></section>
 ${t.missing||p?.missing?'<p class="flag">Información incompleta · '+t.missing+' noches firmes sin precio al cierre'+(p?' y '+p.missing+' al inicio':'')+'. Los importes afectados son parciales.</p>':''}
 <div class="duo"><article class="card pad"><div class="flex"><h2>Para revisar hoy</h2>${act('all','Ver señales ('+signals.length+')','','text')}</div>
 ${top.map((s,i)=>act('day','<i>0'+(i+1)+'</i><span><b>'+label(s.date,'tiny')+' · '+rules[s.type][0]+'</b><small>'+insight(s,c)+'</small></span>'+icon('ChevronRight'),s.date,'priority')).join('')||'<p>Sin señales en las reglas evaluables. Revisá cobertura y cortes.</p>'}
 <details><summary>Cómo priorizamos</summary><p>Una fecha por causa. La escasez con pickup elevado y los precios faltantes tienen prioridad. Pesan también las bajas acreditadas, el ingreso registrado expuesto y la cercanía. Reglas ilustrativas. El detalle muestra el umbral.</p></details></article>
 <article class="card pad"><div class="eyebrow">${planTitle()}</div>${inPlan()?'<h2>Camino al 80%</h2>': ''} ${inPlan()?`
 <div class="meter"><i style="width:${Math.min(100,t.occ||0)}%"></i></div>
 ${pair('Firmes que faltan',z.min)}${pair('Brecha de $160 millones',z.I===null?'No disponible':peso(z.need(0).budget))}${pair('ADR mínimo','$112.000')}` : ''}
 <p>${requirement(z)} ${t.free} libres en total. Verificá las fechas.</p>${act('simulate','Simular esta decisión '+icon('ArrowRight'),'','solid')}</article></div>
 ${meeting(c)}${act('finance','Comparar contribución A y B','','solid')}${qualityPanel(t,p)}
 <p>Serie diaria simulada · falta el 18/12/2026. ${p&&prior<data.gap&&cut>data.gap?'Los extremos existen, sin observación en el hueco.':''} ${act('samples','Explorar regularización sin venta','','text')}</p>`
}
function requirement(z){
 if(!z.active)return 'Sin metas activas.'
 if(!z.V)return 'Cierre total. Ocupación y RevPAR no aplican.'
 if(z.I===null)return 'Sin valoración de partida. Completá tarifas antes de fijar un piso.'
 if(!z.first)return 'Los mínimos activos ya se cumplen sobre el registro actual.'
 if(z.first>z.L)return 'Faltan '+(z.first-z.L)+' noches libres para una solución con ventas nuevas.'
 const q=z.need(z.first)
 return 'Para '+z.first+' nuevas, piso uniforme '+cash(q.floor,2)+' por noche. '+q.driver+' · resultado condicionado.'
}
function toolsBar(){return '<div class="actions panelTools">'+act('brief','Informe y texto')+act('season','Igual anticipación')+act('memo','Decisiones ('+memo.length+')')+act('rich','Caso de dos causas')+'</div>'}

function monthly(rows){
 const sections=new Map()
 for(const d of rows){const m=d.date.slice(0,7);if(!sections.has(m))sections.set(m,[]);sections.get(m).push(d)}
 return '<article class="card pad"><h2>Observado por mes · tocá para elegir día</h2>'+[...sections].map(([m,list])=>{
 const t=sum(list)
 return '<details><summary>'+label(m+'-01','month')+' · '+list.length+' fechas · '+t.firm+' firmes / '+t.cap+' vendibles · '+peso(t.amount)+' '+mark(t)+'</summary><div class="actions">'+list.map(d=>act('day',d.date.slice(-2),d.date)).join('')+'</div></details>'}).join('')+'</article>'
}
