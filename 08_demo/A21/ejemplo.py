from pathlib import Path
from datetime import date,timedelta
from tempfile import TemporaryDirectory
from hashlib import sha256
import json
def raw(x):return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':')).encode()
def hashof(x):return sha256(x).hexdigest()
def require(b,msg):
 if not b:raise ValueError(msg)
def clock(day,h=6,sec=0):return f'2026-12-{day:02}T{h:02}:00:{sec:02}-03:00'
def meta(h):
 return dict(ambito=dict(cliente='C'+h,hotel=h,instalacion='S'+h,dataset='LAB',epoca=1),contrato='historia/1.0+A2.1',regla='comercial-1',zona='America/Argentina/Buenos_Aires',moneda='ARS',unidad='centavo',simulado=True)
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
from historia import enc,digest,journal,key,photo
def cuts(rev=True):
 out={}
 for d in range(27,32):
  c=dict(programada=clock(d),revision=1,observada=None)
  if d==29:c.update(estado='faltante')
  else:c.update(observada=clock(d,6,2),desconectada=clock(d,6,4),conocimiento=clock(d,6,2))
  out[str(d)+'.json']=c
 if rev:out['revision.json']=dict(out['28.json'],conocimiento=clock(31),revision=2)
 return out
def declaration(source):
 expected={}
 for e in source:expected.setdefault(e.get('lote',e['id']),{})[key(e)]=e['id']
 return expected
def issue(root,h,source,serie=1,cal=None,cap=66,received=None):
 # El productor declara la lista completa antes de simular pérdidas de transporte.
 clocklist=cuts(serie>1) if cal is None else cal
 expected=declaration(source);data=received if received is not None else source[::-1]+source[:1]
 a=meta(h);order=journal(a,data,expected)
 files={'eventos.json':enc(data)}
 for name,c in clocklist.items():files[name]=enc(photo(a,order,c,cap) if c['observada'] else dict(**a,**c))
 idx=dict(meta=a,serie=serie,capacidad=cap,cortes=clocklist,esperados=expected,archivos={n:digest(b) for n,b in files.items()})
 files['indice.json']=enc(idx)
 folder=root/h;folder.mkdir(parents=True)
 for name,b in files.items():(folder/name).write_bytes(b)
 return digest(files['indice.json'])
