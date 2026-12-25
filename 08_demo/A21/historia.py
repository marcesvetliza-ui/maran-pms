"""A2.1. Formato local de ensayo. El lector no depende de los ejemplos."""
from datetime import date,datetime,timedelta
import hashlib,json,re,os,fcntl,tempfile
from pathlib import Path
from collections import defaultdict
from zoneinfo import ZoneInfo

def ok(test,msg):
 if not test:raise ValueError(msg)
def enc(x):return json.dumps(x,ensure_ascii=False,sort_keys=True,separators=(',',':'),allow_nan=False).encode()
def digest(b):return hashlib.sha256(b).hexdigest()
def ident(s):
 ok(isinstance(s,str) and re.fullmatch('[A-Za-z0-9_-]{1,100}',s),'identificador inválido')
 return s
def ts(x):
 t=datetime.fromisoformat(x);ok(t.tzinfo is not None,'falta zona');return t
def key(e):
 v=e['despues']
 if 'activo' in v:return 'bloqueo/'+ident(e['linea'])
 return '/'.join([ident(v['reserva']),ident(v['unidad']),date.fromisoformat(v['fecha']).isoformat()])
def journal(meta,events,expected):
 # La lista de efectos de origen es externa a las filas recibidas.
 unique={};batches=defaultdict(dict);times={}
 for e in events:
  ok(all(e.get(k)==v for k,v in meta.items()),'ámbito o versión')
  uid=ident(e['id'])
  if uid in unique:
   ok(enc(unique[uid])==enc(e),'reintento contradictorio');continue
  unique[uid]=e
  ok(e['operacion'] in ('alta','regularizar','traslado','renegociar','ajuste','anular','bloquear','editar','liberar'),'operación no soportada')
  batch=ident(e.get('lote',uid))
  ok(times.setdefault(batch,(ts(e['efectivo']),ts(e['conocido'])))==(ts(e['efectivo']),ts(e['conocido'])),'lote no simultáneo')
  k=key(e);ok(k not in batches[batch],'prestación repetida dentro del lote')
  batches[batch][k]=uid
 ok(expected is not None and dict(batches)==expected,'lote incompleto o sin declaración')
 order=sorted(unique.values(),key=lambda e:(ts(e['efectivo']),e['despues']['revision'],e['id']))
 lines={};bykey={};st={}
 for e in order:
  k=key(e);line=ident(e['linea']);v=e['despues'];old=st.get(k)
  ok(lines.setdefault(line,k)==k and bykey.setdefault(k,line)==line,'identidad contradictoria')
  ok(enc(e['antes'])==enc(old) and type(v['revision']) is int and v['revision']==(old or {}).get('revision',0)+1,'cadena incoherente')
  ident(v['cuarto'])
  if 'activo' in v:
   ok(type(v['activo']) is bool and 'finInclusivo' not in v and date.fromisoformat(v['finExclusivo'])>date.fromisoformat(v['desde']),'fin ambiguo')
  else:
   ok((v['estado'],v['clase']) in [('confirmed','firme'),('cancelled','baja')],'estado ambiguo')
   ok(v['calidad'] in ('estimado','conocido','desconocido') and v['origen'] and (v['neto'] is None if v['calidad']=='desconocido' else type(v['neto']) is int and v['neto']>=0),'valor o procedencia')
   ok(all(v.get(f) for f in ['categoriaInicial','categoriaVendida','asignada','canalInicial','canalActual']),'atributos incompletos')
   if old:ok(all(old[f]==v[f] for f in ['categoriaInicial','canalInicial']),'origen cambiado')
  st[k]=v
 return order

def photo(meta,ordered,cut,cap):
 obs=ts(cut['observada']);known=ts(cut['conocimiento'])
 ok(known>=obs and ts(cut['desconectada'])>=obs and (cut['revision']!=1 or obs==known),'reloj inconsistente')
 st={}
 for e in ordered:
  if ts(e['efectivo'])<=obs and ts(e['conocido'])<=known:
   k=key(e);ok(st.get(k)==e['antes'],'historia incompleta al corte');st[k]=e['despues']
 start=obs.astimezone(ZoneInfo(meta['zona'])).date()
 days=[];lines={};blocks={k:v for k,v in st.items() if v.get('activo')}
 for j in range(1,401):
  f=str(start+timedelta(days=j))
  block=defaultdict(list)
  for k,b in blocks.items():
   if b['desde']<=f<b['finExclusivo']:block[b['cuarto']].append(k)
  ns={k:v for k,v in st.items() if v.get('clase')=='firme' and v['fecha']==f}
  lines.update(ns);rooms={v['cuarto'] for v in ns.values()}
  ok(len(rooms)==len(ns) and not rooms.intersection(block) and len(rooms)+len(block)<=cap,'conflicto físico')
  rated=[v for v in ns.values() if v['neto'] is not None]
  days.append(dict(fecha=f,fisicas=cap,vendibles=cap-len(block),conflictos={r:ids for r,ids in block.items() if len(ids)>1},firmes=len(ns),valoradas=len(rated),conocidas=sum(n['calidad']=='conocido' for n in rated),neto=sum(n['neto'] for n in rated) if rated or not ns else None))
 return dict(**meta,**cut,dias=days,prestaciones=lines,bloqueos=blocks)

def check(folder,pin,hotel):
 b=(folder/'indice.json').read_bytes()
 ok(digest(b)==pin,'índice alterado')
 m=json.loads(b);meta=m['meta']
 ok(meta['ambito']['hotel']==ident(hotel) and meta['simulado'] is True and meta['unidad']=='centavo' and type(m['capacidad']) is int and m['capacidad']>=0,'destino incompatible')
 ok(type(m['serie']) is int and m['serie']>0 and m['cortes'],'generación inválida')
 ok(set(m['archivos'])==set(m['cortes'])|{'eventos.json'} and 'eventos.json' not in m['cortes'],'inventario incompleto')
 def get(n):
  ok(re.fullmatch('[A-Za-z0-9_-]+[.]json',n) and n!='indice.json','ruta inválida')
  s=(folder/n).read_bytes();ok(digest(s)==m['archivos'][n],'archivo alterado')
  return json.loads(s)
 order=journal(meta,get('eventos.json'),m['esperados'])
 records={};versions={}
 for n,c in m['cortes'].items():
  v=get(n);obs=c['observada'];ts(c['programada'])
  k=(c['programada'],c['revision'])
  ok(k not in versions and type(c['revision']) is int and c['revision']>0,'revisión duplicada')
  versions[k]=obs
  if obs is None:
   ok(c['estado']=='faltante' and c['revision']==1,'hueco ambiguo');ref=dict(**meta,**c)
  else:ref=photo(meta,order,c,m['capacidad'])
  ok(enc(v)==enc(ref),'conciliación fallida');records[n]=v
 for (t,r),obs in versions.items():
  if r>1:ok(obs is not None and versions.get((t,r-1))==obs,'revisión sin observación original')
 return m,records

def write(p,b):
 with p.open('xb') as f:
  f.write(b);f.flush();os.fsync(f.fileno())
def pointer(home):
 p=home/'activa'
 if not p.exists():return None
 return ident(p.read_text())
def recover(src,dst,h,pin,hook=lambda name:None):
 home=dst/ident(h);home.mkdir(parents=True,exist_ok=True)
 src=src/h;m,_=check(src,pin,h)
 with (home/'.lock').open('a') as lock:
  fcntl.flock(lock,fcntl.LOCK_EX)
  prior=pointer(home)
  if prior:
   prev,_=check(home/prior,prior,h)
   if prior==pin:return prior
   ok(m['serie']>prev['serie'] and prev['meta']==m['meta'],'retroceso o continuidad distinta')
   # La comparación de fotografías no basta para conservar movimientos intradiarios.
   def rows(folder):
    return {e['id']:enc(e) for e in json.loads((folder/'eventos.json').read_bytes())}
   after=rows(src)
   ok(all(after.get(k)==v for k,v in rows(home/prior).items()),'historia recortada')
   ok(all(m['archivos'].get(n)==prev['archivos'][n] for n in prev['cortes']),'original alterado')
  final=home/pin
  with tempfile.TemporaryDirectory(dir=home) as td:
   tmp=Path(td);stage=tmp/'stage';stage.mkdir()
   for n in sorted(m['archivos'])+['indice.json']:
    hook(n);write(stage/n,(src/n).read_bytes())
   check(stage,pin,h)
   if final.exists():check(final,pin,h)
   else:stage.rename(final)
   hook('preparada')
   write(tmp/'siguiente',pin.encode())
   hook('activar')
   os.replace(tmp/'siguiente',home/'activa')
   hook('activada')
 return pin

class Reader:
 def __init__(self,registry=None):
  self.allowed=set();self.revoked=set();self.saved=set()
  if registry is not None:
   r=json.loads(registry.read_bytes())
   self.saved={(tuple(k),p,n,d) for k,p,n,d in r['decisiones']}
   self.revoked={tuple(k) for k in r['bajas']}
 def archive(self,path):
  write(path,enc(dict(decisiones=sorted(self.saved),bajas=sorted(self.revoked))))
 def allow(self,k,approved=False):
  ok(approved and k not in self.revoked,'sin autorización');self.allowed.add(k)
 def revoke(self,k):
  self.allowed.discard(k);self.revoked.add(k)
 def read(self,root,k,decision=None,hook=lambda:None):
  ok(k in self.allowed,'sin autorización')
  h=k[0];home=root/ident(h)
  current=pointer(home)
  ok(current,'restauración incompleta')
  pin=current if decision is None else ident(decision[0])
  hook()
  # Solo se resuelven revisiones guardadas en generaciones ya activadas.
  if decision is not None:
   ok((k,pin,decision[1],decision[2]) in self.saved,'decisión desconocida')
  _,records=check(home/pin,pin,h)
  ok(k in self.allowed,'sin autorización')
  if decision is not None:
   v=records[decision[1]];ok(digest(enc(v))==decision[2],'decisión alterada');return v
  return pin,records
 def remember(self,root,k,n):
  pin,r=self.read(root,k);ok(r[n]['observada'] is not None,'sin fotografía')
  token=pin,n,digest(enc(r[n]))
  self.saved.add((k,*token));return token
