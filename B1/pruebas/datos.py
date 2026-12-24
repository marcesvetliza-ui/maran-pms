from pathlib import Path
import json,datetime as dt,collections as co,hashlib,copy
original=Path('src/datos.json').read_text().strip()
html=Path('../Xenia_Executive_2F_1.html').read_text()
assert original in html
d=json.loads(original);print('SHA256',hashlib.sha256(original.encode()).hexdigest())
def verify(raw,web):
 assert raw in web,'JSON no integrado'
 data=json.loads(raw)
 index=co.defaultdict(list)
 for n in data['source']:
  index[n['date']].append(n)
  assert n['cents']==(None if n['gross']==None else n['gross']-n['discount']),'neto por unidad'
  assert n['kind']==dict(confirmed='firm',reserved='pending',tentative='provisional')[n['status']],'estado'
  assert n['unit']==n['id']+'/1','identidad'
 ev=co.Counter(tuple(e[:4]) for e in data['events'])
 assert max(ev.values())==1,'evento duplicado'
 for n in data['source']:
  if n['since']>data['start'] and n['since']<=data['end']:
   assert any((n['since'],n['date'],action,n['id']) in ev for action in ['alta','entra por fecha','tarifa','traslado']),'falta movimiento de inicio'
  if n['until']:
   assert any((n['until'],n['date'],action,n['id']) in ev for action in ['anulación','sale por fecha','tarifa','traslado']),'falta movimiento final'
 count=0
 for cut,records in data['cuts'].items():
  assert len(records)==400
  for j,row in enumerate(records,1):
   date=str(dt.date.fromisoformat(cut)+dt.timedelta(j))
   ns=[n for n in index[date] if n['since']<=cut and (not n['until'] or cut<n['until'])]
   assert len(ns)==len(set(n['unit'] for n in ns)),'prestación duplicada'
   inv=data['inventory'][date];cap=inv['physical']-len(set(inv['blocked']))
   assert len(set(n['room'] for n in ns)|set(inv['blocked']))==len(ns)+len(inv['blocked']),'solapamiento'
   firm=[n for n in ns if n['status']=='confirmed'];rated=[n for n in firm if n['cents']!=None];est=[n for n in rated if n['quality']=='estimated']
   want=[cap,len(firm),sum(n['status']=='tentative' for n in ns),sum(n['status']=='reserved' for n in ns),cap-len(ns),sum(n['cents'] for n in rated) if rated or not firm else None,len(rated),len(est),sum(n['cents'] for n in est),len(firm)-len(rated),sum(n['reason']=='cortesía' for n in firm),sum(n['reason']=='descuento completo' for n in firm),*[sum(n['channel']==c for n in firm) for c in ['direct','ota','agency']],sum(bool(n['group']) for n in firm),inv['physical']]
   for k,(u,v) in enumerate(zip(want,row)):assert u==v,(cut,date,data['fields'][k],u,v)
   count+=1
 print(count,'fechas conciliadas',len(ev),'movimientos')
verify(original,html)
for i in range(5):
 q=copy.deepcopy(d);r=q['cuts']['2026-12-31'][31]
 if i==0:r[5]+=100000000
 if i==1:q['events'].append(next(e for e in q['events'] if e[2]=='traslado'))
 if i==2:r[2]-=1;r[3]+=1
 if i==3:q['events'].remove(next(e for e in q['events'] if e[2]=='tarifa'))
 if i==4:q['source'].append(next(n for n in q['source'] if n['group'] and n['date']=='2027-02-01'))
 raw=json.dumps(q,ensure_ascii=False,separators=(',',':'))
 try:verify(raw,html.replace(original,raw))
 except AssertionError as e:
  assert ['amount','evento duplicado','prov','falta movimiento','prestación duplicada'][i] in str(e),str(e)
  print('Rechazo esperado',i+1,str(e))
 else:raise AssertionError('Alteración no detectada')
