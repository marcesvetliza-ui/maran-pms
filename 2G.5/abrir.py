from pathlib import Path
from playwright.sync_api import sync_playwright
url=Path('Xenia_Executive_2G_5.html').resolve().as_uri()
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--disable-background-networking','--disable-component-update','--disable-sync','--no-first-run'])
 for w,h in [(390,844),(768,1024),(1024,768),(1440,1000)]:
  p=b.new_page(viewport=dict(width=w,height=h),offline=True)
  errs=[];req=[]
  p.on('pageerror',lambda e:errs.append(str(e)));p.on('request',lambda r:req.append(r.url))
  p.goto(url)
  body=p.inner_text('body')
  if 'DATOS SIMULADOS' not in body.upper() or len(body)<400 or errs or req!=[url]:raise RuntimeError((w,len(body),errs,len(req)))
  print(w,h,'OK file:// · solo HTML local y sin errores')
  p.close()
 b.close()
