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
  p.set_content((root/'Xenia_Executive_2G_1.html').read_text())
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
  click('finance');assert '2.180.000' in body();shot('EconomiaG1')
  p.fill('#p0rate','7');p.locator('#econForm button.solid').click()
  assert '99.200' in body() and 'Incumple ADR' in body();shot('comisionG1')
  click('breakdown',0);assert '2.279.200' in p.locator('dialog').inner_text();click('close')
  click('abReset');click('return');assert p.evaluate('tab===3')
  print('ABI',w,errs,req,flush=True);assert not errs and not req
  p.close()
 b.close()
