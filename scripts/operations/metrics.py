"""Summarize a bounded interval of unprefixed application logs, never raw rows."""
from collections import defaultdict
import json
from math import ceil, isfinite
import sys


def summarize(lines):
    groups = defaultdict(list)
    for line in lines:
        if not line.startswith("{"):
            continue
        try:
            row = json.loads(line)
        except ValueError:
            continue
        if not isinstance(row, dict):
            continue
        if row.get("event") == "journal-read" and row.get("surface") in ("api", "ssr"):
            key = row["surface"]
            if type(row.get("status")) is not int:
                continue
        elif row.get("event") == "journal-model-step" and row.get("purpose") in (
            "v3-director", "v3-author", "v3-polish-repair", "v3-chief-editor"
        ):
            key = row["purpose"]
        else:
            continue
        groups[key].append({k: v for k, v in row.items() if k in (
            "status", "durationMs", "lookupMs", "readMs", "serializeMs", "cacheReads", "cacheHits", "succeeded"
        ) and type(v) in (int, float, bool) and isfinite(v) and v >= 0})
    result = {}
    for group, rows in groups.items():
        item = result[group] = {"count": len(rows)}
        if group in ("api", "ssr"):
            reads = sum(r.get("cacheReads", 0) for r in rows)
            hits = sum(r.get("cacheHits", 0) for r in rows)
            item.update(serverErrors=sum(r.get("status", 0) >= 500 for r in rows),
                        clientErrors=sum(400 <= r.get("status", 0) < 500 for r in rows),
                        cacheReads=reads, cacheHitRate=hits / reads if reads else None)
        else:
            item["failed"] = sum(r.get("succeeded") is False for r in rows)
        for field in ("durationMs", "lookupMs", "readMs", "serializeMs"):
            values = sorted(r[field] for r in rows if field in r)
            if values:
                item[field] = {"known": len(values), **{
                    f"p{p}": round(values[ceil(len(values) * p / 100) - 1], 2) for p in (50, 95, 99)
                }}
    return result


if __name__ == "__main__":
    print(json.dumps(summarize(sys.stdin), indent=2))
