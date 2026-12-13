#!/usr/bin/env python3
"""THE PRISM'S PARITY GATE, run on the Spark through the cockpit (2026-09-27).

Nothing cockpit-taps records is called observational until this passes FOR
ITS LANE. It asks one question with five takes, one at a time, through the
cockpit's own queue, all from ONE start picture (and, on the a2v lane, ONE
song slice), ONE prompt and ONE seed:

  --lane i2v (the default)
    twin        ltx25-lab-i2v-two-stage                   the untapped Lab fork at House
    observe     ltx25-lab-prism-i2v-two-stage             the same graph observed, every arm off
    arm         ltx25-lab-prism-i2v-two-stage, one arm    the observer plus one arm (DEAF by default)
    breaktest   ltx25-lab-prism-i2v-two-stage-breaktest   the real pass batched with the NEGATIVE arm
    repeat      the twin again, by the Lab's Reproduce    the untapped baseline: what one recipe does twice
  --lane a2v (--song-sha, --audio-start)
    twin        ltx25-a2v                                 the production audio-to-video lane
    observe     ltx25-lab-prism-a2v                       observed, every arm off
    arm         ltx25-lab-prism-a2v, one arm              the observer plus one arm
    breaktest   ltx25-lab-prism-a2v-breaktest             the real pass batched with the NEGATIVE arm
    repeat      the twin again, by the Lab's Reproduce    the untapped baseline

WHY A REPEAT (prism-parity/v3, 2026-09-27). The first run of this gate on the
Spark (i2v, seed 424242) read FAIL on audio alone: every take's video decoded
to the same planes, and every take's audio, the untapped twin's own Reproduce
included, decoded to different bytes (docs/MEASURED_REFERENCE.md §8ce). v2
compared audio as if one recipe reproduced it, and it does not. So the repeat
is POST /api/lab/runs/<twin>/reproduce (same revision, bindings, seed and
input bytes, recorded `retry-of` the twin, which the harness reads back), and
it is taken LAST, so the baseline spans the tapped takes. Each stream is
compared only where the twin reproduces it:

  video   the twin must reproduce its own video (else INCONCLUSIVE: nothing
          is assessable), and both tapped takes must decode to it (else FAIL)
  audio   compared only when the lane's clip carries the SAMPLER's audio and
          the twin and its repeat have an audio stream. When the twin
          reproduces its audio, both tapped takes must decode to it too (else
          FAIL), and a PASS covers video AND audio (scope "video+audio") only
          if the break-test's audio also differs from the twin's, so the audio
          comparison is shown able to see a mistake. In every other case the
          PASS covers VIDEO ONLY (scope "video") and its `audio` field says why:
            - the a2v lane: its clip's audio is the input song (LoadAudio,
              TrimAudioDuration, CreateVideo); the sampled audio latent is
              decoded by no node, so the audio digest compares the song with
              itself and cannot see the taps (LANES clipAudioFromSampler)
            - neither the twin nor its repeat has an audio stream
            - the twin's audio did not reproduce (both digests named)
            - the break-test's audio decoded to the twin's
          The audio checks are recorded as null where audio is not compared.

ONE GATE PER LANE. The a2v graph differs from the i2v fork exactly where
parity could (the song pinned by SetLatentNoiseMask, another latent, the song
through TrimAudioDuration), so a verdict names its lane and packages and
certifies those alone (lib/comfy/ltx25-lab-prism-packages.ts LAB_PRISM_GATES,
which tests/lab-prism-parity-harness.test.mjs holds equal to LANES here).

It reads every answer from the Runs' own Generation Receipts: the seeds from
the EXECUTED graph (RandomNoise 1025 and 1109; AGENTS.md: the seed you set is
not always the seed that rendered), the decoded-planes digests from
`measurements:lab-bench:v1`, the taps from `measurements:cockpit-taps:v1`, and
the memory policy each Run loaded under (and the repeat's `retry-of` lineage)
from its Lab listing.

WHICH CODE IT CERTIFIES. The pack under review is this checkout's
comfy-nodes/cockpit-taps, hashed here by the pack's own pack_hash.py. Every
tapped take's receipt must say ComfyUI LOADED exactly that hash, that the
ComfyUI sources the pack hooks matched what it was built against, that the
pack verified its own files, and that both stages were recorded. A ComfyUI
still running an older pack (its restart deferred because a render was in
flight), or a pack that changed between two takes, is INCONCLUSIVE, with the
loaded and expected hashes in the verdict.

  PASS          observe and arm decode to exactly the twin's video planes (and,
                when audio is compared and reproduces, its audio), every take ran
                the same seeds, memory policy and decoder, the repeat is the
                twin's own Reproduce and reproduced its video, the taps
                re-hashed and came from this checkout's pack under matching
                ComfyUI sources, AND the break-test really batched and did NOT
                decode to the twin's video planes. `scope` says which streams
                the PASS covers ("video+audio" only when audio was compared,
                reproduced, and the break-test's audio differed; else "video")
  FAIL          comparable takes, and a tapped take is not its twin (video, or
                audio where audio is compared and the twin reproduces it)
  GATE-BLIND    the break-test batched and still decoded to the twin's video
                planes: this gate cannot see the mistake it exists for, so
                nothing passes (its audio differing is no evidence when audio
                does not reproduce)
  INCONCLUSIVE  the takes are not comparable (seeds, policy, decoder, a repeat
                that is not the twin's Reproduce, or a twin that does not
                reproduce its own video), a tap folder did not verify, a take
                ran another pack or unmatched ComfyUI sources or recorded one
                stage, or the break-test did not batch
  INCOMPLETE    a Run was refused or failed, or did not finish in time. The
                harness stops there and never re-admits (a guardian refusal is
                final: AGENTS.md)
  ERROR         the cockpit could not be read
  INTERRUPTED   stopped by a signal

What it touches: GET /api/queue, GET /api/lab/runs/<id>, GET /api/receipts/<id>,
POST /api/lab/runs and POST /api/lab/runs/<twin>/reproduce. Never ComfyUI,
never the database, and it writes no file outside --out (it reads this
checkout's templates and cockpit-taps, to hash them). Before each POST it waits
for /api/queue to show no GPU row (a Director planning pass is a CPU row and
does not hold the card), so it is one job at a time behind anything already
running. Package revisions are computed from the templates in this checkout;
if the cockpit pins another revision the POST is refused by name and the
harness stops, because the deployed tree is not this one.

EVERY exit path writes the verdict file (<out>/prism-parity-verdict.json and a
.txt beside it) and prints its completion line:

    PRISM-PARITY DONE verdict=<VERDICT> file=<path>

Usage (on the Spark, after the pack is installed and ComfyUI has loaded it):

    python3 scripts/lab-prism-parity.py --image-sha <sha256 in the Lab input store> \\
        --prompt-file prompt.txt --seed 424242 --out ~/prism-parity-i2v-$(date +%F)
    python3 scripts/lab-prism-parity.py --lane a2v --image-sha <picture> --song-sha <song> \\
        --audio-start 0 --prompt-file prompt.txt --seed 424242 --out ~/prism-parity-a2v-$(date +%F)

Standard library only. Smoke-tested with every line executed against faithful
stubs (scripts/lab-prism-parity-smoke.py, run by tests/lab-prism-parity-harness.test.mjs).
"""

from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import signal
import sys
import time
import urllib.error
import urllib.request

COMPLETION = "PRISM-PARITY DONE"
SCHEMA = "prism-parity/v3"
# What a PASS covers, exactly as lib/lab/lab-prism-taps-server.ts LAB_PRISM_PARITY_SCOPES
# names it in every tapped take's receipt (tests/lab-prism-parity-harness.test.mjs holds them equal).
SCOPE_VIDEO = "video"
SCOPE_VIDEO_AUDIO = "video+audio"
TAKES = ("twin", "observe", "arm", "breaktest", "repeat")
# Each lane's gate, exactly as lib/comfy/ltx25-lab-prism-packages.ts LAB_PRISM_GATES names it.
# clipAudioFromSampler: does the take's clip carry the SAMPLER's audio? The i2v fork's does
# (LTXVSeparateAVLatent's audio, LTXVAudioVAEDecode, CreateVideo). The a2v lane's carries the input
# song (LoadAudio, TrimAudioDuration, CreateVideo) and decodes the sampled audio latent nowhere, so
# its audio digest cannot see the taps and its gate makes no audio claim (tests/lab-prism-packages.test.mjs
# traces this by link in every template of both gates).
LANES = {
    "t2v": {"twin": "ltx25-lab-t2v-two-stage", "prism": "ltx25-lab-prism-t2v-two-stage", "breakTest": "ltx25-lab-prism-t2v-two-stage-breaktest", "clipAudioFromSampler": True},
    "t2v-adapter": {"twin": "ltx25-lab-t2v-two-stage-adapter", "prism": "ltx25-lab-prism-t2v-two-stage-adapter", "breakTest": "ltx25-lab-prism-t2v-two-stage-adapter-breaktest", "clipAudioFromSampler": True},
    "i2v": {"twin": "ltx25-lab-i2v-two-stage", "prism": "ltx25-lab-prism-i2v-two-stage", "breakTest": "ltx25-lab-prism-i2v-two-stage-breaktest", "clipAudioFromSampler": True},
    "a2v": {"twin": "ltx25-a2v", "prism": "ltx25-lab-prism-a2v", "breakTest": "ltx25-lab-prism-a2v-breaktest", "clipAudioFromSampler": False},
}
# Checks that measure what the audio digest can speak to: False narrows the scope, it fails nothing.
SCOPE_CHECKS = ("audioReproducible", "audioBreakTestDiffers")
STAGES = ("stage1", "stage2")
ARM_SLOTS = {
    "deaf": "prismArmDeaf",
    "mute": "prismArmMute",
    "unprompted": "prismArmUnprompted",
    "negative": "prismArmNegative",
    "probe": "prismArmProbe",
}
TERMINAL = ("succeeded", "failed", "stopped")
BENCH_KEY = "measurements:lab-bench:v1"
BENCH_FAILED_KEY = "measurements:lab-bench:v1:failed"
TAPS_KEY = "measurements:cockpit-taps:v1"
TAPS_FAILED_KEY = "measurements:cockpit-taps:v1:failed"
EXECUTED_KEY = "executed-graph:terminal"
STAGE1_NOISE = "1025"
STAGE2_NOISE = "1109"
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACK_DIR = os.path.join(REPO, "comfy-nodes", "cockpit-taps")

# Seams the smoke test replaces: time passes only when the harness waits.
SLEEP = time.sleep
CLOCK = time.monotonic


class Stop(Exception):
    """End the run now with this verdict and reason."""

    def __init__(self, verdict: str, reason: str):
        super().__init__(reason)
        self.verdict = verdict
        self.reason = reason


def parse_args(argv):
    parser = argparse.ArgumentParser(description="The Counterfactual Prism's parity gate, through the cockpit.")
    parser.add_argument("--cockpit", default="http://127.0.0.1:3000", help="the cockpit's base URL")
    parser.add_argument("--lane", choices=sorted(LANES), default="i2v", help="which lane's gate to run; a verdict certifies that lane alone")
    parser.add_argument("--image-sha", help="the start picture's SHA-256 in the Lab input store")
    parser.add_argument("--adapter-sha", help="t2v-adapter only: registered adapter SHA-256; trigger stays in your prompt")
    parser.add_argument("--adapter-strength", type=float, default=1.0)
    parser.add_argument("--song-sha", help="a2v only: the song's SHA-256 in the Lab input store")
    parser.add_argument("--audio-start", type=float, default=0.0, help="a2v only: where in the song the take begins, in seconds")
    prompt = parser.add_mutually_exclusive_group(required=True)
    prompt.add_argument("--prompt", help="the prompt, as bytes to bind")
    prompt.add_argument("--prompt-file", help="a file holding the prompt, read as UTF-8, bound byte for byte")
    parser.add_argument("--seed", type=int, default=424242)
    parser.add_argument("--width", type=int, default=1920)
    parser.add_argument("--height", type=int, default=1088)
    parser.add_argument("--duration", type=float, default=5.0)
    parser.add_argument("--fps", type=int, default=24)
    parser.add_argument("--arm", choices=sorted(ARM_SLOTS), default="deaf", help="the one arm the arm take turns on")
    parser.add_argument("--out", required=True, help="directory for the verdict and the log")
    parser.add_argument("--templates", default=os.path.join(REPO, "templates"))
    parser.add_argument("--pack-dir", default=PACK_DIR, help="the cockpit-taps source under review (its pack_hash.py hashes it)")
    parser.add_argument("--run-timeout-minutes", type=float, default=90.0)
    parser.add_argument("--idle-timeout-minutes", type=float, default=240.0)
    parser.add_argument("--poll-seconds", type=float, default=15.0)
    return parser.parse_args(argv)


class Harness:
    def __init__(self, args):
        self.args = args
        self.base = args.cockpit.rstrip("/")
        self.out = os.path.abspath(os.path.expanduser(args.out))
        self.log_path = os.path.join(self.out, "prism-parity.log")
        self.verdict_path = os.path.join(self.out, "prism-parity-verdict.json")
        self.runs = {}
        self.posted = []
        self.started = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        self.gate = LANES[args.lane]
        self.pack_expected = None
        # What a verdict covers, set by judge(); a run that ends before it compared nothing.
        self.scope = None
        self.audio = "not assessed: the run ended before the twin's repeat was measured; no audio claim"
        # Why a verdict makes no audio claim, appended to its reason; None when it makes one.
        self.audio_note = None

    # -- plumbing --------------------------------------------------------

    def log(self, line: str) -> None:
        stamped = f"{time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())} {line}"
        print(stamped, flush=True)
        try:
            with open(self.log_path, "a", encoding="utf-8") as handle:
                handle.write(stamped + "\n")
        except OSError:
            pass  # the line is on stdout; a log that cannot be written must not hide the verdict

    def request(self, method: str, path: str, body=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        headers = {"accept": "application/json"}
        if data is not None:
            headers["content-type"] = "application/json"
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=60) as response:
                status, text = response.status, response.read().decode("utf-8")
        except urllib.error.HTTPError as error:
            status, text = error.code, error.read().decode("utf-8")
        except (urllib.error.URLError, OSError) as error:
            raise Stop("ERROR", f"{method} {path} could not reach the cockpit: {error}")
        try:
            parsed = json.loads(text)
        except ValueError:
            raise Stop("ERROR", f"{method} {path} answered {status} with something that is not JSON")
        return status, parsed

    def revision(self, package_id: str) -> str:
        path = os.path.join(self.args.templates, f"{package_id}.json")
        try:
            with open(path, "rb") as handle:
                digest = hashlib.sha256(handle.read()).hexdigest()
        except OSError:
            raise Stop("ERROR", f"no template {path}; run from the checkout that was deployed")
        return f"{package_id}@sha256:{digest}"

    def expected_pack(self) -> str:
        """This checkout's cockpit-taps, hashed by the pack's own pack_hash.py (standard library)."""
        path = os.path.join(self.args.pack_dir, "pack_hash.py")
        try:
            spec = importlib.util.spec_from_file_location("cockpit_taps_pack_hash", path)
            module = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(module)
            return module.pack_sha256(self.args.pack_dir)
        except (OSError, ValueError, AttributeError) as error:
            raise Stop("ERROR", f"the cockpit-taps under review ({self.args.pack_dir}) could not be hashed: {error}")

    def check_lane(self) -> None:
        if self.args.lane.startswith("t2v"):
            if self.args.image_sha or self.args.song_sha or self.args.audio_start:
                raise Stop("ERROR", "text-to-video parity takes no image or song")
            if self.args.lane == "t2v-adapter":
                if not self.args.adapter_sha or len(self.args.adapter_sha) != 64 or any(c not in "0123456789abcdef" for c in self.args.adapter_sha) or not 0 < self.args.adapter_strength <= 2:
                    raise Stop("ERROR", "t2v-adapter requires an exact adapter SHA and nonzero strength up to 2")
            elif self.args.adapter_sha or self.args.adapter_strength != 1:
                raise Stop("ERROR", "an adapter belongs only to the t2v-adapter parity lane")
        elif not self.args.image_sha or self.args.adapter_sha or self.args.adapter_strength != 1:
            raise Stop("ERROR", "image-conditioned parity requires an image and takes no adapter")
        if self.args.lane == "a2v" and not self.args.song_sha:
            raise Stop("ERROR", "the a2v lane takes a start picture AND a song: pass --song-sha (and --audio-start)")
        if self.args.lane == "i2v" and (self.args.song_sha or self.args.audio_start):
            raise Stop("ERROR", "the i2v lane hears no song: --song-sha and --audio-start belong to --lane a2v")

    def prompt(self) -> str:
        if self.args.prompt is not None:
            return self.args.prompt
        with open(self.args.prompt_file, "rb") as handle:
            return handle.read().decode("utf-8")

    # -- the queue -------------------------------------------------------

    def wait_for_card(self, why: str) -> None:
        deadline = CLOCK() + self.args.idle_timeout_minutes * 60
        while True:
            status, queue = self.request("GET", "/api/queue")
            if status != 200:
                raise Stop("ERROR", f"GET /api/queue answered {status}")
            if queue.get("comfyReachable") is False:
                busy = ["ComfyUI's queue could not be read"]
            else:
                busy = [
                    f"{item.get('kind', '?')} {item.get('jobId') or item.get('promptId') or ''}".strip()
                    for item in queue.get("items", [])
                    if item.get("jobClass") != "cpu"
                ]
            if not busy:
                return
            if CLOCK() >= deadline:
                raise Stop("INCOMPLETE", f"the card was not idle within {self.args.idle_timeout_minutes:g} min before {why}: {'; '.join(busy)}")
            self.log(f"waiting for the card before {why}: {'; '.join(busy)}")
            SLEEP(self.args.poll_seconds)

    # -- one take --------------------------------------------------------

    def take(self, name: str, package_id: str, arms: dict, reproduce: str | None = None) -> dict:
        """One take. With `reproduce`, the Lab's Reproduce of that Run: its exact recipe as a new Run, no body."""
        self.wait_for_card(f"the {name} take")
        revision = self.revision(package_id)
        if reproduce is None:
            song = {"audioStartSeconds": self.args.audio_start} if self.args.lane == "a2v" else {}
            adapter = {"adapter": "cockpit/" + self.args.adapter_sha + ".safetensors", "adapterStrength": self.args.adapter_strength} if self.args.lane == "t2v-adapter" else {}
            path = "/api/lab/runs"
            body = {
                "mode": "t2v" if self.args.lane.startswith("t2v") else "i2v",
                "packageId": package_id,
                "expectedRevision": revision,
                "prompt": self.prompt(),
                "inputs": [] if self.args.lane.startswith("t2v") else [self.args.image_sha] + ([self.args.song_sha] if self.args.lane == "a2v" else []),
                "slotValues": {
                    "width": self.args.width,
                    "height": self.args.height,
                    "durationSeconds": self.args.duration,
                    "fps": self.args.fps,
                    **song,
                    **adapter,
                    **arms,
                },
                "seeds": [self.args.seed],
            }
        else:
            # The route takes no body: it re-reads the Run's recipe and refuses by name what it cannot repeat.
            path, body = f"/api/lab/runs/{reproduce}/reproduce", None
        self.posted.append({"path": path, "body": body})
        status, answer = self.request("POST", path, body)
        if status != 202:
            raise Stop("INCOMPLETE", f"the {name} take was refused ({status}): {answer.get('error', answer)}")
        runs = answer.get("runs") or []
        if len(runs) != 1 or not runs[0].get("runId"):
            raise Stop("ERROR", f"the {name} take was admitted without exactly one Run id: {answer}")
        run_id = runs[0]["runId"]
        self.runs[name] = {"runId": run_id, "packageId": package_id, "expectedRevision": revision, "arms": arms}
        self.log(f"{name}: admitted Run {run_id} ({package_id})")
        deadline = CLOCK() + self.args.run_timeout_minutes * 60
        while True:
            status, listing = self.request("GET", f"/api/lab/runs/{run_id}")
            if status != 200:
                raise Stop("ERROR", f"GET /api/lab/runs/{run_id} answered {status}")
            run = listing.get("run") or {}
            if run.get("status") in TERMINAL:
                break
            if CLOCK() >= deadline:
                raise Stop("INCOMPLETE", f"the {name} take ({run_id}) did not finish within {self.args.run_timeout_minutes:g} min; it is still {run.get('status')}. Nothing re-admits it")
            SLEEP(self.args.poll_seconds)
        if run["status"] != "succeeded":
            raise Stop("INCOMPLETE", f"the {name} take ({run_id}) {run['status']}: {run.get('lastError') or 'no reason recorded'}. The harness stops; nothing re-admits it")
        facts = self.read_receipt(name, run_id)
        policy = run.get("memoryPolicy") or {}
        facts["memoryPolicy"] = policy.get("id")
        # What the cockpit says this Run is: the repeat must read `retry-of` the twin.
        facts["lineage"] = {"packageId": run.get("packageId"), "parentRunId": run.get("parentRunId"), "relation": run.get("relation")}
        self.runs[name].update(facts)
        pack = (facts["taps"] or {}).get("pack")
        self.log(f"{name}: seeds {facts['seeds']}, video {facts['video'][:16]}, audio {str(facts['audio'])[:16]}, policy {facts['memoryPolicy']}, pack {str(pack)[:12] if facts['taps'] else 'untapped'}")
        return self.runs[name]

    def read_receipt(self, name: str, run_id: str) -> dict:
        status, receipt = self.request("GET", f"/api/receipts/{run_id}")
        if status != 200 or receipt.get("status") != "available":
            raise Stop("ERROR", f"the {name} take's receipt is not available ({status})")
        events = {event.get("eventKey"): event for event in receipt.get("history", [])}
        executed = events.get(EXECUTED_KEY)
        if not executed or executed.get("state") != "present":
            raise Stop("INCONCLUSIVE", f"the {name} take's receipt has no executed graph, so its seeds cannot be read")
        graph = executed["payload"]["graph"]
        seeds = [graph.get(STAGE1_NOISE, {}).get("inputs", {}).get("noise_seed"), graph.get(STAGE2_NOISE, {}).get("inputs", {}).get("noise_seed")]
        bench = events.get(BENCH_KEY)
        if not bench or bench.get("state") != "present":
            failed = events.get(BENCH_FAILED_KEY)
            reason = failed["payload"].get("reason") if failed else "no measurement at all"
            raise Stop("INCONCLUSIVE", f"the {name} take has no decoded-planes digest: {reason}")
        video, audio = bench["payload"]["measurements"][0]["value"], bench["payload"]["measurements"][1]["value"]
        taps = None
        if events.get(TAPS_KEY):
            value = events[TAPS_KEY]["payload"]["measurements"][0]["value"]
            streams = value.get("streams", [])
            batches = [stream.get("breakTestForwardBatchSizes") for stream in streams if "breakTestForwardBatchSizes" in stream]
            sources = value.get("comfyuiSources") or {}
            taps = {
                "verified": value.get("cockpitVerified") is True,
                "problems": value.get("cockpitProblems", []),
                "arms": value.get("arms", []),
                "files": len(value.get("files", [])),
                "breakTestBatches": batches,
                "pack": (value.get("pack") or {}).get("sha256"),
                "packVerified": value.get("packVerified") is True,
                "comfyuiSourcesMatch": sources.get("match") is True,
                "comfyuiSourcesMismatched": sources.get("mismatched", []),
                "stages": sorted({stream.get("label") for stream in streams if stream.get("label") in STAGES}),
            }
        elif events.get(TAPS_FAILED_KEY):
            taps = {"verified": False, "problems": [events[TAPS_FAILED_KEY]["payload"].get("reason")], "arms": [], "files": 0, "breakTestBatches": [],
                    "pack": None, "packVerified": False, "comfyuiSourcesMatch": False, "comfyuiSourcesMismatched": [], "stages": []}
        configuration = None
        if self.args.lane.startswith("t2v"):
            present = lambda link: [e["payload"] for e in receipt.get("history", []) if e.get("link") == link and e.get("state") == "present"]
            packages, bindings, submitted = present("workflow-package"), present("declared-bindings"), present("submitted-graph")
            if receipt.get("runId") != run_id or (receipt.get("run") or {}).get("id") != run_id or len(packages) != 1 or len(bindings) != 1 or len(submitted) != 1 or submitted[0].get("graph") != graph:
                raise Stop("INCONCLUSIVE", "text-to-video parity lacks matching submitted/executed graph and bound inputs")
            expected = self.runs[name]
            if packages[0].get("packageId") != expected["packageId"] or packages[0].get("revisionId") != expected["expectedRevision"]:
                raise Stop("INCONCLUSIVE", "text-to-video receipt package/revision differs from the admitted case")
            manifest = packages[0].get("modelManifest") or {}
            slots = {slot["name"]: slot["expected"] for slot in bindings[-1].get("slots", []) if not slot["name"].startswith("prismArm") and slot["name"] != "outputPrefix"}
            for slot in bindings[-1].get("slots", []):
                actual = graph
                try:
                    for part in slot["path"]:
                        actual = actual[part]
                except (KeyError, TypeError, IndexError):
                    raise Stop("INCONCLUSIVE", "executed text-to-video binding path is missing: " + slot["name"])
                if actual != slot["expected"]:
                    raise Stop("INCONCLUSIVE", "executed text-to-video binding differs: " + slot["name"])
            requested = {"prompt": self.prompt(), "seed": self.args.seed, "width": self.args.width, "height": self.args.height, "fps": self.args.fps, "durationSeconds": self.args.duration}
            if any(slots.get(key) != value for key, value in requested.items()):
                raise Stop("INCONCLUSIVE", "executed text-to-video configuration differs from the requested case")
            if self.args.lane == "t2v-adapter":
                adapters = [a for a in manifest.get("artifacts", []) if a.get("role") == "subject-adapter"]
                if len(adapters) != 1 or adapters[0].get("sha256") != self.args.adapter_sha or adapters[0].get("locator") != "loras/cockpit/" + self.args.adapter_sha + ".safetensors" or slots.get("adapter") != "cockpit/" + self.args.adapter_sha + ".safetensors" or slots.get("adapterStrength") != self.args.adapter_strength:
                    raise Stop("INCONCLUSIVE", "executed adapter differs from the pinned parity case")
            configuration = {"manifestSha256": manifest.get("manifestSha256"), "slots": slots}
            if not configuration["manifestSha256"]:
                raise Stop("INCONCLUSIVE", "text-to-video parity has no composed model manifest")
        return {
            "seeds": seeds,
            "configuration": configuration,
            "video": video["sha256"],
            "frames": video.get("frames"),
            "pixelFormat": video.get("pixelFormat"),
            "decoder": video.get("decoder"),
            "audio": audio["sha256"] if audio else None,
            "taps": taps,
        }

    # -- the verdict -----------------------------------------------------

    def judge(self) -> tuple[str, list, dict]:
        twin, observe, arm, broken, repeat = (self.runs[name] for name in TAKES)
        takes = (twin, observe, arm, broken, repeat)
        tapped = [take["taps"] or {} for take in (observe, arm, broken)]
        # Audio is assessable only where the clip carries the sampler's audio (not the a2v lane's
        # song) and the twin or its repeat has an audio stream: None == None is no comparison.
        sampled = self.gate["clipAudioFromSampler"]
        present = twin["audio"] is not None or repeat["audio"] is not None
        # The baseline: does ONE recipe, untapped, give the same bytes twice? Only a stream that
        # does can say whether the taps changed it (measured 2026-09-27: video yes, audio no, §8ce).
        audio_reproducible = repeat["audio"] == twin["audio"] if sampled and present else None
        compared = audio_reproducible is True
        checks = {
            "configurationMatch": (not self.args.lane.startswith("t2v")) or (twin.get("configuration") is not None and all(take.get("configuration") == twin["configuration"] for take in takes)),
            "seedsMatch": all(take["seeds"] == twin["seeds"] for take in takes) and twin["seeds"][0] == self.args.seed,
            "memoryPolicyMatch": twin["memoryPolicy"] is not None and all(take["memoryPolicy"] == twin["memoryPolicy"] for take in takes),
            "decoderMatch": all(take["decoder"] == twin["decoder"] for take in takes),
            "repeatReproducesTwin": repeat["lineage"] == {"packageId": twin["packageId"], "parentRunId": twin["runId"], "relation": "retry-of"},
            "videoReproducible": repeat["video"] == twin["video"],
            "tapsVerified": all(take["taps"] is not None and take["taps"]["verified"] for take in (observe, arm, broken)),
            "packIsCheckout": all(taps.get("pack") == self.pack_expected for taps in tapped),
            "packConsistent": len({taps.get("pack") for taps in tapped}) == 1,
            "packVerified": all(taps.get("packVerified") is True for taps in tapped),
            "comfyuiSourcesMatch": all(taps.get("comfyuiSourcesMatch") is True for taps in tapped),
            "bothStagesRecorded": all(taps.get("stages") == list(STAGES) for taps in tapped),
            "observeArmsOff": observe["taps"] is not None and observe["taps"]["arms"] == [],
            "armRecorded": arm["taps"] is not None and self.args.arm in arm["taps"]["arms"],
            "videoObserveIsTwin": observe["video"] == twin["video"],
            "videoArmIsTwin": arm["video"] == twin["video"],
            "audioReproducible": audio_reproducible,
            # null, not false, when audio is not compared: not assessable, so not failed.
            "audioObserveIsTwin": observe["audio"] == twin["audio"] if compared else None,
            "audioArmIsTwin": arm["audio"] == twin["audio"] if compared else None,
            "breakTestBatched": broken["taps"] is not None and len(broken["taps"]["breakTestBatches"]) > 0
            and all(len(evals) > 0 and all(len(sizes) > 0 and max(sizes) >= 2 for sizes in evals) for evals in broken["taps"]["breakTestBatches"]),
            # Video: when audio does not reproduce, every take's audio differs, the break-test's included.
            "breakTestDiffers": broken["video"] != twin["video"],
            # Audio, where it is compared: a break-test whose audio decodes to the twin's shows the audio
            # comparison blind to the mistake it exists to see, so a PASS makes no audio claim.
            "audioBreakTestDiffers": broken["audio"] != twin["audio"] if compared else None,
        }
        # A verdict speaks only to the streams the twin reproduced AND the break-test showed the gate can
        # see; none when its video did not reproduce.
        audio_claim = compared and checks["audioBreakTestDiffers"]
        self.scope = None if not checks["videoReproducible"] else SCOPE_VIDEO_AUDIO if audio_claim else SCOPE_VIDEO
        self.audio, self.audio_note = self.audio_statement(twin, broken, repeat, sampled, present, audio_reproducible, audio_claim)
        # audioReproducible and audioBreakTestDiffers measure what audio can show, not failures: they narrow the scope.
        reasons = [name for name, ok in checks.items() if ok is False and name not in SCOPE_CHECKS]
        comparable = checks["seedsMatch"] and checks["memoryPolicyMatch"] and checks["decoderMatch"] and checks["configurationMatch"]
        if not (comparable and checks["repeatReproducesTwin"] and checks["videoReproducible"]):
            return "INCONCLUSIVE", reasons, checks
        identity = ("packIsCheckout", "packConsistent", "packVerified", "comfyuiSourcesMatch", "bothStagesRecorded")
        if not all(checks[name] for name in identity):
            return "INCONCLUSIVE", reasons, checks
        if not (checks["tapsVerified"] and checks["observeArmsOff"] and checks["armRecorded"]):
            return "INCONCLUSIVE", reasons, checks
        if not (checks["videoObserveIsTwin"] and checks["videoArmIsTwin"]):
            return "FAIL", reasons, checks
        if compared and not (checks["audioObserveIsTwin"] and checks["audioArmIsTwin"]):
            return "FAIL", reasons, checks
        if not checks["breakTestBatched"]:
            return "INCONCLUSIVE", reasons, checks
        if not checks["breakTestDiffers"]:
            return "GATE-BLIND", reasons, checks
        return "PASS", reasons, checks

    def audio_statement(self, twin, broken, repeat, sampled, present, reproducible, claim) -> tuple[str, str | None]:
        """The verdict's `audio` sentence, and the note its reason carries when it makes no audio claim."""
        if not sampled:
            return (
                f"not assessed: the {self.args.lane} clip's audio is its input song (LoadAudio, TrimAudioDuration, CreateVideo), not the "
                f"sampled audio latent, which no node decodes, so its digest (twin {twin['audio']}) cannot see the taps; no audio claim",
                "the clip's audio is the input song, not the sampler's, so no audio claim",
            )
        if not present:
            return "not assessed: neither the twin nor its repeat has an audio stream; no audio claim", "no take has an audio stream, so no audio claim"
        if not reproducible:
            return (
                f"not reproducible across runs of one recipe (twin {twin['audio'] or 'no audio stream'} vs repeat {repeat['audio'] or 'no audio stream'}); no audio claim",
                "audio does not reproduce across runs of one recipe (twin vs repeat), so no audio claim",
            )
        if not claim:
            return (
                f"reproducible across runs of one recipe (twin {twin['audio']} == repeat {repeat['audio']}), but the break-test's audio decoded "
                f"to the twin's too ({broken['audio']}), so the gate could not be shown to see an audio mistake; no audio claim",
                "the break-test's audio decoded to the twin's, so the gate could not be shown to see an audio mistake; no audio claim",
            )
        return (
            f"reproducible across runs of one recipe (twin {twin['audio']} == repeat {repeat['audio']}), and the break-test's differs "
            f"({broken['audio']}); both tapped takes must match the twin's",
            None,
        )

    def run(self) -> tuple[str, str, dict]:
        self.check_lane()
        self.pack_expected = self.expected_pack()
        self.log(f"prism parity gate, {self.args.lane} lane: seed {self.args.seed}, {self.args.width}x{self.args.height}, {self.args.duration:g}s @ {self.args.fps}, arm {self.args.arm}, cockpit-taps {self.pack_expected[:12]}, cockpit {self.base}")
        off = {slot: 0 for slot in ARM_SLOTS.values()}
        twin = self.take("twin", self.gate["twin"], {})
        self.take("observe", self.gate["prism"], dict(off))
        self.take("arm", self.gate["prism"], {**off, ARM_SLOTS[self.args.arm]: 1})
        self.take("breaktest", self.gate["breakTest"], {**off, "prismArmNegative": 1})
        self.take("repeat", self.gate["twin"], {}, reproduce=twin["runId"])
        verdict, reasons, checks = self.judge()
        held = "every check held" if self.scope == SCOPE_VIDEO_AUDIO else "every video check held"
        reason = held if not reasons else f"failed checks: {', '.join(reasons)}"
        if self.audio_note:
            reason += f"; {self.audio_note}"
        return verdict, reason, checks

    def gated(self) -> dict:
        """Exactly what a verdict is about: the lane's packages, their revisions, and the pack each tapped take ran."""
        tapped = {name: take for name, take in self.runs.items() if take.get("taps") is not None}
        return {
            "lane": self.args.lane,
            "twin": self.gate["twin"],
            "prism": self.gate["prism"],
            "breakTest": self.gate["breakTest"],
            "clipAudioFromSampler": self.gate["clipAudioFromSampler"],
            "expectedRevisions": {name: take.get("expectedRevision") for name, take in self.runs.items()},
            "cockpitTaps": {
                "expected": self.pack_expected,
                "loaded": {name: take["taps"].get("pack") for name, take in tapped.items()},
                "comfyuiSourcesMatch": {name: take["taps"].get("comfyuiSourcesMatch") for name, take in tapped.items()},
                "comfyuiSourcesMismatched": {name: take["taps"].get("comfyuiSourcesMismatched") for name, take in tapped.items() if take["taps"].get("comfyuiSourcesMismatched")},
            },
        }

    def write_verdict(self, verdict: str, reason: str, checks: dict) -> str:
        gated = self.gated()
        record = {
            "schema": SCHEMA,
            "verdict": verdict,
            "reason": reason,
            "checks": checks,
            "gated": gated,
            "certifies": [gated["prism"]] if verdict == "PASS" else [],
            # The streams a verdict speaks to: a PASS covers exactly these. "video+audio" only when the
            # clip's audio is the sampler's, the twin reproduced it and the break-test's differed; else
            # "video". Null when the twin's video did not reproduce or the run ended before judging.
            "scope": self.scope,
            "audio": self.audio,
            "startedAt": self.started,
            "finishedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "cockpit": self.base,
            "request": {
                "lane": self.args.lane,
                "imageSha256": self.args.image_sha,
                "adapterSha256": self.args.adapter_sha,
                "adapterStrength": self.args.adapter_strength if self.args.lane == "t2v-adapter" else None,
                "songSha256": self.args.song_sha,
                "audioStartSeconds": self.args.audio_start if self.args.lane == "a2v" else None,
                "seed": self.args.seed,
                "geometry": [self.args.width, self.args.height, self.args.duration, self.args.fps],
                "arm": self.args.arm,
            },
            "runs": self.runs,
            "note": "For t2v-adapter this PASS concerns only the exact composed manifest and non-observer bindings in runs.*.configuration; it does not authorize a package-wide or other-adapter certification. Seeds, digests and taps are read from each Run's receipt. A PASS certifies the one prism package named in `certifies`, at the cockpit-taps hash and template revisions in `gated`, for the streams in `scope` only, and no other lane, package, pack or stream: scope \"video\" says nothing about audio, and `audio` says why no audio claim was made (the lane's clip carries its input song, no take had an audio stream, the untapped twin's own Reproduce did not decode to its audio, or the break-test's audio did not differ from the twin's). It is one seed on one picture: a second seed is a second gate (AGENTS.md §8au).",
        }
        tmp = self.verdict_path + ".partial"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(record, handle, indent=2, sort_keys=True)
        os.replace(tmp, self.verdict_path)
        with open(os.path.splitext(self.verdict_path)[0] + ".txt", "w", encoding="utf-8") as handle:
            handle.write(f"{verdict}: {reason}\n")
            handle.write(f"  scope {self.scope or 'none'}: audio {self.audio}\n")
            handle.write(f"  lane {gated['lane']}: prism {gated['prism']}, twin {gated['twin']}, break-test {gated['breakTest']}; cockpit-taps expected {str(gated['cockpitTaps']['expected'])[:12]}\n")
            for name, take in self.runs.items():
                pack = str((take.get("taps") or {}).get("pack"))[:12] if take.get("taps") else "untapped"
                handle.write(f"  {name:10s} {take.get('runId')} {take.get('expectedRevision')} video {str(take.get('video'))[:16]} audio {str(take.get('audio'))[:16]} seeds {take.get('seeds')} pack {pack}\n")
        return self.verdict_path


def main(argv) -> int:
    try:
        args = parse_args(argv)
    except SystemExit as exit_:
        # argparse has printed the usage or the error; there is no --out to write into.
        verdict = "USAGE" if exit_.code == 0 else "ERROR"
        print(f"{COMPLETION} verdict={verdict} file=none", flush=True)
        return 0 if exit_.code == 0 else 2
    harness = Harness(args)

    def interrupted(signum, _frame):
        raise Stop("INTERRUPTED", f"stopped by signal {signum}")

    previous = {sig: signal.signal(sig, interrupted) for sig in (signal.SIGINT, signal.SIGTERM)}
    verdict, reason, checks = "ERROR", "the harness ended without a verdict", {}
    try:
        os.makedirs(harness.out, exist_ok=True)
        verdict, reason, checks = harness.run()
    except Stop as stop:
        verdict, reason = stop.verdict, stop.reason
    except Exception as error:  # every exit path writes its completion line, the unforeseen one included
        verdict, reason = "ERROR", f"{type(error).__name__}: {error}"
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)
        try:
            path = harness.write_verdict(verdict, reason, checks)
        except OSError as error:
            path = f"unwritable ({error})"
        harness.log(f"{verdict}: {reason}")
        harness.log(f"{COMPLETION} verdict={verdict} file={path}")
    return 0 if verdict == "PASS" else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
