"""Verify two OLDLR configurations using higher daytime sun outside the evaluation window."""
import datetime as dt
import io
import struct

from astral import Observer
from astral.sun import azimuth, elevation
import numpy as np
from PIL import Image

from common import RESEARCH, instant, object_bytes, read_json, request, store, write_json
from eye2sky import active_config, extract_entry, frame_identity, parse_directory, read_case
from geometry import sky_grid


def run():
    path=RESEARCH/"geometry-validation.json"
    existing=read_json(path)
    known={r["configuration"] for r in existing}
    for case_id in ("OLDLR-2022-04-16","OLDLR-2022-04-23"):
        case=read_case(case_id)
        config=active_config(case["station"],case["date"])
        if config["name"] in known:continue
        entries=parse_directory(object_bytes(case["archive"]["centralDirectory"]["asset"]))
        url=case["archive"]["object"]["url"]
        az,el,mask=sky_grid(config)
        checks=[]
        for offset in (-120,-180,-240,-360):
            target=instant(case["sunsetUtc"])+dt.timedelta(minutes=offset)
            entries_with_times=[(frame_identity(e["name"]),e) for e in entries if frame_identity(e["name"])]
            identity,entry=min(entries_with_times,key=lambda p:abs((p[0][0]-target).total_seconds()))
            header,_=request(url,(entry["offset"],entry["offset"]+29))
            h=struct.unpack("<4s5H3I2H",header)
            stop=entry["offset"]+30+h[-2]+h[-1]+entry["compressedBytes"]-1
            block,http=request(url,(entry["offset"],stop))
            data=extract_entry(block,entry["offset"],entry)
            image=Image.open(io.BytesIO(data)).convert("RGB").resize((264,256))
            bright=np.asarray(image).mean(axis=2)>230
            observer=Observer(config["latitude"],config["longitude"],config["altitude"])
            sun_az,sun_el=azimuth(observer,identity[0]),elevation(observer,identity[0])
            angular=np.degrees(np.arccos(np.clip(np.sin(np.radians(el))*np.sin(np.radians(sun_el))+np.cos(np.radians(el))*np.cos(np.radians(sun_el))*np.cos(np.radians(az-sun_az)),-1,1)))
            candidates=angular[bright&mask]
            error=float(candidates.min()) if len(candidates) else None
            checks.append({"frame":entry["name"],"asset":store(data),"source":http,"sunAzimuth":sun_az,"sunElevation":sun_el,"nearestBrightPixelAngularErrorDegrees":round(error,3) if error is not None else None})
            print(config["name"],offset,"solar error",round(error,3) if error is not None else None,flush=True)
            if error is not None and error<3:
                break
        if not any(c["nearestBrightPixelAngularErrorDegrees"] is not None and c["nearestBrightPixelAngularErrorDegrees"]<3 for c in checks):
            write_json(RESEARCH/"geometry-unverified.json",{"configuration":config["name"],"checks":checks})
            print("Published orientation residuals saved; separate versioned solar correction required:",config["name"],flush=True)
            continue
        existing.append({"configuration":config["name"],"validated":True,"method":"Published OCam calibration versus higher daytime solar disk, since sunset disk is hidden by OLDLR horizon mask","checks":checks,
                         "evaluationLabelUse":False,"reason":"Camera geometry validation only; these frames lie outside frozen observation windows and cannot create labels or alter sample selection",
                         "view":{"azimuthDegrees":[0,360],"elevationDegrees":[0,90],"publishedHorizonMask":config["mask"]["asset"],"validMaskFraction":round(float(mask.mean()),4)}})
        write_json(path,existing)
    write_json(path,existing)
    print("Verified camera configurations",len(existing))


if __name__=="__main__":run()
