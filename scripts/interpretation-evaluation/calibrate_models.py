"""Select pre-registered parameters using calibration labels only."""
import datetime as dt
import itertools
import math
from collections import defaultdict
from common import RESEARCH, canonical, digest, instant, read_json, write_json


def overlap(a,b):
    return max(0,(min(instant(a['end']),instant(b['end']))-max(instant(a['start']),instant(b['start']))).total_seconds())


def support_ranges(frames,range_utc,key='score'):
    ranges=sorted((max(instant(f['range']['start']),instant(range_utc['start'])),min(instant(f['range']['end']),instant(range_utc['end'])))
                  for f in frames if f.get(key) is not None and overlap(f['range'],range_utc)>0)
    merged=[]
    for start,end in ranges:
        if merged and start<=merged[-1][1]:merged[-1]=(merged[-1][0],max(end,merged[-1][1]))
        else:merged.append((start,end))
    return merged


def intersection_seconds(a,b):
    return sum(max(0,(min(y,v)-max(x,u)).total_seconds()) for x,y in a for u,v in b)


def level(score, thresholds):
    return None if score is None else sum(bool(score>=t) for t in thresholds)


def project_interval(label,frames,thresholds,cell_threshold):
    selected=[f for f in frames if overlap(label['rangeUtc'],f['range'])>0]
    supported=sum((b-a).total_seconds() for a,b in support_ranges(selected,label['rangeUtc']))
    duration=(instant(label['rangeUtc']['end'])-instant(label['rangeUtc']['start'])).total_seconds()
    known=[f for f in selected if f['score'] is not None]
    peak=max(known,key=lambda f:f['score']) if known else None
    representative=next((f for f in frames if label.get('observedPeakUtc') and instant(f['range']['start'])<=instant(label['observedPeakUtc'])<instant(f['range']['end'])),None)
    strength=level(peak['score'],thresholds) if peak and supported>=duration-1e-5 else None
    cells=representative.get('cells',[]) if representative else []
    return {'intervalId':label['intervalId'],'caseId':label['caseId'],'strength':strength,
            'occurred':strength>0 if strength is not None else None,'knownScoreLowerBound':peak['score'] if peak else None,
            'supportSeconds':supported,'durationSeconds':duration,'representativeFrame':representative,
            'peakAt':peak['at'] if peak else None,
            'predictedImageAreaFraction':sum(c['imageAreaFraction'] for c in cells if c['score'] is not None and c['score']>=cell_threshold) if representative else None}


def day_mean(rows,key):
    groups=defaultdict(list)
    for r in rows:
        if r.get(key) is not None: groups[r['caseId']].append(r[key])
    return sum(sum(v)/len(v) for v in groups.values())/len(groups) if groups else None


def loss(labels,predictions):
    values=[]
    for l,p in zip(labels,predictions):
        if l['occurred'] is None:continue
        error=None if p['occurred'] is None else int(l['occurred']!=p['occurred'])
        values.append({'caseId':l['caseId'],'positiveError':error if l['occurred'] else None,
                       'negativeError':error if not l['occurred'] else None,
                       'mae':None if p['strength'] is None else abs(l['strength']-p['strength']),
                       'areaMae':None if l.get('visibleAreaFraction') is None or p.get('predictedImageAreaFraction') is None else abs(l['visibleAreaFraction']-p['predictedImageAreaFraction'])})
    pos,neg=day_mean(values,'positiveError'),day_mean(values,'negativeError')
    mae=day_mean(values,'mae')
    return {'knownPredictions':sum(p['strength'] is not None for p in predictions),
            'balancedError':(pos+neg)/2 if pos is not None and neg is not None else None,
            'ordinalMAE':mae,'imageAreaMAE':day_mean(values,'areaMae'),
            'objective':(pos+neg)/2+.1*mae if pos is not None and neg is not None and mae is not None else None}


def main():
    if (RESEARCH/'evaluation/parameter-freeze.json').exists():raise ValueError('PARAMETERS_ALREADY_FROZEN_CALIBRATION_SELECTION_DISABLED')
    labels=read_json(RESEARCH/'intervals/labels-calibration.json')['labels']
    assert len(labels)==42 and all(l['split']=='calibration' for l in labels)
    model=__import__('json').load(__import__('gzip').open(RESEARCH/'evaluation/calibration-models.json.gz'))
    by_case={r['caseId']:r for r in model['rows']}
    base=read_json(RESEARCH/'evaluation/engineering-parameters.json')
    results=[]
    for brightness,cell,first,ratio in itertools.product([.04,.08,.16],[.05,.10,.15],[.001,.003,.01,.03,.06,.10],[2,4]):
        second=first*ratio;third=max(.16,second+.001);fourth=max(.28,third+.001)
        thresholds=[first,second,third,fourth]
        predictions=[project_interval(l,next(v for v in by_case[l['caseId']]['parameterVariants'] if v['brightnessReference']==brightness)['frames'],thresholds,cell) for l in labels]
        measured=loss(labels,predictions)
        distance=abs(math.log(brightness/.08))+abs(math.log(cell/.15))+sum(abs(math.log(a/b)) for a,b in zip(thresholds,base['levelThresholds']))
        results.append({'brightnessReference':brightness,'opportunityCellScore':cell,'levelThresholds':thresholds,
                        **measured,'defaultLogDistance':distance,'gridOrder':len(results)})
    ordered=sorted(results,key=lambda r:(-r['knownPredictions'],r['objective'] if r['objective'] is not None else math.inf,
                   r['imageAreaMAE'] if r['imageAreaMAE'] is not None else math.inf,r['defaultLogDistance'],r['gridOrder']))
    chosen=ordered[0]
    parameters={**base,'parameterVersion':'physical-sunset-parameters-t09-v1','calibration':'calibrated',
                'calibrationReference':'research/interpretation/evaluation/parameter-freeze.json',
                **{k:chosen[k] for k in ['brightnessReference','opportunityCellScore','levelThresholds']}}
    classes={k:'physical-fixed' for k in parameters}
    for k in ['observerElevationM','samplingRadiiKm','azimuthStepDegrees','elevationEdgesDegrees','maximumInterpolationKm','geometryStepMinutes',
              'pathStepM','verticalStepM','cloudConditionalExtinctionPerM','cloudCorrelationLengthM','cloudSingleScatteringAlbedo',
              'aerosolScaleHeightM','angstromExponent','minimumCoverage','persistenceReferenceMinutes','minimumWindowMinutes',
              'cloudTopM','aerosolTopM','atmosphereTopM','rayleighScaleHeightM','rayleighSeaLevel550PerM']:
        classes[k]='engineering-fixed-not-identified-by-current-labels'
    for k in ['beforeSunsetMinutes','afterSunsetMinutes']:classes[k]='support-coverage-preregistered'
    for k in ['brightnessReference','opportunityCellScore']:classes[k]='calibration-selected'
    classes['levelThresholds']=['calibration-selected-occurrence','calibration-selected-strength1-vs2',
                              'engineering-extrapolation-unobserved-strength3','engineering-extrapolation-unobserved-strength4']
    for k in ['parameterVersion','calibration','calibrationReference']:classes[k]='provenance'
    write_json(RESEARCH/'evaluation/calibration-grid.json',{'version':'t09-calibration-grid-v1','labelsRead':['intervals/labels-calibration.json'],
        'protocolSha256':digest((RESEARCH/'T09-PROTOCOL.md').read_bytes()),'labelSha256':digest((RESEARCH/'intervals/labels-calibration.json').read_bytes()),
        'candidates':results,'chosen':chosen,'selectionRule':'Maximum supported interval count, minimum station-day balanced error+0.1 ordinal MAE, image-area MAE, default log distance, grid order'})
    write_json(RESEARCH/'evaluation/physical-parameters.json',parameters)
    write_json(RESEARCH/'evaluation/parameter-classification.json',{'version':'t09-parameter-identifiability-v1','physical':classes,
        'domain':'Northwest Germany, four stations, April-July2022; strength0/1/2 only; model-assisted labels without independent human review',
        'calibrationOnly':True,'independentLabelsRead':False})
    print(chosen)


if __name__=='__main__':main()
