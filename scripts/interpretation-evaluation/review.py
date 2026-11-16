"""Generate observation-only contact sheets; no forecast values enter the labeler view."""
import argparse
import datetime as dt
import io

from astral import Observer
from astral.sun import azimuth, elevation
import numpy as np
from PIL import Image, ImageDraw

from common import CACHE, RESEARCH, digest, instant, iso, object_bytes, read_json, store, write_json
from eye2sky import active_config, case_path, read_case
from geometry import pixel_rays, sky_grid

OFFSETS = [-55, -40, -25, -15, -5, 0, 7, 15, 30, 44]


def contacts(rows, name):
    canvas = Image.new("RGB", (1600, len(rows)*190), "#eeeeee")
    draw = ImageDraw.Draw(canvas)
    evidence = []
    for n, row in enumerate(rows):
        if not case_path(row["id"]).exists():
            continue
        case = read_case(row["id"])
        draw.text((0, n*190), case["id"], fill="black")
        if case["status"] != "acquired":
            draw.text((0, n*190+25), str(case.get("error")), fill="black")
            continue
        for i, minutes in enumerate(OFFSETS):
            target = instant(case["sunsetUtc"]) + dt.timedelta(minutes=minutes)
            frame = min(case["frames"], key=lambda f: abs((instant(f["utc"])-target).total_seconds()))
            distance = abs((instant(frame["utc"])-target).total_seconds())
            if distance > 60:
                draw.text((i*160, n*190+70), f"{minutes:+}m MISSING", fill="black")
                continue
            im = Image.open(io.BytesIO(object_bytes(frame["asset"])))
            im.thumbnail((158, 152))
            canvas.paste(im, (i*160, n*190+18))
            draw.text((i*160, n*190+172), f"{minutes:+}m " + frame["utc"][11:19] + (" U" if frame["qualityFlags"] else ""), fill="black")
            evidence.append({"caseId": case["id"], "targetOffsetMinutes": minutes, "frame": frame["name"], "sha256": frame["asset"]["sha256"], "qualityFlags": frame["qualityFlags"]})
    target = CACHE / "contacts" / f"{name}.jpg"
    target.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(target, quality=94)
    write_json(RESEARCH / "reviews" / f"{name}.json", {"sheetSha256": digest(target.read_bytes()), "cachePath": str(target.relative_to(CACHE)), "frames": evidence,
                                                   "transform": "Original RGB resized only; no brightness/color enhancement; missing times explicitly marked"})
    print(target)


def validate_geometry():
    rows = read_json(RESEARCH / "cohort.json")["candidates"]
    result = []
    seen = set()
    for row in rows:
        if not case_path(row["id"]).exists():
            continue
        case = read_case(row["id"])
        if case["status"] != "acquired" or case["cameraConfiguration"] in seen:
            continue
        config = active_config(row["station"], row["date"])
        az, el, mask = sky_grid(config)
        checks = []
        for fraction in (.0, .2, .4):
            frame = case["frames"][int(fraction*len(case["frames"]))]
            im = Image.open(io.BytesIO(object_bytes(frame["asset"]))).convert("RGB").resize((264, 256))
            rgb = np.asarray(im)
            bright = rgb.mean(axis=2) > 230
            when = instant(frame["utc"])
            observer = Observer(config["latitude"], config["longitude"], config["altitude"])
            sun_az, sun_el = azimuth(observer, when), elevation(observer, when)
            angular = np.degrees(np.arccos(np.clip(np.sin(np.radians(el))*np.sin(np.radians(sun_el)) + np.cos(np.radians(el))*np.cos(np.radians(sun_el))*np.cos(np.radians(az-sun_az)), -1, 1)))
            candidates = angular[bright & mask]
            checks.append({"frame": frame["name"], "sha256": frame["asset"]["sha256"], "sunAzimuth": sun_az,
                           "sunElevation": sun_el, "nearestBrightPixelAngularErrorDegrees": round(float(candidates.min()), 3) if len(candidates) else None})
        successful = [r for r in checks if r["nearestBrightPixelAngularErrorDegrees"] is not None and r["nearestBrightPixelAngularErrorDegrees"] < 3]
        if successful:
            seen.add(case["cameraConfiguration"])
            result.append({"configuration": case["cameraConfiguration"], "source": "https://github.com/DLR-SF/Sky-Imaging/blob/main/asi_core/camera/ocam.py", "method": "OCam polynomial, row/column swap, extrinsic zyx Euler then north/east axis swap; compare bright solar disk with independent Astral ephemeris", "checks": checks, "validated": True,
                           "view": {"azimuthDegrees": [0, 360], "elevationDegrees": [0, 90], "publishedHorizonMask": config["mask"]["asset"], "validMaskFraction": round(float(mask.mean()), 4)}})
    write_json(RESEARCH / "geometry-validation.json", result)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--count", type=int, default=4)
    parser.add_argument("--geometry", action="store_true")
    args = parser.parse_args()
    if args.geometry:
        print(validate_geometry())
    else:
        rows = [r for r in read_json(RESEARCH/"cohort.json")["candidates"] if r["tier"] == "initial"]
        contacts(rows[args.start:args.start+args.count], f"initial-{args.start:02d}-{args.start+args.count-1:02d}")
