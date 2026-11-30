"""Freeze every quality-qualified observation interval before model evaluation."""
import argparse
import datetime as dt
import io
import math

import numpy as np
from PIL import Image, ImageDraw

from common import CACHE, RESEARCH, canonical, digest, instant, object_bytes, read_json, write_json
from eye2sky import active_config, read_case
from geometry import sky_grid


def freeze_intervals():
    rules = {"version": "observable-intervals-v1", "cohortSha256": (RESEARCH/"cohort.sha256").read_text().split()[0],
             "authorization": "Main agent 2026-11-16: preserve whole-window unknown and evaluate all continuous observable intervals independently of model output",
             "quality": "Exclude every frame with first-frame-after-exposure-switch, underexposed-sky or unexpected-dimensions; threshold/rule unchanged from image acquisition",
             "continuity": "Split at each excluded frame or a timestamp gap greater than twice the station/date native acquisition cadence",
             "minimumFrames": 2, "minimumDuration": "At least one native acquisition cadence (15 or30 seconds); single-frame islands are not evaluable intervals",
             "selection": "All qualifying intervals of all64 initial station-days; no label/model/forecast filter and no maximum/minimum event-strength selection",
             "statistics": "Same frozen intervals for baseline/new models; station-day clustering; report frame/time/interval/day denominators; whole-window confusion remains separate",
             "modelParameterTuningStarted": False}
    intervals = []
    for row in read_json(RESEARCH/"cohort.json")["candidates"]:
        if row["tier"] != "initial":
            continue
        case = read_case(row["id"])
        cadence = case["quality"]["expectedCadenceSeconds"]
        runs, run = [], []
        for frame in case["frames"]:
            if frame["qualityFlags"]:
                if run:
                    runs.append(run)
                    run = []
                continue
            if run and (instant(frame["utc"])-instant(run[-1]["utc"])).total_seconds() > 2*cadence:
                runs.append(run)
                run = []
            run.append(frame)
        if run:
            runs.append(run)
        for frames in runs:
            duration = (instant(frames[-1]["utc"])-instant(frames[0]["utc"])).total_seconds()
            if len(frames) < 2 or duration < cadence:
                continue
            identity = {"caseId": case["id"], "start": frames[0]["utc"], "end": frames[-1]["utc"], "frameHashes": [f["asset"]["sha256"] for f in frames]}
            intervals.append({"id": "interval-"+digest(canonical(identity)), "caseId": case["id"], "split": case["split"],
                              "rangeUtc": {"start": frames[0]["utc"], "end": frames[-1]["utc"]},
                              "sunsetOffsetsMinutes": [round((instant(frames[0]["utc"])-instant(case["sunsetUtc"])).total_seconds()/60, 3), round((instant(frames[-1]["utc"])-instant(case["sunsetUtc"])).total_seconds()/60, 3)],
                              "nativeCadenceSeconds": cadence, "durationSeconds": duration, "frameCount": len(frames),
                              "frameHashes": identity["frameHashes"], "wholeWindowLabelUnchanged": True})
    value = {"rules": rules, "intervals": intervals}
    path = RESEARCH/"intervals/frozen.json"
    if path.exists() and path.read_bytes() != canonical(value):
        raise ValueError("OBSERVABLE_INTERVALS_ALREADY_FROZEN_DIFFERENTLY")
    write_json(path, value)
    (RESEARCH/"intervals/frozen.sha256").write_text(digest(canonical(value))+"  frozen.json\n")
    print("Frozen observable intervals", len(intervals), "frames", sum(i["frameCount"] for i in intervals))


def frame_candidates(interval):
    case = read_case(interval["caseId"])
    frames = [f for f in case["frames"] if f["asset"]["sha256"] in set(interval["frameHashes"])]
    config = active_config(case["station"], case["date"])
    az, el, mask = sky_grid(config, 132, 128)
    # Ignore the immediate horizon where clear-sky color and solar disk dominate.
    candidate_mask = mask & (el > 10)
    scores = []
    for frame in frames:
        rgb = np.asarray(Image.open(io.BytesIO(object_bytes(frame["asset"]))).convert("RGB").resize((132, 128)), dtype=float)
        warm = (rgb[..., 0] > 20) & (rgb[..., 0] > 1.08*rgb[..., 1]) & (rgb[..., 0] > 1.08*rgb[..., 2])
        scores.append(float(np.mean(warm[candidate_mask])))
    # Uniform coverage plus highest warm-pixel candidates, never a forecast/model score.
    selected = set(int(x) for x in np.linspace(0, len(frames)-1, 6))
    selected.update(sorted(range(len(frames)), key=lambda n: scores[n], reverse=True)[:2])
    return [(frames[n], scores[n]) for n in sorted(selected)]


def review(start=0, count=8):
    intervals = read_json(RESEARCH/"intervals/frozen.json")["intervals"][start:start+count]
    canvas = Image.new("RGB", (1280, len(intervals)*185), "#eeeeee")
    draw = ImageDraw.Draw(canvas)
    evidence = []
    for n, interval in enumerate(intervals):
        text = f"{start+n} {interval['caseId']} {interval['sunsetOffsetsMinutes']} {interval['frameCount']} frames"
        draw.text((0, n*185), text, fill="black")
        candidates = frame_candidates(interval)
        for j, (frame, score) in enumerate(candidates):
            im = Image.open(io.BytesIO(object_bytes(frame["asset"])))
            im.thumbnail((158, 150))
            canvas.paste(im, (j*160, n*185+18))
            draw.text((j*160, n*185+168), frame["utc"][11:19]+f" c={score:.3f}", fill="black")
            evidence.append({"intervalId": interval["id"], "caseId": interval["caseId"], "name": frame["name"], "utc": frame["utc"], "sha256": frame["asset"]["sha256"], "candidateScore": score})
    name = f"intervals-{start:03d}-{start+len(intervals)-1:03d}"
    path = CACHE/"contacts"/f"{name}.jpg"
    path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(path, quality=95)
    write_json(RESEARCH/"intervals/reviews"/f"{name}.json", {"sheetSha256": digest(path.read_bytes()), "cachePath": str(path.relative_to(CACHE)),
                                                          "candidateRule": "Six uniform timestamps plus two highest warm-pixel candidates; score computed on every qualified frame above10deg; no model/forecast input", "frames": evidence})
    print(path)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=["freeze", "review"])
    parser.add_argument("--start", type=int, default=0)
    parser.add_argument("--count", type=int, default=8)
    args = parser.parse_args()
    freeze_intervals() if args.action == "freeze" else review(args.start, args.count)
