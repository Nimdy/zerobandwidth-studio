"""D2 qualification-only visibility correction; never an analyzer input path.

The historical generator remains immutable. The D2 harness binds its unchanged
scene, textures and cameras separately. Only the candidate pixel region differs:
quads crossing the near plane use the full viewport, followed by the historical
per-ray clipping, surface bounds and nearest-depth test. Surface IDs are optional
diagnostic output and do not participate in rendering.
"""
import numpy as np


def render(quads, center, rotation, focal, width=512, height=384,
           return_depth=False, return_surfaces=False):
    rgb = np.full((height, width, 3), 18, dtype=np.uint8)
    depth = np.full((height, width), np.inf)
    surfaces = np.full((height, width), -1, dtype=np.int64) if return_surfaces else None
    for surface_id, (origin, u, v, tex) in enumerate(quads):
        corners = np.array([origin, origin+u, origin+u+v, origin+v])
        c = (corners-center) @ rotation.T
        if np.all(c[:, 2] <= .05):
            continue
        if np.any(c[:, 2] <= .05):
            # Unclipped corner projections cannot bound a straddling quad.
            x0, y0, x1, y1 = 0, 0, width, height
        else:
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
        if surfaces is not None:
            surfaces[y0:y1, x0:x1][valid] = surface_id
    if return_surfaces:
        return rgb, depth, surfaces
    return (rgb, depth) if return_depth else rgb
