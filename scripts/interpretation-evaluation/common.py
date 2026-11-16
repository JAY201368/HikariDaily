"""Offline research I/O. No application imports, credentials or runtime dependency changes."""
import datetime as dt
import hashlib
import http.client
import gzip
import json
import os
from pathlib import Path
import shutil
import time
import urllib.error
import urllib.request
import uuid

ROOT = Path(__file__).resolve().parents[2]
RESEARCH = ROOT / "research/interpretation"
CACHE = Path(os.environ.get("HIKARI_EVALUATION_CACHE", str(Path.home() / "Library/Caches/HikariDaily/interpretation-evaluation")))
UTC = dt.timezone.utc


def iso(value):
    return value.astimezone(UTC).isoformat().replace("+00:00", "Z")


def instant(value):
    return dt.datetime.fromisoformat(value.replace("Z", "+00:00"))


def canonical(value):
    return (json.dumps(value, sort_keys=True, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write_json(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(canonical(value))
    tmp.replace(path)


def write_gzip(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_bytes(gzip.compress(canonical(value), mtime=0))
    tmp.replace(path)


def read_json(path):
    return json.loads(Path(path).read_text())


def space_required(size):
    CACHE.mkdir(parents=True, exist_ok=True)
    free = shutil.disk_usage(CACHE).free
    # Preserve 1GiB for the OS; this is a disk safety condition, not a sample budget.
    if free < size + 1024**3:
        raise OSError(f"INSUFFICIENT_DISK: free={free}, nextBytes={size}, reserve={1024**3}")
    return free


def request(url, byte_range=None, method="GET", attempts=3):
    # The file server can truncate long responses. Small checked ranges bound retries.
    if byte_range and byte_range[1]-byte_range[0]+1 > 8*1024**2:
        blocks, receipts = [], []
        for start in range(byte_range[0], byte_range[1]+1, 8*1024**2):
            stop = min(byte_range[1], start+8*1024**2-1)
            block, receipt = request(url, (start, stop), attempts=attempts)
            blocks.append(block)
            receipts.append(receipt)
        data = b"".join(blocks)
        return data, {"url": url, "range": list(byte_range), "status": 206, "headers": receipts[0]["headers"],
                      "chunks": receipts, "attempt": max(r["attempt"] for r in receipts),
                      "retrievedAt": receipts[-1]["retrievedAt"], "sha256": digest(data), "bytes": len(data)}
    headers = {"User-Agent": "HikariDaily-observation-research/1.0", "Accept-Encoding": "identity"}
    if byte_range:
        headers["Range"] = f"bytes={byte_range[0]}-{byte_range[1]}"
    last = None
    for attempt in range(attempts):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers, method=method), timeout=90) as r:
                if byte_range and (r.status != 206 or not r.headers.get("Content-Range", "").startswith(f"bytes {byte_range[0]}-")):
                    raise ValueError("RANGE_NOT_HONORED")
                data = r.read() if method != "HEAD" else b""
                if byte_range and len(data) != byte_range[1] - byte_range[0] + 1:
                    raise ValueError("TRUNCATED_RANGE")
                return data, {"url": url, "range": list(byte_range) if byte_range else None,
                              "status": r.status, "headers": dict(r.headers), "attempt": attempt + 1,
                              "retrievedAt": iso(dt.datetime.now(UTC)), "sha256": digest(data), "bytes": len(data)}
        except (OSError, ValueError, http.client.HTTPException) as exc:
            last = exc
            if isinstance(exc, urllib.error.HTTPError) and exc.code in (400, 401, 403, 404):
                break
            if attempt < attempts - 1:
                time.sleep(2**attempt)
    raise RuntimeError(f"{url}: {type(last).__name__}: {last}") from last


def store(data):
    sha = digest(data)
    target = CACHE / "objects" / sha[:2] / sha
    if not target.exists():
        space_required(len(data))
        target.parent.mkdir(parents=True, exist_ok=True)
        tmp = target.with_name(target.name+"."+uuid.uuid4().hex+".tmp")
        tmp.write_bytes(data)
        tmp.replace(target)
    elif digest(target.read_bytes()) != sha:
        raise ValueError(f"CORRUPT_CACHE_OBJECT: {sha}")
    return {"sha256": sha, "bytes": len(data), "cachePath": str(target.relative_to(CACHE))}


def object_bytes(ref):
    data = (CACHE / ref["cachePath"]).read_bytes()
    if digest(data) != ref["sha256"]:
        raise ValueError("HASH_MISMATCH")
    return data
