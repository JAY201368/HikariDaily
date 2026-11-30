"""Audit real T05 input support without running a prediction or reading labels.

Mirror only the public point, layer-pairing and declared time-support contracts
used by readingsAt/createFieldContext. No model parameters or outputs are used.
"""
from collections import defaultdict
import datetime as dt
import gzip
import json
import math

from common import RESEARCH, canonical, digest, instant, object_bytes, read_json, write_json
from eye2sky import read_case


def require(condition, message):
    if not condition:
        raise ValueError(message)


def supports_window(series, window):
    ranges = []
    for index, sample in enumerate(series["samples"]):
        require(sample["state"] == "ok" and sample["value"] is not None, "MISSING_REQUIRED_INPUT")
        if sample["validRange"]:
            start, end = map(instant, (sample["validRange"]["start"], sample["validRange"]["end"]))
        else:
            require(series["temporalSemantics"] == "instant" and series["outputStepSeconds"] is not None, "UNDECLARED_TIME_SUPPORT")
            start = instant(sample["validTime"])
            end = start + dt.timedelta(seconds=series["outputStepSeconds"])
            if index + 1 < len(series["samples"]):
                end = min(end, instant(series["samples"][index + 1]["validTime"]))
        ranges.append((start, end))
    reached, stop = map(instant, window)
    for start, end in sorted(ranges):
        if start <= reached:
            reached = max(reached, end)
    require(reached >= stop, "REQUIRED_INPUT_TIME_GAP")


def pairing_identity(series):
    keys = ("sourceId", "provider", "dataset", "model", "runIdentity", "issuedAt", "pointId", "pressureHpa", "temporalSemantics", "grid", "outputStepSeconds")
    return canonical({**{key: series[key] for key in keys}, "times": [[s["validTime"], s["validRange"]] for s in series["samples"]]})


def run():
    cohort = read_json(RESEARCH / "cohort.json")
    initial = [r for r in cohort["candidates"] if r["tier"] == "initial"]
    frozen = read_json(RESEARCH / "labels/freeze.json")
    require(frozen["cohortSha256"] == digest(canonical(cohort)), "FROZEN_COHORT_CHANGED")
    for name, expected in frozen["files"].items():
        require(digest((RESEARCH / name).read_bytes()) == expected, "FROZEN_LABEL_OR_GEOMETRY_CHANGED: " + name)
    expected = {r["id"] for r in initial}
    paths = sorted((RESEARCH / "exports-spatial").glob("*.json"))
    require({p.stem for p in paths} == expected, "SPATIAL_CASE_SET_MISMATCH")
    plan = read_json(RESEARCH / "spatial-sampling-plan.json")
    sources, case_results = {}, []
    checked_pairs = 0
    for path in paths:
        manifest = read_json(path)
        evidence = json.loads(gzip.decompress(object_bytes(manifest["asset"])))
        case = read_case(path.stem)
        points = {p["id"]: p for p in evidence["samplingPlan"]["points"]}
        require(len(points) == 209, "SPATIAL_POINT_COUNT")
        require([points[p["id"]] for p in plan["points"]] == plan["points"], "FIXED_LATTICE_CHANGED")
        observer = points["observer"]
        require(all(observer[k] == evidence["target"][k] for k in ("latitude", "longitude")), "OBSERVER_NOT_EXACT_TARGET")
        grouped = defaultdict(list)
        for series in evidence["series"]:
            point = points[series["pointId"]]
            require(series["grid"]["requested"] == {k: point[k] for k in ("latitude", "longitude")}, "POINT_ID_COORDINATE_MISMATCH")
            grouped[(series["pointId"], series["field"], series["pressureHpa"])].append(series)
        aod_cells, aod_values, cloud_families, aod_families = set(), set(), set(), set()
        for point in points.values():
            layer_grids = set()
            for level in plan["pressureLevelsHpa"]:
                cloud = grouped[(point["id"], "cloudCoverPressure", level)]
                height = grouped[(point["id"], "geopotentialHeight", level)]
                require(len(cloud) == len(height) == 1, "LAYER_MISSING_OR_AMBIGUOUS")
                cloud, height = cloud[0], height[0]
                require(pairing_identity(cloud) == pairing_identity(height), "CLOUD_HEIGHT_SUPPORT_NOT_PAIRED")
                require(cloud["unit"] == "%" and height["unit"] == "m", "LAYER_UNITS")
                require(cloud["grid"]["nativeCellStatus"] == "verified" and cloud["grid"]["nativeCell"] is not None, "UNVERIFIED_NATIVE_CELL")
                require(cloud["grid"]["elevationM"] is not None and math.isfinite(cloud["grid"]["elevationM"]), "MISSING_TERRAIN")
                for entry in (cloud, height):
                    supports_window(entry, case["windowUtc"])
                cloud_families.add(tuple(cloud[k] for k in ("sourceId", "provider", "dataset", "model", "runIdentity", "issuedAt")))
                layer_grids.add(canonical(cloud["grid"]))
                checked_pairs += 1
            require(len(layer_grids) == 1, "PRESSURE_LAYERS_USE_DIFFERENT_GRIDS")
            aod = grouped[(point["id"], "aerosolOpticalDepth550", None)]
            require(len(aod) == 1, "AOD_MISSING_OR_AMBIGUOUS")
            aod = aod[0]
            require(aod["unit"] == "1" and aod["grid"]["nativeCellStatus"] == "verified", "AOD_UNIT_OR_CELL")
            supports_window(aod, case["windowUtc"])
            aod_cells.add(canonical(aod["grid"]["nativeCell"]))
            aod_values.add(aod["samples"][0]["value"])
            aod_families.add(tuple(aod[k] for k in ("sourceId", "provider", "dataset", "model", "runIdentity", "issuedAt")))
        require(len(cloud_families) == len(aod_families) == 1, "SPATIAL_POINTS_MIX_MODEL_RUN_FAMILIES")
        require(len(aod_cells) >= 208 and len(aod_values) > 10, "AOD_STATION_VALUE_REPLICATION")
        sources[path.stem] = manifest["asset"]["sha256"]
        case_results.append({"caseId": path.stem, "points": len(points), "aodNativeCells": len(aod_cells), "distinctFirstAodValues": len(aod_values)})
    cases = [read_case(row["id"]) for row in initial]
    gfs_objects = 0
    for path in (RESEARCH / "forecasts").glob("*.json.gz"):
        obj = json.loads(gzip.decompress(path.read_bytes()))
        peers = [c for c in cases if c["date"] == obj["runTime"][:10]]
        require(bool(peers), "UNPAIRED_GFS_OBJECT")
        require(instant(obj["validTime"]) == instant(obj["runTime"]) + dt.timedelta(hours=obj["leadHours"]), "GFS_VALID_LEAD_MISMATCH")
        require(all(instant(obj["availability"]["availableNoLaterThan"]) < instant(c["windowUtc"][0]) for c in peers), "GFS_PUBLISHED_AFTER_OBSERVATION")
        gfs_objects += 1
    cams_records = 0
    for name in ("records.json", "records-spatial.json"):
        for row in read_json(RESEARCH / "cams" / name)["records"]:
            peers = [c for c in cases if c["date"] == row["runTime"][:10]]
            require(bool(peers), "UNPAIRED_CAMS_RECORD")
            require(instant(row["validTime"]) == instant(row["runTime"]) + dt.timedelta(hours=row["leadHours"]), "CAMS_VALID_LEAD_MISMATCH")
            require(all(instant(row["publicationEvidence"]["availableNoLaterThan"]) < instant(c["windowUtc"][0]) for c in peers), "CAMS_AVAILABILITY_AFTER_OBSERVATION")
            cams_records += 1
    result = {"version": "historical-field-support-audit-v1", "cases": len(paths), "pairedCloudHeightPointLayers": checked_pairs,
              "gfsObjectsPublishedBeforeObservation": gfs_objects, "camsRecordsWithHistoricalAvailabilityBound": cams_records,
              "camsPerRunDisseminationReceiptObtained": False, "fullObservationWindowInputSupport": True,
              "labelsAndGeometryFreezeHashesMatch": True, "predictionOrParameterTuningRun": False,
              "exportAssetHashes": sources, "caseSupport": case_results}
    write_json(RESEARCH / "input-support-audit.json", result)
    print(json.dumps({k: v for k, v in result.items() if k not in ("exportAssetHashes", "caseSupport")}))


if __name__ == "__main__":
    run()
