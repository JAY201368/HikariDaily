"""Focused statistical/support and independent-label gate regressions."""
import json
import io
from pathlib import Path
import tempfile
import unittest
import subprocess
import sys
from unittest.mock import patch
import evaluate_models
import numpy as np
from PIL import Image
from calibrate_models import day_mean, project_interval, support_ranges, intersection_seconds
from common import digest
from freeze_parameters import local_source_closure
from execution_snapshot import tree_inventory, verify_snapshot, file_digest, copy_snapshot_tree
from common import canonical


class EvaluationContract(unittest.TestCase):
    def test_station_day_clustering_does_not_weight_more_intervals_as_more_days(self):
        self.assertEqual(day_mean([{'caseId':'a','v':0},{'caseId':'a','v':0},{'caseId':'b','v':1}],'v'),.5)

    def test_partial_model_support_remains_unknown(self):
        label={'caseId':'a','intervalId':'i','rangeUtc':{'start':'2022-01-01T00:00:00Z','end':'2022-01-01T00:10:00Z'}}
        frames=[{'range':{'start':'2022-01-01T00:00:00Z','end':'2022-01-01T00:05:00Z'},'score':.9,'at':'2022-01-01T00:02:30Z'},
                {'range':{'start':'2022-01-01T00:05:00Z','end':'2022-01-01T00:10:00Z'},'score':None,'at':'2022-01-01T00:07:30Z'}]
        r=project_interval(label,frames,[.03,.08,.16,.28],.15)
        self.assertIsNone(r['occurred']);self.assertEqual(r['supportSeconds'],300);self.assertEqual(r['knownScoreLowerBound'],.9)

    def test_equal_support_durations_can_have_zero_actual_intersection(self):
        r={'start':'2022-01-01T00:00:00Z','end':'2022-01-01T00:10:00Z'}
        a=[{'range':{'start':r['start'],'end':'2022-01-01T00:05:00Z'},'score':1}]
        b=[{'range':{'start':'2022-01-01T00:05:00Z','end':r['end']},'score':1}]
        self.assertEqual(intersection_seconds(support_ranges(a,r),support_ranges(b,r)),0)

    def test_null_geometry_frame_cannot_be_a_known_zero_area(self):
        self.assertIsNone(evaluate_models.projected_geometry({'region':{'mask':{}}},{'score':None},.001))

    def test_positive_outside_common_view_is_unsupported_instead_of_perfect_iou(self):
        out=io.BytesIO();Image.fromarray(np.array([[0,255]],dtype='uint8')).save(out,format='PNG')
        label={'caseId':'X-2022-01-01','occurred':True,'region':{'mask':{}}}
        physical={'score':.1,'at':'2022-01-01T00:00:00Z','cells':[{'azimuthRange':[0,360],'elevationRange':[0,90],'score':.1}]}
        baseline={'level':1,'at':physical['at'],'angular':{'cells':[{'azimuthRange':[0,30],'elevationRange':[0,90],'score':0}]}}
        with patch.object(evaluate_models,'active_config',return_value={}),patch.object(evaluate_models,'sky_grid',return_value=(np.array([[15.,180.]]),np.array([[45.,45.]]),np.array([[True,True]]))),patch.object(evaluate_models,'object_bytes',return_value=out.getvalue()):
            support,p,b=evaluate_models.common_geometry(label,physical,baseline,.001)
        self.assertEqual(support['state'],'no-positive-evidence-in-common-view')
        self.assertEqual(support['truthFractionCoveredByCommonView'],0)
        self.assertIsNone(p);self.assertIsNone(b)

    def test_independent_gate_rejects_missing_or_changed_parameter_freeze(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);(root/'evaluation').mkdir();(root/'labels').mkdir()
            with patch.object(evaluate_models,'RESEARCH',root):
                with self.assertRaises(FileNotFoundError):evaluate_models.check_freeze()
                (root/'labels/freeze.json').write_text(json.dumps({'files':{}}))
                (root/'evaluation/p.json').write_text('{}')
                frozen={'sealedFiles':{'evaluation/p.json':digest(b'{}')},'t03FrozenFiles':{}}
                (root/'evaluation/parameter-freeze.json').write_text(json.dumps(frozen))
                (root/'evaluation/parameter-freeze.sha256').write_text(digest((root/'evaluation/parameter-freeze.json').read_bytes()))
                evaluate_models.check_freeze()
                (root/'evaluation/p.json').write_text('{"changed":true}')
                with self.assertRaisesRegex(ValueError,'FREEZE_CHANGED'):evaluate_models.check_freeze()

    def test_freeze_expands_local_fact_and_model_dependencies(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d).resolve();(root/'model').mkdir()
            (root/'entry.ts').write_text("export {x} from './model';\n")
            (root/'model/index.ts').write_text("import {q} from '../quantities'; const load=()=>import('../facts');\n")
            (root/'quantities.ts').write_text('export const q=1;')
            (root/'facts.ts').write_text('export const facts=[];')
            self.assertEqual({str(p.relative_to(root)) for p in local_source_closure([root/'entry.ts'],root)},
                             {'entry.ts','model/index.ts','quantities.ts','facts.ts'})

    def test_independent_gate_rejects_changed_frozen_analysis_dependency(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);(root/'evaluation').mkdir();(root/'labels').mkdir()
            (root/'quantities.ts').write_text('export const q=1;')
            (root/'labels/freeze.json').write_text(json.dumps({'files':{}}))
            frozen={'sealedFiles':{},'t03FrozenFiles':{},'sourceFiles':{'quantities.ts':digest((root/'quantities.ts').read_bytes())}}
            (root/'evaluation/parameter-freeze.json').write_text(json.dumps(frozen))
            (root/'evaluation/parameter-freeze.sha256').write_text(digest((root/'evaluation/parameter-freeze.json').read_bytes()))
            with patch.object(evaluate_models,'RESEARCH',root),patch.object(evaluate_models,'ROOT',root):
                evaluate_models.check_freeze()
                (root/'quantities.ts').write_text('export const q=2;')
                with self.assertRaisesRegex(ValueError,'FROZEN_SOURCE_CHANGED:quantities.ts'):evaluate_models.check_freeze()

    def test_snapshot_rejects_dependency_links_to_the_live_worktree(self):
        with tempfile.TemporaryDirectory() as d:
            base=Path(d).resolve();root=base/'snapshot';root.mkdir();(base/'live.ts').write_text('live')
            (root/'escaped.ts').symlink_to(base/'live.ts')
            with self.assertRaisesRegex(ValueError,'SNAPSHOT_LINK_ESCAPES'):tree_inventory(root)

    def test_snapshot_verifies_immutable_source_and_external_runtime_hashes(self):
        with tempfile.TemporaryDirectory() as d:
            base=Path(d).resolve();runtime=base/'runtime';runtime.write_text('runtime-v1')
            manifest={'files':{'entry.py':digest(b'print(1)')},'links':{},'externalFiles':[{'path':str(runtime),'sha256':digest(runtime.read_bytes())}]}
            raw=canonical(manifest);root=base/digest(raw);root.mkdir()
            (root/'snapshot-manifest.json').write_bytes(raw);(root/'entry.py').write_text('print(1)')
            verify_snapshot(root)
            runtime.write_text('runtime-v2')
            with self.assertRaisesRegex(ValueError,'SNAPSHOT_EXTERNAL_FILE_CHANGED'):verify_snapshot(root)
            runtime.write_text('runtime-v1');(root/'entry.py').write_text('print(2)')
            with self.assertRaisesRegex(ValueError,'SNAPSHOT_FILE_CHANGED:entry.py'):verify_snapshot(root)

    def test_snapshot_python_runner_uses_its_own_root_and_import_paths(self):
        with tempfile.TemporaryDirectory() as d:
            base=Path(d).resolve();stage=base/'stage';scripts=stage/'scripts/interpretation-evaluation';scripts.mkdir(parents=True)
            for name in ['execution_snapshot.py','common.py']:
                (scripts/name).write_bytes((Path(__file__).parent/name).read_bytes())
            (scripts/'probe.py').write_text('import os,json,sys;from pathlib import Path;from execution_snapshot import assert_independent_execution;assert_independent_execution("synthetic-freeze");print(json.dumps({"cwd":os.getcwd(),"file":__file__,"cache":os.environ["HIKARI_EVALUATION_CACHE"],"paths":sys.path}))')
            inventory=tree_inventory(stage);python=str(Path(sys.executable).resolve())
            manifest={**inventory,'version':'t09-execution-snapshot-v1','parameterFreezeSha256':'synthetic-freeze','externalFiles':[{'path':python,'sha256':file_digest(python)}],
                      'pythonExecutable':python,'nodeExecutable':'unused','dotenvFiles':[]}
            raw=canonical(manifest);root=base/digest(raw);stage.rename(root);(root/'snapshot-manifest.json').write_bytes(raw)
            result=subprocess.run([python,str(root/'scripts/interpretation-evaluation/execution_snapshot.py'),'run',str(root),'python','scripts/interpretation-evaluation/probe.py'],capture_output=True,text=True,check=True)
            observed=json.loads(result.stdout.splitlines()[0]);report=json.loads(result.stdout.splitlines()[1])
            self.assertEqual(observed['cwd'],str(root));self.assertTrue(observed['file'].startswith(str(root)))
            self.assertEqual(observed['cache'],str(root/'cache'));self.assertEqual(report['manifestSha256'],root.name)
            self.assertFalse(any('/HikariDaily/' in p for p in observed['paths']))

    @unittest.skipUnless(sys.platform=='darwin','APFS clone uses the macOS copy interface')
    def test_apfs_tree_clone_preserves_independent_files_and_internal_links(self):
        with tempfile.TemporaryDirectory() as d:
            base=Path(d).resolve();source=base/'source';source.mkdir();(source/'file').write_text('before')
            (source/'link').symlink_to('file');target=base/'cloned'
            copy_snapshot_tree(source,target,'clone')
            self.assertEqual(tree_inventory(source),tree_inventory(target))
            self.assertNotEqual((source/'file').stat().st_ino,(target/'file').stat().st_ino)
            (source/'file').write_text('after')
            self.assertEqual((target/'file').read_text(),'before');self.assertEqual((target/'link').read_text(),'before')


if __name__=='__main__':unittest.main()
