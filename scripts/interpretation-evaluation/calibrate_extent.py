"""Calibration-only v2 extent fit; keeps v1 score/brightness choice fixed."""
import gzip
import io
import json
import math
import numpy as np
from PIL import Image
from common import RESEARCH, digest, instant, object_bytes, read_json, write_json
from calibrate_models import day_mean, overlap
from eye2sky import active_config
from geometry import sky_grid


def main():
    if (RESEARCH/'evaluation/parameter-freeze.json').exists():raise ValueError('PARAMETERS_ALREADY_FROZEN_CALIBRATION_SELECTION_DISABLED')
    labels=read_json(RESEARCH/'intervals/labels-calibration.json')['labels']
    models=json.load(gzip.open(RESEARCH/'evaluation/calibration-models.json.gz'))
    parameters=read_json(RESEARCH/'evaluation/physical-parameters-v1.json')
    constrained='--constrained' in __import__('sys').argv
    frames={r['caseId']:next(v['frames'] for v in r['parameterVariants'] if v['brightnessReference']==parameters['brightnessReference']) for r in models['rows']}
    prepared=[]
    for label in labels:
        station,date=label['caseId'].split('-',1);az,el,valid=sky_grid(active_config(station,date))
        masks=[valid&(az>=a)&(az<b)&(el>=l)&(el<h) for a,b in [(a,a+30) for a in range(0,360,30)] for l,h in zip([0,10,25,50],[10,25,50,90])]
        truth=np.asarray(Image.open(io.BytesIO(object_bytes(label['region']['mask']))).convert('L'))>127 if label.get('region') else None
        if truth is not None:truth&=valid
        fs=[f for f in frames[label['caseId']] if overlap(label['rangeUtc'],f['range'])]
        representative=next((f for f in fs if label.get('observedPeakUtc') and instant(f['range']['start'])<=instant(label['observedPeakUtc'])<instant(f['range']['end'])),None)
        prepared.append((label,fs,representative,[int(m.sum()) for m in masks],
            [int((m&truth).sum()) for m in masks] if truth is not None else None,int(valid.sum()),int(truth.sum()) if truth is not None else None))
    candidates=[]
    for threshold in [.0005,.001,.003,.01,.03,.05,.10,.15]:
        rows=[]
        for label,fs,representative,areas,intersections,den,truth_area in prepared:
            row={'intervalId':label['intervalId'],'caseId':label['caseId'],'semantic':label['occurred'],'positiveLoss':None,'negativeLoss':None}
            if label['occurred'] is True and intersections is not None and representative is not None and representative['score'] is not None:
                selected=[i for i,c in enumerate(representative['cells']) if c['score'] is not None and c['score']>=threshold]
                pred=sum(areas[i] for i in selected);inter=sum(intersections[i] for i in selected);union=truth_area+pred-inter
                row.update(positiveLoss=1-inter/union if union else 0,pixelIoU=inter/union if union else 1,predictedImageArea=pred/den)
            elif label['occurred'] is False and fs and all(f['score'] is not None for f in fs):
                total=sum(overlap(label['rangeUtc'],f['range']) for f in fs)
                area=sum(sum(areas[i] for i,c in enumerate(f['cells']) if c['score'] is not None and c['score']>=threshold)/den*overlap(label['rangeUtc'],f['range']) for f in fs)/total
                row['negativeLoss']=area
            rows.append(row)
        pos,neg=day_mean(rows,'positiveLoss'),day_mean(rows,'negativeLoss')
        candidates.append({'opportunityCellScore':threshold,'positiveLoss':pos,'negativeLoss':neg,'objective':.5*(pos+neg),
            'positiveIntervals':sum(r['positiveLoss'] is not None for r in rows),'negativeIntervals':sum(r['negativeLoss'] is not None for r in rows),
            'semanticUnknown':sum(r['semantic'] is None for r in rows),'rows':rows})
    eligible=[c for c in candidates if not constrained or c['opportunityCellScore']<=parameters['levelThresholds'][0]]
    chosen=min(eligible,key=lambda c:(c['objective'],abs(math.log(c['opportunityCellScore']/.15))))
    parameters.update(opportunityCellScore=chosen['opportunityCellScore'],parameterVersion='physical-sunset-parameters-t09-v3' if constrained else 'physical-sunset-parameters-t09-v2')
    write_json(RESEARCH/'evaluation/physical-parameters.json',parameters)
    write_json(RESEARCH/('evaluation/extent-calibration-v3.json' if constrained else 'evaluation/extent-calibration-v2.json'),{'version':'t09-extent-calibration-v3' if constrained else 't09-extent-calibration-v2','hardConstraint':'opportunityCellScore<=levelThresholds[0]' if constrained else None,
        'revision':'Calibration-only expansion after v1 empty-range diagnostic; v1 brightness/levels fixed; independent labels unopened',
        'protocolSha256':digest((RESEARCH/'T09-PROTOCOL.md').read_bytes()),'labelsRead':['intervals/labels-calibration.json'],
        'candidates':candidates,'chosenThreshold':chosen['opportunityCellScore'],'chosenObjective':chosen['objective']})
    print({k:v for k,v in chosen.items() if k!='rows'})


if __name__=='__main__':main()
