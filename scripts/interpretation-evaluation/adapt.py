"""Explicit opt-in historical input adapters; never silently upsample accumulated fields."""
import datetime as dt
import math

from common import instant, iso


def bilinear(decoded, latitude, longitude):
    """Regular-grid interpolation with missing-corner propagation and no extrapolation."""
    by_point = {tuple(p): v for p, v in zip(decoded["coordinates"], decoded["values"])}
    latitudes = sorted({p[0] for p in by_point})
    longitudes = sorted({p[1] for p in by_point})
    if not latitudes or latitude < latitudes[0] or latitude > latitudes[-1] or longitude < longitudes[0] or longitude > longitudes[-1]:
        return {"value": None, "reason": "outside-saved-grid", "corners": []}
    lo_lat = max(x for x in latitudes if x <= latitude)
    hi_lat = min(x for x in latitudes if x >= latitude)
    lo_lon = max(x for x in longitudes if x <= longitude)
    hi_lon = min(x for x in longitudes if x >= longitude)
    lat_weight = 0 if hi_lat == lo_lat else (latitude-lo_lat)/(hi_lat-lo_lat)
    lon_weight = 0 if hi_lon == lo_lon else (longitude-lo_lon)/(hi_lon-lo_lon)
    corners = []
    for lat, a in [(lo_lat, 1-lat_weight), (hi_lat, lat_weight)]:
        for lon, b in [(lo_lon, 1-lon_weight), (hi_lon, lon_weight)]:
            if a*b > 0:
                corners.append({"latitude": lat, "longitude": lon, "weight": a*b, "value": by_point.get((lat, lon))})
    if any(c["value"] is None for c in corners):
        return {"value": None, "reason": "missing-interpolation-corner", "corners": corners}
    return {"value": sum(c["weight"]*c["value"] for c in corners), "reason": None, "corners": corners}


def accumulation_difference(previous, current):
    """Subtract only matching run/field/grid/unit and the same accumulation start."""
    for key in ("runTime", "field", "unit", "pointId"):
        if previous[key] != current[key]:
            raise ValueError("ACCUMULATION_IDENTITY_MISMATCH")
    a, b = previous["validRange"], current["validRange"]
    if not a or not b or a[0] != b[0] or instant(a[1]) >= instant(b[1]):
        raise ValueError("ACCUMULATION_INTERVAL_MISMATCH")
    if previous["value"] is None or current["value"] is None:
        return {"validRange": [a[1], b[1]], "value": None, "reason": "missing-accumulation-input"}
    value = current["value"]-previous["value"]
    if value < -1e-6:
        raise ValueError("NEGATIVE_ACCUMULATION_INCREMENT")
    return {"validRange": [a[1], b[1]], "value": max(0, value), "reason": None}


def interval_mean_to_energy(value, interval):
    """W m^-2 mean over the original interval -> J m^-2, without changing its support."""
    seconds = (instant(interval[1])-instant(interval[0])).total_seconds()
    if seconds <= 0:
        raise ValueError("INVALID_RADIATION_INTERVAL")
    return {"value": None if value is None else value*seconds, "unit": "J m^-2", "validRange": interval}


def sum_radiation_bands(first, second):
    """Visible + near-IR flux, only with identical physical/time/spatial support."""
    for key in ("runTime", "validTime", "validRange", "unit", "pointId", "model", "gridIdentity"):
        if first[key] != second[key]:
            raise ValueError("RADIATION_BAND_SUPPORT_MISMATCH_"+key)
    return None if first["value"] is None or second["value"] is None else first["value"]+second["value"]
