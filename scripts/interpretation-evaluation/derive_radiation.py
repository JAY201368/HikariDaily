"""Visible/NIR partition sums and closure checks against original GFS total shortwave."""
import gzip
import json

import numpy as np

from common import RESEARCH, canonical, object_bytes, store, write_json


def run():
    result = []
    for path in sorted((RESEARCH/"forecasts").glob("gfs-sflux-*.json.gz")):
        obj = json.loads(gzip.decompress(path.read_bytes()))
        if obj["status"] != "acquired":
            result.append({"objectId": obj["id"], "status": obj["status"]})
            continue
        components = {m["index"]["parameter"]: (m, json.loads(gzip.decompress(object_bytes(m["extractedInput"])))) for m in obj["messages"]}
        required = ["DSWRF", "VBDSF", "NBDSF", "VDDSF", "NDDSF"]
        if set(components) != set(required):
            raise ValueError("MISSING_OR_DUPLICATE_SPECTRAL_COMPONENTS")
        base = components["DSWRF"][1]
        for parameter in required:
            d = components[parameter][1]
            for key in ("runTime", "validTime", "validRange", "coordinates"):
                if d[key] != base[key]:
                    raise ValueError("RADIATION_SUPPORT_MISMATCH_"+key)
            if d["grib"]["units"] != base["grib"]["units"] or d["grib"]["stepType"] != "avg":
                raise ValueError("RADIATION_UNIT_OR_STATISTIC_MISMATCH")
        derived = []
        arrays = {}
        for field, names in [("directRadiationHorizontal", ["VBDSF", "NBDSF"]), ("diffuseRadiation", ["VDDSF", "NDDSF"])]:
            a, b = [components[name][1]["values"] for name in names]
            values = [None if x is None or y is None else x+y for x, y in zip(a, b)]
            arrays[field] = values
            data = {**base, "field": field, "unit": "W/m2", "values": values,
                    "derivation": {"status": "derived", "method": "Add original horizontal-surface UV+VIS and NIR model-band fluxes with identical run/grid/averaging interval/units; source solver already includes solar-cosine projection", "inputFields": names,
                                   "references":["https://www.nco.ncep.noaa.gov/pmb/products/gfs/gfs.t00z.sfluxgrbf001.grib2.shtml","https://www.emc.ncep.noaa.gov/NEMS/doxygenDoc/20180327_PhysicsDoc/physics/docs/doc/html/radsw__main_8f_source.html"],
                                   "spectralScope":"Model RRTMG-SW bands16..29,0.2..12.2micron includingUV; boundary band24 split equally; not camera-visible-only radiance",
                                   "inputMessageHashes": [components[name][0]["asset"]["sha256"] for name in names]}}
            derived.append({"field": field, "extractedInput": store(gzip.compress(canonical(data), mtime=0)), "derivation": data["derivation"]})
        residual = [direct+diffuse-total for direct, diffuse, total in zip(arrays["directRadiationHorizontal"], arrays["diffuseRadiation"], base["values"]) if direct is not None and diffuse is not None and total is not None]
        result.append({"objectId": obj["id"], "status": "derived", "runTime": base["runTime"], "validTime": base["validTime"], "validRange": base["validRange"], "gridType": base["grib"]["gridType"],
                       "derived": derived, "partitionClosure": {"cells": len(residual), "maximumAbsoluteResidualWm2": float(np.max(np.abs(residual))), "meanAbsoluteResidualWm2": float(np.mean(np.abs(residual))),
                                                                 "meaning": "visible+nearIR direct+diffuse minus original total DSWRF; packing/rounding residual recorded, not silently normalized"},
                       "directNormalRadiation": None, "dniReason": "Averaged horizontal flux cannot be divided by one instantaneous solar cosine to fabricate a matching interval DNI"})
    write_json(RESEARCH/"radiation-derived.json", {"version": "gfs-sflux-band-sums-v1", "objects": result})
    print("Derived radiation objects", len(result))


if __name__ == "__main__":
    run()
