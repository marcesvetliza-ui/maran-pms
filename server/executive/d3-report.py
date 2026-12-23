"""Offline calibration. NumPy only. No database, network or operational bindings."""
import csv, json, math, sys
from pathlib import Path
import numpy as np

dest=Path(sys.argv[1])
raw=(dest/'experiment.log').read_text()
if not __debug__ or 'ℹ pass 1' not in raw or 'ℹ fail 0' not in raw:
    raise ValueError("Incomplete laboratory run")
events=[json.loads(l[3:]) for l in raw.splitlines() if l.startswith('D3 ')]
ops=['planning','lookup','availability','create','modify','cashRead','cashWrite']
def q(data,p=95):
    return float(np.percentile(data,p,method='inverted_cdf'))
def stats(data):
    if not len(data): return dict(n=0,p50=None,p95=None,p99=None,maximum=None)
    return dict(n=len(data),p50=q(data,50),p95=q(data),p99=q(data,99),maximum=float(max(data)))
def write(name,rows):
    with (dest/(name+'.csv')).open('w',newline='') as f:
        writer=csv.DictWriter(f,fieldnames=list(dict.fromkeys(k for row in rows for k in row)))
        writer.writeheader()
        writer.writerows(rows)
def corr(x):
    if np.std(x[:-1])==0 or np.std(x[1:])==0:return 0.
    return float(np.corrcoef(x[:-1],x[1:])[0,1])
def ratio(log):return 100*math.expm1(log)
def boot(a,b,step):
    rng=np.random.default_rng(2703+step)
    # Sample whole paired groups with replacement. Percentile index 102 of 108.
    A,B=a.reshape(36//step,-1),b.reshape(36//step,-1)
    arr=[]
    for _ in range(40):
        pos=rng.integers(0,len(A),size=(1000,len(A)))
        def near(x):
            return np.partition(x[pos].reshape(1000,108),102,axis=1)[:,102]
        arr.append(np.log(near(B)/near(A)))
    return np.concatenate(arr)
def interval(x):
    return np.quantile(x,[.025/21,1-.025/21],method='inverted_cdf')
def intersect(a,b):
    return max(a['begin'],b['begin'])<min(a['end'],b['end'])
def union(ranges):
    t=total=0
    for a,b in sorted(ranges):
        total+=max(0,b-max(a,t))
        t=max(b,t)
    return total
comparisons=[];power=[];diagnostics=[];daily=[];economy=[];planning=[];plans=[];exposures=[]
for rooms in [300,66,150]:
    def select(key):return [e for e in events if e['rooms']==rooms and e['event']==key]
    start,=select('start')
    end,=select('end')
    plan,=select('plans')
    assert not start['small'] and end['tables']==13 and len(plan['source'])==8 and len(plan['pms'])>0
    plans.append(plan)
    arms=select('arm')
    assert len(arms)==192 and len(select('calc'))==24 and len(select('warm'))==4
    def pairs(kind):
        subset=[x for x in arms if x['kind']==kind]
        count=12 if kind in ['normal','peak'] else 36
        result=[]
        for i in range(count):
            a,b=sorted([x for x in subset if x['i']==i],key=lambda x:x['arm'])
            assert a['arm']==0 and b['arm']==1 and a['first']!=b['first'] and a['cut']==b['cut']
            assert a['agenda']==b['agenda'] and 'worker' not in a and ('worker' in b)==(kind!='aa')
            if count==36:
                assert [o['op'] for o in a['events']]==[o['op'] for o in b['events']]
                for j in (0,7,14):assert sorted(o['op'] for o in a['events'][j:j+7])==sorted(ops)
            result.append((a,b))
        return result
    for kind in ['aa','stress']:
        blocks=pairs(kind)
        for op in ops:
            def samples(x):return [v['ms'] for v in x['events'] if v['op']==op]
            a,b=[np.array([samples(pair[arm]) for pair in blocks]) for arm in [0,1]]
            assert a.shape==b.shape==(36,3) and np.min(a)>0 and np.min(b)>0
            A,B=stats(a.flatten()),stats(b.flatten())
            point=math.log(B['p95']/A['p95'])
            bs=boot(a,b,3)
            lo,hi=interval(bs)
            l1,h1=interval(boot(a,b,1))
            changes=np.log(b.max(1)/a.max(1))
            rho=corr(changes)
            grouped=corr(np.log(b.reshape(12,-1).max(1)/a.reshape(12,-1).max(1)))
            def change(x,y):return 100*(q(y)/q(x)-1) if len(x) else None
            first=np.array([pair[1]['first'] for pair in blocks])
            seq=[(v['ms'],j%7) for pair in blocks for x in pair for j,v in enumerate(x['events']) if v['op']==op]
            comparisons.append(dict(rooms=rooms,kind=kind,op=op,
                **{'a_'+k:v for k,v in A.items()},**{'b_'+k:v for k,v in B.items()},
                deltaMs=B['p95']-A['p95'],delta=ratio(point),low=ratio(lo),high=ratio(hi),
                low1=ratio(l1),high1=ratio(h1),detect=bool(lo>0),noninferior=bool(ratio(hi)<5),
                excess=bool(ratio(lo)>=5),miss=ratio(point)>=5,rho=rho,groupRho=grouped,
                dependent=abs(grouped)>2/math.sqrt(12),effective=min(36,max(1,36*(1-rho)/max(1e-9,1+rho))),
                driftEarlyLate=change(a[:12],a[-12:]),Bfirst=change(a[first],b[first]),
                Blast=change(a[~first],b[~first]),earlyPosition=stats([x for x,i in seq if i<3])['p95'],
                latePosition=stats([x for x,i in seq if i>=4])['p95']))
            if kind=='aa':
                # Scaling commutes with nearest ranks. Simulate centered log error with frozen CI offsets.
                err=bs-point
                for effect in [0,2,5,10,20]:
                    shift=math.log1p(effect/100)
                    sim=err+shift
                    lower=sim+lo-point
                    upper=sim+hi-point
                    power.append(dict(rooms=rooms,op=op,effect=effect,observed=ratio(point+shift),
                        low=ratio(lo+shift),high=ratio(hi+shift),detected=bool(lo+shift>0),
                        pDetect=float(np.mean(lower>0)),pNoninferior=float(np.mean(upper<math.log1p(.05))),
                        pExcess=float(np.mean(lower>=math.log1p(.05)))))
            else:
                overlapping=[];post=[];post0=[];during0=[]
                for x,y in blocks:
                    source=y['worker']['source']
                    w=dict(begin=source['open'],end=source['close'])
                    for u,v in zip(x['events'],y['events']):
                        if v['op']!=op:continue
                        if intersect(v,w):
                            overlapping.append(v['ms']);during0.append(u['ms'])
                        if w['end']<=v['begin']<w['end']+250:
                            post.append(v['ms']);post0.append(u['ms'])
                exposures.append(dict(rooms=rooms,op=op,during=len(overlapping),post=len(post),
                    duringActive=stats(overlapping)['p95'],duringControl=stats(during0)['p95'],
                    postActive=stats(post)['p95'],postControl=stats(post0)['p95']))
        for arm in [0,1]:
            rows=[p[arm] for p in blocks]
            sql=[];js=[];gc=[];hits=[];pgcpu=[];reads=[];mem=[];pauses=[]
            concurrent=0;overlap=0;shared=0;cpu=[];serial=[];waits={};mcounts=[];sqlCounts=[]
            for x in rows:
                first=next(v for v in x['events'] if v['op']=='planning')
                queries=[s for s in x['sql'] if intersect(first,s)]
                assert queries
                sqlCounts.append(len(queries))
                sql.append(union([(max(first['begin'],s['begin']),min(first['end'],s['end'])) for s in queries]))
                js.append(first['ms']-sql[-1]);cpu.append(first['cpuMs'])
                serial.append(first['end']-first['storageEnd'])
                gc.append(sum(g['ms'] for g in x['gc'] if g['time']<first['end'] and g['time']+g['ms']>first['begin']))
                hits.append(int(x['endStats']['blks_hit'])-int(x['startStats']['blks_hit']))
                pgcpu.append(sum(b['ticks']*10 for b in x['backends']))
                reads.append(sum(b['readBytes'] for b in x['backends']))
                mem.append(x['pms']['rssKiB'])
                if 'worker' in x:
                    src=x['worker']['source']
                    overlap+=int(intersect(first,dict(begin=src['open'],end=src['close'])))
                    same=[(a,b) for a in queries for b in src['events'] if intersect(a,b)]
                    concurrent+=bool(same)
                    shared+=any(a['table']==b['table']!='other' for a,b in same)
                for m in x['monitor']:
                    if first['begin']<=m['time']<=first['end']:
                        mcounts.append(m['n'])
                        for proc in m['active']:
                            k=('reader' if proc['reader'] else 'pms')+'_'+str(proc['reason'] or 'no_wait')
                            waits[k]=waits.get(k,0)+1
            planning.append(dict(rooms=rooms,kind=kind,arm=arm,
                first=stats([next(v['ms'] for v in x['events'] if v['op']=='planning') for x in rows]),
                warm=[v['ms'] for x in select('warm') for v in x['events'] if v['op']=='planning'],
                sql=stats(sql),sqlCount=stats(sqlCounts),outsideSQL=stats(js),cpu=stats(cpu),gc=stats(gc),
                serialization=stats(serial),overlap=overlap,concurrentSQL=concurrent,sameTable=shared,
                waits=waits,connections=stats(mcounts),pgCpuArm=stats(pgcpu),pgPhysicalReadArm=stats(reads),
                pgHitsArm=stats(hits),pmsRss=stats(mem),
                source=stats([x['worker']['source']['sourceWindowMs'] for x in rows if 'worker' in x]),
                sourceCpu=stats([x['worker']['source']['backend']['ticks']*10 for x in rows if 'worker' in x]),
                sourceRSS=stats([x['worker']['source']['backend']['rssKiB'] for x in rows if 'worker' in x]),
                sourceRead=stats([x['worker']['source']['backend']['readBytes'] for x in rows if 'worker' in x])))
    for kind in ['normal','peak']:
        blocks=pairs(kind)
        paired=[(x,y) for x,y in blocks]
        control=[];active=[];exposed=[];after=[];opens=[];duration=[];allExposure=0
        for x,y in paired:
            s=y['worker']['source']
            opens.append(s['close']-s['open'])
            duration.append(y['worker']['ms'])
            assert len(x['events'])==len(y['events'])==len(y['agenda'])
            for u,v in zip(x['events'],y['events']):
                assert u['op']==v['op']
                control.append(u['ms']);active.append(v['ms'])
                if intersect(v,dict(begin=s['open'],end=s['close'])):exposed.append(v['op'])
                if intersect(v,y['worker']):allExposure+=1
                if s['close']<=v['begin']<s['close']+250:after.append(v['op'])
        rate=1800/(7200 if kind=='peak' else 43200)
        daily.append(dict(rooms=rooms,kind=kind,days=12,rate=rate,source=stats(opens),capture=stats(duration),
            expectedStartsPerDay=rate*np.mean(opens)/1000,exposed=exposed,allExposure=allExposure,
            post=after,control=stats(control),active=stats(active)))
    delta=lambda k:int(arms[-1]['endStats'][k])-int(arms[0]['startStats'][k])
    monitor=[m for x in arms for m in x['monitor']]
    diagnostics.append(dict(rooms=rooms,**{k:delta(k) for k in arms[0]['startStats']},
        monitorSamples=len(monitor),locks=sum(p['wait']=='Lock' for m in monitor for p in m['active']),
        gcCount=sum(len(x['gc']) for x in arms),gcMs=sum(g['ms'] for x in arms for g in x['gc']),
        throttle=sum(x['throttle'] for x in arms),observations=sum(len(x['events']) for x in arms)))
    old=next(p['resource'] for p in json.loads((dest/'base-2d2.json').read_text())['profiles'] if p['rooms']==rooms)
    inputBytes=old['write']['worker']['bytes']['p50']
    outputBytes=old['calc']['worker']['resultBytes']['p50']
    sourceBytes=old['extract']['backend']['rx']['p50']
    histBytes=old['write']['backend']['tx']['p50']
    cuts=[x['worker']['bytes'] for x in arms if x.get('worker',{}).get('phase')=='daily']
    outputs=[x['worker']['resultBytes'] for x in select('calc')]
    assert len(cuts)==len(outputs)==24
    final=end['final']
    assert final['counts']==dict(final['counts'],inputs=25,outputs=25,journal=50)
    def table(n):return next(x for x in final['rows'] if x['relname']=='executive_'+n)
    for years in [1,3,5]:
        for hotels in [1,10,50,100]:
            days=365*hotels*years
            projected={}
            # Use observed all-in allocated bytes per cut, without assuming the tiny first-page index delta is zero forever.
            for key,scale in [('inputs',inputBytes/np.mean(cuts)),('outputs',outputBytes/np.mean(outputs)),('journal',1)]:
                t=table(key)
                projected[key+'GB']=days*((t['total']-t['toast']-t['indexes'])+t['toast']*scale)/25e9
                projected[key+'IndexGB']=days*t['indexes']/25e9
            db=sum(projected.values())+hotels*table('site')['total']/1e9
            backup=days*final['dump']/25e9
            wire=days*(sourceBytes+histBytes)/1e9
            economy.append(dict(rooms=rooms,hotels=hotels,years=years,originalGB=inputBytes*days/1e9,
                indicatorJSONGB=outputBytes*days/1e9,**projected,pgGB=db,backupGB=backup,
                wireGB=wire,storageUSDmonth=.15*(db+backup),ifBilledUSDmonth=.05*wire/(years*12)))
write('comparaciones',comparisons)
write('sensibilidad',power)
write('exposicion',exposures)
write('economia',economy)
write('diagnostico',diagnostics)
summary=dict(planning=planning,daily=daily,diagnostics=diagnostics,plans=plans,
    storage=[x for x in events if x['event'] in ['start','end']],calibration=[],stress=[])
for kind in ['aa','stress']:
    subset=[x for x in comparisons if x['kind']==kind]
    print(kind,{k:sum(bool(x[k]) for x in subset) for k in ['miss','detect','noninferior','excess','dependent']},
          'abs5',sum(abs(x['delta'])>=5 for x in subset))
    for x in subset:
        if kind=='aa':
            p=[v for v in power if v['rooms']==x['rooms'] and v['op']==x['op']]
            calibrated=bool(p[0]['pNoninferior']>=.8 and p[2]['pDetect']>=.8 and not x['dependent'] and abs(x['delta'])<5)
            summary['calibration'].append(dict(rooms=x['rooms'],op=x['op'],calibrated=calibrated))
        else:
            summary['stress'].append(x)
print('calibrated',sum(x['calibrated'] for x in summary['calibration']))
for e in [0,2,5,10,20]:
    rows=[v for v in power if v['effect']==e]
    print(e,'observed detections',sum(v['detected'] for v in rows),'conditional median power',*[round(q([v[k] for v in rows],50),4) for k in ['pDetect','pNoninferior','pExcess']])
(dest/'report.json').write_text(json.dumps(summary,indent=2,allow_nan=False))
# Descriptive audit trail. No additional performance runs or changes to the decision rule.
detail=[]
for e in events:
    if e['event']!='arm':continue
    w=e.get('worker')
    for j,v in enumerate(e['events']):
        src=w and w['source']
        detail.append(dict(rooms=e['rooms'],kind=e['kind'],pair=e['i'],arm=e['arm'],first=e['first'],position=j,
            op=v['op'],ms=v['ms'],cpuMs=v['cpuMs'],serializationMs=v['end']-v['storageEnd'],
            duringSource=bool(src and intersect(v,dict(begin=src['open'],end=src['close']))),
            duringWorker=bool(w and intersect(v,w)),afterMs=v['begin']-src['close'] if src else None))
write('operaciones',detail)
for n in (66,150,300):
    matched={(x['pair'],x['arm']):x['ms'] for x in detail if x['rooms']==n and x['kind']=='stress' and x['position']==0}
    print(n,'first Planning slower',sum(matched[i,1]>matched[i,0] for i in range(36)))
