"""Targeted L2 research-pipeline checks; no network calls or app test suite."""
import datetime as dt
import gzip
import io
import json
import struct
import unittest
from unittest.mock import patch
from pathlib import Path
import tempfile
import zipfile

import numpy as np

from common import RESEARCH, UTC, canonical, digest, instant, object_bytes, read_json, request, store
from eye2sky import candidate_rows, extract_entry, frame_identity, parse_directory
from geometry import pixel_rays
from gfs import availability, pairing, parse_index, selected
from adapt import bilinear, accumulation_difference, interval_mean_to_energy, sum_radiation_bands


class DataContractTests(unittest.TestCase):
    def test_geometry_correction_has_unused_time_and_preserves_non_direction_labels(self):
        correction=read_json(RESEARCH/"geometry-corrections.json")["corrections"][0]
        self.assertEqual(len(correction["fitReferences"]),4)
        fit={r["frame"] for r in correction["fitReferences"]}
        self.assertTrue(all(r["frame"] not in fit for r in correction["holdoutReferences"]))
        self.assertAlmostEqual(correction["azimuthAdditionDegrees"],10.5882033585,places=8)
        self.assertLess(correction["holdoutReferences"][0]["correctedAngularResidualDegrees"],1)
        for folder,name in [("labels","calibration.json"),("labels","independent.json"),("intervals","labels-calibration.json"),("intervals","labels-independent.json")]:
            original=read_json(RESEARCH/"labels/published-geometry-original"/(folder+"-"+name))["labels"]
            current=read_json(RESEARCH/folder/name)["labels"]
            self.assertEqual(len(original),len(current))
            for a,b in zip(original,current):
                for key in ("caseId","split","occurred","strength","onset","peak","end","observedPeakUtc","rangeUtc","evidenceFrames"):
                    self.assertEqual(a.get(key),b.get(key),key)

    def test_all_actual_spatial_gfs_extracts_use_real_distinct_native_cells(self):
        plan=read_json(RESEARCH/"spatial-sampling-plan.json")
        self.assertEqual(len(plan["points"]),208)
        checked=0
        for path in (RESEARCH/"forecasts").glob("*.json.gz"):
            obj=json.loads(gzip.decompress(path.read_bytes()))
            for message in obj["messages"]:
                d=json.loads(gzip.decompress(object_bytes(message["spatialExtractedInput"])))
                self.assertEqual(len(d["coordinates"]),208)
                self.assertEqual(len({tuple(c) for c in d["coordinates"]}),208)
                self.assertEqual(len(d["coordinates"]),len(d["values"]))
                self.assertEqual(d["runTime"],obj["runTime"])
                self.assertLessEqual(min(c[0] for c in d["coordinates"]),41.2)
                self.assertGreaterEqual(max(c[0] for c in d["coordinates"]),64.8)
                if obj.get("product","pgrb2")=="pgrb2":
                    self.assertEqual({tuple(c) for c in d["coordinates"]},{(p["latitude"],p["longitude"]) for p in plan["points"]})
                checked+=1
        self.assertEqual(checked,3285)

    def test_actual_spatial_cams_support_is_original_forecast_not_station_replication(self):
        path=RESEARCH/"cams/records-spatial.json"
        if not path.exists():self.skipTest("ADS spatial original-forecast request has not completed")
        archive=read_json(path)
        self.assertEqual(len(archive["records"]),128)
        for row in archive["records"]:
            self.assertEqual(row["grib"]["dataType"],"fc")
            self.assertEqual(row["grib"]["paramId"],210207)
            d=json.loads(gzip.decompress(object_bytes(row["extractedInput"])))
            self.assertLessEqual(min(c[0] for c in d["coordinates"]),40.2)
            self.assertGreaterEqual(max(c[0] for c in d["coordinates"]),65.8)
            self.assertLessEqual(min(c[1] for c in d["coordinates"]),-15.8)
            self.assertGreaterEqual(max(c[1] for c in d["coordinates"]),31.8)
            self.assertGreater(len({v for v in d["values"] if v is not None}),10)
        from export_evidence import cams_series
        from eye2sky import read_case
        series=cams_series(read_case("OLUOL-2022-04-02"),read_json(RESEARCH/"spatial-sampling-plan.json"),True)
        self.assertEqual(len(series),208)
        self.assertEqual(len({tuple(s["grid"]["nativeCell"].values()) for s in series}),208)
        self.assertGreater(len({s["samples"][0]["value"] for s in series}),10)

    def test_actual_full_cams_cohort_matches_initial_dates_and_forecast_steps(self):
        value=read_json(RESEARCH/"cams/records.json")
        records=value["records"]
        self.assertEqual(len(records),128)
        dates={r["date"] for r in read_json(RESEARCH/"cohort.json")["candidates"] if r["tier"]=="initial"}
        self.assertEqual({r["runTime"][:10] for r in records},dates)
        for date in dates:
            rows=[r for r in records if r["runTime"].startswith(date)]
            self.assertEqual({r["leadHours"] for r in rows},{15,18,21,24})
            for row in rows:
                self.assertEqual(row["grib"]["dataType"],"fc")
                self.assertEqual(row["grib"]["paramId"],210207)
                self.assertEqual(instant(row["validTime"]),instant(row["runTime"])+dt.timedelta(hours=row["leadHours"]))
                decoded=json.loads(gzip.decompress(object_bytes(row["extractedInput"])))
                self.assertEqual(len(decoded["coordinates"]),len(decoded["values"]))
                self.assertTrue(all(v is None or v>=0 for v in decoded["values"]))
        self.assertEqual(read_json(RESEARCH/"cams/cohort.json")["status"],"downloaded")
    def test_actual_cams_probe_is_original_forecast_with_historical_bound(self):
        probe=read_json(RESEARCH/"cams/records-probe.json")
        self.assertEqual(len(probe["records"]),1)
        row=probe["records"][0]
        self.assertEqual(row["grib"]["paramId"],210207)
        self.assertEqual(row["grib"]["dataType"],"fc")
        self.assertEqual(row["grib"]["stepType"],"instant")
        self.assertEqual(row["leadHours"],18)
        self.assertEqual(row["runTime"],"2022-04-02T00:00:00Z")
        self.assertLess(instant(row["publicationEvidence"]["availableNoLaterThan"]),instant("2022-04-02T17:00:00Z"))
        self.assertIsNone(row["publicationEvidence"]["actualPerRunDisseminationReceipt"])
        decoded=json.loads(gzip.decompress(object_bytes(row["extractedInput"])))
        self.assertEqual(len(decoded["values"]),15)
        self.assertTrue(all(v is None or v>=0 for v in decoded["values"]))

    def test_all_frozen_intervals_are_preserved_and_coverage_minima_met(self):
        path=RESEARCH/"intervals/frozen.json"
        frozen=read_json(path)
        self.assertEqual(digest(path.read_bytes()),(RESEARCH/"intervals/frozen.sha256").read_text().split()[0])
        self.assertEqual(len(frozen["intervals"]),84)
        intervals={i["id"]:i for i in frozen["intervals"]}
        seen=set()
        strengths=set()
        for split in ("calibration","independent"):
            labels=read_json(RESEARCH/f"intervals/labels-{split}.json")["labels"]
            positives={l["caseId"] for l in labels if l["occurred"] is True}
            negatives={l["caseId"] for l in labels if l["occurred"] is False}
            self.assertGreaterEqual(len(positives),2)
            self.assertGreaterEqual(len(negatives),2)
            self.assertTrue(any(l["occurred"] is False and l["sunsetOffsetsMinutes"][0]>=0 for l in labels))
            for label in labels:
                source=intervals[label["intervalId"]]
                self.assertEqual(label["rangeUtc"],source["rangeUtc"])
                self.assertEqual(label["split"],source["split"])
                self.assertGreaterEqual(source["frameCount"],2)
                self.assertGreaterEqual(source["durationSeconds"],source["nativeCadenceSeconds"])
                self.assertTrue(all(f["sha256"] in source["frameHashes"] for f in label["evidenceFrames"]))
                self.assertNotIn(label["intervalId"],seen)
                seen.add(label["intervalId"])
                if label["strength"]:strengths.add(label["strength"])
        self.assertEqual(seen,set(intervals))
        self.assertGreaterEqual(len(strengths),2)

    def test_nearest_cell_export_rejects_other_geographical_regions(self):
        from export_evidence import export
        plan={"id":"outside","version":"test","points":[{"id":"outside","latitude":28.68,"longitude":115.86}],"pressureLevelsHpa":[]}
        with self.assertRaisesRegex(ValueError,"OUTSIDE_HISTORICAL_CROP"):
            export("OLUOL-2022-04-02",plan)
    def test_visible_near_ir_sum_requires_same_grid_run_unit_and_interval(self):
        a = {"runTime": "2022-04-02T06:00:00Z", "validTime": "2022-04-02T18:00:00Z", "validRange": ["2022-04-02T12:00:00Z", "2022-04-02T18:00:00Z"], "unit": "W/m2", "pointId": "site", "model": "gfs", "gridIdentity": "original-gaussian", "value": 100}
        b = {**a, "value": 40}
        self.assertEqual(sum_radiation_bands(a, b), 140)
        self.assertIsNone(sum_radiation_bands(a, {**b, "value": None}))
        for changed in ({"gridIdentity": "0.25-interpolated"}, {"unit": "J/m2"}, {"validRange": ["2022-04-02T15:00:00Z", "2022-04-02T18:00:00Z"]}):
            with self.assertRaises(ValueError):
                sum_radiation_bands(a, {**b, **changed})
    def test_content_addressing_detects_tampering(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch("common.CACHE", Path(directory)):
                first = store(b"original image")
                self.assertEqual(store(b"original image"), first)
                self.assertEqual(object_bytes(first), b"original image")
                (Path(directory)/first["cachePath"]).write_bytes(b"tampered image")
                with self.assertRaises(ValueError):
                    object_bytes(first)

    def test_ignored_or_truncated_ranges_fail_without_accepting_full_zip(self):
        class Response:
            status = 200
            headers = {}
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def read(self): return b"1234"
        with patch("common.urllib.request.urlopen", return_value=Response()), patch("common.time.sleep"):
            with self.assertRaisesRegex(RuntimeError, "RANGE_NOT_HONORED"):
                request("https://example.invalid/archive.zip", (100, 103), attempts=1)
        response = Response()
        response.status = 206
        response.headers = {"Content-Range": "bytes 100-103/1000"}
        response.read = lambda: b"12"
        with patch("common.urllib.request.urlopen", return_value=response), patch("common.time.sleep"):
            with self.assertRaisesRegex(RuntimeError, "TRUNCATED_RANGE"):
                request("https://example.invalid/archive.zip", (100, 103), attempts=1)

    def test_labels_preserve_unknown_and_model_assisted_attribution(self):
        for path in (RESEARCH/"labels").glob("*.json"):
            labels = read_json(path).get("labels", [])
            for label in labels:
                self.assertEqual(label["labeler"]["kind"], "agent-model-assisted")
                self.assertFalse(label["labeler"]["independentHumanReview"])
                if label["occurred"] is False:
                    self.assertEqual(label["observable"], "full")
                    self.assertEqual(label["strength"], 0)
                if label["observedOccurred"] is False and label["observable"] != "full":
                    self.assertIsNone(label["occurred"])
                self.assertTrue(label["evidenceFrames"])
                self.assertTrue(all("first-frame-after-exposure-switch" not in f["qualityFlags"] for f in label["evidenceFrames"]))

    def test_spatial_interpolation_propagates_missing_and_forbids_extrapolation(self):
        decoded = {"coordinates": [[0, 0], [0, 1], [1, 0], [1, 1]], "values": [0, 2, 2, 4]}
        self.assertEqual(bilinear(decoded, .5, .5)["value"], 2)
        self.assertEqual(bilinear(decoded, 0, 0)["value"], 0)
        self.assertEqual(bilinear(decoded, 2, 0)["reason"], "outside-saved-grid")
        decoded["values"][-1] = None
        self.assertIsNone(bilinear(decoded, .5, .5)["value"])
        self.assertEqual(bilinear(decoded, 0, 0)["value"], 0)

    def test_accumulation_requires_shared_baseline_and_keeps_real_interval(self):
        base = {"runTime": "2022-04-02T06:00:00Z", "field": "APCP", "unit": "kg m^-2", "pointId": "station", "validRange": ["2022-04-02T06:00:00Z", "2022-04-02T15:00:00Z"], "value": 2}
        later = {**base, "validRange": [base["validRange"][0], "2022-04-02T18:00:00Z"], "value": 5}
        self.assertEqual(accumulation_difference(base, later), {"value": 3, "validRange": ["2022-04-02T15:00:00Z", "2022-04-02T18:00:00Z"], "reason": None})
        with self.assertRaises(ValueError):
            accumulation_difference(base, {**later, "runTime": "2022-04-02T00:00:00Z"})
        with self.assertRaises(ValueError):
            accumulation_difference(base, {**later, "validRange": ["2022-04-02T12:00:00Z", "2022-04-02T18:00:00Z"]})
        self.assertIsNone(accumulation_difference({**base, "value": None}, later)["value"])

    def test_six_hour_mean_radiation_is_not_mislabelled_three_hour(self):
        interval = ["2022-04-02T12:00:00Z", "2022-04-02T18:00:00Z"]
        result = interval_mean_to_energy(100, interval)
        self.assertEqual(result["value"], 2160000)
        self.assertEqual(result["validRange"], interval)
        self.assertIsNone(interval_mean_to_energy(None, interval)["value"])

    def test_frozen_cohort_is_reconstructible_and_isolated(self):
        cohort = read_json(RESEARCH / "cohort.json")
        self.assertEqual(cohort["candidates"], candidate_rows())
        self.assertEqual(digest(canonical(cohort)), (RESEARCH / "cohort.sha256").read_text().split()[0])
        initial = [r for r in cohort["candidates"] if r["tier"] == "initial"]
        self.assertEqual(len(initial), 64)
        for key in ("date", "station"):
            a = {r[key] for r in cohort["candidates"] if r["split"] == "calibration"}
            b = {r[key] for r in cohort["candidates"] if r["split"] == "independent"}
            self.assertFalse(a & b)

    def test_real_and_documented_filename_forms_use_utc(self):
        a = frame_identity("OLUOL/20220402180500_160.jpg")
        b = frame_identity("20220402_180500_160.jpg")
        self.assertEqual(a, b)
        self.assertEqual(a, (dt.datetime(2022, 4, 2, 18, 5, tzinfo=UTC), 160))
        self.assertIsNone(frame_identity("folder/"))

    def test_zip_stored_deflate_bzip2_and_crc(self):
        for method in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED, zipfile.ZIP_BZIP2):
            stream = io.BytesIO()
            data = b"reproducible research image payload" * 200
            with zipfile.ZipFile(stream, "w", compression=method) as archive:
                archive.writestr("20220402180500_160.jpg", data)
            raw = stream.getvalue()
            pos = raw.rfind(b"PK\x05\x06")
            end = struct.unpack_from("<4s4H2IH", raw, pos)
            entry = parse_directory(raw[end[6]:end[6]+end[5]])[0]
            self.assertEqual(extract_entry(raw, 0, entry), data)
            entry["crc32"] += 1
            with self.assertRaises(ValueError):
                extract_entry(raw, 0, entry)

    def test_publication_requires_original_header_before_observation(self):
        before = {"Last-Modified": "Sat, 02 Apr 2022 03:44:03 GMT", "ETag": '"abc"'}
        result = availability(before, instant("2022-04-02T17:00:00Z"))
        self.assertEqual(result["availableNoLaterThan"], "2022-04-02T03:44:03Z")
        for headers in ({}, {"Last-Modified": "Sat, 02 Apr 2022 18:44:03 GMT"}):
            with self.assertRaises(ValueError):
                availability(headers, instant("2022-04-02T17:00:00Z"))

    def test_run_lead_and_valid_time_bracket_full_window(self):
        case = {"sunsetUtc": "2022-04-02T18:05:00Z", "windowUtc": ["2022-04-02T17:05:00Z", "2022-04-02T18:50:00Z"]}
        run, hours = pairing(case)
        self.assertEqual(run, instant("2022-04-02T06:00:00Z"))
        self.assertEqual(hours, [9, 12, 15])
        self.assertGreaterEqual((instant(case["sunsetUtc"])-run).total_seconds(), 12*3600)
        self.assertLessEqual(run+dt.timedelta(hours=hours[0]), instant(case["windowUtc"][0]))
        self.assertGreaterEqual(run+dt.timedelta(hours=hours[-1]), instant(case["windowUtc"][1]))

    def test_index_preserves_accumulation_and_layer(self):
        text = "1:0:d=2022040206:HGT:850 mb:12 hour fcst:\n2:100:d=2022040206:DSWRF:surface:6-12 hour ave fcst:\n3:200:d=2022040206:APCP:surface:0-12 hour acc fcst:\n"
        rows = parse_index(text, 300)
        self.assertEqual([(r["offset"], r["endOffset"]) for r in rows], [(0, 99), (100, 199), (200, 299)])
        self.assertTrue(all(selected(r) for r in rows))
        self.assertEqual(rows[1]["stepDescription"], "6-12 hour ave fcst")
        self.assertFalse(selected({"parameter": "HGT", "level": "2 mb", "stepDescription": "12 hour fcst"}))

    def test_camera_rays_unit_norm_and_zenith(self):
        station = read_json(RESEARCH / "stations/OLUOL.json")
        config = next(r for r in station["configurations"] if r["state"] == "ok")
        c = config["calibration"]
        rays = pixel_rays(config, np.array([c["yc"]]), np.array([c["xc"]]))
        self.assertAlmostEqual(float(np.linalg.norm(rays[0])), 1)
        self.assertGreater(rays[0, 2], .99)

    def test_actual_grib_metadata_and_adaptation(self):
        files = sorted((RESEARCH / "forecasts").glob("*.json.gz"))
        if not files:
            self.skipTest("No downloaded GRIB objects yet")
        checked = 0
        for file in files:
            obj = json.loads(gzip.decompress(file.read_bytes()))
            if obj["status"] != "acquired":
                continue
            for message in obj["messages"]:
                if message["asset"].get("cachePath"):
                    data = object_bytes(message["asset"])
                    self.assertEqual(data[:4], b"GRIB")
                    self.assertEqual(data[-4:], b"7777")
                else:
                    self.assertEqual(message["asset"]["retention"], "remote-reconstructible-original-range")
                    self.assertEqual(len(message["asset"]["sha256"]), 64)
                d = json.loads(gzip.decompress(object_bytes(message["extractedInput"]))) if "extractedInput" in message else message["decoded"]
                self.assertEqual(instant(d["validTime"]), instant(d["runTime"])+dt.timedelta(hours=d["leadHours"]))
                self.assertEqual(len(d["coordinates"]), len(d["values"]))
                self.assertTrue(all(49 <= p[0] <= 58 and -1 <= p[1] <= 14 for p in d["coordinates"]))
                if d["grib"]["stepType"] != "instant":
                    self.assertIsNotNone(d["validRange"])
                    self.assertLess(instant(d["validRange"][0]), instant(d["validRange"][1]))
                checked += 1
        self.assertGreater(checked, 0)


if __name__ == "__main__":
    unittest.main()
