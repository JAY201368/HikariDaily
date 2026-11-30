"""Report actual denominators and blockers without treating missing labels as negatives."""
from collections import Counter
import gzip
import importlib.metadata
import json
import platform
import sys

from common import CACHE, RESEARCH, canonical, digest, read_json, write_json
from eye2sky import case_path, read_case


def run(freeze_labels=False):
    cohort = read_json(RESEARCH/"cohort.json")
    initial = [r for r in cohort["candidates"] if r["tier"] == "initial"]
    cases = [read_case(r["id"]) for r in initial if case_path(r["id"]).exists()]
    labels = []
    for split in ("calibration", "independent"):
        file = RESEARCH/"labels"/f"{split}.json"
        if file.exists():
            labels += read_json(file)["labels"]
    stats = {}
    for split in ("calibration", "independent"):
        group = [c for c in cases if c["split"] == split]
        lab = [l for l in labels if l["split"] == split]
        stats[split] = {"initialCandidates": sum(r["split"] == split for r in initial), "caseStatus": dict(Counter(c["status"] for c in group)),
                        "reviewed": len(lab), "formalPositive": sum(l["occurred"] is True for l in lab),
                        "formalNegative": sum(l["occurred"] is False for l in lab), "unknown": sum(l["occurred"] is None for l in lab),
                        "fullWindowStrengthKnown": sum(l["strength"] is not None and not l["strengthIsLowerBound"] for l in lab),
                        "observedNonzeroStrengths": sorted({l["strength"] for l in lab if l["strength"]}),
                        "directionAndAreaKnown": sum(l["azimuthIntervals"] is not None for l in lab)}
        interval_path = RESEARCH/f"intervals/labels-{split}.json"
        il = read_json(interval_path)["labels"] if interval_path.exists() else []
        stats[split]["observableIntervals"] = {"allFrozenIntervals":len(il), "positive":sum(l["occurred"] is True for l in il), "negative":sum(l["occurred"] is False for l in il), "semanticUnknown":sum(l["occurred"] is None for l in il),
                                                 "positiveStationDays":len({l["caseId"] for l in il if l["occurred"] is True}), "negativeStationDays":len({l["caseId"] for l in il if l["occurred"] is False}),
                                                 "fullyPostSunsetNegativeIntervals":sum(l["occurred"] is False and l["sunsetOffsetsMinutes"][0]>=0 for l in il),
                                                 "durationSeconds":sum(l["durationSeconds"] for l in il), "qualifiedFrames":sum(l["frameCount"] for l in il)}
    acquired = [c for c in cases if c["status"] == "acquired"]
    frames = [f for c in acquired for f in c["frames"]]
    forecasts = [json.loads(gzip.decompress(p.read_bytes())) for p in (RESEARCH/"forecasts").glob("*.json.gz")]
    screens = [read_json(p) for p in (RESEARCH/"expansion-screen").glob("*.json")]
    coordinates = []
    for path in (RESEARCH/"stations").glob("*.json"):
        coordinates += [[c["latitude"], c["longitude"]] for c in read_json(path)["configurations"] if c["state"] == "ok"]
    minimum = all(stats[s]["observableIntervals"]["positiveStationDays"] >= 2 and stats[s]["observableIntervals"]["negativeStationDays"] >= 2 for s in stats) and len({l["strength"] for l in labels if l["strength"]}) >= 2
    result = {"version": "eye2sky-data-summary-v1", "cohortSha256": digest(canonical(cohort)), "splits": stats,
              "stations": sorted({c["station"] for c in acquired}), "region": "North-west Germany only; China performance not evaluated",
              "latitudeRange": [min(p[0] for p in coordinates), max(p[0] for p in coordinates)],
              "longitudeRange": [min(p[1] for p in coordinates), max(p[1] for p in coordinates)],
              "months": sorted({c["date"][:7] for c in acquired}), "originalFrames": len(frames),
              "frameQualityFlags": dict(Counter(q for f in frames for q in f["qualityFlags"])),
              "casesWithDirectoryGaps": sum(bool(c["quality"]["gaps"]) for c in acquired),
              "originalImageBytes": sum(f["asset"]["bytes"] for f in frames),
              "actualWindowTransferredBytes": sum(t["bytes"] for c in acquired for t in c["windowTransfers"]),
              "forecastObjectStatus": dict(Counter(f["status"] for f in forecasts)),
              "forecastRawMessageCount": sum(len(f.get("messages", [])) for f in forecasts),
              "expansionScreenStatus": dict(Counter(s["state"] for s in screens)),
              "expansionScreenReasons": dict(Counter(s.get("qualityReason", "failed") for s in screens)),
              "minimumObservableIntervalCoverageMet": minimum, "wholeWindowConfusionMatrixComputable":False,
              "failures": [{"id": c["id"], "error": c["error"]} for c in cases if c["status"] == "failed"],
              "cache": str(CACHE), "environment": {"platform": platform.platform(), "python": sys.version, "packages": {name: importlib.metadata.version(name) for name in ["astral", "cdsapi", "eccodes", "numpy", "Pillow", "PyYAML"]}},
              "configuredAgent": {"profile": "spec-worker-sol-high", "model": "gpt-6.1-sol", "reasoningEffort": "high"},
              "observedRuntimeAgentMetadata": None,
              "acceptanceGaps": []}
    if not minimum:
        result["acceptanceGaps"].append("Observable-interval station-day positive/negative minima not met")
    cams_job=read_json(RESEARCH/"cams/cohort.json") if (RESEARCH/"cams/cohort.json").exists() else None
    result["camsArchiveJob"]={k:cams_job.get(k) for k in ("requestId","status","submittedAt","checkedAt")} if cams_job else None
    if not (RESEARCH/"cams/records.json").exists():
        result["acceptanceGaps"].append("Authenticated historical CAMS cohort request is queued/running; complete original AOD cohort and integration remain unverified")
    spatial_job=read_json(RESEARCH/"cams/spatial.json") if (RESEARCH/"cams/spatial.json").exists() else None
    result["camsSpatialJob"]={k:spatial_job.get(k) for k in ("requestId","status","submittedAt","checkedAt")} if spatial_job else None
    if not (RESEARCH/"cams/records-spatial.json").exists():
        result["acceptanceGaps"].append("T05 dual-path real spatial CAMS extension queued; same frozen original dates/leads")
    for folder in ("exports","exports-spatial"):
        exports=[read_json(p) for p in (RESEARCH/folder).glob("*.json")]
        result[folder]={"cases":len(exports),"series":sum(e["series"] for e in exports)}
        if {e["caseId"] for e in exports} != {c["id"] for c in acquired}:
            result["acceptanceGaps"].append(folder+" does not contain the complete acquired cohort")
    result["spatialInput"]={"samplingPlan":"spatial-sampling-plan.json","gfsMessageExtractions":sum(bool(m.get("spatialExtractedInput")) for f in forecasts for m in f.get("messages",[])),"cloudPressureLevelsHpa":[1000,925,850,700,600,500,400,300,250,200,150,100],"nativeCellsNotReplicatedFromStation":True}
    result["geometryCalibration"]={"configurations":len(read_json(RESEARCH/"geometry-validation.json")),"correction":"geometry-corrections.json","originalLabels":"labels/published-geometry-original"}
    result["rawGlobalRetention"]={"releasedMessages":sum(m["asset"].get("cachePath") is None for f in forecasts for m in f.get("messages",[])),"policy":"remote-reconstructible-original-range; retained original URL/ETag/Range/SHA256 and actual extracted inputs"}
    support_path=RESEARCH/"input-support-audit.json"
    if support_path.exists():
        support=read_json(support_path)
        result["inputSupportAudit"]={"path":str(support_path.relative_to(RESEARCH)),"sha256":digest(support_path.read_bytes()),
                                     **{k:v for k,v in support.items() if k not in ("exportAssetHashes","caseSupport")}}
    else:
        result["acceptanceGaps"].append("Final spatial point/layer/time/publication/freeze support audit has not run")
    inventory=read_json(RESEARCH/"inventory.json")
    result["cacheAudit"]={k:inventory[k] for k in ("uniqueAssets","uniqueAssetBytes","hashesRead","splitStationAndDateLeakage")}
    if any(l["onset"] is None or l["peak"] is None or l["end"] is None for l in labels):
        result["wholeWindowTimingStatus"]="Censored onset/full-window peak/end remain unknown; interval timing and observed positive-frame times are separate from full-event timing"
    write_json(RESEARCH/"summary.json", result)
    if freeze_labels:
        write_json(RESEARCH/"labels/freeze.json", {"version": "labels-freeze-v1", "cohortSha256": result["cohortSha256"], "files": {str(p.relative_to(RESEARCH)):digest(p.read_bytes()) for p in [RESEARCH/"labels/calibration.json",RESEARCH/"labels/independent.json",RESEARCH/"intervals/labels-calibration.json",RESEARCH/"intervals/labels-independent.json",RESEARCH/"intervals/frozen.json",RESEARCH/"geometry-corrections.json"]}, "status": "frozen-observed-evidence-with-explicit-gaps", "modelParameterTuningStarted": False})
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return result


if __name__ == "__main__":
    run("--freeze-labels" in sys.argv)
