"""Acquire original GFS visible/NIR direct/diffuse bands, preserving the actual native grid."""
from common import RESEARCH, instant, read_json, write_json
from eye2sky import case_path, read_case
from gfs import acquire_object, pairing


def run():
    jobs = {}
    pairs = []
    for row in read_json(RESEARCH/"cohort.json")["candidates"]:
        if row["tier"] != "initial" or not case_path(row["id"]).exists():
            continue
        case = read_case(row["id"])
        if case["status"] != "acquired":
            continue
        runtime, hours = pairing(case)
        for hour in hours:
            key = (runtime, hour)
            if key not in jobs:
                jobs[key] = acquire_object(runtime, hour, instant(case["windowUtc"][0]), "sflux")
                print(jobs[key]["id"], jobs[key]["status"], jobs[key].get("error", ""), flush=True)
        pairs.append({"caseId": case["id"], "radiationObjects": [{"id": jobs[(runtime, h)]["id"], "status": jobs[(runtime, h)]["status"]} for h in hours]})
        write_json(RESEARCH/"radiation-pairings.json", {"version": "sflux-pairing-v1", "pairs": pairs})


if __name__ == "__main__":
    run()
