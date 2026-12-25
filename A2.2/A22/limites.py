import tempfile,json,copy
from pathlib import Path
import historia as a
import ejemplo as e
def deny(fn,fragment):
 try:fn()
 except (ValueError,OSError) as err:
  a.ok(fragment in str(err),str(err));print('Rechazo',fragment);return
 raise RuntimeError(fragment)
H='Faro';key=(H,'S2','directorF');scope=e.meta(H)['ambito']
def verify(rec,amount):
 line=next(d for d in rec['dias'] if d['fecha']=='2027-02-01')
 a.ok(line['neto']==amount,'importe incorrecto')
def interrupt(n):
 def fail(at):
  if n==at:raise OSError('interrumpido')
 return fail
with tempfile.TemporaryDirectory() as d:
 root=Path(d);src=root/'fuente';dst=root/'destino';auth=root/'autoridad';ev=e.events(H)
 one=e.issue(src,H,ev);two=e.issue(root/'dos',H,ev,2)
 a.enroll(dst,'S2',scope,auth)
 r=a.Reader();r.allow(key,True)
 a.recover(src,dst,H,one)
 token=r.remember(dst,key,'28.json')
 deny(lambda:a.recover(root/'dos',dst,H,two,interrupt('activar')),'interrumpido')
 active=dst/H/'activa'
 active.write_text(two)
 deny(lambda:r.read(dst,key),'continuidad')
 deny(lambda:a.recover(root/'dos',dst,H,two),'continuidad')
 a.restore_verified(src,dst,H)
 a.ok(r.read(dst,key)[0]==one,'no promover preparada')
 a.recover(root/'dos',dst,H,two)
 active.unlink()
 deny(lambda:a.enroll(dst,'S2',scope,auth),'continuidad')
 deny(lambda:a.restore_verified(src,dst,H),'índice alterado')
 a.restore_verified(root/'dos',dst,H)
 (dst/H/two/'indice.json').unlink()
 deny(lambda:r.read(dst,key),'indice.json')
 a.restore_verified(root/'dos',dst,H)
 a._bindings.clear();deny(lambda:r.read(dst,key),'autorización')
 a.reconnect(dst,'S2',scope,auth)
 verify(r.read(dst,key,token),10000000)
 records=r.read(dst,key)[1]
 t='2026-12-28T09:00:00Z'
 verify(a.by_time(records,t,revision=1),10000000)
 verify(a.by_time(records,t,revision=2),12000000)
 verify(a.by_time(records,t,at=e.clock(28,7)),10000000)
 verify(a.by_time(records,t,at=e.clock(31)),12000000)
 deny(lambda:a.by_time(records,t,at=e.clock(27)),'sin revisión')
 deny(lambda:a.by_time(records,e.clock(29),revision=1),'sin revisión')
 print('Rescate desde copia verificada, decisiones y consultas por reloj y revisión OK')
 c=e.cuts(True);c['r3.json']=dict(c['revision.json'],revision=3)
 c['otro.json']=dict(c['28.json'],programada=e.clock(28,13),observada=e.clock(28,13),desconectada=e.clock(28,13,2),conocimiento=e.clock(28,13))
 c3=e.issue(root/'tres',H,ev,3,c)
 a.recover(root/'tres',dst,H,c3)
 rr=r.read(dst,key)[1]
 verify(rr['otro.json'],22000000);verify(a.by_time(rr,t,revision=3),12000000)
 verify(r.read(dst,key,token),10000000)
 print('Dos instantes distintos y revisión con conocimiento igual OK')
 for name,mut,err in [
 ('fechaMixta',lambda v:v[2]['despues'].update(finExclusivo='20270203'),'no canónica'),
 ('bloqueoMixto',lambda v:v[1]['despues'].update(desde='20270201'),'no canónica'),
 ('antesCompacto',lambda v:v[3]['antes'].update(fecha='20270201'),'cadena'),
 ('trasladoFalso',lambda v:v[3].update(operacion='traslado'),'transición'),
 ('hueco',lambda v:v[0]['despues'].update(origen='\u00a0'),'procedencia'),
 ('campo',lambda v:v[0]['despues'].update(currency='USD'),'campos')]:
  v=json.loads(a.enc(ev));mut(v)
  deny(lambda:e.issue(root/name,H,v),err)
 # Entre dos reemplazos no hay decisión automática.
 z=root/'interrumpido';a.enroll(z,'S2',scope,auth)
 deny(lambda:a.recover(src,z,H,one,interrupt('entre referencias')),'interrumpido')
 deny(lambda:r.read(z,key),'continuidad')
 deny(lambda:a.recover(src,z,H,one),'continuidad')
 deny(lambda:a.restore_verified(src,z,H),'continuidad')
 # Alcance pendiente: sin calendario o autoridad compartida, no inferir.
 ca=e.cuts();del ca['27.json']
 truncated=e.issue(root/'sinCalendario',H,ev,cal=ca)
 a.check(root/'sinCalendario'/H,truncated,H)
 print('Límite observado: sin calendario confiable, falta inicial de 27 no detectada')
 r2=a.Reader();r2.allow(key,True);r.revoke(key)
 deny(lambda:r.read(dst,key),'autorización')
 a.ok(r2.read(dst,key)[0]==c3,'autoridad de ensayo')
 print('Límite observado: segunda instancia independiente conserva permiso local')
 print('OK límites y recuperación')
 # Ningún lector puede usar otro origen colocado bajo un permiso legítimo.
 import shutil
 from unittest.mock import patch
 wrong=e.meta(H);wrong['ambito']['instalacion']='AJENA'
 other=root/'externo'
 with patch.object(e,'meta',lambda _:wrong):
  foreign=e.issue(other,H,e.events(H))
 confirm=root/'control';a.enroll(confirm,'S2',scope,auth)
 deny(lambda:a.recover(other,confirm,H,foreign),'origen')
 # Se prueba también la última barrera aun forzando el selector en memoria.
 shutil.copytree(other/H,confirm/H/foreign)
 with patch.object(a,'pointer',return_value=foreign):
  deny(lambda:r2.read(confirm,key),'origen')
 print('OK control de origen en restaurador y lector')
