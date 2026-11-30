"""Build and run the sealed evaluation without importing live worktree code."""
import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
sys.dont_write_bytecode=True
from common import CACHE, RESEARCH, ROOT, canonical, digest, read_json


def file_digest(path):
    h=hashlib.sha256()
    with Path(path).open('rb') as stream:
        for block in iter(lambda:stream.read(1024*1024),b''):h.update(block)
    return h.hexdigest()


def assert_independent_execution(freeze_sha256):
    declared=os.environ.get('HIKARI_EVALUATION_SNAPSHOT_ROOT')
    if not declared:raise ValueError('INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT')
    root=Path(declared).resolve()
    if root!=ROOT.resolve() or root!=Path.cwd().resolve():raise ValueError('INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT')
    path=root/'snapshot-manifest.json'
    if not path.exists():raise ValueError('INDEPENDENT_EXECUTION_REQUIRES_FROZEN_ROOT')
    raw=path.read_bytes();manifest=json.loads(raw)
    if digest(raw)!=root.name or manifest.get('version')!='t09-execution-snapshot-v1' or manifest.get('parameterFreezeSha256')!=freeze_sha256:
        raise ValueError('INDEPENDENT_EXECUTION_SNAPSHOT_BINDING_CHANGED')


def tree_inventory(root):
    """A copied dependency may link within its snapshot, never back to the repo."""
    root=Path(root).resolve();files={};links={}
    for path in sorted(root.rglob('*')):
        name=str(path.relative_to(root))
        if path.is_symlink():
            if not path.resolve().is_relative_to(root):raise ValueError('SNAPSHOT_LINK_ESCAPES:'+name)
            if not path.exists():raise ValueError('SNAPSHOT_BROKEN_LINK:'+name)
            links[name]=os.readlink(path)
        elif path.is_file():files[name]=file_digest(path)
    return {'files':files,'links':links}


def copy_snapshot_file(source,target,mode):
    target=Path(target);target.parent.mkdir(parents=True,exist_ok=True)
    if mode=='clone':subprocess.run(['/bin/cp','-c','-p',str(source),str(target)],check=True)
    else:shutil.copy2(source,target)


def copy_snapshot_tree(source,target,mode):
    target=Path(target);target.parent.mkdir(parents=True,exist_ok=True)
    if mode=='clone':subprocess.run(['/bin/cp','-c','-R','-P','-p',str(source),str(target)],check=True)
    else:shutil.copytree(source,target,symlinks=True)


def cache_entries(cache_root):
    entries=[]
    for path in sorted(Path(cache_root).iterdir()):
        if path.name in {'venv','T08A','.DS_Store'}:continue
        if path.name!='T09':entries.append((path,Path(path.name)));continue
        for group in sorted(path.iterdir()):
            if group.name in {'execution-snapshots','runtime-diagnostics'}:continue
            if group.is_dir() and group.name.startswith('ai'):
                entries.extend((asset,Path('T09')/group.name/asset.name) for asset in sorted(group.iterdir()) if not asset.name.endswith('-diagnostics'))
            else:entries.append((group,Path('T09')/group.name))
    return entries


def logical_size(path):
    path=Path(path)
    if path.is_symlink():return 0
    if path.is_file():return path.stat().st_size
    return sum(p.stat().st_size for p in path.rglob('*') if p.is_file() and not p.is_symlink())


def verify_snapshot(root):
    root=Path(root).resolve();path=root/'snapshot-manifest.json';raw=path.read_bytes();manifest=json.loads(raw)
    if digest(raw)!=root.name:raise ValueError('SNAPSHOT_MANIFEST_ID_CHANGED')
    for name,expected in manifest['files'].items():
        path=root/name
        if not path.resolve().is_relative_to(root) or not path.is_file() or file_digest(path)!=expected:
            raise ValueError('SNAPSHOT_FILE_CHANGED:'+name)
    for name,target in manifest['links'].items():
        path=root/name
        if not path.is_symlink() or os.readlink(path)!=target or not path.resolve().is_relative_to(root):
            raise ValueError('SNAPSHOT_LINK_CHANGED:'+name)
    for prefix in ('src','scripts','node_modules','python'):
        for path in (root/prefix).rglob('*'):
            if (path.is_file() or path.is_symlink()) and str(path.relative_to(root)) not in manifest['files'] and str(path.relative_to(root)) not in manifest['links']:
                raise ValueError('UNFROZEN_SNAPSHOT_SOURCE:'+str(path.relative_to(root)))
    for row in manifest['externalFiles']:
        if file_digest(row['path'])!=row['sha256']:raise ValueError('SNAPSHOT_EXTERNAL_FILE_CHANGED:'+row['path'])
    return manifest


def build_snapshot(copy_mode,*,repo_root=ROOT,research_root=RESEARCH,cache_root=CACHE,python_executable=None,python_site_packages=None,created_at=None,reserve_bytes=1024**3):
    repo_root=Path(repo_root).resolve();research_root=Path(research_root).resolve();cache_root=Path(cache_root).resolve()
    freeze_path=research_root/'evaluation/parameter-freeze.json';freeze=read_json(freeze_path)
    if digest(freeze_path.read_bytes())!=(research_root/'evaluation/parameter-freeze.sha256').read_text().split()[0]:raise ValueError('FREEZE_SEAL_CHANGED')
    # Copy label bytes without parsing their content; semantic access occurs only
    # when the independent reader runs inside the completed sealed root.
    for group,base in [('sourceFiles',repo_root),('sealedFiles',research_root),('t03FrozenFiles',research_root)]:
        for name,expected in freeze[group].items():
            if file_digest(base/name)!=expected:raise ValueError('PRE_SNAPSHOT_FREEZE_CHANGED:'+name)
    contract=read_json(research_root/'evaluation/external-runtime-contract.json')
    python=Path(python_executable or cache_root/'venv/bin/python').resolve()
    site=Path(python_site_packages).resolve() if python_site_packages else Path(subprocess.check_output([str(cache_root/'venv/bin/python'),'-c','import sysconfig; print(sysconfig.get_path("purelib"))'],text=True).strip())
    node_inventory=tree_inventory(repo_root/'node_modules');python_inventory=tree_inventory(site)
    entries=cache_entries(cache_root)
    logical_bytes=sum(logical_size(path) for path in [research_root,repo_root/'node_modules',site])+sum((repo_root/name).stat().st_size for name in freeze['sourceFiles'])+sum(logical_size(path) for path,_ in entries)
    reserve=reserve_bytes;free=shutil.disk_usage(cache_root).free
    if copy_mode=='clone' and (sys.platform!='darwin' or free<reserve+256*1024**2):raise ValueError('CLONE_SNAPSHOT_PLATFORM_OR_SPACE_UNAVAILABLE')
    if copy_mode=='copy' and free<reserve+logical_bytes+64*1024**2:raise ValueError('FULL_COPY_SNAPSHOT_SPACE_UNAVAILABLE')
    container=cache_root/'T09/execution-snapshots';container.mkdir(parents=True,exist_ok=True)
    temp=Path(tempfile.mkdtemp(prefix='.building-',dir=container))
    published=None
    try:
        for name in freeze['sourceFiles']:
            copy_snapshot_file(repo_root/name,temp/name,copy_mode)
        copy_snapshot_tree(research_root,temp/'research/interpretation',copy_mode)
        copy_snapshot_tree(repo_root/'node_modules',temp/'node_modules',copy_mode)
        copy_snapshot_tree(site,temp/'python/site-packages',copy_mode)
        if tree_inventory(temp/'node_modules')!=node_inventory or tree_inventory(temp/'python/site-packages')!=python_inventory:
            raise ValueError('DEPENDENCIES_CHANGED_DURING_SNAPSHOT_COPY')
        for group,base in [('sourceFiles',temp),('sealedFiles',temp/'research/interpretation'),('t03FrozenFiles',temp/'research/interpretation')]:
            for name,expected in freeze[group].items():
                if file_digest(base/name)!=expected:raise ValueError('COPIED_FREEZE_CHANGED:'+name)
        # The cache is small enough to preserve all existing observation objects,
        # including images/masks whose independent labels have not been parsed.
        cache=temp/'cache';cache.mkdir()
        for path,relative in entries:
            if path.is_dir():copy_snapshot_tree(path,cache/relative,copy_mode)
            elif path.is_file():copy_snapshot_file(path,cache/relative,copy_mode)
            if shutil.disk_usage(cache_root).free<reserve:raise ValueError('SNAPSHOT_COPY_REACHED_DISK_RESERVE')
        external=[{'path':contract['node']['executable'],'sha256':contract['node']['sha256']},
                  {'path':str(python),'sha256':file_digest(python)},*contract['dotenvFiles']]
        external += [{'path':r['executable'],'sha256':r['executableSha256']} for r in contract['codex']['resources']]
        inventory=tree_inventory(temp)
        manifest={'version':'t09-execution-snapshot-v1','parameterFreezeSha256':digest(freeze_path.read_bytes()),
                  'createdAt':created_at or dt.datetime.now(dt.timezone.utc).isoformat(),'sourceWorktree':str(repo_root),
                  'copyMode':copy_mode,'estimatedLogicalBytes':logical_bytes,
                  **inventory,'externalFiles':external,'nodeExecutable':contract['node']['executable'],
                  'pythonExecutable':str(python),'dotenvFiles':[r['path'] for r in contract['dotenvFiles']],
                  'labelPolicy':'Labels copied as opaque bytes; independent semantic read only from this completed root'}
        raw=canonical(manifest);identity=digest(raw);target=container/identity
        if target.exists():raise ValueError('EXECUTION_SNAPSHOT_ALREADY_EXISTS')
        (temp/'snapshot-manifest.json').write_bytes(raw);temp.rename(target);published=target
        verify_snapshot(target)
        receipt={'root':str(target),'manifestSha256':identity,'files':len(inventory['files']),'links':len(inventory['links']),
                 'parameterFreezeSha256':manifest['parameterFreezeSha256'],'independentLabelsSemanticallyRead':False,'estimatedLogicalBytes':logical_bytes}
        print(json.dumps(receipt));return receipt
    except BaseException:
        if temp.exists():shutil.rmtree(temp)
        elif published is not None and published.exists():shutil.rmtree(published)
        raise


def run_snapshot(root,kind,script,arguments):
    root=Path(root).resolve();manifest=verify_snapshot(root)
    own=Path(__file__).resolve()
    if own!=root/'scripts/interpretation-evaluation/execution_snapshot.py':raise ValueError('RUN_USING_THE_SNAPSHOT_LAUNCHER')
    path=(root/script).resolve()
    if not path.is_relative_to(root/'scripts/interpretation-evaluation') or str(path.relative_to(root)) not in manifest['files']:
        raise ValueError('UNFROZEN_EVALUATION_ENTRYPOINT')
    env=dict(os.environ);env.pop('NODE_PATH',None);env.pop('NODE_OPTIONS',None);env.pop('PYTHONPATH',None)
    env['HIKARI_EVALUATION_SNAPSHOT_ROOT']=str(root);env['HIKARI_EVALUATION_CACHE']=str(root/'cache')
    env['HIKARI_EVALUATION_EXTERNAL_CONTRACT']=str(root/'research/interpretation/evaluation/external-runtime-contract.json')
    env['HIKARI_CODEX_SUPERVISOR_PATH']=str(root/'src/server/journal/model/supervisor.py')
    env['TSX_TSCONFIG_PATH']=str(root/'tsconfig.json');env['TSX_DISABLE_CACHE']='1';env['PYTHONDONTWRITEBYTECODE']='1'
    if kind=='node':
        command=[manifest['nodeExecutable'],*[f'--env-file-if-exists={p}' for p in manifest['dotenvFiles']],
                 '--conditions=react-server']
        if path.suffix in {'.ts','.tsx'}:command+=['--import',str(root/'node_modules/tsx/dist/loader.mjs')]
        command += [str(path),*arguments]
    else:
        bootstrap='import sys;sys.dont_write_bytecode=True;import runpy;sys.path[:0]=[sys.argv[1],sys.argv[2]];sys.argv=sys.argv[3:];runpy.run_path(sys.argv[0],run_name="__main__")'
        command=[manifest['pythonExecutable'],'-I','-S','-c',bootstrap,str(root/'python/site-packages'),str(path.parent),str(path),*arguments]
    start=dt.datetime.now(dt.timezone.utc).isoformat();result=subprocess.run(command,cwd=root,env=env)
    verify_snapshot(root)
    report={'version':'t09-snapshot-execution-v1','root':str(root),'manifestSha256':root.name,'kind':kind,'script':script,
            'arguments':arguments,'startedAt':start,'finishedAt':dt.datetime.now(dt.timezone.utc).isoformat(),'exitCode':result.returncode}
    folder=root/'execution';folder.mkdir(exist_ok=True)
    (folder/(start.replace(':','-')+'.json')).write_bytes(canonical(report));print(json.dumps(report))
    return result.returncode


if __name__=='__main__':
    parser=argparse.ArgumentParser();sub=parser.add_subparsers(dest='operation',required=True)
    build=sub.add_parser('build');build.add_argument('--copy-mode',choices=['clone','copy'],default='clone' if sys.platform=='darwin' else 'copy')
    verify=sub.add_parser('verify');verify.add_argument('root')
    run=sub.add_parser('run');run.add_argument('root');run.add_argument('kind',choices=['node','python']);run.add_argument('script');run.add_argument('arguments',nargs=argparse.REMAINDER)
    args=parser.parse_args()
    if args.operation=='build':build_snapshot(args.copy_mode)
    elif args.operation=='verify':print(json.dumps({'root':args.root,'manifestSha256':Path(args.root).name,'verifiedFiles':len(verify_snapshot(args.root)['files'])}))
    else:sys.exit(run_snapshot(args.root,args.kind,args.script,args.arguments))
