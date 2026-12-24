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
  def body():return p.locator('body').inner_text()
  click('simulate');p.locator('[data-panel=blocks] summary').click()
  fill('stop',50);fill('n',171);fill('price','189.853,80');calc()
  print(w,p.locator('#resultado').inner_text()[:340],flush=True)
  assert '189.853,81' in body()
  fill('n','-1');calc();assert p.locator('#err').inner_text()
  click('clear');assert p.evaluate('current().n===0 && current().stop===0')
  click('return');assert p.evaluate('context().t.amount===12753500000 && tab===3')
  p.select_option('#back','2026-12-17');assert '14 días' in body()
  p.select_option('#back','2026-12-18');assert not p.evaluate('context().p')
  click('period');p.locator('dialog [data-a=reset]').click()
  for n in [1,7,15,30]:
   p.select_option('#back',str(n));assert p.evaluate('context().p!==null')
  p.select_option('#back','7')
  for n in [7,15,30,60,90,400]:
   click('period');click('quick',n);assert p.evaluate('context().rows.length')==n
  assert '393' in body() and not p.evaluate('context().p')
  click('period');p.locator('dialog [data-a=reset]').click();click('simulate');click('mode','group')
  assert 'Cupo insuficiente' in body() and '2 libres' in body()
  p.uncheck('#gsame');p.locator('#groupForm button').click()
  assert '6' in body()
  assert not errs and not req,(errs,req)
  print('OK',w,flush=True)
  p.close()
 b.close()
