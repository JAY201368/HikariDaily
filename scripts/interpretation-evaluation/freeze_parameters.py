"""Seal calibration artifacts before opening independent observation labels."""
import datetime as dt
import json
import re
from pathlib import Path
from common import RESEARCH, ROOT, canonical, digest, read_json, write_json


def local_source_closure(paths, root=ROOT):
    """Seal relative TS imports, including re-exports and literal dynamic imports."""
    root=root.resolve();pending=[Path(p).resolve() for p in paths];found=set()
    imports=re.compile(r'''(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)["'](\.[^"']+)["']''')
    while pending:
        path=pending.pop()
        if path in found:continue
        if not path.is_relative_to(root) or not path.is_file():raise ValueError('FREEZE_SOURCE_MISSING:'+str(path))
        found.add(path)
        if path.suffix not in {'.ts','.tsx','.js','.jsx','.mjs','.cjs'}:continue
        for name in imports.findall(path.read_text()):
            base=path.parent/name
            candidates=[base]+[Path(str(base)+ext) for ext in ('.ts','.tsx','.js','.jsx','.mjs','.cjs')]+[base/('index'+ext) for ext in ('.ts','.tsx','.js','.jsx','.mjs','.cjs')]
            dependency=next((p.resolve() for p in candidates if p.is_file()),None)
            if dependency is None:raise ValueError('FREEZE_LOCAL_IMPORT_UNRESOLVED:'+str(path)+':'+name)
            pending.append(dependency)
    return sorted(found)


def frozen_source_files(series_record, root=ROOT):
    """Bind the AI invocation sources and all local model/fact dependencies."""
    root=root.resolve()
    source_files=list((root/'src/domain/photography/sunset-physics').glob('*.ts'))+[
        root/'src/domain/photography/sunset.ts',root/'src/domain/photography/sunset-input.ts',
        root/'src/domain/photography/evidence-types.ts',root/'src/domain/photography/fusion/index.ts']
    source_files+=list((root/'scripts/interpretation-evaluation').glob('*.py'))
    source_files+=list((root/'scripts/interpretation-evaluation').glob('*.ts'))
    for name,expected in series_record['sourceSha256'].items():
        path=root/name
        if digest(path.read_bytes())!=expected:raise ValueError('AI_SERIES_SOURCE_CHANGED:'+name)
        source_files.append(path)
    # Codex starts this file through new URL(...), not a TypeScript import.
    source_files += [root/'src/server/journal/model/supervisor.py',root/'src/domain/photography/sunset-physics/methods.md',root/'tsconfig.json',root/'package.json',root/'pnpm-lock.yaml']
    return {str(p.relative_to(root)):digest(p.read_bytes()) for p in local_source_closure(source_files,root)}


def create_parameter_freeze(repo_root=ROOT,research_root=RESEARCH,*,frozen_at=None):
    repo_root=Path(repo_root).resolve();research_root=Path(research_root).resolve()
    path=research_root/'evaluation/parameter-freeze.json'
    if path.exists():raise ValueError('PARAMETER_FREEZE_ALREADY_EXISTS')
    cohort=read_json(research_root/'evaluation/ai-cohort.json')['orderedCases']
    calibration=[c for c in cohort if c['split']=='calibration']
    series_record=read_json(research_root/'evaluation/ai-series.json');series=series_record['series']
    if read_json(research_root/'evaluation'/series/'series.json')!=series_record:raise ValueError('AI_SERIES_MANIFEST_MISMATCH')
    if len(calibration)!=8:raise ValueError('CALIBRATION_AI_COHORT_CHANGED')
    sealed=['T09-PROTOCOL.md','evaluation/physical-parameters.json','evaluation/fusion-parameters.json',
        'evaluation/parameter-classification.json','evaluation/calibration-grid-v1.json','evaluation/extent-calibration-v2.json',
        'evaluation/extent-calibration-v3.json','evaluation/photography-case-review.json','evaluation/ai-cohort.json','evaluation/ai-series.json',
        'evaluation/calibration-fusion-sensitivity.json','evaluation/normal-calibration-verification.json',
        'evaluation/calibration-models.json.gz','evaluation/camera-support.json','evaluation/hourly-precipitation/index.json','evaluation/engineering-parameters.json','evaluation/geometry-domain-parameters.json']
    external=series_record.get('externalRuntimeContract')
    if not external or external['path']!='evaluation/external-runtime-contract.json':raise ValueError('FINAL_EXTERNAL_CONTRACT_REQUIRED')
    if digest((research_root/external['path']).read_bytes())!=external['sha256']:raise ValueError('FINAL_EXTERNAL_CONTRACT_CHANGED')
    sealed.append(external['path'])
    sealed.append('evaluation/'+series+'/series.json')
    for descriptor in [series_record.get('publicStateVerification'),series_record.get('carriedSourceSeries'),
                       *[case['manifest'] for case in series_record.get('carriedCases',[])]]:
        if descriptor:
            if digest((research_root/descriptor['path']).read_bytes())!=descriptor['sha256']:raise ValueError('CARRIED_SERIES_REFERENCE_CHANGED')
            sealed.append(descriptor['path'])
    for case in series_record.get('carriedCases',[]):
        if digest((research_root/'evaluation'/series/(case['caseId']+'.json')).read_bytes())!=case['manifest']['sha256']:raise ValueError('CARRIED_CASE_CHANGED')
    if series_record.get('preInvocationManifest'):
        original=series_record['preInvocationManifest'];name=original['path']
        if digest((research_root/name).read_bytes())!=original['sha256']:raise ValueError('AI_PRE_INVOCATION_MANIFEST_CHANGED')
        sealed.append(name)
    parameter_sha=digest((research_root/'evaluation/physical-parameters.json').read_bytes())
    sealed+=['evaluation/independent-models.json.gz','input-support-audit.json','evaluation/input-verification.json']
    sealed += [str(p.relative_to(research_root)) for p in sorted((research_root/'exports-spatial').glob('*.json'))]
    for c in calibration:
        name='evaluation/'+series+'/'+c['id']+'.json';row=read_json(research_root/name)
        if row['physicalSelectionSha256']!=parameter_sha:raise ValueError('AI_USED_DIFFERENT_PHYSICAL_PARAMETERS')
        if (row.get('effectiveValidatorVersion') or row.get('validatorVersion'))!=series_record['validatorVersion']:raise ValueError('AI_EFFECTIVE_VALIDATOR_MISMATCH')
        if row.get('kind') in {'revalidated-reference','failed-reference'}:
            original=row['original']['manifest']
            if digest((research_root/original['path']).read_bytes())!=original['sha256']:raise ValueError('ORIGINAL_AI_MANIFEST_CHANGED')
            sealed.append(original['path'])
        sealed.append(name)
    normal=read_json(research_root/'evaluation/normal-calibration-verification.json')
    if len(normal['rows'])!=32 or normal['contradictionCount']!=0:raise ValueError('NORMAL_MODEL_CONTRADICTION_REMAINS')
    if normal['parameters']!=read_json(research_root/'evaluation/physical-parameters.json'):raise ValueError('NORMAL_VERIFICATION_PARAMETER_MISMATCH')
    source_files=frozen_source_files(series_record,repo_root)
    result={'version':'t09-parameter-freeze-v2','activeAiSeries':series,'status':'sealed-before-independent-label-access',
        'executionSnapshotRequired':True,'executionSnapshotProtocol':'content-addressed-root-v1',
        'frozenAt':frozen_at or dt.datetime.now(dt.timezone.utc).isoformat(),'independentLabelsSemanticallyRead':False,
        'physicalParameters':read_json(research_root/'evaluation/physical-parameters.json'),
        'fusionParameters':read_json(research_root/'evaluation/fusion-parameters.json'),
        'sealedFiles':{name:digest((research_root/name).read_bytes()) for name in sealed},
        't03FrozenFiles':read_json(research_root/'labels/freeze.json')['files'],
        'sourceFiles':source_files,
        'scope':'Germany Northwest April-July2022; physical score calibration0/1/2, extent under semantic constraint; fusion/photo engineering retained',
        'independentUse':'Report only; any later fit requires new independent evidence'}
    write_json(path,result)
    (research_root/'evaluation/parameter-freeze.sha256').write_text(digest(path.read_bytes())+'  parameter-freeze.json\n')
    print(json.dumps({'freeze':str(path),'sha256':digest(path.read_bytes()),'sealedFiles':len(sealed),'sourceFiles':len(result['sourceFiles'])}))

    return result


if __name__=='__main__':create_parameter_freeze()
