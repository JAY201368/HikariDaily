"""Authenticated ADS historical forecast retrieval. Never persist/print credentials or signed URLs."""
import argparse
import datetime as dt
import gzip
import logging

import numpy as np

from common import CACHE, RESEARCH, UTC, canonical, digest, iso, read_json, store, write_json

DATASET = "cams-global-atmospheric-composition-forecasts"


def selection(probe=False, spatial=False):
    dates = sorted({r["date"] for r in read_json(RESEARCH/"cohort.json")["candidates"] if r["tier"] == "initial"})
    return {"variable": ["total_aerosol_optical_depth_550nm"], "date": dates[:1] if probe else dates,
            "time": ["00:00"], "leadtime_hour": ["18"] if probe else ["15", "18", "21", "24"],
            "type": "forecast", "data_format": "grib", "area": [54, 7, 53, 9] if probe else ([66, -16, 40, 32] if spatial else [58, -1, 49, 14])}


def client():
    import cdsapi
    logging.getLogger("ecmwf.datastores").setLevel(logging.ERROR)
    return cdsapi.Client(quiet=True, progress=False, debug=False, wait_until_complete=False,
                         timeout=30, retry_max=2, sleep_max=10)


def run(action, probe=False, spatial=False):
    name = "spatial" if spatial else "probe" if probe else "cohort"
    path = RESEARCH/"cams"/f"{name}.json"
    value = read_json(path) if path.exists() else {"dataset": DATASET, "selection": selection(probe, spatial), "license": "CC-BY (ADS dataset page; accepted by user 2026-11-16)", "status": "not-submitted"}
    try:
        c = client()
        if action == "submit" and "requestId" not in value:
            remote = c.retrieve(DATASET, value["selection"])
            value.update({"requestId": remote.request_id, "submittedAt": iso(dt.datetime.now(UTC)), "status": "submitted"})
            write_json(path, value)  # Persist job identity before a follow-up status request can fail.
            value["status"] = remote.status
        elif "requestId" in value:
            remote = c.client.get_remote(value["requestId"])
            remote.update()
            value.update({"status": remote.status, "checkedAt": iso(dt.datetime.now(UTC)),
                          "remoteCreatedAt": str(remote.created_at), "remoteStartedAt": str(remote.started_at), "remoteUpdatedAt": str(remote.updated_at)})
            if remote.results_ready and action == "collect":
                target = CACHE/"cams"/f"{name}.grib"
                target.parent.mkdir(parents=True, exist_ok=True)
                remote.download(str(target))
                value.update({"asset": store(target.read_bytes()), "downloadedAt": iso(dt.datetime.now(UTC)), "status": "downloaded"})
                target.unlink()
        else:
            raise ValueError("JOB_NOT_SUBMITTED")
    except Exception as exc:
        # HTTP exception strings can include transient signed URLs. Keep only non-secret facts.
        response = getattr(exc, "response", None)
        value.update({"lastError": {"type": type(exc).__name__, "httpStatus": getattr(response, "status_code", None)},
                      "checkedAt": iso(dt.datetime.now(UTC))})
    write_json(path, value)
    print(name, value["status"], value.get("requestId"), value.get("lastError", ""), flush=True)
    return value


def decode(probe=False, spatial=False):
    from eccodes import codes_grib_new_from_file, codes_get, codes_get_array, codes_get_values, codes_release
    from common import object_bytes
    name = "spatial" if spatial else "probe" if probe else "cohort"
    value = read_json(RESEARCH/f"cams/{name}.json")
    data = object_bytes(value["asset"])
    target = CACHE/f"cams/decode-{name}.grib"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    records = []
    with target.open("rb") as stream:
        while True:
            handle = codes_grib_new_from_file(stream)
            if handle is None:
                break
            try:
                keys = ["shortName", "paramId", "name", "units", "typeOfLevel", "level", "dataType", "dataDate", "dataTime", "stepType", "startStep", "endStep", "validityDate", "validityTime", "Ni", "Nj", "iDirectionIncrementInDegrees", "jDirectionIncrementInDegrees", "missingValue"]
                meta = {key: codes_get(handle, key) for key in keys}
                if meta["paramId"] != 210207 or meta["stepType"] != "instant" or meta["dataType"] != "fc":
                    raise ValueError("UNEXPECTED_CAMS_PARAMETER_OR_TIME_SEMANTICS")
                run_time = dt.datetime.strptime(str(meta["dataDate"])+f"{meta['dataTime']:04d}", "%Y%m%d%H%M").replace(tzinfo=UTC)
                valid = dt.datetime.strptime(str(meta["validityDate"])+f"{meta['validityTime']:04d}", "%Y%m%d%H%M").replace(tzinfo=UTC)
                if run_time.hour != 0 or (valid-run_time).total_seconds() != int(meta["endStep"])*3600:
                    raise ValueError("CAMS_RUN_OR_VALID_TIME_MISMATCH")
                lat = codes_get_array(handle, "latitudes")
                lon = (codes_get_array(handle, "longitudes")+180)%360-180
                raw = codes_get_values(handle)
                decoded = {"grib": meta, "runTime": iso(run_time), "validTime": iso(valid), "leadHours": int(meta["endStep"]),
                           "coordinates": [[float(a), float(b)] for a, b in zip(lat, lon)],
                           "values": [None if not np.isfinite(x) or x == meta["missingValue"] else float(x) for x in raw],
                           "field": "aerosolOpticalDepth550", "unit": "1", "source": "CAMS operational atmospheric composition forecast, original ADS archive; not analysis/reanalysis"}
                policy_path = RESEARCH/"cams/publication-policy.json"
                policy = read_json(policy_path) if policy_path.exists() else None
                available = run_time+dt.timedelta(hours=10) if policy else None
                records.append({"runTime": decoded["runTime"], "validTime": decoded["validTime"], "leadHours": decoded["leadHours"],
                                "grib": meta, "extractedInput": store(gzip.compress(canonical(decoded), mtime=0)),
                                "publicationEvidence": {"availableNoLaterThan": iso(available) if available else None, "status": "documented-historical-operational-availability-bound" if policy else "historical-operational-publication-evidence-required",
                                                        "policyAsset": policy["asset"] if policy else None, "actualPerRunDisseminationReceipt": None, "currentDownloadTimestampNotUsed": True}})
            finally:
                codes_release(handle)
    target.unlink()
    write_json(RESEARCH/("cams/records-spatial.json" if spatial else "cams/records-probe.json" if probe else "cams/records.json"), {"sourceAsset": value["asset"], "dataset": DATASET, "records": records})
    print("CAMS decoded records", len(records))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["submit", "status", "collect", "decode"])
    parser.add_argument("--probe", action="store_true")
    parser.add_argument("--spatial", action="store_true")
    args = parser.parse_args()
    decode(args.probe,args.spatial) if args.action == "decode" else run(args.action,args.probe,args.spatial)
