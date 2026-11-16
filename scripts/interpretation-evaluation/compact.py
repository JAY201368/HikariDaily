"""Move spatial data out of repository manifests; optionally release reproducible global GRIBs."""
import argparse
import gzip
import json

from common import CACHE, RESEARCH, canonical, object_bytes, store, write_gzip


def run(release=False):
    released = set()
    for path in sorted((RESEARCH / "forecasts").glob("*.json.gz")):
        obj = json.loads(gzip.decompress(path.read_bytes()))
        if obj["status"] != "acquired":
            continue
        for message in obj["messages"]:
            decoded = message["decoded"]
            if "coordinates" in decoded:
                message["extractedInput"] = store(gzip.compress(canonical(decoded), mtime=0))
                message["decoded"] = {k: v for k, v in decoded.items() if k not in ("coordinates", "values")}
                message["decoded"]["spatialCellCount"] = len(decoded["values"])
            if release:
                ref = message["asset"]
                if ref.get("cachePath"):
                    object_bytes(ref)  # verify before deliberate cache release
                    released.add(ref["cachePath"])
                    ref["cachePath"] = None
                    ref["retention"] = "remote-reconstructible-original-range"
        write_gzip(path, obj)
    if release:
        # Receipts preserve source hashes/ranges but no longer claim those bytes remain cached.
        for receipt in (RESEARCH / "forecast-receipts").rglob("*.json"):
            ref = json.loads(receipt.read_bytes())
            if ref["asset"].get("cachePath") in released:
                ref["asset"]["cachePath"] = None
                ref["asset"]["retention"] = "remote-reconstructible-original-range"
                receipt.write_bytes(canonical(ref))
        for relative in released:
            (CACHE / relative).unlink(missing_ok=True)
    print("Spatial inputs externalized; released global objects:", len(released))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--release-global-grib", action="store_true")
    args = parser.parse_args()
    run(args.release_global_grib)
