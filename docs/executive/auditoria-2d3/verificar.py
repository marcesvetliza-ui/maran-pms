"""Independent nearest-rank and exposure audit with Python standard library."""
import math,json,csv
from pathlib import Path
root=Path(__file__).parent/'evidencia'
events=[json.loads(x[3:]) for x in (root/'experiment.log').read_text().splitlines() if x.startswith('D3 ')]
arms=[e for e in events if e['event']=='arm']
assert len(arms)==576
def rows(name):
    return list(csv.DictReader((root/(name+'.csv')).open()))
contrasts=rows('comparaciones')
assert len(contrasts)==42
for c in contrasts:
    m=[e for e in arms if e['rooms']==int(c['rooms']) and e['kind']==c['kind']]
    for b,prefix in enumerate(['a','b']):
        v=sorted(o['ms'] for e in m if e['arm']==b for o in e['events'] if o['op']==c['op'])
        assert len(v)==108
        for p in [50,95,99]:
            assert v[math.ceil(len(v)*p/100)-1]==float(c[prefix+'_p'+str(p)])
        assert v[-1]==float(c[prefix+'_maximum'])
    assert math.isclose(float(c['delta']),100*(float(c['b_p95'])/float(c['a_p95'])-1),abs_tol=1e-8)
for p in rows('sensibilidad'):
    c,=[c for c in contrasts if c['kind']=='aa' and c['rooms']==p['rooms'] and c['op']==p['op']]
    assert math.isclose(float(p['observed']),(100+float(c['delta']))*(1+int(p['effect'])/100)-100,abs_tol=1e-8)
daily=[e for e in arms if e['kind'] in ['normal','peak'] and e['arm']==1]
assert len(daily)==72
def overlap(a,b):return a['begin']<b['end'] and a['end']>b['begin']
print('arms',len(arms),'contrasts',len(contrasts),'positive and baseline',len(rows('sensibilidad')))
print('daily',len(daily),'operations',sum(len(e['events']) for e in daily),
      'worker overlaps',sum(overlap(o,e['worker']) for e in daily for o in e['events']))
assert len(rows('economia'))==36
