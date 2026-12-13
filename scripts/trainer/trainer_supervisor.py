#!/usr/bin/env python3
"""The Cockpit's trainer supervisor (issue #181, Phase 2).

ONE training attempt: start the trainer as a child, watch it, stop it, and say
what happened, in files inside its run folder that the Cockpit reads. Stdlib
only (the system python3). It never imports a trainer, because importing
ai-toolkit's model registry initialises CUDA.

The Cockpit starts this program and nothing else starts a trainer
(lib/training/trainer-process-server.ts is the one owner, and
scripts/scan-comfy-submitters.mjs fails any other trainer spawn). On the DGX
Spark it runs in a `systemd-run --user --scope` of its own, the planner's
precedent (docs/RIG_DGX_SPARK.md), so a deploy or a Next restart, which stops
zb-studio-next.service's whole cgroup, cannot kill it; the Cockpit's worker
re-attaches to it by pid after Next comes back.

Ported from the Phase 1b smoke runner (~/work/zb-studio/trainers/smoke-ladder/
smoke_runner.py on the Spark, which measured G0 on 2026-09-28): its ai-toolkit
log parser (tqdm bars, \\r-split, a complete bar stamped when it is written),
its 1 Hz memory sampler, its MemAvailable watchdog (SIGKILL to the trainer's
process group below the floor, 8 GiB by default), oom_score_adj 1000 on the
trainer, SIGINT then SIGTERM then SIGKILL by recorded process group, the
group reaped after every exit, and the DONE line on every exit path.

    trainer_supervisor.py --run-dir DIR

Reads  DIR/supervisor-spec.json   what to run and how (written by the Cockpit)
       DIR/stop-request.json      {"mode": "checkpoint" | "now"} (written by the Cockpit)
Writes DIR/supervisor.pid          {"pid", "startTicks", "launchId", ...} first
       DIR/trainer.json            the trainer's pid, process group and start ticks
       DIR/train.log               the trainer's output, each line stamped [seconds]
       DIR/memory.jsonl            1 Hz: MemTotal, MemAvailable, SwapFree, the group's RSS
       DIR/series.jsonl            one line per training step: its loss and lr, from the bar's postfix
       DIR/events.jsonl            what the trainer is doing: loading, caching, saving, previews, stops
       DIR/nvsmi.jsonl             1 Hz: nvidia-smi's used memory summed over the trainer's group
       DIR/samples.jsonl           every preview ai-toolkit's sampler wrote, hashed as it landed
       DIR/progress.json           step N of M, s/step, checkpoints, activity, memory (atomic)
       DIR/result.json             the attempt's outcome and every checkpoint inspected (atomic)
       DIR/DONE                    "TRAINER DONE status=<outcome> launch=<id>", on every exit path

The five .jsonl files are APPEND-ONLY across launches (a resume adds to them)
and every line carries its launchId; `t` is seconds since THIS supervisor
started, `at` the wall clock (UTC, milliseconds).

THE LOSS AND THE PREVIEWS ARE THE TRAINER'S OWN. The loss and lr are the
numbers ai-toolkit prints in its progress bar's postfix ("lr: 1.0e-04 loss:
4.263e-01", 4 significant figures, BaseSDTrainProcess.py:2688-2698), taken
from the line on which the bar's count advances: ai-toolkit prints each step
twice, the new loss at the old count and then the new count with the same
loss (the G0 x121 log: "27/30 ... 3.433e-01" then "28/30 ... 3.433e-01", so
step 28's loss is 0.3433). The previews are the files ai-toolkit's own
sampler writes (BaseSDTrainProcess.sample -> GenerateImageConfig.
save_image_atomic: written in samples/.tmp/ and renamed into samples/ as
"<ms>__<step:09d>_<i>.<ext>", i the index into the config's sample list); the
supervisor only notices them, waits for two equal sizes, and hashes them.
Nothing here computes a loss or draws a picture.

A STOP AT THE NEXT CHECKPOINT KEEPS THAT CHECKPOINT'S PREVIEWS. ai-toolkit
saves at a step and THEN samples it (BaseSDTrainProcess.py:2711, :2727), so
a SIGINT sent as soon as the optimizer is saved would kill the previews of
the very checkpoint the artist stopped at. When the spec names previews and
the checkpoint's step is a preview step, the SIGINT waits for every cell of
that step, or the sampler's own "Generating Samples" bar to finish, up to
max(20 min, 3 x the last measured preview point).

Outcomes: completed, stopped-at-checkpoint, stopped, watchdog-memory, oom,
killed, error, supervisor-signalled, spawn-failed.
"""
from __future__ import annotations

import argparse
import ctypes
import datetime
import hashlib
import json
import os
import re
import signal
import statistics
import struct
import subprocess
import sys
import threading
import time
import traceback

GIB = 1024 ** 3
SPEC_VERSION = 1
OOM_MARKERS = (
    "CUDA out of memory", "OutOfMemoryError", "OOM during training step",
    "CUBLAS_STATUS_ALLOC_FAILED", "cudaErrorMemoryAllocation", "std::bad_alloc",
    "Cannot allocate memory", "out of memory",
)
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
PR_SET_PDEATHSIG = 1


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%S%z")


def now_utc_ms() -> str:
    """The wall clock for the append-only series: UTC, milliseconds, a Z (Date.parse reads it)."""
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Jsonl:
    """An append-only JSON-lines file: one compact line per row, flushed as written."""

    def __init__(self, path: str):
        self.path = path
        self.lock = threading.Lock()
        self.f = open(path, "a")

    def write(self, row: dict) -> None:
        with self.lock:
            self.write_unlocked(row)

    def write_unlocked(self, row: dict) -> None:
        """For a caller already holding `lock` (a row whose sequence number is assigned under it)."""
        try:
            self.f.write(json.dumps(row, separators=(",", ":"), default=str) + "\n")
            self.f.flush()
        except (OSError, ValueError):
            pass

    def close(self) -> None:
        with self.lock:
            try:
                self.f.close()
            except OSError:
                pass


def read_jsonl(path: str) -> list:
    """Every whole line of an append-only file (a torn last line is a writer mid-write, skipped)."""
    out = []
    try:
        with open(path) as f:
            for line in f:
                if not line.endswith("\n"):
                    break
                try:
                    out.append(json.loads(line))
                except ValueError:
                    pass
    except OSError:
        pass
    return out


def image_size(path: str):
    """(width, height) from a PNG, JPEG or WebP header; (None, None) for anything else."""
    try:
        with open(path, "rb") as f:
            head = f.read(64)
            if head[:8] == b"\x89PNG\r\n\x1a\n" and head[12:16] == b"IHDR":
                return struct.unpack(">II", head[16:24])
            if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
                chunk = head[12:16]
                if chunk == b"VP8X":
                    return 1 + int.from_bytes(head[24:27], "little"), 1 + int.from_bytes(head[27:30], "little")
                if chunk == b"VP8 ":
                    w, h = struct.unpack("<HH", head[26:30])
                    return w & 0x3FFF, h & 0x3FFF
                if chunk == b"VP8L":
                    bits = int.from_bytes(head[21:25], "little")
                    return (bits & 0x3FFF) + 1, ((bits >> 14) & 0x3FFF) + 1
            if head[:2] == b"\xff\xd8":
                f.seek(2)
                while True:
                    b = f.read(1)
                    while b and b != b"\xff":
                        b = f.read(1)
                    while b == b"\xff":
                        b = f.read(1)
                    if not b:
                        return None, None
                    marker = b[0]
                    if marker == 0x01 or 0xD0 <= marker <= 0xD8:
                        continue
                    seglen = struct.unpack(">H", f.read(2))[0]
                    if marker in (0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF):
                        h, w = struct.unpack(">HH", f.read(5)[1:5])
                        return w, h
                    f.seek(seglen - 2, 1)
    except (OSError, struct.error, ValueError):
        pass
    return None, None


def atomic_write(path: str, text: str) -> None:
    tmp = f"{path}.tmp.{os.getpid()}.{threading.get_ident()}"
    with open(tmp, "w") as f:
        f.write(text)
    os.replace(tmp, path)


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 22), b""):
            h.update(b)
    return h.hexdigest()


def start_ticks(pid: int, proc_root: str = "/proc"):
    """Field 22 of /proc/<pid>/stat: the process start time in clock ticks. A pid is
    only the same process while this matches, so a recycled pid is never mistaken
    for the trainer."""
    try:
        with open(os.path.join(proc_root, str(pid), "stat")) as f:
            s = f.read()
        return int(s[s.rindex(")") + 2:].split()[19])
    except (OSError, ValueError, IndexError):
        return None


# ---------------------------------------------------------------- system reads
class System:
    def __init__(self, meminfo_path: str, proc_root: str):
        self.meminfo_path = meminfo_path
        self.proc_root = proc_root

    def meminfo(self) -> dict:
        out = {}
        with open(self.meminfo_path) as f:
            for line in f:
                k, _, v = line.partition(":")
                parts = v.split()
                if parts:
                    try:
                        out[k.strip()] = int(parts[0]) * 1024  # kB -> bytes
                    except ValueError:
                        pass
        return out

    def pgrp(self, pid: int):
        try:
            with open(os.path.join(self.proc_root, str(pid), "stat")) as f:
                s = f.read()
            return int(s[s.rindex(")") + 2:].split()[2])
        except (OSError, ValueError, IndexError):
            return None

    def rss(self, pid: int) -> int:
        try:
            with open(os.path.join(self.proc_root, str(pid), "status")) as f:
                for line in f:
                    if line.startswith("VmRSS:"):
                        return int(line.split()[1]) * 1024
        except (OSError, ValueError):
            pass
        return 0

    def group_pids(self, pgid: int):
        out = []
        for d in os.listdir(self.proc_root):
            if d.isdigit() and self.pgrp(int(d)) == pgid:
                out.append(int(d))
        return out


# ---------------------------------------------------------------- log parser
class NullSink:
    """Where a parser's steps and events go when nobody records them (a parse in a test)."""

    def step(self, t, n, loss, lr, dt, covers):
        pass

    def event(self, t, kind, step=None, detail=None):
        pass


class AitkParser:
    """ai-toolkit's output, as printed by its REAL ToolkitProgressBar (tqdm) and
    print_acc lines (ai-toolkit ecee894, BaseSDTrainProcess.py). Ported from the
    smoke runner, whose stub harness checked it against the real formatter."""

    # tqdm: "{desc}: {pct}%|{bar}| {n}/{total} [{elapsed}<{remaining}, {rate}{postfix}]"
    BAR = re.compile(r"(?P<desc>[^\r\n]*?):\s+(?P<pct>\d+)%\|[^|]*\|\s*(?P<n>\d+)/(?P<total>\d+)\s*"
                     r"\[(?P<el>[^<\]]*)<(?P<rem>[^,\]]*)(?:,\s*(?P<rate>[\d.]+|\?)(?P<unit>s/it|it/s))?(?P<post>[^\]]*)")
    # The postfix ai-toolkit sets on every step: f"lr: {lr:.1e}" + f" {key}: {value:.3e}" per loss (BaseSDTrainProcess.py:2694-2698).
    POSTFIX = re.compile(r"([A-Za-z_][\w/.]*):\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)")
    # ai-toolkit's own sampler bar (toolkit/models/base_model.py:522) and its latent cache bar.
    SAMPLES_DESC = "Generating Samples"
    CACHE_LATENTS_DESC = "Caching latents to disk"
    LOAD = ("Loading LTX-2.5 model", "Loading transformer from", "pre-quantized ConvRot layers",
            "Loading connectors", "Loading text encoder", "Loading VAEs", "Making pipe",
            "Preparing Model", "Caching latents", "create LoRA for U-Net", "Saving at step",
            "Found step", "Loading optimizer state")
    # Marker lines ai-toolkit prints, and the event each one is (events.jsonl). First match wins.
    EVENTS = (
        ("Loading transformer from", "load-transformer"),
        ("Loading text encoder", "load-text-encoder"),
        ("Loading VAEs", "load-vaes"),
        ("create LoRA for U-Net", "lora-network"),
        ("Caching text_embeddings", "cache-text"),
        ("UNLOADING TEXT ENCODER", "te-unload"),
    )

    def __init__(self, max_steps: int, progress_desc, sink=None):
        self.max_steps = max_steps
        self.progress_desc = progress_desc
        self.sink = sink or NullSink()
        self.train_start = None
        self.start_step = None
        self.steps = []           # (t, step)
        self.markers = []         # (t, text)
        self.oom = []             # (t, text)
        self.errors = []
        self.saves = []           # {"path", "t", "optimizerAt", "step"}
        self.found_step = None
        self.continuation_restores = []
        self.reported = {}
        self.tail = []
        # The per-step series of THIS launch: the count the bar last advanced to, and when.
        self.series_n = None
        self.series_t = None
        self.series_rows = 0
        self.series_first = None
        self.last_loss = None
        self.last_lr = None
        # The sampler's batch in progress (or the last one): {"step", "k", "n", "done", "t"}.
        self.sample_batch = None
        self.sample_points = []   # (step, startT, doneT) of every finished batch in this launch
        self.samples_done_steps = set()
        self.cache_k = None
        self.activity = {"kind": "loading", "step": None, "k": None, "n": None, "t": 0.0}

    def last_step(self):
        return self.steps[-1][1] if self.steps else (self.start_step or 0)

    def _step(self, t, n):
        if not self.steps or n > self.steps[-1][1]:
            self.steps.append((t, n))

    def _activity(self, t, kind, step=None, k=None, n=None):
        self.activity = {"kind": kind, "step": step, "k": k, "n": n, "t": round(t, 3)}

    def sampling_step(self):
        """The step ai-toolkit is sampling: the bar's count when it samples (it samples at iteration S before
        the bar moves to S+1, and after the loop at the last count), or the start step before the loop."""
        if self.series_n is not None:
            return self.series_n
        if self.start_step is not None:
            return self.start_step
        return self.found_step or 0

    def _postfix(self, text):
        values = {}
        for key, value in self.POSTFIX.findall(text or ""):
            try:
                values[key] = float(value)
            except ValueError:
                pass
        return values

    def _train_bar(self, t, m):
        n = int(m.group("n"))
        if self.train_start is None:
            self.train_start = t
            self.start_step = n   # a resumed bar starts at the loaded step (initial=step_num)
            self.series_n = n
            self._activity(t, "training", n)
        if n > 0:
            self._step(t, n)
        if m.group("rate") and m.group("rate") != "?":
            r = float(m.group("rate"))
            self.reported["tqdmSecondsPerStep"] = r if m.group("unit") == "s/it" else (1.0 / r if r else None)
        post = self._postfix(m.group("post"))
        if n > self.series_n:
            loss = post.get("loss")
            lr = post.get("lr")
            dt = None if self.series_t is None else round(t - self.series_t, 3)
            covers = n - self.series_n
            if self.series_t is None:
                self.sink.event(t, "first-step", n, None)
            self.sink.step(t, n, loss, lr, dt, covers)
            self.series_rows += 1
            if self.series_first is None:
                self.series_first = n
            self.series_n = n
            self.series_t = t
            if loss is not None:
                self.last_loss = loss
            if lr is not None:
                self.last_lr = lr
            if self.activity["kind"] != "saving":
                self._activity(t, "training", n)

    def _sample_bar(self, t, m):
        k = int(m.group("n"))
        total = int(m.group("total"))
        b = self.sample_batch
        if b is None or b["done"] or (k == 0 and b["k"] > 0):
            step = self.sampling_step()
            b = self.sample_batch = {"step": step, "k": 0, "n": total, "done": False, "t": t}
            self.sink.event(t, "samples-start", step, {"n": total})
            self._activity(t, "previewing", step, 0, total)
        if k > b["k"]:
            for index in range(b["k"], min(k, total)):
                self.sink.event(t, "sample-done", b["step"], {"index": index, "k": index + 1, "n": total})
            b["k"] = k
            self._activity(t, "previewing", b["step"], k, total)
        if k >= total and not b["done"]:
            b["done"] = True
            self.samples_done_steps.add(b["step"])
            self.sample_points.append((b["step"], b["t"], t))
            self.sink.event(t, "samples-done", b["step"], {"n": total, "seconds": round(t - b["t"], 3)})
            self._activity(t, "training" if self.train_start is not None else "loading", self.series_n)

    def feed(self, t, seg):
        if seg.startswith("COCKPIT_CONTINUATION_RESTORED "):
            try:
                value = json.loads(seg[len("COCKPIT_CONTINUATION_RESTORED "):])
                if not isinstance(value, dict):
                    raise ValueError("restoration proof is not an object")
                self.continuation_restores.append(value)
                self.sink.event(t, "continuation-restored", value.get("nextStep"), value)
            except Exception:
                self.continuation_restores.append(None)
                self.errors.append("Malformed continuation restoration proof")
            return

        seg = ANSI.sub("", seg)
        self.tail = (self.tail + [seg])[-40:]
        for m in OOM_MARKERS:
            if m in seg:
                self.oom.append((t, seg.strip()[:300]))
                break
        m = self.BAR.search(seg)
        if m:
            desc = m.group("desc").strip()
            total = int(m.group("total"))
            is_train = (desc == self.progress_desc) if self.progress_desc else (total == self.max_steps)
            if is_train:
                self._train_bar(t, m)
            elif desc == self.SAMPLES_DESC:
                self._sample_bar(t, m)
            elif desc == self.CACHE_LATENTS_DESC:
                k = int(m.group("n"))
                if k != self.cache_k:
                    self.cache_k = k
                    self.sink.event(t, "cache-latents", None, {"k": k, "n": total})
                    self._activity(t, "caching", None, k, total)
            return
        for k in self.LOAD:
            if k in seg:
                self.markers.append((t, seg.strip()[:200]))
                break
        for marker, kind in self.EVENTS:
            if marker in seg:
                self.sink.event(t, kind, None, None)
                self._activity(t, "caching" if kind.startswith(("cache", "te-")) else "loading")
                break
        s = re.search(r"Found step (\d+) in metadata", seg)
        if s:
            self.found_step = int(s.group(1))
            self.sink.event(t, "resume-found", self.found_step, None)
        s = re.search(r"Saving at step (\d+)", seg)
        if s:
            step = int(s.group(1))
            self.sink.event(t, "save-start", step, None)
            self._activity(t, "saving", step)
        s = re.search(r"Saved checkpoint to (\S+\.safetensors)", seg)
        if s:
            m2 = re.search(r"_(\d{9})\.safetensors$", s.group(1))
            step = int(m2.group(1)) if m2 else self.series_n
            self.saves.append({"path": s.group(1), "t": t, "optimizerAt": None, "step": step})
            self.sink.event(t, "save-done", step, {"path": s.group(1)})
        if "Saved optimizer to" in seg or "Could not save optimizer" in seg:
            if self.saves and self.saves[-1]["optimizerAt"] is None:
                self.saves[-1]["optimizerAt"] = t
                self.sink.event(t, "optimizer-saved", self.saves[-1]["step"], {"saved": "Saved optimizer to" in seg})
                if self.activity["kind"] == "saving":
                    self._activity(t, "training", self.series_n)
        s = re.search(r"Error running job: (.*)", seg)
        if s:
            self.errors.append(s.group(1)[:300])


class LtxParser(AitkParser):
    """Lightricks' ltx-trainer (1.6.2), run by scripts/trainer/ltx_trainer_launch.py (2026-11-13). Its progress is a
    Rich live display, which prints nothing useful into a pipe, so every fact arrives as one "COCKPIT_LTX {json}"
    line the launcher prints from the trainer's own metrics and hooks (the launcher's docstring lists them). The
    state this keeps is AitkParser's, field for field, so the supervisor's stop, preview wait, OOM scan and
    progress records read one shape whichever trainer runs. Anything else the trainer prints goes to the tail,
    the OOM scan and, for an exception line, the errors."""

    LINE = "COCKPIT_LTX "
    ERROR = re.compile(r"^(?:[A-Za-z_][\w.]*(?:Error|Exception)): (.+)")

    def feed(self, t, seg):
        seg = ANSI.sub("", seg)
        self.tail = (self.tail + [seg])[-40:]
        for m in OOM_MARKERS:
            if m in seg:
                self.oom.append((t, seg.strip()[:300]))
                break
        text = seg.strip()
        at = text.find(self.LINE)
        if at < 0:
            if self.ERROR.match(text):
                self.errors.append(text[:300])
            return
        # A marker can arrive glued to the end of another process's unterminated line (preprocess.py's last
        # nanobind warning, run c8a213a4, 2026-11-13): read it wherever it starts.
        try:
            row = json.loads(text[at + len(self.LINE):])
            if not isinstance(row, dict):
                raise ValueError("not an object")
        except ValueError:
            self.errors.append("Malformed ltx launcher line")
            return
        kind = row.get("kind")
        step = row.get("step")
        step = int(step) if isinstance(step, (int, float)) and not isinstance(step, bool) else None
        if kind == "train-start":
            if self.train_start is None:
                self.train_start = t
                self.start_step = step or 0
                self.series_n = self.start_step
                self._activity(t, "training", self.series_n)
        elif kind == "step" and step is not None:
            if self.train_start is None:
                self.train_start = t
                self.start_step = step - 1
                self.series_n = self.start_step
            self._step(t, step)
            if step > self.series_n:
                loss = row.get("loss")
                lr = row.get("lr")
                dt = row.get("dt")
                if self.series_t is None:
                    self.sink.event(t, "first-step", step, None)
                self.sink.step(t, step, loss, lr, dt, step - self.series_n)
                self.series_rows += 1
                if self.series_first is None:
                    self.series_first = step
                self.series_n = step
                self.series_t = t
                if loss is not None:
                    self.last_loss = loss
                if lr is not None:
                    self.last_lr = lr
                if isinstance(dt, (int, float)):
                    self.reported["trainerSecondsPerStep"] = dt
                if self.activity["kind"] != "saving":
                    self._activity(t, "training", step)
        elif kind == "samples-start" and step is not None:
            total = int(row.get("n") or 0)
            self.sample_batch = {"step": step, "k": 0, "n": total, "done": False, "t": t}
            self.sink.event(t, "samples-start", step, {"n": total})
            self._activity(t, "previewing", step, 0, total)
        elif kind == "sample-done" and step is not None:
            b = self.sample_batch
            index = int(row.get("index") or 0)
            total = int(row.get("n") or (b["n"] if b else 0))
            self.sink.event(t, "sample-done", step, {"index": index, "k": index + 1, "n": total})
            if b and b["step"] == step:
                b["k"] = max(b["k"], index + 1)
                self._activity(t, "previewing", step, b["k"], b["n"])
        elif kind == "samples-done" and step is not None:
            b = self.sample_batch
            started = b["t"] if b and b["step"] == step else t
            if b and b["step"] == step:
                b["done"] = True
            self.samples_done_steps.add(step)
            self.sample_points.append((step, started, t))
            self.sink.event(t, "samples-done", step, {"n": int(row.get("n") or 0), "seconds": round(t - started, 3)})
            self._activity(t, "training" if self.train_start is not None else "loading", self.series_n)
        elif kind == "save-start" and step is not None:
            self.sink.event(t, "save-start", step, None)
            self._activity(t, "saving", step)
        elif kind == "save-done" and step is not None:
            path = str(row.get("path") or "")
            self.saves.append({"path": path, "t": t, "optimizerAt": None, "step": step})
            self.sink.event(t, "save-done", step, {"path": path})
        elif kind == "optimizer-saved":
            if self.saves and self.saves[-1]["optimizerAt"] is None:
                self.saves[-1]["optimizerAt"] = t
                self.sink.event(t, "optimizer-saved", self.saves[-1]["step"], {"saved": bool(row.get("saved"))})
                if self.activity["kind"] == "saving":
                    self._activity(t, "training", self.series_n)
        elif kind == "resume" and step is not None:
            self.found_step = step
            self.sink.event(t, "resume-found", step, None)
        elif kind in ("preprocess-start", "preprocess-done"):
            self.markers.append((t, text[:200]))
            self.sink.event(t, kind, None, {"items": row.get("items")})
            self._activity(t, "caching" if kind == "preprocess-start" else "loading")
        elif kind == "error":
            self.errors.append(str(row.get("message") or "")[:300])


PARSERS = {"aitk": AitkParser, "ltx": LtxParser}


# ---------------------------------------------------------------- checkpoints
def read_header(path: str) -> dict:
    with open(path, "rb") as f:
        head = f.read(8)
        if len(head) != 8:
            raise ValueError("shorter than a safetensors header")
        n = struct.unpack("<Q", head)[0]
        if n <= 0 or n > 100 * 1024 * 1024:
            raise ValueError(f"implausible safetensors header length {n}")
        raw = f.read(n)
        if len(raw) != n:
            raise ValueError("truncated safetensors header")
        return json.loads(raw)


def inspect_checkpoint(path: str) -> dict:
    hdr = read_header(path)
    meta = hdr.pop("__metadata__", {}) or {}
    ranks, dtypes, modules = {}, {}, set()
    alphas = audio = 0
    for k, v in hdr.items():
        dtypes[v["dtype"]] = dtypes.get(v["dtype"], 0) + 1
        if "audio" in k:
            audio += 1
        if k.endswith(".alpha"):
            alphas += 1
            continue
        shape = v.get("shape") or []
        r = None
        if re.search(r"(lora_A|lora_down)\.weight$", k) and shape:
            r = shape[0]
        elif re.search(r"(lora_B|lora_up)\.weight$", k) and len(shape) > 1:
            r = shape[1]
        if r is not None:
            ranks[str(r)] = ranks.get(str(r), 0) + 1
            modules.add(re.sub(r"\.(lora_A|lora_B|lora_down|lora_up)\.weight$", "", k))
    step = None
    m = re.search(r"_(\d{9})\.safetensors$", path)
    if m:
        step = int(m.group(1))
    return {
        "path": path, "file": os.path.basename(path), "step": step, "bytes": os.path.getsize(path),
        "sha256": sha256_file(path), "keys": len(hdr), "alphaKeys": alphas, "loraModules": len(modules),
        "ranks": ranks, "dtypes": dtypes, "audioKeys": audio, "metadataKeys": sorted(meta)[:20],
    }


def header_keys(path: str) -> set:
    hdr = read_header(path)
    hdr.pop("__metadata__", None)
    return {k for k in hdr if not k.endswith(".alpha")}


def compare_to_reference(ck: str, ref: str) -> dict:
    """Key names only: a LoRA whose key set equals one ComfyUI already loads on this
    stack (the speed lane's slow-motion LoRA) uses names ComfyUI maps. A proxy for a
    render that moves, never a substitute for one."""
    ours, theirs = header_keys(ck), header_keys(ref)
    return {"reference": os.path.basename(ref), "equal": ours == theirs, "common": len(ours & theirs),
            "onlyOurs": len(ours - theirs), "onlyReference": len(theirs - ours),
            "sampleOnlyOurs": sorted(ours - theirs)[:3], "sampleOnlyReference": sorted(theirs - ours)[:3]}


def checkpoint_files(folder: str, prefix: str):
    if not folder or not os.path.isdir(folder):
        return []
    out = []
    for name in os.listdir(folder):
        if name.startswith(prefix) and name.endswith(".safetensors"):
            out.append(os.path.join(folder, name))
    return sorted(out)


# ---------------------------------------------------------------- the supervisor
SAMPLE_FILE = re.compile(r"^(\d+)__(\d{9})_(\d+)\.(png|jpg|jpeg|webp|mp4)$")
PREVIEW_WAIT_MIN_S = 1200.0


class Supervisor:
    def __init__(self, run_dir: str, spec: dict):
        self.dir = run_dir
        self.spec = spec
        self.launch_id = str(spec.get("launchId") or "")
        self.sys = System(spec.get("meminfoPath") or "/proc/meminfo", spec.get("procRoot") or "/proc")
        self.child = None
        self.pgid = None
        self.lock = threading.Lock()
        self.parser = PARSERS[spec.get("parser", "aitk")](int(spec["maxSteps"]), spec.get("progressDesc"), self)
        self.state = {
            "phase": "starting", "watchdog": None, "stopRequest": None, "stopReason": None,
            "stopSentAt": None, "signalled": None, "eof": False,
        }
        self.samples = []
        self.mem_start = None
        self.t0 = time.monotonic()
        self.log_f = None
        self.progress_written = 0.0
        # The append-only streams (opened in run()), and what earlier launches already wrote to them.
        self.series_f = None
        self.events_f = None
        self.nvsmi_f = None
        self.samples_f = None
        self.seq = 0
        previews = spec.get("previews") if isinstance(spec.get("previews"), dict) else None
        self.previews = previews if previews and int(previews.get("cells") or 0) > 0 else None
        checkpoint_dir = spec.get("checkpointDir") or ""
        self.samples_dir = spec.get("samplesDir") or (os.path.join(checkpoint_dir, "samples") if checkpoint_dir else "")
        self.sample_rows = []          # every samples.jsonl row, earlier launches' too
        self.sample_names = set()
        self.sample_sizes = {}         # file -> (size, firstSeenT)
        self.sample_starts = {}        # step -> t of this launch's samples-start
        self.sample_done_t = {}        # (step, index) -> t of the bar's count passing it
        self.sample_clips = {}         # still name -> the 9-frame clip it was drawn from (file, sha256, bytes)
        self.preview_wait = None       # {"step", "since"} while a checkpoint stop waits for previews

    def path(self, name: str) -> str:
        return os.path.join(self.dir, name)

    # -- the parser's sink: one line per step and per event, each with the launch
    def step(self, t, n, loss, lr, dt, covers):
        if self.series_f is None:
            return
        row = {"launchId": self.launch_id, "t": round(t, 3), "at": now_utc_ms(), "step": n, "loss": loss, "lr": lr, "dt": dt}
        if covers and covers > 1:
            row["covers"] = covers
        self.series_f.write(row)

    def event(self, t, kind, step=None, detail=None):
        """Called with self.lock held (from the parser) or not (the supervisor's own); seq is bumped under its own lock."""
        if self.events_f is None:
            return
        if kind == "samples-start" and step is not None:
            self.sample_starts[step] = t
        elif kind == "sample-done" and step is not None and isinstance(detail, dict):
            self.sample_done_t[(step, detail.get("index"))] = t
        row = {"launchId": self.launch_id, "seq": 0, "t": round(t, 3), "at": now_utc_ms(), "kind": kind}
        if step is not None:
            row["step"] = step
        if detail is not None:
            row["detail"] = detail
        with self.events_f.lock:   # the number and the line together, so the file is in seq order
            self.seq += 1
            row["seq"] = self.seq
            self.events_f.write_unlocked(row)

    def own_event(self, kind, step=None, detail=None):
        self.event(time.monotonic() - self.t0, kind, step, detail)

    def note(self, msg: str) -> None:
        """A line of the supervisor's own, in train.log beside the trainer's (marked)."""
        line = f"[{time.monotonic() - self.t0:10.3f}] [supervisor] {msg}\n"
        try:
            if self.log_f:
                self.log_f.write(line)
                self.log_f.flush()
        except (OSError, ValueError):
            pass
        print(f"[{now_iso()}] {msg}", flush=True)

    # -- the child
    def kill_group(self, sig) -> None:
        if self.pgid is None:
            return
        try:
            os.killpg(self.pgid, sig)
            self.note(f"sent {signal.Signals(sig).name} to process group {self.pgid}")
        except ProcessLookupError:
            pass

    def stop_child(self, why: str) -> None:
        """SIGINT (ai-toolkit prints "Job stopped" and exits 0), then SIGTERM, then SIGKILL,
        always to the recorded process group, never by pattern."""
        p = self.child
        if p is None or p.poll() is not None:
            return
        grace = self.spec.get("stopGraceS") or [20, 10]
        self.note(f"stopping the trainer (pid {p.pid}): {why}")
        for sig, wait in ((signal.SIGINT, float(grace[0])), (signal.SIGTERM, float(grace[1])), (signal.SIGKILL, 10.0)):
            self.own_event("stop-sent", self.parser.series_n, {"signal": signal.Signals(sig).name, "why": why})
            self.kill_group(sig)
            end = time.monotonic() + wait
            while time.monotonic() < end and p.poll() is None:
                time.sleep(0.1)
            if p.poll() is not None:
                return

    def spawn(self) -> None:
        argv = [str(a) for a in self.spec["argv"]]
        env = dict(os.environ)
        env.update({str(k): str(v) for k, v in (self.spec.get("env") or {}).items()})
        env.update({"PYTHONUNBUFFERED": "1", "COLUMNS": "250", "NO_COLOR": "1", "TERM": "dumb"})
        if not env.get("CUDA_VISIBLE_DEVICES"):
            env["CUDA_VISIBLE_DEVICES"] = "0"   # an import probe's "" must never leak into a trainer
        # ai-toolkit's DiffusionTrainer runs as its own UI's trainer when AITK_JOB_ID is set
        # (and ./aitk_db.db exists in its src): it then writes that UI's sqlite database and
        # delivers its own interrupts from a thread watching it. The Cockpit is not that UI,
        # so the trainer never inherits the variable and SIGINT takes run.py's plain branch
        # ("Job stopped", exit 0, no extra save; ecee894 run.py:137, BaseProcess.on_error).
        env.pop("AITK_JOB_ID", None)

        def child_setup():
            # The kernel takes the trainer first when memory runs out, set before exec so it
            # holds from the trainer's first allocation; and the trainer dies with this
            # supervisor, so no trainer ever runs with no watchdog over it.
            try:
                with open("/proc/self/oom_score_adj", "w") as f:
                    f.write("1000")
            except OSError:
                pass
            try:
                ctypes.CDLL(None, use_errno=True).prctl(PR_SET_PDEATHSIG, signal.SIGKILL, 0, 0, 0)
            except Exception:  # noqa: BLE001 - best effort; the Cockpit's reaper covers it
                pass

        self.child = subprocess.Popen(argv, cwd=self.spec.get("cwd") or self.dir, env=env,
                                      stdout=subprocess.PIPE, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                      start_new_session=True, bufsize=0, preexec_fn=child_setup)
        self.pgid = self.child.pid
        oom = None
        try:
            with open(f"/proc/{self.child.pid}/oom_score_adj") as f:
                oom = int(f.read().strip())
        except (OSError, ValueError):
            pass
        atomic_write(self.path("trainer.json"), json.dumps({
            "pid": self.child.pid, "pgid": self.pgid, "startTicks": start_ticks(self.child.pid),
            "argv": argv, "cwd": self.spec.get("cwd"), "startedAt": now_iso(), "oomScoreAdj": oom,
            "launchId": self.launch_id,
            "stop": f"kill -INT -- -{self.pgid}   (then -TERM, then -KILL)",
        }))
        self.note(f"trainer pid {self.child.pid} (process group {self.pgid}), oom_score_adj {oom}")

    # -- threads
    def reader(self) -> None:
        buf = ""
        fd = self.child.stdout.fileno()
        while True:
            try:
                chunk = os.read(fd, 65536)
            except OSError:
                chunk = b""
            if not chunk:
                break
            buf += chunk.decode("utf-8", "replace")
            parts = re.split(r"[\r\n]", buf)
            buf = parts.pop()
            if buf.endswith("]"):
                # tqdm writes "\r<bar>" and ends a bar only with the NEXT "\r": a complete bar left
                # in the buffer would be stamped one update late (the smoke stubs caught it).
                parts.append(buf)
                buf = ""
            t = time.monotonic() - self.t0
            for seg in parts:
                if seg.strip():
                    self.log_f.write(f"[{t:10.3f}] {seg}\n")
                    with self.lock:
                        self.parser.feed(t, seg)
            self.log_f.flush()
        if buf.strip():
            t = time.monotonic() - self.t0
            self.log_f.write(f"[{t:10.3f}] {buf}\n")
            with self.lock:
                self.parser.feed(t, buf)
        self.log_f.flush()
        self.state["eof"] = True

    def sampler(self) -> None:
        floor = float(self.spec.get("watchdogGiB", 8.0)) * GIB
        interval = float(self.spec.get("sampleIntervalS", 1.0))
        with open(self.path("memory.jsonl"), "a") as out:
            while self.child.poll() is None:
                t = time.monotonic() - self.t0
                try:
                    mi = self.sys.meminfo()
                except OSError:
                    mi = {}
                pids = self.sys.group_pids(self.pgid)
                rss = sum(self.sys.rss(x) for x in pids)
                avail = mi.get("MemAvailable")
                sample = {"t": round(t, 2), "at": now_utc_ms(), "memAvailable": avail, "swapFree": mi.get("SwapFree"),
                          "rss": rss, "pids": len(pids), "memTotal": mi.get("MemTotal"), "swapTotal": mi.get("SwapTotal"),
                          "launchId": self.launch_id}
                with self.lock:
                    self.samples.append(sample)
                out.write(json.dumps(sample) + "\n")
                out.flush()
                if avail is not None and avail < floor and self.state["watchdog"] is None:
                    self.state["watchdog"] = {"t": round(t, 2), "memAvailableGiB": round(avail / GIB, 2),
                                              "floorGiB": round(floor / GIB, 2)}
                    self.note(f"WATCHDOG: MemAvailable {avail / GIB:.2f} GiB < {floor / GIB:.2f} GiB; "
                              f"SIGKILL to process group {self.pgid}")
                    self.own_event("watchdog", self.parser.series_n, self.state["watchdog"])
                    self.kill_group(signal.SIGKILL)
                time.sleep(interval)

    def nv_sampler(self) -> None:
        """nvidia-smi at 1 Hz, ported from the G0 smoke runner's nvsmi(): the GB10 answers [N/A] for
        memory.used/total but reports utilisation, temperature, power and each compute process's
        used_memory (MiB), summed here over the trainer's process group. Whatever it says is recorded;
        a missing binary is recorded once and the sampler stops."""
        exe = self.spec.get("nvidiaSmi") or "nvidia-smi"
        exe = [str(a) for a in exe] if isinstance(exe, list) else [str(exe)]
        interval = float(self.spec.get("nvsmiIntervalS", 1.0))

        def field(text):
            text = (text or "").strip()
            try:
                return float(text)
            except ValueError:
                return None   # "[N/A]", "[Not Supported]"

        while self.child.poll() is None:
            t = time.monotonic() - self.t0
            row = {"launchId": self.launch_id, "t": round(t, 2), "at": now_utc_ms(), "trainerUsedMiB": None,
                   "gpuUtilPct": None, "gpuTempC": None, "gpuPowerW": None, "error": None}
            stop = False
            try:
                r = subprocess.run([*exe, "--query-gpu=memory.used,memory.total,utilization.gpu,temperature.gpu,power.draw",
                                    "--format=csv,noheader,nounits"], capture_output=True, text=True, timeout=5)
                parts = [p.strip() for p in (r.stdout.strip().splitlines() or [""])[0].split(",")]
                if len(parts) >= 5:
                    row["gpuUtilPct"], row["gpuTempC"], row["gpuPowerW"] = field(parts[2]), field(parts[3]), field(parts[4])
                r = subprocess.run([*exe, "--query-compute-apps=pid,used_memory", "--format=csv,noheader,nounits"],
                                   capture_output=True, text=True, timeout=5)
                mine = set(self.sys.group_pids(self.pgid))
                used = []
                for line in r.stdout.strip().splitlines():
                    parts = [p.strip() for p in line.split(",")]
                    if len(parts) >= 2 and parts[0].isdigit() and int(parts[0]) in mine:
                        value = field(parts[1])
                        if value is not None:
                            used.append(value)
                row["trainerUsedMiB"] = sum(used) if used else None
            except FileNotFoundError as e:
                row["error"] = f"{type(e).__name__}: {e}"
                stop = True
            except (OSError, subprocess.TimeoutExpired) as e:
                row["error"] = f"{type(e).__name__}: {e}"
            if self.nvsmi_f is not None:
                self.nvsmi_f.write(row)
            if stop:
                return
            time.sleep(interval)

    # -- the previews ai-toolkit's sampler writes
    def load_recorded_samples(self) -> None:
        for row in read_jsonl(self.path("samples.jsonl")):
            if isinstance(row, dict) and isinstance(row.get("file"), str):
                self.sample_rows.append(row)
                self.sample_names.add(row["file"])

    def clip_still(self, folder: str, name: str, digest: str, size: int, t: float) -> str | None:
        """A clip preview's frame 0 as a PNG beside it, "<ms>__<step>_<i>.png", written in samples/.tmp/
        and renamed into place as ai-toolkit writes its own. A preview is drawn as a 9-frame clip since
        2026-09-29 (MEASURED_REFERENCE §8cj: asked for ONE frame, LTX 2.5 ignored the words at 3 of 7
        seeds; at 9 frames it followed them at the same seeds), so ai-toolkit writes an mp4 and every
        view of the run (the strip, the flipbook, the difference) reads this still. Returns the still's
        name, or None when it could not be made (the clip is then recorded as it is)."""
        still = name[: -len(".mp4")] + ".png"
        target = os.path.join(folder, still)
        if not os.path.exists(target):
            tmp_dir = os.path.join(folder, ".tmp")
            os.makedirs(tmp_dir, exist_ok=True)
            tmp = os.path.join(tmp_dir, "clip-still-" + still)
            exe = self.spec.get("ffmpeg") or "ffmpeg"
            try:
                subprocess.run([exe, "-hide_banner", "-nostdin", "-loglevel", "error", "-y", "-i", os.path.join(folder, name),
                                "-frames:v", "1", "-f", "image2", "-c:v", "png", tmp],
                               check=True, timeout=120, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
                os.replace(tmp, target)
            except (OSError, subprocess.SubprocessError) as exc:
                detail = getattr(exc, "stderr", None)
                self.event(t, "preview-still-failed", None, {"file": name, "error": (detail.decode("utf-8", "replace")[-300:] if detail else str(exc))})
                return None
        self.sample_clips[still] = {"file": name, "sha256": digest, "bytes": size}
        return still

    def sweep_samples(self, final: bool = False) -> None:
        """Record every new sample file whose size read the same twice (ai-toolkit renames a finished file
        into place, so one equal pair is normally the first); on the final sweep, after the trainer exited,
        a file seen once is recorded too. A clip preview is recorded as its frame-0 still (clip_still)."""
        folder = self.samples_dir
        if not folder or not os.path.isdir(folder):
            return
        try:
            names = sorted(os.listdir(folder))
        except OSError:
            return
        t = time.monotonic() - self.t0
        pending = list(names)
        while pending:
            name = pending.pop(0)
            if name in self.sample_names:
                continue
            m = SAMPLE_FILE.match(name)
            if not m:
                continue
            full = os.path.join(folder, name)
            try:
                size = os.path.getsize(full)
            except OSError:
                continue
            seen = self.sample_sizes.get(name)
            if size <= 0 or ((seen is None or seen[0] != size) and not final):
                self.sample_sizes[name] = (size, seen[1] if seen else t)
                continue
            first_seen = seen[1] if seen else t
            step, index = int(m.group(2)), int(m.group(3))
            try:
                digest = sha256_file(full)
            except OSError:
                continue
            if m.group(4) == "mp4":
                still = self.clip_still(folder, name, digest, size, t)
                if still is not None:
                    # The clip is never a row of its own: its still is, carrying the clip's name and hash.
                    self.sample_names.add(name)
                    self.sample_sizes.pop(name, None)
                    if still not in self.sample_names and still not in pending:
                        # Written atomically, so it is whole now: the same sweep records it (the final one has no next).
                        self.sample_sizes[still] = (os.path.getsize(os.path.join(folder, still)), first_seen)
                        pending.insert(0, still)
                    continue
            width, height = image_size(full)
            with self.lock:
                start_t = self.sample_starts.get(step)
                done_t = self.sample_done_t.get((step, index))
                prior_t = self.sample_done_t.get((step, index - 1)) if index > 0 else None
            # The seconds the sampler spent on this still: the bar's stamps when both ends were seen
            # in this launch, else when the file was first seen against the batch's start.
            begin = prior_t if prior_t is not None else start_t
            if done_t is not None and begin is not None:
                render_s, basis = round(done_t - begin, 3), "bar"
            elif begin is not None:
                render_s, basis = round(first_seen - begin, 3), "file-seen"
            else:
                render_s, basis = None, None
            row = {"launchId": self.launch_id if start_t is not None else None, "step": step, "index": index,
                   "file": name, "sha256": digest, "bytes": size, "width": width, "height": height,
                   "frames": 1 if m.group(4) in ("png", "jpg", "jpeg") else None,
                   "renderS": render_s, "renderBasis": basis, "t": round(t, 3), "at": now_utc_ms()}
            clip = self.sample_clips.get(name)
            if clip is not None:
                row["clip"] = clip
                row["clipFrame"] = 0
            if start_t is None:
                row["foundBy"] = self.launch_id   # on disk before this launch sampled that step: an earlier launch drew it
            with self.lock:
                self.sample_rows.append(row)
                self.sample_names.add(name)
            self.sample_sizes.pop(name, None)
            if self.samples_f is not None:
                self.samples_f.write(row)

    def sample_watcher(self) -> None:
        interval = float(self.spec.get("sampleWatchS", 0.5))
        while self.child.poll() is None:
            self.sweep_samples()
            time.sleep(interval)

    def preview_step(self, step) -> bool:
        """Does ai-toolkit sample at this checkpoint's step (a save it samples right after)?"""
        p = self.previews
        if not p or step is None or step <= 0:
            return False
        every = p.get("sampleEvery")
        return isinstance(every, int) and every > 0 and step % every == 0

    def previews_complete(self, step) -> bool:
        cells = int(self.previews.get("cells") or 0) if self.previews else 0
        with self.lock:
            have = {row.get("index") for row in self.sample_rows if row.get("step") == step}
            done = step in self.parser.samples_done_steps
        return done or len(have) >= cells

    def preview_wait_limit(self) -> float:
        """max(20 min, 3 x the last preview point this launch measured)."""
        floor = float(self.spec.get("previewWaitMinS", PREVIEW_WAIT_MIN_S))
        with self.lock:
            points = list(self.parser.sample_points)
        last = (points[-1][2] - points[-1][1]) if points else 0.0
        return max(floor, 3.0 * last)

    # -- progress
    def memory_summary(self) -> dict:
        with self.lock:
            av = [s["memAvailable"] for s in self.samples if s["memAvailable"] is not None]
            sw = [s["swapFree"] for s in self.samples if s["swapFree"] is not None]
            rss = [s["rss"] for s in self.samples]
            last = self.samples[-1] if self.samples else None
        start = self.mem_start or {}
        start_av = start.get("MemAvailable")
        return {
            "samples": len(av),
            "availableGiB": round(last["memAvailable"] / GIB, 2) if last and last["memAvailable"] is not None else None,
            "startGiB": round(start_av / GIB, 2) if start_av else None,
            "minGiB": round(min(av) / GIB, 2) if av else None,
            "poolDropGiB": round((start_av - min(av)) / GIB, 2) if av and start_av else None,
            "swapUsedDeltaGiB": round((start.get("SwapFree", 0) - min(sw)) / GIB, 2) if sw and start.get("SwapFree") else None,
            "rssPeakGiB": round(max(rss) / GIB, 2) if rss else None,
        }

    def timing(self) -> dict:
        with self.lock:
            steps = list(self.parser.steps)
            tstart = self.parser.train_start
        out = {"loadS": round(tstart, 1) if tstart is not None else None, "sPerStepMedian": None}
        if steps:
            # Events closer than 10 ms are one observation (tqdm can print two counts back to back);
            # each gap is divided by the steps it covers. Ported unchanged from the smoke runner.
            dedup = []
            for t_, n_ in steps:
                if dedup and t_ - dedup[-1][0] < 0.01:
                    dedup[-1] = (t_, n_)
                else:
                    dedup.append((t_, n_))
            per = [(t2 - t1) / (n2 - n1) for (t1, n1), (t2, n2) in zip(dedup, dedup[1:]) if n2 > n1]
            out["sPerStepMedian"] = round(statistics.median(per), 2) if per else None
            out["lastStepS"] = round(steps[-1][0], 1)
        return out

    def checkpoints_seen(self) -> list:
        with self.lock:
            saves = [dict(s) for s in self.parser.saves]
        for s in saves:
            m = re.search(r"_(\d{9})\.safetensors$", s["path"])
            s["step"] = int(m.group(1)) if m else None
            s["complete"] = s["optimizerAt"] is not None
            s["t"] = round(s["t"], 1)
            if s["optimizerAt"] is not None:
                s["optimizerAt"] = round(s["optimizerAt"], 1)
        return saves

    def write_progress(self, force: bool = False) -> None:
        now = time.monotonic()
        if not force and now - self.progress_written < 1.0:
            return
        self.progress_written = now
        with self.lock:
            step = self.parser.last_step()
            start_step = self.parser.start_step if self.parser.start_step is not None else self.parser.found_step
            activity = dict(self.parser.activity)
            last_loss, last_lr = self.parser.last_loss, self.parser.last_lr
            series_rows = self.parser.series_rows
            samples_this_launch = sum(1 for row in self.sample_rows if row.get("launchId") == self.launch_id)
        phase = self.state["phase"]
        if phase == "running":
            phase = "training" if self.parser.train_start is not None else "loading"
        body = {
            "launchId": self.launch_id, "phase": phase, "step": step, "maxSteps": int(self.spec["maxSteps"]),
            "startStep": start_step, **self.timing(), "checkpoints": self.checkpoints_seen(),
            "memory": self.memory_summary(), "watchdog": self.state["watchdog"],
            "stopRequest": self.state["stopRequest"], "stopSentAt": self.state["stopSentAt"],
            "supervisorPid": os.getpid(), "trainerPid": self.child.pid if self.child else None,
            # What the trainer is doing now, from its own lines (events.jsonl holds the history).
            "activity": activity, "lastLoss": last_loss, "lastLr": last_lr, "seriesRows": series_rows,
            "samples": samples_this_launch, "previews": self.previews, "previewWait": self.preview_wait,
            "updatedAt": now_iso(),
        }
        try:
            atomic_write(self.path("progress.json"), json.dumps(body))
        except OSError:
            pass

    def read_stop_request(self):
        try:
            with open(self.path("stop-request.json")) as f:
                body = json.load(f)
        except (OSError, ValueError):
            return None
        mode = body.get("mode") if isinstance(body, dict) else None
        if mode not in ("checkpoint", "now"):
            return None
        return {"mode": mode, "requestedAt": body.get("requestedAt"), "seenAt": now_iso()}

    # -- the attempt
    def open_streams(self) -> None:
        """The append-only files: earlier launches' lines stay, this launch's are added after them."""
        prior = read_jsonl(self.path("events.jsonl"))
        self.seq = max([row.get("seq", 0) for row in prior if isinstance(row, dict) and isinstance(row.get("seq"), int)] or [0])
        self.load_recorded_samples()
        self.series_f = Jsonl(self.path("series.jsonl"))
        self.events_f = Jsonl(self.path("events.jsonl"))
        self.nvsmi_f = Jsonl(self.path("nvsmi.jsonl"))
        self.samples_f = Jsonl(self.path("samples.jsonl"))

    def close_streams(self) -> None:
        for stream in (self.series_f, self.events_f, self.nvsmi_f, self.samples_f):
            if stream is not None:
                stream.close()

    def checkpoint_stop_ready(self, landed: dict) -> bool:
        """A checkpoint landed after the stop was asked: SIGINT now, or wait for that step's previews first."""
        step = landed.get("step")
        now_t = time.monotonic() - self.t0
        if self.preview_step(step) and not self.previews_complete(step):
            limit = self.preview_wait_limit()
            if self.preview_wait is None:
                cells = int(self.previews.get("cells") or 0)
                self.preview_wait = {"step": step, "since": round(now_t, 3), "at": now_utc_ms(), "limitS": round(limit, 1), "cells": cells}
                self.note(f"checkpoint {step} is saved; the stop waits for its {cells} preview(s) (at most {limit:.0f} s)")
                self.own_event("stop-waits-previews", step, {"cells": cells, "limitS": round(limit, 1)})
                return False
            if now_t - self.preview_wait["since"] <= limit:
                return False
            self.own_event("stop-after-previews", step, {"timedOut": True, "waitedS": round(now_t - self.preview_wait["since"], 3),
                                                        "samples": self.samples_at(step), "cells": self.preview_wait["cells"]})
            return True
        if self.preview_wait is not None:
            self.own_event("stop-after-previews", step, {"timedOut": False, "waitedS": round(now_t - self.preview_wait["since"], 3),
                                                        "samples": self.samples_at(step), "cells": self.preview_wait["cells"]})
        return True

    def samples_at(self, step) -> int:
        with self.lock:
            return len({row.get("index") for row in self.sample_rows if row.get("step") == step})

    # -- the attempt
    def run(self) -> dict:
        spec = self.spec
        self.log_f = open(self.path("train.log"), "a")
        self.open_streams()
        self.note(f"supervisor pid {os.getpid()} launch {self.launch_id}: {' '.join(str(a) for a in spec['argv'])}")
        try:
            self.mem_start = self.sys.meminfo()
        except OSError:
            self.mem_start = {}
        self.state["phase"] = "running"
        try:
            self.spawn()
        except OSError as e:
            self.state["phase"] = "spawn-failed"
            self.note(f"the trainer could not be started: {type(e).__name__}: {e}")
            self.own_event("exit", None, {"outcome": "spawn-failed", "exitCode": None})
            self.close_streams()
            return {"outcome": "spawn-failed", "exitCode": None, "detail": f"{type(e).__name__}: {e}"}
        self.own_event("spawned", None, {"pid": self.child.pid, "pgid": self.pgid, "previews": self.previews})
        threads = [threading.Thread(target=f, daemon=True) for f in (self.reader, self.sampler, self.nv_sampler, self.sample_watcher)]
        for th in threads:
            th.start()
        max_steps = int(spec["maxSteps"])
        settle_s = float(spec.get("saveSettleS", 120))
        stop_after_save = None   # index into parser.saves that must complete before a checkpoint stop
        while self.child.poll() is None:
            if self.state["signalled"] and not self.state["stopReason"]:
                self.state["stopReason"] = f"supervisor got {self.state['signalled']}"
                self.stop_child(self.state["stopReason"])
                break
            if self.state["stopRequest"] is None or self.state["stopRequest"]["mode"] == "checkpoint":
                # Re-read while waiting for a checkpoint: a stop at the next checkpoint may be escalated to now.
                req = self.read_stop_request()
                if req and (self.state["stopRequest"] is None or req["mode"] != self.state["stopRequest"]["mode"]):
                    if self.state["stopRequest"] is None:
                        with self.lock:
                            stop_after_save = len(self.parser.saves)
                    self.state["stopRequest"] = req
                    self.note(f"stop requested ({req['mode']})")
                    self.own_event("stop-requested", self.parser.series_n, {"mode": req["mode"], "requestedAt": req.get("requestedAt")})
            req = self.state["stopRequest"]
            if req and not self.state["stopReason"]:
                if req["mode"] == "now":
                    self.state["stopReason"] = "stop-now"
                else:
                    with self.lock:
                        saves = list(self.parser.saves)
                    if stop_after_save is not None and len(saves) > stop_after_save:
                        landed = saves[stop_after_save]
                        waited = (time.monotonic() - self.t0) - landed["t"]
                        final = os.path.basename(landed["path"]) == f"{spec.get('checkpointPrefix') or ''}.safetensors"
                        # The end-of-training save is the run finishing on its own: let it exit.
                        if not final and (landed["optimizerAt"] is not None or waited > settle_s) and self.checkpoint_stop_ready(landed):
                            self.state["stopReason"] = "stop-at-checkpoint"
                if self.state["stopReason"]:
                    self.state["stopSentAt"] = now_iso()
                    self.write_progress(force=True)
                    self.stop_child(self.state["stopReason"])
                    break
            self.write_progress()
            time.sleep(0.2)
        self.child.wait()
        try:   # reap anything the trainer left in its own process group
            os.killpg(self.pgid, signal.SIGKILL)
            reaped = True
        except (ProcessLookupError, PermissionError):
            reaped = False
        for th in threads:
            th.join(timeout=15)
        # The trainer is gone: every preview it finished is on disk (renamed into place), so record the rest now.
        self.sweep_samples(final=True)
        self.state["phase"] = "ended"
        rc = self.child.returncode
        with self.lock:
            last = self.parser.last_step()
            oom = list(self.parser.oom)
            errors = list(self.parser.errors)
            tail = list(self.parser.tail)
            series = {"rows": self.parser.series_rows, "firstStep": self.parser.series_first,
                      "lastStep": self.parser.series_n if self.parser.series_rows else None,
                      "lastLoss": self.parser.last_loss, "lastLr": self.parser.last_lr}
            samples = [row for row in self.sample_rows if row.get("launchId") == self.launch_id or row.get("foundBy") == self.launch_id]
        folder = spec.get("checkpointDir") or ""
        prefix = spec.get("checkpointPrefix") or ""
        inspected = []
        ref = spec.get("referenceLora")
        for ck in checkpoint_files(folder, prefix):
            try:
                row = inspect_checkpoint(ck)
                if ref and os.path.exists(ref):
                    row["reference"] = compare_to_reference(ck, ref)
            except (OSError, ValueError, KeyError, struct.error) as e:
                row = {"path": ck, "file": os.path.basename(ck), "error": f"{type(e).__name__}: {e}"}
            inspected.append(row)
        final_name = f"{prefix}.safetensors"
        final_present = any(row.get("file") == final_name and "error" not in row for row in inspected)
        reason = self.state["stopReason"]
        if self.state["watchdog"]:
            outcome = "watchdog-memory"
        elif rc == 0 and last >= max_steps and final_present and reason in (None, "stop-at-checkpoint"):
            outcome = "completed"
        elif reason and reason.startswith("supervisor got"):
            outcome = "supervisor-signalled"
        elif reason == "stop-at-checkpoint":
            outcome = "stopped-at-checkpoint"
        elif reason == "stop-now":
            outcome = "stopped"
        elif rc == 0 and last >= max_steps and final_present:
            outcome = "completed"
        elif rc is not None and rc < 0 and -rc == signal.SIGKILL:
            outcome = "killed"
        elif oom:
            outcome = "oom"
        else:
            outcome = "error"
        restoration = None
        if spec.get("continuation") is not None:
            if len(self.parser.continuation_restores) == 1 and self.parser.continuation_restores[0] == spec["continuation"]:
                restoration = self.parser.continuation_restores[0]
            elif outcome == "completed":
                outcome = "error"
                errors.append("Continuation restoration does not match the frozen execution specification")
        self.own_event("exit", last, {"outcome": outcome, "exitCode": rc})
        self.close_streams()
        return {
            **({"continuationRestore": restoration} if spec.get("continuation") is not None else {}),
            "outcome": outcome, "exitCode": rc,
            "signal": signal.Signals(-rc).name if rc is not None and rc < 0 else None,
            "stopReason": reason, "stopRequest": self.state["stopRequest"], "reapedGroup": reaped,
            "steps": last, "maxSteps": max_steps, "finalCheckpointPresent": final_present,
            "checkpoints": inspected, "checkpointsSeen": self.checkpoints_seen(),
            "memory": self.memory_summary(), "timing": self.timing(), "watchdog": self.state["watchdog"],
            "oomMarkers": [(round(t, 1), s) for t, s in oom][:10], "errors": errors[:10], "tail": tail[-15:],
            "series": series, "samples": samples, "previews": self.previews, "previewWait": self.preview_wait,
        }


def load_spec(run_dir: str) -> dict:
    with open(os.path.join(run_dir, "supervisor-spec.json")) as f:
        spec = json.load(f)
    if not isinstance(spec, dict) or spec.get("version") != SPEC_VERSION:
        raise ValueError(f"supervisor-spec.json is not version {SPEC_VERSION}")
    for key in ("argv", "maxSteps", "launchId"):
        if key not in spec:
            raise ValueError(f"supervisor-spec.json has no {key}")
    if not isinstance(spec["argv"], list) or not spec["argv"]:
        raise ValueError("supervisor-spec.json argv must be a non-empty list")
    return spec


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description="The Cockpit's trainer supervisor (one training attempt).")
    ap.add_argument("--run-dir", required=True)
    args = ap.parse_args(sys.argv[1:] if argv is None else argv)
    run_dir = os.path.abspath(args.run_dir)
    sup = None
    launch = ""
    result = {"outcome": "error", "exitCode": None, "detail": "the supervisor did not start"}

    def on_signal(signum, _frame):
        if sup is not None and sup.child is not None and sup.state["signalled"] is None:
            # First signal while a trainer runs: the loop stops it by process group and records it.
            sup.state["signalled"] = signal.Signals(signum).name
            return
        raise KeyboardInterrupt

    try:
        spec = load_spec(run_dir)
        launch = str(spec.get("launchId") or "")
        atomic_write(os.path.join(run_dir, "supervisor.pid"), json.dumps({
            "pid": os.getpid(), "startTicks": start_ticks(os.getpid()), "launchId": launch,
            "startedAt": now_iso(), "script": os.path.abspath(__file__),
        }))
        for s in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            signal.signal(s, on_signal)
        sup = Supervisor(run_dir, spec)
        result = sup.run()
    except KeyboardInterrupt:
        result = {"outcome": "supervisor-signalled", "exitCode": None, "detail": "interrupted before the trainer ran"}
    except Exception as e:  # noqa: BLE001 - every failure still writes result.json and DONE
        result = {"outcome": "error", "exitCode": None, "detail": f"{type(e).__name__}: {e}",
                  "traceback": traceback.format_exc()[-2000:]}
    finally:
        for s in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
            try:
                signal.signal(s, signal.SIG_IGN)   # nothing may interrupt the DONE line
            except Exception:  # noqa: BLE001
                pass
        try:
            if sup is not None and sup.child is not None and sup.child.poll() is None:
                sup.stop_child("the supervisor is exiting")
        except Exception:  # noqa: BLE001
            pass
        result["launchId"] = launch
        result["endedAt"] = now_iso()
        line = f"TRAINER DONE status={result.get('outcome')} launch={launch}"
        try:
            if sup is not None:
                sup.write_progress(force=True)
                sup.note(line)
        except Exception:  # noqa: BLE001
            print(line, flush=True)
        if os.path.isdir(run_dir):
            try:
                atomic_write(os.path.join(run_dir, "result.json"), json.dumps(result, default=str))
            except Exception:  # noqa: BLE001
                pass
            try:
                atomic_write(os.path.join(run_dir, "DONE"), line + "\n")
            except Exception:  # noqa: BLE001
                pass
    return 0 if result.get("outcome") in ("completed", "stopped-at-checkpoint", "stopped") else 1


if __name__ == "__main__":
    sys.exit(main())
