from playwright.sync_api import sync_playwright
from pathlib import Path
import sys
root=Path.cwd()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'])
 for w,h in [(390,844)]:
  p=b.new_page(viewport=dict(width=w,height=h),has_touch=w!=1440,offline=True)
  p.set_default_timeout(3000)
  errs=[];req=[]
  p.on('pageerror',lambda e:errs.append(str(e)));p.on('request',lambda r:req.append(r.url))
  p.set_content((root/'Xenia_Executive_2F.html').read_text())
  def shot(name):
   p.evaluate('window.scrollTo(0,0)');p.wait_for_timeout(120)
   print(w,name,p.evaluate('document.documentElement.scrollWidth'),errs,flush=True)
   p.screenshot(path='capturas/'+str(w)+'-'+name+'.png',full_page=True)
   assert p.evaluate('document.documentElement.scrollWidth')<=w
  def click(a,v=None):
   p.locator('[data-a="'+a+'"]'+('' if v==None else '[data-v="'+str(v)+'"]')).first.click()
  def fill(k,v):p.locator('#f-'+k).fill(str(v))
  def calc():p.locator('#inputs button[type=submit]').click()
  def snap(name,selector):
   t=p.locator(selector).first;t.scroll_into_view_if_needed();p.wait_for_timeout(150)
   t.screenshot(path='capturas/'+name+'.png')
  click('samples');snap('tarifa','dialog');assert '100.000' in p.locator('dialog').inner_text()
  p.keyboard.press('Escape')
  click('simulate');fill('n','220');fill('price','148.000');calc();snap('piso','#resultado')
  click('clone');p.fill('#scenarioName','Más volumen');p.click('#nameForm button')
  fill('n','290');fill('price','112.000');calc()
  assert '160.015.000' in p.locator('#resultado').inner_text()
  click('mode','compare');snap('opciones','.compareCards')
  click('mode','group');snap('pedido','.compareCards')
  click('return');assert p.evaluate('context().t.amount===12753500000')
  click('rich');snap('revision','dialog')
  print(p.locator('dialog').inner_text()[:430],errs,req)
  assert not errs and not req
  p.close()
 b.close()
