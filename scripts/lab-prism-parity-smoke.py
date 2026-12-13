#!/usr/bin/env python3
"""EVERY LINE of scripts/lab-prism-parity.py, executed before it goes near the GPU.

AGENTS.md: "a syntax check is not a smoke test". Twice an unattended runner
passed ast.parse and died on a line nobody had reached. So this runs the
parity harness IN-PROCESS against a stub cockpit on a local port, through
every scenario that reaches a different line or takes the other side of a
guard, records which lines of the harness executed (sys.settrace), and fails
unless every executable line ran at least once and every scenario ended with
its verdict file and its completion line.

The stub is faithful because it is not invented: every answer it gives comes
from FIXTURES the cockpit's real code produced (tests/lab-prism-parity-harness.test.mjs
admits, for each lane, four real takes through the real saga and the fifth,
the twin's repeat, through the real Reproduce, runs them through the real
worker and adopts them with a tap folder the real cockpit-taps pack wrote,
then records what GET /api/lab/runs/<id>, GET /api/receipts/<id> and GET
/api/queue answered, and what the saga returned for each admission). A
scenario only edits facts inside such answers (a digest, a status, a seed, a
lineage), never their shape; the one that replays the Spark's first i2v gate
of 2026-09-27 sets every take's two digests to the ones that run measured, and
the one with no audio stream writes exactly what the cockpit writes for such a
take (a null decodedAudioSha256 and its note). The fixtures' own sound is
lane-faithful: on i2v the break-test's track differs from the twin's (the
sampler made both, and on the Spark it did), on a2v every take carries the
same track (the clip's audio is the song, passed through).
The requests the harness POSTs in each lane's passing scenario (path and
body) are written to <sandbox>/posted.json, and the node test then admits each
one through the real contract and saga, or the real Reproduce, so the harness
is proven to send what the cockpit accepts. Some scenarios also read their
verdict FILE (what it certifies, for which streams, and the loaded and
expected pack hashes), not only its verdict word.

Nothing is written outside <sandbox>. Time passes only when the harness waits
(its SLEEP advances a fake CLOCK), so a 90-minute timeout costs nothing here.

    python3 scripts/lab-prism-parity-smoke.py FIXTURES.json SANDBOX_DIR

Prints one JSON report as its last line; exits 0 only when every scenario
ended as expected and no executable line of the harness was left unexecuted.
"""

from __future__ import annotations

import contextlib
import copy
import importlib.util
import io
import json
import os
import re
import runpy
import shutil
import signal
import socket
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
HARNESS = os.path.join(HERE, "lab-prism-parity.py")
REPRODUCE = re.compile(r"/api/lab/runs/([^/]+)/reproduce")
BENCH = "measurements:lab-bench:v1"

# The Spark's first i2v gate, 2026-09-27 (seed 424242, the monolith picture 56e904b4, cockpit-taps
# 3cb2c28aad1e), read from its five receipts: one video for four takes, five different audios.
MEASURED_VIDEO = "4f2f6eff7e8da4901d5efe9aa9681d83393886e52e0a5e93b1708baef553e927"
MEASURED = {
    "twin": (MEASURED_VIDEO, "700f08ecf2ac7f28c3c3b36ed7c269659d66cdcf35fb5ef5d20d288e148f4457"),
    "repeat": (MEASURED_VIDEO, "de144091b2b342ca24707a6209288344f00ccf178e9d2730d746d9aab20ac067"),
    "observe": (MEASURED_VIDEO, "1f252fe6a6b8640903afc5c50253966532d67f0c7279176da03ff9b6a7322650"),
    "arm": (MEASURED_VIDEO, "3941939ae28da38a2ab63bbee190ca1326131635f909014bca22f96860f1c83e"),
    "breaktest": ("408fbf1554f0833d07a9dfa77d523948c60a78b2f5a35016e8969b12153ea71e", "231f8e59c8befe11cf765b246e77414678bb3df2f69a1aff615d299eb26f7a65"),
}

executed: set[int] = set()


def tracer(frame, event, _arg):
    if frame.f_code.co_filename != HARNESS:
        return None
    if event == "line":
        executed.add(frame.f_lineno)
    return tracer


def executable_lines(path: str) -> set[int]:
    with open(path, encoding="utf-8") as handle:
        code = compile(handle.read(), path, "exec")
    lines: set[int] = set()
    stack = [code]
    while stack:
        current = stack.pop()
        for _start, _end, line in current.co_lines():
            # Line 0 is the module's own RESUME, which belongs to no source line.
            if line is not None and line > 0:
                lines.add(line)
        stack.extend(const for const in current.co_consts if hasattr(const, "co_lines"))
    # A function's first line-table entry is its RESUME, attributed to the
    # `def` line; it raises no "line" event. The def statement itself runs at
    # import, in the module frame, and IS recorded there, so nothing is lost.
    return lines


class Scenario:
    def __init__(self, name, expect, argv=(), queue=None, listing=None, receipt=None, post=None, queue_raw=None, on_sleep=None, check=None):
        self.name = name
        self.expect = expect
        self.check = check
        self.argv = list(argv)
        self.queue = queue or []
        self.listing = listing
        self.receipt = receipt
        self.post = post
        self.queue_raw = queue_raw
        self.on_sleep = on_sleep
        self.queue_calls = 0
        self.listing_calls: dict[str, int] = {}
        # Every POST as {"path", "body"}: the Reproduce carries no body.
        self.posted: list[dict] = []


CURRENT: Scenario | None = None
FIXTURES: dict = {}


def take_for(body: dict) -> tuple[str, str] | None:
    """Which recorded take a POST body asks for, as (lane, take), by package, inputs and arms."""
    package = body.get("packageId")
    arms = {key: value for key, value in (body.get("slotValues") or {}).items() if key.startswith("prismArm")}
    for lane, recorded in FIXTURES["lanes"].items():
        packages = recorded["packages"]
        expected_inputs = [] if recorded["mode"] == "t2v" else [FIXTURES["imageSha"]] + ([recorded["songSha"]] if recorded["songSha"] else [])
        if package not in packages.values() or body.get("inputs") != expected_inputs or body.get("mode") != recorded["mode"]:
            continue
        if (body.get("slotValues") or {}).get("audioStartSeconds") != recorded["audioStart"]:
            continue
        if recorded.get("adapterSha") and ((body.get("slotValues") or {}).get("adapter") != "cockpit/" + recorded["adapterSha"] + ".safetensors" or (body.get("slotValues") or {}).get("adapterStrength") != recorded["adapterStrength"]):
            continue
        if package == packages["twin"] and not arms:
            return lane, "twin"
        if package == packages["breaktest"]:
            return lane, "breaktest"
        if package == packages["prism"]:
            return lane, "arm" if any(value == 1 for value in arms.values()) else "observe"
    return None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def reply(self, status: int, body, raw: bytes | None = None):
        data = raw if raw is not None else json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "text/html" if raw is not None else "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):  # noqa: N802
        scenario = CURRENT
        if self.path == "/api/queue":
            if scenario.queue_raw is not None:
                return self.reply(*scenario.queue_raw) if isinstance(scenario.queue_raw[1], (dict, list)) else self.reply(scenario.queue_raw[0], None, scenario.queue_raw[1])
            sequence = scenario.queue or [FIXTURES["queue"]["idle"]]
            answer = sequence[min(scenario.queue_calls, len(sequence) - 1)]
            scenario.queue_calls += 1
            return self.reply(200, answer)
        if self.path.startswith("/api/lab/runs/"):
            run_id = self.path.rsplit("/", 1)[1]
            count = scenario.listing_calls.get(run_id, 0)
            scenario.listing_calls[run_id] = count + 1
            answer = copy.deepcopy(FIXTURES["listings"][run_id])
            if scenario.listing:
                override = scenario.listing(run_id, count, answer)
                if override is not None:
                    return self.reply(*override)
            return self.reply(200, answer)
        if self.path.startswith("/api/receipts/"):
            run_id = self.path.rsplit("/", 1)[1]
            answer = copy.deepcopy(FIXTURES["receipts"][run_id])
            if scenario.receipt:
                override = scenario.receipt(run_id, answer)
                if override is not None:
                    return self.reply(*override)
            return self.reply(200, answer)
        return self.reply(404, {"error": "no such route in the stub"})

    def do_POST(self):  # noqa: N802
        scenario = CURRENT
        length = int(self.headers.get("content-length") or 0)
        raw = self.rfile.read(length)
        body = json.loads(raw.decode("utf-8")) if raw else None
        scenario.posted.append({"path": self.path, "body": body})
        reproduce = REPRODUCE.fullmatch(self.path)
        if self.path != "/api/lab/runs" and not reproduce:
            return self.reply(404, {"error": "no such route in the stub"})
        if scenario.post:
            override = scenario.post(self.path, body)
            if override is not None:
                return self.reply(*override)
        if reproduce:
            # The real route ignores any body and re-reads the Run's own recipe (app/api/lab/runs/[id]/reproduce).
            parent = reproduce.group(1)
            for recorded in FIXTURES["lanes"].values():
                if recorded["takes"]["twin"] == parent:
                    return self.reply(202, recorded["admissions"]["repeat"])
            # The real refusal's words and code (lib/lab/lab-run-server.ts, reproduceLabRun).
            return self.reply(404, {"error": f"No Lab Run {parent}.", "code": "not-found"})
        if body is None:
            # The real route's answer to a POST with no JSON (app/api/lab/runs/route.ts).
            return self.reply(400, {"error": "The Lab request must be JSON.", "code": "invalid-request"})
        expected = FIXTURES["revisions"].get(body.get("packageId"))
        if body.get("expectedRevision") != expected:
            # The real refusal's words and code (lib/lab/lab-run-server.ts, admitLabRuns).
            return self.reply(409, {
                "error": f"The form asked for {body.get('expectedRevision')}; the catalog pins {body.get('packageId')} at {expected}. Reload the Lab: it never substitutes a revision.",
                "code": "source-conflict",
            })
        take = take_for(body)
        if take is None:
            return self.reply(409, {"error": "the stub holds no recorded take for this request", "code": "source-conflict"})
        lane, name = take
        return self.reply(202, FIXTURES["lanes"][lane]["admissions"][name])


def run_ids(lane: str = "i2v") -> dict:
    return FIXTURES["lanes"][lane]["takes"]


def mutate_event(receipt: dict, key: str, change) -> None:
    for event in receipt["history"]:
        if event["eventKey"] == key:
            change(event)
            return
    raise AssertionError(f"the recorded receipt has no {key} event to change")


def drop_event(receipt: dict, key: str) -> None:
    receipt["history"] = [event for event in receipt["history"] if event["eventKey"] != key]


def scenarios(sandbox: str, port: int, closed_port: int, templates: str) -> list[Scenario]:
    ids = run_ids()
    fx = FIXTURES
    a2v = fx["lanes"]["a2v"]
    i2v_packages = fx["lanes"]["i2v"]["packages"]
    busy, idle = fx["queue"]["busy"], fx["queue"]["idle"]
    planning_only = {**idle, "items": [{**busy["items"][0], "kind": "planning pass", "jobClass": "cpu", "status": "running"}]}
    unreachable = {**idle, "comfyReachable": False}
    twin_video = next(e for e in fx["receipts"][ids["twin"]]["history"] if e["eventKey"] == "measurements:lab-bench:v1")["payload"]["measurements"][0]["value"]["sha256"]

    def only(take, change):
        def apply(run_id, receipt):
            if run_id == ids[take]:
                change(receipt)
            return None
        return apply

    def running_once(take):
        def listing(run_id, count, answer):
            if run_id == ids[take] and count == 0:
                answer["run"]["status"] = "running"
                return (200, answer)
            return None
        return listing

    def listing_status(take, status, error):
        def listing(run_id, _count, answer):
            if run_id == ids[take]:
                answer["run"]["status"] = status
                answer["run"]["lastError"] = error
                return (200, answer)
            return None
        return listing

    def interrupt(_seconds):
        os.kill(os.getpid(), signal.SIGINT)

    prompt_file = os.path.join(sandbox, "prompt.txt")
    with open(prompt_file, "wb") as handle:
        handle.write(fx["prompt"].encode("utf-8"))
    stale_templates = os.path.join(sandbox, "stale-templates")
    shutil.copytree(templates, stale_templates, dirs_exist_ok=True)
    with open(os.path.join(stale_templates, f"{i2v_packages['breaktest']}.json"), "a", encoding="utf-8") as handle:
        handle.write(" ")
    empty_pack = os.path.join(sandbox, "empty-pack")
    os.makedirs(empty_pack, exist_ok=True)
    with open(os.path.join(empty_pack, "pack_hash.py"), "w", encoding="utf-8") as handle:
        handle.write("def pack_sha256(root):\n    raise ValueError(root + ' holds no pack files')\n")
    empty_templates = os.path.join(sandbox, "empty-templates")
    os.makedirs(empty_templates, exist_ok=True)
    blocker = os.path.join(sandbox, "a-file")
    with open(blocker, "w", encoding="utf-8") as handle:
        handle.write("not a directory")

    base = ["--cockpit", f"http://127.0.0.1:{port}", "--image-sha", fx["imageSha"], "--seed", str(fx["seed"]),
            "--templates", templates, "--poll-seconds", "5"]
    by_file = base + ["--prompt-file", prompt_file]
    inline = base + ["--prompt", fx["prompt"]]
    song = ["--lane", "a2v", "--song-sha", a2v["songSha"], "--audio-start", str(a2v["audioStart"])]

    def taps_value(receipt):
        for event in receipt["history"]:
            if event["eventKey"] == "measurements:cockpit-taps:v1":
                return event["payload"]["measurements"][0]["value"]
        raise AssertionError("the recorded receipt has no taps event to change")

    def on_taps(takes, change):
        def apply(run_id, receipt):
            if run_id in [ids[take] for take in takes]:
                change(taps_value(receipt))
            return None
        return apply

    def other_pack(value):
        value["pack"] = {**(value.get("pack") or {}), "sha256": "f" * 64}

    def only_stage1(value):
        value["streams"] = [stream for stream in value["streams"] if stream.get("label") != "stage2"]

    def certified(lane, scope="video+audio"):
        def check(record):
            problems = []
            gate = fx["lanes"][lane]["packages"]
            if record.get("schema") != "prism-parity/v3":
                problems.append(f"schema {record.get('schema')}")
            if record.get("certifies") != [gate["prism"]]:
                problems.append(f"certifies {record.get('certifies')}, not [{gate['prism']}]")
            if record.get("scope") != scope:
                problems.append(f"a PASS scoped {record.get('scope')!r}, not {scope!r}")
            audio_checks = tuple(record.get("checks", {}).get(name) for name in ("audioReproducible", "audioObserveIsTwin", "audioArmIsTwin", "audioBreakTestDiffers"))
            if scope == "video+audio" and audio_checks != (True, True, True, True):
                problems.append(f"a video+audio PASS whose audio checks are {record.get('checks')}")
            if scope == "video+audio" and ("no audio claim" in record.get("reason", "") or "no audio claim" in record.get("audio", "")):
                problems.append(f"a video+audio PASS that makes no audio claim: {record.get('reason')!r} / {record.get('audio')!r}")
            if (record.get("gated") or {}).get("clipAudioFromSampler") is not fx["lanes"][lane]["clipAudioFromSampler"]:
                problems.append(f"the verdict says the clip's audio is the sampler's: {(record.get('gated') or {}).get('clipAudioFromSampler')}, the gate says {fx['lanes'][lane]['clipAudioFromSampler']}")
            repeat = (record.get("runs") or {}).get("repeat") or {}
            twin = (record.get("runs") or {}).get("twin") or {}
            if repeat.get("lineage") != {"packageId": gate["twin"], "parentRunId": twin.get("runId"), "relation": "retry-of"}:
                problems.append(f"the repeat is not recorded as the twin's Reproduce: {repeat.get('lineage')}")
            gated = record.get("gated") or {}
            if (gated.get("lane"), gated.get("twin"), gated.get("prism"), gated.get("breakTest")) != (lane, gate["twin"], gate["prism"], gate["breaktest"]):
                problems.append(f"the verdict names {gated.get('lane')}/{gated.get('twin')}/{gated.get('prism')}/{gated.get('breakTest')}")
            taps = gated.get("cockpitTaps") or {}
            if not taps.get("expected") or set(taps.get("loaded", {}).values()) != {taps["expected"]}:
                problems.append(f"the verdict does not tie the pass to one pack: {taps}")
            if set(gated.get("expectedRevisions", {}).values()) != {fx["revisions"][gate[key]] for key in ("twin", "prism", "breaktest")}:
                problems.append(f"the verdict does not name the revisions it POSTed: {gated.get('expectedRevisions')}")
            return problems
        return check

    def uncertified(record):
        return [] if record.get("certifies") == [] else [f"a verdict that is not PASS certifies {record.get('certifies')}"]

    def names_the_older_pack(record):
        taps = (record.get("gated") or {}).get("cockpitTaps") or {}
        problems = uncertified(record)
        if "f" * 64 not in set(taps.get("loaded", {}).values()) or not taps.get("expected") or taps.get("expected") == "f" * 64:
            problems.append(f"the verdict does not show the loaded pack beside the expected one: {taps}")
        return problems

    def failed_on(*words, scope="video+audio"):
        """A verdict that certifies nothing, names why, and records the streams the twin reproduced."""
        def check(record):
            problems = uncertified(record)
            for word in words:
                if word not in record.get("reason", ""):
                    problems.append(f"the reason does not name {word}: {record.get('reason')!r}")
            if record.get("scope") != scope:
                problems.append(f"scope {record.get('scope')!r}, not {scope!r}")
            return problems
        return check

    def video_only(record):
        """The Spark's first i2v gate, judged by v3: a PASS for video, and no audio claim."""
        problems = certified("i2v", scope="video")(record)
        expected = f"not reproducible across runs of one recipe (twin {MEASURED['twin'][1]} vs repeat {MEASURED['repeat'][1]}); no audio claim"
        if record.get("audio") != expected:
            problems.append(f"the audio field says {record.get('audio')!r}")
        checks = record.get("checks") or {}
        if (checks.get("audioReproducible"), checks.get("audioObserveIsTwin"), checks.get("audioArmIsTwin"), checks.get("audioBreakTestDiffers")) != (False, None, None, None):
            problems.append(f"a video-only PASS records its audio as {checks}")
        if (checks.get("videoObserveIsTwin"), checks.get("videoArmIsTwin"), checks.get("videoReproducible")) != (True, True, True):
            problems.append(f"a video-only PASS records its video as {checks}")
        if "no audio claim" not in record.get("reason", "") or "failed checks" in record.get("reason", ""):
            problems.append(f"the reason reads {record.get('reason')!r}")
        return problems

    def bench_video(value):
        return lambda event: event["payload"]["measurements"][0]["value"].__setitem__("sha256", value)

    def no_audio_stream(event):
        """What the cockpit writes for a take with no audio stream (lib/lab/lab-settle-evidence-server.ts)."""
        measurement = event["payload"]["measurements"][1]
        measurement["value"] = None
        measurement["visibilityLimits"] = {"note": "The take has no audio stream."}

    def digests(*changes, lane="i2v"):
        """Set decoded digests in recorded receipts: (take, "video" or "audio", sha256 or None for no audio stream), one fact each."""
        def apply(run_id, receipt):
            for take, stream, value in changes:
                if run_id == run_ids(lane)[take]:
                    if value is None:
                        mutate_event(receipt, BENCH, no_audio_stream)
                        continue
                    index = 0 if stream == "video" else 1
                    mutate_event(receipt, BENCH, lambda event, i=index, v=value: event["payload"]["measurements"][i]["value"].__setitem__("sha256", v))
            return None
        return apply

    measured = digests(*[(take, stream, MEASURED[take][index]) for take in MEASURED for index, stream in enumerate(("video", "audio"))])
    no_repeat_audio = ("repeat", "audio", "b" * 64)
    twin_audio = next(e for e in fx["receipts"][ids["twin"]]["history"] if e["eventKey"] == BENCH)["payload"]["measurements"][1]["value"]["sha256"]

    def no_audio_claim(scope, audio, checks_expected=(None, None, None, None), lane="i2v"):
        """A PASS scoped to video whose `audio` sentence is exactly `audio` and whose audio checks are as given."""
        def check(record):
            problems = certified(lane, scope=scope)(record)
            if record.get("audio") != audio:
                problems.append(f"the audio field says {record.get('audio')!r}, not {audio!r}")
            checks = record.get("checks") or {}
            recorded = tuple(checks.get(name) for name in ("audioReproducible", "audioObserveIsTwin", "audioArmIsTwin", "audioBreakTestDiffers"))
            if recorded != checks_expected:
                problems.append(f"its audio checks are {recorded}, not {checks_expected}")
            if "no audio claim" not in record.get("reason", "") or "failed checks" in record.get("reason", ""):
                problems.append(f"the reason reads {record.get('reason')!r}")
            return problems
        return check

    a2v_twin_audio = next(e for e in fx["receipts"][a2v["takes"]["twin"]]["history"] if e["eventKey"] == BENCH)["payload"]["measurements"][1]["value"]["sha256"]
    song_passthrough = (f"not assessed: the a2v clip's audio is its input song (LoadAudio, TrimAudioDuration, CreateVideo), not the "
                        f"sampled audio latent, which no node decodes, so its digest (twin {a2v_twin_audio}) cannot see the taps; no audio claim")

    def break_batches(sizes):
        def change(event):
            for stream in event["payload"]["measurements"][0]["value"]["streams"]:
                if "breakTestForwardBatchSizes" in stream:
                    stream["breakTestForwardBatchSizes"] = sizes
        return change

    plan = [
        Scenario("pass", "PASS", by_file, queue=[busy, unreachable, planning_only, idle], listing=running_once("observe"), check=certified("i2v")),
        # The a2v clip's audio is the song passed through, never the sampler's: a PASS there is a video claim.
        Scenario("a2v pass", "PASS", inline + song, check=no_audio_claim("video", song_passthrough, lane="a2v")),
        Scenario("a2v: the break-test's audio differs, and the song is still no audio evidence", "PASS", inline + song,
                 receipt=digests(("breaktest", "audio", "c" * 64), lane="a2v"), check=no_audio_claim("video", song_passthrough, lane="a2v")),
        Scenario("an a2v lane without a song", "ERROR", inline + ["--lane", "a2v"]),
        Scenario("an i2v lane given a song", "ERROR", inline + ["--song-sha", a2v["songSha"]]),
        Scenario("a pack under review that cannot be hashed", "ERROR", inline + ["--pack-dir", empty_pack]),
        Scenario("ComfyUI still running an older pack", "INCONCLUSIVE", inline,
                 receipt=on_taps(["observe", "arm", "breaktest"], other_pack), check=names_the_older_pack),
        Scenario("a pack that changed between two takes", "INCONCLUSIVE", inline,
                 receipt=on_taps(["breaktest"], other_pack), check=names_the_older_pack),
        Scenario("hooked ComfyUI sources that do not match", "INCONCLUSIVE", inline,
                 receipt=on_taps(["arm"], lambda value: value.__setitem__("comfyuiSources", {"match": False, "mismatched": [{"path": "comfy/samplers.py", "expected": "a", "actual": "b"}], "checked": 15})),
                 check=uncertified),
        Scenario("a pack that did not verify its own files", "INCONCLUSIVE", inline,
                 receipt=on_taps(["observe"], lambda value: value.__setitem__("packVerified", False)), check=uncertified),
        Scenario("a take that recorded one stage", "INCONCLUSIVE", inline, receipt=on_taps(["arm"], only_stage1), check=uncertified),
        Scenario("a tap file that did not re-hash", "INCONCLUSIVE", inline,
                 receipt=on_taps(["arm"], lambda value: value.update({"cockpitVerified": False, "cockpitProblems": ["stage1/arm-deaf/eval-000.safetensors does not re-hash to its manifest sha256"]})),
                 check=uncertified),
        Scenario("a tapped take that is not its twin", "FAIL", inline,
                 receipt=only("arm", lambda r: mutate_event(r, "measurements:lab-bench:v1", bench_video("0" * 64))), check=failed_on("videoArmIsTwin")),
        Scenario("the break-test decodes to the twin", "GATE-BLIND", inline,
                 receipt=only("breaktest", lambda r: mutate_event(r, "measurements:lab-bench:v1", bench_video(twin_video))), check=failed_on("breakTestDiffers")),
        # prism-parity/v3: the twin's repeat is the baseline each stream is judged against.
        Scenario("the Spark's first i2v gate (2026-09-27): audio that does not reproduce", "PASS", inline, receipt=measured, check=video_only),
        Scenario("audio that reproduces, and the observed take's audio differs", "FAIL", inline,
                 receipt=digests(("observe", "audio", "a" * 64)), check=failed_on("audioObserveIsTwin")),
        Scenario("audio that reproduces, and the arm's audio differs", "FAIL", inline,
                 receipt=digests(("arm", "audio", "a" * 64)), check=failed_on("audioArmIsTwin")),
        Scenario("the observed take's video differs", "FAIL", inline,
                 receipt=digests(("observe", "video", "0" * 64)), check=failed_on("videoObserveIsTwin")),
        Scenario("audio that does not reproduce, and the arm's video differs", "FAIL", inline,
                 receipt=digests(no_repeat_audio, ("arm", "video", "0" * 64)), check=failed_on("videoArmIsTwin", "no audio claim", scope="video")),
        Scenario("no take has an audio stream", "PASS", inline,
                 receipt=digests(*[(take, "audio", None) for take in ("twin", "observe", "arm", "breaktest", "repeat")]),
                 check=no_audio_claim("video", "not assessed: neither the twin nor its repeat has an audio stream; no audio claim")),
        Scenario("the twin has an audio stream and its repeat none", "PASS", inline, receipt=digests(("repeat", "audio", None)),
                 check=no_audio_claim("video", f"not reproducible across runs of one recipe (twin {twin_audio} vs repeat no audio stream); no audio claim", (False, None, None, None))),
        Scenario("audio that reproduces, and a break-test whose audio decodes to the twin's", "PASS", inline,
                 receipt=digests(("breaktest", "audio", twin_audio)),
                 check=no_audio_claim("video", f"reproducible across runs of one recipe (twin {twin_audio} == repeat {twin_audio}), but the break-test's audio decoded "
                                               f"to the twin's too ({twin_audio}), so the gate could not be shown to see an audio mistake; no audio claim", (True, True, True, False))),
        Scenario("audio that does not reproduce, and a break-test that decodes to the twin's video", "GATE-BLIND", inline,
                 receipt=digests(no_repeat_audio, ("breaktest", "video", twin_video), ("breaktest", "audio", "c" * 64)),
                 check=failed_on("breakTestDiffers", "no audio claim", scope="video")),
        Scenario("a twin that does not reproduce its own video", "INCONCLUSIVE", inline,
                 receipt=digests(("repeat", "video", "1" * 64)), check=failed_on("videoReproducible", scope=None)),
        Scenario("a repeat that is not the twin's Reproduce", "INCONCLUSIVE", inline,
                 listing=lambda run_id, _c, answer: (200, {**answer, "run": {**answer["run"], "relation": "variant-of"}}) if run_id == ids["repeat"] else None,
                 check=failed_on("repeatReproducesTwin")),
        Scenario("a Reproduce the cockpit refuses", "INCOMPLETE", inline,
                 post=lambda path, _body: (409, {
                     "error": "Reproduce refuses: the weights ltx25-lab-i2v-two-stage pins now (manifest 0123456789ab) are not the weights this Run loaded (ba9876543210).",
                     "code": "source-conflict",
                 }) if REPRODUCE.fullmatch(path) else None,
                 check=failed_on("the repeat take was refused (409): Reproduce refuses", scope=None)),
        Scenario("a stage-2 seed that moved", "INCONCLUSIVE", inline,
                 receipt=only("observe", lambda r: mutate_event(r, "executed-graph:terminal", lambda e: e["payload"]["graph"]["1109"]["inputs"].__setitem__("noise_seed", 43)))),
        Scenario("a different memory policy", "INCONCLUSIVE", inline,
                 listing=lambda run_id, _c, answer: (200, {**answer, "run": {**answer["run"], "memoryPolicy": {"id": "d0"}}}) if run_id == ids["arm"] else None),
        Scenario("a break-test that did not batch", "INCONCLUSIVE", inline,
                 receipt=only("breaktest", lambda r: mutate_event(r, "measurements:cockpit-taps:v1", break_batches([[1, 1]] * 3)))),
        Scenario("a tap folder that never arrived", "INCONCLUSIVE", inline,
                 receipt=only("observe", lambda r: (drop_event(r, "measurements:cockpit-taps:v1"), r["history"].append({
                     "eventKey": "measurements:cockpit-taps:v1:failed", "state": "failed", "link": "measurements",
                     "payload": {"reason": "No Prism taps were recorded for this take: no manifest.json", "evidence": {}}})))),
        Scenario("a digest that failed", "INCONCLUSIVE", inline,
                 receipt=only("twin", lambda r: (drop_event(r, "measurements:lab-bench:v1"), r["history"].append({
                     "eventKey": "measurements:lab-bench:v1:failed", "state": "failed", "link": "measurements",
                     "payload": {"reason": "The decoded-planes digest could not be measured: ffmpeg is missing", "evidence": {}}})))),
        Scenario("no digest at all", "INCONCLUSIVE", inline, receipt=only("twin", lambda r: drop_event(r, "measurements:lab-bench:v1"))),
        Scenario("no executed graph", "INCONCLUSIVE", inline, receipt=only("twin", lambda r: drop_event(r, "executed-graph:terminal"))),
        Scenario("a take the guardian refused", "INCOMPLETE", inline,
                 listing=listing_status("arm", "failed", "The residency guardian refused this load: not enough free memory.")),
        Scenario("a take stopped with no reason", "INCOMPLETE", inline, listing=listing_status("twin", "stopped", None)),
        Scenario("a deployed tree that pins another revision", "INCOMPLETE",
                 ["--cockpit", f"http://127.0.0.1:{port}", "--image-sha", fx["imageSha"], "--seed", str(fx["seed"]), "--templates", stale_templates, "--prompt", fx["prompt"]]),
        Scenario("an admission without one Run id", "ERROR", inline, post=lambda _path, _body: (202, {"runs": []})),
        Scenario("a take that never finishes", "INCOMPLETE", inline + ["--run-timeout-minutes", "1"],
                 listing=lambda run_id, _c, answer: (200, {**answer, "run": {**answer["run"], "status": "running"}})),
        Scenario("a card that never goes idle", "INCOMPLETE", inline + ["--idle-timeout-minutes", "1"], queue=[busy]),
        Scenario("a cockpit that is not there", "ERROR",
                 ["--cockpit", f"http://127.0.0.1:{closed_port}", "--image-sha", fx["imageSha"], "--prompt", fx["prompt"], "--templates", templates]),
        Scenario("a queue answer that is not JSON", "ERROR", inline, queue_raw=(200, b"<html>proxy error</html>")),
        Scenario("a queue that answers 503", "ERROR", inline, queue_raw=(503, {"error": "starting"})),
        Scenario("a listing that answers 500", "ERROR", inline, listing=lambda run_id, _c, _a: (500, {"error": "database locked"})),
        Scenario("a receipt that is not available", "ERROR", inline,
                 receipt=lambda run_id, _r: (404, {"status": "unavailable", "unavailableReason": "run-not-found"})),
        Scenario("a checkout with no templates", "ERROR",
                 ["--cockpit", f"http://127.0.0.1:{port}", "--image-sha", fx["imageSha"], "--prompt", fx["prompt"], "--templates", empty_templates]),
        Scenario("a receipt of another shape", "ERROR", inline,
                 receipt=only("twin", lambda r: mutate_event(r, "measurements:lab-bench:v1", lambda e: e["payload"].pop("measurements")))),
        Scenario("a signal mid-run", "INTERRUPTED", inline, queue=[busy, idle], on_sleep=interrupt),
        Scenario("an --out that cannot be made", "ERROR", inline),
    ]

    text_base = ["--cockpit", f"http://127.0.0.1:{port}", "--seed", str(fx["seed"]), "--templates", templates,
                 "--poll-seconds", "5", "--prompt-file", prompt_file]
    t2v = text_base + ["--lane", "t2v"]
    adapter = fx["lanes"]["t2v-adapter"]
    t2va = text_base + ["--lane", "t2v-adapter", "--adapter-sha", adapter["adapterSha"], "--adapter-strength", str(adapter["adapterStrength"])]

    def t2v_only(lane, take, change):
        def apply(run_id, receipt):
            if run_id == run_ids(lane)[take]:
                change(receipt)
            return None
        return apply

    def linked(receipt, link):
        return next(event["payload"] for event in receipt["history"] if event.get("link") == link and event.get("state") == "present")

    def coherent_slot(receipt, name, value):
        slot = next(slot for slot in linked(receipt, "declared-bindings")["slots"] if slot["name"] == name)
        slot["expected"] = value
        for link in ("submitted-graph", "executed-graph"):
            node = linked(receipt, link)["graph"]
            for part in slot["path"][:-1]:
                node = node[part]
            node[slot["path"][-1]] = value

    def configuration_scoped(lane):
        check = certified(lane)
        def verify(record):
            problems = check(record)
            configs = [record["runs"][take].get("configuration") for take in ("twin", "observe", "arm", "breaktest", "repeat")]
            if not configs[0] or any(config != configs[0] for config in configs):
                problems.append("PASS has no identical recorded composed configuration")
            if lane == "t2v-adapter":
                if record.get("request", {}).get("adapterSha256") != adapter["adapterSha"] or record["request"].get("adapterStrength") != adapter["adapterStrength"]:
                    problems.append("PASS does not name the selected adapter and strength")
            return problems
        return verify

    plan.extend([
        Scenario("t2v pass", "PASS", t2v, check=configuration_scoped("t2v")),
        Scenario("t2v-adapter pass", "PASS", t2va, check=configuration_scoped("t2v-adapter")),
        Scenario("text lane rejects image", "ERROR", t2v + ["--image-sha", fx["imageSha"]]),
        Scenario("text lane rejects song", "ERROR", t2v + ["--song-sha", a2v["songSha"]]),
        Scenario("text lane rejects audio slice", "ERROR", t2v + ["--audio-start", "1"]),
        Scenario("plain text lane rejects adapter", "ERROR", t2v + ["--adapter-sha", adapter["adapterSha"]]),
        Scenario("plain text lane rejects adapter strength", "ERROR", t2v + ["--adapter-strength", "2"]),
        Scenario("image lane requires image", "ERROR", text_base + ["--lane", "i2v"]),
        Scenario("image lane rejects adapter", "ERROR", inline + ["--adapter-sha", adapter["adapterSha"]]),
        Scenario("adapter lane requires sha", "ERROR", text_base + ["--lane", "t2v-adapter"]),
        *[Scenario("adapter rejects " + label, "ERROR", t2va + args) for label, args in [
            ("short sha", ["--adapter-sha", "abc"]), ("nonhex sha", ["--adapter-sha", "z" * 64]),
            ("zero strength", ["--adapter-strength", "0"]), ("oversized strength", ["--adapter-strength", "2.1"]),
            ("nan strength", ["--adapter-strength", "nan"]) ]],
    ])
    for lane, args in [("t2v", t2v), ("t2v-adapter", t2va)]:
        cases = [
            ("foreign receipt", lambda r: r.__setitem__("runId", "foreign")),
            ("missing bindings", lambda r: r.__setitem__("history", [e for e in r["history"] if e.get("link") != "declared-bindings"])),
            ("duplicate bindings", lambda r: r["history"].extend([copy.deepcopy(e) for e in r["history"] if e.get("link") == "declared-bindings"])),
            ("wrong package", lambda r: linked(r, "workflow-package").__setitem__("packageId", "foreign")),
            ("wrong revision", lambda r: linked(r, "workflow-package").__setitem__("revisionId", "foreign@sha256:" + "a" * 64)),
            ("executed graph drift", lambda r: linked(r, "executed-graph")["graph"]["1007"]["inputs"].__setitem__("text", "different")),
            ("binding value drift", lambda r: linked(r, "declared-bindings")["slots"][0].__setitem__("expected", "different")),
            ("binding path missing", lambda r: linked(r, "declared-bindings")["slots"][0].__setitem__("path", ["absent"])),
            ("request geometry drift", lambda r: coherent_slot(r, "width", 1024)),
            ("request prompt drift", lambda r: coherent_slot(r, "prompt", "another kettle")),
            ("manifest absent", lambda r: linked(r, "workflow-package")["modelManifest"].pop("manifestSha256")),
            ("composed manifest drift", lambda r: linked(r, "workflow-package")["modelManifest"].__setitem__("manifestSha256", "0" * 64)),
            ("nonobserver config drift", lambda r: coherent_slot(r, "negativePrompt", "different")),
        ]
        for label, change in cases:
            plan.append(Scenario(lane + " " + label, "INCONCLUSIVE", args, receipt=t2v_only(lane, "arm", change), check=uncertified))
    for label, change in [
        ("weight digest", lambda r: next(a for a in linked(r, "workflow-package")["modelManifest"]["artifacts"] if a["role"] == "subject-adapter").__setitem__("sha256", "8" * 64)),
        ("weight locator", lambda r: next(a for a in linked(r, "workflow-package")["modelManifest"]["artifacts"] if a["role"] == "subject-adapter").__setitem__("locator", "loras/other.safetensors")),
        ("strength", lambda r: coherent_slot(r, "adapterStrength", 1.2)),
        ("bound adapter", lambda r: coherent_slot(r, "adapter", "cockpit/" + "8" * 64 + ".safetensors")),
        ("adapter absent", lambda r: linked(r, "workflow-package")["modelManifest"].__setitem__("artifacts", [a for a in linked(r, "workflow-package")["modelManifest"]["artifacts"] if a["role"] != "subject-adapter"])),
    ]:
        plan.append(Scenario("adapter " + label + " drift", "INCONCLUSIVE", t2va, receipt=t2v_only("t2v-adapter", "arm", change), check=uncertified))
    plan.extend([
        Scenario("all text takes drift from requested geometry", "INCONCLUSIVE", t2v,
                 receipt=lambda _run, r: coherent_slot(r, "width", 1024), check=uncertified),
        Scenario("all text takes drift from requested prompt", "INCONCLUSIVE", t2v,
                 receipt=lambda _run, r: coherent_slot(r, "prompt", "another kettle"), check=uncertified),
        Scenario("all adapter takes drift from requested strength", "INCONCLUSIVE", t2va,
                 receipt=lambda _run, r: coherent_slot(r, "adapterStrength", 1.2), check=uncertified),
    ])
    return plan, blocker


def run_scenario(module, scenario: Scenario, sandbox: str, index: int, blocker: str) -> dict:
    global CURRENT
    CURRENT = scenario
    clock = {"now": 0.0}
    module.CLOCK = lambda: clock["now"]

    def sleep(seconds):
        clock["now"] += seconds
        if scenario.on_sleep:
            scenario.on_sleep(seconds)

    module.SLEEP = sleep
    out = os.path.join(blocker, "out") if scenario.name == "an --out that cannot be made" else os.path.join(sandbox, f"out-{index:02d}")
    argv = [*scenario.argv, "--out", out]
    buffer = io.StringIO()
    problems = []
    try:
        with contextlib.redirect_stdout(buffer):
            code = module.main(argv)
    except BaseException as error:  # the harness must never let one out; if it does, that is the finding
        code = None
        problems.append(f"main raised {type(error).__name__}: {error}")
    stdout = buffer.getvalue()
    completion = [line for line in stdout.splitlines() if module.COMPLETION in line]
    if len(completion) != 1:
        problems.append(f"{len(completion)} completion lines")
    elif f"verdict={scenario.expect} " not in completion[0] + " ":
        problems.append(f"completion line says {completion[0]!r}, expected verdict {scenario.expect}")
    verdict_file = os.path.join(out, "prism-parity-verdict.json")
    if scenario.name == "an --out that cannot be made":
        if "file=unwritable" not in (completion[0] if completion else ""):
            problems.append("an unwritable --out must still end with a completion line naming why")
    else:
        try:
            with open(verdict_file, encoding="utf-8") as handle:
                record = json.load(handle)
            if record["verdict"] != scenario.expect:
                problems.append(f"verdict file says {record['verdict']}")
            with open(os.path.join(out, "prism-parity.log"), encoding="utf-8") as handle:
                if module.COMPLETION not in handle.read():
                    problems.append("the log has no completion line")
            if not os.path.isfile(os.path.join(out, "prism-parity-verdict.txt")):
                problems.append("no .txt verdict")
        except (OSError, ValueError, KeyError) as error:
            problems.append(f"verdict file unreadable: {error}")
    if (code == 0) != (scenario.expect == "PASS"):
        problems.append(f"exit code {code} for {scenario.expect}")
    if scenario.check and scenario.name != "an --out that cannot be made":
        try:
            with open(verdict_file, encoding="utf-8") as handle:
                problems.extend(scenario.check(json.load(handle)))
        except (OSError, ValueError) as error:
            problems.append(f"verdict file unreadable for its check: {error}")
    return {"name": scenario.name, "expect": scenario.expect, "code": code, "posted": len(scenario.posted), "problems": problems}


def main(argv) -> int:
    global FIXTURES
    if len(argv) != 3:
        print("usage: lab-prism-parity-smoke.py FIXTURES.json SANDBOX_DIR", file=sys.stderr)
        return 2
    with open(argv[1], encoding="utf-8") as handle:
        FIXTURES = json.load(handle)
    sandbox = os.path.abspath(argv[2])
    os.makedirs(sandbox, exist_ok=True)

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    probe = socket.socket()
    probe.bind(("127.0.0.1", 0))
    closed_port = probe.getsockname()[1]
    probe.close()

    sys.settrace(tracer)
    spec = importlib.util.spec_from_file_location("lab_prism_parity_under_test", HARNESS)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    results = []
    posted_for_admission = {}
    try:
        plan, blocker = scenarios(sandbox, server.server_address[1], closed_port, FIXTURES["templates"])
        for index, scenario in enumerate(plan):
            result = run_scenario(module, scenario, sandbox, index, blocker)
            results.append(result)
            if scenario.name == "pass":
                posted_for_admission["i2v"] = scenario.posted
            if scenario.name in ("a2v pass", "t2v pass", "t2v-adapter pass"):
                posted_for_admission[scenario.name.removesuffix(" pass")] = scenario.posted
        # argparse's two exits, and the script run as a script.
        with contextlib.redirect_stdout(io.StringIO()) as usage, contextlib.redirect_stderr(io.StringIO()):
            help_code = module.main(["--help"])
            bad_code = module.main([])
            saved = sys.argv
            sys.argv = [HARNESS, "--help"]
            try:
                runpy.run_path(HARNESS, run_name="__main__")
                script_exit = None
            except SystemExit as exit_:
                script_exit = exit_.code
            finally:
                sys.argv = saved
        text = usage.getvalue()
        results.append({
            "name": "argparse and __main__",
            "expect": "USAGE/ERROR",
            "code": [help_code, bad_code, script_exit],
            "posted": 0,
            "problems": [] if (help_code, bad_code, script_exit) == (0, 2, 0) and text.count("verdict=USAGE") == 2 and "verdict=ERROR file=none" in text else [f"argparse exits {help_code}, {bad_code}, {script_exit}"],
        })
    finally:
        sys.settrace(None)
        server.shutdown()

    missing = sorted(executable_lines(HARNESS) - executed)
    by_name = {result["name"]: result for result in results}
    for name in ("pass", "a2v pass", "t2v pass", "t2v-adapter pass"):
        if by_name.get(name, {}).get("posted") != 5:
            by_name.setdefault(name, {"problems": []})["problems"].append(f"{name} did not post exactly five takes")
    refused = by_name.get("a take the guardian refused")
    if refused and refused["posted"] != 3:
        refused["problems"].append(f"after a refusal the harness posted {refused['posted']} takes; it must stop at 3 and never re-admit")
    with open(os.path.join(sandbox, "posted.json"), "w", encoding="utf-8") as handle:
        json.dump(posted_for_admission, handle, indent=1)
    failed = [result for result in results if result["problems"]]
    report = {"scenarios": results, "missingLines": missing, "executedLines": len(executed), "ok": not failed and not missing}
    print(json.dumps(report))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
