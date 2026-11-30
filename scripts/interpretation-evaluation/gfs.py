"""Historical NOAA GFS messages and spatial extracts, with pre-observation availability proof."""
import datetime as dt
import email.utils
import gzip
import re
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from common import RESEARCH, UTC, canonical, digest, instant, iso, object_bytes, read_json, request, space_required, store, write_json, write_gzip
from eye2sky import case_path, read_case

LEVELS = [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100]
BBOX = {"south": 49, "north": 58, "west": -1, "east": 14}


def parse_index(text, total_bytes):
    rows = []
    for line in text.splitlines():
        fields = line.split(":")
        if len(fields) < 6:
            raise ValueError("INVALID_GRIB_INDEX")
        rows.append({"record": int(fields[0]), "offset": int(fields[1]), "reference": fields[2],
                     "parameter": fields[3], "level": fields[4], "stepDescription": fields[5], "indexLine": line})
    for i, row in enumerate(rows):
        row["endOffset"] = rows[i+1]["offset"] - 1 if i+1 < len(rows) else total_bytes - 1
    return rows


def selected(row):
    p, level, step = row["parameter"], row["level"], row["stepDescription"]
    match = re.fullmatch(r"(\d+) mb", level)
    if match:
        return p in ("HGT", "TCDC") and int(match[1]) in LEVELS
    if p in ("LCDC", "MCDC", "HCDC"):
        return "ave" not in step
    if p == "TCDC" and level == "entire atmosphere":
        return "ave" not in step
    if p in ("VIS", "GUST", "HGT", "PRATE") and level == "surface":
        return "ave" not in step
    if p == "APCP" and level == "surface":
        return True
    if p in ("DSWRF", "VBDSF", "VDDSF") and level == "surface":
        return True
    return (p in ("TMP", "DPT", "RH") and level == "2 m above ground") or (p in ("UGRD", "VGRD") and level == "10 m above ground")


def pairing(case):
    sunset = instant(case["sunsetUtc"])
    latest = sunset - dt.timedelta(hours=12)
    run = latest.replace(hour=(latest.hour // 6) * 6, minute=0, second=0, microsecond=0)
    start, end = map(instant, case["windowUtc"])
    first = int((start-run).total_seconds() // 10800) * 3
    last = int(np.ceil((end-run).total_seconds()/10800)) * 3
    return run, list(range(first, last + 1, 3))


def availability(headers, observation_start):
    lower = {k.lower(): v for k, v in headers.items()}
    value = lower.get("last-modified")
    if not value:
        raise ValueError("NO_HISTORICAL_PUBLICATION_EVIDENCE")
    modified = email.utils.parsedate_to_datetime(value)
    if modified >= observation_start:
        raise ValueError(f"PUBLICATION_AFTER_OBSERVATION: {iso(modified)}")
    return {"availableNoLaterThan": iso(modified), "kind": "original-public-NOAA-S3-object-LastModified",
            "originalHeader": value, "reason": "Object timestamp precedes observation; current retrieval time is not used as publication time",
            "etag": lower.get("etag")}


_SPATIAL_INDICES = {}

def decode_message(data, expected_run, forecast_hour, sampling_points=None):
    from eccodes import codes_new_from_message, codes_get, codes_get_array, codes_get_values, codes_release
    handle = codes_new_from_message(data)
    try:
        keys = ["edition", "shortName", "name", "units", "typeOfLevel", "level", "dataDate", "dataTime", "validityDate", "validityTime",
                "startStep", "endStep", "stepType", "stepRange", "gridType", "iDirectionIncrementInDegrees", "jDirectionIncrementInDegrees", "Ni", "Nj", "missingValue"]
        meta = {}
        for key in keys:
            try:
                meta[key] = codes_get(handle, key)
            except Exception:
                if key in ("iDirectionIncrementInDegrees", "jDirectionIncrementInDegrees"):
                    meta[key] = None
                else:
                    raise
        run = dt.datetime.strptime(str(meta["dataDate"]) + f"{meta['dataTime']:04d}", "%Y%m%d%H%M").replace(tzinfo=UTC)
        valid = dt.datetime.strptime(str(meta["validityDate"]) + f"{meta['validityTime']:04d}", "%Y%m%d%H%M").replace(tzinfo=UTC)
        if run != expected_run or valid != run + dt.timedelta(hours=forecast_hour):
            raise ValueError("GRIB_RUN_VALID_TIME_MISMATCH")
        lat = codes_get_array(handle, "latitudes")
        lon = (codes_get_array(handle, "longitudes") + 180) % 360 - 180
        values = codes_get_values(handle)
        if sampling_points:
            key = (meta["gridType"], meta["Ni"], meta["Nj"], digest(canonical(sampling_points)))
            if key not in _SPATIAL_INDICES:
                chosen = []
                for point in sampling_points:
                    distance = (lat-point["latitude"])**2 + (np.cos(np.radians(point["latitude"]))*(lon-point["longitude"]))**2
                    chosen.append(int(np.argmin(distance)))
                _SPATIAL_INDICES[key] = np.array(sorted(set(chosen)))
            indices = _SPATIAL_INDICES[key]
        else:
            mask = (lat >= BBOX["south"]) & (lat <= BBOX["north"]) & (lon >= BBOX["west"]) & (lon <= BBOX["east"])
            indices = np.flatnonzero(mask)
        # Stable coordinate order independent of original scanning direction.
        indices = indices[np.lexsort((lon[indices], -lat[indices]))]
        coordinates = [[round(float(lat[i]), 6), round(float(lon[i]), 6)] for i in indices]
        cropped = [None if not np.isfinite(values[i]) or values[i] == meta["missingValue"] else round(float(values[i]), 6) for i in indices]
        interval = None if meta["stepType"] == "instant" else [iso(run + dt.timedelta(hours=int(meta["startStep"]))), iso(run + dt.timedelta(hours=int(meta["endStep"])))]
        return {"grib": meta, "runTime": iso(run), "validTime": iso(valid), "leadHours": forecast_hour,
                "validRange": interval, "coordinates": coordinates, "values": cropped,
                "spatialAdapter": f"native {meta['gridType']} grid crop; no interpolation; geographic lat/lon; longitude normalized to [-180,180)",
                "unitAdapter": "Original GRIB units preserved; no guessed cloud fractions, radiation, visibility or precipitation conversion"}
    finally:
        codes_release(handle)


def acquire_object(run, hour, observation_start, product="pgrb2"):
    key = f"gfs-{'sflux-' if product == 'sflux' else ''}{run:%Y%m%d%H}-f{hour:03d}"
    path = RESEARCH / "forecasts" / f"{key}.json.gz"
    history = []
    if path.exists():
        import json
        existing = json.loads(gzip.decompress(path.read_bytes()))
        if existing["status"] == "acquired":
            availability(existing["object"]["headers"], observation_start)
            return existing
        history = existing.get("attemptHistory", [])
        history.append({"status":existing.get("status"),"error":existing.get("error")})
    value = {"id": key, "status": "pending", "version": "noaa-gfs-raw-adapter-v1", "attemptHistory":history}
    try:
        filename = f"gfs.t{run:%H}z.sfluxgrbf{hour:03d}.grib2" if product == "sflux" else f"gfs.t{run:%H}z.pgrb2.0p25.f{hour:03d}"
        url = f"https://noaa-gfs-bdp-pds.s3.amazonaws.com/gfs.{run:%Y%m%d}/{run:%H}/atmos/{filename}"
        _, head = request(url, method="HEAD")
        publication = availability(head["headers"], observation_start)
        length = int(next(v for k, v in head["headers"].items() if k.lower() == "content-length"))
        index, index_http = request(url + ".idx")
        indexed = parse_index(index.decode(), length)
        if product == "sflux":
            rows = [r for r in indexed if r["parameter"] in ("DSWRF", "VBDSF", "VDDSF", "NBDSF", "NDDSF") and r["level"] == "surface" and "ave" in r["stepDescription"]]
        else:
            rows = [r for r in indexed if selected(r)]
        space_required(sum(r["endOffset"]-r["offset"]+1 for r in rows))
        def fetch(row):
            # A per-message receipt makes partial failures resumable without another large download.
            receipt = RESEARCH / "forecast-receipts" / key / f"{row['record']}.json"
            if receipt.exists():
                ref = read_json(receipt)
                if ref["asset"].get("cachePath"):
                    data = object_bytes(ref["asset"])
                else:
                    data, http = request(ref["source"]["url"], tuple(ref["source"]["range"]))
                    if digest(data) != ref["asset"]["sha256"]:
                        raise ValueError("RECONSTRUCTED_RAW_HASH_MISMATCH")
                    ref["asset"] = store(data)
                    ref["lastReconstruction"] = http
                    write_json(receipt, ref)
            else:
                data, http = request(url, (row["offset"], row["endOffset"]))
                ref = {"index": row, "source": http, "asset": store(data)}
                write_json(receipt, ref)
            decoded = decode_message(data, run, hour)
            extraction = store(gzip.compress(canonical(decoded), mtime=0))
            summary = {k: v for k, v in decoded.items() if k not in ("coordinates", "values")}
            summary["spatialCellCount"] = len(decoded["values"])
            return {**ref, "decoded": summary, "extractedInput": extraction}
        with ThreadPoolExecutor(max_workers=2 if product == "sflux" else 4) as pool:
            messages = list(pool.map(fetch, rows))
        value.update({"status": "acquired", "object": head, "availability": publication,
                      "index": {"source": index_http, "asset": store(index)}, "runTime": iso(run),
                      "validTime": iso(run+dt.timedelta(hours=hour)), "leadHours": hour,
                      "gridCrop": BBOX, "outputStepHours": 3, "product": product,
                      "messages": messages,
                      "adaptationDifferences": ["Original NOAA GFS output grid as recorded per GRIB message, not Open-Meteo gfs_seamless", "Only 3-hourly selected valid times; instant fields are not relabelled hourly", "DSWRF averaging interval retained from GRIB startStep/endStep; no division by 3", "sflux visible/near-infrared direct and diffuse bands are separate raw fields; sum only same run/validRange/grid/unit bands" if product == "sflux" else "Direct/diffuse components absent in pgrb2; complementary sflux product is acquired separately", "CAMS 550nm AOD is a separately paired operational forecast", "MET/IFS current-product cross-source fields absent; independent forecast evaluation uses original GFS"]})
    except Exception as exc:
        value.update({"status": "failed", "error": f"{type(exc).__name__}: {exc}"})
    path.parent.mkdir(parents=True, exist_ok=True)
    write_gzip(path, value)
    return value


def acquire_all():
    cohort = read_json(RESEARCH / "cohort.json")
    cases = [read_case(r["id"]) for r in cohort["candidates"] if case_path(r["id"]).exists()]
    pairs = []
    for case in cases:
        if case["status"] != "acquired":
            continue
        run, hours = pairing(case)
        objects = []
        for hour in hours:
            result = acquire_object(run, hour, instant(case["windowUtc"][0]))
            print(case["id"], result["id"], result["status"], result.get("error", ""), flush=True)
            objects.append({"id": result["id"], "status": result["status"], "validTime": result.get("validTime"),
                            "leadHours": hour, "availableNoLaterThan": result.get("availability", {}).get("availableNoLaterThan")})
        pairs.append({"caseId": case["id"], "split": case["split"], "runTime": iso(run),
                      "sunsetLeadHours": round((instant(case["sunsetUtc"])-run).total_seconds()/3600, 4),
                      "observationWindow": case["windowUtc"], "forecasts": objects})
        write_json(RESEARCH / "pairings.json", {"version": "gfs-pairing-v1", "pairs": pairs})


if __name__ == "__main__":
    acquire_all()
