"""Materialize reviewed decisions with real frame references and calibrated region geometry.

Decisions are input annotations, never inferred from forecast/model output.
"""
import datetime as dt
import io

from astral import Observer
from astral.sun import azimuth, elevation
import numpy as np
from PIL import Image, ImageDraw

from common import CACHE, RESEARCH, canonical, digest, instant, iso, object_bytes, read_json, store, write_json
from eye2sky import active_config, case_path, read_case
from geometry import sky_grid


def azimuth_intervals(values):
    if not len(values):
        return []
    ordered = np.sort(values % 360)
    gaps = np.diff(np.r_[ordered, ordered[0]+360])
    start = ordered[(int(np.argmax(gaps))+1) % len(ordered)]
    unwrapped = (values-start) % 360
    lo, hi = np.percentile(unwrapped, [2, 98]) + start
    lo, hi = float(lo % 360), float(hi % 360)
    return [[round(lo, 1), round(hi, 1)]] if lo <= hi else [[round(lo, 1), 360], [0, round(hi, 1)]]


def materialize(decision):
    case = read_case(decision["caseId"])
    config = active_config(case["station"], case["date"])
    correction_path = RESEARCH/"geometry-corrections.json"
    correction = next((r for r in read_json(correction_path)["corrections"] if r["configuration"] == config["name"]), None) if correction_path.exists() else None
    frames = case["frames"]
    eligible_evidence = [f for f in frames if "first-frame-after-exposure-switch" not in f["qualityFlags"]]
    evidence = []
    for offset in decision["evidenceOffsetsMinutes"]:
        target = instant(case["sunsetUtc"]) + dt.timedelta(minutes=offset)
        frame = min(eligible_evidence, key=lambda f: abs((instant(f["utc"])-target).total_seconds()))
        if abs((instant(frame["utc"])-target).total_seconds()) > 60:
            raise ValueError(f"ANNOTATION_REQUESTED_MISSING_FRAME: {case['id']} offset={offset}")
        evidence.append(frame)
    observable = "partial"
    reasons = []
    if case["quality"]["gaps"]:
        reasons.append("missing-sequence-intervals")
    if any("underexposed-sky" in f["qualityFlags"] for f in frames):
        reasons.append("underexposed-intervals")
    if not reasons:
        observable = "full"
    if not any(not f["qualityFlags"] for f in frames):
        observable = "none"
    occurred = True if decision["observedOccurred"] is True else False if decision["observedOccurred"] is False and observable == "full" else None
    label = {"caseId": case["id"], "split": case["split"], "cohortTier": case["tier"], "rubricVersion": "eye2sky-visual-v1",
             "observable": observable, "exclusionReason": reasons or None, "occurred": occurred,
             "observedOccurred": decision["observedOccurred"], "strength": decision.get("strength") if occurred is True else 0 if occurred is False else None,
             "strengthIsLowerBound": occurred is True and observable != "full",
             "azimuthIntervals": None, "elevationIntervals": None, "visibleAreaFraction": None,
             "geometry": {"configuration":config["name"],"publishedCalibrationUnchanged":True,"correctionVersion":"solar-reference-azimuth-correction-v1" if correction else None,"azimuthAdditionDegrees":correction["azimuthAdditionDegrees"] if correction else 0,"measuredMaxAngularResidualDegrees":correction["measuredMaxCorrectedAngularResidualDegrees"] if correction else None,"engineeringToleranceDegrees":correction["engineeringAngularToleranceDegrees"] if correction else None,"toleranceMeaning":correction["toleranceMeaning"] if correction else None},
             "onset": None, "peak": None, "end": None,
             "timeCensoring": {"onset": "not-localized-by-contact-review", "peak": "window-maximum-unresolved" if observable != "full" else "not-localized", "end": "right-censored" if observable != "full" else "not-localized"},
             "labeler": {"kind": "agent-model-assisted", "configuredProfile": "spec-worker-sol-high", "configuredModel": "gpt-6.1-sol", "configuredReasoningEffort": "high", "observedRuntimeModel": None, "independentHumanReview": False},
             "confidence": decision["confidence"], "basis": decision["basis"],
             "evidenceFrames": [{"name": f["name"], "utc": f["utc"], "sha256": f["asset"]["sha256"], "qualityFlags": f["qualityFlags"]} for f in evidence],
             "observedInterval": [evidence[0]["utc"], evidence[-1]["utc"]],
             "temporalReview": "Discrete contact-frame review at explicit offsets; no invented precise onset/end between reviewed frames",
             "obstructionReview": "Published horizon mask applied; no additional major obstruction evident in reviewed frames; small/transient occlusions between reviewed frames unreviewed"}
    if occurred is True and decision.get("regionPolygonNormalized"):
        frame = evidence[decision.get("regionEvidenceIndex", 0)]
        rgb = np.asarray(Image.open(io.BytesIO(object_bytes(frame["asset"]))).convert("RGB").resize((264, 256)), dtype=float)
        az, el, valid = sky_grid(config)
        region = Image.new("L", (264, 256), 0)
        polygon = [(round(x*264), round(y*256)) for x, y in decision["regionPolygonNormalized"]]
        ImageDraw.Draw(region).polygon(polygon, fill=255)
        # Threshold merely localizes the manually confirmed colored cloud region.
        ratio_blue = 1.05 if decision.get("colorClass") == "pink" else 1.35
        warm = (rgb[..., 0] > 25) & (rgb[..., 0] > ratio_blue*rgb[..., 2]) & (rgb[..., 0] > 1.05*rgb[..., 1])
        observer = Observer(config["latitude"], config["longitude"], config["altitude"])
        when = instant(frame["utc"])
        sun_az, sun_el = azimuth(observer, when), elevation(observer, when)
        sun_distance = np.degrees(np.arccos(np.clip(np.sin(np.radians(el))*np.sin(np.radians(sun_el)) + np.cos(np.radians(el))*np.cos(np.radians(sun_el))*np.cos(np.radians(az-sun_az)), -1, 1)))
        selected = valid & (np.asarray(region)>0) & warm & (sun_distance > 5)
        if selected.sum() >= 5:
            output = io.BytesIO()
            Image.fromarray(selected.astype("uint8")*255).save(output, format="PNG")
            label.update({"azimuthIntervals": azimuth_intervals(az[selected]),
                          "elevationIntervals": [[round(float(np.percentile(el[selected], 2)), 1), round(float(np.percentile(el[selected], 98)), 1)]],
                          "visibleAreaFraction": round(float(selected.sum()/valid.sum()), 5),
                          "region": {"polygonNormalized": decision["regionPolygonNormalized"], "mask": store(output.getvalue()),
                                     "frameSha256": frame["asset"]["sha256"], "method": f"agent-confirmed cloud polygon; RGB R>25,R/B>{ratio_blue},R/G>1.05; exclude solar disk within5deg; central96% angular intervals; projection pixel area", "resolution": [264, 256]}})
    return label


def run():
    decisions = read_json(RESEARCH / "review-decisions.json")
    reviewed = set()
    for receipt in list((RESEARCH / "reviews").glob("*.json")) + list((RESEARCH / "intervals/reviews").glob("*.json")):
        reviewed.update((f["caseId"], f["sha256"]) for f in read_json(receipt)["frames"])
    labels = [materialize(d) for d in decisions]
    for label in labels:
        if not all((label["caseId"], f["sha256"]) in reviewed for f in label["evidenceFrames"]):
            raise ValueError("LABEL_FRAME_NOT_IN_REVIEW_RECEIPT: " + label["caseId"])
    for split in ("calibration", "independent"):
        write_json(RESEARCH / "labels" / f"{split}.json", {"version": "eye2sky-visual-v1", "cohortSha256": (RESEARCH/"cohort.sha256").read_text().split()[0], "labels": [x for x in labels if x["split"] == split]})
    return labels


if __name__ == "__main__":
    print(len(run()), "reviewed labels materialized")
