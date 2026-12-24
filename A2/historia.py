"""Laboratorio A2. Ejecutar con Python 3.10+ sin -O."""
from pathlib import Path
from datetime import date,timedelta
from tempfile import TemporaryDirectory
from hashlib import sha256
import json
if not __debug__:raise RuntimeError("No usar -O")
def raw(x):return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()
def hashof(x):return sha256(x).hexdigest()
def require(b,msg):
 if not b:raise ValueError(msg)
def clock(day,h=6,sec=0):return f'2026-12-{day:02}T{h:02}:00:{sec:02}-03:00'
def meta(h):
 return dict(ambito=dict(cliente='C'+h,hotel=h,instalacion='S'+h,dataset='LAB',epoca=1),contrato='historia/1.0+A2',regla='comercial-1',zona='America/Argentina/Buenos_Aires',moneda='ARS',unidad='centavo',simulado=True)
def events(h):
 out=[];last={}
 def add(key,op,e,k,**change):
  prev=last.get(key);rev=prev['revision']+1 if prev else 1
  nxt=dict(prev or {},revision=rev,**change)
  last[key]=nxt
  out.append(dict(**meta(h),id=key+'-'+str(rev),linea=key,operacion=op,efectivo=clock(*e),conocido=clock(*k),antes=prev,despues=nxt))
 def sale(key,t):
  add(key,'alta',t,t,reserva=key,unidad='U1',fecha='2027-02-01',canalInicial='directo',canalActual='directo',categoriaInicial='A',categoriaVendida='A',asignada='A',cuarto='Q1' if key=='R' else 'Q5',estado='confirmed',clase='firme',neto=10000000,calidad='estimado',origen='plan')
 sale('R',(26,9))
 add('B1','bloquear',(26,10),(26,10),cuarto='Q2',desde='2027-02-01',finExclusivo='2027-02-04',activo=True)
 add('B1','editar',(27,9),(27,9),finExclusivo='2027-02-03')
 add('R','regularizar',(27,11),(28,11),neto=12000000,calidad='conocido',origen='contrato')
 if h=='Faro':
  sale('X',(28,12))
  add('X','anular',(28,15),(28,15),estado='cancelled',clase='baja')
 add('B1','liberar',(28,16),(28,16),activo=False)
 add('R','traslado',(29,9),(29,9),cuarto='Q3',asignada='B')
 add('R','renegociar',(29,10),(29,10),neto=13000000,canalActual='agencia',categoriaVendida='B')
 add('R','ajuste',(29,12),(29,12),neto=12000000)
 return out
def state(h,events,asof,knowledge):
 seen={};rows={}
 for x in events:
  require(all(x[k]==v for k,v in meta(h).items()),'ámbito o versión')
  require(seen.setdefault(x['id'],x)==x,'reintento contradictorio')
 for x in sorted(seen.values(),key=lambda a:(a['efectivo'],a['linea'],a['despues']['revision'])):
  if x['efectivo']>asof or x['conocido']>knowledge:continue
  k=x['linea'];v=x['despues'];old=rows.get(k)
  require(x['antes']==old and v['revision']==(old or {}).get('revision',0)+1,'cadena incompleta')
  if 'activo' in v: require(v.get('finExclusivo','')>v['desde'] and 'finInclusivo' not in v,'conflicto de fin')
  rows[k]=v
 return rows
def photo(h,ev,d,known=None):
 obs=clock(d,6,2)
 st=state(h,ev,obs,known or obs)
 nights=[x for x in st.values() if x.get('clase')=='firme']
 blocks=[x for x in st.values() if x.get('activo')]
 table=[]
 for i in range(1,401):
  f=(date.fromisoformat(obs[:10])+timedelta(days=i)).isoformat()
  b={x['cuarto'] for x in blocks if x['desde']<=f<x['finExclusivo']}
  lines=[x for x in nights if x['fecha']==f]
  require(len(set(x['cuarto'] for x in lines)|b)==len(lines)+len(b),'solapamiento')
  table.append([f,66,66-len(b),len(lines),sum(x['neto'] for x in lines)])
 return dict(**meta(h),programada=clock(d),observada=obs,desconectada=clock(d,6,4),conocimiento=known or obs,revision=1 if not known else 2,prestaciones=nights,bloqueos=blocks,dias=table)
def save(path,content,fail=False):
 s=raw(content)
 if path.exists():
  require(path.read_bytes()==s,'cambio silencioso');return
 tmp=path.with_suffix('.part')
 tmp.write_bytes(s[:100] if fail else s)
 if not fail:tmp.replace(path)
def capture(root,h):
 root=root/h;root.mkdir()
 ev=events(h);save(root/'eventos.json',ev[::-1]+ev[:2])
 for d in range(27,32):
  path=root/f'{d}.json'
  if d==29:
   save(path,dict(**meta(h),estado='faltante',observada=None,programada=clock(d)));continue
  rec=photo(h,ev,d)
  if d==28:
   save(path,rec,True);assert not path.exists() and path.with_suffix('.part').exists()
  save(path,rec);save(path,rec)
 save(root/'revision.json',photo(h,ev,28,clock(31)))
 return {p.name:hashof(p.read_bytes()) for p in sorted(root.glob('*.json'))}
def recover(src,dst,h,manifest,pin):
 require(hashof(raw(manifest))==pin,'manifiesto alterado')
 bundle={}
 for name,digest in manifest[h].items():
  b=(src/h/name).read_bytes()
  require(hashof(b)==digest,'archivo alterado')
  bundle[name]=json.loads(b)
 ev=bundle['eventos.json']
 for d in range(27,32):
  rec=bundle[str(d)+'.json']
  require(rec['ambito']==meta(h)['ambito'],'hotel ajeno')
  if d==29:assert rec['estado']=='faltante' and rec['observada']==None;continue
  assert rec==photo(h,ev,d)
  for i,(f,physical,v,sold,cents) in enumerate(rec['dias']):
   assert f==str(date(2026,12,d)+timedelta(days=i+1))
   blocked=(d==27 and f in ['2027-02-01','2027-02-02','2027-02-03']) or (d==28 and f in ['2027-02-01','2027-02-02'])
   assert [physical,v,sold,cents]==[66,66-int(blocked),int(f=='2027-02-01'),(10000000 if d<=28 else 12000000) if f=='2027-02-01' else 0]
 assert bundle['revision.json']==photo(h,ev,28,clock(31))
 folder=dst/h;folder.mkdir(exist_ok=True)
 for name,rec in bundle.items():
  save(folder/name,rec);assert hashof((folder/name).read_bytes())==manifest[h][name]
 return bundle
def reject(msg,fn):
 try:fn()
 except ValueError as e:assert str(e)==msg;print('Rechazo esperado ·',msg);return
 raise AssertionError(msg)
class Acceso:
 """Autoridad sintética externa al archivo restaurado, solo en memoria."""
 def __init__(self):
  self.grants=set();self.revoked=set()
 def allow(self,hotel,installation,role,approved=False):
  key=(hotel,installation,role)
  require(approved and key not in self.revoked,'sin autorización')
  self.grants.add(key)
 def revoke(self,key):
  self.grants.discard(key);self.revoked.add(key)
 def read(self,root,h,installation,role,d):
  require((h,installation,role) in self.grants,'sin autorización')
  require(d in range(27,32),'sin fecha')
  rec=json.loads((root/h/f'{d}.json').read_bytes())
  require(rec['ambito']==meta(h)['ambito'],'hotel ajeno')
  return rec
def run():
 with TemporaryDirectory() as t:
  src=Path(t)/'origen';dst=Path(t)/'vacio';src.mkdir();dst.mkdir()
  m={h:capture(src,h) for h in ['Faro','Sur']};pin=hashof(raw(m))
  save(src/'manifiesto.json',m);m=json.loads((src/'manifiesto.json').read_bytes())
  assert not list(dst.iterdir())
  r={h:recover(src,dst,h,m,pin) for h in m}
  for h in r:
   assert r[h]==recover(src,dst,h,m,pin)
   print(h,'400 × 4 OK · 29/12 faltante · recuperación repetible')
  auth=Acceso();k=('Faro','S2','directorF')
  reject('sin autorización',lambda:auth.read(dst,*k,28))
  reject('sin autorización',lambda:auth.allow(*k))
  auth.allow(*k,approved=True)
  assert auth.read(dst,*k,28)==r['Faro']['28.json']
  assert auth.read(dst,*k,29)['estado']=='faltante'
  reject('sin autorización',lambda:auth.read(dst,'Sur','S2','directorF',28))
  reject('sin autorización',lambda:auth.read(dst,'Faro','S3','directorF',28))
  auth.revoke(k)
  reject('sin autorización',lambda:auth.allow(*k,approved=True))
  reject('sin autorización',lambda:auth.read(dst,*k,28))
  f=r['Faro'];ev=events('Faro')
  assert f['31.json']['dias']==r['Sur']['31.json']['dias']
  assert f['31.json']['prestaciones']==r['Sur']['31.json']['prestaciones']
  assert len(ev)-len(events('Sur'))==2
  without=[e for e in ev if e['linea']!='X']
  for d in (27,28,30,31):assert photo('Faro',without,d)==photo('Faro',ev,d)
  assert state('Faro',ev,clock(28,13),clock(28,13))['X']['clase']=='firme'
  assert 'X' not in state('Faro',without,clock(28,13),clock(28,13))

  assert f['28.json']['prestaciones'][0]['neto']==10000000 and f['revision.json']['prestaciones'][0]['neto']==12000000
  assert ev[-1]['despues']['neto']==ev[-3]['despues']['neto']
  def test(stream):return state('Faro',stream,clock(31),clock(31))
  assert test(ev)==test(ev[::-1]+ev)
  reject('ámbito o versión',lambda:test(events('Sur')))
  reject('reintento contradictorio',lambda:test(ev+[dict(ev[0],operacion='otro')]))
  reject('cadena incompleta',lambda:test(ev[:-2]+ev[-1:]))
  reject('conflicto de fin',lambda:test([ev[0],dict(ev[1],despues=dict(ev[1]['despues'],finInclusivo='2027-02-04'))]))
  reject('cambio silencioso',lambda:save(dst/'Faro/28.json',f['revision.json']))
  reject('manifiesto alterado',lambda:recover(src,dst,'Sur',dict(m,Sur={}),pin))
  (src/'Faro/31.json').write_bytes(b'{}')
  reject('archivo alterado',lambda:recover(src,dst,'Faro',m,pin))
  assert recover(src,dst,'Sur',m,pin)==r['Sur']
  print('SHA256 manifiesto',pin)
  print(json.dumps(dict(antes=f['28.json']['prestaciones'],revision=f['revision.json']['prestaciones'],eventos=ev),ensure_ascii=False,indent=1))
if __name__=='__main__':run()
