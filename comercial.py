from playwright.sync_api import sync_playwright
from pathlib import Path
import sys
root=Path.cwd()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'])
 for w,h in [(1440,1000),(1024,768),(768,1024),(390,844)]:
  p=b.new_page(viewport=dict(width=w,height=h),has_touch=w!=1440,offline=True)
  p.set_default_timeout(6000)
  errs=[];req=[]
  p.on('pageerror',lambda e:errs.append(str(e)));p.on('request',lambda r:req.append(r.url))
  p.set_content((root/'Xenia_Executive_2G_3.html').read_text())
  def shot(name):
   p.evaluate('window.scrollTo(0,0)');p.wait_for_timeout(120)
   print(w,name,p.evaluate('document.documentElement.scrollWidth'),errs,flush=True)
   p.screenshot(path='capturas/'+str(w)+'-'+name+'.png',full_page=True)
   assert p.evaluate('document.documentElement.scrollWidth')<=w
  def click(a,v=None):
   p.locator('[data-a="'+a+'"]'+('' if v==None else '[data-v="'+str(v)+'"]')).first.tap() if w!=1440 else p.locator('[data-a="'+a+'"]'+('' if v==None else '[data-v="'+str(v)+'"]')).first.click()
  def fill(k,v):p.locator('#f-'+k).fill(str(v))
  def calc():p.locator('#inputs button[type=submit]').click()
  def body():return p.locator('body').inner_text()
  if w==1440:
   click('period');p.fill('#to','2027-02-01');p.click('dialog form button')
   assert 'sin presupuesto aplicable' in body().lower() and '14.195.909' not in body()
   click('reset')
   click('simulate');click('mode','if');fill('convert',1);calc();assert 'pactado' in body()
   p.click('#undoDraft');click('return')
  shot('Hoy');click('simulate');fill('n',220);click('brief');assert not p.locator('dialog').is_visible()
  calc();assert '160.095.000' in body();shot('ventas')
  click('mode','if');fill('drop',1);fill('lost','115.263.000');calc();assert 'Baja imposible' in body()
  p.locator('.picker summary').click();p.locator('#pick input').first.check();calc();assert 'verificado en 1' in body()
  click('clear');click('mode','meta')
  for k in ['onG','onA','onO']:p.uncheck('#f-'+k)
  calc();click('brief');assert 'Sin metas activas' in p.locator('dialog').inner_text() and 'Cumple en papel' not in body()
  click('close');p.check('#f-onO');fill('o',65);calc();assert 'Cumple ocupación 65%' in body()
  click('mode','compare');click('sense');click('close');click('mode','group');assert 'Sin venta parcial viable' in body()
  click('return');click('period');click('quick',400);assert '393' in body() and 'sin presupuesto aplicable' in body().lower()
  click('period');p.locator('dialog [data-a=reset]').click();click('brief');click('close')
  if w==1440:p.pdf(path='capturas/Comercial.pdf',format='A4',print_background=True)
  print('FINAL',w,req,errs,flush=True);assert not errs and not req
  p.close()
 b.close()
