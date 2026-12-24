from playwright.sync_api import sync_playwright
from pathlib import Path
import sys
root=Path.cwd()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'])
 for w,h in [(1440,1000),(1024,768),(768,1024),(390,844)]:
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
  def txt():return p.locator('body').inner_text()
  click('simulate');click('mode','group')
  shot('grupo');assert 'Cupo insuficiente' in txt()
  click('mode','compare');click('preset');click('presetsOK');shot('comparar');click('sense');click('close')
  click('mode','meta');click('save');p.locator('#decisionForm button').click();click('review');click('close')
  click('return');click('samples');shot('regularizacion');click('close');click('rich');shot('dos');click('close')
  click('season');click('week','1');click('close')
  click('brief');click('close')
  if w==1440:p.pdf(path='04-Direccion.pdf',format='A4',print_background=True)
  assert not errs and not req,(errs,req)
  p.close()
 b.close()
