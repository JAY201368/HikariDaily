"""Transparent tracing wrapper for one explicitly authorized technical probe.

Raw CLI output stays in this private 0700 directory as 0600 files. Only allowlisted
phase/status facts are written to the safe report or normal parent protocol.
"""
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import sys
import time
import uuid

sys.dont_write_bytecode=True

base=Path(__file__).resolve().parent
config=json.loads((base/'probe-config.json').read_text())
directory=base
if config.get('isolateInvocations'):
    directory=base/'invocations'/str(uuid.uuid4());directory.mkdir(parents=True,mode=0o700);os.chmod(directory,0o700)
source=Path(config['sourceSupervisor'])
if hashlib.sha256(source.read_bytes()).hexdigest()!=config['sourceSha256']:raise SystemExit(1)
spec=importlib.util.spec_from_file_location('hikari_original_probe_supervisor',source)
module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
report={'version':'t09-technical-probe-supervisor-v1','sourceSupervisorSha256':config['sourceSha256'],
        'startedAt':dt.datetime.now(dt.timezone.utc).isoformat(),'dispatchReady':False,'dispatchAuthorized':False,
        'phases':[],'usage':{'inputTokens':None,'outputTokens':None,'totalTokens':None}}


def private_write(name,data):
    fd=os.open(directory/name,os.O_WRONLY|os.O_CREAT|os.O_TRUNC|os.O_NOFOLLOW,0o600)
    try:
        with os.fdopen(fd,'wb',closefd=False) as stream:stream.write(data);stream.flush()
    finally:os.close(fd)


def save_report():private_write('safe-report.json',(json.dumps(report,indent=2)+'\n').encode())


original_emit=module.emit
def emit(value):
    if value.get('type')=='dispatch_ready':report['dispatchReady']=True;save_report()
    original_emit(value)
module.emit=emit
original_execute=module.execute


def execute(executable,args,env,cwd,lock_fd,deadline,limit,stdin=b'',on_line=None):
    phase='inference' if 'exec' in args else 'version' if '--version' in args else 'bundled-catalog' if 'models' in args else 'isolation-preflight'
    row={'phase':phase,'startedAt':dt.datetime.now(dt.timezone.utc).isoformat()};report['phases'].append(row)
    if phase=='inference':report['dispatchAuthorized']=True
    save_report();start=time.monotonic();events=[]
    def event(value):
        events.append(value)
        private_write(phase+'-events.jsonl',b''.join((json.dumps(v,ensure_ascii=False)+'\n').encode() for v in events))
        if value.get('type')=='turn.completed':
            usage=value.get('usage',{})
            for target,key in [('inputTokens','input_tokens'),('outputTokens','output_tokens')]:
                number=usage.get(key);report['usage'][target]=number if type(number) is int and number>=0 else None
            if all(report['usage'][k] is not None for k in ('inputTokens','outputTokens')):
                report['usage']['totalTokens']=report['usage']['inputTokens']+report['usage']['outputTokens']
        save_report()
        if on_line:on_line(value)
    try:
        code,stdout,stderr=original_execute(executable,args,env,cwd,lock_fd,deadline,limit,stdin,event if on_line else None)
        row['exitCode']=code;row['durationMs']=round((time.monotonic()-start)*1000)
        for label,data in [('stdout',stdout),('stderr',stderr)]:
            name=phase+'-'+label+'.bin';private_write(name,data)
            row[label]={'privateFile':name,'bytes':len(data),'sha256':hashlib.sha256(data).hexdigest()}
        if phase=='inference':
            text=(stdout+b'\n'+stderr).decode('utf8',errors='replace').lower()
            row['failureClassification']=module.classify(stdout,stderr) if code else None
            row['safeSignals']={name:token in text for name,token in [('connectionRefused','connection refused'),('dnsFailure','dns error'),('streamDisconnected','stream disconnected'),('timeout','timed out'),('unauthorized','unauthorized'),('rateLimited','rate limit'),('quota','quota')]}
            row['httpStatusMentions']=sorted(set(re.findall(r'(?:http|status(?: code)?)[^\d\n]{0,12}([45]\d\d)',text)))
            row['eventTypes']=[value.get('type') for value in events]
        return code,stdout,stderr
    except BaseException as error:
        row['exceptionType']=type(error).__name__;row['safeCode']=getattr(error,'code',None)
        row['durationMs']=round((time.monotonic()-start)*1000);raise
    finally:save_report()
module.execute=execute

try:
    request=json.loads(sys.stdin.readline(1048577));result=module.main(request)
    report['completed']=True;report['finishedAt']=dt.datetime.now(dt.timezone.utc).isoformat();save_report()
    module.emit({'type':'result','result':result})
except module.Failure as error:
    report['completed']=False;report['safeFailure']=error.code;report['finishedAt']=dt.datetime.now(dt.timezone.utc).isoformat();save_report()
    module.emit({'type':'failure','code':error.code});sys.exit(1)
except BaseException as error:
    report['completed']=False;report['exceptionType']=type(error).__name__;report['safeFailure']='SITE_MODEL_RUNTIME_UNAVAILABLE';save_report()
    module.emit({'type':'failure','code':'SITE_MODEL_RUNTIME_UNAVAILABLE'});sys.exit(1)
