import sys,tempfile,copy
from pathlib import Path
sys.path.insert(0,sys.argv[1])
import historia as a,ejemplo as e
from unittest.mock import patch
errors=[]
def expect(id,run,reason):
 try:
  result=run()
 except ValueError as ex:
  if reason in str(ex):print(id,'OK',ex);return
  result='rechazo inesperado '+str(ex)
 print(id,'FALLA',result);errors.append(id)
H='Faro';K=(H,'S2','directorF')
with tempfile.TemporaryDirectory() as d:
 root=Path(d);r=a.Reader();r.allow(K,True)
 def setup(z):
  if hasattr(a,'enroll'):a.enroll(z,'S2',e.meta(H)['ambito'],root/'confianza')
 def probe(name,edit,reason):
  def run():
   src=root/name;dst=root/(name+'dst');setup(dst)
   ev=e.events(H);cal=e.cuts();edit(ev,cal)
   pin=e.issue(src,H,ev,2,cal);a.recover(src,dst,H,pin)
   _,records=r.read(dst,K)
   return [(n,rec['dias'][0]['fisicas'],next(v for v in rec['dias'] if v['fecha']=='2027-02-01')['neto'],next(v for v in rec['dias'] if v['fecha']=='2027-02-01')['vendibles']) for n,rec in records.items() if rec['observada']]
  expect(name,run,reason)
 def first(fn):
  def edit(ev,c):
   del ev[1:];fn(ev[0])
  return edit
 probe('H1-venta',first(lambda x:x['despues'].update(fecha='20270201')),'fecha no canónica')
 def block(ev,c):
  ev[:]=ev[1:2];ev[0]['despues'].update(desde='20270201',finExclusivo='20270204')
 probe('H1-bloqueo',block,'fecha no canónica')
 def mixed(ev,c):
  ev[3]['despues']['fecha']='20270201';ev[:]=ev[:4]
 probe('H1-mixta',mixed,'fecha no canónica')
 def offset(ev,c):
  c['otro.json']=dict(c['28.json'],programada='2026-12-28T09:00:00+00:00',observada=e.clock(28,13),conocimiento=e.clock(28,13),desconectada=e.clock(28,13,2))
 probe('H3',offset,'revisión duplicada')
 probe('H4-baja',first(lambda x:x.update(operacion='anular')),'transición')
 probe('H4-origen',first(lambda x:x['despues'].update(origen=' \u2003')),'procedencia')
 probe('H4-moneda',first(lambda x:x['despues'].update(moneda='USD')),'campos')
 probe('H4-hueco',lambda ev,c:c['28.json'].update(estado='faltante'),'hueco')
 probe('H5',lambda ev,c:c.update({'r3.json':dict(c['revision.json'],revision=3,conocimiento=e.clock(28,7))}),'retrocede')
 one=root/'one';two=root/'two';short=root/'short'
 ev=e.events(H);p=e.issue(one,H,ev);q=e.issue(two,H,ev,2)
 t=e.issue(short,H,[x for x in ev if x['linea']!='X'],3)
 for label,value,src,pin in [('perdida',None,short,t),('retroceso',None,one,p),('vieja',p,one,p),('corrupta','!',two,q)]:
  z=root/label;setup(z);a.recover(one,z,H,p);a.recover(two,z,H,q)
  path=z/H/'activa'
  if value is None:path.unlink()
  else:path.write_text(value)
  expect('H2-'+label,lambda:a.recover(src,z,H,pin),'continuidad')
  expect('H2-lectura-'+label,lambda:r.read(z,K)[0],'continuidad')
 src=root/'otro';dst=root/'nuevo';setup(dst)
 other=e.meta(H);other['ambito']['instalacion']='OTRA'
 with patch.object(e,'meta',lambda h:other):
  alt=e.issue(src,H,e.events(H))
 def wrong():
  a.recover(src,dst,H,alt)
  return r.read(dst,K)[0]
 expect('H6',wrong,'origen')
 if errors:raise SystemExit('Fallaron '+str(len(errors)))
 if hasattr(a,'enroll'):
  mig=root/'migracion';a.enroll(mig,'S2',other['ambito'],root/'confianza')
  a.recover(src,mig,H,alt);a.ok(r.read(mig,K)[0]==alt,'migración')
  expect('H6-default',lambda:a.recover(one,root/'sin',H,p),'autorización')
  wrongkey=(H,'S3','directorF');r.allow(wrongkey,True)
  expect('H6-destino',lambda:r.read(mig,wrongkey),'destino')
  print('OK migración explícita')

