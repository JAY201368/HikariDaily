"""Quality-only expansion screening. Partial positive evidence is never relabelled negative.

For a candidate needed to supply a full-window negative, first inspect directory coverage.
Missing tail or a sampled underexposed transition makes that specific metric ineligible;
the candidate remains available for other metrics, and is not declared event-negative.
"""
import datetime as dt
import io
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import struct

from astral import Observer
from astral.sun import sunset
import numpy as np
from PIL import Image

from common import RESEARCH, UTC, instant, iso, object_bytes, read_json, request, store, write_json
from eye2sky import BASE, active_config, case_path, extract_entry, frame_identity, read_case, remote_directory


def screen(row):
    path = RESEARCH / "expansion-screen" / f"{row['id']}.json"
    if path.exists():
        return read_json(path)
    value = {**row, "state": "pending", "trigger": "formal-whole-window-negative-minimum-not-met", "occurred": None,
             "otherMetrics": "Partial positive/strength/direction evidence not excluded by this metric-specific screening"}
    try:
        config = active_config(row["station"], row["date"])
        date = dt.date.fromisoformat(row["date"])
        sun = sunset(Observer(config["latitude"], config["longitude"], config["altitude"]), date, tzinfo=UTC)
        start, end = sun-dt.timedelta(minutes=60), sun+dt.timedelta(minutes=45)
        url = BASE + f"imgs/{date:%Y/%m/%d}/ASI_{date:%Y%m%d}_{row['station']}.zip"
        entries, archive = remote_directory(url)
        frames = sorted([(frame_identity(e["name"]), e) for e in entries if frame_identity(e["name"]) and start <= frame_identity(e["name"])[0] <= end], key=lambda p: p[0][0])
        value.update({"archive": archive, "cameraConfiguration": config["name"], "sunsetUtc": iso(sun), "windowUtc": [iso(start), iso(end)], "directoryFrames": len(frames)})
        cadence = 15 if row["station"] == "OLUOL" and date >= dt.date(2022, 6, 10) else 30
        times = [identity[0] for identity, _ in frames]
        gaps = [[iso(a), iso(b), (b-a).total_seconds()] for a, b in zip([start]+times, times+[end]) if (b-a).total_seconds() > 2*cadence]
        value["gaps"] = gaps
        if gaps or not frames:
            value.update({"state": "screened", "fullWindowNegativeEligible": False, "qualityReason": "missing-observation-interval"})
        else:
            identity, entry = min(frames, key=lambda p: abs((p[0][0]-sun).total_seconds()))
            header, _ = request(url, (entry["offset"], entry["offset"]+29))
            h = struct.unpack("<4s5H3I2H", header)
            hi = entry["offset"]+30+h[-2]+h[-1]+entry["compressedBytes"]-1
            block, http = request(url, (entry["offset"], hi))
            data = extract_entry(block, entry["offset"], entry)
            mask = np.asarray(Image.open(io.BytesIO(object_bytes(config["mask"]["asset"]))).convert("L").resize((264, 256))) > 127
            pixels = np.asarray(Image.open(io.BytesIO(data)).convert("RGB").resize((264, 256)), dtype=float).mean(axis=2)[mask]
            median, fraction = float(np.median(pixels)), float(np.mean(pixels>15))
            underexposed = median < 8 or fraction < .1
            value.update({"state": "screened", "fullWindowNegativeEligible": False if underexposed else None,
                          "qualityReason": "underexposed-transition-probe" if underexposed else "requires-full-sequence-review",
                          "probe": {"name": entry["name"], "utc": iso(identity[0]), "asset": store(data), "source": http,
                                    "skyMedian8bit": median, "skyAbove15Fraction": fraction}})
    except Exception as exc:
        value.update({"state": "failed", "error": f"{type(exc).__name__}: {exc}", "fullWindowNegativeEligible": None})
    write_json(path, value)
    return value


def run():
    rows = read_json(RESEARCH / "cohort.json")["candidates"]
    initial = [r for r in rows if r["tier"] == "initial"]
    if not all(case_path(r["id"]).exists() and read_case(r["id"])["status"] in ("acquired", "failed") for r in initial):
        raise ValueError("INITIAL_64_NOT_FINISHED")
    with ThreadPoolExecutor(3) as pool:
        for result in pool.map(screen, [r for r in rows if r["tier"] == "expansion"]):
            print(result["id"], result["state"], result.get("fullWindowNegativeEligible"), result.get("qualityReason", result.get("error")), flush=True)


if __name__ == "__main__":
    run()
