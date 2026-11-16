"""Export actual historical inputs to accepted weather-evidence-v1, including true intervals.

Only spatial nearest-cell selection and named unit/band derivations are performed.
No time interpolation, current-weather substitution or fabricated hourly rain/DNI.
"""
import argparse
import copy
import datetime as dt
import gzip
import json
import math

from common import RESEARCH, canonical, digest, instant, iso, object_bytes, read_json, store, write_json
from eye2sky import active_config, read_case
from gfs import pairing


def source_records(case, spatial=False):
    runtime, hours = pairing(case)
    records = []
    for hour in hours:
        for prefix in ("gfs-", "gfs-sflux-"):
            path = RESEARCH/"forecasts"/f"{prefix}{runtime:%Y%m%d%H}-f{hour:03d}.json.gz"
            if not path.exists():
                continue
            obj = json.loads(gzip.decompress(path.read_bytes()))
            if obj["status"] != "acquired":
                continue
            for m in obj["messages"]:
                decoded = json.loads(gzip.decompress(object_bytes(m["spatialExtractedInput"] if spatial else m["extractedInput"]))) if m.get("extractedInput") else m["decoded"]
                records.append((obj, m["index"], decoded, m["asset"]["sha256"]))
    return records


def mapped(index, decoded):
    p, level = index["parameter"], index["level"]
    if p == "HGT" and level.endswith(" mb"):
        return "geopotentialHeight", "m", "GRIB geopotential metres retained as numerical geopotential height in canonical metres; not converted to geometric altitude", lambda v: v
    if p == "TCDC" and level.endswith(" mb"):
        return "cloudCoverPressure", "%", None, lambda v: v
    mapping = {"VIS": ("visibility", "m"), "LCDC": ("cloudLow", "%"), "MCDC": ("cloudMid", "%"), "HCDC": ("cloudHigh", "%"),
               "GUST": ("windGust", "m/s"), "RH": ("humidity", "%"), "UGRD": ("windU10m", "m/s"), "VGRD": ("windV10m", "m/s")}
    if p == "TCDC" and level == "entire atmosphere":
        return "cloudTotal", "%", None, lambda v: v
    if p == "TMP" and level == "2 m above ground":
        return "temperature", "°C", "Subtract273.15 from original Kelvin", lambda v: v-273.15
    if p == "DPT" and level == "2 m above ground":
        return "dewPoint", "°C", "Subtract273.15 from original Kelvin", lambda v: v-273.15
    if p == "APCP":
        return "precipitation", "mm", "Water-equivalent column1kg/m2=1mm; preserve original accumulation interval; no temporal division", lambda v: v
    if p in ("DSWRF", "VBDSF", "VDDSF", "NBDSF", "NDDSF"):
        return {"DSWRF": "shortwaveRadiation", "VBDSF": "visibleBeamFlux", "VDDSF": "visibleDiffuseFlux", "NBDSF": "nearInfraredBeamFlux", "NDDSF": "nearInfraredDiffuseFlux"}[p], "W/m2", None, lambda v: v
    if p in mapping:
        field, unit = mapping[p]
        return field, unit, None, lambda v: v
    return None


def cams_series(case, plan, spatial=False):
    path = RESEARCH/("cams/records-spatial.json" if spatial else "cams/records.json")
    if not path.exists():
        return []
    archive = read_json(path)
    receipt = read_json(RESEARCH/("cams/spatial.json" if spatial else "cams/cohort.json"))
    matched = [r for r in archive["records"] if r["runTime"].startswith(case["date"]+"T00:")]
    if not matched:
        return []
    for row in matched:
        available = row["publicationEvidence"]["availableNoLaterThan"]
        if available is None or instant(available) >= instant(case["windowUtc"][0]):
            raise ValueError("CAMS_AVAILABILITY_NOT_BEFORE_OBSERVATION")
    decoded_rows = [(row,json.loads(gzip.decompress(object_bytes(row["extractedInput"])))) for row in sorted(matched,key=lambda r:r["validTime"])]
    output = []
    for point in plan["points"]:
        samples = []
        cells = []
        for row,d in decoded_rows:
            n = min(range(len(d["coordinates"])),key=lambda n:(d["coordinates"][n][0]-point["latitude"])**2+(math.cos(math.radians(point["latitude"]))*((d["coordinates"][n][1]-point["longitude"])))**2)
            cell = {"latitude":d["coordinates"][n][0],"longitude":d["coordinates"][n][1]}
            cells.append(cell)
            value = d["values"][n]
            samples.append({"validTime":d["validTime"],"validRange":None,"value":value,"state":"missing" if value is None else "ok","reasonCode":"raw-cams-grid-value-missing" if value is None else None})
        if any(c!=cells[0] for c in cells):
            raise ValueError("CAMS_GRID_CELL_CHANGED_WITHIN_RUN")
        meta=matched[0]["grib"]
        resolution=meta["iDirectionIncrementInDegrees"] if meta["iDirectionIncrementInDegrees"]==meta["jDirectionIncrementInDegrees"] else None
        output.append({"id":"pending","sourceId":"cams-historical","provider":"ECMWF/Copernicus Atmosphere Data Store","dataset":"CAMS global atmospheric composition forecasts original operational archive","model":"cams-ifs-47r3-operational-2022",
                       "upstreamLineage":["ECMWF-CAMS-operational"],"field":"aerosolOpticalDepth550","pressureHpa":None,"unit":"1","rawUnit":meta["units"],"pointId":point["id"],
                       "grid":{"requested":{"latitude":point["latitude"],"longitude":point["longitude"]},"responseReference":cells[0],"nativeResolutionDegrees":resolution,"nativeCell":cells[0],"selection":"nearest","nativeCellStatus":"verified","elevationM":None},
                       "issuedAt":matched[0]["runTime"],"runIdentity":"exact-run","fetchedAt":receipt["downloadedAt"],"checkedAt":receipt["downloadedAt"],"nativeStepSeconds":None,"outputStepSeconds":10800,"temporalSemantics":"instant",
                       "derivation":{"status":"native","method":None,"inputFields":["total_aerosol_optical_depth_550nm"],"references":["https://ads.atmosphere.copernicus.eu/datasets/cams-global-atmospheric-composition-forecasts"]},
                       "attributionUrl":"https://ads.atmosphere.copernicus.eu/datasets/cams-global-atmospheric-composition-forecasts","notes":["Original forecast, not analysis/reanalysis; 550nm total-column dimensionless AOD", "Historical 2021-10-13 official operational guarantee bounds00UTC availability by10UTC; per-run dissemination receipt unavailable", "original-GRIB-SHA256="+archive["sourceAsset"]["sha256"]],"samples":samples})
    return output


def export(case_id, plan=None, spatial=False):
    case = read_case(case_id)
    config = active_config(case["station"], case["date"])
    if spatial and plan is None:
        from spatial import plan as spatial_plan
        plan=spatial_plan()
    plan = plan or {"id": f"historical-station-{case['station']}", "version": "historical-grid-nearest-v1", "points": [{"id": "station", "latitude": config["latitude"], "longitude": config["longitude"]}],
                    "pressureLevelsHpa": [1000,925,850,700,600,500,400,300,250,200,150,100]}
    if spatial:
        plan=copy.deepcopy(plan)
        plan["id"] += "-with-observer-"+case["station"]
        plan["points"].append({"id":"observer","latitude":config["latitude"],"longitude":config["longitude"]})
    for point in plan["points"]:
        if not all(math.isfinite(point[k]) for k in ("latitude","longitude")) or not ((40<=point["latitude"]<=66 and -16<=point["longitude"]<=32) if spatial else (49<=point["latitude"]<=58 and -1<=point["longitude"]<=14)):
            raise ValueError("REQUESTED_POINT_OUTSIDE_HISTORICAL_CROP")
    groups = {}
    radiation = {}
    records=source_records(case, spatial)
    original_by_hash={h:d for obj,index,d,h in source_records(case)} if spatial else {}
    selected_indices = {}
    ground={(d["runTime"],d["validTime"],"grid"):(d,h) for obj,index,d,h in records if obj.get("product","pgrb2")=="pgrb2" and index["parameter"]=="HGT" and index["level"]=="surface"}
    if spatial:
        ground.update({(d["runTime"],d["validTime"],"observer"):(original_by_hash[h],h) for obj,index,d,h in records if obj.get("product","pgrb2")=="pgrb2" and index["parameter"]=="HGT" and index["level"]=="surface"})
    def append(obj, index, d, raw_hash, point, field, unit, method, convert):
        lat, lon = point["latitude"], point["longitude"]
        grid_key = (d["grib"].get("gridType"), d["grib"]["Ni"], d["grib"]["Nj"], len(d["coordinates"]), tuple(d["coordinates"][0]), tuple(d["coordinates"][-1]), point["id"])
        if grid_key not in selected_indices:
            selected_indices[grid_key] = min(range(len(d["coordinates"])), key=lambda n: (d["coordinates"][n][0]-lat)**2 + (math.cos(math.radians(lat))*(d["coordinates"][n][1]-lon))**2)
        selected_index = selected_indices[grid_key]
        cell = d["coordinates"][selected_index]
        pressure = int(index["level"].split()[0]) if index["level"].endswith(" mb") else None
        statistic = d["grib"]["stepType"]
        semantics = "instant" if statistic == "instant" else "interval-mean" if statistic == "avg" else "interval-sum" if statistic == "accum" else None
        if semantics is None:
            raise ValueError("UNSUPPORTED_HISTORICAL_STATISTIC")
        interval = None if d["validRange"] is None else {"start": d["validRange"][0], "end": d["validRange"][1]}
        support_seconds = 0 if interval is None else (instant(interval["end"])-instant(interval["start"])).total_seconds()
        key = (obj.get("product", "pgrb2"), field, pressure, point["id"], semantics, support_seconds, d["runTime"])
        if key not in groups:
            coords = {"latitude": cell[0], "longitude": cell[1]}
            native_resolution = .25 if obj.get("product", "pgrb2") == "pgrb2" else None
            terrain=ground.get((d["runTime"],d["validTime"],"observer" if spatial and point["id"]=="observer" else "grid")) if obj.get("product","pgrb2")=="pgrb2" else None
            elevation=None
            if terrain:
                if terrain[0]["coordinates"]!=d["coordinates"]:
                    raise ValueError("SURFACE_HEIGHT_GRID_MISMATCH")
                elevation=terrain[0]["values"][selected_index]
            source_url = obj["object"]["url"]
            groups[key] = {"id": "pending", "sourceId": "noaa-gfs-historical-"+obj.get("product","pgrb2"), "provider": "NOAA NCEP / NODD S3", "dataset": "NOAA GFS original operational archive", "model": "gfs-original-2022",
                           "upstreamLineage": ["NOAA-NCEP-GFS-operational-2022"], "field": field, "pressureHpa": pressure, "unit": unit, "rawUnit": d["grib"]["units"], "pointId": point["id"],
                           "grid": {"requested": {"latitude": lat,"longitude":lon}, "responseReference": coords, "nativeResolutionDegrees": native_resolution, "nativeCell": coords, "selection": "nearest", "nativeCellStatus": "verified", "elevationM": elevation},
                           "issuedAt": d["runTime"], "runIdentity": "exact-run", "fetchedAt": obj["object"]["retrievedAt"], "checkedAt": obj["object"]["retrievedAt"],
                           "nativeStepSeconds": None, "outputStepSeconds": 10800 if semantics == "instant" else None, "temporalSemantics": semantics,
                           "derivation": {"status": "derived" if method else "native", "method": method, "inputFields": [index["parameter"]], "references": [source_url]},
                           "attributionUrl": "https://registry.opendata.aws/noaa-gfs-bdp-pds/", "notes": ["Actual original forecast times; nearest native cell; no temporal interpolation", "nativeStepSeconds not inferred from research3h sampling", "original-message-SHA256="+raw_hash], "samples": []}
            if terrain:
                groups[key]["notes"].append("native-product-grid terrain height from original HGTsurface; message-SHA256="+terrain[1])
        raw = d["values"][selected_index]
        source_url = obj["object"]["url"]
        if source_url not in groups[key]["derivation"]["references"]:
            groups[key]["derivation"]["references"].append(source_url)
        note = "original-message-SHA256="+raw_hash
        if note not in groups[key]["notes"]:
            groups[key]["notes"].append(note)
        value = None if raw is None else convert(raw)
        groups[key]["samples"].append({"validTime": d["validTime"], "validRange": interval, "value": value, "state": "missing" if value is None else "ok", "reasonCode": "raw-grid-value-missing" if value is None else None})
        if obj.get("product") == "sflux":
            radiation[(point["id"], d["runTime"], d["validTime"], str(interval), index["parameter"])] = (groups[key], groups[key]["samples"][-1], raw_hash)
    for obj, index, d, raw_hash in records:
        mapping = mapped(index, d)
        if mapping:
            for point in plan["points"]:
                append(obj,index,original_by_hash[raw_hash] if spatial and point["id"]=="observer" else d,raw_hash,point,*mapping)
    # Add bands after point selection; matching contexts and native cell are checked explicitly.
    derived_series = []
    for key, (first_series, first_sample, first_hash) in radiation.items():
        if key[-1] not in ("VBDSF", "VDDSF"):
            continue
        partner = "NBDSF" if key[-1] == "VBDSF" else "NDDSF"
        other = radiation.get((*key[:-1], partner))
        if not other:
            continue
        second_series, second_sample, second_hash = other
        if first_series["grid"] != second_series["grid"] or first_sample["validRange"] != second_sample["validRange"] or first_series["rawUnit"] != second_series["rawUnit"]:
            raise ValueError("RADIATION_BAND_SUPPORT_MISMATCH")
        field = "directRadiationHorizontal" if key[-1] == "VBDSF" else "diffuseRadiation"
        sample = {**first_sample, "value": None if first_sample["value"] is None or second_sample["value"] is None else first_sample["value"]+second_sample["value"]}
        sample.update(state="missing" if sample["value"] is None else "ok", reasonCode="missing-band-input" if sample["value"] is None else None)
        derived_series.append({**first_series, "field": field, "samples": [sample], "derivation": {"status": "derived", "method": "Visible+near-infrared band addition; identical original run/grid/unit/mean interval", "inputFields": [key[-1],partner], "references": first_series["derivation"]["references"]}, "notes": ["input-message-SHA256="+first_hash, "input-message-SHA256="+second_hash, "No instantaneous solar-cosine division to fabricate interval DNI"]})
    for key, u in list(groups.items()):
        if u["field"] != "windU10m":
            continue
        v = groups.get((key[0],"windV10m",*key[2:]))
        if v is None or u["grid"] != v["grid"]:
            continue
        v_samples={sample["validTime"]:sample for sample in v["samples"]}
        samples=[]
        for sample in u["samples"]:
            other=v_samples.get(sample["validTime"])
            value=None if other is None or sample["value"] is None or other["value"] is None else math.hypot(sample["value"],other["value"])
            samples.append({**sample,"value":value,"state":"missing" if value is None else "ok","reasonCode":"missing-wind-component" if value is None else None})
        derived_series.append({**u,"field":"windSpeed","samples":samples,"notes":sorted(set(u["notes"]+v["notes"])),"derivation":{"status":"derived","method":"hypot(UGRD10m,VGRD10m), identical run/native cell/valid time and m/s units","inputFields":["UGRD10m","VGRD10m"],"references":u["derivation"]["references"]}})
    historical_cams = cams_series(case,plan,spatial)
    series = list(groups.values())+derived_series+historical_cams
    for s in series:
        s["samples"].sort(key=lambda x:x["validTime"])
        s["id"] = "historical-series-"+digest(canonical({k:v for k,v in s.items() if k not in ("id","fetchedAt","checkedAt")}))
    start, end = case["windowUtc"]
    target = {"locationId": "coords:"+digest(canonical({"latitude":config["latitude"],"longitude":config["longitude"]})), "localDate": case["sunsetProduct"][:10], "latitude": config["latitude"], "longitude": config["longitude"]}
    result = {"schemaVersion":"weather-evidence-v1", "id":"pending", "target":target, "requestedRange":{"start":start,"end":end}, "samplingPlan":plan,
              "actualCoverage":[], "series":series,"comparisons":[],"failures":[]}
    for s in series:
        ranges=[]
        for sample in s["samples"]:
            support = sample["validRange"] or {"start":sample["validTime"], "end":iso(instant(sample["validTime"])+dt.timedelta(seconds=s["outputStepSeconds"] or 0))}
            lo,hi=max(instant(start),instant(support["start"])),min(instant(end),instant(support["end"]))
            if lo<hi and sample["value"] is not None:ranges.append({"start":iso(lo),"end":iso(hi)})
        result["actualCoverage"].append({"evidenceId":s["id"],"ranges":ranges})
    if not historical_cams:
        result["failures"].append({"sourceId":"cams-historical", "field":"aerosolOpticalDepth550", "pointId":None,"range":result["requestedRange"],"code":"ADS_ARCHIVE_PENDING","message":"Authenticated original forecast request queued/running; no current forecast or reanalysis substitution"})
    result["id"]="historical-evidence-"+digest(canonical({k:v for k,v in result.items() if k!="id"}))
    ref=store(gzip.compress(canonical(result),mtime=0))
    write_json(RESEARCH/("exports-spatial" if spatial else "exports")/f"{case_id}.json",{"adapterVersion":"historical-weather-evidence-v1", "caseId":case_id,"asset":ref,"series":len(series),"schemaVersion":result["schemaVersion"],"nativeStepSecondsKnown":False})
    return result


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("case_id",nargs="?")
    parser.add_argument("--all",action="store_true")
    parser.add_argument("--sampling-plan")
    parser.add_argument("--spatial", action="store_true")
    args=parser.parse_args()
    case_ids=[r["id"] for r in read_json(RESEARCH/"cohort.json")["candidates"] if r["tier"]=="initial"] if args.all else [args.case_id]
    if not all(case_ids):parser.error("case_id or --all is required")
    for case_id in case_ids:
        value=export(case_id,read_json(args.sampling_plan) if args.sampling_plan else None,args.spatial)
        print(case_id,"exported series",len(value["series"]))
