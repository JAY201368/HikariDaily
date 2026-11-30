"""OCam pixel rays using the original camera calibration and DLR axis convention.

Method reference: DLR-SF/Sky-Imaging asi_core/camera/ocam.py cam2world_eor.
Reimplemented from polynomial projection and extrinsic Euler rotation equations.
"""
import io
import numpy as np
from PIL import Image

from common import RESEARCH, object_bytes, read_json


def pixel_rays(config, x, y):
    c = config["calibration"]
    # OCam calibration uses row/column internally; external image positions are x/right,y/down.
    xp = ((y-c["xc"]) - c["d"]*(x-c["yc"])) / (c["c"]-c["d"]*c["e"])
    yp = (-c["e"]*(y-c["xc"]) + c["c"]*(x-c["yc"])) / (c["c"]-c["d"]*c["e"])
    r = np.hypot(xp, yp)
    z = np.polynomial.polynomial.polyval(r, c["ss"])
    local = np.stack([xp, yp, z], axis=-1)
    local /= np.linalg.norm(local, axis=-1, keepdims=True)
    roll, pitch, yaw = config["externalOrientationRadians"]
    cr, sr, cp, sp, cy, sy = np.cos(roll), np.sin(roll), np.cos(pitch), np.sin(pitch), np.cos(yaw), np.sin(yaw)
    rx = np.array([[1, 0, 0], [0, cr, -sr], [0, sr, cr]])
    ry = np.array([[cp, 0, sp], [0, 1, 0], [-sp, 0, cp]])
    rz = np.array([[cy, -sy, 0], [sy, cy, 0], [0, 0, 1]])
    world = local @ (rx @ ry @ rz).T
    # Final DLR axis swap yields north,east,up.
    return world[..., [1, 0, 2]]


def sky_grid(config, width=264, height=256):
    x, y = np.meshgrid((np.arange(width)+.5)*config["calibration"]["width"]/width-.5,
                       (np.arange(height)+.5)*config["calibration"]["height"]/height-.5)
    rays = pixel_rays(config, x, y)
    azimuth = np.degrees(np.arctan2(rays[..., 1], rays[..., 0])) % 360
    elevation = np.degrees(np.arcsin(np.clip(rays[..., 2], -1, 1)))
    correction_path = RESEARCH/"geometry-corrections.json"
    if correction_path.exists():
        correction = next((r for r in read_json(correction_path)["corrections"] if r["configuration"] == config["name"]), None)
        if correction:
            azimuth = (azimuth+correction["azimuthAdditionDegrees"])%360
    mask = np.asarray(Image.open(io.BytesIO(object_bytes(config["mask"]["asset"]))).convert("L").resize((width, height), Image.Resampling.NEAREST)) > 127
    return azimuth, elevation, mask & (elevation >= 0)
