#!/usr/bin/env python3
"""DOES THIS MASTER PLAY ITS PLAN? A cut's master measured against its own plan and takes, with a self-test.

    edit_master_agreement.py measure --samples plan-samples.json --master sequence.mp4
        [--fit rule|contain] [--canvas DIR] [--dump DIR [--dump-frames N,N]] [--out report.json]
      -> {"ok": true, "agrees": bool, "checks": {...}}

    edit_master_agreement.py --selftest [--case NAME] [--repo DIR] [--fixtures DIR]
      -> renders a small cut through the real master renderer, clean and with a defect planted in each other render;
         passes only when the clean master agrees and every defect fails the check that names it

`plan-samples.json` comes from `scripts/edit-plan-samples.mjs`: the master's own recorded plan
(`EditSequenceExport.plan`) read through the Program monitor's sampler, with each take resolved to its file. The takes
and the master are hashed against the plan's and the export's recorded SHA-256 before anything is measured.

## Why this exists

Nothing measured a real master against its plan and takes. The render tests compare the plan's sampler with ffmpeg on
64x64 solid colours, and `edit-sequence-render-equivalence` compares two ffmpeg graphs with each other. The one defect
that opening take 7's master turned up could not have been caught by comparing the master with the preview at all:
every Film master from the cut was pillarboxed, 7 black columns down each side, and the Program canvas drew the same
bars, so the two agreed. So this compares the master with the PLAN, rebuilt from the takes' own frames.

## What it checks

(a) PICTURES. For each checked output frame the expected picture is rebuilt from the takes' native frames, by index,
    fitted to each box, and composited with the plan's weights and opacities as premultiplied layers, each track over
    the ones below. The fit is the shared rule (`editPictureFit`, lib/projects/edit-sequence.ts: within 2% of the
    box's aspect a picture covers it, centre-cropped; any other shape is contained), or with `--fit contain` the
    geometry every master before 2026-11-23 was rendered with.
      `frames`: mean absolute difference and PSNR against the decoded master.
      `edges`: the outer 8 columns and rows. A master column black where the rebuilt picture has picture is a bar;
        picture where the rebuilt one is black is a fill.
      `positions`: the master frame must be closer to its own expected picture than to the frames' before and after
        it; a frame read one early or late is named with its offset.
    GEOMETRY IS NOT TIMING. Rebuilt with the rule, an older contained master is 0.74% smaller than the expected picture,
    and on take 7's detailed frames that misalignment outweighed a frame of motion: 69 of 144 frames read as early or
    late though not one was (rebuilt contained, all 144 were placed exactly; 2026-11-23). So `positions` and
    `dissolves` are judged in whichever geometry, rule or contained, explains each frame better, and the report counts
    which one did; `frames` and `edges` stay against the fit asked for.
(b) CUTS. `lib/qa/cut_times.py` finds the master's cuts; each must be a frame where the plan's pictures change, or fall
    inside a dissolve. A planned cut it does not find is listed as unseen, never failed: it cannot see a cut between
    two shots that look alike.
(c) DISSOLVES. On each dissolve frame the mix of the two takes is fitted by least squares on their two pictures and
    compared with the plan's weight, (f - (start - D)) / D.
(d) SOUND. Over every stretch where the same layers play at steady gains, each layer's gain is fitted jointly by least
    squares against its source at the plan's source time (left channels) and compared in dB. Where one layer plays
    alone, its lag is measured by cross-correlation over +-50 ms with `lib/qa/audio_match.py` (its alignment and its
    0.99 rule); the drift from the first measured layer to the last is reported. Where nothing plays, the master must
    be silent.
(e) CANVAS. `--canvas DIR` compares PNGs captured from the Program canvas, named `<frame>.png`, with the master's
    frames F-1, F and F+1 (difference, position) and checks their edges like (a)'s.

`--dump DIR` writes, for each frame that fails a picture check (at most 12) and each of `--dump-frames`, the master
frame, its rebuilt picture, an amplified difference and the top-left corner of both at four times the size, so the
frames the instrument calls good or bad can be opened.

## What it cannot see

Anything about whether the film is good: it says only whether the master plays the plan it recorded. Titles are not
rebuilt; a frame with a title is listed and left out of the picture checks. A dark edge (a night frame whose rebuilt
edge is black) says nothing about bars. A mono source is measured against its one channel, and the master upmixes it
at -3 dB a side (swresample's default centre mix), so its gain reads 3 dB under the plan.
"""

import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile

try:
    import numpy as np
except ImportError:  # pragma: no cover
    print(json.dumps({"ok": False, "error": "numpy is required; use the cockpit-audio-venv interpreter"}))
    sys.exit(1)

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
import audio_match  # noqa: E402
import cut_times  # noqa: E402

# The shared fit's rule: within this share of the box's aspect a picture covers its box.
COVER_ASPECT_TOLERANCE = 0.02
# MEASURED, not chosen (2026-11-23). Mean absolute difference over every channel, 0-255, over the frames checked:
#   take 7's master (x264 slower CRF 16 over CRF-12 takes) rebuilt in its own contained geometry: median 2.24, worst 3.03;
#   take 7's recorded sequence re-rendered with the shared fit (veryfast CRF 18): median 2.32, worst 3.56;
#   the self-test's clean fixture (veryfast CRF 18): median 1.53, worst 2.71.
# The worst frames are dense foliage, and their difference, opened, is uniform encoder grain. A wrong frame or take is
# tens; a master contained against the rule's picture read 9.5 median. This is the encoder's ceiling with a margin.
FRAME_MEAN_MAX = 4.0
# Expected pictures of neighbouring frames closer than this (mean squared difference) cannot place a frame: static.
DISTINCT_MSE = 4.0
EDGE_SPAN = 8
# A master column is black when no pixel in it is brighter than this (luma, 0-255) ...
EDGE_BLACK_MAX = 12.0
# ... and the rebuilt column has picture when its mean is at least this.
EDGE_PICTURE_MEAN = 16.0
DISSOLVE_WEIGHT_TOLERANCE = 0.05
# Below this mean squared difference between the two takes a dissolve frame's mix cannot be fitted.
DISSOLVE_MIN_CONTRAST = 100.0
GAIN_TOLERANCE_DB = 0.5
LAG_TOLERANCE_SECONDS = 0.001
MAX_LAG_SECONDS = 0.05
# A stretch whose sources are quieter than this is not fitted; a silent stretch must be quieter than SILENT_DBFS.
QUIET_DBFS = -45.0
SILENT_DBFS = -60.0
AUDIO_RATE = 48000
DUMP_LIMIT = 12
OTHER_FIT = {"rule": "contain", "contain": "rule"}
_FFMPEG = []


def ffmpeg_exe():
    """The cockpit's own ffmpeg (the venv's imageio-ffmpeg, as `resolveFfmpeg` finds it), else PATH."""
    if not _FFMPEG:
        try:
            import imageio_ffmpeg
            _FFMPEG.append(imageio_ffmpeg.get_ffmpeg_exe())
        except Exception:  # noqa: BLE001
            _FFMPEG.append(shutil.which("ffmpeg") or "ffmpeg")
    return _FFMPEG[0]


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def picture_size(path):
    """The first video stream's pixel size, as ffmpeg names it; (0, 0) when it names none."""
    done = subprocess.run([ffmpeg_exe(), "-hide_banner", "-nostdin", "-i", path], capture_output=True)
    for line in done.stderr.decode("utf-8", "replace").splitlines():
        if re.search(r"Stream #\d+:\d+.*: Video:", line):
            size = re.search(r"[,\s](\d{2,5})x(\d{2,5})[,\s]", line)
            if size:
                return int(size.group(1)), int(size.group(2))
    return 0, 0


def covers(size, box, fit):
    """The shared rule (`editPictureFit`): cover when the picture is within 2% of its box's aspect."""
    width, height = size
    if fit == "contain" or width <= 0 or height <= 0:
        return False
    aspect = box["width"] / box["height"]
    return abs(width / height - aspect) / aspect < COVER_ASPECT_TOLERANCE


def fit_chain(box, cover):
    w, h = box["width"], box["height"]
    if cover:
        return f"scale={w}:{h}:force_original_aspect_ratio=increase,crop={w}:{h}"
    return f"scale={w}:{h}:force_original_aspect_ratio=decrease,pad={w}:{h}:(ow-iw)/2:(oh-ih)/2:color=black@0"


def select_expr(frames):
    """`select` over runs of frame indices, so a long list stays a short expression."""
    runs = []
    for n in sorted(set(frames)):
        if runs and n == runs[-1][1] + 1:
            runs[-1][1] = n
        else:
            runs.append([n, n])
    return "+".join(f"between(n\\,{a}\\,{b})" for a, b in runs)


def read_exact(stream, size):
    chunks, remaining = [], size
    while remaining:
        chunk = stream.read(remaining)
        if not chunk:
            return None
        chunks.append(chunk)
        remaining -= len(chunk)
    return b"".join(chunks)


def decode_frames(path, frames, chain, width, height, pix_fmt, channels):
    """The named frames, by index in presentation order, after `chain`; yields (index, uint8 array)."""
    want = sorted(set(frames))
    if not want:
        return
    vf = f"select={select_expr(want)}" + (f",{chain}" if chain else "")
    proc = subprocess.Popen([ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-nostdin", "-threads", "4", "-i", path, "-map", "0:v:0",
                             "-vf", vf, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", pix_fmt, "-"],
                            stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    size = width * height * channels
    try:
        for index in want:
            data = read_exact(proc.stdout, size)
            if data is None:
                raise RuntimeError(f"{os.path.basename(path)} has no frame {index}: "
                                   + proc.stderr.read().decode("utf-8", "replace").strip()[-200:])
            yield index, np.frombuffer(data, dtype=np.uint8).reshape(height, width, channels)
    finally:
        proc.stdout.close()
        proc.kill()
        proc.wait()
        proc.stderr.close()


def decode_audio(path, audio_only, rate=AUDIO_RATE):
    """
    The left channel at `rate`, its sample index the source's own time: a take's sound by its timestamps, as the master's
    graph trims it, an audio-only source by counting its samples, as the graph restamps it.
    """
    head = "asetpts=N/SR/TB," if audio_only else ""
    done = subprocess.run([ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-nostdin", "-i", path, "-map", "0:a:0",
                           "-af", f"{head}aresample={rate}:first_pts=0,pan=mono|c0=c0", "-f", "f32le", "-acodec", "pcm_f32le", "-"],
                          capture_output=True)
    if done.returncode != 0:
        raise RuntimeError(done.stderr.decode("utf-8", "replace").strip()[-300:] or "ffmpeg could not decode the sound")
    return np.frombuffer(done.stdout, dtype=np.float32).astype(np.float64)


def write_png(path, picture):
    height, width = picture.shape[:2]
    data = np.clip(picture, 0, 255).astype(np.uint8).tobytes()
    subprocess.run([ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24",
                    "-s", f"{width}x{height}", "-i", "-", "-frames:v", "1", path], input=data, check=True, capture_output=True)


def luma(picture):
    return picture[..., 0] * 0.299 + picture[..., 1] * 0.587 + picture[..., 2] * 0.114


def mse(a, b):
    difference = a - b
    return float(np.mean(difference * difference))


class Pictures:
    """
    Each take's frames fitted to their box, in either geometry, decoded in runs of at most CHUNK_FRAMES of the frames
    the samples need and dropped once no checked frame needs them, so a 1080p film never holds more than a few runs.
    """

    CHUNK_FRAMES = 24

    def __init__(self, samples):
        self.samples, self.cache, self.sizes = samples, {}, {}
        self.need, self.last_use = {}, {}
        for row in samples["frames"]:
            for track in row["video"]:
                for layer in track["layers"]:
                    key = self.key(layer)
                    self.need.setdefault(key, set()).add(layer["sourceFrame"])
                    self.last_use[key] = max(self.last_use.get(key, -1), row["frame"])
        self.need = {key: sorted(frames) for key, frames in self.need.items()}

    @staticmethod
    def key(layer):
        box = layer["transform"]
        return layer["sourceId"], box["x"], box["y"], box["width"], box["height"]

    def size(self, source_id):
        if source_id not in self.sizes:
            self.sizes[source_id] = picture_size(self.samples["sources"][source_id]["path"])
        return self.sizes[source_id]

    def covers(self, layer, fit):
        return covers(self.size(layer["sourceId"]), layer["transform"], fit)

    def frame(self, layer, fit):
        key, wanted, cover = self.key(layer), layer["sourceFrame"], self.covers(layer, fit)
        held = self.cache.setdefault((key, cover), {})
        if wanted not in held:
            box = layer["transform"]
            chain = f"format=rgba,{fit_chain(box, cover)},format=rgba"
            path = self.samples["sources"][layer["sourceId"]]["path"]
            run = [n for n in self.need[key] if n >= wanted][:self.CHUNK_FRAMES]
            for old in [n for n in held if n < wanted - 2]:
                del held[old]
            held.update(decode_frames(path, run, chain, box["width"], box["height"], "rgba", 4))
        return held[wanted]

    def release(self, frame):
        """Drop every take no frame from `frame` on needs."""
        for entry in [entry for entry in self.cache if self.last_use[entry[0]] < frame]:
            del self.cache[entry]


def composite(row, pictures, width, height, fit, only=None):
    """The plan's picture at one frame: premultiplied layers summed per track, each track over the ones below."""
    out = np.zeros((height, width, 3), np.float32)
    for track in sorted(row["video"], key=lambda item: item["order"]):
        colour = np.zeros((height, width, 3), np.float32)
        alpha = np.zeros((height, width), np.float32)
        for layer in track["layers"]:
            if only is not None and layer["instanceId"] != only:
                continue
            box = layer["transform"]
            x0, y0 = max(0, box["x"]), max(0, box["y"])
            x1, y1 = min(width, box["x"] + box["width"]), min(height, box["y"] + box["height"])
            if x0 >= x1 or y0 >= y1:
                continue
            part = pictures.frame(layer, fit)[y0 - box["y"]:y1 - box["y"], x0 - box["x"]:x1 - box["x"]].astype(np.float32)
            factor = (1.0 if only is not None else layer["weight"]) * layer["opacity"]
            a = part[..., 3] / 255.0 * factor
            colour[y0:y1, x0:x1] += part[..., :3] * a[..., None]
            alpha[y0:y1, x0:x1] += a
        out = colour + out * (1.0 - np.clip(alpha, 0.0, 1.0))[..., None]
    return np.clip(out, 0.0, 255.0)


def geometries_differ(row, pictures):
    """Whether rule and contained rebuild this frame differently: some layer of it is one the rule covers."""
    return any(pictures.covers(layer, "rule") for track in row["video"] for layer in track["layers"])


def edge_runs(actual, expected):
    """Bars (black where the plan has picture) and fills (picture where it has none), from each edge inward."""
    got, want = luma(actual), luma(expected)
    result = {}
    for side, lines in (("left", lambda k: (got[:, k], want[:, k])), ("right", lambda k: (got[:, -1 - k], want[:, -1 - k])),
                        ("top", lambda k: (got[k, :], want[k, :])), ("bottom", lambda k: (got[-1 - k, :], want[-1 - k, :]))):
        bars = fills = 0
        for k in range(EDGE_SPAN):
            line, plan = lines(k)
            if line.max() <= EDGE_BLACK_MAX and plan.mean() >= EDGE_PICTURE_MEAN:
                bars += 1
            else:
                break
        for k in range(EDGE_SPAN):
            line, plan = lines(k)
            if plan.max() <= EDGE_BLACK_MAX and line.mean() >= EDGE_PICTURE_MEAN:
                fills += 1
            else:
                break
        result[side] = {"bars": bars, "fills": fills}
    return result


def barred(edges):
    return any(row["bars"] or row["fills"] for side, row in edges.items() if side in ("left", "right", "top", "bottom"))


def dump_frame(directory, frame, got, want, best, why):
    os.makedirs(directory, exist_ok=True)
    write_png(os.path.join(directory, f"{frame:05d}-master.png"), got)
    write_png(os.path.join(directory, f"{frame:05d}-expected.png"), want)
    write_png(os.path.join(directory, f"{frame:05d}-difference-x8.png"), np.abs(got - best) * 8)
    corner = lambda picture: np.repeat(np.repeat(picture[:90, :160], 4, axis=0), 4, axis=1)
    gap = np.full((360, 8, 3), 255.0, np.float32)
    write_png(os.path.join(directory, f"{frame:05d}-corner-master-expected-x4.png"), np.concatenate([corner(got), gap, corner(want)], axis=1))
    with open(os.path.join(directory, f"{frame:05d}.txt"), "w", encoding="utf-8") as handle:
        handle.write(why + "\n")


def check_pictures(samples, master_path, fit, dump=None, dump_frames=()):
    width, height = samples["width"], samples["height"]
    rows = {row["frame"]: row for row in samples["frames"]}
    checked = [frame for frame in samples["checked"] if frame in rows]
    pictures = Pictures(samples)
    cache = {}

    def expected(frame, geometry):
        if (frame, geometry) not in cache:
            cache[(frame, geometry)] = composite(rows[frame], pictures, width, height, geometry)
        return cache[(frame, geometry)]

    dissolve_at = {}
    for span in samples.get("dissolves", []):
        for frame in range(span["startFrame"], span["endFrame"]):
            dissolve_at[frame] = span
    frames, positions, edges, dissolves, titled = [], [], [], [], []
    geometry_count = {"rule": 0, "contain": 0}
    dumped = 0
    for frame, picture in decode_frames(master_path, checked, "", width, height, "rgb24", 3):
        for old in [entry for entry in cache if entry[0] < frame - 1]:
            del cache[old]
        pictures.release(frame - 1)
        if rows[frame]["titles"]:
            titled.append(frame)
            continue
        got = picture.astype(np.float32)
        want = expected(frame, fit)
        error = mse(got, want)
        # Timing is judged in the geometry that explains this frame; the fit asked for is judged by `frames` and `edges`.
        geometry = fit
        if geometries_differ(rows[frame], pictures) and mse(got, expected(frame, OTHER_FIT[fit])) < error:
            geometry = OTHER_FIT[fit]
        if rows[frame]["video"]:
            geometry_count[geometry] += 1
        base = expected(frame, geometry)
        mean = float(np.abs(got - want).mean())
        frames.append({"frame": frame, "mean": round(mean, 3), "psnr": round(10 * math.log10(255 * 255 / max(error, 1e-9)), 2)})
        scores = {0: mse(got, base)}
        for offset in (-1, 1):
            near = frame + offset
            if near in rows and not rows[near]["titles"] and mse(expected(near, geometry), base) > DISTINCT_MSE:
                scores[offset] = mse(got, expected(near, geometry))
        best = min(scores, key=scores.get)
        positions.append({"frame": frame, "offset": best, "placed": len(scores) > 1, "geometry": geometry,
                          "mse": {str(k): round(v, 2) for k, v in scores.items()}})
        edge = edge_runs(got, want)
        edges.append({"frame": frame, **edge})
        if frame in dissolve_at:
            dissolves.append(fit_dissolve(rows[frame], got, pictures, width, height, frame, dissolve_at[frame], geometry))
        reasons = [why for why, failed in (("frame difference", mean > FRAME_MEAN_MAX), (f"position {best:+d}", best != 0),
                                           ("edges", barred(edge))) if failed]
        if dump and (frame in dump_frames or (reasons and dumped < DUMP_LIMIT)):
            dumped += frame not in dump_frames
            dump_frame(dump, frame, got, want, base, json.dumps({"frame": frame, "fit": fit, "geometry": geometry, "mean": round(mean, 3),
                                                                 "position": best, "edges": edge, "failed": reasons}))
    return frames, positions, edges, dissolves, titled, geometry_count


def fit_dissolve(row, got, pictures, width, height, frame, span, geometry):
    tracks = [track for track in row["video"] if track["layers"]]
    if len(tracks) != 1 or len(tracks[0]["layers"]) != 2:
        return {"frame": frame, "fitted": None, "why": "not one track of two layers"}
    outgoing, incoming = tracks[0]["layers"]
    if incoming["instanceId"] != span["incoming"]:
        outgoing, incoming = incoming, outgoing
    a = composite(row, pictures, width, height, geometry, only=outgoing["instanceId"])
    b = composite(row, pictures, width, height, geometry, only=incoming["instanceId"])
    d = b - a
    contrast = float(np.mean(d * d))
    if contrast < DISSOLVE_MIN_CONTRAST:
        return {"frame": frame, "fitted": None, "why": f"the two takes differ too little ({contrast:.1f})"}
    weight = float(np.sum((got - a) * d) / np.sum(d * d))
    plan = (frame - span["startFrame"]) / (span["endFrame"] - span["startFrame"])
    return {"frame": frame, "planned": round(plan, 4), "fitted": round(weight, 4), "error": round(weight - plan, 4)}


def check_canvas(samples, master_path, canvas_dir, fit="rule"):
    """
    PNGs captured from the Program canvas, `<frame>.png`, against the master: the difference, which of the master's
    frames F-1, F, F+1 each is closest to, and its edges against the plan's picture, as the master's are checked.
    """
    width, height = samples["width"], samples["height"]
    rows = {row["frame"]: row for row in samples["frames"]}
    pictures = Pictures(samples)
    named = sorted(int(name[:-4]) for name in os.listdir(canvas_dir) if re.fullmatch(r"\d+\.png", name))
    results = []
    for frame in named:
        if frame not in rows:
            results.append({"frame": frame, "ok": False, "why": "the samples do not plan this frame"})
            continue
        done = subprocess.run([ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-nostdin", "-i", os.path.join(canvas_dir, f"{frame}.png"),
                               "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True)
        if len(done.stdout) != width * height * 3:
            results.append({"frame": frame, "ok": False, "why": f"the capture is not {width}x{height}"})
            continue
        canvas = np.frombuffer(done.stdout, dtype=np.uint8).reshape(height, width, 3).astype(np.float32)
        near = {index: picture.astype(np.float32) for index, picture in
                decode_frames(master_path, [n for n in (frame - 1, frame, frame + 1) if 0 <= n < samples["durationFrames"]], "", width, height, "rgb24", 3)}
        scores = {0: mse(canvas, near[frame])}
        for offset in (-1, 1):
            if frame + offset in near and mse(near[frame + offset], near[frame]) > DISTINCT_MSE:
                scores[offset] = mse(canvas, near[frame + offset])
        best = min(scores, key=scores.get)
        mean = float(np.abs(canvas - near[frame]).mean())
        edges = edge_runs(canvas, composite(rows[frame], pictures, width, height, fit))
        results.append({"frame": frame, "mean": round(mean, 3), "offset": best, "edges": edges,
                        "ok": mean <= FRAME_MEAN_MAX and best == 0 and not barred(edges)})
    return {"ok": bool(results) and all(row["ok"] for row in results), "compared": len(results), "frames": results}


def dbfs(values):
    rms = float(np.sqrt(np.mean(values * values))) if values.size else 0.0
    return -200.0 if rms <= 0 else 20 * math.log10(rms)


def check_sound(samples, master_path):
    fps = samples["fps"]
    master = decode_audio(master_path, False)
    heard_slow = decode_audio(master_path, False, audio_match.SAMPLE_RATE)
    decoded = {}

    def source(source_id, rate=AUDIO_RATE):
        if (source_id, rate) not in decoded:
            row = samples["sources"][source_id]
            decoded[(source_id, rate)] = decode_audio(row["path"], row["kind"] == "audio", rate)
        return decoded[(source_id, rate)]

    gains, lags = [], []
    for window in samples.get("windows", []):
        start = int(round(window["startFrame"] * AUDIO_RATE / fps))
        count = int(round((window["endFrame"] - window["startFrame"]) * AUDIO_RATE / fps))
        heard = master[start:start + count]
        columns, rows = [], []
        for layer in window["layers"]:
            data = source(layer["sourceId"])
            at = int(round(layer["sourceSeconds"] * AUDIO_RATE))
            piece = data[at:at + count]
            if piece.size < count:
                piece = np.concatenate([piece, np.zeros(count - piece.size)])
            columns.append(piece)
            rows.append(layer)
        if heard.size < count or not columns:
            continue
        if max(dbfs(column) for column in columns) < QUIET_DBFS:
            gains.append({"startFrame": window["startFrame"], "quiet": True})
            continue
        matrix = np.stack(columns, axis=1)
        fitted, *_ = np.linalg.lstsq(matrix, heard, rcond=None)
        residual = heard - matrix @ fitted
        for layer, value, column in zip(rows, fitted, columns):
            if dbfs(column) < QUIET_DBFS or layer["gain"] <= 0:
                continue
            error_db = 20 * math.log10(max(abs(value), 1e-9) / layer["gain"]) if value > 0 else -200.0
            gains.append({"startFrame": window["startFrame"], "instanceId": layer["instanceId"], "trackId": layer["trackId"],
                          "planned": round(layer["gain"], 5), "fitted": round(float(value), 5), "errorDb": round(error_db, 3),
                          "residualDbfs": round(dbfs(residual), 1)})
        # audio_match needs half a second of overlap at every lag it scores.
        if len(rows) == 1 and dbfs(columns[0]) >= QUIET_DBFS and count / AUDIO_RATE >= 0.5 + 2 * MAX_LAG_SECONDS:
            lags.append(measure_lag(heard_slow, source(rows[0]["sourceId"], audio_match.SAMPLE_RATE), rows[0], window, fps))
    silences = []
    for span in samples.get("silences", []):
        start = int(round(span["startFrame"] * AUDIO_RATE / fps))
        end = int(round(span["endFrame"] * AUDIO_RATE / fps))
        silences.append({"startFrame": span["startFrame"], "endFrame": span["endFrame"], "dbfs": round(dbfs(master[start:end]), 1)})
    return gains, lags, silences


def measure_lag(heard, data, layer, window, fps):
    """The master's lag against the source at the plan's time, positive when the master is late (audio_match, 22050 Hz)."""
    rate = audio_match.SAMPLE_RATE
    start = int(round(window["startFrame"] * rate / fps))
    count = int(round((window["endFrame"] - window["startFrame"]) * rate / fps))
    at = int(round(layer["sourceSeconds"] * rate))
    correlation, lag, _ = audio_match.compare(heard[start:start + count], data[at:at + count], MAX_LAG_SECONDS)
    return {"startFrame": window["startFrame"], "instanceId": layer["instanceId"], "trackId": layer["trackId"],
            "lagMs": round(lag * 1000, 3), "correlation": round(correlation, 5), "verdict": audio_match.verdict(correlation, lag)}


def check_cuts(samples, master_path):
    found = cut_times.detect(master_path)["cutFrames"]
    spans = samples.get("dissolves", [])
    planned = set(samples.get("boundaries", []))
    inside = lambda frame: any(span["startFrame"] <= frame <= span["endFrame"] for span in spans)
    hard = sorted(frame for frame in planned if not inside(frame))
    off = [frame for frame in found if frame not in planned and not inside(frame)]
    return {"found": found, "planned": hard, "unseen": [frame for frame in hard if frame not in found], "offPlan": off}


def measure(samples_path, master_path, fit="rule", canvas_dir=None, dump=None, dump_frames=()):
    with open(samples_path, "r", encoding="utf-8") as handle:
        samples = json.load(handle)
    missing = [source_id for source_id, row in samples["sources"].items() if not os.path.exists(row["path"])]
    mismatched = [source_id for source_id, row in samples["sources"].items()
                  if source_id not in missing and sha256_file(row["path"]) != row["sha256"]]
    if mismatched or missing:
        return {"ok": False, "error": "the takes are not the plan's exact bytes", "mismatched": mismatched, "missing": missing}
    if samples.get("exportSha256") and sha256_file(master_path) != samples["exportSha256"]:
        return {"ok": False, "error": "the master is not the export's recorded bytes"}
    frames, positions, edges, dissolves, titled, geometry = check_pictures(samples, master_path, fit, dump, set(dump_frames))
    cuts = check_cuts(samples, master_path)
    gains, lags, silences = check_sound(samples, master_path)
    far = [row for row in frames if row["mean"] > FRAME_MEAN_MAX]
    misplaced = [row for row in positions if row["offset"] != 0]
    edged = [row for row in edges if barred(row)]
    fitted = [row for row in dissolves if row.get("fitted") is not None]
    wrong_mix = [row for row in fitted if abs(row["error"]) > DISSOLVE_WEIGHT_TOLERANCE]
    measured = [row for row in gains if "errorDb" in row]
    wrong_gain = [row for row in measured if abs(row["errorDb"]) > GAIN_TOLERANCE_DB]
    late = [row for row in lags if abs(row["lagMs"]) > LAG_TOLERANCE_SECONDS * 1000 or row["verdict"] != "match"]
    loud = [row for row in silences if row["dbfs"] > SILENT_DBFS]
    widest = {side: max((row[side]["bars"] for row in edges), default=0) for side in ("left", "right", "top", "bottom")}
    checks = {
        "frames": {"ok": not far, "checked": len(frames), "worstMean": max((row["mean"] for row in frames), default=None),
                   "medianMean": float(np.median([row["mean"] for row in frames])) if frames else None,
                   "minPsnr": min((row["psnr"] for row in frames), default=None), "overCount": len(far), "over": far[:12]},
        "positions": {"ok": not misplaced, "placed": sum(1 for row in positions if row["placed"]),
                      "static": sum(1 for row in positions if not row["placed"]), "geometry": geometry,
                      "misplacedCount": len(misplaced), "misplaced": misplaced[:12]},
        "edges": {"ok": not edged, "framesWithBars": len(edged), "widestBars": widest, "examples": edged[:4]},
        "cuts": {"ok": not cuts["offPlan"], **cuts},
        "dissolves": {"ok": not wrong_mix, "fitted": len(fitted), "unfitted": len(dissolves) - len(fitted),
                      "worstError": max((abs(row["error"]) for row in fitted), default=None), "wrong": wrong_mix[:12]},
        "audio gain": {"ok": not wrong_gain, "measured": len(measured), "quiet": sum(1 for row in gains if row.get("quiet")),
                       "worstDb": max((abs(row["errorDb"]) for row in measured), default=None), "wrong": wrong_gain[:12]},
        "audio lag": {"ok": not late, "measured": len(lags), "lags": lags[:50],
                      "driftMs": round(lags[-1]["lagMs"] - lags[0]["lagMs"], 3) if len(lags) > 1 else None, "late": late[:12]},
        "silence": {"ok": not loud, "spans": silences},
    }
    if canvas_dir:
        checks["canvas"] = check_canvas(samples, master_path, canvas_dir, fit)
    return {"ok": True, "master": master_path, "fit": fit, "titledFrames": titled,
            "agrees": all(row["ok"] for row in checks.values()), "checks": checks,
            "thresholds": {"frameMeanMax": FRAME_MEAN_MAX, "dissolveWeight": DISSOLVE_WEIGHT_TOLERANCE, "gainDb": GAIN_TOLERANCE_DB,
                           "lagMs": LAG_TOLERANCE_SECONDS * 1000, "silentDbfs": SILENT_DBFS}}


# ----------------------------------------------------------------- selftest --

def repo_root(argv):
    if "--repo" in argv:
        return os.path.abspath(argv[argv.index("--repo") + 1])
    return os.path.abspath(os.path.join(HERE, "..", ".."))


def render_fixtures(repo, work):
    manifest = os.path.join(work, "manifest.json")
    if os.path.exists(manifest):
        with open(manifest, "r", encoding="utf-8") as handle:
            return json.load(handle)
    node = os.environ.get("ZB_NODE") or shutil.which("node") or "node"
    done = subprocess.run([node, "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
                           "--conditions", "react-server", "--import", "./scripts/register-path-aliases.mjs",
                           "scripts/edit-master-agreement-fixtures.mjs", work], cwd=repo, capture_output=True, timeout=900)
    if done.returncode != 0:
        raise RuntimeError("the fixture renders failed: " + (done.stderr or done.stdout).decode("utf-8", "replace").strip()[-600:])
    with open(manifest, "r", encoding="utf-8") as handle:
        return json.load(handle)


def write_canvas(master, frames, directory, shift=0):
    os.makedirs(directory, exist_ok=True)
    for frame in frames:
        subprocess.run([ffmpeg_exe(), "-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", master,
                        "-vf", f"select=eq(n\\,{frame + shift})", "-fps_mode", "passthrough", "-frames:v", "1",
                        os.path.join(directory, f"{frame}.png")], check=True, capture_output=True)


CASES = ("clean", "in off by one", "contain not cover", "cut one frame late", "audio 10 ms late", "gain -3 dB", "dissolve weight", "canvas")


def selftest(argv):
    """
    Every case below, or only `--case NAME`. A case's failures start with its name. `--fixtures DIR` keeps the rendered
    fixtures there (and reuses them when DIR already has them); without it they are rendered into a temporary folder.
    """
    failures, checks = [], 0
    repo = repo_root(argv)
    given = argv[argv.index("--fixtures") + 1] if "--fixtures" in argv else None
    only = argv[argv.index("--case") + 1] if "--case" in argv else None
    if only is not None and only not in CASES:
        return {"ok": False, "checks": 0, "failures": [f"no case named {only}"]}
    work = given or tempfile.mkdtemp(prefix="edit-master-agreement-")
    os.makedirs(work, exist_ok=True)
    try:
        manifest = render_fixtures(repo, work)
    except Exception as error:  # noqa: BLE001
        return {"ok": False, "checks": 1, "failures": [f"fixtures: {error}"]}
    samples, masters = manifest["samples"], manifest["masters"]
    with open(samples, "r", encoding="utf-8") as handle:
        plan = json.load(handle)
    reports = {}

    def report(name, fit="rule"):
        if (name, fit) not in reports:
            reports[(name, fit)] = measure(samples, masters[name], fit=fit)
        return reports[(name, fit)]["checks"]

    def expect(case, condition, detail):
        nonlocal checks
        checks += 1
        if not condition:
            failures.append(f"{case}: {detail}")

    def clean():
        rows = report("clean")
        for name, row in rows.items():
            expect("clean", row["ok"], f"the clean master fails '{name}': {json.dumps(row)[:400]}")
        expect("clean", rows["positions"]["placed"] >= 80, f"only {rows['positions']['placed']} frames could be placed")
        expect("clean", rows["positions"]["geometry"]["rule"] >= 80, f"the clean master is not read in the rule's geometry: {rows['positions']['geometry']}")
        expect("clean", rows["dissolves"]["fitted"] >= 6, f"only {rows['dissolves']['fitted']} dissolve frames were fitted")
        expect("clean", rows["cuts"]["planned"] and not rows["cuts"]["unseen"], f"a planned cut was not seen: {json.dumps(rows['cuts'])}")
        expect("clean", rows["audio lag"]["measured"] >= 2, "fewer than two sounds had their lag measured")
        expect("clean", rows["audio gain"]["measured"] >= 6, f"only {rows['audio gain']['measured']} gains were fitted")
        expect("clean", rows["silence"]["spans"], "no silent stretch was measured")

    def off_by_one():
        rows = report("in off by one")["positions"]
        expect("in off by one", not rows["ok"] and rows["misplacedCount"] >= 20 and all(row["offset"] == 1 for row in rows["misplaced"]),
               f"a take read one frame late was not placed one frame late: {json.dumps(rows)[:300]}")

    def contain():
        rows = report("contain not cover")
        expect("contain not cover", not rows["edges"]["ok"] and rows["edges"]["widestBars"]["left"] >= 1 and rows["edges"]["widestBars"]["right"] >= 1,
               f"contained takes' bars were not found: {json.dumps(rows['edges'])[:300]}")
        expect("contain not cover", rows["positions"]["ok"] and rows["positions"]["geometry"]["contain"] >= 80,
               f"a contained master was not read as contained and in time: {json.dumps(rows['positions'])[:300]}")
        old = report("contain not cover", fit="contain")
        expect("contain not cover", old["edges"]["ok"] and old["frames"]["ok"] and old["positions"]["ok"],
               f"rebuilt with the older fit, the contained master does not agree: {json.dumps(old['frames'])[:300]}")

    def cut_late():
        rows = report("cut one frame late")["cuts"]
        expect("cut one frame late", not rows["ok"] and 31 in rows["offPlan"], f"a cut one frame late was not off plan: {json.dumps(rows)}")

    def audio_late():
        rows = report("audio 10 ms late")["audio lag"]
        music = [row for row in rows["lags"] if row["instanceId"] == "music-alone"]
        expect("audio 10 ms late", not rows["ok"] and music and abs(music[0]["lagMs"] - 10.0) <= 0.5,
               f"sound 10 ms late was not measured 10 ms late: {json.dumps(rows)[:400]}")

    def quieter():
        rows = report("gain -3 dB")["audio gain"]
        a1 = [row for row in rows["wrong"] if row["trackId"] == "a1"]
        expect("gain -3 dB", not rows["ok"] and a1 and all(abs(row["errorDb"] + 3.0) <= 0.3 for row in a1),
               f"A1 at -3 dB was not fitted at -3 dB: {json.dumps(rows)[:400]}")

    def dissolve():
        rows = report("dissolve weight")["dissolves"]
        expect("dissolve weight", not rows["ok"] and (rows["worstError"] or 0) >= 0.2, f"a 12-frame dissolve read as the planned 8: {json.dumps(rows)[:300]}")

    def canvas():
        # The clean master's own frames agree; the contained master's frames show bars; a canvas a frame behind (each
        # PNG the master's next frame) is placed one late.
        picked = [10, 40, 75]
        write_canvas(masters["clean"], picked, os.path.join(work, "canvas-same"))
        write_canvas(masters["contain not cover"], picked, os.path.join(work, "canvas-contain"))
        write_canvas(masters["clean"], picked, os.path.join(work, "canvas-behind"), shift=1)
        same = check_canvas(plan, masters["clean"], os.path.join(work, "canvas-same"))
        expect("canvas", same["ok"] and same["compared"] == 3, f"the master's own frames did not agree as a canvas: {json.dumps(same)[:300]}")
        bars = check_canvas(plan, masters["clean"], os.path.join(work, "canvas-contain"))
        expect("canvas", not bars["ok"] and all(any(row["edges"][side]["bars"] for side in ("left", "right")) for row in bars["frames"]),
               f"a canvas with bars was not flagged at its edges: {json.dumps(bars)[:300]}")
        behind = check_canvas(plan, masters["clean"], os.path.join(work, "canvas-behind"))
        expect("canvas", not behind["ok"] and all(row["offset"] == 1 for row in behind["frames"]),
               f"a canvas one frame behind was not placed one frame late: {json.dumps(behind)[:300]}")

    run = {"clean": clean, "in off by one": off_by_one, "contain not cover": contain, "cut one frame late": cut_late,
           "audio 10 ms late": audio_late, "gain -3 dB": quieter, "dissolve weight": dissolve, "canvas": canvas}
    for name in CASES:
        if only is None or name == only:
            try:
                run[name]()
            except Exception as error:  # noqa: BLE001
                failures.append(f"{name}: raised {type(error).__name__}: {error}")
    summary = {}
    if ("clean", "rule") in reports:
        summary = {name: {key: value for key, value in row.items() if key in ("ok", "worstMean", "medianMean", "minPsnr", "worstError", "worstDb",
                                                                              "driftMs", "placed", "geometry")}
                   for name, row in reports[("clean", "rule")]["checks"].items()}
    if not given:
        shutil.rmtree(work, ignore_errors=True)
    return {"ok": not failures, "checks": checks, "failures": failures, "clean": summary}


def main():
    argv = sys.argv[1:]
    if "--selftest" in argv:
        result = selftest(argv)
        print(json.dumps(result, indent=2))
        sys.exit(0 if result["ok"] else 1)
    if not argv or argv[0] != "measure" or "--samples" not in argv or "--master" not in argv:
        print(json.dumps({"ok": False, "error": "usage: edit_master_agreement.py measure --samples S --master M [--fit rule|contain] "
                                                "[--canvas DIR] [--dump DIR [--dump-frames N,N]] [--out R]"}))
        sys.exit(2)

    def option(name, default=None):
        return argv[argv.index(name) + 1] if name in argv else default

    fit = option("--fit", "rule")
    if fit not in OTHER_FIT:
        print(json.dumps({"ok": False, "error": "--fit is rule or contain"}))
        sys.exit(2)
    dump_frames = [int(value) for value in option("--dump-frames", "").split(",") if value.strip()]
    try:
        result = measure(option("--samples"), option("--master"), fit=fit, canvas_dir=option("--canvas"), dump=option("--dump"), dump_frames=dump_frames)
    except Exception as error:  # noqa: BLE001
        result = {"ok": False, "error": f"{type(error).__name__}: {error}"}
    text = json.dumps(result, indent=1)
    if option("--out"):
        with open(option("--out"), "x", encoding="utf-8") as handle:
            handle.write(text + "\n")
        print(json.dumps({"ok": result.get("ok"), "agrees": result.get("agrees"), "out": option("--out")}))
    else:
        print(text)
    sys.exit(0 if result.get("ok") else 1)


if __name__ == "__main__":
    main()
