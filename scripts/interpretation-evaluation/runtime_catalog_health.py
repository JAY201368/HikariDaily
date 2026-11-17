"""Bounded authenticated catalog metadata check under the existing runtime lock."""
import fcntl
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import time

sys.dont_write_bytecode=True

request=json.loads(sys.stdin.readline(1048577));runtime=request['runtime'];directory=Path(request['directory'])
directory.mkdir(parents=True,exist_ok=False,mode=0o700)
source=Path(__file__).resolve().parents[2]/'src/server/journal/model/supervisor.py'
spec=importlib.util.spec_from_file_location('catalog_health_supervisor',source)
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
lock=os.open(Path(runtime['authDirectory'])/'.hikari-inference.flock',os.O_RDWR|os.O_NOFOLLOW)
start=time.monotonic();deadline=start+30
try:
    while True:
        try:fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB);break
        except BlockingIOError:time.sleep(min(module.remaining(deadline),.05))
    env={'PATH':'/usr/bin:/bin:/opt/homebrew/bin','HOME':runtime['authDirectory'],'CODEX_HOME':runtime['authDirectory'],'LANG':'en_US.UTF-8','NODE_ENV':'production'}
    if runtime.get('proxyUrl'):env['HTTPS_PROXY']=runtime['proxyUrl']
    with tempfile.TemporaryDirectory(prefix='catalog-',dir=directory) as work:
        code,stdout,stderr=module.execute(runtime['executable'],['--no-daemon','debug','models'],env,work,lock,deadline,2097152)
    for name,data in [('catalog-stdout.bin',stdout),('catalog-stderr.bin',stderr)]:
        fd=os.open(directory/name,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'wb') as stream:stream.write(data)
    models=json.loads(stdout).get('models',[]) if code==0 else []
    selected=next((m for m in models if m.get('slug')=='gpt-6-luna'),None)
    report={'version':'t09-catalog-recovery-health-v1','providerInferenceCalls':0,'exitCode':code,
            'durationMs':round((time.monotonic()-start)*1000),'catalogParsed':bool(models),'modelCount':len(models),
            'requestedModelPresent':selected is not None,
            'maxEffortAvailable':selected is not None and any(r.get('effort')=='max' for r in selected.get('supported_reasoning_levels',[])),
            'stderrBytes':len(stderr),'rawOutputsWithheld':True,'failureCode':module.classify(b'',stderr) if code else None}
    (directory/'safe-report.json').write_text(json.dumps(report)+'\n');os.chmod(directory/'safe-report.json',0o600)
    print(json.dumps(report))
    if code or not report['requestedModelPresent'] or not report['maxEffortAvailable']:raise SystemExit(2)
except module.Failure as error:
    print(json.dumps({'providerInferenceCalls':0,'failureCode':error.code}));raise SystemExit(2)
finally:os.close(lock)
