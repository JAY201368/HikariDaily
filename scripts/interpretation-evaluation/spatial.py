"""Prepare label-independent native grid support for the T05 dual-path model.

Select actual original cells nearest a fixed 208-point 2-degree latitude /3-degree
longitude lattice. No station AOD replication, spatial interpolation or extrapolation.
"""
import gzip
import json

from common import RESEARCH, canonical, instant, object_bytes, read_json, store, write_gzip, write_json
from gfs import decode_message


def plan():
    return {"id":"historical-northwest-europe-native-lattice", "version":"historical-native-grid-2lat-3lon-v1",
            "points":[{"id":f"grid-{lat}-{lon}","latitude":lat,"longitude":lon} for lat in range(41,66,2) for lon in range(-14,32,3)],
            "pressureLevelsHpa":[1000,925,850,700,600,500,400,300,250,200,150,100]}


def run():
    sampling=plan()
    write_json(RESEARCH/"spatial-sampling-plan.json",sampling)
    count=0
    for path in sorted((RESEARCH/"forecasts").glob("*.json.gz")):
        obj=json.loads(gzip.decompress(path.read_bytes()))
        if obj["status"]!="acquired":raise ValueError("SPATIAL_RAW_OBJECT_UNAVAILABLE")
        for message in obj["messages"]:
            if message.get("spatialExtractedInput"):
                object_bytes(message["spatialExtractedInput"])
                continue
            data=object_bytes(message["asset"])
            decoded=decode_message(data,instant(obj["runTime"]),obj["leadHours"],sampling["points"])
            decoded["spatialAdapter"]="Actual native cells nearest fixed 208-point 2lat/3lon lattice; no interpolated field values; requested/native coordinates distinct"
            message["spatialExtractedInput"]=store(gzip.compress(canonical(decoded),mtime=0))
            count+=1
        obj["spatialSamplingPlan"]={"id":sampling["id"],"version":sampling["version"],"points":len(sampling["points"])}
        write_gzip(path,obj)
        print(obj["id"],"spatial cells",len(sampling["points"]),"new messages",count,flush=True)
    write_json(RESEARCH/"spatial-preparation.json",{"samplingPlan":sampling,"selectionIndependentOfLabels":True,"purpose":"Real spatial support for cloud-sun and cloud-observer dual paths; no model output inspected", "gfsObjects":146,"camsRequest":"cams/spatial.json","sourceRegions":{"gfs":"original global native grids","camsRequested":[66,-16,40,32]},"valueInterpolationPerformed":False})


if __name__=="__main__":run()
