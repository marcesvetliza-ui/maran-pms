from pathlib import Path
import json
from playwright.sync_api import sync_playwright
from local import url
import sys
def run(b,w,h):
 t=b.new_page(viewport=dict(width=w,height=h),has_touch=w<1200,timezone_id='America/Argentina/Buenos_Aires')
 t.set_default_timeout(3500)
 errors=[];requests=[]
 t.on('pageerror',lambda e:errors.append(str(e)))
 t.on('request',lambda r:requests.append(r.url))
 t.goto(url)
 t.context.set_offline(True)
 def click(s):
  item=t.locator(s).first
  if w<1200:item.tap()
  else:item.click()
 def act(a,v=''):
  click('[data-a="'+a+'"]'+('[data-v="'+str(v)+'"]' if v!='' else ''))
 def check(expr):
  assert t.evaluate(expr),expr
 def shot(n):
  check('document.documentElement.scrollWidth===innerWidth')
  t.wait_for_timeout(450)
  t.screenshot(path='evidencia/%s-%s.png'%(w,n),full_page=True)
 check('dates.length===36&&dates.every(d=>data.cuts[d].length===400)')
 check('dates.every(d=>series(d,add(d,1),add(d,400)).every(r=>r.firm+r.prov+r.pending+r.free===r.cap&&r.estimate<=r.rated&&r.rated+r.missing===r.firm&&r.direct+r.ota+r.agency+r.group===r.firm&&r.cap<=66))')
 check("context().signals.length===4&&context().t.occ===1208*100/1773&&context().t.adr===127535000/1204&&context().t.rev===127535000/1773")
 check("document.querySelector('.badge').innerText==='DATOS SIMULADOS'")
 shot('ventas')
 if w==1440:
  example=t.evaluate("""()=>{const {t,p,signals,events}=context();return {t,p,signals,events:events.reduce((a,e)=>({...a,[e[2]]:(a[e[2]]||0)+1}),{}),days:[6,11,14,16,20].map(i=>context().rows[i-1])}}""")
  Path('evidencia/ejemplo.json').write_text(json.dumps(example,indent=2,ensure_ascii=False))
 click('.graph g[data-v="2027-02-11"] rect')
 assert 'Sin tarifa' in t.locator('dialog').inner_text()
 act('close')
 act('page',1)
 click('tr[data-v="2027-02-11"] button')
 act('close')
 act('tab',1)
 check("""!document.querySelector('.graph').outerHTML.match(/NaN|undefined|Infinity/)&&document.querySelectorAll('.graph path[stroke-linejoin]').length===2""")
 shot('evolucion')
 for n in [1,7,15,30]:
  t.select_option('#back',str(n))
  check("days(prev(),cut)==="+str(n)+"&&context().p!=null&&from==='2027-02-01'&&to==='2027-02-28'")
  check("""()=>{const {events,t,p}=context();return events.reduce((n,e)=>n+({'alta':1,'anulación':-1,'entra por fecha':1,'sale por fecha':-1}[e[2]]||0),0)===t.firm-p.firm}""")
 t.select_option('#back','7')
 act('events')
 assert 'traslado' in t.locator('dialog').inner_text()
 act('close')
 t.select_option('#back','2026-12-18')
 check("!context().p&&!!document.querySelector('.warning')")
 shot('hueco')
 act('alt','2026-12-17')
 check("days(prev(),cut)===14")
 t.select_option('#cut','2026-12-16')
 check("!context().p&&from==='2027-02-01'&&to==='2027-02-28'")
 t.select_option('#cut','2026-12-18')
 check("!context().t")
 act('period');click('dialog [data-a="reset"]')
 act('tab',2)
 shot('senales')
 for i,d in enumerate([16,6,20,11]):
  act('filter',t.evaluate('rules[%d][0]'%i))
  assert t.locator('.signal').count()==1
  click('.signal')
  assert str(d)+' febrero' in t.locator('dialog').inner_text()
  if d==20:
   assert t.locator('dialog .entry').filter(has_text='anulación').count()==6
   t.wait_for_timeout(450)
   t.screenshot(path='evidencia/%s-detalle.png'%w)
  act('close')
 act('tab',0)
 for n in [7,15,30,60,90]:
  act('period');act('quick',n)
  check("context().rows.length==="+str(n)+"&&from==='2027-01-01'")
 act('period');t.select_option('#month','2027-02-01');act('month')
 check("from==='2027-02-01'&&to==='2027-02-28'&&context().t.gift===7&&context().t.zero===3&&context().t.missing===4")
 def custom(a,z):
  act('period');t.fill('#from',a);t.fill('#to',z);click('form button')
 custom('2027-03-24','2027-03-24')
 check("context().t.cap===0&&context().t.occ===null&&context().t.rev===null&&context().t.adr===null")
 custom('2027-01-01','2028-02-04')
 check("context().rows.length===400&&context().p===null")
 check("!document.body.innerText.match(/NaN|undefined|Infinity/)")
 assert not errors,errors
 assert requests==[url],requests
 print(w,h,'OK · 14.400 filas, totales, canales, cortes, eventos, 4 señales, 5 accesos, mes, rango, huecos, ceros, 1 solicitud local, sin errores')
 t.context.close()
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 print('Chromium',browser.version)
 standalone=browser.new_page()
 standalone.context.set_offline(True)
 standalone.set_content(Path('Executive.html').read_text())
 assert standalone.evaluate("context().t.firm===1208")
 standalone.close()
 print("HTML íntegro en memoria sin conexión OK")
 for w,h in [(1440,1000),(1024,768),(768,1024)]:run(browser,w,h)
 browser.close()
