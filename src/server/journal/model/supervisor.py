#!/usr/bin/python3
"""文件作用：在可信的本地子进程中监督无工具的 Codex CLI，管理进程锁、请求协议、结果回传与运行恢复。仅由服务端适配器启动。

模块调用关系：
- 上游调用方：journal/model/codex.ts 通过子进程协议启动。
- 下游依赖：无内部模块导入，使用 Python 标准库调用 Codex CLI 并管理文件与进程。
"""
import fcntl
import hashlib
import json
import os
import selectors
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import uuid
from contextlib import contextmanager


class Failure(Exception):
    def __init__(self, code):
        self.code = code


def emit(value):
    try:
        print(json.dumps(value, ensure_ascii=False), flush=True)
    except BrokenPipeError:
        os._exit(1)


def digest(value):
    return hashlib.sha256(value).hexdigest()


def private_directory(directory):
    info = os.lstat(directory)
    if not stat.S_ISDIR(info.st_mode) or info.st_mode & 0o077 or info.st_uid != os.getuid():
        raise Failure("SITE_MODEL_RUNTIME_UNAVAILABLE")


def private_read(filename):
    fd = os.open(filename, os.O_RDONLY | os.O_NOFOLLOW)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_uid != os.getuid() or info.st_size > 65536:
            raise Failure("SITE_MODEL_AUTH_FAILED")
        with os.fdopen(fd, "rb", closefd=False) as stream:
            return stream.read(65537)
    finally:
        os.close(fd)


def sync_directory(directory):
    fd = os.open(directory, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_write(filename, data):
    directory = os.path.dirname(filename)
    temporary = os.path.join(directory, ".write-" + str(uuid.uuid4()))
    try:
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, filename)
        sync_directory(directory)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)


def auth_bytes(filename):
    data = private_read(filename)
    value = json.loads(data)
    if value.get("auth_mode") != "chatgpt" or not value.get("tokens", {}).get("access_token") or not value.get("tokens", {}).get("refresh_token") or value.get("OPENAI_API_KEY"):
        raise Failure("SITE_MODEL_AUTH_FAILED")
    return data


def save_manifest(run, manifest):
    atomic_write(os.path.join(run, "manifest.json"), json.dumps(manifest).encode())


def promote(directory, run):
    manifest_path = os.path.join(run, "manifest.json")
    if not os.path.exists(manifest_path):
        shutil.rmtree(run)
        sync_directory(os.path.dirname(run))
        return False  # No CLI may start before its durable manifest exists.
    manifest = json.loads(private_read(manifest_path))
    if manifest["state"] == "promoted":
        shutil.rmtree(run)
        sync_directory(os.path.dirname(run))
        return False
    if manifest["state"] == "retained":
        return False
    if manifest["state"] == "conflict":
        raise Failure("SITE_MODEL_AUTH_FAILED")
    updated = auth_bytes(os.path.join(run, "home", "auth.json"))
    current = auth_bytes(os.path.join(directory, "auth.json"))
    if digest(current) not in (manifest["seedSha256"], digest(updated)):
        manifest["state"] = "conflict"
        save_manifest(run, manifest)
        raise Failure("SITE_MODEL_AUTH_FAILED")
    if current != updated:
        atomic_write(os.path.join(directory, "auth.json"), updated)
    manifest["state"] = "promoted"
    save_manifest(run, manifest)
    shutil.rmtree(run)
    sync_directory(os.path.dirname(run))
    return True


def recover(directory, runs, resolution=None):
    recovered = 0
    retained = 0
    for name in sorted(os.listdir(runs)):
        try:
            uuid.UUID(name)
        except ValueError:
            raise Failure("SITE_MODEL_RUNTIME_UNAVAILABLE")
        run = os.path.join(runs, name)
        private_directory(run)
        try:
            recovered += int(promote(directory, run))
        except Failure as error:
            if error.code != "SITE_MODEL_AUTH_FAILED" or resolution != "keep-current-auth":
                raise
            manifest_path = os.path.join(run, "manifest.json")
            manifest = json.loads(private_read(manifest_path))
            if manifest.get("state") != "conflict":
                raise
            # Explicit operator resolution preserves both the current login and recovered bundle.
            manifest["state"] = "retained"
            save_manifest(run, manifest)
            retained += 1
    return {"recoveredRuns": recovered, "retainedConflictRuns": retained}


def classify(stdout, stderr):
    value = (stdout + b"\n" + stderr).decode("utf8", errors="replace").lower()
    if any(word in value for word in ("usage limit", "quota", "insufficient_quota", "credit balance")):
        return "SITE_MODEL_QUOTA_EXCEEDED"
    if "rate limit" in value or "rate_limit" in value or "429" in value:
        return "SITE_MODEL_RATE_LIMITED"
    if any(word in value for word in ("unauthorized", "refresh_token", "refresh token", "authentication", "not logged in")):
        return "SITE_MODEL_AUTH_FAILED"
    return "SITE_MODEL_UNAVAILABLE"


def remaining(deadline):
    left = deadline - time.monotonic()
    if left <= 0:
        raise Failure("SITE_MODEL_TIMEOUT")
    return left


def execute(executable, args, env, cwd, lock_fd, deadline, limit, stdin=b"", on_line=None, on_spawn=None):
    # No shell, no model-supplied command/path/env. The CLI inherits the OS lock.
    process = subprocess.Popen([executable] + args, cwd=cwd, env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, pass_fds=(lock_fd,))
    selector = selectors.DefaultSelector()
    output = bytearray()
    errors = bytearray()
    pending = bytearray()
    offset = 0
    if stdin:
        os.set_blocking(process.stdin.fileno(), False)
        selector.register(process.stdin, selectors.EVENT_WRITE, "stdin")
    else:
        process.stdin.close()
    for stream, key in ((process.stdout, "stdout"), (process.stderr, "stderr")):
        os.set_blocking(stream.fileno(), False)
        selector.register(stream, selectors.EVENT_READ, key)
    try:
        if on_spawn:
            on_spawn()
        while selector.get_map():
            for key, _mask in selector.select(min(remaining(deadline), 0.1)):
                if key.data == "stdin":
                    try:
                        offset += os.write(key.fd, stdin[offset:offset + 65536])
                    except BrokenPipeError:
                        offset = len(stdin)
                    if offset >= len(stdin):
                        selector.unregister(key.fileobj)
                        key.fileobj.close()
                    continue
                chunk = os.read(key.fd, 65536)
                if not chunk:
                    selector.unregister(key.fileobj)
                    key.fileobj.close()
                    continue
                destination = output if key.data == "stdout" else errors
                destination.extend(chunk)
                if len(output) + len(errors) > limit:
                    raise Failure("SITE_MODEL_BUDGET_EXCEEDED")
                if on_line and key.data == "stdout":
                    pending.extend(chunk)
                    while b"\n" in pending:
                        line, rest = pending.split(b"\n", 1)
                        pending = bytearray(rest)
                        if line.strip():
                            try:
                                on_line(json.loads(line))
                            except (ValueError, UnicodeError):
                                raise Failure("SITE_MODEL_INVALID_RESPONSE") from None
        if on_line and pending.strip():
            try:
                on_line(json.loads(pending))
            except (ValueError, UnicodeError):
                raise Failure("SITE_MODEL_INVALID_RESPONSE") from None
        code = process.wait(timeout=remaining(deadline))
        return code, bytes(output), bytes(errors)
    finally:
        selector.close()
        if process.poll() is None:
            process.kill()
        process.wait()
        for stream in (process.stdin, process.stdout, process.stderr):
            if not stream.closed:
                stream.close()


@contextmanager
def inference_directory(directory, runs, codex_home):
    if codex_home:
        # Keep preflight isolated and let the live CLI manage its usual login file.
        with tempfile.TemporaryDirectory(prefix="local-cli-", dir=directory) as run:
            for part in ("home", "work", "tmp"):
                os.mkdir(os.path.join(run, part), 0o700)
            yield run
        return

    run = os.path.join(runs, str(uuid.uuid4()))
    os.mkdir(run, 0o700)
    for part in ("home", "work", "tmp"):
        os.mkdir(os.path.join(run, part), 0o700)
    seed = auth_bytes(os.path.join(directory, "auth.json"))
    atomic_write(os.path.join(run, "home", "auth.json"), seed)
    save_manifest(run, {"state": "active", "seedSha256": digest(seed), "policyVersion": "codex-tool-free-v1"})
    sync_directory(runs)
    try:
        yield run
    finally:
        # CLI auth refreshes remain on durable storage if this process is killed.
        promote(directory, run)


def main(request):
    # Deadline survives the parent process. OS locks never consult local/remote PIDs.
    deadline = time.monotonic() + max(0, min(request.get("timeoutMs", 180000), 900000) / 1000)
    directory = request["runtime"]["authDirectory"]
    private_directory(directory)
    directory = os.path.realpath(directory)
    lock_path = os.path.join(directory, ".hikari-inference.flock")
    lock_fd = os.open(lock_path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    lock_info = os.fstat(lock_fd)
    if not stat.S_ISREG(lock_info.st_mode) or lock_info.st_mode & 0o077 or lock_info.st_uid != os.getuid():
        os.close(lock_fd)
        raise Failure("SITE_MODEL_RUNTIME_UNAVAILABLE")
    try:
        lock_start = time.monotonic()
        while True:
            try:
                fcntl.flock(lock_fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                time.sleep(min(remaining(deadline), 0.05))
        if request.get("operation") != "recover":
            emit({"type": "lock_acquired", "waitMs": int((time.monotonic() - lock_start) * 1000)})
        recovering = request.get("operation") == "recover"
        codex_home = request["runtime"].get("codexHome")
        runs = os.path.join(directory, "runs")
        if codex_home:
            try:
                info = os.lstat(codex_home)
                if not stat.S_ISDIR(info.st_mode) or info.st_mode & 0o022 or info.st_uid != os.getuid():
                    raise Failure("SITE_MODEL_AUTH_FAILED")
                auth_bytes(os.path.join(codex_home, "auth.json"))
            except (OSError, ValueError, AttributeError):
                raise Failure("SITE_MODEL_AUTH_FAILED") from None
            if recovering:
                return {"recoveredRuns": 0, "retainedConflictRuns": 0}
        else:
            if not os.path.exists(runs):
                os.mkdir(runs, 0o700)
                sync_directory(directory)
            private_directory(runs)
            recovered = recover(directory, runs, request.get("conflictResolution") if recovering else None)
            if recovering:
                return recovered
        with inference_directory(directory, runs, codex_home) as run:
            home = os.path.join(run, "home")
            env = {"PATH": "/usr/bin:/bin:/opt/homebrew/bin", "HOME": home, "CODEX_HOME": home, "TMPDIR": os.path.join(run, "tmp"), "LANG": "en_US.UTF-8", "NODE_ENV": "production"}
            if request["runtime"].get("proxyUrl"):
                env["HTTPS_PROXY"] = request["runtime"]["proxyUrl"]
            executable = request["runtime"]["executable"]
            work = os.path.join(run, "work")
            code, stdout, _stderr = execute(executable, ["--version"], env, work, lock_fd, deadline, 4096)
            version = stdout.decode().strip()
            if code or version != request["runtimeVersion"]:
                raise Failure("SITE_MODEL_ISOLATION_FAILED")
            code, stdout, _stderr = execute(executable, ["debug", "models", "--bundled"], env, work, lock_fd, deadline, 2097152)
            if code:
                raise Failure("SITE_MODEL_ISOLATION_FAILED")
            models = json.loads(stdout)["models"]
            original = next((model for model in models if model.get("slug") == request["model"]), None)
            if not original or not any(level.get("effort") == request["effort"] for level in original.get("supported_reasoning_levels", [])):
                raise Failure("SITE_MODEL_REQUEST_REJECTED")
            original.update(request["catalogEdits"])
            catalog = json.dumps({"models": [original]}, ensure_ascii=False, separators=(",", ":")).encode()
            catalog_path = os.path.join(run, "models.json")
            instructions_path = os.path.join(run, "instructions.txt")
            schema_path = os.path.join(run, "schema.json")
            atomic_write(catalog_path, catalog)
            atomic_write(instructions_path, request["instructions"].encode())
            atomic_write(schema_path, json.dumps(request["schema"]).encode())
            config = dict(request["config"])
            config.update({"model": request["model"], "model_reasoning_effort": request["effort"], "model_catalog_json": catalog_path, "model_instructions_file": instructions_path})
            base = ["--no-daemon"]
            for key, value in config.items():
                base.extend(["-c", key + "=" + json.dumps(value)])
            base.extend(["-c", "tools.experimental_request_user_input={ enabled = false }"])
            code, stdout, _stderr = execute(executable, base + ["debug", "prompt-input", "HIKARI_ISOLATION_PREFLIGHT"], env, work, lock_fd, deadline, 65536)
            expected = [("developer", request["instructions"]), ("user", "HIKARI_ISOLATION_PREFLIGHT")]
            messages = json.loads(stdout) if code == 0 else []
            if len(messages) != 2 or any(item.get("type") != "message" or item.get("role") != role or item.get("content") != [{"type": "input_text", "text": text}] for item, (role, text) in zip(messages, expected)):
                raise Failure("SITE_MODEL_ISOLATION_FAILED")
            # Parent authorizes immediately before process launch, after all queue/preflight work.
            emit({"type": "dispatch_ready"})
            ready, _, _ = __import__("select").select([sys.stdin], [], [], remaining(deadline))
            if not ready:
                raise Failure("SITE_MODEL_TIMEOUT")
            if sys.stdin.readline(32).strip() != "dispatch":
                raise Failure("SITE_MODEL_CANCELLED")
            remaining(deadline)
            isolation = {"policyVersion": "codex-tool-free-v1", "catalogSha256": digest(catalog), "toolCount": 0}
            result = {"text": None, "completed": False, "usage": {"inputTokens": None, "cachedInputTokens": None, "outputTokens": None, "totalTokens": None}}

            def event(value):
                if not isinstance(value, dict):
                    raise Failure("SITE_MODEL_INVALID_RESPONSE")
                kind = value.get("type")
                if kind in ("item.started", "item.updated", "item.completed"):
                    item = value.get("item", {})
                    if not isinstance(item, dict) or item.get("type") not in ("agent_message", "reasoning", "error"):
                        raise Failure("SITE_MODEL_ISOLATION_FAILED")
                    if kind == "item.completed" and item.get("type") == "agent_message":
                        text = item.get("text")
                        if not isinstance(text, str):
                            raise Failure("SITE_MODEL_INVALID_RESPONSE")
                        result["text"] = text
                        emit({"type": "agent_message", "text": text})
                elif kind == "turn.completed":
                    result["completed"] = True
                    usage = value.get("usage")
                    usage = usage if isinstance(usage, dict) else {}
                    for target, source in (("inputTokens", "input_tokens"), ("cachedInputTokens", "cached_input_tokens"), ("outputTokens", "output_tokens")):
                        number = usage.get(source)
                        if type(number) is int and 0 <= number <= 9007199254740991:
                            result["usage"][target] = number
                    if result["usage"]["inputTokens"] is not None and result["usage"]["outputTokens"] is not None:
                        total = result["usage"]["inputTokens"] + result["usage"]["outputTokens"]
                        result["usage"]["totalTokens"] = total if total <= 9007199254740991 else None
                    emit({"type": "turn_completed", "usage": result["usage"]})
                elif kind not in ("thread.started", "turn.started", "turn.failed", "error"):
                    raise Failure("SITE_MODEL_ISOLATION_FAILED")

            def dispatched():
                emit({"type": "dispatched", "runtimeVersion": version, "isolation": isolation})

            exec_env = {**env, "CODEX_HOME": codex_home} if codex_home else env
            code, stdout, stderr = execute(executable, base + ["exec", "--ignore-user-config", "--ignore-rules", "--ephemeral", "--json", "--sandbox", "read-only", "--skip-git-repo-check", "--output-schema", schema_path, "-"], exec_env, work, lock_fd, deadline, 262144, request["prompt"].encode(), event, dispatched)
            if code:
                raise Failure(classify(stdout, stderr))
            if not result["completed"]:
                category = classify(stdout, stderr)
                raise Failure("SITE_MODEL_INCOMPLETE_RESPONSE" if category == "SITE_MODEL_UNAVAILABLE" else category)
            if not result["text"]:
                raise Failure("SITE_MODEL_INVALID_RESPONSE")
            return {"text": result["text"], "observed": {"model": None, "effort": None}, "runtimeVersion": version, "usage": result["usage"], "isolation": isolation}
    finally:
        os.close(lock_fd)


if __name__ == "__main__":
    try:
        request = json.loads(sys.stdin.readline(1048577))
        result = main(request)
        emit({"type": "result", "result": result})
    except Failure as error:
        emit({"type": "failure", "code": error.code})
        sys.exit(1)
    except BaseException:
        # Never print tracebacks, paths, provider bodies or authentication bundles.
        emit({"type": "failure", "code": "SITE_MODEL_RUNTIME_UNAVAILABLE"})
        sys.exit(1)
