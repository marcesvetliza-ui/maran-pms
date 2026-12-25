import tempfile,random,copy,json
from concurrent.futures import ThreadPoolExecutor
from threading import Event
from unittest.mock import patch
from pathlib import Path
from historia import *
from ejemplo import events,clock,meta,cuts,declaration,issue
H='Faro';K=(H,'S2','directorF')
def rejected(msg,f):
 try:f()
 except (ValueError,OSError) as e:
  ok(msg in str(e),str(e));print('Rechazo esperado',msg);return
 raise RuntimeError('Faltó rechazo '+msg)
def calc(e,d=27,version=None):
 a=meta(H);return photo(a,journal(a,e,declaration(e)),cuts()[version or str(d)+'.json'],66)
def day(r,f='2027-02-01'):return next(x for x in r['dias'] if x['fecha']==f)
def clone(e,name,**kw):
 x=copy.deepcopy(e);x.update(linea=name,id=name+'-1');x['despues'].update(kw);return x
ev=events(H);first=ev[0]
dup=clone(first,'R2',cuarto='Q4')
rejected('identidad contradictoria',lambda:calc(ev+[dup]))
u=clone(first,'R2',unidad='U2',cuarto='Q4')
u3=clone(first,'R3',fecha='2027-02-02')
extra=ev+[u,u3]
r=calc(extra)
ok(day(r)['neto']==20000000 and day(r)['firmes']==2 and day(r,'2027-02-02')['firmes']==1,'multi')
v=copy.deepcopy(u);v['despues'].update(neto=None,calidad='desconocido',origen='faltante')
mixed=day(calc(ev+[v]));ok((mixed['neto'],mixed['valoradas'],mixed['firmes'])==(10000000,1,2),'parcial')
one=day(calc([v]));ok(one['neto'] is None and one['valoradas']==0,'desconocido')
b=day(calc(ev+[clone(ev[1],'B2')]))
ok(b['vendibles']==65 and len(b['conflictos']['Q2'])==2,'bloqueos');print('Doble bloqueo',b)
for op in ['división','fusión']:rejected('operación no soportada',lambda:calc([dict(first,operacion=op)]))
rejected('reintento contradictorio',lambda:calc(ev+[dict(first,linea='A')]))
rejected('cadena incoherente',lambda:calc(ev[:-1]+[dict(ev[-1],antes={})]))
rejected('ámbito',lambda:calc(events('Sur')))
rejected('fin ambiguo',lambda:calc([clone(ev[1],'B2',finInclusivo='2027-02-03')]))
for d in [27,28,30,31]:
 ref=calc(ev,d)
 ok(ref==calc([x for x in ev if x['linea']!='X'],d),'intradía')
 for i in range(8):
  a=ev+ev[:2];random.Random(i).shuffle(a);ok(calc(a,d)==ref,'orden')
 for idx,line in enumerate(ref['dias'],1):
  f=line['fecha'];sold=int(f=='2027-02-01')
  cap=66-int('2027-02-01'<=f<('2027-02-04' if d==27 else '2027-02-03' if d==28 else '2027-02-01'))
  ok((line['vendibles'],line['firmes'],line['neto'],line['conocidas'],line['valoradas'])==(cap,sold,sold*(10000000 if d<29 else 12000000),sold*int(d>28),sold),'línea')
print('32 permutaciones con reintentos · 1600 filas controladas · idéntico cierre con y sin X')
ok(len(calc(ev,31)['prestaciones'])==1 and next(iter(calc(ev,31)['prestaciones'].values()))['cuarto']=='Q3','traslado')
def move(x):
 v=x['despues']
 return dict(x,id=x['linea']+'-2',lote='par',operacion='ajuste',efectivo=clock(27,8),conocido=clock(27,8),antes=v,despues=dict(v,revision=2,neto=9000000))
pair=[first,u,move(first),move(u)]
ok(day(calc(pair,28))['neto']==18000000,'operación conjunta')
def stop(point):
 def call(n):
  if n==point:raise OSError('interrupción '+point)
 return call
with tempfile.TemporaryDirectory() as t:
 root=Path(t);a=root/'origen';z=root/'dest';b=root/'nuevo'
 rejected('lote incompleto',lambda:issue(root/'falta',H,pair,received=pair[:-1]))
 rejected('sin declaración',lambda:journal(meta(H),pair,None))
 issue(root/'falta',H,pair)
 p=issue(a,H,ev);s=issue(a,'Sur',events('Sur'));q=issue(b,H,ev,2)
 for destination,hotel in [(z,H),(z,'Sur'),(root/'race',H),(root/'bad',H),(z,'Costa')]:
  enroll(destination,'S2',meta(hotel)['ambito'],root/'autoridad')
 read=Reader();rejected('sin autorización',lambda:read.read(z,K));read.allow(K,True)
 def get():return read.read(z,K)
 for point in ['30.json','preparada','activar']:
  rejected('interrupción',lambda:recover(a,z,H,p,stop(point)))
  rejected('restauración incompleta',get)
 (z/H/'31.json').write_text('{}')
 recover(a,z,H,p)
 ok((z/H/'31.json').read_text()=='{}' and len(get()[1])==5,'archivo ajeno')
 short=issue(root/'recortado',H,[e for e in ev if e['linea']!='X'],2)
 rejected('historia recortada',lambda:recover(root/'recortado',z,H,short))
 ok(get()[0]==p,'se perdió el diario')
 saved=read.remember(z,K,'28.json')
 read.archive(root/'acuerdos')
 resumed=Reader(root/'acuerdos')
 rejected('sin autorización',lambda:resumed.read(z,K,saved))
 resumed.allow(K,True)
 rejected('sin fotografía',lambda:read.remember(z,K,'29.json'))
 for point in ['30.json','preparada','activar']:
  rejected('interrupción',lambda:recover(b,z,H,q,stop(point)));ok(get()[0]==p,'anterior')
 with patch('historia.os.replace',side_effect=OSError('fallo replace')):
  rejected('fallo replace',lambda:recover(b,z,H,q))
 ok(get()[0]==p,'referencia previa')
 # Colisión dentro del destino reservado para la nueva generación
 bad=root/'bad';target=bad/H/q;target.mkdir(parents=True);(target/'31.json').write_text('{}')
 rejected('indice.json',lambda:recover(b,bad,H,q));rejected('restauración incompleta',lambda:read.read(bad,K))
 ok(len(list(target.iterdir()))==1,'mezcla')
 recover(a,z,'Sur',s)
 rejected('sin autorización',lambda:read.read(z,('Sur',*K[1:])))
 sk=('Sur','S2','directorS');read.allow(sk,True)
 ready=Event();resume=Event()
 def hold():
  ready.set();ok(resume.wait(10),'espera')
 with ThreadPoolExecutor(3) as pool:
  reader=pool.submit(read.read,z,K,None,hold)
  ok(ready.wait(10),'barrera')
  rejected('interrupción',lambda:recover(b,z,H,q,stop('activada')))
  ok(get()[0]==q,'ya activa')
  resume.set();previous=reader.result()
  ok(previous[0]==p and 'revision.json' not in previous[1],'lectura mezclada')
  race=root/'race'
  jobs=[pool.submit(recover,b,race,H,q) for i in range(2)]
  ok([j.result() for j in jobs]==[q,q] and read.read(race,K)[0]==q,'doble intento')
 ok(recover(b,z,H,q)==q,'reintento')
 old=read.read(z,K,saved)
 ok(resumed.read(z,K,saved)==old,'decisión tras reinicio')
 rejected('decisión desconocida',lambda:resumed.read(z,K,(q,saved[1],saved[2])))
 new=get()[1]['revision.json']
 for rec,values in [(old,(10000000,'estimado','plan')),(new,(12000000,'conocido','contrato'))]:
  line=next(iter(rec['prestaciones'].values()));ok(tuple(line[k] for k in ['neto','calidad','origen'])==values,'valor');print('Revisión',rec['revision'],values)
 ok(get()[1]['29.json']['estado']=='faltante','hueco')
 rejected('retroceso',lambda:recover(a,z,H,p))
 rejected('índice alterado',lambda:recover(b,z,H,'0'*64))
 (b/H/'29.json').unlink();rejected('29.json',lambda:recover(b,z,H,q))
 ok(get()[0]==q and read.read(z,sk)[0]==s,'aislamiento')
 read.revoke(K);read.archive(root/'revocadas')
 rejected('sin autorización',lambda:Reader(root/'revocadas').allow(K,True))
 rejected('sin autorización',get);rejected('sin autorización',lambda:read.allow(K,True))
 # Calendario, hotel, capacidad, precio y nombres diferentes
 other='Costa';c=dict(programada='2027-01-05T06:00:00-03:00',observada='2027-01-05T06:00:01-03:00',revision=1,desconectada='2027-01-05T06:00:02-03:00',conocimiento='2027-01-05T06:00:01-03:00')
 e=clone(events(other)[0],'Y',neto=12345)
 pin=issue(a,other,[e],cal={'lunes.json':c},cap=8)
 recover(a,z,other,pin)
 ok(day(check(z/other/pin,pin,other)[1]['lunes.json'])['neto']==12345,'genérico')
 # Archivo modificado con manifiesto nuevo pero sin conciliación.
 dst=root/'negativas'
 src=a/other;file=src/'lunes.json';doc=json.loads(file.read_bytes())
 line=next(iter(doc['prestaciones'].values()))
 line['origen']='contrato'
 file.write_bytes(enc(doc))
 rejected('archivo alterado',lambda:recover(a,dst,other,pin))
 index=json.loads((src/'indice.json').read_bytes());index['archivos'][file.name]=digest(file.read_bytes())
 (src/'indice.json').write_bytes(enc(index))
 rejected('conciliación fallida',lambda:recover(a,dst,other,digest(enc(index))))
 ok(not (dst/other/'activa').exists(),'no publicar')
 src=root/'falta'/H
 data=json.loads((src/'eventos.json').read_bytes())
 data=[e for e in data if e['id']!=pair[-1]['id']]
 (src/'eventos.json').write_bytes(enc(data))
 index=json.loads((src/'indice.json').read_bytes())
 index['archivos']['eventos.json']=digest(enc(data));(src/'indice.json').write_bytes(enc(index))
 rejected('lote incompleto',lambda:recover(root/'falta',dst,H,digest(enc(index))))
 ok(not (dst/H/'activa').exists(),'unidad terminal')
 print('OK · lector fijado, doble intento, generación previa, calendario ajeno, decisión',saved)
