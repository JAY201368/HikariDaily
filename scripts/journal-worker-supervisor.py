#!/usr/bin/env python3
"""PID1: supervise one Next process and one independent journal worker.
Any unexpected child exit terminates the deployment; no infinite restart loop.
"""
import os
import signal
import subprocess
import sys
import time
import stat

# Railway mounts a fresh volume after image creation. Initialize only the fixed
# volume directories, then permanently drop privilege before starting either app.
os.umask(0o077)
if os.geteuid() == 0:
    for directory in ('/data/journal', '/data/codex-auth'):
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
    ['node', '--conditions=react-server', '--import', 'tsx', 'scripts/journal-worker.ts'],
]
try:
    for command in commands:
        children.append(subprocess.Popen(command, start_new_session=True))
    while not stopping:
        if any(child.poll() is not None for child in children):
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
sys.exit(0 if all(child.returncode == 0 for child in children) else 1)
