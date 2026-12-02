#!/usr/bin/env python3
"""PID1: supervise one Next process and one independent journal worker.
Any unexpected child exit terminates the deployment; no infinite restart loop.
"""
import os
import json
from datetime import datetime, timezone
import signal
import subprocess
import sys
import time
import stat

web_only = os.environ.get('HIKARI_DEMO_WEB_ONLY', '0')
if web_only not in ('0', '1') or (web_only == '1' and os.environ.get('HIKARI_PUBLIC_DEMO') != '1'):
    raise ValueError('HIKARI_DEMO_WEB_ONLY=1 requires HIKARI_PUBLIC_DEMO=1')

def log(event, **details):
    print(json.dumps({
        'event': event, 'at': datetime.now(timezone.utc).isoformat(),
        'buildRevision': os.environ.get('HIKARI_BUILD_REVISION', 'unknown'),
        'publicDemo': os.environ.get('HIKARI_PUBLIC_DEMO') == '1', **details,
    }), flush=True)

# Railway mounts a fresh volume after image creation. Initialize only the fixed
# volume directories, then permanently drop privilege before starting either app.
os.umask(0o077)
if os.geteuid() == 0:
    directories = ['/data/journal']
    # An HTTP-only demo can run with just the journal volume mounted.
    if (os.environ.get('HIKARI_PUBLIC_DEMO') != '1' or os.environ.get('HIKARI_CODEX_RUNTIMES')
            or os.path.lexists('/data/codex-auth')):
        directories.append('/data/codex-auth')
    for directory in directories:
        os.makedirs(directory, mode=0o700, exist_ok=True)
        if not stat.S_ISDIR(os.lstat(directory).st_mode):
            raise RuntimeError('Private volume directory required')
        os.chown(directory, 1000, 1000)
        os.chmod(directory, 0o700)
    auth_file = '/data/codex-auth/auth.json'
    if os.path.lexists(auth_file):
        if not stat.S_ISREG(os.lstat(auth_file).st_mode):
            raise RuntimeError('Regular private auth file required')
        os.chown(auth_file, 1000, 1000)
        os.chmod(auth_file, 0o600)
    os.setgroups([])
    os.setgid(1000)
    os.setuid(1000)
children = []
stopping = False
unexpected_exit = False
log('journal-supervisor-started', webOnly=web_only == '1')

def stop(_sig=None, _frame=None):
    global stopping
    stopping = True
    for child in children:
        if child.poll() is None:
            os.killpg(child.pid, signal.SIGTERM)

for sig in (signal.SIGTERM, signal.SIGINT):
    signal.signal(sig, stop)
commands = [
    ['node', 'node_modules/next/dist/bin/next', 'start', '-H', '0.0.0.0', '-p', os.environ.get('PORT', '3000')],
]
if web_only == '0':
    commands.append(['node', '--conditions=react-server', '--import', 'tsx', 'scripts/journal-worker.ts'])
try:
    for command in commands:
        children.append(subprocess.Popen(command, start_new_session=True))
    while not stopping:
        if any(child.poll() is not None for child in children):
            unexpected_exit = not stopping
            stop()
            break
        time.sleep(0.25)
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline and any(child.poll() is None for child in children):
        time.sleep(0.1)
    for child in children:
        if child.poll() is None:
            os.killpg(child.pid, signal.SIGKILL)
    for child in children:
        child.wait()
finally:
    stop()
    log('journal-supervisor-stopped', childExitCodes=[child.returncode for child in children])
# Next may report SIGTERM as either a signal or its shell status (143).
# A child that exits before a requested stop must still fail the deployment.
shutdown_codes = (0, -signal.SIGTERM, 128 + signal.SIGTERM)
clean_shutdown = not unexpected_exit and all(child.returncode in shutdown_codes for child in children)
sys.exit(0 if clean_shutdown else 1)
