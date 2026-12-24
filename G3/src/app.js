// El calendario usa días civiles enteros para que la zona del dispositivo no altere el corte.
const $=s=>document.querySelector(s), icon=k=>icons[k]||'', ui=$('#app'), modal=$('#modal')
const dates=Object.keys(data.cuts), days=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000
const add=(d,n)=>new Date(Date.parse(d)+86400000*n).toISOString().slice(0,10)
const span=(d,n)=>Array.from({length:n},(_,i)=>add(d,i))
const label=(d,kind='short')=>!d?'sin seleccionar':new Date(d).toLocaleDateString('es-AR',{timeZone:'UTC',day:kind==='month'?undefined:'numeric',month:kind==='long'||kind==='month'?'long':'short',year:kind==='tiny'?undefined:'numeric'}).replaceAll(' de ',' ').replace('.','')
const number=(v,p=0)=>v==null?'—':v.toLocaleString('es-AR',{minimumFractionDigits:p,maximumFractionDigits:p})
const cash=(v,p=0)=>v==null?'—':'$ '+number(v/100,p),pct=v=>v==null?'—':number(v,2)+'%',ratio=(x,y,m=1)=>x==null||!y?null:x*m/y
const sign=(n,fn=number)=>n==null?'—':(n>0?'+':n<0?'−':'')+fn(Math.abs(n))
const gap=d=>d===data.gap?' · falta':!data.cuts[d]?' · fuera de serie':''
const diff=(x,y)=>x==null||y==null?null:x-y
let cut=data.end,from='2027-02-01',to='2027-02-28',back=7,tab=3,filter='Todas',page=0
const prev=()=>Number.isNaN(back)?null:typeof back==='number'?add(cut,-back):back
const series=(c,a=from,b=to)=>span(a,days(a,b)+1).map(date=>{
 const raw=data.cuts[c]?.[days(c,date)-1]
 return raw?metrics({date,...Object.fromEntries(data.fields.map((f,i)=>[f,raw[i]]))}):{date,absent:true}
})
function metrics(r){
 return {...r,occ:ratio(r.firm,r.cap,100),adr:ratio(r.amount,r.rated),rev:ratio(r.amount,r.cap),coverage:ratio(r.rated,r.firm,100)}
}
function sum(rows){
 const existing=rows.filter(x=>!x.absent)
 if(existing.length!==rows.length||!rows.length)return null
 const t=Object.fromEntries(data.fields.map(f=>[f,existing.reduce((n,r)=>n+(r[f]??0),0)]))
 if(t.firm&&!t.rated)t.amount=null
 return metrics(t)
}
const logs=(a,b,day=null)=>data.events.filter(([at,d])=>at>a&&at<=b&&(day?d===day:d>=from&&d<=to))
const pill=(t,c='')=>'<span class="pill '+c+'">'+t+'</span>'
const button=(action,value,html,cls='')=>`<button ${action==='cause'?'aria-label="Revisar '+causes[value]+'"':['page','close'].includes(action)?'aria-label="'+(action==='close'?'Cerrar':'Página '+(Number(value)+1))+'"':''} type="button" class="${cls}" data-a="${action}" data-v="${value}">${html}</button>`
const tiny=(k,t)=>`<span class="inline">${icon(k)}${t}</span>`
const rules=[
 ['Ocupación baja','TrendingDown','orange','Revisá la visibilidad en los canales y compará la oferta antes de ajustar precios.'],
 ['Pickup elevado','TrendingUp','green','Revisá los cupos de cada canal y el inventario libre antes de ofrecer descuentos.'],
 ['Anulaciones','CalendarX2','red','Verificá las anulaciones registradas y consultá la lista de espera.'],
 ['Tarifas incompletas','TriangleAlert','violet','Confirmá las tarifas con Reservas antes de usar el ingreso para decidir.']
]
function context(){
 const prior=prev(),rows=series(cut),old=series(prior),t=sum(rows),p=sum(old),events=logs(prior,cut),signals=[]
 rows.forEach((r,i)=>{
  if(!t||r.absent)return
  const q=old[i],lead=days(cut,r.date),limit=lead<=15?65:lead<=60?40:25
  function signal(type,value,why,score){signals.push({type,date:r.date,value,why,score})}
  if(r.occ!=null&&r.occ<limit)signal(0,pct(r.occ)+' ocupada',r.firm+' firmes / '+r.cap+' vendibles. A '+lead+' días, el mínimo ilustrativo es '+limit+'%.',limit-r.occ+55)
  if(!q.absent&&p){
   const n=r.firm-q.firm,delta=days(prior,cut)
   if(n>=8&&n/delta>=1)signal(1,'+'+n+' noches netas',q.firm+' → '+r.firm+' firmes en '+delta+' días. Umbral de 8 noches netas y al menos 1 por día entre cortes.',65+n)
   const cancels=events.filter(e=>e[1]===r.date&&e[2]==='anulación').length
   if(cancels>=3)signal(2,cancels+' anulaciones',cancels+' bajas explícitas en el registro entre cortes. Umbral de 3. Cambio neto de '+sign(n)+' noches.',80+cancels)
  }
  if(r.missing)signal(3,r.missing+' sin tarifa',r.rated+' de '+r.firm+' firmes valoradas. Una sola tarifa desconocida ya requiere verificación.',65+r.missing)
 })
 signals.sort((a,b)=>b.score-a.score||a.date.localeCompare(b.date))
 return {prior,rows,old,t,p,signals,events}
}
const option=(v,t,current)=>`<option value="${v}" ${v===current?'selected':''}>${t}</option>`
function render(){
 const {prior,rows,old,t,p,signals,events}=context(),count=rows.length
 const period=from.endsWith('-01')&&add(to,1).endsWith('-01')&&count<=31?label(from,'month'):label(from,from.slice(0,4)===to.slice(0,4)?'tiny':'short')+' – '+label(to)
 const available=span(data.start,days(data.start,cut)).reverse()
 ui.innerHTML=`<header><div class="wrap top"><div class="brand"><svg viewBox="0 0 36 36" width="34" height="34" fill="none"><path d="M2 3H12L34 33H24Z" fill="#59dcc0"/><path d="M23 3H34L23 17L18 10ZM2 33L13 19L18 26L12 33Z" fill="white"/></svg>Xenia <span>Executive</span></div>
 <nav>${[3,0,1,2,4].map(i=>button('tab',i,icon(['ChartColumn','ChartSpline','BellDot','BookOpen','Layers3'][i])+['Ventas','Evolución','Señales','Hoy','Simular'][i]+(i===2?'<b>'+(t?signals.length:'—')+'</b>':''),tab===i?'selected':'')).join('')}</nav>
 <div class="hotel">${icon('Building2')} Hotel del Faro</div><strong class="badge">DATOS SIMULADOS</strong></div></header>
 <main class="wrap"><div class="flex title"><div><div class="eyebrow">2G.3 &nbsp; / &nbsp; HOTEL DEL FARO &nbsp; / &nbsp; ${data.inventory[from]?.physical??'—'} HABITACIONES &nbsp; / &nbsp; ARS</div>
 <h1>${['¿Cómo estamos vendiendo?','¿Cómo evolucionaron las ventas?','¿Dónde tengo que intervenir?','¿Cómo viene el hotel?','Objetivos y decisiones'][tab]}</h1></div>
 ${button('help','',tiny('CircleHelp','Cómo se calcula'),'text')}</div>
 <section class="filters"><label>${icon('Camera')}<span>Fecha de observación<select id="cut" aria-label="Fecha de observación">${span(data.start,days(data.start,data.end)+1).reverse().map(d=>option(d,label(d)+gap(d),cut)).join('')}</select></span></label>
 <button data-a="period" class="period">${icon('CalendarDays')}<span>Período de estadía<strong>${period}</strong></span>${icon('ChevronDown')}</button>
 <label>${icon('ArrowLeftRight')}<span>Comparar con<select id="back" aria-label="Comparación">${prior?'':'<option disabled selected>Elegí un corte anterior</option>'}${[1,7,15,30].map(n=>option(n,label(add(cut,-n))+' · '+n+' d'+gap(add(cut,-n)),back)).join('')}<optgroup label="Otro corte">${available.map(d=>option(d,label(d)+gap(d),back)).join('')}</optgroup></select></span></label>
 ${button('reset','',tiny('CalendarRange','Ejemplo febrero'),'reset')}</section>
 <div class="explain">Lo que sabíamos el <b>${label(cut)}</b> a las 06:00 de Argentina sobre las <b>${count} noches</b> del ${label(from)} al ${label(to)} inclusive.</div>
 ${!t||!p?warning(t,p,rows,old,prior):''}
 ${t&&!p?'<p class="unevaluated">Sin comparación global. No se evaluaron pickup elevado ni anulaciones.</p>':''}
 ${t&&rows.some(r=>!r.cap)?'<p class="unevaluated">Cierre por bloqueo total en '+rows.filter(r=>!r.cap).length+' fecha(s). Ocupación no evaluable en esos días.</p>':''}
 ${!t?'':tab===0?sales(t,p,rows,old,signals):tab===3?todayView(context()):tab===4?simView(context()):tab===1?evolution(t,p,rows,old,events):alerts(signals)}
 ${t&&count>90?monthly(rows):""}${t?toolsBar():""}<footer>Alojamiento comprometido en ARS, con IVA y descuentos aplicados, antes de comisiones. No incluye extras ni representa información de cobranza, facturación efectiva, rentabilidad o flujo de fondos. Convención simulada de Xenia Executive.</footer></main>`;after()
}
function warning(t,p,rows,old,prior){
 const c=t?prior:cut,arr=t?old:rows
 const alternatives=dates.filter(d=>(!t||d<cut)&&days(d,from)>0&&days(d,to)<=400).sort((x,y)=>Math.abs(days(c||cut,x))-Math.abs(days(c||cut,y))).slice(0,3)
 if(!c)return '<section class="warning">El corte anterior elegido ya no precede a la observación. Elegí otra comparación.</section>'
 return `<section class="warning"><b>${data.cuts[c]?'Horizonte parcial · '+arr.filter(r=>!r.absent).length+' de '+arr.length+' fechas':'Sin fotografía'} del ${label(c)}</b>. ${t?'Comparación suspendida.':'No hay totales completos para este período.'} No se imputan ceros. Elegí otro corte o período.<div class="actions">${alternatives.map(d=>button(t?'alt':'cut',d,label(d)+(t?' · '+days(d,cut)+' días':''),'outline')).join('')}</div></section>`
}
const pp=v=>number(v,2)+' pp'
function kpi(name,value,desc,k,delta,fmt,ring){
 const income=k==='Banknote',pairForIncome=income?context():null
 return `<article class="card kpi ${ring!=null?'hero':''}"><div class="flex"><b>${name}</b>${icon(k)}</div><div class="value">${value}</div>${ring!=null?`<div class="ring" style="--percent:${ring}%"></div>`:''}<div class="sub">${desc}</div><div class="delta">${pairForIncome?.p?button('why','',(delta==null?'No comparable':sign(delta,cash))+((pairForIncome.p.missing||pairForIncome.t.missing)?' · parcial':'')+icon('ArrowRight'),'text'):delta==null?'Sin comparación':pill((delta>0?icon('ArrowUpRight'):delta<0?icon('ArrowDownRight'):'')+sign(delta,fmt),delta<0?'red':'green')+' vs. '+label(prev())}</div></article>`
}
function sales(t,p,rows,old,signals){
 const a=t.missing?' · parcial':'',cmp=(k)=>diff(t[k],p?.[k])
 return `<div class="grid">
 ${kpi('Ocupación firme',pct(t.occ),number(t.firm)+' noches vendidas','BedDouble',cmp('occ'),pp,t.occ)}
 ${kpi('Ingresos'+a,cash(t.amount),'Alojamiento comprometido','Banknote',cmp('amount'),cash)}
 ${kpi('ADR',cash(t.adr,2),'Por noche valorada · '+number(t.rated),'CircleDollarSign',cmp('adr'),cash)}
 ${kpi('RevPAR'+a,cash(t.rev,2),'Por noche vendible','ChartPie',cmp('rev'),cash)}
 </div>
 ${p?button('why','',tiny('ArrowRight','¿Por qué cambió el ingreso?')+' · '+sign(cmp('amount'),cash)+((p.missing||t.missing)?' · parcial':''),'whyLink'):''}
 ${qualityPanel(t,p)}
 <article class="card stock"><div class="flex"><h3>Capacidad vendible <strong>${number(t.cap)}</strong> <small>habitación-noche</small></h3><b>${number(t.free)} libres</b></div>
 <div class="bar">${['firm','prov','pending','free'].map((f,i)=>`<i class="s${i}" style="width:${ratio(t[f],t.cap,100)||0}%"></i>`).join('')}</div>
 <div class="legend">${['Firmes','Provisionales','Sin clasificar · reserved','Libres'].map((v,i)=>`<span><i class="s${i}"></i>${v} <b>${number(t[['firm','prov','pending','free'][i]])}</b></span>`).join('')}<span class="end">${number(t.physical-t.cap)} bloqueadas fuera de capacidad</span></div></article>
 <div class="split"><article class="card plot"><div class="flex"><h2>Ocupación diaria</h2>${pill('Solo firmes','green')}</div>${chart(rows,p?old:[])}<small>Seleccioná una fecha para ver su composición.</small></article>
 <article class="card side"><div class="flex"><h2>Para revisar</h2>${button('tab',2,'Ver todas '+icon('ArrowRight'),'text')}</div>${signals.slice(0,3).map(s=>signalRow(s)).join('')||empty()}<small>Prioridad y umbrales ilustrativos</small></article></div>
 ${table(rows)}`
}
function chart(rows,old=[],pace=false){
 const vals=rows.map(r=>pace?r.firm:r.occ),others=old.map(r=>r.occ)
 const low=pace?Math.max(0,Math.min(...vals.filter(x=>x!=null))-10):0
 const high=pace?Math.max(...vals.filter(v=>v!=null))+10:100,w=760,h=210
 const x=i=>49+(w-68)*(rows.length===1?.5:i/(rows.length-1)),y=v=>12+(high-v)/(high-low)*(h-30)
 function line(arr,fill){
  let out='',s='',a
  for(let i=0;i<=arr.length;i++){
   if(arr[i]==null){
    if(s)out+=(fill?`<path d="${s} L${x(i-1)} ${y(low)} H${x(a)} Z" fill="url(#area)"/>`:'')+`<path d="${s}" fill="none" stroke="${fill?'#008677':'#8296b2'}" stroke-width="${fill?3:2}" stroke-dasharray="${fill?'none':'6 5'}" stroke-linejoin="round"/>`
    s=''
   }else{if(!s)a=i;s+=(s?' L':'M')+x(i)+' '+y(arr[i])}
  }
  return out
 }
 const step=Math.ceil(rows.length/(rows.length>365?5:8))
 return `<div class="legend"><span><i class="s0"></i>${pace?'Noches firmes por corte':label(cut)}</span>${old.length?'<span><em></em>'+label(prev())+'</span>':''}${pace?'<span>Interrupción = sin dato</span>':''}</div>
 ${!pace&&rows.length>30?'<label class="pick">Ir a la noche<select id="pickDay"><option disabled selected>Elegí fecha</option>'+rows.map(r=>option(r.date,label(r.date),'')).join('')+'</select></label>':''}
 <svg class="graph"  viewBox="0 0 760 232"><defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#19bfa0" stop-opacity=".25"/><stop offset="1" stop-color="#19bfa0" stop-opacity=".01"/></linearGradient></defs>
 ${[0,1,2,3,4].map(i=>{let v=low+(high-low)*i/4;return `<text x="39" text-anchor="end" y="${y(v)+4}">${number(v)}${pace?'':'%'}</text><path d="M49 ${y(v)}H741" stroke="#e3ebef" stroke-dasharray="4 4"/>`}).join('')}
 ${line(others,false)}${line(vals,true)}
 ${rows.map((r,i)=>`<g data-a="${pace?'cut':'day'}" data-v="${r.date}">${! (i%step)?`<text text-anchor="middle" x="${x(i)}" y="220">${label(r.date,rows.length>365?'short':'tiny')}</text>`:''}
 ${vals[i]!=null&&rows.length<=90?`<circle cx="${x(i)}" cy="${y(vals[i])}" r="4" stroke="white" stroke-width="1.6" fill="#008677"/>`:''}
 <rect x="${x(i)-345/rows.length}" width="${690/rows.length+1}" y="0" height="196" fill="transparent"><title>${label(r.date)} · ${vals[i]==null?'Sin dato':pace?vals[i]+' noches':pct(vals[i])}</title></rect></g>`).join('')}</svg>`
}
function table(rows,old){
 const list=rows.slice(page*10,page*10+10)
 return `<article class="card table"><div class="flex"><h2>Detalle por noche</h2><div class="actions">${page?button('page',page-1,icon('ChevronLeft'),'outline'):''}${page+1} / ${Math.ceil(rows.length/10)}${rows.length>10*(page+1)?button('page',page+1,icon('ChevronRight'),'outline'):''}</div></div>
 <div class="scroll"><table><thead><tr><th>Estadía</th><th>Ocup.</th><th>Firmes</th>${old?'<th>Pickup</th>':''}<th>Vendibles</th><th>Libres</th><th>Ingresos ARS</th><th>ADR</th><th>Cobertura</th></tr></thead>
 <tbody>${list.map((r,i)=>`<tr data-a="day" data-v="${r.date}"><td>${button('day',r.date,label(r.date),'text')}</td><td>${pct(r.occ)}</td><td>${r.firm}</td>${old?'<td>'+sign(r.firm-old[i+10*page].firm)+'</td>':''}<td>${r.cap}</td><td>${r.free}</td><td>${cash(r.amount)}${!r.cap?' · cierre':r.missing?' · parcial':old?.[i+10*page]?.missing?' · anterior parcial':''}</td><td>${cash(r.adr)}</td><td>${pct(r.coverage)}</td></tr>`).join('')}</tbody></table></div><small>Tocá una fila para revisar la noche.</small></article>`
}
function evolution(t,p,rows,old,events){
 const all=span(data.start,days(data.start,cut)+1).map(date=>({date,...sum(series(date))}))
 const delta=k=>diff(t[k],p?.[k]),part=t.missing||p?.missing?' · parcial':''
 const prices=events.filter(e=>e[2]==='tarifa')
 return `<div class="flex line"><h2>${p?label(prev())+' → '+label(cut)+' · '+days(prev(),cut)+' días entre cortes':'Seleccioná dos cortes completos'}</h2><small>Mismas fechas de estadía · Firmes</small></div>
 ${p?`<div class="grid">${[['firm','Pickup de noches',number],['amount','Variación registrada'+part,cash],['adr','Variación del ADR',cash],['occ','Cambio de ocupación',pct]].map(([k,name,fn])=>`<article class="card kpi"><b>${name}</b><div class="value">${sign(delta(k),k==='occ'?pp:fn)}</div><small>${fn(p[k])} → ${fn(t[k])}</small></article>`).join('')}</div>`:''}
 ${why(t,p)}
 <div class="flex lab">${button('samples','','Casos de prueba · Tarifa de $100.000 y otros', 'outline')}<small>Ejemplos separados del hotel</small></div>
 ${qualityPanel(t,p)}
 <div class="split"><article class="card plot"><h2>Ritmo de reservas</h2>${chart(all,[],true)}<small>Cada punto representa un corte. Tocá uno para consultarlo. Los huecos quedan abiertos.</small></article>
 <article class="card side"><h2>Registro por noche</h2>${p?['alta','anulación','entra por fecha','sale por fecha','traslado'].map((k,i)=>pair(['Altas','Anulaciones','Ingresan por cambio de fecha','Salen por cambio de fecha','Traslados · sin efecto neto'][i],events.filter(e=>e[2]===k).length)).join('')+button('events','','Ver registro sintético '+icon('ArrowRight'),'text'):'Sin comparación'}</article></div>
 <article class="card note"><h3>¿Cambió la tarifa?</h3><p>${!p?'Falta una comparación completa.':prices.length?prices.map(e=>button('day',e[1],label(e[1])+' · '+e[3]+' · '+cash(e[4])+' → '+cash(e[5]),'text')).join('')+' · Misma reserva, noche, habitación y condiciones.':'Sin cambios tarifarios documentados sobre elementos idénticos.'}</p>El ADR también cambia por la mezcla de fechas, categorías y reservas. El pickup es neto. No identifica movimientos intradiarios invisibles. Si cambia la cobertura, el importe también refleja ese cambio.</article>
 ${table(rows,p?old:null)}`
}
const empty=()=>'<p>Sin señales en las reglas evaluadas. Revisá la cobertura indicada.</p>'
function signalRow(s,full=false){
 const [title,ic,c,action]=rules[s.type]
 return button('day',s.date,`<span class="disc ${c}">${icon(ic)}</span><span class="reason"><b>${title}</b><small>${label(s.date)} · ${s.value}</small>${full?'<span>'+s.why+'</span><strong>'+action+'</strong>':''}</span>${icon('ChevronRight')}`,full?'signal full':'signal')
}
function alerts(signals){
 const selected=signals.filter(s=>filter==='Todas'||rules[s.type][0]===filter)
 return `<div class="actions tabs">${['Todas',...rules.map(r=>r[0])].map(f=>button('filter',f,f,f===filter?'solid':'outline')).join('')}</div>
 <article class="card note"><h2>${selected.length} señales · Prioridad ilustrativa</h2><p>Orden por relevancia estimada. Los umbrales son de demostración. Solo se comparan noches firmes con cobertura en ambos cortes para cambios entre fechas.</p>${selected.map(s=>signalRow(s,true)).join('')||empty()}</article>`
}
function pair(k,v){return '<div class="pair"><span>'+k+'</span><b>'+v+'</b></div>'}
function show(title,html){
 modal.innerHTML=`<div class="flex modalhead"><div><div class="eyebrow">DATOS SIMULADOS</div><h2>${title}</h2></div>${button('close','',icon('X'),'outline')}</div><div class="inside">${html}</div>`
 if(!modal.open)modal.showModal()
 modal.querySelector('button').focus()
 modal.scrollTop=0
}
function eventRows(events){
 return events.map(([at,d,type,id,m,n])=>`<div class="entry"><b>${label(at,'tiny')} · ${type}</b><small>Estadía ${label(d)} · ID ${id} ${n?cash(m)+' → '+cash(n):m||''}</small></div>`).join('')||'<p>Sin movimientos registrados.</p>'
}
function detail(d){
 const {prior,signals,events,p}=context(),r=series(cut,d,d)[0],q=series(prior,d,d)[0]
 const affected=signals.filter(s=>s.date===d)
 show(label(d,'long'),`<div class="eyebrow">CORTE ${label(cut)}</div>
 ${affected.map(s=>`<div class="notice ${rules[s.type][2]}"><b>${rules[s.type][0]} · Regla ilustrativa</b><p>${s.why}</p>${rules[s.type][3]}</div>`).join('')}
 <h3>Inventario y reservas</h3>
 ${pair('Físicas − bloqueadas = vendibles',r.physical+' − '+(r.physical-r.cap)+' = '+r.cap)}
 ${pair('Firmes vendidas',r.firm)}${pair('Provisionales',r.prov)}${pair('Sin clasificar · reserved',r.pending)}${pair('Todavía libres',r.free)}
 ${pair('Ocupación firme',pct(r.occ))}
 ${!p||q.absent?'Sin corte comparable':pair('Firmes al '+label(prior)+' · '+days(prior,cut)+' días',q.firm+' → '+r.firm+' ('+sign(r.firm-q.firm)+')')}
 <h3>Ingresos de firmes · ARS</h3>
 ${p?pair('Anterior · '+mark(q),cash(q.amount)):''}
 ${pair('Con tarifa conocida · '+(r.rated-r.estimate),cash(r.amount==null?null:r.amount-r.estimatedAmount))}
 ${pair('Estimadas · '+r.estimate,cash(r.amount==null?null:r.estimatedAmount))}${pair('Sin tarifa',r.missing)}${pair('Cortesías / descuento total',r.gift+' / '+r.zero)}
 ${pair('Cobertura valorada · '+r.rated+' de '+r.firm,pct(r.coverage))}
 ${pair('Cobertura conocida',pct(ratio(r.rated-r.estimate,r.firm,100)))}
 ${pair('Alojamiento'+(r.missing?' parcial':''),cash(r.amount))}
 ${pair('ADR / RevPAR'+(r.missing?' parcial':''),cash(r.adr,2)+' / '+cash(r.rev,2))}
 <p>${r.firm&&!r.rated?'Todas las tarifas son desconocidas.':r.cap?'Las estimaciones se incluyen si existen. Las tarifas ausentes quedan fuera del ADR.':'Sin inventario vendible. Los ratios sin denominador no están definidos.'}</p>
 <h3>Origen de las firmes</h3>
 ${pair('Directo / OTA / Agencia · De grupo (incluidas)',[r.direct,r.ota,r.agency,r.group].join(' / '))}
 ${!p||q.absent?'':'<h3>Registro entre cortes</h3>'+eventRows(events.filter(e=>e[1]===d))}
 <details><summary>Ver reservas y prestaciones</summary>${data.source.filter(n=>n.date===d&&n.since<=cut&&(!n.until||n.until>cut)).map(n=>'<div class="state">'+n.unit+'<br>'+state(n)+'</div>').join('')}</details>
 ${button('single',d,'Analizar solo esta noche','solid')}`)
}
function period(){
 const min=add(cut,1),max=add(cut,400)
 const months=span(min,400).filter(d=>d.endsWith('-01')&&add(d,32).slice(0,7)+'-01'<=add(max,1))
 show('Período de estadía',`<p>Desde el día siguiente al corte del ${label(cut)}. El último día elegido también cuenta como noche.</p>
 ${button('reset','','Restablecer ejemplo de febrero','text')}<h3>Próximos días</h3><div class="actions">${[7,15,30,60,90,400].map(n=>button('quick',n,n+' días','outline')).join('')}</div>
 <h3>Mes calendario</h3><div class="actions"><select id="month">${months.map(d=>option(d,label(d,'month'),from)).join('')}</select>${button('month','','Elegir mes','outline')}</div>
 <h3>Rango personalizado</h3><form><label>Desde<input required type="date" id="from" min="${min}" max="${max}" value="${from}"></label><label>Hasta<input required type="date" id="to" min="${min}" max="${max}" value="${to}"></label><p id="error"></p><button class="solid">Aplicar rango</button></form>`)
}
function help(){
 show('Cómo se calcula',`<p>Demostración ficticia · Hotel del Faro. Cortes a las 06:00 de Argentina. Cambiar la observación conserva exactamente las noches elegidas.</p>
 <h3>Qué cuenta como venta</h3><p>Clasificación ilustrativa. Solo las confirmadas son firmes en este ejemplo. Las tentativas son provisionales. El significado de <b>reserved</b> sigue pendiente. Las tres ocupan inventario.</p>
 <p>Vendibles = físicas menos bloqueadas por día. Libres = vendibles menos las tres clases. Cada reserva de grupo cuenta una sola vez. Ocupación = firmes / vendibles.</p>
 <h3>Importes en ARS</h3><p>Valores con IVA y descuentos aplicados, antes de comisiones. Sin extras ni cobros. Ingresos = suma de noches firmes valoradas. Incluye estimaciones de importes históricos de grupo prorrateados. Los ceros por descuento y las cortesías documentadas se cuentan como valorados.</p>
 <p>ADR = ingresos / noches firmes valoradas. RevPAR = ingresos / vendibles. Cobertura = valoradas / firmes. Sin denominador se muestra —. Los ratios se calculan sobre totales y se redondean al mostrar.</p>
 <h3>Comparar y actuar</h3><p>Pickup = corte elegido menos corte anterior para las mismas noches. Las variaciones de ocupación son puntos porcentuales. Las señales se ordenan por una regla ilustrativa de severidad. No se aplican cambios al hotel.</p>`)
}
function range(a,b){
 previousSales=null
 from=a;to=b;page=0;filter='Todas';modal.close();render();window.scrollTo(0,0)
}
document.addEventListener('submit',e=>{
 e.preventDefault()
 const a=$('#from').value,b=$('#to').value
 if(a>b){$('#error').textContent='La última noche debe ser igual o posterior a la primera.';return}
 range(a,b)
})
document.addEventListener('change',e=>{
 if(e.target.id==='sample')samples(+e.target.value)
 if(e.target.id==='pickDay')detail(e.target.value)
 if(e.target.id==='cut')selectCut(e.target.value)
 if(e.target.id==='back'){previousSales=null;const v=e.target.value;back=v.includes('-')?v:+v;page=0;render()}
})
function selectCut(v){
 previousSales=null
 cut=v
 if(typeof back==='string'&&back>=cut)back=NaN
 page=0;render()
}
let previousSales=null
modal.addEventListener('cancel',e=>{if(returnView){e.preventDefault();restoreExplanation()}})
document.addEventListener('click',e=>{
 if(e.target===modal&&e.clientX<modal.getBoundingClientRect().left){if(returnView)return restoreExplanation();modal.close()}
 const el=e.target.closest('[data-a]')
 if(!el)return
 const {a,v}=el.dataset
 switch(a){
 case 'why':{
  previousSales={tab,page,filter,scroll:window.scrollY}
  tab=1;render()
  const panel=$('#why');panel.open=true
  panel.querySelector('summary').focus();panel.scrollIntoView()
  return
 }
 case 'salesReturn':{
  const old=previousSales;previousSales=null;tab=old.tab;page=old.page;filter=old.filter;render()
  $('[data-a="why"]')?.focus({preventScroll:true});window.scrollTo(0,old.scroll);return
 }
 case 'samples':return samples()
 case 'cause':return onCause(v)
 case 'backWhy':return restoreExplanation()
 case 'day':return detail(v)
 case 'close':if(returnView)return restoreExplanation();return modal.close()
 case 'period':return period()
 case 'help':return help()
 case 'events':return show('Registro sintético',eventRows(context().events))
 case 'cut':return selectCut(v)
 case 'quick':return range(add(cut,1),add(cut,+v))
 case 'month':{const first=$('#month').value;return range(first,add(add(first,32).slice(0,7)+'-01',-1))}
 case 'single':tab=0;return range(v,v)
 case 'reset':cut=data.end;back=7;tab=3;return range('2027-02-01','2027-02-28')
 case 'tab':if(+v===4&&tab!==4)remember();previousSales=null;tab=+v;window.scrollTo(0,0);break
 case 'filter':filter=v;break
 case 'alt':back=v;break
 case 'page':page=+v;break
 default:return
 }
 render()
})
