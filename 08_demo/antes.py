import runpy,tempfile,copy
from pathlib import Path
a=runpy.run_path('previo/A2/historia.py')
ev=a['events']('Faro')
x=copy.deepcopy(ev[0]);x.update(id='R2-1',linea='R2');x['despues']['cuarto']='Q4'
print('Duplicado',next(t for t in a['photo']('Faro',ev+[x],27)['dias'] if t[0]=='2027-02-01'))
with tempfile.TemporaryDirectory() as td:
 root=Path(td);dst=root/'dest';dst.mkdir();m={'Faro':a['capture'](root,'Faro')};p=a['hashof'](a['raw'](m))
 def go():return a['recover'](root,dst,'Faro',m,p)
 def bad(path,r):
  if path.name=='30.json':raise OSError('fallo 30')
  a['save'](path,r)
 g=a['recover'].__globals__;g['save']=bad
 try:go()
 except OSError as e:print(e,sorted(f.name for f in (dst/'Faro').iterdir()))
 u=a['Acceso']();k=('Faro','S2','directorF');u.allow(*k,approved=True)
 print('Lectura parcial',u.read(dst,*k,28)['observada'])
 g['save']=a['save'];go();print('Reintento',len(list((dst/'Faro').iterdir())))
 dst=root/'conflict';(dst/'Faro').mkdir(parents=True);(dst/'Faro/31.json').write_text('{}')
 try:go()
 except ValueError as e:print(e,sorted(f.name for f in (dst/'Faro').iterdir()))
