"""Eye2Sky original JPEG acquisition via strict ZIP central directory + HTTP ranges."""
import datetime as dt
import bz2
import gzip
import io
import re
import struct
import zlib
from zoneinfo import ZoneInfo

from astral import Observer
from astral.sun import sunset
import numpy as np
from PIL import Image
import yaml

from common import CACHE, RESEARCH, UTC, canonical, digest, instant, iso, object_bytes, read_json, request, space_required, store, write_json, write_gzip

BASE = "https://eye2sky.de/data/asi/"


def candidate_rows():
    rows = []
    for split, stations, days in [("calibration", ["OLUOL", "OLDLR"], [2, 9, 16, 23]),
                                  ("independent", ["ESENS", "LEEER"], [5, 12, 19, 26])]:
        for month in range(4, 8):
            for day in days:
                for station in stations:
                    date = f"2022-{month:02d}-{day:02d}"
                    rows.append({"id": f"{station}-{date}", "station": station, "date": date, "split": split, "tier": "initial"})
    # Date residues are disjoint even when expansion is needed. Stable chronological order.
    for month in range(4, 8):
        for day in range(1, 32):
            try:
                date = dt.date(2022, month, day).isoformat()
            except ValueError:
                continue
            split = "calibration" if day % 7 in (1, 2, 3) else "independent" if day % 7 in (4, 5, 6) else None
            if split:
                for station in (["OLUOL", "OLDLR"] if split == "calibration" else ["ESENS", "LEEER"]):
                    key = f"{station}-{date}"
                    if not any(r["id"] == key for r in rows):
                        rows.append({"id": key, "station": station, "date": date, "split": split, "tier": "expansion"})
    return rows


def freeze():
    value = {"version": "eye2sky-gfs-cohort-v1", "timezone": "Europe/Berlin", "productTimezone": "Asia/Shanghai",
             "selection": "T01 fixed initial 64; expansion chronological, disjoint weekday residues and stations; quality/pairing only exclusions",
             "windowMinutes": [-60, 45], "candidates": candidate_rows()}
    path = RESEARCH / "cohort.json"
    if path.exists() and path.read_bytes() != canonical(value):
        raise ValueError("COHORT_ALREADY_FROZEN_DIFFERENTLY")
    write_json(path, value)
    (RESEARCH / "cohort.sha256").write_text(digest(canonical(value)) + "  cohort.json\n")
    return value


def metadata(station):
    path = RESEARCH / "stations" / f"{station}.json"
    if path.exists():
        return read_json(path)
    listing, listing_http = request(BASE + f"meta/{station}/")
    names = re.findall(r'href="(' + station + r'_\d{8}\.yaml)"', listing.decode())
    records = []
    for name in sorted(names):
        data, http = request(BASE + f"meta/{station}/{name}")
        parsed = yaml.safe_load(data)
        if not parsed:
            records.append({"name": name, "source": http, "asset": store(data), "state": "empty"})
            continue
        mask_name = parsed["camera_mask_file"].replace(".mat", ".png")
        # Some published MAT basenames use a different prefix order: inspect the real directory.
        mask_listing, _ = request(BASE + f"meta/{station}/masks/")
        pngs = re.findall(r'href="([^"]+\.png)"', mask_listing.decode())
        date = re.search(r"\d{8}", name).group()
        mask = next((n for n in pngs if date in n), None)
        if not mask:
            raise ValueError(f"MASK_NOT_FOUND: {station} {date}")
        mask_data, mask_http = request(BASE + f"meta/{station}/masks/{mask}")
        records.append({"name": name, "source": http, "asset": store(data), "state": "ok",
                        "mounted": iso(parsed["mounted"]), "demounted": iso(parsed["demounted"]),
                        "latitude": parsed["latitude"], "longitude": parsed["longitude"], "altitude": parsed["altitude"],
                        "calibration": parsed["internal_calibration"], "externalOrientationRadians": parsed["external_orientation"],
                        "mask": {"source": mask_http, "asset": store(mask_data)},
                        "maskReferenceOriginal": mask_name})
    value = {"station": station, "license": "CC-BY-SA-3.0", "attribution": "Schmidt et al. (2024), DLR Eye2Sky, doi:10.5281/zenodo.12804613", "listing": listing_http, "configurations": records}
    write_json(path, value)
    return value


def active_config(station, date):
    when = instant(date + "T12:00:00Z")
    valid = [r for r in metadata(station)["configurations"] if r["state"] == "ok" and instant(r["mounted"]) <= when < instant(r["demounted"])]
    if len(valid) != 1:
        raise ValueError(f"AMBIGUOUS_CALIBRATION: {station} {date}: {[r['name'] for r in valid]}")
    return valid[0]


def parse_directory(data):
    entries = []
    p = 0
    while p < len(data):
        if data[p:p+4] != b"PK\x01\x02":
            raise ValueError("INVALID_CENTRAL_DIRECTORY")
        fields = struct.unpack_from("<4s6H3I5H2I", data, p)
        name_len, extra_len, comment_len = fields[10:13]
        name = data[p+46:p+46+name_len].decode("utf-8" if fields[3] & 0x800 else "cp437")
        if fields[8] == 0xffffffff or fields[16] == 0xffffffff:
            raise ValueError("ZIP64_UNSUPPORTED_REQUIRE_EXPLICIT_ADAPTER")
        entries.append({"name": name, "flags": fields[3], "method": fields[4], "crc32": fields[7],
                        "compressedBytes": fields[8], "bytes": fields[9], "offset": fields[16]})
        p += 46 + name_len + extra_len + comment_len
    return entries


def remote_directory(url):
    _, head = request(url, method="HEAD")
    headers = {k.lower(): v for k, v in head["headers"].items()}
    size = int(headers["content-length"])
    tail_start = max(0, size - 65557)
    tail, _ = request(url, (tail_start, size - 1))
    pos = tail.rfind(b"PK\x05\x06")
    if pos < 0:
        raise ValueError("NO_ZIP_END_RECORD")
    e = struct.unpack_from("<4s4H2IH", tail, pos)
    if e[1] or e[2] or e[3] != e[4] or e[4] == 65535:
        raise ValueError("MULTIDISK_OR_ZIP64_UNSUPPORTED")
    data, central_http = request(url, (e[6], e[6] + e[5] - 1))
    entries = parse_directory(data)
    if len(entries) != e[4]:
        raise ValueError("DIRECTORY_COUNT_MISMATCH")
    return entries, {"object": head, "centralDirectory": {"source": central_http, "asset": store(data)}, "totalBytes": size}


def extract_entry(block, block_offset, entry):
    p = entry["offset"] - block_offset
    if block[p:p+4] != b"PK\x03\x04":
        raise ValueError("BAD_LOCAL_HEADER")
    h = struct.unpack_from("<4s5H3I2H", block, p)
    if h[2] & 1:
        raise ValueError("ENCRYPTED_ENTRY")
    start = p + 30 + h[-2] + h[-1]
    raw = block[start:start+entry["compressedBytes"]]
    data = raw if entry["method"] == 0 else zlib.decompress(raw, -15) if entry["method"] == 8 else bz2.decompress(raw) if entry["method"] == 12 else None
    if data is None or len(data) != entry["bytes"] or zlib.crc32(data) != entry["crc32"]:
        raise ValueError("ZIP_CRC_OR_SIZE_MISMATCH")
    return data


def frame_identity(name):
    match = re.search(r"(\d{8})_?(\d{6})_(\d+)\.jpg$", name, re.I)
    if not match:
        return None
    date, clock, exposure = match.groups()
    when = dt.datetime.strptime(date + clock, "%Y%m%d%H%M%S").replace(tzinfo=UTC)
    return when, int(exposure)


def case_path(case_id):
    return RESEARCH / "cases" / f"{case_id}.json.gz"


def write_case(value):
    path = case_path(value["id"])
    path.parent.mkdir(parents=True, exist_ok=True)
    write_gzip(path, value)


def read_case(case_id):
    return __import__("json").loads(gzip.decompress(case_path(case_id).read_bytes()))


def acquire(row):
    path = case_path(row["id"])
    if path.exists() and read_case(row["id"]).get("status") == "acquired":
        return read_case(row["id"])
    history = []
    if path.exists():
        previous = read_case(row["id"])
        history = previous.get("attemptHistory", [])
        if previous.get("status") == "failed":
            history.append({"status": "failed", "error": previous.get("error"), "failedAt": previous.get("failedAt")})
    value = {**row, "version": "eye2sky-case-v1", "label": None, "status": "pending", "attemptHistory": history}
    try:
        config = active_config(row["station"], row["date"])
        sun = sunset(Observer(config["latitude"], config["longitude"], config["altitude"]), dt.date.fromisoformat(row["date"]), tzinfo=UTC)
        start, end = sun - dt.timedelta(minutes=60), sun + dt.timedelta(minutes=45)
        value.update({"cameraConfiguration": config["name"], "sunsetUtc": iso(sun), "windowUtc": [iso(start), iso(end)],
                      "sunsetLocal": sun.astimezone(ZoneInfo("Europe/Berlin")).isoformat(),
                      "sunsetProduct": sun.astimezone(ZoneInfo("Asia/Shanghai")).isoformat(),
                      "sunsetCalculation": "astral-3.2 sunset refraction/default solar radius, observer altitude from camera metadata"})
        date = dt.date.fromisoformat(row["date"])
        url = BASE + f"imgs/{date:%Y/%m/%d}/ASI_{date:%Y%m%d}_{row['station']}.zip"
        entries, archive = remote_directory(url)
        identified = sorted([(frame_identity(e["name"]), e) for e in entries if frame_identity(e["name"])], key=lambda x: x[0][0])
        selected = [(identity, entry) for identity, entry in identified if start <= identity[0] <= end]
        if not selected:
            raise ValueError("NO_WINDOW_FRAMES")
        # Exposure predecessor comes from the complete original directory, even outside the window.
        predecessor = {entry["name"]: identified[i-1][0][1] if i else None for i, (_, entry) in enumerate(identified)}
        # Original ZIPs group by UTC hour but are unsorted within each group.
        # Reading one range per selected hour avoids accidentally spanning the whole day.
        blocks, transfers = {}, []
        free = space_required(sum(e["bytes"] for _, e in selected))
        for hour in sorted({identity[0].hour for identity, _ in selected}):
            hour_entries = [(identity, e) for identity, e in selected if identity[0].hour == hour]
            lo = min(e["offset"] for _, e in hour_entries)
            last = max((e for _, e in hour_entries), key=lambda e: e["offset"])
            header, _ = request(url, (last["offset"], last["offset"]+29))
            h = struct.unpack("<4s5H3I2H", header)
            hi = last["offset"] + 30 + h[-2] + h[-1] + last["compressedBytes"] - 1
            space_required(hi - lo + 1)
            block, http = request(url, (lo, hi))
            blocks[hour] = (block, lo)
            transfers.append(http)
        mask_image = Image.open(io.BytesIO(object_bytes(config["mask"]["asset"]))).convert("L")
        # Published mask convention is checked from sample images in the research report.
        mask = np.asarray(mask_image.resize((264, 256))) > 127
        frames = []
        for (when, exposure), entry in selected:
            block, lo = blocks[when.hour]
            data = extract_entry(block, lo, entry)
            im = Image.open(io.BytesIO(data)).convert("RGB")
            im.load()
            rgb = np.asarray(im.resize((264, 256)), dtype=float)
            lum = rgb.mean(axis=2)
            pixels = lum[mask]
            reasons = []
            if predecessor[entry["name"]] is not None and predecessor[entry["name"]] != exposure:
                reasons.append("first-frame-after-exposure-switch")
            if float(np.median(pixels)) < 8 or float(np.mean(pixels > 15)) < .1:
                reasons.append("underexposed-sky")
            if im.size != (config["calibration"]["width"], config["calibration"]["height"]):
                reasons.append("unexpected-dimensions")
            frames.append({"name": entry["name"], "utc": iso(when), "exposureRaw": exposure,
                           "asset": store(data), "crc32": entry["crc32"], "qualityFlags": reasons,
                           "skyMedian8bit": round(float(np.median(pixels)), 2),
                           "skyAbove15Fraction": round(float(np.mean(pixels > 15)), 4)})
        times = [instant(f["utc"]) for f in frames]
        cadence = 15 if row["station"] == "OLUOL" and date >= dt.date(2022, 6, 10) else 30
        gaps = [[iso(a), iso(b), (b-a).total_seconds()] for a, b in zip([start] + times, times + [end]) if (b-a).total_seconds() > cadence * 2]
        value.update({"status": "acquired", "archive": archive, "windowTransfers": transfers, "freeBytesBefore": free,
                      "frames": frames, "quality": {"expectedCadenceSeconds": cadence, "gaps": gaps,
                      "downloadedFrames": len(frames), "usableExposureFrames": sum(not f["qualityFlags"] for f in frames),
                      "obstructionReview": "pending-visual-review", "maskVisibleFraction": round(float(mask.mean()), 4)}})
    except Exception as exc:
        value.update({"status": "failed", "error": f"{type(exc).__name__}: {exc}", "failedAt": iso(dt.datetime.now(UTC))})
    write_case(value)
    return value
