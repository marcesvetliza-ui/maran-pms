"""Frozen, offline paired-group p95 analysis. No DB, network or credentials.

Input contains complete arms, not just favourable observations. Positive effects
are mathematical shifts of measured latencies, not physical fault injection.
The bootstrap power is conditional on this sample; it is not a guarantee.
"""
import json, math, sys
from pathlib import Path
import numpy as np

PROTOCOL = json.loads(Path(__file__).with_name('d4-protocol.json').read_text())


def nearest(values, p=95):
    return float(np.percentile(values, p, method='inverted_cdf'))


def stats(values):
    a = np.asarray(values, dtype=float)
    if not a.size or not np.all(np.isfinite(a)) or np.min(a) <= 0:
        raise ValueError('invalid_latency')
    return dict(n=int(a.size), p50=nearest(a, 50), p95=nearest(a),
                p99=nearest(a, 99), maximum=float(np.max(a)))


def correlation(x):
    if len(x) < 3 or np.std(x[:-1]) == 0 or np.std(x[1:]) == 0:
        return 0.
    return float(np.corrcoef(x[:-1], x[1:])[0, 1])


def bootstrap(a, b, seed, group, count):
    if a.shape != b.shape or a.ndim != 2 or len(a) % group:
        raise ValueError('unpaired_groups')
    A, B = a.reshape(len(a)//group, -1), b.reshape(len(b)//group, -1)
    rank = math.ceil(.95*a.size)-1
    rng = np.random.default_rng(seed)
    out = np.empty(count)
    # Bound memory independently of the number of resamples.
    for offset in range(0, count, 250):
        n = min(250, count-offset)
        pos = rng.integers(0, len(A), size=(n, len(A)))
        def q(x):
            y = x[pos].reshape(n, -1)
            return np.partition(y, rank, axis=1)[:, rank]
        out[offset:offset+n] = np.log(q(B)/q(A))
    return out


def compare(a, b, rooms, op, kind, config=PROTOCOL):
    a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    A, B = stats(a), stats(b)
    if kind not in ['calibration'] + config['scenarios']:
        raise ValueError('scenario')
    family = config['familyCalibration'] if kind == 'calibration' else config['familyStress']
    op_index = config['operations'].index(op)
    phase_index = (['calibration']+config['scenarios']).index(kind)
    seed = config['seed'] + rooms*100 + 37*phase_index + op_index
    point = math.log(B['p95']/A['p95'])
    bs = bootstrap(a, b, seed, config['pairedGroupSize'], config['bootstrapReplicates'])
    alpha = (1-config['confidence'])/(2*family)
    lo, hi = np.quantile(bs, [alpha, 1-alpha], method='inverted_cdf')
    sensitivity = bootstrap(a, b, seed+1, 1, config['bootstrapReplicates'])
    low1, high1 = np.quantile(sensitivity, [alpha, 1-alpha], method='inverted_cdf')
    margin = math.log1p(config['marginPercent']/100)
    delta = lambda x: 100*math.expm1(float(x))
    groups = config['pairedGroupSize']
    changes = np.log(b.reshape(len(b)//groups, -1).max(1)/a.reshape(len(a)//groups, -1).max(1))
    rho = correlation(changes)
    effective = min(len(changes), max(1., len(changes)*(1-rho)/max(1e-9, 1+rho)))
    third = len(a)//3
    drift = 100*(nearest(a[-third:])/nearest(a[:third])-1) if third else float('inf')
    positives = []
    error = bs-point
    for effect in config['positiveEffectsPercent']:
        shift = math.log1p(effect/100)
        simulated = error+shift
        positives.append(dict(effect=effect, low=delta(lo+shift), high=delta(hi+shift),
            detected=bool(lo+shift > 0),
            conditionalDetectPower=float(np.mean(simulated+lo-point > 0)),
            conditionalNoninferiorityPower=float(np.mean(simulated+hi-point < margin))))
    p0, p5 = next(x for x in positives if x['effect']==0), next(x for x in positives if x['effect']==5)
    calibrated = (hi < margin and lo <= 0 <= hi and high1 < margin and
        abs(rho) <= config['maxAbsGroupLag1'] and
        effective >= config['minEffectiveGroupFraction']*len(changes) and
        abs(drift) <= config['maxAbsControlDriftPercent'] and
        p0['conditionalNoninferiorityPower'] >= config['powerTarget'] and
        p5['conditionalDetectPower'] >= config['powerTarget'])
    return dict(rooms=rooms, operation=op, scenario=kind, control=A, active=B,
        pairedBlocks=len(a), groupedUnits=len(changes), effectiveGroups=effective,
        deltaMs=B['p95']-A['p95'], deltaPercent=delta(point), low=delta(lo), high=delta(hi),
        sensitivityLow=delta(low1), sensitivityHigh=delta(high1),
        detect=bool(lo>0), noninferior=bool(hi<margin and high1<margin),
        excess=bool(lo>=margin and low1>=margin), calibrated=bool(calibrated),
        groupLag1=rho, controlDriftPercent=drift, positiveControls=positives,
        multiplicity=family, confidence=config['confidence'], resamples=len(bs),
        python=sys.version.split()[0], numpy=np.__version__)


def analyze(document):
    config = PROTOCOL
    rooms, kind = document['rooms'], document['kind']
    if rooms not in config['profiles'] or kind not in ['calibration']+config['scenarios']:
        raise ValueError('profile_or_scenario')
    pairs = document['pairs']
    if len(pairs) != config['pairedBlocks'] or not document.get('complete'):
        raise ValueError('incomplete_evidence')
    result = []
    for op in config['operations']:
        a, b = [], []
        for i, pair in enumerate(pairs):
            if pair['index'] != i or pair.get('error') or pair['control']['status'] != 'complete' or pair['active']['status'] != 'complete':
                raise ValueError('failed_or_missing_arm')
            for arm in ['control', 'active']:
                events = pair[arm]['events']
                if [x['op'] for x in events] != [x['op'] for x in pair['control']['events']]:
                    raise ValueError('unmatched_order')
                for j in range(config['cyclesPerArm']):
                    cycle = events[j*len(config['operations']):(j+1)*len(config['operations'])]
                    if sorted(x['op'] for x in cycle) != sorted(config['operations']):
                        raise ValueError('incomplete_cycle')
            a.append([x['ms'] for x in pair['control']['events'] if x['op']==op])
            b.append([x['ms'] for x in pair['active']['events'] if x['op']==op])
        result.append(compare(a, b, rooms, op, kind))
    return dict(protocol=config['version'], rooms=rooms, kind=kind, comparisons=result,
                calibrated=all(x['calibrated'] for x in result) if kind=='calibration' else None,
                noninferior=all(x['noninferior'] for x in result))


if __name__ == '__main__':
    if len(sys.argv)!=3:
        raise SystemExit('usage: d4-report.py evidence.json report.json')
    result = analyze(json.loads(Path(sys.argv[1]).read_text()))
    Path(sys.argv[2]).write_text(json.dumps(result, indent=2, allow_nan=False)+'\n')
