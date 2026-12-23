from pathlib import Path
import json,csv,sys
d=Path(sys.argv[1])
r=json.loads((d/'report.json').read_text())
events=[json.loads(x[3:]) for x in (d/'logs/experiment.log').read_text().splitlines() if x.startswith('D1 ')]
with (d/'operaciones.csv').open('w') as f:
 w=csv.writer(f)
 w.writerow(['habitaciones','tardia','ciclos','operacion','bloques']+[state+'_'+k for state in ['control','repeat','active'] for k in ['n','p50','p95','p99','max']]+['delta_pct','variacion_pct','inf95','sup95','incumple'])
 for x in r['comparisons']:
  w.writerow([x[k] for k in ['rooms','late','lanes','op','blocks']]+[x[state][k] for state in ['control','repeat','active'] for k in ['n','p50','p95','p99','max']]+[x['delta'],x['drift'],*x['interval'],x['miss']])
with (d/'procesos.csv').open('w') as f:
 w=csv.writer(f)
 keys=['rooms','event','i','status','attempt','wallMs','ms','cpuMs','processCpuMs','peakKiB','sourceWindowMs','connectedMs','extractMs','sourceWorkerCpuMs','preserveMs','preserveCpuMs','hydrateMs','engineMs','sourcePgTicks','historyPgTicks','bytes','resultBytes']
 w.writerow(keys+['source_rx','source_tx','history_rx','history_tx','stays','rows'])
 for x in events:
  if x['event'] in ('store','calc'):
   w.writerow([x.get(k) for k in keys]+[x.get(p,{}).get(a) for p in ('wireSource','wireHistory') for a in ('rx','tx')]+[x.get('counts',{}).get('stays'),sum(x['counts'].values()) if 'counts' in x else None])
print('fail',r['misses'],len(r['comparisons']))
for p in r['profiles']:
 print(p['rooms'],p['sizes'],p['journal'])
 for key in ['capture','calc']:
  print(key,{k:tuple(round(m[q],2) for q in ['p50','p95']) for k,m in p[key].items()})
 print('prior,late,unstable',p['priorMiss'],p['lateMiss'],p['variable'],'yearlyGB',p['annualGB'],'worker',p['workerUSD'],p['estimate'])
 print([(a['late'],a['lanes'],round(a['delta'],1),round(a['control']['p95'],1),round(a['active']['p95'],1)) for a in r['comparisons'] if a['rooms']==p['rooms'] and a['op']=='planning'])
