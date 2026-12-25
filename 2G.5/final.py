from playwright.sync_api import sync_playwright
from pathlib import Path
import sys
root=Path.cwd()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'])
 for w,h in [(1440,1000),(768,1024),(1024,768),(390,844)]:
  p=b.new_page(viewport=dict(width=w,height=h),has_touch=w!=1440,offline=True)
  p.set_default_timeout(9000)
  errs=[];req=[]
  p.on('pageerror',lambda e:errs.append(str(e)));p.on('request',lambda r:req.append(r.url))
  p.set_content((root/'Xenia_Executive_2G_5.html').read_text())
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
  try:
   click('finance');assert '2.180.000' in body()
   click('rateCase');assert '99.200' in body();click('adrCase');assert 'sacrifica ADR' in body();click('adrCase');click('abReset')
   p.fill('#p0rate','7');p.fill('#p0exits','10')
   click('printAB');assert not p.locator('#shortText').count()
   def apply():p.click('#econForm button.solid')
   apply();shot('Decision')
   assert '99.200' in body() and 'Solo A es elegible' in body()
   click('printAB');assert 'Solo A es elegible' in p.locator('#shortText').input_value();click('close')
   p.pdf(path=f'capturas/Informe{w}.pdf',format='A4',print_background=True)
   click('saveBoard');assert 'Solo A es elegible' in p.locator('dialog').inner_text();click('close')
   p.select_option('#pol2','1');apply();assert 'sacrifica ADR' in body()
   p.check('#p0split');apply();click('adopt',0)
   assert 'Conservamos' in body() and p.input_value('#p0n')=='220'
   click('return');click('brief');assert 'sacrifica ADR' in p.locator('#shortText').input_value();click('close');click('finance');click('mode','meta');fill('n',5);calc();click('mode','eco');click('adopt',0)
   assert 'Conservamos' in body()
   p.uncheck('#p0known');apply();click('adopt',0);assert p.input_value('#p0n')=='5'
   click('abReset');p.fill('#p0exits','10');apply();click('adopt',0);assert p.input_value('#p0n')=='5'
   click('mode','mesa');assert '2027-07-13' not in body()
   p.fill('#lotFormflex','160');p.check('#lotFormaccept');p.click('#lotForm button')
   assert '2027-07-13' in body() and '1.144.000' in body()
   shot('Grupo')
   p.fill('#byDay','2027-07-13 | 30 | 90.000');p.click('#lotForm button');assert '694.000' in body()
   p.fill('#lotFormalt','30');p.click('#lotForm button');assert '206.000' in body()
   click('julio');assert '1.998.000' in body() and '854.000' in body()
   assert '375.200' in body();click('brief');assert '1.998.000' in p.input_value('#shortText');click('close')
   shot('Optimo');click('reportLot');assert '1.998.000' in p.input_value('#shortText');click('close')
   p.pdf(path=f'capturas/Grupo{w}.pdf',format='A4',print_background=True)
   click('saveLot');assert '1.998.000' in p.locator('dialog').inner_text();click('close')
   def verify(case,*terms):
    import fitz
    def check(t):
     for key in terms:assert key in ' '.join(t.split()),(case,key)
    check(p.locator('.negocia').inner_text());shot(case)
    click('reportLot');check(p.input_value('#shortText'));click('close')
    path=f'capturas/{case}-{w}.pdf'
    p.pdf(path=path,format='A4',print_background=True)
    with fitz.open(path) as doc:check(' '.join(x.get_text() for x in doc))
    click('saveLot');check(p.locator('dialog').inner_text());click('close')
    click('brief');check(p.input_value('#shortText'));click('close')
   p.fill('#lotFormmult','5');p.click('#lotForm button')
   verify('E2','126.000','25 → 30','10 → 15','25.200')
   click('julio');p.fill('#lotFormfee','99,99');p.click('#lotForm button')
   verify('E3','988.888.888,34','sin solución dentro del rango')
   click('julio')
   p.evaluate("window.invTest=data.inventory['2027-07-13'];delete data.inventory['2027-07-13'];render()")
   verify('E1','Verificar disponibilidad','Sin óptimo global')
   p.fill('#lotFormflex','2');p.check('#lotFormaccept');p.click('#lotForm button')
   verify('Mixta','mejor oferta comprobada','Sin óptimo global')
   p.evaluate("data.inventory['2027-07-13']=window.invTest;render()")
   click('julio');assert '1.998.000' in body()
   p.fill('#lotFormmult','0');p.click('#lotForm button');assert 'límites de 1' in body();p.click('#undoDraft');assert '1.998.000' in body()
   p.fill('#lotFormalt','30');click('reportLot');assert not p.locator('#shortText').count() and not p.locator('dialog').is_visible() and not p.locator('#paper').inner_text()
   p.click('#lotForm button');assert '774.000' in body()
   p.uncheck('#lotFormpartial');p.click('#lotForm button');assert 'todas pierden' in body();p.check('#lotFormpartial')
   p.fill('#lotFormminK','27');p.click('#lotForm button');assert 'todas pierden' in body()
   click('mode','eco');click('mode','mesa');assert 'todas pierden' in body()
   click('notes');assert '1.998.000' in p.locator('dialog').inner_text();click('close')
   for k,v in [('rate','90.000'),('cost','100.000'),('fixed','0'),('add','0')]:p.fill('#periodForm'+k,v)
   p.click('#periodForm button');assert 'Solo 0 noches' in body()
   p.fill('#budgetFormcount','1848');p.click('#budgetForm button');assert 'Inviable' in body()
   p.fill('#budgetFormcount','1450');p.click('#budgetForm button');assert '1450 /' in body()
   click('mode','eco');click('return');assert '99.200' not in body();click('brief');assert '2.180.000' not in p.locator('#shortText').input_value();click('close');p.select_option('#cut','2026-12-30');click('finance');assert p.input_value('#p0n')=='220'
   print(w,'OK',errs,req);assert not errs and not req
  except Exception:
   print(errs,req,body()[:500],body()[-200:]);raise
  p.close()
 b.close()
