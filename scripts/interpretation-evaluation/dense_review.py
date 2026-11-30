"""Dense checks for the explicitly selected clear-sky negative candidates."""
import io
import math

from PIL import Image, ImageDraw

from common import CACHE, RESEARCH, digest, object_bytes, read_json, write_json
from eye2sky import read_case


def run():
    ids = ["OLUOL-2022-04-16", "OLUOL-2022-05-02", "ESENS-2022-04-19", "LEEER-2022-04-26"]
    intervals = read_json(RESEARCH/"intervals/frozen.json")["intervals"]
    for case_id in ids:
        case = read_case(case_id)
        allowed = {sha for interval in intervals if interval["caseId"] == case_id for sha in interval["frameHashes"]}
        frames = [f for f in case["frames"] if f["asset"]["sha256"] in allowed]
        canvas = Image.new("RGB", (1440, 140*math.ceil(len(frames)/12)+22), "#eeeeee")
        draw = ImageDraw.Draw(canvas)
        draw.text((0, 0), f"{case_id}: ALL {len(frames)} quality-qualified frames, 30s native sampling", fill="black")
        for i, frame in enumerate(frames):
            x, y = (i%12)*120, (i//12)*140+22
            im = Image.open(io.BytesIO(object_bytes(frame["asset"])))
            im.thumbnail((118, 116))
            canvas.paste(im, (x, y))
            draw.text((x, y+117), frame["utc"][11:19], fill="black")
        target = CACHE/"contacts"/f"dense-{case_id}.jpg"
        canvas.save(target, quality=95)
        write_json(RESEARCH/"intervals/dense-reviews"/f"{case_id}.json", {"caseId": case_id, "allQualifiedFramesIncluded": True, "sheetSha256": digest(target.read_bytes()), "cachePath": str(target.relative_to(CACHE)), "frames": [{"name": f["name"], "utc": f["utc"], "sha256": f["asset"]["sha256"]} for f in frames]})
        print(target)


if __name__ == "__main__":
    run()
