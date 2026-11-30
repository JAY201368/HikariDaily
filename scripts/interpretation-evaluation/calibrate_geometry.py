"""Versioned solar-reference orientation correction; never changes native calibration.

Four window-external solar references estimate one constant azimuth bias. A fifth,
unused time validates that correction. Original labels are archived before regeneration.
"""
import datetime as dt
import io
import math
import struct

from astral import Observer
from astral.sun import azimuth, elevation
import numpy as np
from PIL import Image

from common import RESEARCH, instant, object_bytes, read_json, request, store, write_json
from eye2sky import active_config, extract_entry, frame_identity, parse_directory, read_case
from geometry import pixel_rays, sky_grid


def measure(row,config):
    image=Image.open(io.BytesIO(object_bytes(row["asset"]))).convert("RGB").resize((264,256))
    rgb=np.asarray(image)
    # Work with published geometry only, regardless of an existing correction file.
    x,y=np.meshgrid((np.arange(264)+.5)*8-.5,(np.arange(256)+.5)*8-.5)
    rays=pixel_rays(config,x,y)
    az=np.degrees(np.arctan2(rays[...,1],rays[...,0]))%360
    el=np.degrees(np.arcsin(rays[...,2]))
    sa,se=row["sunAzimuth"],row["sunElevation"]
    angular=np.degrees(np.arccos(np.clip(np.sin(np.radians(el))*np.sin(np.radians(se))+np.cos(np.radians(el))*np.cos(np.radians(se))*np.cos(np.radians(az-sa)),-1,1)))
    yy,xx=np.where((rgb.mean(axis=2)>230)&(angular<20))
    if len(xx)<5:raise ValueError("SOLAR_REFERENCE_NOT_VISIBLE")
    ray=pixel_rays(config,np.array([(xx.mean()+.5)*8-.5]),np.array([(yy.mean()+.5)*8-.5]))[0]
    caz=float(np.degrees(np.arctan2(ray[1],ray[0]))%360);cel=float(np.degrees(np.arcsin(ray[2])))
    return {**row,"publishedSolarCentroidAzimuth":caz,"publishedSolarCentroidElevation":cel,"azimuthBiasDegrees":(caz-sa+180)%360-180,"elevationResidualDegrees":cel-se,"brightPixels":len(xx),"method":"Centroid of RGB mean>230 pixels within20deg of ephemeris; native image resized8:1 without brightness/color changes"}


def fetch(case,config,offset):
    entries=parse_directory(object_bytes(case["archive"]["centralDirectory"]["asset"]))
    target=instant(case["sunsetUtc"])+dt.timedelta(minutes=offset)
    timed=[(frame_identity(e["name"]),e) for e in entries if frame_identity(e["name"])]
    identity,entry=min(timed,key=lambda p:abs((p[0][0]-target).total_seconds()))
    url=case["archive"]["object"]["url"]
    header,_=request(url,(entry["offset"],entry["offset"]+29));h=struct.unpack("<4s5H3I2H",header)
    stop=entry["offset"]+30+h[-2]+h[-1]+entry["compressedBytes"]-1
    block,http=request(url,(entry["offset"],stop));data=extract_entry(block,entry["offset"],entry)
    observer=Observer(config["latitude"],config["longitude"],config["altitude"])
    return {"frame":entry["name"],"utc":identity[0].isoformat(),"asset":store(data),"source":http,"sunAzimuth":azimuth(observer,identity[0]),"sunElevation":elevation(observer,identity[0])}


def run():
    raw=read_json(RESEARCH/"geometry-unverified.json")
    config=active_config("OLDLR","2022-04-23")
    training=[measure(r,config) for r in raw["checks"]]
    correction=-float(np.mean([r["azimuthBiasDegrees"] for r in training]))
    case=read_case("OLDLR-2022-04-23")
    holdout_path=RESEARCH/"geometry-holdout.json"
    if holdout_path.exists():holdout=read_json(holdout_path)
    else:
        holdout=fetch(case,config,-480);write_json(holdout_path,holdout)
    validation=measure(holdout,config)
    for row in training+[validation]:
        row["correctedAzimuthResidualDegrees"]=row["azimuthBiasDegrees"]+correction
        row["correctedAngularResidualDegrees"]=float(np.degrees(np.arccos(np.clip(np.sin(np.radians(row["publishedSolarCentroidElevation"]))*np.sin(np.radians(row["sunElevation"]))+np.cos(np.radians(row["publishedSolarCentroidElevation"]))*np.cos(np.radians(row["sunElevation"]))*np.cos(np.radians(row["correctedAzimuthResidualDegrees"])), -1,1))))
    result={"version":"solar-reference-azimuth-correction-v1","configuration":config["name"],"publishedCalibrationUnchanged":True,"azimuthAdditionDegrees":correction,"fitReferences":training,"holdoutReferences":[validation],"fitDate":"2022-04-23","fitLocation":{"latitude":config["latitude"],"longitude":config["longitude"]},"evaluationFramesUsedForFit":False,"measuredMaxCorrectedAngularResidualDegrees":max(r["correctedAngularResidualDegrees"] for r in training+[validation]),"engineeringAngularToleranceDegrees":2,"toleranceMeaning":"Conservative engineering tolerance for these measured references; not a statistical confidence interval or a camera-wide error bound","method":"One constant azimuth correction fitted to four daytime solar-centroid references outside frozen observation window; fifth earlier time unused in fitting","observedRuntimeModelMetadata":None}
    if validation["correctedAngularResidualDegrees"]>2:raise ValueError("HELD_OUT_SOLAR_CORRECTION_RESIDUAL_EXCEEDS_ENGINEERING_TOLERANCE")
    original=RESEARCH/"labels/published-geometry-original"
    for path in [RESEARCH/"labels/calibration.json",RESEARCH/"labels/independent.json",RESEARCH/"intervals/labels-calibration.json",RESEARCH/"intervals/labels-independent.json"]:
        target=original/(path.parent.name+"-"+path.name)
        if not target.exists():target.parent.mkdir(parents=True,exist_ok=True);target.write_bytes(path.read_bytes())
    write_json(RESEARCH/"geometry-corrections.json",{"version":result["version"],"corrections":[result]})
    path=RESEARCH/"geometry-validation.json";rows=read_json(path)
    rows=[r for r in rows if r["configuration"]!=config["name"]]
    rows.append({"configuration":config["name"],"validated":True,"method":result["method"],"correctionReference":"geometry-corrections.json","holdoutAngularResidualDegrees":validation["correctedAngularResidualDegrees"],"engineeringAngularToleranceDegrees":2,"toleranceMeaning":result["toleranceMeaning"],"publishedCalibrationUnchanged":True,"evaluationLabelUse":False})
    write_json(path,rows)
    print("azimuth correction",correction,"held-out angular residual",validation["correctedAngularResidualDegrees"],"configurations",len(rows))


if __name__=="__main__":run()
