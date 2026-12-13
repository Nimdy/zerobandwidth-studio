"""Deterministic qualification-only pinhole renders; never imported by an analyzer.

The scene is textured, opaque, static planes/boxes with exact ray/plane visibility.
Images are display PNGs for fixture acquisition, not a substitute native decoder.
Ground-truth cameras are separate from images and must not enter solver inputs.
"""
import argparse
import hashlib
import json
import math
import pathlib

import numpy as np
from PIL import Image, __version__ as pillow_version


CASES = ("static", "pan", "rotation", "linear", "sideways", "forward", "arc",
         "partial-arc", "general-curve", "zoom", "planar", "low-parallax",
         "repeated-texture", "reflective", "moving-object", "motion-blur", "rolling-shutter",
         "frame-drops", "low-overlap", "stabilized")


def look_at(center, target):
    forward = np.asarray(target, dtype=float) - center
    forward /= np.linalg.norm(forward)
    right = np.cross(np.array([0., 1., 0.]), forward)
    right /= np.linalg.norm(right)
    down = np.cross(forward, right)
    return np.stack([right, down, forward])


def rotation_xyz(x, y, z):
    cx, sx, cy, sy, cz, sz = math.cos(x), math.sin(x), math.cos(y), math.sin(y), math.cos(z), math.sin(z)
    return np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]]) @ np.array([[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]) @ np.array([[1, 0, 0], [0, cx, -sx], [0, sx, cx]])


def texture(seed, repeated=False):
    rng = np.random.default_rng(seed)
    # Static multiscale corners and color variation, not per-view random noise.
    base = rng.integers(25, 235, (64, 64, 3), dtype=np.uint8)
    if repeated:
        tile = rng.integers(25, 235, (8, 8, 3), dtype=np.uint8)
        base = np.tile(tile, (8, 8, 1))
    img = Image.fromarray(base).resize((512, 512), Image.Resampling.NEAREST)
    values = np.asarray(img).copy()
    values[::32, :, :] = 10
    values[:, ::32, :] = 245
    return values


def scene(planar=False, repeated=False):
    # World/camera axes x-right,y-down,z-forward; every quad has metric-free units.
    quads = [([-5, -3.5, 9], [10, 0, 0], [0, 7, 0], 10)]
    if not planar:
        quads += [([-5, 3, 2], [10, 0, 0], [0, 0, 8], 11),
                  ([-5, -3, 2], [0, 0, 8], [0, 6, 0], 12),
                  ([5, -3, 2], [0, 0, 8], [0, 6, 0], 13)]
        for k, (x, y, z, w, h, d) in enumerate([
                (-2.5, -.6, 5.3, 1.2, 2.2, .8), (.8, .2, 6.3, 1.6, 1.8, 1.1),
                (-.5, -1.9, 7.4, 1.1, 1., .7), (2.4, -1.4, 7.8, .9, 1.4, .8)]):
            n = 20 + k * 3
            quads += [([x, y, z], [w, 0, 0], [0, h, 0], n),
                      ([x, y, z], [0, 0, d], [0, h, 0], n+1),
                      ([x+w, y, z], [0, 0, d], [0, h, 0], n+2)]
    return [(np.array(o, float), np.array(u, float), np.array(v, float), texture(n, repeated)) for o, u, v, n in quads]


def render(quads, center, rotation, focal, width=512, height=384, return_depth=False):
    rgb = np.full((height, width, 3), 18, dtype=np.uint8)
    depth = np.full((height, width), np.inf)
    for origin, u, v, tex in quads:
        corners = np.array([origin, origin+u, origin+u+v, origin+v])
        c = (corners-center) @ rotation.T
        # Corpus geometry never crosses the near plane; explicitly refuse it.
        if np.any(c[:, 2] <= .05):
            continue
        projected = focal * c[:, :2] / c[:, 2, None] + [width/2, height/2]
        x0, y0 = np.maximum(np.floor(projected.min(0)).astype(int), [0, 0])
        x1, y1 = np.minimum(np.ceil(projected.max(0)).astype(int)+1, [width, height])
        if x0 >= x1 or y0 >= y1:
            continue
        yy, xx = np.mgrid[y0:y1, x0:x1]
        dirs = np.stack([(xx-width/2)/focal, (yy-height/2)/focal, np.ones_like(xx)], -1) @ rotation
        normal = np.cross(u, v)
        denom = dirs @ normal
        t = np.divide((origin-center) @ normal, denom, out=np.zeros_like(denom), where=np.abs(denom)>1e-12)
        points = center + dirs*t[..., None] - origin
        a, b = points @ u / (u@u), points @ v / (v@v)
        valid = (a>=0)&(a<=1)&(b>=0)&(b<=1)&(t>.05)&(t<depth[y0:y1, x0:x1])
        tx = np.clip(np.nan_to_num(a)*511, 0, 511).astype(int)
        ty = np.clip(np.nan_to_num(b)*511, 0, 511).astype(int)
        rgb[y0:y1, x0:x1][valid] = tex[ty[valid], tx[valid]]
        depth[y0:y1, x0:x1][valid] = t[valid]
    return (rgb, depth) if return_depth else rgb


def render_mirror(quads, center, rotation, focal):
    """Planar ideal mirror at z=8; exact virtual-camera reflection, no roughness.

    The mirror region has view-dependent radiance and can support a coherent
    virtual reconstruction. Its success is not evidence of opaque scene truth.
    """
    base, opaque_depth = render(quads, center, rotation, focal, return_depth=True)
    mirror = np.diag([1., 1., -1.])
    virtual_center = center@mirror + [0., 0., 16.]
    virtual_rotation = rotation@mirror
    reflected = render(quads, virtual_center, virtual_rotation, focal)
    yy, xx = np.mgrid[:384, :512]
    dirs = np.stack([(xx-256)/focal, (yy-192)/focal, np.ones_like(xx)], -1)@rotation
    distance = np.divide(8-center[2], dirs[..., 2], out=np.zeros((384, 512)), where=dirs[..., 2]>1e-9)
    points = center+dirs*distance[..., None]
    mask = (distance>0)&(distance<opaque_depth)&(abs(points[..., 0])<2)&(abs(points[..., 1])<1.5)
    base[mask] = reflected[mask]
    return base, mask


def cameras(case, count=12):
    result = []
    for i in range(count):
        p = i/(count-1)
        c = np.array([-1.1+2.2*p, 0., 0.])
        r = np.eye(3)
        f = 430.
        if case == "static": c[:] = 0
        elif case == "linear": c[2] = -.4+.8*p
        elif case in ("pan", "rotation"):
            c[:] = 0
            r = rotation_xyz(.16*math.sin(p*math.pi) if case == "rotation" else 0,
                             -.26+.52*p, .1*p if case == "rotation" else 0)
        elif case == "forward": c = np.array([0., 0., -.8+1.6*p])
        elif case in ("arc", "partial-arc"):
            angle = math.radians((-32+64*p) if case == "arc" else (-9+18*p))
            c = np.array([5*math.sin(angle), 0., 5-5*math.cos(angle)])
            r = look_at(c, np.array([0., 0., 5.]))
        elif case == "general-curve":
            c = np.array([-1.1+2.2*p, .3*math.sin(p*2*math.pi), .5*math.sin(p*math.pi)])
        elif case == "zoom":
            c[:] = 0
            f = 360+150*p
        elif case == "low-parallax": c *= .001
        elif case == "low-overlap":
            c[:] = 0
            r = rotation_xyz(0, -1.1+2.2*p, 0)
        elif case == "stabilized":
            r = look_at(c, np.array([0., 0., 7.]))
        result.append({"ordinal": i, "pts": str(i), "timeBase": {"numerator": "1", "denominator": "12"},
                       "worldToCameraR": r.tolist(), "worldToCameraT": (-r@c).tolist(),
                       "center": c.tolist(), "intrinsics": {"model": "PINHOLE", "width": 512, "height": 384,
                       "params": [f, f, 256., 192.]}})
    return result


def generate(directory, cases=CASES):
    directory = pathlib.Path(directory)
    directory.mkdir(parents=True, exist_ok=False)
    manifest = {"schema": "forensic-camera-corpus/v1", "generator": "textured-static-quads/v1",
                "generatorSha256": hashlib.sha256(pathlib.Path(__file__).read_bytes()).hexdigest(),
                "numpy": np.__version__, "pillow": pillow_version,
                "coordinateConvention": "right-handed x-right y-down z-forward; worldToCamera=R*world+t",
                "qualificationOnly": True, "limitations": ["Ideal pinhole and opaque piecewise-planar textures, no photometric sensor simulation.",
                "Rolling shutter and five-sample exposure integration are explicit idealized contaminations; no real-sensor equivalence claim.",
                "Stabilized case uses exact target-tracking camera orientation, not unknown proprietary postprocessing or a claim about arbitrary digitally stabilized footage.",
                "Ideal planar mirror is an explicit view-dependent region; coherent virtual geometry is possible and must not be called physical scene truth."], "cases": []}
    for name in cases:
        if name not in CASES: raise ValueError("Unknown case")
        target = directory/name
        target.mkdir()
        geometry = scene(name == "planar", name == "repeated-texture")
        records = cameras(name)
        if name == "frame-drops": records = [r for r in records if r["ordinal"] not in (3, 4, 8)]
        for record in records:
            c, r = np.array(record["center"]), np.array(record["worldToCameraR"])
            frame_scene = geometry
            if name == "moving-object":
                moving = np.array([-1.2+2.4*record["ordinal"]/11, -.8, 3.8])
                frame_scene = geometry+[(moving, np.array([1.3, 0, 0]), np.array([0, 1.8, 0]), texture(98))]
            image = render(frame_scene, c, r, record["intrinsics"]["params"][0])
            if name == "reflective":
                image, mask = render_mirror(frame_scene, c, r, record["intrinsics"]["params"][0])
                mask_file = target/f"mirror-mask-{record['ordinal']:03d}.png"
                Image.fromarray(mask.astype(np.uint8)*255).save(mask_file)
                record["viewDependentRegion"] = {"model": "ideal-planar-mirror-z8", "maskFile": mask_file.relative_to(directory).as_posix(),
                                                 "maskSha256": hashlib.sha256(mask_file.read_bytes()).hexdigest(),
                                                 "opaqueGroundTruthAppliesOutsideMaskOnly": True}
            if name == "rolling-shutter":
                # Each band uses its own physical pose; there is no single true per-frame pose.
                for y in range(0, 384, 32):
                    rr = rotation_xyz(0, .08*(y/384-.5), 0)@r
                    image[y:y+32] = render(frame_scene, c, rr, 430)[y:y+32]
                record["singlePoseValid"] = False
                record["rollingShutterYawAcrossFrameRadians"] = .08
            if name == "motion-blur":
                # Integrate five actual pinhole views during one frame exposure.
                # Centered nominal pose is retained only as an exposure reference.
                offsets = np.linspace(-.5, .5, 5)
                exposure_centers = [c+np.array([2.2/11*offset, 0., 0.]) for offset in offsets]
                image = np.rint(np.mean([render(frame_scene, pose, r, 430).astype(float) for pose in exposure_centers], axis=0)).clip(0, 255).astype(np.uint8)
                record["singlePoseValid"] = False
                record["contamination"] = {"type": "five-sample-linear-exposure-integration", "weights": [.2]*5,
                                           "centers": [v.tolist() for v in exposure_centers],
                                           "timeOffsetsSeconds": [float(v/12) for v in offsets],
                                           "intensityDomain": "synthetic linear RGB samples rounded to RGB8"}
            if name == "stabilized":
                record["stabilization"] = {"type": "camera-orientation-target-tracking", "target": [0., 0., 7.], "postprocessing": None}
            img = Image.fromarray(image)
            file = target/f"frame-{record['ordinal']:03d}.png"
            img.save(file, compress_level=6)
            data = file.read_bytes()
            record["file"] = file.relative_to(directory).as_posix()
            record["sha256"] = hashlib.sha256(data).hexdigest()
            record["byteLength"] = len(data)
        entry = {"id": name, "sceneStatic": name != "moving-object", "frames": records,
                 "expectedScope": "test-degeneracy-or-explicit-limitation-not-forced-failure" if name in ("planar", "low-parallax", "repeated-texture", "reflective", "moving-object", "motion-blur", "rolling-shutter", "low-overlap", "zoom") else "known-camera-path"}
        manifest["cases"].append(entry)
    raw = json.dumps(manifest, indent=2, allow_nan=False)+"\n"
    (directory/"ground-truth-qualification-only.json").write_text(raw)
    return manifest


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True)
    parser.add_argument("--cases", nargs="+", choices=CASES, default=CASES)
    options = parser.parse_args()
    result = generate(options.out, options.cases)
    print(json.dumps({"cases": len(result["cases"]), "out": str(pathlib.Path(options.out).resolve())}))
