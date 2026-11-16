"""Re-fetch one original GRIB range and verify raw hash and retained actual inputs."""
import argparse
import gzip
import json

from common import RESEARCH, digest, instant, object_bytes, request, write_json
from gfs import decode_message


def run(object_id, record):
    obj=json.loads(gzip.decompress((RESEARCH/"forecasts"/f"{object_id}.json.gz").read_bytes()))
    message=next(m for m in obj["messages"] if m["index"]["record"]==record)
    data,http=request(message["source"]["url"],tuple(message["source"]["range"]))
    if digest(data)!=message["asset"]["sha256"]:
        raise ValueError("RECONSTRUCTED_RAW_HASH_MISMATCH")
    decoded=decode_message(data,instant(obj["runTime"]),obj["leadHours"])
    retained=json.loads(gzip.decompress(object_bytes(message["extractedInput"])))
    for key in ("runTime","validTime","validRange","coordinates","values"):
        if decoded[key]!=retained[key]:
            raise ValueError("RECONSTRUCTED_INPUT_MISMATCH_"+key)
    write_json(RESEARCH/"reconstruction-check.json",{"objectId":object_id,"record":record,"source":http,"rawSha256Matched":True,"retainedInputValuesAndCoordinatesMatched":True,"reconstructedGlobalBytesRetained":False})
    print(object_id,record,"raw hash and retained actual inputs matched")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("object_id")
    parser.add_argument("record",type=int)
    args=parser.parse_args()
    run(args.object_id,args.record)
