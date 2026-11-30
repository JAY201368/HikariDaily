"""Focused source/freeze/hourly-derivation checks; reuses T03 full-hash evidence."""
import datetime as dt
import gzip
import json
from pathlib import Path
from common import CACHE, RESEARCH, canonical, digest, instant, object_bytes, read_json, write_json


def main():
    freeze=read_json(RESEARCH/'labels/freeze.json')
    for name,sha in freeze['files'].items():
        assert digest((RESEARCH/name).read_bytes())==sha,('T03_FREEZE_CHANGED',name)
    assert digest((RESEARCH/'cohort.json').read_bytes())==freeze['cohortSha256']
    cases=[c for c in read_json(RESEARCH/'cohort.json')['candidates'] if c['tier']=='initial']
    assert len(cases)==64
    splitsets={s:[c for c in cases if c['split']==s] for s in ['calibration','independent']}
    for key in ['station','date']:
        assert not ({c[key] for c in splitsets['calibration']}&{c[key] for c in splitsets['independent']}),key
    intervals=read_json(RESEARCH/'intervals/frozen.json')['intervals']
    assert len(intervals)==84
    hourly=read_json(RESEARCH/'evaluation/hourly-precipitation/index.json')
    assert hourly['acquired']==hourly['rawObjects']==186 and len(hourly['cases'])==64
    verified_raw=0
    receipts={}
    for p in (RESEARCH/'evaluation/hourly-precipitation').glob('202*.json'):
        r=read_json(p);receipts[r['id']]=r
        raw=object_bytes(r['rawAsset']);object_bytes(r['indexAsset']);decoded=json.loads(gzip.decompress(object_bytes(r['extractedAsset'])))
        assert raw[:4]==b'GRIB' and raw[-4:]==b'7777'
        assert decoded['grib']['stepType']=='accum' and decoded['grib']['startStep']==0
        assert decoded['validRange'][0]==r['runTime'] and decoded['validTime']==r['validTime']
        assert r['packingErrorMm']>=0
        verified_raw+=1
    sample_count=0
    for c in hourly['cases']:
        for s in c['samples']:
            assert s['state']=='ok',('HOURLY_DERIVATION_MISSING',c['caseId'])
            a,b=[receipts[k] for k in s['inputs']]
            assert a['runTime']==b['runTime']==c['runTime']
            assert (instant(b['validTime'])-instant(a['validTime'])).total_seconds()==3600
            assert s['validRange']=={'start':a['validTime'],'end':b['validTime']}
            assert abs(s['valueMm']-max(0,s['unclampedDifferenceMm']))<1e-10
            assert s['unclampedDifferenceMm']>=-s['packingToleranceMm']
            sample_count+=1
    verified_models=0;total_frames=0
    for split in ['calibration','independent']:
        for c in splitsets[split]:
            record=json.loads(gzip.decompress((CACHE/'T09/raw'/f"{c['id']}.json.gz").read_bytes()))
            e=read_json(RESEARCH/'exports-spatial'/f"{c['id']}.json")
            assert record['inputAsset']==e['asset']
            result=record['result'];assert result['parameters'] in [read_json(RESEARCH/'evaluation/engineering-parameters.json'),read_json(RESEARCH/'evaluation/geometry-domain-parameters.json')]
            assert len(result['parameters']['pressureLevelsHpa'])==12
            assert all(len(f['directions'])==12 and all(len(d['cells'])==4 and all(len(cell['layers'])==12 for cell in d['cells']) for d in f['directions']) for f in result['sequence'])
            assert all(instant(a['range']['end'])==instant(b['range']['start']) for a,b in zip(result['sequence'],result['sequence'][1:]))
            input_e=json.loads(gzip.decompress(object_bytes(e['asset'])))
            assert len(input_e['samplingPlan']['points'])==209
            assert any(instant(r['start'])<=instant(input_e['requestedRange']['start']) and instant(r['end'])>=instant(input_e['requestedRange']['end']) for r in result['evaluationRanges'])
            assert all(instant(s['issuedAt'])<instant(input_e['requestedRange']['start']) for s in input_e['series'])
            verified_models+=1;total_frames+=len(result['sequence'])
    report={'version':'t09-input-leakage-verification-v1','result':'passed','t03FrozenFiles':freeze['files'],
        'labelsSemanticallyReadByThisCheck':False,'cases':verified_models,'intervals':len(intervals),'modelFrames':total_frames,
        'hourlyRawObjects':verified_raw,'hourlySamples':sample_count,'originalFullHashEvidenceReused':'final-verification.json',
        'time':dt.datetime.now(dt.timezone.utc).isoformat()}
    write_json(RESEARCH/'evaluation/input-verification.json',report)
    print(json.dumps({k:v for k,v in report.items() if k!='t03FrozenFiles'},indent=2))


if __name__=='__main__':main()
