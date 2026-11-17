"""Create the approved v6/v7 series; carry completed cases without resampling."""
import datetime as dt
from pathlib import Path
import shutil
import subprocess
import sys
import re
from common import CACHE, RESEARCH, ROOT, digest, read_json, write_json
from freeze_parameters import frozen_source_files


def main():
    series=sys.argv[1] if len(sys.argv)>1 else 'ai-v8'
    if not re.fullmatch(r'ai-[a-z0-9-]{1,24}',series):raise ValueError('INVALID_AI_SERIES')
    target=RESEARCH/'evaluation'/series/'series.json'
    if target.exists():raise ValueError('AI_SERIES_ALREADY_EXISTS')
    accepted=Path('/Users/jay/Library/Caches/HikariDaily/interpretation-evaluation/T08A/journal-prompts-v6-e6-r2/verification-manifest.json')
    if digest(accepted.read_bytes())!='209d3e8755a39001b6b8af9f0dfc748cadbf6777a5433f636ee33350ab93260a':raise ValueError('ACCEPTED_T08A_EVIDENCE_CHANGED')
    prior=read_json(accepted)['dependencySourceSha256']
    source=dict(prior);schema='src/domain/schemas/index.ts'
    source[schema]='93d2389613deb68e1d73c60acc3a8f99a52a0dda6e1489ea69ede4f782dd6ff1'
    for name,expected in source.items():
        if digest((ROOT/name).read_bytes())!=expected:raise ValueError('ACCEPTED_DEPENDENCY_CHANGED:'+name)
    source.update({name:digest((ROOT/name).read_bytes()) for name in ['tests/fixtures/journal-generation/legacy-v4-corrections.json','tests/unit/interpretation-evaluation.test.ts','tests/unit/interpretation-evaluation-infrastructure.test.ts','src/domain/photography/sunset-physics/methods.md']})
    source=frozen_source_files({'sourceSha256':source})
    final=series=='ai-v9-frozen';carried=[];previous='ai-v8' if final else 'ai-v7a'
    for case in read_json(RESEARCH/'evaluation/ai-cohort.json')['orderedCases'][:8 if final else 5]:
        name='evaluation/'+previous+'/'+case['id']+'.json';path=RESEARCH/name;row=read_json(path)
        if row['caseId']!=case['id'] or row['split']!='calibration':raise ValueError('CARRIED_CASE_CHANGED')
        carried.append({'caseId':case['id'],'manifest':{'path':name,'sha256':digest(path.read_bytes())},
                        'effectiveStatus':row.get('effectiveStatus') or row['status'],
                        'actualPromptVersion':row.get('effectivePromptVersion') or row['promptVersion'],
                        'originalSeries':row['series'],'validatorVersion':row.get('effectiveValidatorVersion') or row['validatorVersion'],
                        'originalRunIdentity':row.get('originalRunIdentity') or '/'.join([row['series'],row['runTag'],row['caseId']])})
    public_verification=RESEARCH/'evaluation'/series/'public-state-reverification.json'
    verification=read_json(public_verification)
    if verification['contractSha256']!=digest((RESEARCH/'evaluation/external-runtime-contract.json').read_bytes()):raise ValueError('PUBLIC_STATE_VERIFICATION_CHANGED')
    record={'version':'t09-final-frozen-execution-series-v1' if final else 't09-ai-structured-recovery-series-v1','series':series,'executionState':'ready-for-provider-calls',
            'diagnosticTracing':True,'selectedAt':dt.datetime.now(dt.timezone.utc).isoformat(),
            'promptVersion':'journal-prompts-v6','validatorVersion':'journal-validator-v7','wireVersion':'journal-ai-analysis-v2',
            'summaryVersion':'journal-evidence-summary-v2','normalImplementationCommit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),
            'requestedModel':'gpt-6-luna','requestedEffort':'max','siteConfigVersion':3,'maximumAnalysisCallsPerTask':2,
            'perCallTimeoutMs':600000,'taskDurationBudgetMs':1800000,
            'cohortSha256':digest((RESEARCH/'evaluation/ai-cohort.json').read_bytes()),
            'physicalParametersSha256':digest((RESEARCH/'evaluation/physical-parameters.json').read_bytes()),
            'protocolSha256':digest((RESEARCH/'T09-PROTOCOL.md').read_bytes()),
            'physicalParameterValidationVersion':'physical-sunset-parameter-validation-v2',
            'externalRuntimeContract':{'path':'evaluation/external-runtime-contract.json','sha256':digest((RESEARCH/'evaluation/external-runtime-contract.json').read_bytes())},
            'publicStateVerification':{'path':str(public_verification.relative_to(RESEARCH)),'sha256':digest(public_verification.read_bytes())},
            'carriedCases':carried,'carriedSourceSeries':{'path':'evaluation/'+previous+'/series.json','sha256':digest((RESEARCH/'evaluation'/previous/'series.json').read_bytes())},
            'sourceSha256':source,'acceptedT08A':{'path':str(accepted),'sha256':digest(accepted.read_bytes()),'verifiedFiles':len(prior)},
            'approvedDependencyChange':{'path':schema,'beforeSha256':prior[schema],'sha256':source[schema],'reason':'T11 nullable film type/sensitivity; no calculation change'},
            'legacyCases':[{'id':'OLUOL-2022-04-02','originalSeries':'ai-v4','expectedResponseIndex':0},
                           {'id':'OLDLR-2022-04-02','originalSeries':'ai-v5','expectedResponseIndex':None},
                           {'id':'OLUOL-2022-05-02','originalSeries':'ai-v6-recovery','expectedResponseIndex':0}],
            'recoveryPolicy':'Carry all eight completed calibration manifests unchanged; fixed eight independent cases only after freeze. Same local600s timeouts may be preserved then non-inference recovery/catalog health precedes next original-order case; new failure/auth/config drift pauses. No resampling.' if final else 'Carry first five completed cases unchanged; one authorized run for remaining three calibration cases in original order, then fixed eight independent cases after freeze. Semantic failures count/continue; environment failures stop; no resampling',
            'executionOnlyCorrection':'Disable Python bytecode writes before real supervisor import; keep strict snapshot inventory. No parameter, numerical, prompt or validator change; prior ai-v8 calls retain original source identity.' if final else None,
            'usagePolicy':'Original runs deduplicated; six original unknown usages remain null; technical probe902 reported separately'}
    write_json(target,record);write_json(RESEARCH/'evaluation'/('ai-series-'+series+'.json'),record);write_json(RESEARCH/'evaluation/ai-series.json',record)
    for item in carried:
        out=target.parent/(item['caseId']+'.json');shutil.copy2(RESEARCH/item['manifest']['path'],out)
        if digest(out.read_bytes())!=item['manifest']['sha256']:raise ValueError('CARRIED_MANIFEST_COPY_CHANGED')
    identity=digest(target.read_bytes());snapshot=CACHE/'T09/calibration-source-snapshots'/identity
    snapshot.mkdir(parents=True,exist_ok=False)
    for name,expected in source.items():
        out=snapshot/name;out.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(ROOT/name,out)
        if digest(out.read_bytes())!=expected:raise ValueError('CALIBRATION_SOURCE_COPY_CHANGED:'+name)
    shutil.copy2(target,snapshot/'series.json')
    print(__import__('json').dumps({'series':series,'sha256':identity,'sourceFiles':len(source),'sourceSnapshot':str(snapshot),'externalRuntimeContract':record['externalRuntimeContract']}))


if __name__=='__main__':main()
