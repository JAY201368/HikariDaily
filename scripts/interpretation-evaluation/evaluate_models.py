"""Frozen-parameter evaluation. Independent labels require the sealed freeze."""
import gzip
import io
import json
import sys
from collections import Counter, defaultdict
import numpy as np
from PIL import Image
from common import RESEARCH, ROOT, canonical, digest, instant, object_bytes, read_json, write_json
from eye2sky import active_config
from geometry import sky_grid
from calibrate_models import overlap, project_interval, day_mean, support_ranges, intersection_seconds


def load_models(split):
    p=RESEARCH/'evaluation'/f'{split}-models.json.gz'
    return json.loads(gzip.decompress(p.read_bytes())) if p.exists() else read_json(RESEARCH/'evaluation'/f'{split}-models.json')


def check_freeze():
    f=read_json(RESEARCH/'evaluation/parameter-freeze.json')
    seal=(RESEARCH/'evaluation/parameter-freeze.sha256').read_text().split()[0]
    if digest((RESEARCH/'evaluation/parameter-freeze.json').read_bytes())!=seal:raise ValueError('FREEZE_SEAL_CHANGED')
    if f.get('executionSnapshotRequired'):
        from execution_snapshot import assert_independent_execution
        assert_independent_execution(seal)
    for name,sha in f['sealedFiles'].items():
        if digest((RESEARCH/name).read_bytes())!=sha: raise ValueError('FREEZE_CHANGED:'+name)
    expected=read_json(RESEARCH/'labels/freeze.json')['files'] if 'files' in read_json(RESEARCH/'labels/freeze.json') else None
    for name,sha in f['t03FrozenFiles'].items():
        if digest((RESEARCH/name).read_bytes())!=sha: raise ValueError('T03_FREEZE_CHANGED:'+name)
    for name,sha in f.get('sourceFiles',{}).items():
        if digest((ROOT/name).read_bytes())!=sha:raise ValueError('FROZEN_SOURCE_CHANGED:'+name)
    return f


def projected_geometry(label,frame,cell_threshold):
    if not label.get('region') or frame is None or frame['score'] is None: return None
    if any(c['score'] is None and c['imageAreaFraction']>0 for c in frame['cells']):return None
    station,date=label['caseId'].split('-',1)
    config=active_config(station,date)
    az,el,valid=sky_grid(config)
    predicted=np.zeros_like(valid)
    sectors=[]
    for c in frame['cells']:
        if c['score'] is None or c['score']<cell_threshold: continue
        a,b=c['azimuthRange'];l,h=c['elevationRange'];sectors.append({'azimuthRange':[a,b],'elevationRange':[l,h]})
        predicted|=(az>=a)&(az<b)&(el>=l)&(el<h)&valid
    observed=np.asarray(Image.open(io.BytesIO(object_bytes(label['region']['mask']))).convert('L'))>127
    if observed.shape!=valid.shape:raise ValueError('REGION_MASK_GEOMETRY_MISMATCH')
    observed&=valid
    union=predicted|observed;den=int(union.sum())
    grid=np.arange(360)+.5
    truth=np.zeros(360,dtype=bool);pred=np.zeros(360,dtype=bool)
    for a,b in label.get('azimuthIntervals') or []:truth|=(grid>=a)&(grid<b)
    for s in sectors:a,b=s['azimuthRange'];pred|=(grid>=a)&(grid<b)
    iou=float((truth&pred).sum()/(truth|pred).sum()) if (truth|pred).any() else None
    def center(v):
        angles=np.radians(grid[v]); z=np.exp(1j*angles).mean() if v.any() else 0
        return float(np.angle(z)*180/np.pi%360) if abs(z)>1e-8 else None
    a,b=center(truth),center(pred)
    error=abs((a-b+180)%360-180) if a is not None and b is not None else None
    return {'imageAreaFraction':float(predicted.sum()/valid.sum()),'observedImageAreaFraction':float(observed.sum()/valid.sum()),
        'imageAreaAbsoluteError':abs(float(predicted.sum()/valid.sum())-label['visibleAreaFraction']),
        'pixelIoU':float((predicted&observed).sum()/den) if den else None,
        'azimuthIoU':iou,'centerErrorDegrees':error,'emptyPrediction':not bool(pred.any()),'sectors':sectors,
        'frameCoverageFraction':frame['coverageFraction'],'frameAt':frame['at']}


def common_geometry(label,physical,baseline,cell_threshold):
    station,date=label['caseId'].split('-',1)
    az,el,valid=sky_grid(active_config(station,date))
    truth=np.asarray(Image.open(io.BytesIO(object_bytes(label['region']['mask']))).convert('L'))>127 if label.get('region') else np.zeros_like(valid)
    truth&=valid
    def masks(frame,cells,threshold,frame_known):
        known=np.zeros_like(valid);colored=np.zeros_like(valid)
        if frame_known:
            for c in cells:
                if c['score'] is None:continue
                a,b=c['azimuthRange'];l,h=c['elevationRange'];m=valid&(az>=a)&(az<b)&(el>=l)&(el<h)
                known|=m
                if c['score']>=threshold:colored|=m
        return known,colored
    pk,pc=masks(physical,physical['cells'] if physical else [],cell_threshold,physical is not None and physical['score'] is not None)
    angular=baseline.get('angular') if baseline else None
    bk,bc=masks(baseline,angular['cells'] if angular else [],.15,baseline is not None and baseline['level'] is not None and angular is not None)
    common=pk&bk;common_n=int(common.sum());truth_n=int(truth.sum());truth_common=int((truth&common).sum());den=int(valid.sum())
    state='supported' if common_n and (label['occurred'] is False or truth_common) else 'no-positive-evidence-in-common-view' if common_n else 'no-common-geometric-support'
    summary={'version':'common-camera-support-v1','state':state,'commonPixels':common_n,'cameraPixels':den,
        'commonVisibleFraction':common_n/den,'truthPixels':truth_n,'truthCommonPixels':truth_common,
        'truthFractionCoveredByCommonView':truth_common/truth_n if truth_n else None,
        'baselineUnknownVisibleFraction':1-float(bk.sum()/den),'physicalUnknownVisibleFraction':1-float(pk.sum()/den),
        'baselineColoredVisibleFractionBounds':[float(bc.sum()/den),float((bc|(~bk&valid)).sum()/den)],
        'physicalColoredVisibleFractionBounds':[float(pc.sum()/den),float((pc|(~pk&valid)).sum()/den)]}
    def compare(colored,frame):
        if state!='supported' or label['occurred'] is None:return None
        pred=colored&common;observed=truth&common;union=pred|observed
        t=np.zeros(360,dtype=bool);p=np.zeros(360,dtype=bool)
        t[np.unique(np.floor(az[observed]).astype(int))]=True;p[np.unique(np.floor(az[pred]).astype(int))]=True
        def center(v):
            z=np.exp(1j*np.radians(np.arange(360)[v]+.5)).mean() if v.any() else 0
            return float(np.angle(z)*180/np.pi%360) if abs(z)>1e-8 else None
        a,b=center(t),center(p);direction_error=abs((a-b+180)%360-180) if a is not None and b is not None else None
        return {'scope':'common-known-OCam-pixels-only','imageAreaFraction':float(pred.sum()/common_n),
            'observedImageAreaFraction':float(observed.sum()/common_n),'imageAreaAbsoluteError':abs(float(pred.sum()-observed.sum())/common_n),
            'pixelIoU':float((pred&observed).sum()/union.sum()) if union.any() else 1,
            'azimuthIoU':float((t&p).sum()/(t|p).sum()) if (t|p).any() else 1,
            'centerErrorDegrees':direction_error,'emptyPrediction':not bool(pred.any()),'frameAt':frame['at'] if frame else None,
            'frameCoverageFraction':float(common_n/den)}
    return summary,compare(pc,physical),compare(bc,baseline)


def make_rows(split,models,parameters):
    labels=read_json(RESEARCH/'intervals'/f'labels-{split}.json')['labels']
    by_case={r['caseId']:r for r in models['rows']}
    rows=[]
    for label in labels:
        case=by_case[label['caseId']]
        frames=next(v['frames'] for v in case['parameterVariants'] if v['brightnessReference']==parameters['brightnessReference'])
        prediction=project_interval(label,frames,parameters['levelThresholds'],parameters['opportunityCellScore'])
        selected=[f for f in frames if overlap(label['rangeUtc'],f['range'])>0]
        geometry=projected_geometry(label,prediction['representativeFrame'],parameters['opportunityCellScore'])
        baseframes=[f for f in case['baseline']['frames'] if overlap(label['rangeUtc'],f['range'])>0]
        duration=prediction['durationSeconds']
        bsupport=sum((b-a).total_seconds() for a,b in support_ranges(baseframes,label['rangeUtc'],'level'))
        bknown=[f for f in baseframes if f['level'] is not None]
        bstrength=max(f['level']-1 for f in bknown) if bknown and bsupport>=duration-1e-5 else None
        bpeak=max((f for f in bknown if f['score'] is not None),key=lambda f:f['score'],default=None)
        if label.get('observedPeakUtc'):
            target=instant(label['observedPeakUtc'])
            brepresentative=next((f for f in case['baseline']['frames'] if instant(f['range']['start'])<=target<instant(f['range']['end'])),None)
        else:
            # A fixed interval midpoint is used only for known-mask reporting on negative/unknown intervals.
            target=instant(label['rangeUtc']['start'])+(instant(label['rangeUtc']['end'])-instant(label['rangeUtc']['start']))/2
            brepresentative=next((f for f in baseframes if instant(f['range']['start'])<=target<instant(f['range']['end'])),None)
        prepresentative=prediction['representativeFrame'] or next((f for f in selected if instant(f['range']['start'])<=target<instant(f['range']['end'])),None)
        geometry_support,pcommon,bcommon=common_geometry(label,prepresentative,brepresentative,parameters['opportunityCellScore'])
        def temporal(fs,active,known_key):
            colored=sum(overlap(label['rangeUtc'],f['range']) for f in fs if active(f))
            known_seconds=sum((b-a).total_seconds() for a,b in support_ranges(fs,label['rangeUtc'],known_key))
            evidence=label.get('evidenceFrames',[])
            hits=sum(any(instant(f['range']['start'])<=instant(e['utc'])<instant(f['range']['end']) and active(f) for f in fs) for e in evidence)
            known_frames=sum(any(instant(f['range']['start'])<=instant(e['utc'])<instant(f['range']['end']) and f.get(known_key) is not None for f in fs) for e in evidence)
            return {'coloredSeconds':colored,'knownSeconds':known_seconds,'unknownSeconds':duration-known_seconds,
                'coloredTimeFraction':colored/known_seconds if known_seconds else None,
                'coloredTimeFractionBounds':[colored/duration,(colored+duration-known_seconds)/duration],
                'reviewedEvidenceFrames':len(evidence),'knownReviewedEvidenceFrames':known_frames,'unknownReviewedEvidenceFrames':len(evidence)-known_frames,
                'positiveEvidenceFrameRecall':hits/known_frames if known_frames and label['occurred'] else None,
                'positiveEvidenceRecallOverAllFrames':hits/len(evidence) if evidence and label['occurred'] else None}
        def residual(at):return (instant(at)-instant(label['observedPeakUtc'])).total_seconds()/60 if at and label.get('observedPeakUtc') else None
        common=intersection_seconds(support_ranges(selected,label['rangeUtc']),support_ranges(baseframes,label['rangeUtc'],'level'))
        def entry(strength,support,time,peak,geom):
            return {'strength':strength,'occurred':strength>0 if strength is not None else None,'supportSeconds':support,
                'signedStrengthError':strength-label['strength'] if strength is not None and label['strength'] is not None else None,
                'absoluteStrengthError':abs(strength-label['strength']) if strength is not None and label['strength'] is not None else None,
                'representativePeakResidualMinutes':residual(peak) if support>=duration-1e-5 else None,'time':time,'geometry':geom}
        rows.append({'intervalId':label['intervalId'],'caseId':label['caseId'],'split':split,'rangeUtc':label['rangeUtc'],
            'frameCount':label['frameCount'],'durationSeconds':duration,'commonSupportSeconds':common,
            'truth':{'occurred':label['occurred'],'strength':label['strength'],'strengthMeaning':'observed representative/lower bound; full-event maximum censored',
                'observedPeakUtc':label.get('observedPeakUtc'),'eventTimeStatus':label['eventTimeStatus'],'basis':label['basis'],
                'evidenceFrames':label.get('evidenceFrames',[]),'region':label.get('region')},
            'physical':entry(prediction['strength'],prediction['supportSeconds'],temporal(frames,lambda f:f['score'] is not None and f['score']>=parameters['levelThresholds'][0],'score'),prediction['peakAt'],geometry),
            'baseline':entry(bstrength,bsupport,temporal(case['baseline']['frames'],lambda f:f['level'] is not None and f['level']>=2,'level'),bpeak['at'] if bpeak else None,bcommon),
            'geometrySupport':geometry_support,'commonGeometry':{'physical':pcommon,'baseline':bcommon},
            'physicalIntervalPeakGeometry':projected_geometry(label,max((f for f in selected if f['score'] is not None),key=lambda f:f['score'],default=None),parameters['opportunityCellScore'])})
    return rows


def metrics(rows,model):
    confusion=Counter();known=0;ordinal=[]
    for r in rows:
        truth=r['truth']['occurred'];pred=r[model]['occurred']
        if truth is None:continue
        if pred is None:confusion['unknown']+=1;continue
        known+=1;confusion['TP' if truth and pred else 'FN' if truth else 'FP' if pred else 'TN']+=1
        ordinal.append((r['truth']['strength'],r[model]['strength']))
    def ratio(a,b):return a/b if b else None
    def dmean(get):
        rs=[{'caseId':r['caseId'],'value':get(r)} for r in rows];return day_mean(rs,'value')
    tp,fp,fn,tn=[confusion[k] for k in ['TP','FP','FN','TN']]
    sensitivity=ratio(tp,tp+fn);specificity=ratio(tn,tn+fp)
    positive=[r for r in rows if r['truth']['occurred'] is True]
    geom=[r for r in positive if r[model]['geometry'] is not None]
    common_geom=[r for r in positive if r['commonGeometry'][model] is not None]
    return {'totalIntervals':len(rows),'stationDays':len({r['caseId'] for r in rows}),
        'frames':sum(r['frameCount'] for r in rows),'totalSeconds':sum(r['durationSeconds'] for r in rows),
        'commonSupportSeconds':sum(r['commonSupportSeconds'] for r in rows),
        'semanticKnown':sum(r['truth']['occurred'] is not None for r in rows),'semanticUnknown':sum(r['truth']['occurred'] is None for r in rows),
        'modelKnownAllIntervals':sum(r[model]['occurred'] is not None for r in rows),'modelUnknownKnownLabels':confusion['unknown'],
        'confusion':{k:confusion[k] for k in ['TP','FP','FN','TN']},'falsePositiveRate':ratio(fp,fp+tn),'falseNegativeRate':ratio(fn,tp+fn),
        'precision':ratio(tp,tp+fp),'recall':sensitivity,'balancedAccuracy':(sensitivity+specificity)/2 if sensitivity is not None and specificity is not None else None,
        'correctOverAllKnownLabels':ratio(tp+tn,sum(r['truth']['occurred'] is not None for r in rows)),
        'stationDayFalsePositiveRate':dmean(lambda r:float(r[model]['occurred']) if r['truth']['occurred'] is False and r[model]['occurred'] is not None else None),
        'stationDayFalseNegativeRate':dmean(lambda r:float(not r[model]['occurred']) if r['truth']['occurred'] is True and r[model]['occurred'] is not None else None),
        'stationDayBalancedAccuracy':1-.5*(dmean(lambda r:float(r[model]['occurred']) if r['truth']['occurred'] is False and r[model]['occurred'] is not None else None)+dmean(lambda r:float(not r[model]['occurred']) if r['truth']['occurred'] is True and r[model]['occurred'] is not None else None)) if tp+fn and tn+fp else None,
        'ordinalMAE':dmean(lambda r:r[model]['absoluteStrengthError']),'ordinalSignedError':dmean(lambda r:r[model]['signedStrengthError']),
        'ordinalConfusion':{f'{a}->{b}':n for (a,b),n in sorted(Counter(ordinal).items())},
        'geometryPositiveLabels':len(positive),'geometryKnown':len(geom),'geometryUnknown':len(positive)-len(geom),
        'geometryScope':'complete camera view' if model=='physical' else 'research projection in common-known camera view',
        'commonViewPositiveLabels':len(positive),'commonViewKnown':len(common_geom),
        'commonViewWithoutPositiveSupport':sum(r['geometrySupport']['state']!='supported' for r in positive),
        'commonViewDirectionIoU':dmean(lambda r:r['commonGeometry'][model]['azimuthIoU'] if r in common_geom else None),
        'commonViewPixelIoU':dmean(lambda r:r['commonGeometry'][model]['pixelIoU'] if r in common_geom else None),
        'commonViewImageAreaMAE':dmean(lambda r:r['commonGeometry'][model]['imageAreaAbsoluteError'] if r in common_geom else None),
        'meanCommonVisibleFraction':dmean(lambda r:r['geometrySupport']['commonVisibleFraction']),
        'meanBaselineUnknownVisibleFraction':dmean(lambda r:r['geometrySupport']['baselineUnknownVisibleFraction']),
        'meanPhysicalUnknownVisibleFraction':dmean(lambda r:r['geometrySupport']['physicalUnknownVisibleFraction']),
        'meanTruthCoveredByCommonView':dmean(lambda r:r['geometrySupport']['truthFractionCoveredByCommonView'] if r['truth']['occurred'] is True else None),
        'directionIoU':dmean(lambda r:r[model]['geometry']['azimuthIoU'] if r in geom else None),
        'directionCenterErrorDegrees':dmean(lambda r:r[model]['geometry']['centerErrorDegrees'] if r in geom else None),
        'emptyDirectionPredictions':sum(r[model]['geometry']['emptyPrediction'] for r in geom),
        'directionCenterErrorDenominator':sum(r[model]['geometry']['centerErrorDegrees'] is not None for r in geom),
        'directionCenterUndefined':sum(r[model]['geometry']['centerErrorDegrees'] is None for r in geom),
        'imageAreaMAE':dmean(lambda r:r[model]['geometry']['imageAreaAbsoluteError'] if r in geom else None),
        'pixelIoU':dmean(lambda r:r[model]['geometry']['pixelIoU'] if r in geom else None),
        'representativePeakAbsoluteMinutes':dmean(lambda r:abs(r[model]['representativePeakResidualMinutes']) if r[model]['representativePeakResidualMinutes'] is not None else None),
        'positiveEvidenceFrameRecall':dmean(lambda r:r[model]['time']['positiveEvidenceFrameRecall']),
        'negativeColoredTimeFraction':dmean(lambda r:r[model]['time']['coloredTimeFraction'] if r['truth']['occurred'] is False else None)}


def bootstrap(rows):
    groups=defaultdict(list)
    for r in rows:groups[r['caseId']].append(r)
    names=list(groups);rng=np.random.default_rng(20261117)
    keys=['falsePositiveRate','falseNegativeRate','balancedAccuracy','stationDayBalancedAccuracy','ordinalMAE','commonViewDirectionIoU','commonViewPixelIoU','commonViewImageAreaMAE','directionIoU','imageAreaMAE','representativePeakAbsoluteMinutes','positiveEvidenceFrameRecall','negativeColoredTimeFraction']
    values={m:{k:[] for k in keys} for m in ['physical','baseline']}
    differences={k:[] for k in ['balancedAccuracy','stationDayBalancedAccuracy','ordinalMAE','commonViewDirectionIoU','commonViewPixelIoU','commonViewImageAreaMAE']}
    # Unique resampled IDs keep repeated station-days as distinct bootstrap clusters.
    for _ in range(2000):
        sample=[{**r,'caseId':str(i)} for i,name in enumerate(rng.choice(names,size=len(names),replace=True)) for r in groups[name]]
        paired={}
        for model in values:
            result=metrics(sample,model)
            paired[model]=result
            for k in keys:
                if result[k] is not None:values[model][k].append(result[k])
        for k in differences:
            a,b=paired['physical'][k],paired['baseline'][k]
            if a is not None and b is not None:differences[k].append(a-b)
    values['pairedPhysicalMinusBaseline']=differences
    return {m:{k:{'lower':float(np.percentile(v,2.5)),'upper':float(np.percentile(v,97.5)),'replicates':len(v)} if v else None for k,v in by.items()} for m,by in values.items()}


def whole_window_results(split,models,parameters):
    labels=read_json(RESEARCH/'labels'/f'{split}.json')['labels']
    by_case={r['caseId']:r for r in models['rows']};rows=[]
    for label in labels:
        case=by_case[label['caseId']]
        fs=next(v['frames'] for v in case['parameterVariants'] if v['brightnessReference']==parameters['brightnessReference'])
        durations=[(instant(f['range']['end'])-instant(f['range']['start'])).total_seconds()/60 for f in fs]
        active=sum(d for f,d in zip(fs,durations) if any(c['score'] is not None and c['score']>=parameters['opportunityCellScore'] for c in f['cells']))
        def lower(f):
            def solid(c):
                a,b=c['azimuthRange'];l,h=c['elevationRange']
                return np.radians(b-a)*(np.sin(np.radians(h))-np.sin(np.radians(l)))
            return float(sum(c['knownScoreLowerBound']*solid(c) for c in f['cells'])/(2*np.pi))
        mean=sum(lower(f)*d for f,d in zip(fs,durations))/sum(durations)
        score=mean*(.5+.5*min(1,active/parameters['persistenceReferenceMinutes'])) if case['rawOverall']['score'] is not None else None
        strength=None if score is None else sum(score>=t for t in parameters['levelThresholds'])
        five=case['baseline']['originalFive'];baseline=max((f['level']-1 for f in five if f['level'] is not None),default=None)
        rows.append({'caseId':label['caseId'],'occurred':label['occurred'],'observedStrength':label['strength'],
            'strengthIsLowerBound':label.get('strengthIsLowerBound'),'physicalOverallScore':score,'physicalOverallStrength':strength,
            'physicalDetected':strength>0 if strength is not None else None,'activeMinutes':active,
            'physicalColoredFrameCount':sum(f['score'] is not None and f['score']>=parameters['levelThresholds'][0] for f in fs),
            'baselineOriginalFiveStrength':baseline,'baselineOriginalFiveDetected':baseline>0 if baseline is not None else None})
    positive=[r for r in rows if r['occurred'] is True]
    return {'evaluationUnit':'whole production model window; observed whole-window positives retain incomplete coverage and strength lower bounds',
        'totalStationDays':len(rows),'observedPositive':len(positive),'observedNegative':sum(r['occurred'] is False for r in rows),
        'observedUnknown':sum(r['occurred'] is None for r in rows),'confusionMatrix':None,
        'physicalPositiveDetected':sum(r['physicalDetected'] is True for r in positive),'physicalPositiveUnknown':sum(r['physicalDetected'] is None for r in positive),
        'baselinePositiveDetected':sum(r['baselineOriginalFiveDetected'] is True for r in positive),'baselinePositiveUnknown':sum(r['baselineOriginalFiveDetected'] is None for r in positive),
        'rows':rows}


def main():
    split=sys.argv[1] if len(sys.argv)>1 else 'calibration'
    if split not in ['calibration','independent']:raise ValueError('SPLIT_REQUIRED')
    if split=='independent':
        frozen=check_freeze()
        access=RESEARCH/'evaluation/independent-first-label-access.json'
        if not access.exists():write_json(access,{'version':'t09-independent-first-label-access-v1',
            'startedAt':__import__('datetime').datetime.now(__import__('datetime').timezone.utc).isoformat(),
            'parameterFreezeSha256':digest((RESEARCH/'evaluation/parameter-freeze.json').read_bytes()),
            'frozenAt':frozen['frozenAt'],'purpose':'report-only quantitative evaluation; no parameter search'})
    models=__import__('json').load(__import__('gzip').open(RESEARCH/'evaluation'/f'{split}-models.json.gz'));parameters=read_json(RESEARCH/'evaluation/physical-parameters.json')
    rows=make_rows(split,models,parameters)
    result={'version':'t09-observational-results-v1','split':split,'parameterSha256':digest((RESEARCH/'evaluation/physical-parameters.json').read_bytes()),
        'modelSummarySha256':digest(canonical(models)),'labelSha256':digest((RESEARCH/'intervals'/f'labels-{split}.json').read_bytes()),
        'physical':metrics(rows,'physical'),'baseline':metrics(rows,'baseline'),'clusterBootstrap95':bootstrap(rows),
        'bootstrap':{'unit':'station-day','replicates':2000,'seed':20261117},'rows':rows,
        'baselineGeometry':'baseline-angular-interpolation-v1 research projection; original numeric frame/levels unchanged; outside16-point hull unknown; common OCam support only',
        'fullEventTiming':'onset/peak/end remain censored; representative-frame residual only',
        'wholeWindow':whole_window_results(split,models,parameters)}
    write_json(RESEARCH/'evaluation'/f'{split}-results.json',result)
    print(json.dumps({'split':split,**{m:{k:result[m][k] for k in ['totalIntervals','semanticKnown','semanticUnknown','confusion','stationDayBalancedAccuracy','ordinalMAE','commonViewKnown','commonViewDirectionIoU','commonViewPixelIoU']} for m in ['physical','baseline']}},indent=2))


if __name__=='__main__':main()
