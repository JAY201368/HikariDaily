"""Run the local Next.js app and on-demand journal worker together."""

import argparse
import fcntl
import hashlib
import os
import signal
import socket
import subprocess
import sys
import time
from datetime import datetime, timezone
from http.client import HTTPConnection, HTTPSConnection, HTTPException
from pathlib import Path
from threading import Thread
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
INSTANCE = hashlib.sha256(os.fsencode(ROOT)).hexdigest()[:16]
STATE = Path(f"/tmp/hikari-{os.getuid()}-{INSTANCE}")
CONTROL = STATE / "control.sock"
WAKE = STATE / "worker" / "wake.sock"
HOST, PORT = "localhost", 3000
ORIGIN = f"http://{HOST}:{PORT}"
SERVER_NODE = [
    "node", "--env-file-if-exists=.env", "--env-file-if-exists=.env.local",
    "--conditions=react-server", "--import", "tsx",
]


def connect_control():
    connection = socket.socket(socket.AF_UNIX)
    connection.settimeout(1)
    try:
        connection.connect(str(CONTROL))
    except (FileNotFoundError, ConnectionRefusedError):
        connection.close()
        return None
    return connection


def port_is_open():
    try:
        with socket.create_connection((HOST, PORT), timeout=0.5):
            return True
    except OSError:
        return False


def http_ready(url, timeout=1):
    target = urlsplit(url)
    if target.scheme not in ("http", "https") or not target.hostname:
        raise ValueError("Expected an HTTP(S) readiness URL")
    connection_type = HTTPSConnection if target.scheme == "https" else HTTPConnection
    connection = connection_type(target.hostname, target.port, timeout=timeout)
    try:
        path = target.path or "/"
        connection.request("GET", path + ("?" + target.query if target.query else ""))
        return connection.getresponse().status == 200
    except (OSError, HTTPException):
        return False
    finally:
        connection.close()


def homepage_is_ready():
    return http_ready(ORIGIN)


def wait_ready(url, timeout):
    deadline = time.monotonic() + timeout
    while (remaining := deadline - time.monotonic()) > 0:
        if http_ready(url, min(remaining, 2)):
            return
        time.sleep(min(0.25, max(0, deadline - time.monotonic())))
    raise RuntimeError("Origin readiness timed out")


LOG_BYTES = 10 * 1024 * 1024


def rotate_log_if_needed(path, incoming=0, max_bytes=LOG_BYTES, backups=3):
    if not path.exists() or path.stat().st_size + incoming < max_bytes:
        return
    for index in range(backups, 0, -1):
        source = path if index == 1 else Path(f"{path}.{index - 1}")
        if source.exists():
            source.replace(f"{path}.{index}")


def start_log(name):
    path = STATE / f"{name}.log"
    banner = f"\n=== [{datetime.now(timezone.utc).isoformat()}] starting {name} ===\n"
    rotate_log_if_needed(path, len(banner.encode()))
    with path.open("a", encoding="utf-8") as log:
        log.write(banner)
    return path


def copy_log(stream, path):
    # Pipes let the supervisor rotate an active child's output without losing its file descriptor.
    with stream:
        while chunk := stream.read1(64 * 1024):
            rotate_log_if_needed(path, len(chunk))
            with path.open("ab") as log:
                log.write(chunk)


def stop_children(children):
    def signal_groups(sig):
        pending = False
        for child in children:
            try:
                os.killpg(child.pid, sig)
                pending = True
            except ProcessLookupError:
                pass
        return pending

    signal_groups(signal.SIGTERM)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        for child in children:
            child.poll()
        if not signal_groups(0):
            break
        time.sleep(0.1)
    signal_groups(signal.SIGKILL)
    for child in children:
        child.wait()


def supervise():
    stopping = False

    def request_shutdown(_signal, _frame):
        nonlocal stopping
        stopping = True

    signal.signal(signal.SIGTERM, request_shutdown)
    signal.signal(signal.SIGINT, request_shutdown)
    env = {
        **os.environ,
        "HIKARI_APP_ORIGIN": ORIGIN,
        "HIKARI_JOURNAL_SOCKET": str(WAKE),
        "HIKARI_LOCAL_JOURNAL_VISITS_SINCE": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
    }
    commands = {
        "web": ["node", "node_modules/next/dist/bin/next", "dev", "--hostname", HOST, "--port", str(PORT)],
        "worker": [*SERVER_NODE, "scripts/journal-worker.ts"],
    }

    readers = {}

    def launch(name):
        if name in readers:
            readers[name].join()
        path = start_log(name)
        child = subprocess.Popen(commands[name], env=env, stdin=subprocess.DEVNULL,
                                 stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
        readers[name] = Thread(target=copy_log, args=(child.stdout, path), daemon=True)
        readers[name].start()
        return child

    children = []
    CONTROL.unlink(missing_ok=True)
    # A previous forced exit may have left its socket behind.
    WAKE.unlink(missing_ok=True)
    try:
        with socket.socket(socket.AF_UNIX) as listener:
            listener.bind(str(CONTROL))
            listener.listen()
            listener.settimeout(0.2)
            for name in commands:
                children.append(launch(name))
            retry_web = True
            while not stopping:
                if children[1].poll() is not None:
                    raise RuntimeError("日刊 worker 已退出")
                web_exit = children[0].poll()
                if web_exit is not None:
                    # Next can exit after briefly serving requests on its first startup.
                    if not retry_web or web_exit == 0:
                        raise RuntimeError("应用已退出")
                    stop_children(children[:1])
                    children[0] = launch("web")
                    retry_web = False
                try:
                    connection, _ = listener.accept()
                except TimeoutError:
                    continue
                with connection:
                    connection.settimeout(0.5)
                    try:
                        if connection.recv(16) == b"stop":
                            break
                    except TimeoutError:
                        pass
    finally:
        stop_children(children)
        for reader in readers.values():
            reader.join()
        CONTROL.unlink(missing_ok=True)
        (STATE / "ready").unlink(missing_ok=True)


def start(run_lock):
    try:
        fcntl.flock(run_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        if (STATE / "ready").exists() and homepage_is_ready() and WAKE.is_socket():
            subprocess.run([*SERVER_NODE, "scripts/local-journal-model.ts"], check=True)
            print(f"服务已运行，{ORIGIN}。日刊模型配置已更新。")
            return
        raise RuntimeError(f"服务尚未就绪，请查看 {STATE} 中的日志")
    if port_is_open():
        raise RuntimeError(f"{ORIGIN} 已被其他服务占用")
    if not (ROOT / "node_modules/next/dist/bin/next").is_file():
        raise RuntimeError("请先运行 pnpm install --frozen-lockfile")
    (STATE / "ready").unlink(missing_ok=True)
    subprocess.run([*SERVER_NODE, "scripts/local-journal-model.ts"], check=True)
    with start_log("supervisor").open("a") as log:
        supervisor = subprocess.Popen(
            [sys.executable, __file__, "supervise"], pass_fds=(run_lock.fileno(),),
            stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, start_new_session=True,
        )
    try:
        deadline = time.monotonic() + 45
        ready_since = None
        while time.monotonic() < deadline and supervisor.poll() is None:
            if CONTROL.is_socket() and WAKE.is_socket() and homepage_is_ready():
                ready_since = ready_since or time.monotonic()
                if time.monotonic() - ready_since >= 1:
                    (STATE / "ready").touch()
                    print(f"服务已启动，{ORIGIN}。选择地点后触发日刊流程。")
                    print(f"日志目录：{STATE}")
                    return
            else:
                ready_since = None
            time.sleep(0.2)
        raise RuntimeError(f"服务未能启动，请查看 {STATE} 中的日志")
    except (OSError, RuntimeError, KeyboardInterrupt):
        supervisor.terminate()
        supervisor.wait(timeout=20)
        raise


def stop(run_lock):
    connection = connect_control()
    if connection is not None:
        with connection:
            connection.sendall(b"stop")
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        try:
            fcntl.flock(run_lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            time.sleep(0.1)
        else:
            print("服务已停止")
            return
    raise RuntimeError(f"服务停止超时，请查看 {STATE} 中的日志")


if __name__ == "__main__":
    if sys.argv[1:2] == ["wait-ready"]:
        parser = argparse.ArgumentParser(description="Wait for HTTP 200 from the origin")
        parser.add_argument("--url", default="http://127.0.0.1:3310/api/health")
        parser.add_argument("--timeout", type=int, default=45)
        args = parser.parse_args(sys.argv[2:])
        try:
            wait_ready(args.url, args.timeout)
        except (ValueError, RuntimeError) as error:
            sys.exit(str(error))
        sys.exit(0)
    os.chdir(ROOT)
    os.umask(0o077)
    STATE.mkdir(mode=0o700, exist_ok=True)
    if STATE.is_symlink() or STATE.stat().st_uid != os.getuid() or STATE.stat().st_mode & 0o077:
        sys.exit(f"本地服务目录权限无效：{STATE}")
    try:
        if sys.argv[1:] == ["supervise"]:
            supervise()
        else:
            with (STATE / "operation.lock").open("a") as operation, (STATE / "run.lock").open("a") as run_lock:
                fcntl.flock(operation, fcntl.LOCK_EX)
                {"start": start, "stop": stop}[sys.argv[1]](run_lock)
    except KeyboardInterrupt:
        sys.exit(130)
    except (OSError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
