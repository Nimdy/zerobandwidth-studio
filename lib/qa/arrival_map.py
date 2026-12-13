#!/usr/bin/env python3
"""WHEN DID EACH PIXEL ARRIVE? — the Arrival Map of a bridge, with a self-test.

    arrival_map.py map <clip.mp4> --opening <still> --landing <still>
                   --ffmpeg <bin> --out <dir>
      -> one bridge: every pixel of its event coloured by the frame it got
         halfway from its opening colour to its landing colour and stayed
         there; the blend plane (each frame's best mix of opening and landing,
         and what is left over); the false-arrival floor outside the event;
         and whether the camera moved, which refuses the map

    arrival_map.py --selftest
      -> checks the instrument on films it builds itself (no file, no ffmpeg)

## Why this exists

A bridge (`ltx25-i2v-bridge`) is a clip conditioned on TWO pictures: it opens
on one still and lands on another. On 2026-09-25 the owner saw by eye that a
bridge transforms in place only when its landing still is an EDIT of its
opening; a separately drawn landing cuts or dissolves. Nobody publishes
whether first-and-last-frame video morphs or dissolves. This measures it, per
pixel and per frame, and calibrates against the owner's own known answers
(scratch project 2a2a0755: a hard cut at 69/89, a hard cut at 36/89, a
dissolve at about 2.2 s, and the continuous lump-to-vase).

## What it measures

Everything happens at 480 lines, on the clip's own decoded frames (ffmpeg,
area-scaled to rgb24, as Visualize's pixels route reads a take) and on the two
stills scaled to cover the clip's frame and centre-cropped, as the in-place
conditioning node crops them; all of them blurred by BLUR_SIGMA first.

THE EDIT. D = landing - opening, per pixel (RGB, 0-255). The EVENT is every
pixel whose |D| is at least MASK_TAU: where the Director's edit lives.

THE BLEND PLANE. For each frame F, over the event's pixels, the best single
mix of two ends O and L, fitted by least squares:

    alpha = sum((F - O) . D) / sum(|D|^2)          across: how far toward the landing
    rest  = |F - O - alpha D| / |D|                 up: what is NEITHER, after the best mix

A cut jumps alpha from 0 to 1 in one frame. A dissolve slides along the floor.
A transformation arcs up: the frames between are not a mix of the ends. The
ARC is the highest rest, over the frames with alpha between 0.1 and 0.9,
above the straight line joining the rest at the two ends. A cut has no frame
between, so it has no arc.

THE PLANE IS READ AGAINST THE CLIP'S OWN ENDS (its first and last frames),
and against the stills only second. Against the stills, the rest starts
wherever the clip's rendition of the opening put it, and that error sits
under the difference the plane exists to show. MEASURED 2026-09-27 on the
owner's known answers (scratch project 2a2a0755, the FIRST EXPERIMENT):

                                   dissolve (shot 3)   continuous (shot 7)   separation
    arc against the clip's own ends      0.174               0.363              +0.190
    arc against the stills               0.134               0.236              +0.101
    rest at the opening, stills          0.066               0.171   (before anything happened)
    arrival p10 to p90, own ends     52-59 (7 frames)    25-56 (31 frames)   of 89

(Before the blur below the stills plane could not tell them apart at all:
0.110 against 0.120.) The two known cuts step 0.75 (at frame 69) and 0.85
(at 36), exactly where the owner saw them; no other bridge stepped more than
0.126. Twenty more bridges whose landings are edits of their openings (11 of
2a2a0755, 9 of film 5e658fe5; transformations BY EYE, not the owner's labels)
read 0.172 to 0.735 against their own ends, and the lowest of them sits
BELOW the known dissolve: film 5e658fe5's shot 38, a whole room slowly
turning red. A change of colour is a per-pixel mix, so on this plane it
reads as a dissolve by construction. The plane tells the owner's dissolve
from the owner's transformation; it cannot tell a dissolve from a change of
colour, and says so where it is drawn.

THE MAP. Each event pixel's progress toward its own landing colour,
s = ((F - O) . D) / |D|^2, smoothed by a median over three frames; the pixel
ARRIVES at the first frame from which s stays at or past one half to the end
of the clip. A pixel whose last frames are short of half never arrived. The
map is a 16-bit PNG of those frame indices (NEVER, OUTSIDE for the rest).

A SECOND MAP, against the clip's own ends (its first and last frames, the
pair the plane is read against), so "when did it reach the landing still"
and "when did it reach where it ended" are two separate pictures.

THE FLOOR. Outside the event nothing should arrive. Water and flicker make
pixels move for no reason, so every pixel outside the event gets the same
rule with its move measured in any direction (moved at least MASK_TAU / 2 and
stayed): the fraction that "arrives" there is the map's false-arrival floor.
An event's arrival is worth reading only well above its floor.

THE CAMERA. A moving camera makes every pixel "arrive". The camera is read
from motion_rate.py's Farneback flow between consecutive frames, over the
pixels outside the event (all pixels when the event covers nearly the whole
frame), fitted as a translation plus a scale; a frame pair that is a cut is
skipped (a cut is not a camera move). When the accumulated translation or
scale passes CAMERA_MAX_SHIFT / CAMERA_MAX_SCALE the map is REFUSED, with the
numbers, and nothing is painted.

## What it cannot see (stated where the numbers are shown)

- THE LAST FRAME IS NOT THE LANDING STILL. The guide is centre-cropped and
  compressed, stage 2 re-noises every frame, the diffusion decoder paints its
  own texture, and the executed graph keeps only the frames before the guided
  landing slab. The distance from the clip's last frame to the landing still
  (and from its first frame to the opening) is always printed.
- A MORPH WHOSE PATH RUNS CLOSE TO A PLAIN MIX READS AS A DISSOLVE, and a
  change of colour IS a per-pixel mix. The arc is a size, not a verdict; it
  names a cut (a step of CUT_JUMP) and nothing else. Quote only the
  separation measured on 2a2a0755, with its one dissolve.
- ONE MIX FOR THE WHOLE EVENT. A wipe or a wave spreading across the event is
  not one mix, so it arcs like a transformation on the plane; the map is what
  tells a wave from a morph.
- It says what kind of transition the pixels made. It does not judge the set
  piece.
"""

import json
import math
import os
import subprocess
import sys
import zlib
import struct

try:
    import numpy as np
except ImportError:  # pragma: no cover - the caller picks the interpreter
    print(json.dumps({"ok": False, "error": "numpy is required; use the cockpit-audio-venv interpreter"}))
    sys.exit(1)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

INSTRUMENT = {"id": "arrival-map", "version": "1"}
ANALYSIS_HEIGHT = 480
# The event: pixels whose landing differs from their opening by at least this
# much (RGB Euclidean distance, 0-255 channels, at 480 lines).
MASK_TAU = 40.0
HALFWAY = 0.5
# Frames at the ends whose rest is read as the end's floor.
END_FRAMES = 3
TRANSITION_LOW, TRANSITION_HIGH = 0.1, 0.9
OUTSIDE = 65534
NEVER = 65535
# A frame pair whose mean absolute luma difference passes this is a cut, not a
# camera move (cut_times.py's measure; a pan at 20 px/frame stays far below).
CUT_LUMA = 24.0
# Below this share of the frame outside the event, the camera is read over
# every pixel instead.
CAMERA_MIN_BACKGROUND = 0.2
# Frames and stills are blurred by this much (pixels at 480 lines, ffmpeg's
# gblur) before anything is measured: an edge the landing's edit re-drew a
# pixel away is registration, not an event. Opened on film 5e658fe5's water
# courtyard: unblurred, the map was a lattice of every edge in the courtyard
# arriving at random; blurred, it is the pool.
BLUR_SIGMA = 2.0
# SET FROM 24 BRIDGES (2026-09-27: 15 of scratch project 2a2a0755, 9 of film
# 5e658fe5). The held cameras read at most 7.2 px of drift and 1.0% of scale
# over a whole take; the one moving camera (2a2a0755's journey, a push-in
# before its cut, confirmed by overlaying its frames) read 12.5 px and 7.8%.
CAMERA_MAX_SHIFT = 0.01    # accumulated translation, as a share of the frame width (19 px at 1920)
CAMERA_MAX_SCALE = 0.03    # accumulated scale change, as a share
CAMERA_WORK_W = 640        # motion_rate.py's working width
# A one-frame step of the mix at least this big is a cut. The two known cuts
# stepped 0.75 and 0.85; no other bridge measured stepped more than 0.126.
CUT_JUMP = 0.5
# Below this share of the frame outside the event, there is no floor to read.
FLOOR_MIN_OUTSIDE = 0.02


# ------------------------------------------------------------------ decode --

def analysis_size(width, height):
    h = ANALYSIS_HEIGHT if height >= ANALYSIS_HEIGHT else height - height % 2
    w = int(round(h * width / height / 2.0)) * 2
    return w, h


def _ffmpeg_rgb(ffmpeg, path, vf, width, height, frames=None):
    command = [ffmpeg, "-hide_banner", "-loglevel", "error", "-i", path, "-an", "-vf", vf, "-f", "rawvideo", "-pix_fmt", "rgb24"]
    if frames is not None:
        command += ["-frames:v", str(frames)]
    command.append("-")
    process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    size = width * height * 3
    try:
        while True:
            chunk = process.stdout.read(size)
            if not chunk:
                break
            if len(chunk) < size:
                raise RuntimeError("ffmpeg ended mid-frame")
            yield np.frombuffer(chunk, dtype=np.uint8).reshape(height, width, 3)
    finally:
        process.stdout.close()
        error = process.stderr.read().decode("utf-8", "replace").strip()
        code = process.wait()
        if code != 0:
            raise RuntimeError(error[:400] or "ffmpeg failed")


def _blur():
    return f",gblur=sigma={BLUR_SIGMA:g}" if BLUR_SIGMA > 0 else ""


def clip_frames(ffmpeg, path, width, height):
    """The clip's own frames, area-scaled to the analysis size, rgb24 (Visualize's pixels route's decode)."""
    return _ffmpeg_rgb(ffmpeg, path, f"scale={width}:{height}:flags=area,format=rgb24{_blur()}", width, height)


def still_frame(ffmpeg, path, width, height):
    """A still scaled to cover the clip's frame and centre-cropped, as the in-place conditioning node crops it."""
    vf = f"scale={width}:{height}:force_original_aspect_ratio=increase:flags=area,crop={width}:{height},format=rgb24{_blur()}"
    frames = list(_ffmpeg_rgb(ffmpeg, path, vf, width, height, frames=1))
    if not frames:
        raise RuntimeError(f"could not decode {os.path.basename(path)}")
    return frames[0]


def clip_meta(path):
    import cv2  # the audio venv has it on both hosts

    capture = cv2.VideoCapture(path)
    if not capture.isOpened():
        raise RuntimeError("could not open the clip")
    meta = {
        "width": int(capture.get(cv2.CAP_PROP_FRAME_WIDTH) or 0),
        "height": int(capture.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0),
        "fps": round(float(capture.get(cv2.CAP_PROP_FPS) or 0.0), 6),
    }
    capture.release()
    if meta["width"] < 16 or meta["height"] < 16:
        raise RuntimeError("the clip has no readable frame size")
    return meta


# ------------------------------------------------------------------ smoothing --

def median3(a, b, c):
    return np.maximum(np.minimum(a, b), np.minimum(np.maximum(a, b), c))


class Settled:
    """The frame from which a per-pixel value stays at or past a threshold to the end.

    Values arrive one frame at a time; each is smoothed by a median over three
    frames (the first and last frames take the nearest three), and a pixel's
    arrival is one past the last smoothed frame that was short of it.
    """

    def __init__(self, threshold=HALFWAY):
        self.threshold = threshold
        self.raw = []
        self.frames = 0
        self.last_below = None

    def _settle(self, index, value):
        if self.last_below is None:
            self.last_below = np.full(value.shape, -1, dtype=np.int32)
        self.last_below[value < self.threshold] = index

    def push(self, value):
        self.raw.append(value)
        if len(self.raw) > 3:
            self.raw.pop(0)
        self.frames += 1
        n = self.frames
        if n == 3:
            a, b, c = self.raw
            self._settle(0, median3(a, b, c))
            self._settle(1, median3(a, b, c))
        elif n > 3:
            a, b, c = self.raw
            self._settle(n - 2, median3(a, b, c))

    def finish(self):
        """Arrival frame per pixel (int32), and whether it never arrived."""
        n = self.frames
        if n == 0:
            return None, None
        if n < 3:
            for i, value in enumerate(self.raw):
                self._settle(i, value)
        else:
            a, b, c = self.raw
            self._settle(n - 1, median3(a, b, c))
        arrival = self.last_below + 1
        return arrival, self.last_below >= n - 1


# ------------------------------------------------------------------ the fit --

class Arrival:
    """One bridge against one pair of ends: the plane's trail, the map, and the floor."""

    def __init__(self, opening, landing, tau=MASK_TAU):
        self.opening = opening.astype(np.float32)
        self.shape = opening.shape[:2]
        difference = landing.astype(np.float32) - self.opening
        magnitude = np.sqrt((difference ** 2).sum(axis=2))
        self.magnitude = magnitude
        self.mask = magnitude >= tau
        self.tau = tau
        flat_mask = self.mask.reshape(-1)
        self.inside = np.flatnonzero(flat_mask)
        self.outside = np.flatnonzero(~flat_mask)
        self.d_in = difference.reshape(-1, 3)[self.inside]
        self.d_out = difference.reshape(-1, 3)[self.outside]
        self.d2_out = np.maximum((self.d_out ** 2).sum(axis=1), 1e-6)
        self.d2_in = (self.d_in ** 2).sum(axis=1)
        self.d2_total = float(self.d2_in.sum())
        self.o_flat = self.opening.reshape(-1, 3)
        self.progress = Settled()
        self.stray = Settled()
        self.alpha = []
        self.rest = []
        self.frames = 0

    def push(self, frame):
        f = frame.reshape(-1, 3).astype(np.float32)
        t = self.frames
        self.frames += 1
        if self.inside.size:
            moved = f[self.inside] - self.o_flat[self.inside]
            dot = (moved * self.d_in).sum(axis=1)
            alpha = float(dot.sum() / self.d2_total)
            residual = moved - alpha * self.d_in
            self.alpha.append(round(alpha, 5))
            self.rest.append(round(float(math.sqrt(float((residual ** 2).sum()) / self.d2_total)), 5))
            self.progress.push(dot / self.d2_in)
        if self.outside.size:
            # Outside the event a pixel may still drift toward its landing colour (less than MASK_TAU of it):
            # that is not a false arrival. What counts is how far it ends from the line joining its two ends.
            moved = f[self.outside] - self.o_flat[self.outside]
            along = np.clip((moved * self.d_out).sum(axis=1) / self.d2_out, 0.0, 1.0)
            away = np.sqrt(((moved - along[:, None] * self.d_out) ** 2).sum(axis=1))
            self.stray.push(away / self.tau)

    def summary(self):
        n = self.frames
        h, w = self.shape
        out = {"frames": n, "eventShare": round(self.inside.size / float(h * w), 5)}
        grid = np.full(h * w, OUTSIDE, dtype=np.uint16)
        if self.inside.size and n:
            arrival, never = self.progress.finish()
            values = np.where(never, NEVER, arrival).astype(np.uint16)
            grid[self.inside] = values
            arrived = arrival[~never]
            counts = np.bincount(arrived, minlength=n)[:n]
            curve = np.cumsum(counts) / float(self.inside.size)
            out["arrivedShare"] = round(float((~never).sum()) / self.inside.size, 5)
            out["neverShare"] = round(float(never.sum()) / self.inside.size, 5)
            out["arrivalCurve"] = [round(float(v), 5) for v in curve]
            out["arrivalFrames"] = {q: _curve_frame(curve, share) for q, share in (("p10", 0.1), ("p50", 0.5), ("p90", 0.9))}
            out["trail"] = {"alpha": self.alpha, "rest": self.rest}
            out["shape"] = trail_shape(self.alpha, self.rest)
        else:
            out.update({"arrivedShare": None, "neverShare": None, "arrivalCurve": [], "arrivalFrames": None, "trail": {"alpha": [], "rest": []}, "shape": None})
        if self.outside.size >= FLOOR_MIN_OUTSIDE * h * w and n:
            stray, still = self.stray.finish()
            moved = stray[~still]
            counts = np.bincount(moved, minlength=n)[:n]
            curve = np.cumsum(counts) / float(self.outside.size)
            out["floor"] = {"share": round(float((~still).sum()) / self.outside.size, 5), "curve": [round(float(v), 5) for v in curve],
                            "rule": f"ended at least {self.tau / 2:g} away from the line joining its opening and landing colours and stayed, smoothed over three frames"}
        else:
            out["floor"] = {"share": None, "curve": [], "rule": f"the event covers all but {self.outside.size / float(h * w) * 100:.1f}% of the frame: too little outside it to read a floor"}
        return out, grid.reshape(h, w)


def _curve_frame(curve, share):
    reached = np.flatnonzero(np.asarray(curve) >= share)
    return int(reached[0]) if reached.size else None


def trail_shape(alpha, rest):
    """The trail's shape on the plane: its largest one-frame jump, the frames between, and the arc."""
    a = np.asarray(alpha, dtype=np.float64)
    r = np.asarray(rest, dtype=np.float64)
    n = a.size
    if n < 2:
        return None
    steps = np.diff(a)
    jump_at = int(np.argmax(np.abs(steps))) + 1
    ends = min(END_FRAMES, max(1, n // 4))
    rest_start = float(np.median(r[:ends]))
    rest_end = float(np.median(r[-ends:]))
    between = np.flatnonzero((a >= TRANSITION_LOW) & (a <= TRANSITION_HIGH))
    arc = None
    arc_at = None
    if between.size:
        line = (1.0 - np.clip(a[between], 0, 1)) * rest_start + np.clip(a[between], 0, 1) * rest_end
        excess = r[between] - line
        k = int(np.argmax(excess))
        arc, arc_at = round(float(excess[k]), 5), int(between[k])
    return {
        "jump": round(float(abs(steps[jump_at - 1])), 5),
        "jumpAt": jump_at,
        "framesBetween": int(between.size),
        "restStart": round(rest_start, 5),
        "restEnd": round(rest_end, 5),
        "alphaStart": round(float(np.median(a[:ends])), 5),
        "alphaEnd": round(float(np.median(a[-ends:])), 5),
        "arc": arc,
        "arcAt": arc_at,
    }


# ------------------------------------------------------------------ the camera --

def _flow(prev, cur):
    import cv2

    # motion_rate.py's Farneback parameters (six levels, a wide window): the
    # ones its self-test validated against known translations.
    return cv2.calcOpticalFlowFarneback(prev, cur, None, pyr_scale=0.5, levels=6, winsize=39, iterations=5, poly_n=7, poly_sigma=1.5, flags=0)


class Camera:
    """Accumulated translation and scale of the part of the picture that should hold still."""

    def __init__(self, background, full_width):
        import cv2

        self.cv2 = cv2
        h, w = background.shape
        self.scale = CAMERA_WORK_W / float(w) if w > CAMERA_WORK_W else 1.0
        self.size = (max(16, int(round(w * self.scale))), max(16, int(round(h * self.scale))))
        small = cv2.resize(background.astype(np.uint8), self.size, interpolation=cv2.INTER_NEAREST) > 0
        self.region = "outside the event" if small.mean() >= CAMERA_MIN_BACKGROUND else "every pixel (the event covers nearly the frame)"
        self.keep = small if small.mean() >= CAMERA_MIN_BACKGROUND else np.ones_like(small)
        ys, xs = np.mgrid[0:self.size[1], 0:self.size[0]].astype(np.float32)
        self.cx, self.cy = (self.size[0] - 1) / 2.0, (self.size[1] - 1) / 2.0
        self.rx, self.ry = xs - self.cx, ys - self.cy
        radius = np.sqrt(self.rx ** 2 + self.ry ** 2)
        self.radial = self.keep & (radius > 0.15 * float(radius.max()))
        self.radius2 = np.where(self.radial, radius ** 2, 1.0)
        self.to_full = full_width / float(self.size[0])
        self.prev = None
        self.shift = np.zeros(2)
        self.zoom = 1.0
        self.worst_shift = 0.0
        self.worst_zoom = 0.0
        self.cuts = []
        self.pairs = 0
        self.index = 0

    def push(self, frame):
        cv2 = self.cv2
        grey = cv2.cvtColor(cv2.resize(frame, self.size, interpolation=cv2.INTER_AREA), cv2.COLOR_RGB2GRAY)
        if self.prev is not None:
            if float(np.abs(grey.astype(np.float32) - self.prev.astype(np.float32)).mean()) > CUT_LUMA:
                self.cuts.append(self.index)
            else:
                flow = _flow(self.prev, grey)
                fx, fy = flow[..., 0][self.keep], flow[..., 1][self.keep]
                tx, ty = float(np.median(fx)), float(np.median(fy))
                radial = ((flow[..., 0] - tx) * self.rx + (flow[..., 1] - ty) * self.ry) / self.radius2
                s = float(np.median(radial[self.radial])) if self.radial.any() else 0.0
                self.shift += (tx, ty)
                self.zoom *= 1.0 + s
                self.pairs += 1
                self.worst_shift = max(self.worst_shift, float(np.hypot(*self.shift)) * self.to_full)
                self.worst_zoom = max(self.worst_zoom, abs(self.zoom - 1.0))
        self.prev = grey
        self.index += 1

    def verdict(self, full_width):
        limit = CAMERA_MAX_SHIFT * full_width
        moved = self.worst_shift > limit or self.worst_zoom > CAMERA_MAX_SCALE
        return {
            "region": self.region,
            "pairs": self.pairs,
            "cutFrames": self.cuts,
            "maxShiftPx": round(self.worst_shift, 2),
            "maxScaleChange": round(self.worst_zoom, 5),
            "endShiftPx": round(float(np.hypot(*self.shift)) * self.to_full, 2),
            "limits": {"shiftPx": round(limit, 1), "scale": CAMERA_MAX_SCALE},
            "moved": bool(moved),
        }


# ------------------------------------------------------------------ pngs --

def _png(width, height, depth, rows):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)
    header = struct.pack(">IIBBBBB", width, height, depth, 0, 0, 0, 0)
    raw = b"".join(b"\x00" + row for row in rows)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")


def png16(grid):
    """A 16-bit greyscale PNG of a uint16 grid (big-endian samples, no filter): exact, and the same bytes on every host."""
    g = np.ascontiguousarray(grid.astype(">u2"))
    return _png(g.shape[1], g.shape[0], 16, [g[y].tobytes() for y in range(g.shape[0])])


def png8(grid):
    g = np.ascontiguousarray(np.clip(grid, 0, 255).astype(np.uint8))
    return _png(g.shape[1], g.shape[0], 8, [g[y].tobytes() for y in range(g.shape[0])])


def read_png_grey(data):
    """The self-test's reader for the PNGs above (greyscale, filter 0 only)."""
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    at, idat, width, height, depth = 8, b"", 0, 0, 0
    while at < len(data):
        length = struct.unpack(">I", data[at:at + 4])[0]
        kind = data[at + 4:at + 8]
        body = data[at + 8:at + 8 + length]
        if kind == b"IHDR":
            width, height, depth = struct.unpack(">IIB", body[:9])
        elif kind == b"IDAT":
            idat += body
        at += 12 + length
    raw = zlib.decompress(idat)
    step = width * (2 if depth == 16 else 1) + 1
    rows = [raw[y * step + 1:(y + 1) * step] for y in range(height)]
    dtype = ">u2" if depth == 16 else np.uint8
    return np.stack([np.frombuffer(row, dtype=dtype) for row in rows]).astype(np.uint16 if depth == 16 else np.uint8)


def _write(path, data):
    os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
    temporary = f"{path}.{os.getpid()}.tmp"
    with open(temporary, "wb") as handle:
        handle.write(data)
    os.replace(temporary, path)


def _sha256(data):
    import hashlib

    return hashlib.sha256(data).hexdigest()


# ------------------------------------------------------------------ one bridge --

def mean_distance(a, b, mask=None):
    d = np.sqrt(((a.astype(np.float32) - b.astype(np.float32)) ** 2).sum(axis=2))
    return round(float(d[mask].mean() if mask is not None and mask.any() else d.mean()), 3)


def arrive(frames, opening, landing, full_width, camera=True):
    """Two passes over a callable that yields the frames: the stills in the first, the clip's own ends in the second."""
    first = None
    last = None
    stills = Arrival(opening, landing)
    watch = Camera(~stills.mask, full_width) if camera else None
    for frame in frames():
        if first is None:
            first = frame.copy()
        last = frame
        stills.push(frame)
        if watch is not None:
            watch.push(frame)
    if first is None:
        raise RuntimeError("the clip has no frames")
    last = last.copy()
    ends = Arrival(first, last)
    for frame in frames():
        ends.push(frame)
    stills_summary, stills_grid = stills.summary()
    ends_summary, ends_grid = ends.summary()
    shape = ends_summary.get("shape") or {}
    cut = {"frame": shape["jumpAt"], "step": shape["jump"]} if shape and shape.get("jump", 0) >= CUT_JUMP else None
    return {
        "ends": ends_summary,
        "stills": stills_summary,
        "cut": cut,
        "distances": {
            "firstFrameToOpening": mean_distance(first, opening),
            "lastFrameToLanding": mean_distance(last, landing),
            "lastFrameToLandingInEvent": mean_distance(last, landing, stills.mask),
            "landingToOpeningInEvent": mean_distance(landing, opening, stills.mask),
            "unit": "mean RGB distance per pixel at 480 lines (0-255 channels; 441 is black against white)",
        },
        "camera": watch.verdict(full_width) if watch is not None else None,
    }, {"stills": stills_grid, "ends": ends_grid, "edit": stills.magnitude}


def measure(path, opening_path, landing_path, ffmpeg, out_dir):
    meta = clip_meta(path)
    width, height = analysis_size(meta["width"], meta["height"])
    opening = still_frame(ffmpeg, opening_path, width, height)
    landing = still_frame(ffmpeg, landing_path, width, height)
    result, grids = arrive(lambda: clip_frames(ffmpeg, path, width, height), opening, landing, meta["width"])
    body = {
        "ok": True,
        "instrument": INSTRUMENT,
        "clip": {"frames": result["ends"]["frames"], "fps": meta["fps"], "width": meta["width"], "height": meta["height"]},
        "analysis": {"width": width, "height": height, "blurSigma": BLUR_SIGMA, "maskTau": MASK_TAU, "halfway": HALFWAY, "outside": OUTSIDE, "never": NEVER,
                     "cutJump": CUT_JUMP, "transition": [TRANSITION_LOW, TRANSITION_HIGH]},
        **result,
    }
    camera = result["camera"]
    if camera and camera["moved"]:
        return {**body, "state": "refused",
                "refusal": f"the camera moved: {camera['maxShiftPx']} px of drift (limit {camera['limits']['shiftPx']}) and {camera['maxScaleChange'] * 100:.1f}% of scale (limit {CAMERA_MAX_SCALE * 100:.0f}%), read {camera['region']}; a moving camera makes every pixel arrive, so no map is painted"}
    files = {}
    for name, data in (("ends", png16(grids["ends"])), ("stills", png16(grids["stills"])), ("edit", png8(np.round(grids["edit"])))):
        path_out = os.path.join(out_dir, f"{name}.png")
        _write(path_out, data)
        files[name] = {"file": os.path.basename(path_out), "sha256": _sha256(data), "bytes": len(data)}
    return {**body, "state": "measured", "files": files}


# ------------------------------------------------------------------ selftest --

def _texture(rng, h, w, smooth=3):
    base = rng.uniform(0, 255, size=(h // smooth + 2, w // smooth + 2, 3)).astype(np.float32)
    big = np.repeat(np.repeat(base, smooth, axis=0), smooth, axis=1)[:h, :w]
    return big


def _film(frames_list):
    return lambda: iter(frames_list)


def _noisy(rng, image, sigma=2.0):
    return np.clip(image + rng.normal(0, sigma, image.shape), 0, 255).astype(np.uint8)


def selftest():
    rng = np.random.default_rng(424242)
    h, w, n = 72, 128, 89
    failures, checks = [], 0

    def check(name, ok, detail):
        nonlocal checks
        checks += 1
        if not ok:
            failures.append(f"{name}: {detail}")

    opening = _texture(rng, h, w)
    landing = _texture(rng, h, w)
    o8, l8 = opening.astype(np.uint8), landing.astype(np.uint8)

    def events(grid):
        return grid[grid < OUTSIDE]

    # 1. A hard cut at frame 69 of 89 (the known camera cut): the mix steps there, no frame lies between,
    #    it is named a cut, and every event pixel arrives at 69 on both maps.
    cut = [_noisy(rng, opening if t < 69 else landing) for t in range(n)]
    got, grids = arrive(_film(cut), o8, l8, w, camera=False)
    s = got["stills"]["shape"]
    at69 = float(np.mean(events(grids["stills"]) == 69))
    check("hard cut", s["jumpAt"] == 69 and s["jump"] > 0.9 and s["framesBetween"] == 0 and s["arc"] is None and got["cut"] == {"frame": 69, "step": got["ends"]["shape"]["jump"]}
          and events(grids["stills"]).size > 0.9 * grids["stills"].size and at69 > 0.99 and float(np.mean(events(grids["ends"]) == 69)) > 0.99,
          f"step {s['jump']} at {s['jumpAt']}, {s['framesBetween']} frames between, cut {got['cut']}, arrivals at 69: {at69:.3f}")

    # 2. A linear crossfade over the whole take: the rest stays near 0, the mix follows t/(n-1), every pixel arrives mid-take.
    fade = [_noisy(rng, (1 - t / (n - 1)) * opening + (t / (n - 1)) * landing) for t in range(n)]
    got, grids = arrive(_film(fade), o8, l8, w, camera=False)
    s = got["stills"]
    alpha = np.asarray(s["trail"]["alpha"])
    linear = float(np.abs(alpha - np.arange(n) / (n - 1)).max())
    middle = float(np.median(events(grids["stills"])))
    check("linear crossfade", max(s["trail"]["rest"]) < 0.05 and linear < 0.02 and abs(middle - (n - 1) / 2) <= 1 and s["shape"]["arc"] < 0.03 and got["cut"] is None,
          f"rest max {max(s['trail']['rest']):.3f}, mix off linear by {linear:.3f}, median arrival {middle}, arc {s['shape']['arc']}, cut {got['cut']}")

    # 3. A DISSOLVE IN A WINDOW (the known dissolve's shape: held, then a double exposure from 36 to 56): the rest stays
    #    on its floor and the mix follows the dissolve, not the clock. The plan's break-test (mix = frame/N) fails here.
    def mix_at(t):
        return 0.0 if t < 36 else 1.0 if t > 56 else (t - 36) / 20.0
    window = [_noisy(rng, (1 - mix_at(t)) * opening + mix_at(t) * landing) for t in range(n)]
    got, grids = arrive(_film(window), o8, l8, w, camera=False)
    for pair in ("stills", "ends"):
        s = got[pair]
        alpha = np.asarray(s["trail"]["alpha"])
        off = float(np.abs(alpha - np.array([mix_at(t) for t in range(n)])).max())
        check(f"dissolve in a window ({pair})", max(s["trail"]["rest"]) < 0.05 and off < 0.02 and s["shape"]["framesBetween"] >= 15 and s["shape"]["arc"] < 0.03
              and abs(float(np.median(events(grids[pair]))) - 46) <= 1,
              f"rest max {max(s['trail']['rest']):.3f}, mix off the dissolve by {off:.3f}, {s['shape']['framesBetween']} frames between, arc {s['shape']['arc']}")

    # 4. THE CLIP'S OWN ENDS ARE WHY THE PLANE IS READ AGAINST THEM: the same dissolve between renditions of the two stills
    #    (each carrying its own error, as a decoded clip does) sits on a raised floor against the stills and on zero against
    #    its own first and last frames.
    rendered_open = np.clip(opening + rng.normal(0, 18, opening.shape), 0, 255)
    rendered_land = np.clip(landing + rng.normal(0, 18, landing.shape), 0, 255)
    rendered = [np.clip((1 - mix_at(t)) * rendered_open + mix_at(t) * rendered_land, 0, 255).astype(np.uint8) for t in range(n)]
    got, _ = arrive(_film(rendered), o8, l8, w, camera=False)
    check("own ends remove the ends' error", got["stills"]["shape"]["restStart"] > 0.1 and got["ends"]["shape"]["restStart"] < 0.01 and max(got["ends"]["trail"]["rest"]) < 0.05,
          f"rest at the opening: {got['stills']['shape']['restStart']} against the stills, {got['ends']['shape']['restStart']} against its own ends (max {max(got['ends']['trail']['rest']):.3f})")

    # 5. A wipe: column x turns into the landing at frame x * (n - 1) / w; each pixel's arrival is its column's frame.
    columns = np.arange(w)
    wipe = []
    for t in range(n):
        edge = t * w / float(n - 1)
        choose = (columns < edge)[None, :, None]
        wipe.append(_noisy(rng, np.where(choose, landing, opening)))
    got, grids = arrive(_film(wipe), o8, l8, w, camera=False)
    expected = np.ceil((columns + 1e-9) * (n - 1) / float(w)).astype(int)
    expected = np.where(columns == 0, 1, expected)
    inside = grids["stills"] < OUTSIDE
    error = np.abs(grids["stills"].astype(int) - expected[None, :])[inside]
    check("wipe", error.size > 0 and float(np.mean(error <= 1)) > 0.98, f"{float(np.mean(error <= 1)):.3f} of pixels within one frame of their column's time")

    # 6. A morph: a bright disc travels from left to right over the take. The frames between hold it where neither
    #    end does, so the rest rises above its floor midway on both planes.
    ys, xs = np.mgrid[0:h, 0:w]
    ground = np.full((h, w, 3), 40.0, dtype=np.float32)

    def disc(cx):
        inside_disc = ((xs - cx) ** 2 + (ys - h / 2) ** 2) <= (h / 5) ** 2
        return np.where(inside_disc[..., None], np.array([230.0, 200.0, 90.0]), ground)
    morph = [_noisy(rng, disc(w * (0.2 + 0.6 * t / (n - 1)))) for t in range(n)]
    got, _ = arrive(_film(morph), disc(w * 0.2).astype(np.uint8), disc(w * 0.8).astype(np.uint8), w, camera=False)
    check("morph", all(got[p]["shape"]["arc"] is not None and got[p]["shape"]["arc"] > 0.3 and got[p]["shape"]["framesBetween"] >= 10 for p in ("stills", "ends")) and got["cut"] is None,
          f"arc {got['stills']['shape']['arc']} / {got['ends']['shape']['arc']} over {got['ends']['shape']['framesBetween']} frames between")

    # 7. The arrival rule: a pixel that shimmers to its landing early, falls back and arrives late arrives LATE
    #    (stays past halfway, not first crossing); a one-frame dip after it arrives does not move it (the median of three).
    shimmer = []
    for t in range(n):
        mix = 1.0 if 50 <= t else 0.0
        if t in (10, 11, 12):
            mix = 1.0
        if t == 70:
            mix = 0.0
        shimmer.append(_noisy(rng, (1 - mix) * opening + mix * landing))
    got, grids = arrive(_film(shimmer), o8, l8, w, camera=False)
    arrived = events(grids["stills"])
    check("shimmer and dip", float(np.mean(arrived == 50)) > 0.99, f"arrivals at 50: {float(np.mean(arrived == 50)):.3f}, median {float(np.median(arrived))}")

    # 8. Never arrived: an event that goes only a third of the way is NEVER, not painted.
    third = [_noisy(rng, (1 - 0.33 * t / (n - 1)) * opening + (0.33 * t / (n - 1)) * landing) for t in range(n)]
    got, grids = arrive(_film(third), o8, l8, w, camera=False)
    check("never arrived", float(np.mean(grids["stills"][grids["stills"] != OUTSIDE] == NEVER)) > 0.99 and got["stills"]["neverShare"] > 0.99,
          f"never share {got['stills']['neverShare']}")

    # 9. THE FLOOR: an edit in the left third; outside it the landing is the opening lifted by 15 per channel (a real
    #    but small change, under MASK_TAU, that the clip follows), and one patch brightens by 60 and stays (water).
    #    Only the patch counts toward the floor; following the small change does not.
    edit_land = np.clip(opening + 15.0, 0, 255)
    edit_land[:, : w // 3] = landing[:, : w // 3]
    flicker = []
    for t in range(n):
        frame = (1 - t / (n - 1)) * opening + (t / (n - 1)) * edit_land
        if t >= 30:
            frame[: h // 2, w // 2:] = np.clip(opening[: h // 2, w // 2:] + 60.0, 0, 255)
        flicker.append(_noisy(rng, frame))
    got, grids = arrive(_film(flicker), o8, edit_land.astype(np.uint8), w, camera=False)
    floor = got["stills"]["floor"]["share"]
    outside_pixels = int((grids["stills"] == OUTSIDE).sum())
    patch = (h // 2) * (w - w // 2)
    check("false-arrival floor", floor is not None and abs(floor - patch / float(outside_pixels)) < 0.03 and got["stills"]["eventShare"] < 0.4,
          f"floor {floor} where the patch is {patch / float(max(1, outside_pixels)):.3f} of the outside")
    got, _ = arrive(_film(cut), o8, l8, w, camera=False)
    check("no floor without an outside", got["stills"]["floor"]["share"] is None, f"an event covering {got['stills']['eventShare']} of the frame read a floor of {got['stills']['floor']['share']}")

    # 10. THE CAMERA: a slow pan (the whole picture slides a pixel a frame) is refused; the held dissolve is not,
    #     and a cut is not a camera move.
    big = _texture(rng, h, w + n + 8, smooth=6)
    pan = [np.ascontiguousarray(big[:, t:t + w]).astype(np.uint8) for t in range(n)]
    got, _ = arrive(_film(pan), pan[0], pan[-1], w)
    moved = got["camera"]
    held, _ = arrive(_film(window), o8, l8, w)
    check("camera move refuses", moved["moved"] and moved["maxShiftPx"] > 0.5 * n, f"pan read {moved['maxShiftPx']} px ({moved['region']}), moved {moved['moved']}")
    check("held camera passes", not held["camera"]["moved"] and held["camera"]["cutFrames"] == [],
          f"held read {held['camera']['maxShiftPx']} px, scale {held['camera']['maxScaleChange']}, cuts {held['camera']['cutFrames']}")
    got, _ = arrive(_film(cut), o8, l8, w)
    check("a cut is not a camera move", not got["camera"]["moved"] and got["camera"]["cutFrames"] == [69],
          f"cut frames {got['camera']['cutFrames']}, moved {got['camera']['moved']}")

    # 11. The map's PNG is exact: every frame index, NEVER and OUTSIDE come back from the file.
    sample = np.array([[0, 1, 88, 255, 256, 1000], [4095, 20000, 60000, OUTSIDE, NEVER, 7]], dtype=np.uint16)
    check("16-bit png round trip", np.array_equal(read_png_grey(png16(sample)), sample), "the 16-bit PNG did not read back exactly")

    return {"ok": not failures, "checks": checks, "failures": failures}


# ------------------------------------------------------------------ main --

def _flag(argv, name, default=None):
    return argv[argv.index(name) + 1] if name in argv and argv.index(name) + 1 < len(argv) else default


def main():
    argv = sys.argv[1:]
    if "--selftest" in argv:
        result = selftest()
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["ok"] else 1)
    if not argv or argv[0] != "map" or len(argv) < 2:
        print(json.dumps({"ok": False, "error": "usage: arrival_map.py map <clip> --opening <still> --landing <still> --ffmpeg <bin> --out <dir> | --selftest"}))
        sys.exit(2)
    try:
        opening, landing, out_dir = _flag(argv, "--opening"), _flag(argv, "--landing"), _flag(argv, "--out")
        if not opening or not landing or not out_dir:
            raise ValueError("--opening, --landing and --out are required")
        result = measure(argv[1], opening, landing, _flag(argv, "--ffmpeg", "ffmpeg"), out_dir)
        print(json.dumps(result))
    except Exception as error:  # noqa: BLE001 - the caller wants the reason as JSON
        print(json.dumps({"ok": False, "error": str(error)}))
        sys.exit(1)


if __name__ == "__main__":
    main()
