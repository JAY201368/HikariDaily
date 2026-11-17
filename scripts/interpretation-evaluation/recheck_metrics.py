"""Independent arithmetic implementation for reported point metrics (no tuning)."""
import gzip
import io
import json
import sys
from collections import defaultdict,Counter
import numpy as np
from PIL import Image
from common import RESEARCH,digest,instant,object_bytes,read_json,write_json
from eye2sky import active_config
from geometry import sky_grid


def epoch(s):return instant(s).timestamp()


def main():
    split=sys.argv[1] if len(sys.argv)>1 else 'calibration'
    if split=='independent':
        from evaluate_models import check_freeze
        check_freeze()
    labels=read_json(RESEARCH/'intervals'/f'labels-{split}.json')['labels']
    model=json.load(gzip.open(RESEARCH/'evaluation'/f'{split}-models.json.gz'))
    actual=read_json(RESEARCH/'evaluation'/f'{split}-results.json')
    by={r['caseId']:r for r in model['rows']};p=read_json(RESEARCH/'evaluation/physical-parameters.json')
    totals={m:Counter() for m in ['physical','baseline']};days={m:defaultdict(list) for m in totals}
    geometry={m:defaultdict(list) for m in totals};common_count=0
    def close(x,y):
        assert x is not None and y is not None and abs(x-y)<1e-11,(x,y)
    for label in labels:
        case=by[label['caseId']];start,end=[epoch(label['rangeUtc'][k]) for k in ['start','end']]
        new=next(v['frames'] for v in case['parameterVariants'] if v['brightnessReference']==p['brightnessReference'])
        old=case['baseline']['frames'];rows={}
        for kind,frames in [('physical',new),('baseline',old)]:
            xs=[f for f in frames if epoch(f['range']['start'])<end and epoch(f['range']['end'])>start]
            known_key='score' if kind=='physical' else 'level'
            support=0
            for f in xs:
                if f[known_key] is not None:
                    support+=max(0,min(end,epoch(f['range']['end']))-max(start,epoch(f['range']['start'])))
            assert support<=end-start+1e-5
            strength=None
            if support>=end-start-1e-5:
                strength=sum(max(f['score'] for f in xs)>=t for t in p['levelThresholds']) if kind=='physical' else max(f['level']-1 for f in xs)
            reported=next(r for r in actual['rows'] if r['intervalId']==label['intervalId'])[kind]
            assert strength==reported['strength'],(kind,label['intervalId'],strength,reported['strength'])
            if label['occurred'] is not None:
                if strength is None:totals[kind]['unknown']+=1
                else:
                    occurred=strength>0;t=label['occurred'];totals[kind]['TP' if t and occurred else 'FN' if t else 'FP' if occurred else 'TN']+=1
                    days[kind][label['caseId']].append((t,occurred,abs(label['strength']-strength)))
            rows[kind]=next((f for f in frames if label.get('observedPeakUtc') and epoch(f['range']['start'])<=epoch(label['observedPeakUtc'])<epoch(f['range']['end'])),None)
        if label['occurred'] is not True or not label.get('region'):continue
        station,date=label['caseId'].split('-',1);az,el,mask=sky_grid(active_config(station,date))
        truth=np.array(Image.open(io.BytesIO(object_bytes(label['region']['mask']))).convert('L'))>127;truth&=mask
        known={};colored={}
        for kind in rows:
            f=rows[kind];k=np.zeros_like(mask);c=np.zeros_like(mask)
            cells=f['cells'] if kind=='physical' and f and f['score'] is not None else f.get('angular',{}).get('cells',[]) if kind=='baseline' and f and f['level'] is not None and f.get('angular') else []
            for cell in cells:
                if cell['score'] is None:continue
                a,b=cell['azimuthRange'];l,h=cell['elevationRange'];v=mask&(az>=a)&(az<b)&(el>=l)&(el<h);k|=v
                if cell['score']>=(p['opportunityCellScore'] if kind=='physical' else .15):c|=v
            known[kind]=k;colored[kind]=c
        common=known['physical']&known['baseline'];observed=truth&common
        if not observed.any():continue
        common_count+=1
        for kind in rows:
            pred=colored[kind]&common;union=pred|observed
            geometry[kind][label['caseId']].append(float((pred&observed).sum()/union.sum()))
    def mean_by_day(mapping):return sum(sum(v)/len(v) for v in mapping.values())/len(mapping)
    recomputed={}
    for kind,c in totals.items():
        for key in ['TP','FP','FN','TN']:assert c[key]==actual[kind]['confusion'][key]
        mae=mean_by_day({k:[r[2] for r in v] for k,v in days[kind].items()})
        fp={k:[int(r[1]) for r in v if not r[0]] for k,v in days[kind].items()};fp={k:v for k,v in fp.items() if v}
        fn={k:[int(not r[1]) for r in v if r[0]] for k,v in days[kind].items()};fn={k:v for k,v in fn.items() if v}
        balanced=1-(mean_by_day(fp)+mean_by_day(fn))/2
        close(mae,actual[kind]['ordinalMAE']);close(balanced,actual[kind]['stationDayBalancedAccuracy'])
        iou=mean_by_day(geometry[kind]) if geometry[kind] else None
        if iou is not None:close(iou,actual[kind]['commonViewPixelIoU'])
        recomputed[kind]={'confusion':{k:c[k] for k in ['TP','FP','FN','TN']},'ordinalMAE':mae,'stationDayBalancedAccuracy':balanced,'commonViewPixelIoU':iou}
    write_json(RESEARCH/'evaluation'/f'{split}-metric-recheck.json',{'version':'t09-independent-arithmetic-recheck-v1','split':split,
        'intervals':len(labels),'commonViewPositiveIntervals':common_count,'result':'passed','recomputed':recomputed,
        'resultSha256':digest((RESEARCH/'evaluation'/f'{split}-results.json').read_bytes()),
        'scope':'Recompute interval grades, confusion, station-day MAE/balanced accuracy and common-view pixel IoU directly from frozen model cells and label masks; bootstrap interval implementation reviewed separately'})
    print(json.dumps({'split':split,'intervals':len(labels),'commonViewPositiveIntervals':common_count,'result':'passed'}))


if __name__=='__main__':main()
