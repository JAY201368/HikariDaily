#!/usr/bin/env python3
"""Rebuild the frozen observation cohort; download original data; verify offline."""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
import gzip
import json

from common import CACHE, RESEARCH, canonical, digest, object_bytes, read_json, write_json
from eye2sky import acquire, candidate_rows, case_path, freeze, metadata, read_case


def audit(full_hash=False):
    cohort = read_json(RESEARCH / "cohort.json")
    if cohort["candidates"] != candidate_rows():
        raise ValueError("COHORT_REBUILD_MISMATCH")
    if digest(canonical(cohort)) != (RESEARCH / "cohort.sha256").read_text().split()[0]:
        raise ValueError("COHORT_HASH_MISMATCH")
    groups = {s: [r for r in cohort["candidates"] if r["split"] == s] for s in ("calibration", "independent")}
    for key in ("station", "date"):
        if {r[key] for r in groups["calibration"]} & {r[key] for r in groups["independent"]}:
            raise ValueError("SPLIT_LEAKAGE_" + key)
    states = Counter()
    unique = {}
    rows = []
    for row in cohort["candidates"]:
        if not case_path(row["id"]).exists():
            continue
        case = read_case(row["id"])
        states[case["status"]] += 1
        if case["status"] == "acquired":
            for f in case["frames"]:
                unique[f["asset"]["sha256"]] = f["asset"]
        rows.append({"id": case["id"], "split": case["split"], "status": case["status"],
                     "manifestSha256": digest(case_path(row["id"]).read_bytes()),
                     "frames": len(case.get("frames", [])), "label": case.get("label"),
                     "error": case.get("error")})
    for station in sorted({r["station"] for r in cohort["candidates"]}):
        path = RESEARCH / "stations" / f"{station}.json"
        if path.exists():
            for config in read_json(path)["configurations"]:
                unique[config["asset"]["sha256"]] = config["asset"]
                if config.get("mask"):
                    unique[config["mask"]["asset"]["sha256"]] = config["mask"]["asset"]
    def collect(value):
        if isinstance(value, dict):
            if value.get("cachePath") and value.get("sha256") and "bytes" in value:
                unique[value["sha256"]] = value
            for child in value.values():
                collect(child)
        elif isinstance(value, list):
            for child in value:
                collect(child)
    for path in RESEARCH.rglob("*.json"):
        collect(read_json(path))
    for path in RESEARCH.rglob("*.json.gz"):
        collect(json.loads(gzip.decompress(path.read_bytes())))
    if full_hash:
        for ref in unique.values():
            object_bytes(ref)
    report = {"version": "dataset-audit-v1", "cohortSha256": digest(canonical(cohort)),
              "cache": str(CACHE), "states": dict(states), "uniqueAssets": len(unique),
              "uniqueAssetBytes": sum(r["bytes"] for r in unique.values()), "hashesRead": full_hash,
              "splitStationAndDateLeakage": False, "cases": rows}
    write_json(RESEARCH / "inventory.json", report)
    print(json.dumps({k: v for k, v in report.items() if k != "cases"}, ensure_ascii=False), flush=True)
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("command", choices=["freeze", "metadata", "acquire", "audit"])
    parser.add_argument("--workers", type=int, default=2, choices=range(1, 5))
    parser.add_argument("--ids", nargs="*")
    parser.add_argument("--full-hash", action="store_true")
    parser.add_argument("--expansion", action="store_true", help="Frozen expansion candidates, in recorded order")
    args = parser.parse_args()
    if args.command == "freeze":
        print("frozen", len(freeze()["candidates"]), "initial", 64)
    elif args.command == "metadata":
        for station in ["OLUOL", "OLDLR", "ESENS", "LEEER"]:
            print(station, len(metadata(station)["configurations"]), flush=True)
    elif args.command == "acquire":
        rows = [r for r in read_json(RESEARCH / "cohort.json")["candidates"] if r["id"] in args.ids] if args.ids else [r for r in read_json(RESEARCH / "cohort.json")["candidates"] if r["tier"] == ("expansion" if args.expansion else "initial")]
        if args.expansion:
            initial = [r for r in read_json(RESEARCH / "cohort.json")["candidates"] if r["tier"] == "initial"]
            if not all(case_path(r["id"]).exists() for r in initial):
                raise ValueError("INITIAL_COHORT_NOT_FINISHED")
        with ThreadPoolExecutor(args.workers) as pool:
            for result in pool.map(acquire, rows):
                print(result["id"], result["status"], len(result.get("frames", [])), result.get("error", ""), flush=True)
        audit()
    else:
        audit(args.full_hash)


if __name__ == "__main__":
    main()
