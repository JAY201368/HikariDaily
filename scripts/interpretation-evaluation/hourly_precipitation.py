"""T09 supplemental original-run hourly APCP, without changing T03 inputs.

Difference two native same-run 0..lead accumulations only. No division or
interpolation of multi-hour totals. Every raw GRIB and original receipt survives.
"""
import datetime as dt
import gzip
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from common import RESEARCH, canonical, digest, instant, iso, object_bytes, read_json, request, store, write_json
from gfs import availability, decode_message, parse_index

OUT = RESEARCH / 'evaluation' / 'hourly-precipitation'


def acquire(task):
    run, hour, observation_start = task
    key = f'{run:%Y%m%d%H}-f{hour:03d}'
    path = OUT / (key + '.json')
    if path.exists():
        row = read_json(path)
        if row['status'] == 'acquired':
            object_bytes(row['rawAsset']); object_bytes(row['extractedAsset'])
            return row
    url = f'https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.{run:%Y%m%d}/{run:%H}/atmos/gfs.t{run:%H}z.pgrb2.0p25.f{hour:03d}'
    row = {'version': 't09-hourly-apcp-v1', 'id': key, 'status': 'failed'}
    try:
        _, head = request(url, method='HEAD')
        publication = availability(head['headers'], observation_start)
        length = int(next(v for k, v in head['headers'].items() if k.lower() == 'content-length'))
        data, index_http = request(url + '.idx')
        index = parse_index(data.decode(), length)
        chosen = next(r for r in index if r['parameter'] == 'APCP' and r['level'] == 'surface' and r['stepDescription'] == f'0-{hour} hour acc fcst')
        raw, receipt = request(url, (chosen['offset'], chosen['endOffset']))
        decoded = decode_message(raw, run, hour)
        if decoded['grib']['stepType'] != 'accum' or decoded['grib']['startStep'] != 0 or decoded['grib']['units'] != 'kg m**-2':
            raise ValueError('APCP_COMMON_ORIGIN_OR_UNITS_MISMATCH')
        from eccodes import codes_new_from_message, codes_get, codes_release
        h = codes_new_from_message(raw)
        try: packing_error = (2.0 ** codes_get(h, 'binaryScaleFactor')) * (10.0 ** -codes_get(h, 'decimalScaleFactor')) / 2
        finally: codes_release(h)
        row.update(status='acquired', object=head, availability=publication, indexReceipt=index_http,
                   indexAsset=store(data), index=chosen, source=receipt, rawAsset=store(raw),
                   extractedAsset=store(gzip.compress(canonical(decoded), mtime=0)), packingErrorMm=packing_error,
                   runTime=iso(run), validTime=decoded['validTime'], validRange=decoded['validRange'])
    except Exception as exc:
        row['error'] = f'{type(exc).__name__}: {exc}'
    write_json(path, row)
    print(key, row['status'], flush=True)
    return row


def main():
    cases = []
    for c in read_json(RESEARCH / 'cohort.json')['candidates']:
        if c['tier'] != 'initial': continue
        manifest = read_json(RESEARCH / 'exports-spatial' / (c['id'] + '.json'))
        e = __import__('json').loads(gzip.decompress(object_bytes(manifest['asset'])))
        run = instant(next(s['issuedAt'] for s in e['series'] if s['model'] == 'gfs-original-2022'))
        start, end = [instant(e['requestedRange'][k]) for k in ['start', 'end']]
        # Before/after margins also cover the pre-registered SunCalc-65/+50 model range.
        first = int((start-run).total_seconds() // 3600) - 1
        last = int((end-run).total_seconds() // 3600) + 2
        cases.append({'caseId': c['id'], 'target': e['target'], 'run': run,
                      'start': start, 'hours': list(range(first, last + 1))})
    unique = {}
    for c in cases:
        for hour in c['hours']:
            key = (c['run'], hour)
            unique[key] = min(unique.get(key, c['start']), c['start'])
    with ThreadPoolExecutor(max_workers=4) as pool:
        receipts = list(pool.map(acquire, [(r,h,s) for (r,h),s in sorted(unique.items())]))
    by_key = {r['id']: r for r in receipts}
    results = []
    for c in cases:
        samples = []
        for hour in c['hours'][1:]:
            pair = [by_key[f"{c['run']:%Y%m%d%H}-f{h:03d}"] for h in [hour-1, hour]]
            if any(r['status'] != 'acquired' for r in pair):
                samples.append({'state': 'missing', 'validTime': iso(c['run']+dt.timedelta(hours=hour)), 'reason': 'raw-hourly-acquisition-failed'})
                continue
            a,b = [__import__('json').loads(gzip.decompress(object_bytes(r['extractedAsset']))) for r in pair]
            if a['coordinates'] != b['coordinates']: raise ValueError('APCP_NATIVE_GRID_CHANGED')
            target = c['target']
            i = min(range(len(a['coordinates'])), key=lambda i: (a['coordinates'][i][0]-target['latitude'])**2 +
                    (__import__('math').cos(__import__('math').radians(target['latitude']))*(a['coordinates'][i][1]-target['longitude']))**2)
            av,bv = a['values'][i], b['values'][i]
            tolerance = sum(r['packingErrorMm'] for r in pair) + 1e-6
            delta = None if av is None or bv is None else bv-av
            state = 'missing' if delta is None or delta < -tolerance else 'ok'
            samples.append({'state': state, 'valueMm': max(0,delta) if state=='ok' else None,
                'unclampedDifferenceMm': delta, 'packingToleranceMm': tolerance,
                'roundingCorrectionMm': -delta if state=='ok' and delta<0 else 0,
                'validTime': b['validTime'], 'validRange': {'start':a['validTime'],'end':b['validTime']},
                'nativeCell': a['coordinates'][i], 'inputs': [r['id'] for r in pair],
                'derivation': 'same-run same-native-cell 0..lead cumulative difference; kg/m2 = mm liquid water',
                'reason': 'negative-beyond-packing-error' if state=='missing' else None})
        results.append({'caseId':c['caseId'],'runTime':iso(c['run']),'samples':samples})
    write_json(OUT / 'index.json', {'version':'t09-hourly-apcp-v1','rawObjects':len(receipts),
        'acquired':sum(r['status']=='acquired' for r in receipts),'cases':results,
        't03FilesModified':False,'retrievalTimeIsNotPublication':True})


if __name__=='__main__': main()
