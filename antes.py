from playwright.sync_api import sync_playwright
from pathlib import Path
import sys
root=Path.cwd()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'])
 for w,h in [(1440,1000)]:
  p=b.new_page(viewport=dict(width=w,height=h),has_touch=w!=1440,offline=True)
  p.set_default_timeout(6000)
  errs=[];req=[]
  p.on('pageerror',lambda e:errs.append(str(e)));p.on('request',lambda r:req.append(r.url))
  p.set_content((root/'originales/Xenia_Executive_2G_Demo.html').read_text())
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
  click('finance');p.fill('#p0rate','7');p.fill('#p0exits','10')
  for rigid in [True,False]:
   for i in [0,1]:p.set_checked(f'#p{i}rigid',rigid)
   p.click('#econForm button.solid')
   print('Rigidez',rigid,p.locator('.brief h2').inner_text())
  click('mode','mesa')
  print('Julio fuera del mes ofrecido', '13 jul' in body())
  for k,v in [('rate','90.000'),('cost','100.000'),('fixed','0'),('add','0')]:p.fill('#periodForm'+k,v)
  p.click('#periodForm button')
  print(p.locator('#periodForm').locator('..').inner_text()[:370])
  click('mode','eco');click('adopt',0)
  print('Después de copiar',p.evaluate('session().ab[0].x.n'),errs,req)
  p.close()
 b.close()
