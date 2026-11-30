"""Small synthetic freeze/snapshot round trip; no real labels, DB or providers."""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from common import ROOT, canonical, digest
from freeze_parameters import create_parameter_freeze
from execution_snapshot import build_snapshot, verify_snapshot, file_digest


class SyntheticInfrastructure(unittest.TestCase):
    def test_real_wrapper_import_does_not_create_snapshot_bytecode(self):
        with tempfile.TemporaryDirectory(prefix='hikari-wrapper-no-bytecode-') as temporary:
            base=Path(temporary);snapshot=base/'snapshot';scripts=snapshot/'scripts/interpretation-evaluation';scripts.mkdir(parents=True)
            source=snapshot/'src/server/journal/model/supervisor.py';source.parent.mkdir(parents=True)
            shutil.copy2(ROOT/'src/server/journal/model/supervisor.py',source)
            wrapper=scripts/'runtime_probe_supervisor.py';shutil.copy2(ROOT/'scripts/interpretation-evaluation/runtime_probe_supervisor.py',wrapper)
            (scripts/'probe-config.json').write_text(json.dumps({'sourceSupervisor':str(source),'sourceSha256':file_digest(source),'isolateInvocations':False}))
            auth=base/'external-auth';auth.mkdir(mode=0o700)
            request={'operation':'recover','timeoutMs':1000,'runtime':{'authDirectory':str(auth)}}
            result=subprocess.run(['/usr/bin/python3','-I','-S','-u',str(wrapper)],input=json.dumps(request)+'\n',capture_output=True,text=True,cwd=snapshot,check=True)
            events=[json.loads(line) for line in result.stdout.splitlines()]
            self.assertEqual(events,[{'type':'result','result':{'recoveredRuns':0,'retainedConflictRuns':0}}])
            report=json.loads((scripts/'safe-report.json').read_text())
            self.assertEqual(report['phases'],[]);self.assertFalse(report['dispatchReady'])
            self.assertEqual(list(snapshot.rglob('__pycache__')),[])
            print(json.dumps({'realWrapperImported':True,'providerInferenceCalls':0,'cliProcessesStarted':0,'snapshotBytecodeFiles':0}))

    def test_recheck_requires_frozen_root_before_reading_labels(self):
        import recheck_metrics
        with patch.object(sys,'argv',['recheck_metrics.py','independent']), \
             patch('evaluate_models.check_freeze',side_effect=ValueError('INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT')) as guard, \
             patch.object(recheck_metrics,'read_json',side_effect=AssertionError('LABELS_READ_BEFORE_GUARD')) as read:
            with self.assertRaisesRegex(ValueError,'INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT'):
                recheck_metrics.main()
            guard.assert_called_once_with()
            read.assert_not_called()

    def test_complete_freeze_snapshot_node_python_and_drift_boundaries(self):
        with tempfile.TemporaryDirectory(prefix='hikari-synthetic-freeze-') as temporary:
            base=Path(temporary).resolve();repo=base/'repo';research=repo/'research/interpretation';cache=base/'cache'
            scripts=repo/'scripts/interpretation-evaluation';scripts.mkdir(parents=True);cache.mkdir()
            site=base/'synthetic-site';site.mkdir();(site/'synthetic_dep.py').write_text('FROZEN=True\n')
            (repo/'node_modules').mkdir();node=Path(shutil.which('node')).resolve();python=Path(sys.executable).resolve()
            def put(name,value):
                path=research/name;path.parent.mkdir(parents=True,exist_ok=True)
                path.write_bytes(canonical(value) if not isinstance(value,bytes) else value)
                return path
            for name in ['common.py','execution_snapshot.py','frozen_parameters.ts','independent_execution.ts','public_state_guard.ts']:
                shutil.copy2(ROOT/'scripts/interpretation-evaluation'/name,scripts/name)
            for name in ['src/domain/photography/sunset.ts','src/domain/photography/sunset-input.ts','src/domain/photography/evidence-types.ts','src/domain/photography/fusion/index.ts','src/domain/photography/sunset-physics/index.ts']:
                path=repo/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_text('export const synthetic=true;\n')
            supervisor=repo/'src/server/journal/model/supervisor.py';supervisor.parent.mkdir(parents=True,exist_ok=True);supervisor.write_text('# synthetic; never invoked\n')
            methods=repo/'src/domain/photography/sunset-physics/methods.md';methods.write_text('Synthetic method fixture\n')
            (repo/'package.json').write_text('{"type":"module"}\n');(repo/'pnpm-lock.yaml').write_text('synthetic: true\n');(repo/'tsconfig.json').write_text('{}\n')
            compile_code=r'''
const {createRequire}=require('node:module'),{buildSync}=createRequire(require.resolve('tsx'))('esbuild'),path=require('node:path');
const directory=path.resolve(process.argv[1],'scripts/interpretation-evaluation');
const result=buildSync({stdin:{contents:"export {assertFrozenParameters} from './frozen_parameters'; export {createPublicStateGuard,guardedInvocation} from './public_state_guard';",resolveDir:directory,sourcefile:'synthetic-entry.ts'},
 bundle:true,platform:'node',format:'esm',target:'node24',outfile:path.join(directory,'infra-bundle.mjs'),metafile:true,absWorkingDir:process.argv[1]});
const imports=Object.values(result.metafile.outputs).flatMap(output=>output.imports);
if(imports.some(entry=>!entry.path.startsWith('node:')))throw Error('LIVE_DEPENDENCY_ESCAPES_BUNDLE');
console.log(JSON.stringify({bundledSourceCount:Object.keys(result.metafile.inputs).length,externalImports:imports.map(entry=>entry.path)}));
'''
            compiled=subprocess.run([str(node),'-e',compile_code,str(repo)],cwd=ROOT,capture_output=True,text=True)
            self.assertEqual(compiled.returncode,0,compiled.stderr)
            self.assertGreater(json.loads(compiled.stdout)['bundledSourceCount'],2)
            probe=r'''
import fs from 'node:fs';import {syncBuiltinESMExports} from 'node:module';import {resolve} from 'node:path';
import {assertFrozenParameters,createPublicStateGuard,guardedInvocation} from './infra-bundle.mjs';
let labelReads=0;const original=fs.readFileSync;
fs.readFileSync=function(path,...rest){if(String(path).endsWith('/labels/independent.json'))labelReads++;return original.call(this,path,...rest)};syncBuiltinESMExports();
if(process.argv.includes('--expect-denied')){
 try{assertFrozenParameters();throw Error('UNFROZEN_ROOT_WAS_ACCEPTED');}catch(error){
  if(error.message!=='INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT'||labelReads!==0)throw error;
  console.log(JSON.stringify({outsideRootRejected:true,labelReads:0}));
 }
}else{
 const frozen=assertFrozenParameters(),path=resolve('research/interpretation/evaluation/external-runtime-contract.json');
 const state={configSha256:'a'.repeat(64),knowledgeSha256:'b'.repeat(64)},guard=createPublicStateGuard({contractPath:path,contractSha256:frozen.sealedFiles['evaluation/external-runtime-contract.json'],readState:async()=>state});
 let invocations=0,captures=0;
 await guardedInvocation(guard,async()=>{invocations++;return {usage:{totalTokens:7}}},()=>{captures++});
 fs.readFileSync(resolve('research/interpretation/labels/independent.json'));
 console.log(JSON.stringify({nodeRootBound:true,syntheticLabelReadAfterGuard:labelReads>0,invocations,captures,publicChecks:guard.checks.map(c=>c.passed),externalSecretAvailable:!!process.env.SYNTHETIC_RUNTIME_SECRET}));
}
'''
            (scripts/'probe.mjs').write_text(probe)
            (scripts/'probe.py').write_text('import json;from pathlib import Path;from common import ROOT,digest;from execution_snapshot import assert_independent_execution;import synthetic_dep;assert_independent_execution(digest((ROOT/"research/interpretation/evaluation/parameter-freeze.json").read_bytes()));print(json.dumps({"pythonRootBound":True,"frozenDependency":synthetic_dep.FROZEN}))\n')
            secret='synthetic-secret-never-copied';dotenv=base/'external.env';dotenv.write_text('SYNTHETIC_RUNTIME_SECRET='+secret+'\n');dotenv.chmod(0o600)
            auth=base/'auth';auth.mkdir(mode=0o700);(auth/'auth.json').write_text(secret);(auth/'auth.json').chmod(0o600)
            external={'synthetic':True,'publicState':{'configSha256':'a'*64,'knowledgeSha256':'b'*64},
                      'node':{'executable':str(node),'sha256':file_digest(node)},'dotenvFiles':[{'path':str(dotenv),'sha256':file_digest(dotenv)}],
                      'codex':{'resources':[{'executable':str(node),'executableSha256':file_digest(node),'authDirectory':str(auth)}]}}
            external_path=put('evaluation/external-runtime-contract.json',external)
            parameters={'synthetic':True,'parameterVersion':'synthetic-v1'};parameter_path=put('evaluation/physical-parameters.json',parameters)
            generic=['T09-PROTOCOL.md','evaluation/fusion-parameters.json','evaluation/parameter-classification.json','evaluation/calibration-grid-v1.json',
                     'evaluation/extent-calibration-v2.json','evaluation/extent-calibration-v3.json','evaluation/photography-case-review.json',
                     'evaluation/calibration-fusion-sensitivity.json','evaluation/calibration-models.json.gz','evaluation/camera-support.json',
                     'evaluation/hourly-precipitation/index.json','evaluation/engineering-parameters.json','evaluation/geometry-domain-parameters.json',
                     'evaluation/independent-models.json.gz','input-support-audit.json','evaluation/input-verification.json']
            for name in generic:put(name,{'synthetic':True})
            put('evaluation/normal-calibration-verification.json',{'rows':[{'synthetic':True}]*32,'contradictionCount':0,'parameters':parameters})
            label=put('labels/independent.json',{'syntheticMarkerOnly':True});put('labels/freeze.json',{'files':{'labels/independent.json':file_digest(label)}})
            cases=[{'id':'SYNTHETIC-'+str(index),'split':'calibration'} for index in range(8)]
            put('evaluation/ai-cohort.json',{'orderedCases':cases});series='ai-synthetic'
            for index,case in enumerate(cases):
                row={'synthetic':True,'physicalSelectionSha256':file_digest(parameter_path),'validatorVersion':'synthetic-validator'}
                if index<2:
                    original=put('evaluation/original/'+case['id']+'.json',{'syntheticOriginal':True})
                    row.update({'kind':'revalidated-reference' if index==0 else 'failed-reference','original':{'manifest':{'path':str(original.relative_to(research)),'sha256':file_digest(original)}}})
                put('evaluation/'+series+'/'+case['id']+'.json',row)
            sources={str(path.relative_to(repo)):file_digest(path) for path in scripts.iterdir() if path.is_file()}
            metadata={'series':series,'validatorVersion':'synthetic-validator','sourceSha256':sources,
                      'externalRuntimeContract':{'path':'evaluation/external-runtime-contract.json','sha256':file_digest(external_path)}}
            put('evaluation/ai-series.json',metadata);put('evaluation/'+series+'/series.json',metadata)
            (cache/'objects').mkdir();(cache/'objects/synthetic-input').write_text('opaque synthetic weather bytes')
            private=cache/'T09'/series/'case-diagnostics';private.mkdir(parents=True);(private/'raw.bin').write_text(secret)
            with contextlib.redirect_stdout(io.StringIO()):frozen=create_parameter_freeze(repo,research,frozen_at='2000-01-01T00:00:00Z')
            self.assertIn('evaluation/original/SYNTHETIC-1.json',frozen['sealedFiles'])
            with self.assertRaisesRegex(ValueError,'PARAMETER_FREEZE_ALREADY_EXISTS'):create_parameter_freeze(repo,research)
            env=dict(os.environ);env.pop('HIKARI_EVALUATION_SNAPSHOT_ROOT',None)
            denied=subprocess.run([str(node),str(scripts/'probe.mjs'),'--expect-denied'],cwd=repo,env=env,capture_output=True,text=True,check=True)
            self.assertEqual(json.loads(denied.stdout),{'outsideRootRejected':True,'labelReads':0})
            original=(repo/'src/domain/photography/sunset.ts').read_bytes();(repo/'src/domain/photography/sunset.ts').write_text('changed')
            arguments={'repo_root':repo,'research_root':research,'cache_root':cache,'python_executable':python,'python_site_packages':site,
                       'created_at':'2000-01-01T00:00:00Z','reserve_bytes':0}
            with self.assertRaisesRegex(ValueError,'PRE_SNAPSHOT_FREEZE_CHANGED'):build_snapshot('copy',**arguments)
            (repo/'src/domain/photography/sunset.ts').write_bytes(original)
            with contextlib.redirect_stdout(io.StringIO()):receipt=build_snapshot('copy',**arguments)
            snapshot=Path(receipt['root']);self.assertLess(receipt['estimatedLogicalBytes'],4*1024**2)
            self.assertEqual(verify_snapshot(snapshot),verify_snapshot(snapshot))
            self.assertFalse(any(p.name in {'external.env','auth.json','raw.bin'} for p in snapshot.rglob('*')))
            launcher=snapshot/'scripts/interpretation-evaluation/execution_snapshot.py'
            def run(kind,entry):
                result=subprocess.run([str(python),str(launcher),'run',str(snapshot),kind,'scripts/interpretation-evaluation/'+entry],capture_output=True,text=True,check=True)
                self.assertNotIn(secret,result.stdout+result.stderr)
                return json.loads(result.stdout.splitlines()[0])
            observed=run('node','probe.mjs');self.assertEqual(observed['publicChecks'],[True,True]);self.assertTrue(observed['externalSecretAvailable'])
            self.assertEqual(observed['captures'],1);self.assertTrue(observed['syntheticLabelReadAfterGuard'])
            self.assertEqual(run('python','probe.py'),{'pythonRootBound':True,'frozenDependency':True})
            # Editing the live worktree cannot change the completed snapshot.
            (repo/'src/domain/photography/sunset.ts').write_text('changed-live-source')
            self.assertTrue(run('node','probe.mjs')['nodeRootBound']);(repo/'src/domain/photography/sunset.ts').write_bytes(original)
            with contextlib.redirect_stdout(io.StringIO()),self.assertRaisesRegex(ValueError,'EXECUTION_SNAPSHOT_ALREADY_EXISTS'):build_snapshot('copy',**arguments)
            bundle=snapshot/'scripts/interpretation-evaluation/infra-bundle.mjs';old=bundle.read_bytes();bundle.write_text('tampered')
            with self.assertRaisesRegex(ValueError,'SNAPSHOT_FILE_CHANGED'):verify_snapshot(snapshot)
            bundle.write_bytes(old);dotenv.write_text('changed external credential')
            with self.assertRaisesRegex(ValueError,'SNAPSHOT_EXTERNAL_FILE_CHANGED'):verify_snapshot(snapshot)
            dotenv.write_text('SYNTHETIC_RUNTIME_SECRET='+secret+'\n');verify_snapshot(snapshot)
            self.proof={'syntheticOnly':True,'actualIndependentLabelsRead':False,'finalProductionFreezeCreated':False,
                        'fixtureLogicalBytes':receipt['estimatedLogicalBytes'],'snapshotFiles':receipt['files'],
                        'outsideRootRejectedBeforeLabelReads':True,'nodeAndPythonFrozenExecution':True,'credentialsRemainExternal':True,
                        'liveSourceAndSnapshotDriftChecked':True,'repeatFreezeAndSnapshotOverwriteRejected':True}
            print(json.dumps(self.proof))


if __name__=='__main__':unittest.main()
