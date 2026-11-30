"""Materialize explicitly reviewed interval decisions; never run a prediction model."""
import datetime as dt

from common import RESEARCH, canonical, digest, instant, read_json, write_json
from eye2sky import read_case
from label import materialize, run as whole_labels


def run():
    frozen_path = RESEARCH/"intervals/frozen.json"
    frozen = read_json(frozen_path)
    if digest(frozen_path.read_bytes()) != (RESEARCH/"intervals/frozen.sha256").read_text().split()[0]:
        raise ValueError("INTERVAL_SELECTION_HASH_MISMATCH")
    decisions = read_json(RESEARCH/"intervals/decisions.json")
    if {d["intervalId"] for d in decisions} != {i["id"] for i in frozen["intervals"]}:
        raise ValueError("EVERY_FROZEN_INTERVAL_REQUIRES_A_RECORDED_DECISION")
    reviews = {}
    for receipt in (RESEARCH/"intervals/reviews").glob("*.json"):
        for frame in read_json(receipt)["frames"]:
            reviews.setdefault(frame["intervalId"], []).append(frame)
    lookup = {i["id"]: i for i in frozen["intervals"]}
    labels, positives = [], {}
    for decision in decisions:
        interval = lookup[decision["intervalId"]]
        frames = sorted(reviews[interval["id"]], key=lambda f: f["utc"])
        # Deduplicate any regenerated review receipts by original frame identity.
        frames = list({f["sha256"]: f for f in frames}.values())
        strength = decision["strength"]
        peak = frames[decision["observedPeakReviewIndex"]] if strength else None
        label = {"intervalId": interval["id"], "caseId": interval["caseId"], "split": interval["split"],
                 "rangeUtc": interval["rangeUtc"], "sunsetOffsetsMinutes": interval["sunsetOffsetsMinutes"],
                 "frameCount": interval["frameCount"], "durationSeconds": interval["durationSeconds"],
                 "occurred": None if strength is None else strength > 0, "strength": strength,
                 "azimuthIntervals": None, "elevationIntervals": None, "visibleAreaFraction": 0 if strength == 0 else None,
                 "onset": None, "peak": None, "end": None,
                 "observedPeakUtc": peak["utc"] if peak else None,
                 "eventTimeStatus": "sampled-positive-evidence-with-censored-event-boundaries" if peak else "no-colored-cloud-in-observable-interval" if strength == 0 else "semantic-color-ambiguity",
                 "evidenceFrames": frames, "labeler": {"kind": "agent-model-assisted", "configuredProfile": "spec-worker-sol-high", "configuredModel": "gpt-6.1-sol", "configuredReasoningEffort": "high", "observedRuntimeModel": None, "independentHumanReview": False},
                 "rubricVersion": "eye2sky-visual-v1", "selectionVersion": frozen["rules"]["version"],
                 "confidence": decision["confidence"], "basis": decision["basis"],
                 "reviewCoverage": "All frames scanned by image-only warm-color candidate rule; six uniform plus two strongest candidate frames reviewed; four negative-case sequences additionally reviewed densely at native30s sampling"}
        if peak:
            case = read_case(interval["caseId"])
            offset = (instant(peak["utc"])-instant(case["sunsetUtc"])).total_seconds()/60
            temp = {"caseId": case["id"], "observedOccurred": True, "strength": strength, "confidence": decision["confidence"], "basis": decision["basis"], "evidenceOffsetsMinutes": [offset], "regionEvidenceIndex": 0,
                    "regionPolygonNormalized": decision.get("regionPolygonNormalized", [[.02,.02],[.98,.02],[.98,.98],[.02,.98]]), "colorClass": decision.get("colorClass", "orange")}
            localized = materialize(temp)
            for key in ("azimuthIntervals", "elevationIntervals", "visibleAreaFraction", "region", "geometry"):
                if key in localized:
                    label[key] = localized[key]
            existing = positives.get(case["id"])
            if existing is None or strength > existing["strength"]:
                positives[case["id"]] = temp
        labels.append(label)
    for split in ("calibration", "independent"):
        write_json(RESEARCH/f"intervals/labels-{split}.json", {"version": "observable-interval-labels-v1", "selectionSha256": digest(frozen_path.read_bytes()), "labels": [l for l in labels if l["split"] == split]})
    # Preserve full-window unknown; a witnessed interval can only establish true, never full-window false.
    current = {d["caseId"]: d for d in read_json(RESEARCH/"review-decisions.json")}
    whole_reviewed = {}
    for receipt in (RESEARCH/"reviews").glob("*.json"):
        for f in read_json(receipt)["frames"]:
            whole_reviewed.setdefault(f["caseId"], set()).add(f["sha256"])
    for row in read_json(RESEARCH/"cohort.json")["candidates"]:
        if row["tier"] != "initial":
            continue
        if row["id"] in positives:
            current[row["id"]] = positives[row["id"]]
        elif row["id"] not in current:
            case = read_case(row["id"])
            candidates = [f for f in case["frames"] if "first-frame-after-exposure-switch" not in f["qualityFlags"] and f["asset"]["sha256"] in whole_reviewed.get(case["id"], set())]
            f = candidates[0]
            offset = (instant(f["utc"])-instant(case["sunsetUtc"])).total_seconds()/60
            current[row["id"]] = {"caseId": row["id"], "observedOccurred": None, "evidenceOffsetsMinutes": [offset], "confidence": .5,
                                   "basis": "No positive event established by qualified interval review; missing/underexposed remainder preserves whole-window unknown"}
    write_json(RESEARCH/"review-decisions.json", list(current.values()))
    whole_labels()
    print("All frozen intervals annotated:", len(labels))


if __name__ == "__main__":
    run()
