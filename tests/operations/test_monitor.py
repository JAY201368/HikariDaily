import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from scripts.operations import monitor as ops
from scripts.operations.metrics import summarize


def snapshot(time, states=()):
    now = ops.datetime.fromisoformat("2026-12-13T" + time + "+08:00")
    slot = "afternoon" if now.hour >= 14 else "morning" if now.hour >= 8 else None
    cities = [{"placeId": city, "state": states[i] if i < len(states) else "complete",
               "firstPublishedAt": "2026-12-13T01:00:00Z" if slot == "morning" else None,
               "reason": None, "weatherAgeMs": 5000}
              for i, city in enumerate(ops.CITIES)] if slot else []
    status = {
        "staleRunningV3Runs": 0, "missingEligibleEditions": [],
        "runtime": {"queue": {"oldestReadySeconds": None}, "quota": [], "jobs": []},
        "readership": {"cities": cities, "slot": slot, "localDate": "2026-12-13"},
    }
    return {"at": now.isoformat(), "originHttp": 200, "publicHttp": 200, "tunnelReadyHttp": 200,
            "diskFreeRatio": .6, "probe": {"worker": True, "database": True, "status": status,
                                          "asOf": now.astimezone(ops.timezone.utc).isoformat()}}


class Monitor(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.db = ops.open_history(Path(folder.name) / "test.sqlite3")
        self.addCleanup(self.db.close)

    def save(self, data):
        return [(e["alert"], e["state"]) for e in ops.record(self.db, data, ops.checks(data))]

    def test_daily_slots_unknown_and_late_recovery(self):
        self.assertEqual(self.save(snapshot("07:55")), [])
        self.assertEqual(self.save(snapshot("09:25", ["data-only"])), [])
        self.assertEqual(self.save(snapshot("09:30", ["data-only", "partial"])),
                         [("edition/" + ops.CITIES[0], "firing")])
        self.assertEqual(self.save(snapshot("09:35", ["data-only"])), [])
        self.assertEqual(self.save(snapshot("09:40")), [("edition/" + ops.CITIES[0], "resolved")])
        self.save(snapshot("15:36"))
        day = ops.report(self.db, ops.date(2026, 12, 13))
        self.assertEqual(day["counts"], {"complete": 4, "partial": 1, "unknown": 6, "data-only": 1, "unavailable": 0})
        self.assertEqual(day["headReadableRate"], 5 / 12)
        self.assertEqual(day["editions"][0]["firstObservedReadableAt"], "2026-12-13T09:40:00+08:00")
        self.assertEqual(day["editions"][0]["firstPublishedAt"], "2026-12-13T01:00:00Z")
        self.assertEqual(len(day["events"]), 2)

    def test_no_duplicate_or_false_recovery_while_worker_is_unobservable(self):
        self.assertEqual(self.save(snapshot("08:00:00.100")), [])
        stopped = snapshot("08:00:00.800")
        stopped["probe"]["worker"] = False
        self.assertEqual(self.save(stopped), [("worker", "firing")])
        self.assertEqual(self.save(stopped), [])
        unknown = snapshot("08:05")
        unknown["probe"] = None
        self.assertEqual(self.save(unknown), [("probe", "firing")])
        self.assertCountEqual(self.save(snapshot("08:10")), [("worker", "resolved"), ("probe", "resolved")])
        self.assertEqual(self.save(snapshot("08:15")), [])

    def test_persistent_failures_resource_exhaustion_and_retention(self):
        for i in range(2):
            data = snapshot(f"08:{i * 5:02d}")
            runtime = data["probe"]["status"]["runtime"]
            runtime["jobs"] = [{"placeId": ops.CITIES[0], "jobId": "one", "kind": "check", "status": "retry_wait"}]
            runtime["queue"]["oldestReadySeconds"] = 900
            runtime["quota"] = [{"used": 100, "limit": 100}]
            data["diskFreeRatio"] = .01
            data["memoryAvailableRatio"] = .04
            result = self.save(data)
            if not i:
                self.assertCountEqual(result, [("quota", "firing"), ("queue", "firing"), ("disk", "firing")])
            else:
                self.assertCountEqual(result, [("check", "firing"), ("memory", "firing")])
        jobs = ops.report(self.db, ops.date(2026, 12, 13))["jobs"]
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0]["slot"], "morning")
        next_month = snapshot("08:15")
        next_month["at"] = "2027-01-15T08:15:00+08:00"
        self.save(next_month)
        report = ops.report(self.db, ops.date(2026, 12, 13))
        self.assertEqual((report["samples"], report["events"]), (0, []))

    def test_lost_database_does_not_mark_edition_healthy(self):
        self.save(snapshot("15:30", ["unavailable"]))
        data = snapshot("15:35")
        data["probe"].update(database=False, status=None)
        self.assertEqual(self.save(data), [("database", "firing")])
        self.assertCountEqual(self.save(snapshot("15:40")), [
            ("database", "resolved"), ("edition/" + ops.CITIES[0], "resolved")])

    def test_status_command_failures_do_not_leak_child_output(self):
        with patch.object(ops.subprocess, "run", side_effect=ops.subprocess.TimeoutExpired("private", 3)):
            self.assertIsNone(ops.worker_status(True))

    def test_log_report_separates_requests_and_unknown_model_duration(self):
        lines = ["private", "{broken", json.dumps({"event": "journal-model-step", "purpose": "v3-author",
                                                  "durationMs": None, "succeeded": False})]
        lines += [json.dumps({"event": "journal-read", "surface": "api", "cacheReads": 2, "cacheHits": 1,
                              "status": 503 if i == 20 else 200, "durationMs": i, "secret": "private"})
                  for i in range(1, 21)]
        result = summarize(lines)
        self.assertNotIn("private", json.dumps(result))
        self.assertEqual(result["api"]["durationMs"]["p95"], 19)
        self.assertEqual(result["api"]["cacheHitRate"], .5)
        self.assertEqual(result["api"]["serverErrors"], 1)
        self.assertEqual(result["v3-author"], {"count": 1, "failed": 1})
