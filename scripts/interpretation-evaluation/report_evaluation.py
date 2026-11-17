"""Report frozen results and select image checks; never fit or alter parameters."""
import datetime as dt
import gzip
import json
from pathlib import Path
import sys
from collections import defaultdict
from common import CACHE, RESEARCH, digest, instant, read_json, write_json
from evaluate_models import check_freeze


def original_usage():
    unique={};strata=defaultdict(lambda:{'runs':0,'accepted':0,'providerCalls':0})
    for path in sorted((RESEARCH/'evaluation').glob('ai*/*.json')):
        manifest=read_json(path)
        if manifest.get('version')!='t09-ai-actual-run-v1':continue
        asset=manifest['asset'];raw=(CACHE/asset['cachePath']).read_bytes()
        if digest(raw)!=asset['sha256']:raise ValueError('ORIGINAL_AI_ASSET_CHANGED')
        record=json.loads(gzip.decompress(raw));audit=record['outcome'].get('audit') or {}
        identity='/'.join([record['series'],record['runTag'],record['caseId']]) if record.get('series') and record.get('runTag') else 'legacy-asset/'+asset['sha256']
        item={'runIdentity':identity,'asset':asset,'providerCalls':manifest['calls'],'runs':manifest.get('runs') or [],
              'status':manifest['status'],'failure':manifest.get('code'),
              'analysisChecks':audit.get('analysisChecks'),
              'corrections':[p['input'].get('correction') for p in audit.get('prompts',[])],
              'promptVersion':record.get('promptVersion') or audit.get('promptVersion'),
              'validatorVersion':record.get('validatorVersion') or (audit.get('analysisChecks') or audit.get('checks') or {}).get('version')}
        if identity in unique and unique[identity]!=item:raise ValueError('ORIGINAL_RUN_ACCOUNTING_CONFLICT')
        unique[identity]=item
    known={key:0 for key in ['inputTokens','outputTokens','totalTokens']};unknown=0
    for item in unique.values():
        unknown+=max(0,item['providerCalls']-len(item['runs']))
        for run in item['runs']:
            usage=run.get('usage') or {};unknown+=usage.get('totalTokens') is None
            for key in known:known[key]+=usage.get(key) or 0
        key=f"{item['promptVersion']} / {item['validatorVersion']}";row=strata[key]
        row['runs']+=1;row['accepted']+=item['status']=='succeeded';row['providerCalls']+=item['providerCalls']
    probe_path=RESEARCH/'evaluation/ai-v6/technical-runtime-probe.json'
    probe=read_json(probe_path)['outcome']['usage']
    return {'runs':list(unique.values()),'providerCalls':sum(r['providerCalls'] for r in unique.values()),
            'knownCohortTokenSubtotal':known,'unknownUsageExecutions':unknown,
            'totalTokens':None if unknown else known['totalTokens']+probe['totalTokens'],
            'technicalProbe':{'cohortMember':False,'usage':probe,'sha256':digest(probe_path.read_bytes())},
            'knownTotalIncludingProbe':known['totalTokens']+probe['totalTokens'],'strata':dict(strata)}


def select_images(result):
    selection=[]
    for code in ['TP','TN','FP','FN']:
        def classify(row):
            truth=row['truth']['occurred'];pred=row['physical']['occurred']
            if truth is None or pred is None:return None
            return 'TP' if truth and pred else 'FN' if truth else 'FP' if pred else 'TN'
        candidate=next((r for r in result['rows'] if classify(r)==code),None)
        if candidate:selection.append((code,candidate))
    positive=[r for r in result['rows'] if r['truth']['occurred'] is True and r['commonGeometry']['physical'] is not None]
    if positive:selection.append(('largest-common-area-error',max(positive,key=lambda r:r['commonGeometry']['physical']['imageAreaAbsoluteError'])))
    rows=[]
    for code,row in selection:
        frames=row['truth']['evidenceFrames'];region=row['truth'].get('region')
        target=instant(row['truth']['observedPeakUtc']) if row['truth'].get('observedPeakUtc') else instant(row['rangeUtc']['start'])+(instant(row['rangeUtc']['end'])-instant(row['rangeUtc']['start']))/2
        frame=next((f for f in frames if region and f['sha256']==region['frameSha256']),None) or min(frames,key=lambda f:abs((instant(f['utc'])-target).total_seconds()))
        asset={'cachePath':'objects/'+frame['sha256'][:2]+'/'+frame['sha256'],'sha256':frame['sha256']}
        if digest((CACHE/asset['cachePath']).read_bytes())!=asset['sha256']:raise ValueError('REVIEW_IMAGE_CHANGED')
        rows.append({'class':code,'caseId':row['caseId'],'intervalId':row['intervalId'],'frame':frame,'asset':asset,
                     'truth':row['truth']['strength'],'physical':row['physical']['strength'],'baseline':row['baseline']['strength'],
                     'geometrySupport':row['geometrySupport'],'commonGeometry':row['commonGeometry'],
                     'review':{'status':'pending-agent-image-review','independentHumanReview':False,'labelsChanged':False}})
    return {'rule':'First physical TP/TN/FP/FN in frozen interval order plus largest common-view area absolute error; positive region frame or nearest fixed representative/midpoint; no fitting',
            'split':'independent','frames':rows}


def number(value):
    return 'unknown' if value is None else f'{value:.4f}' if isinstance(value,float) else str(value)


def main():
    frozen=check_freeze()  # Root/source/seal guard precedes any independent result or label semantics.
    evaluation=RESEARCH/'evaluation';independent=read_json(evaluation/'independent-results.json')
    selected=evaluation/'independent-manual-review-selection.json'
    if len(sys.argv)>1 and sys.argv[1]=='select':
        if selected.exists():raise ValueError('INDEPENDENT_REVIEW_SELECTION_ALREADY_EXISTS')
        write_json(selected,select_images(independent));print(json.dumps({'selection':str(selected)}));return
    review=read_json(selected)
    if any(r['review']['status']!='reviewed-original-image' for r in review['frames']):raise ValueError('INDEPENDENT_IMAGE_REVIEW_PENDING')
    calibration=read_json(evaluation/'calibration-results.json')
    fusion={split:read_json(evaluation/(split+'-fusion-sensitivity.json')) for split in ['calibration','independent']}
    if any(not value['completeCohort'] or value['evaluatedCases']!=8 for value in fusion.values()):raise ValueError('AI_COHORT_INCOMPLETE')
    if len(calibration['rows'])+len(independent['rows'])!=84:raise ValueError('FROZEN_INTERVAL_DENOMINATOR_CHANGED')
    usage=original_usage();report={'version':'t09-final-quantitative-report-v1','createdAt':dt.datetime.now(dt.timezone.utc).isoformat(),
        'status':'submitted-for-parent-acceptance','parameterFreezeSha256':digest((evaluation/'parameter-freeze.json').read_bytes()),
        'snapshotRoot':str(RESEARCH.parents[1]),'physicalParameters':frozen['physicalParameters'],'fusionParameters':frozen['fusionParameters'],
        'physicalAndBaseline':{split:{k:value[k] for k in ['physical','baseline','clusterBootstrap95','bootstrap','wholeWindow']} for split,value in [('calibration',calibration),('independent',independent)]},
        'ai':fusion,'aiOutputVerification':read_json(evaluation/'ai-output-verification.json'),
        'originalUsage':usage,'imageReview':review,'calibrationImageReview':read_json(evaluation/'calibration-manual-review-selection.json'),
        'facts':['64 station-days / 84 intervals; calibration and independent each32 station-days /42 intervals',
                 'Observed strength classes3/4 absent; high-grade calibration unverified',
                 'Whole-window observed strength is a lower bound and whole-window negatives absent; fusion optimum unidentified',
                 'Physical/camera full view and shared known baseline view have distinct denominators',
                 'Range/area error deterioration is retained; independent results never select parameters',
                 'Labels are model-assisted/agent-reviewed; no independent human review',
                 'Six historical network-call usages remain unknown; technical probe is separate from cohort'],
        'verification':{split:read_json(evaluation/(split+'-metric-recheck.json')) for split in ['calibration','independent']}}
    write_json(evaluation/'final-report.json',report)
    lines=['# T09 模型与融合定量对照','',
        '采用校准集选择的亮度、前两档等级阈值及范围阈值，随后冻结全部参数、协议和源码，在内容寻址APFS clone内进行独立评估。独立结果不回流选参。','',
        '全部64站点日、84冻结区间进入评价，覆盖德国西北部2022年4至7月的OLUOL、OLDLR、ESENS、LEEER四站；校准与独立各32站点日、42区间。模型等级1–5对应观测强度0–4。bootstrap按站点日聚类，2000次、seed=20261117。','',
        '|指标|校准物理|校准基线|独立物理|独立基线|','|---|---:|---:|---:|---:|']
    columns=[calibration['physical'],calibration['baseline'],independent['physical'],independent['baseline']]
    fields=[('语义已知区间','semanticKnown'),('语义未知区间','semanticUnknown'),('模型未知（已知标签）','modelUnknownKnownLabels'),('误报率','falsePositiveRate'),('漏报率','falseNegativeRate'),
            ('站点日等权平衡准确率','stationDayBalancedAccuracy'),('强弱MAE','ordinalMAE'),('共同视野正例分母','commonViewKnown'),('共同视野方向IoU','commonViewDirectionIoU'),
            ('共同视野像素IoU','commonViewPixelIoU'),('共同视野面积MAE','commonViewImageAreaMAE'),('新模型完整视野面积MAE/基线共同域面积MAE','imageAreaMAE'),
            ('平均共同相机视野比例','meanCommonVisibleFraction'),('真实着色区域被共同域覆盖比例','meanTruthCoveredByCommonView'),('正证据帧召回','positiveEvidenceFrameRecall'),
            ('阴性区间着色时间比例','negativeColoredTimeFraction'),('代表证据时刻绝对偏差（min）','representativePeakAbsoluteMinutes')]
    lines += ['|'+label+'|'+'|'.join(number(c[key]) for c in columns)+'|' for label,key in fields]
    lines += ['','TP/FP/FN/TN：'+json.dumps({split:{m:v[m]['confusion'] for m in ['physical','baseline']} for split,v in [('calibration',calibration),('independent',independent)]},ensure_ascii=False),'',
        '方向/面积的主比较使用双方已知cell与同一OCam有效mask的交集；共同视野覆盖比例见表。完整视野误差与共同域误差分别保留。面积误差数值越低越好；发生和方向改善不能抵消范围误差变差。', '',
        '逐指标95%区间及物理减基线的配对差见[evaluation/final-report.json](evaluation/final-report.json)。强度标签仅覆盖0/1/2；起止和完整事件峰值删失，时刻指标只对照已审阅代表证据。','',
        '|AI子样本|已评价/固定分母|有效分析|失败|','|---|---:|---:|---:|']
    for split,v in fusion.items():lines.append(f"|{split}|{v['evaluatedCases']}/8|{v['successes']}|{v['failures']}|")
    lines+=['','AI按实际prompt/validator分层，legacy有效来源与原始失败分开保存。单位字符串与实质数值/作用域错误分别记录；不把CLI正常退出计为分析成功。','',
        '融合物理权重0.8/上限0.4、画面权重0.35/上限1.25保留工程值。整窗无负例且强弱为下界，单边缺口不能识别双向误差最优值。三题材17个参数、8案例×13设置及具体取舍保存在摄影案例审查中。','',
        f"原始cohort调用共{usage['providerCalls']}次，已知tokens小计{usage['knownCohortTokenSubtotal']['totalTokens']}；单列技术probe902tokens。含probe已知小计{usage['knownTotalIncludingProbe']}；{usage['unknownUsageExecutions']}次原始调用用量未知，整体totalTokens={usage['totalTokens']}。引用与重验不重复计量。",'',
        '原始影像逐例检查及典型TP/TN/FP/FN、最大范围误差案例见[evaluation/independent-manual-review-selection.json](evaluation/independent-manual-review-selection.json)。标签保持原件，agent复核不称为独立人工标注。','',
        '方法、真实GFS适配、许可/来源边界与重跑入口见[T09-METHODS.md](T09-METHODS.md)、[T09-PROTOCOL.md](T09-PROTOCOL.md)、[SOURCES.md](SOURCES.md)和[RESULTS.md](RESULTS.md)。','',
        f"参数冻结SHA：`{report['parameterFreezeSha256']}`。执行根：`{report['snapshotRoot']}`。"]
    (RESEARCH/'T09-RESULTS.md').write_text('\n'.join(lines)+'\n')
    print(json.dumps({'report':str(evaluation/'final-report.json'),'sha256':digest((evaluation/'final-report.json').read_bytes()),'knownTokens':usage['knownTotalIncludingProbe'],'totalTokens':usage['totalTokens']}))


if __name__=='__main__':main()
