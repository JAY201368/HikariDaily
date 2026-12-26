"""Host-side six-city probe, bounded history and transition notifications."""
import argparse
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
from datetime import date, datetime, timedelta, timezone

SHANGHAI = timezone(timedelta(hours=8))
CITIES = json.loads(Path(__file__).with_name("demo-cities.json").read_text())
SLOTS = {"morning": (9, 30), "afternoon": (15, 30)}
STATES = ("complete", "partial", "data-only", "unavailable", "unknown")
READABLE = STATES[:2]


def http_status(url):
    try:
        return int(subprocess.check_output([
            "curl", "-q", "-s", "--noproxy", "*", "--connect-timeout", "2", "--max-time", "5",
            "-o", os.devnull, "-w", "%{http_code}", "--", url,
        ], timeout=7, stderr=subprocess.DEVNULL))
    except (OSError, ValueError, subprocess.SubprocessError):
        return 0


def worker_status(compose):
    args = ["--conditions=react-server", "--import", "tsx", "scripts/journal-worker-status.ts", "--probe"]
    if compose:
        cmd = ["docker", "compose", "--env-file", os.getenv("HIKARI_DEMO_ENV_FILE", "/etc/hikari/public-demo.env"),
               "-f", os.getenv("HIKARI_DEMO_COMPOSE_FILE", "deploy/public-demo/docker-compose.yml"),
               "exec", "-T", "-u", "node", "hikari-app", "node", *args]
    else:
        cmd = ["node", "--env-file-if-exists=.env", "--env-file-if-exists=.env.local", *args]
    try:
        result = subprocess.run(cmd, env={**os.environ, "HIKARI_PUBLIC_DEMO": "1"},
                                capture_output=True, check=True, timeout=90)
        probe = json.loads(result.stdout)
        if not all(type(probe[k]) is bool for k in ("worker", "database")):
            raise ValueError
        return probe
    except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
        return None


def available_memory(path=Path("/proc/meminfo")):
    # The monitor runs on the VPS host, outside Docker. Other hosts can omit
    # Linux memory counters without changing the meaning of the other checks.
    try:
        fields = {k: int(v.split()[0]) for k, v in
                  (line.split(":", 1) for line in path.read_text().splitlines())}
        return fields["MemAvailable"] / fields["MemTotal"]
    except (OSError, ValueError, KeyError, IndexError, ZeroDivisionError):
        return None


def sample(args):
    origin = http_status(os.getenv("HIKARI_HEALTH_ORIGIN_URL", "http://127.0.0.1:3310/api/health"))
    tunnel = http_status(os.getenv("HIKARI_HEALTH_TUNNEL_URL", "http://127.0.0.1:3311/ready"))
    url = os.getenv("HIKARI_HEALTH_PUBLIC_URL")
    public = http_status(url) if url else None
    probe = worker_status(args.compose) if args.worker or args.compose else None
    now = datetime.now(SHANGHAI)
    disk = shutil.disk_usage(os.getenv("HIKARI_HEALTH_DISK_PATH", "/"))
    return {"at": now.isoformat(), "originHttp": origin, "tunnelReadyHttp": tunnel,
            "publicHttp": public, "diskFreeRatio": disk.free / disk.total,
            "memoryAvailableRatio": available_memory(), "load1": os.getloadavg()[0],
            "cpuCount": os.cpu_count(), "probe": probe}


def observation(probe):
    # Use the status script's clock. A slow check finishing after 14:00 must
    # never be counted as an afternoon edition if it inspected the morning.
    when = datetime.fromisoformat(probe["asOf"].replace("Z", "+00:00")).astimezone(SHANGHAI)
    reader = probe["status"]["readership"]
    slot = "afternoon" if when.hour >= 14 else "morning" if when.hour >= 8 else None
    if reader["slot"] != slot or reader["localDate"] != when.date().isoformat():
        raise ValueError("Inconsistent observation date")
    cities = reader["cities"]
    if sorted(c["placeId"] for c in cities) != (sorted(CITIES) if slot else []):
        raise ValueError("Incomplete observation")
    if any(c["state"] not in STATES for c in cities):
        raise ValueError("Invalid observation state")
    return when, slot, cities


def checks(data, include_worker=True):
    """True is an incident, False is a verified recovery, None is no evidence."""
    flags = {"origin": data["originHttp"] != 200, "tunnel": data["tunnelReadyHttp"] != 200,
             "disk": data["diskFreeRatio"] < .1}
    if data.get("memoryAvailableRatio") is not None:
        flags["memory"] = data["memoryAvailableRatio"] < .05
    if data["publicHttp"] is not None:
        flags["public"] = data["publicHttp"] != 200
    if not include_worker:
        return flags
    probe = data["probe"]
    flags["probe"] = not probe
    if not probe:
        return flags
    flags.update(worker=not probe["worker"], database=not probe["database"])
    status = probe["status"]
    if not status:
        flags["probe"] = probe["database"]
        return flags
    when, slot, cities = observation(probe)
    runtime = status["runtime"]
    flags["queue"] = (runtime["queue"]["oldestReadySeconds"] or 0) >= 900
    flags["stale-run"] = status["staleRunningV3Runs"] > 0
    flags["quota"] = any(q["used"] >= q["limit"] for q in runtime["quota"])
    # Judge the latest job per (place, kind), not a superseded failure.
    for kind in ("check", "generate"):
        latest = {}
        for job in runtime["jobs"]:
            if job["kind"] == kind and job["status"] != "superseded":
                latest.setdefault(job["placeId"], job)
        flags[kind] = any(j["status"] in ("failed", "retry_wait") for j in latest.values())
    flags["read-probe"] = any(c["state"] == "unknown" for c in cities)
    if slot and (when.hour, when.minute) >= SLOTS[slot]:
        for city in cities:
            state = city["state"]
            flags["edition/" + city["placeId"]] = None if state == "unknown" else state not in READABLE
    return flags


def open_history(path):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.executescript("""
        CREATE TABLE IF NOT EXISTS samples (at REAL PRIMARY KEY, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS alerts (name TEXT PRIMARY KEY, count INTEGER NOT NULL, active INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS events (at REAL NOT NULL, name TEXT NOT NULL, state TEXT NOT NULL);
    """)
    return db


def record(db, data, flags):
    at = datetime.fromisoformat(data["at"]).timestamp()
    transitions = []
    with db:
        db.execute("BEGIN IMMEDIATE")
        if not db.execute("INSERT OR IGNORE INTO samples VALUES (?,?)", (at, json.dumps(data))).rowcount:
            return []
        for table in ("samples", "events"):
            db.execute(f"DELETE FROM {table} WHERE at < ?", (at - 30 * 86400,))
        for key, failed in flags.items():
            if failed is None:
                continue
            old = db.execute("SELECT count,active FROM alerts WHERE name=?", (key,)).fetchone()
            count, active = old or (0, False)
            count = count + 1 if failed else 0
            firing = count >= (2 if key in ("check", "generate", "public", "tunnel", "memory") else 1)
            db.execute("INSERT OR REPLACE INTO alerts VALUES (?,?,?)", (key, count, firing))
            if active != firing:
                state = "firing" if firing else "resolved"
                db.execute("INSERT INTO events VALUES (?,?,?)", (at, key, state))
                transitions.append({"at": data["at"], "alert": key, "state": state})
    return transitions


def report(db, day):
    start = datetime.combine(day, datetime.min.time(), SHANGHAI)
    period = (int(start.timestamp()), int(start.timestamp()) + 86400)
    editions = {(s, p): {"slot": s, "placeId": p, "state": "unknown", "firstPublishedAt": None,
                         "firstObservedReadableAt": None, "observedAt": None} for s in SLOTS for p in CITIES}
    samples = 0
    # Each poll repeats cumulative job counters. Keep its latest observation
    # rather than counting the same model usage at every poll.
    jobs = {}
    for (body,) in db.execute("SELECT body FROM samples WHERE at>=? AND at<? ORDER BY at", period):
        samples += 1
        probe = json.loads(body)["probe"]
        if not probe or not probe["status"]:
            continue
        when, slot, cities = observation(probe)
        if not slot or when.date() != day:
            continue
        for job in probe["status"]["runtime"]["jobs"]:
            jobs[job["jobId"]] = {**job, "slot": slot, "observedAt": when.isoformat()}
        hour, minute = SLOTS[slot]
        due = start.replace(hour=hour, minute=minute)
        for c in cities:
            row = editions[slot, c["placeId"]]
            if c["state"] in READABLE and not row["firstObservedReadableAt"]:
                row["firstObservedReadableAt"] = when.isoformat()
            if c["firstPublishedAt"] and not row["firstPublishedAt"]:
                row["firstPublishedAt"] = c["firstPublishedAt"]
            # Only the first poll in the five-minute observation window counts.
            if due <= when < due + timedelta(minutes=5) and not row["observedAt"]:
                row.update(state=c["state"], observedAt=when.isoformat(),
                           reason=c["reason"], weatherAgeMs=c["weatherAgeMs"])
    counts = {s: sum(r["state"] == s for r in editions.values()) for s in STATES}
    events = [{"at": datetime.fromtimestamp(t, SHANGHAI).isoformat(), "alert": name, "state": state}
              for t, name, state in db.execute("SELECT * FROM events WHERE at>=? AND at<? ORDER BY at", period)]
    return {"localDate": day.isoformat(), "samples": samples, "expected": len(editions), "counts": counts,
            "headReadableRate": sum(counts[s] for s in READABLE) / len(editions),
            "editions": list(editions.values()), "events": events, "jobs": list(jobs.values())}


def main():
    parser = argparse.ArgumentParser()
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--compose", action="store_true")
    group.add_argument("--worker", action="store_true")
    group.add_argument("--report", type=date.fromisoformat)
    group.add_argument("--latest", action="store_true")
    parser.add_argument("--record", action="store_true", help="Persist the sample and print only alert transitions")
    args = parser.parse_args()
    if args.record and not (args.worker or args.compose):
        parser.error("--record requires --worker or --compose")
    os.umask(0o077)
    path = Path(os.getenv("HIKARI_MONITOR_DB", "~/.local/state/hikari/monitor.sqlite3")).expanduser()
    if args.report or args.latest:
        if not path.exists():
            parser.error("No monitoring history")
        db = open_history(path)
        if args.report:
            result = report(db, args.report)
        else:
            row = db.execute("SELECT body FROM samples ORDER BY at DESC LIMIT 1").fetchone()
            result = {"sample": json.loads(row[0]) if row else None,
                      "active": [r[0] for r in db.execute("SELECT name FROM alerts WHERE active=1")]}
        print(json.dumps(result, indent=2))
        return 0
    if args.record and not os.getenv("HIKARI_HEALTH_PUBLIC_URL"):
        parser.error("--record requires HIKARI_HEALTH_PUBLIC_URL")
    data = sample(args)
    try:
        flags = checks(data, args.worker or args.compose)
    except (ValueError, KeyError, TypeError, AttributeError):
        data["probe"] = None
        flags = checks(data)
    if args.record:
        notices = record(open_history(path), data, flags)
        for event in notices:
            print(json.dumps(event))
        return int(any(e["state"] == "firing" for e in notices))
    status = (data.pop("probe") or {}).get("status")
    data["worker"] = {k: status[k] for k in ("staleRunningV3Runs", "missingEligibleEditions")} if status else None
    data["ok"] = not any(flags.values())
    print(json.dumps({**data, "checks": flags}))
    return int(not data["ok"])


if __name__ == "__main__":
    raise SystemExit(main())
