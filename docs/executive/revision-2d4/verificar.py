"""Preflight 2D.4 sin API, credenciales, acceso a red ni despliegue."""
from pathlib import Path
import math,json,csv,statistics
D=Path(__file__).parent
# Estimación de contenedores, no un mecanismo de corte de gasto.
def costo(m):
    r={'CPU':8*.000463*m,'RAM':8.60*.000231*m,'volumen':10*.000003472222222*m,'egreso':2*.05}
    return {**r,'total':sum(r.values()),'con_contingencia':sum(r.values())*1.5}
z=statistics.NormalDist().inv_cdf(1-.025/21)
power=statistics.NormalDist().inv_cdf(.8)
p=[]
for a in csv.DictReader((D/'controles-2d3.csv').open()):
    if a['rooms'] not in ('300','150') or a['kind']!='aa' or a['op']!='planning': continue
    # Exploración de escala asintótica, no cálculo confirmatorio.
    half=(math.log1p(float(a['high'])/100)-math.log1p(float(a['low'])/100))/2
    needed=36*(half*(z+power)/(z*math.log1p(.05)))**2
    p.append(dict(habitaciones=int(a['rooms']),semiancho_log=half,pares_orientativos=3*math.ceil(needed/3),
                  semiancho_log_a_900=half*math.sqrt(36/900)))
assert len(p)==2
checks={'limite_total_proyecto_acreditado':False,'borrado_absoluto_acreditado':False}
result={'decision':'DETENER' if not all(checks.values()) else 'REVISAR', 'controles':checks,
        'minimo_workspace_USD':10,'autorizado_USD':4,'minutos_maximos':360,
        'modelo_USD':{m:costo(m) for m in [240,300,360]},'escala_solo_referencia':p}
print(json.dumps(result,indent=2,ensure_ascii=False))
