/**
 * SHARING THE SPARK: THE STUDIO STOPS AS ONE AND COMES BACK AS ONE (owner, 2026-11-21: "if somebody wants to shut
 * down the ZB Studio they should be able to do that because other people might want to do something else on the
 * DGX"). Measured the same day after a kernel/driver reboot: `up` left the picture reader (Film blocking waits on it)
 * and the forensic service (every deploy requires it) down, and `down` had never stopped the planner (about 21 GB of
 * the pool), the voice server or forensics, and let a render batch BETWEEN two clips be stranded, because it read
 * only the GPU worker's running flag and not the queue.
 *
 * `scripts/spark/studio-ensure.sh` runs as real bash against stubbed host commands (the harness of
 * tests/studio-launcher.test.mjs). Every stub appends its argv to calls.log, so a test proves what was NOT done.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const SCRIPT = path.join(REPO, "scripts/spark/studio-ensure.sh");

function executable(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

function sparkHost({ queue = { items: [] }, queueAnswers = true, forensicsActive = false, forensicsInstalled = true, forensicsHealthy = true, forensicsHealthyAfterWait = false, nextUp = true, comfyUp = true, da3Capsule = false,
  listeners = {}, inactiveUnits = [], linger = "yes" } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-spark-lifecycle-"));
  const bin = path.join(root, "bin"), home = path.join(root, "home"), http = path.join(root, "http"), state = path.join(root, "state");
  const studio = path.join(home, "work/zb-studio/zerobandwidth-studio"), log = path.join(root, "calls.log");
  for (const dir of [http, state]) mkdirSync(dir, { recursive: true });
  writeFileSync(log, "");
  const record = `printf '%s %s\\n' "$(basename "$0")" "$*" >> "${log}"`;
  const endpoint = (url, body) => writeFileSync(path.join(http, url.replace(/[^a-zA-Z0-9]/g, "_")), body);
  if (comfyUp) {
    endpoint("http://127.0.0.1:8188/system_stats", "{}");
    endpoint("http://127.0.0.1:8188/queue", '{"queue_running":[],"queue_pending":[]}');
  }
  if (nextUp) {
    endpoint("http://127.0.0.1:3000/api/health", '{"online":true,"profileId":"dgx-spark","generationQualified":true}');
    endpoint("http://127.0.0.1:3000/api/system", JSON.stringify({ busy: null, workers: { gpu: { running: false } },
      services: [{ id: "forensics", running: forensicsHealthy && !forensicsHealthyAfterWait }] }));
    if (forensicsHealthyAfterWait) writeFileSync(path.join(state, "system-after-wait"), JSON.stringify({ busy: null,
      workers: { gpu: { running: false } }, services: [{ id: "forensics", running: true }] }));
    if (queueAnswers) endpoint("http://127.0.0.1:3000/api/queue", JSON.stringify(queue));
  }
  /* Time passing: a slow first registry answer (cold capsule hash after a reboot) turns healthy after one wait. */
  executable(path.join(bin, "sleep"), `${record}
[ -f "${state}/system-after-wait" ] && mv "${state}/system-after-wait" "${http}/http___127_0_0_1_3000_api_system"
exit 0`);
  if (forensicsActive) writeFileSync(path.join(state, "forensics-active"), "");
  executable(path.join(bin, "nvidia-smi"), `case "$*" in *query-compute-apps*) exit 0 ;; esac; echo "NVIDIA GB10"`);
  executable(path.join(bin, "curl"), `${record}
url=""; code=0
for a in "$@"; do case "$a" in http*) url="$a" ;; %\\{http_code\\}) code=1 ;; esac; done
f="${http}/$(printf '%s' "$url" | tr -c 'a-zA-Z0-9' '_')"
if [ -f "$f" ]; then [ "$code" = 1 ] && printf 200 || cat "$f"; exit 0; fi
[ "$code" = 1 ] && printf 000
exit 7`);
  /* systemctl: the forensic unit is active exactly while the state file exists, and a stopped Next or ComfyUI
     stops answering; everything else succeeds. */
  /* ss: a listener line for each port named in `listeners` (port -> the line ss would print), nothing otherwise. */
  executable(path.join(bin, "ss"), `${record}
case "$*" in
${Object.entries(listeners).map(([port, line]) => `  *":${port}"*) printf '%s\\n' ${JSON.stringify(line)} ;;`).join("\n")}
esac
exit 0`);
  executable(path.join(bin, "loginctl"), `${record}
echo ${JSON.stringify(linger)}`);
  executable(path.join(bin, "systemctl"), `${record}
case "$*" in
${inactiveUnits.map((unit) => `  *is-active*${unit}*) echo inactive; exit 3 ;;`).join("\n")}
  *is-active*zb-forensics*) [ -f "${state}/forensics-active" ]; exit $? ;;
  *"stop zb-forensics"*) rm -f "${state}/forensics-active" ;;
  *"stop zb-studio-next"*) rm -f "${http}"/http___127_0_0_1_3000_* ;;
  *"stop zb-comfy"*) rm -f "${http}"/http___127_0_0_1_8188_* ;;
esac
exit 0`);
  executable(path.join(bin, "pkill"), record);
  executable(path.join(bin, "pgrep"), "exit 1");
  executable(path.join(bin, "docker"), "true");
  executable(path.join(home, "bin/zb-studio-mode.sh"), `${record}
[ "$1" = status ] && echo "mode=studio"
exit 0`);
  for (const stub of ["brain/brain-server.sh", "brain/vlm-server.sh", "brain/planner-server.sh", "voice-server/voice-server.sh"]) {
    executable(path.join(studio, stub), record);
  }
  /* The forensic launcher flips the unit the systemctl stub reports, as systemd-run does. */
  executable(path.join(studio, "forensics-server/forensics-server.sh"), `${record}
printf 'forensics-env PATH=%s RESEARCH=[%s] SPATIAL=%s\\n' "$PATH" "\${FORENSICS_RESEARCH_SCENES-unset}" "\${FORENSICS_SPATIAL_CAPSULE:-}" >> "${log}"
printf 'forensics-da3 DA3=[%s]\\n' "\${FORENSICS_DA3_CAPSULE-unset}" >> "${log}"
case "$1" in start) touch "${state}/forensics-active" ;; stop) rm -f "${state}/forensics-active" ;; esac`);
  if (forensicsInstalled) {
    const runtime = path.join(home, ".local/share/zerobandwidth/forensics-runtime-v1");
    executable(path.join(runtime, "venv/bin/python"), "exit 0");
    writeFileSync(path.join(runtime, "tool-capsule.json"), "{}");
  }
  if (da3Capsule) {
    const da3 = path.join(home, ".local/share/zerobandwidth/forensics-da3-capsule-v1");
    mkdirSync(da3, { recursive: true });
    writeFileSync(path.join(da3, "da3-environment.json"), "{}");
  }
  writeFileSync(path.join(studio, ".env.local"), "COCKPIT_HARDWARE_PROFILE=dgx-spark\n");
  mkdirSync(path.join(home, ".config/systemd/user"), { recursive: true });
  writeFileSync(path.join(home, ".config/systemd/user/zb-studio-next.service"), "[Service]\nSuccessExitStatus=143\nTimeoutStopSec=15\n");
  writeFileSync(path.join(home, ".config/systemd/user/zb-comfy.service"), "[Service]\nRestart=on-failure\n");
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ZB_STUDIO_ROOT: studio, XDG_RUNTIME_DIR: path.join(root, "run"),
    ZB_COMFY_WAIT_SECS: "6", ZB_NEXT_WAIT_SECS: "6" };
  return {
    run: (args) => spawnSync("bash", [SCRIPT, ...args], { env, encoding: "utf8", cwd: REPO, input: "" }),
    calls: () => readFileSync(log, "utf8"),
    forensicsActive: () => existsSync(path.join(state, "forensics-active")),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

const STOPS = /^(systemctl --user stop|planner-server\.sh --stop|brain-server\.sh --stop|vlm-server\.sh --stop|voice-server\.sh --stop|forensics-server\.sh stop)/m;

test("down stops everything the studio runs, planner, voice and forensics included, and says it is free", () => {
  const host = sparkHost({ forensicsActive: true });
  try {
    const result = host.run(["down"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const calls = host.calls();
    for (const stop of [/^systemctl --user stop zb-studio-next\.service$/m, /^systemctl --user stop zb-comfy\.service$/m,
      /^planner-server\.sh --stop$/m, /^brain-server\.sh --stop$/m, /^vlm-server\.sh --stop$/m, /^voice-server\.sh --stop$/m, /^forensics-server\.sh stop$/m]) {
      assert.match(calls, stop);
    }
    assert.ok(calls.indexOf("stop zb-studio-next") < calls.indexOf("stop zb-comfy"), "Next stops first, so nothing new is admitted");
    assert.equal(host.forensicsActive(), false);
    assert.match(result.stdout, /nothing of the studio is left running/);
    assert.match(result.stdout, /Spark STUDIO is down · memory available/);
    assert.match(result.stdout, /^forensics=down$/m);
    /* The way back is the DGX's own start command in the installed tree, not the split setup's npm run studio:dgx
       (installation lifecycle review, 2026-12-12). */
    assert.match(result.stdout, /^ {2}Bring it back with: bash \S+\/work\/zb-studio\/zerobandwidth-studio\/scripts\/spark\/up-studio\.sh$/m);
    assert.doesNotMatch(result.stdout, /studio:dgx/);
  } finally {
    host.cleanup();
  }
});

test("down refuses while a render batch sits between two clips, names it, and stops nothing; --force stops", () => {
  /* The GPU worker is idle between clips, so the old running-flag check let this through and stranded the batch. */
  const queue = { items: [{ jobId: "b1", kind: "render batch", status: "running", jobClass: "gpu", shotLabel: "Four Seasons · clips" }] };
  const host = sparkHost({ queue });
  try {
    const refused = host.run(["down"]);
    assert.equal(refused.status, 1, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /work is queued or running/);
    assert.match(refused.stderr, /render batch · running · Four Seasons · clips/);
    assert.doesNotMatch(host.calls(), STOPS, "nothing may be stopped under a batch");
    const forced = host.run(["down", "--force"]);
    assert.equal(forced.status, 0, forced.stdout + forced.stderr);
    assert.match(host.calls(), /^systemctl --user stop zb-studio-next\.service$/m);
  } finally {
    host.cleanup();
  }
});

test("down goes ahead over a planning pass, which starts again by itself, and says so", () => {
  const queue = { items: [{ jobId: "p1", kind: "planning pass", status: "running", jobClass: "cpu", stage: "film-blocking" }] };
  const host = sparkHost({ queue });
  try {
    const result = host.run(["down"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /1 planning pass\(es\) stop here and start again/);
    assert.match(host.calls(), /^planner-server\.sh --stop$/m);
  } finally {
    host.cleanup();
  }
});

test("down refuses when the cockpit answers but its queue does not, since nothing can tell what would be stranded", () => {
  const host = sparkHost({ queueAnswers: false });
  try {
    const refused = host.run(["down"]);
    assert.equal(refused.status, 1, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /its queue \(GET \/api\/queue\) does not/);
    assert.doesNotMatch(host.calls(), STOPS);
  } finally {
    host.cleanup();
  }
});

test("down with the cockpit already down still stops the rest", () => {
  const host = sparkHost({ nextUp: false, forensicsActive: true });
  try {
    const result = host.run(["down"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(host.calls(), /^planner-server\.sh --stop$/m);
    assert.match(host.calls(), /^forensics-server\.sh stop$/m);
  } finally {
    host.cleanup();
  }
});

test("up after a reboot brings back the picture reader and the forensic service, started as the release tools start it", () => {
  const host = sparkHost();
  try {
    const result = host.run(["up"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const calls = host.calls();
    assert.match(calls, /^vlm-server\.sh --start$/m, "the picture reader starts by default: Film blocking waits on it");
    assert.match(calls, /^forensics-server\.sh start$/m);
    assert.equal(host.forensicsActive(), true);
    /* Only the release's two settings reach it; the caller's PATH (the stub bin here) does not. */
    assert.match(calls, /^forensics-env PATH=\/usr\/local\/bin:\/usr\/bin:\/bin RESEARCH=\[\] SPATIAL=.*forensics-spatial-v1\/spatial-environment\.json$/m);
    assert.match(result.stdout, /^forensics=up$/m);
    assert.doesNotMatch(calls, /^planner-server\.sh --start/m, "the planner starts itself through the guardian, never here");
    assert.match(calls, /^forensics-da3 DA3=\[\]$/m, "no DA3-BASE capsule is passed until one has been provisioned");
  } finally {
    host.cleanup();
  }
});

test("up passes the DA3-BASE capsule to the forensic service once it is provisioned at its runbook path", () => {
  const host = sparkHost({ da3Capsule: true });
  try {
    const result = host.run(["up"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(host.calls(), /^forensics-da3 DA3=\[.*\/home\/\.local\/share\/zerobandwidth\/forensics-da3-capsule-v1\/da3-environment\.json\]$/m);
  } finally {
    host.cleanup();
  }
});

test("up --no-vlm leaves the picture reader down; a running forensic service is not started twice", () => {
  const host = sparkHost({ forensicsActive: true });
  try {
    const result = host.run(["up", "--no-vlm"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(host.calls(), /^vlm-server\.sh --start/m);
    assert.doesNotMatch(host.calls(), /^forensics-server\.sh start/m);
    assert.match(result.stdout, /forensic service\n  ✓ already running/);
  } finally {
    host.cleanup();
  }
});

/* 2026-12-11, first start after a clean reboot: the 1.5 s registry probe missed its budget once (cold capsule hash)
   and `up` warned of an isolation failure that did not exist; the same probe answered true a minute later. */
test("up waits out a slow first forensics answer after a reboot and does not warn", () => {
  const host = sparkHost({ forensicsHealthyAfterWait: true });
  try {
    const result = host.run(["up"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(host.calls(), /^sleep 5$/m);
    assert.match(result.stdout, /answering its first registry call/);
    assert.doesNotMatch(result.stdout, /failed its own isolation check/);
  } finally {
    host.cleanup();
  }
});

test("up says when forensics runs but fails its isolation check, and when it is not installed", () => {
  const unhealthy = sparkHost({ forensicsHealthy: false });
  try {
    const result = unhealthy.run(["up"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /failed its own isolation check/);
    assert.match(result.stdout, /deploys refuse until it is done/);
    assert.match(unhealthy.calls(), /^sleep 5$/m, "it asked again before warning");
  } finally {
    unhealthy.cleanup();
  }
  const absent = sparkHost({ forensicsInstalled: false });
  try {
    const result = absent.run(["up"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /not installed on this machine/);
    assert.doesNotMatch(absent.calls(), /^forensics-server\.sh start/m);
  } finally {
    absent.cleanup();
  }
});

/* PORT CONFLICTS (installation lifecycle review, 2026-12-12). A port held by another program or another installation
   made the unit fail to bind, and `up` waited out its whole timeout before saying only "did not answer". */
test("up refuses to start Next over a port another program holds, names the listener, and starts nothing there", () => {
  const listener = 'LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("other-app",pid=4242,fd=20))';
  const host = sparkHost({ nextUp: false, inactiveUnits: ["zb-studio-next"], listeners: { 3000: listener } });
  try {
    const result = host.run(["up"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /port 3000 is already in use, so Next cannot start/);
    assert.match(result.stderr, /other-app/);
    assert.doesNotMatch(host.calls(), /^systemctl --user start zb-studio-next\.service$/m);
  } finally {
    host.cleanup();
  }
});

test("up refuses to start ComfyUI over a port another program holds", () => {
  const listener = 'LISTEN 0 2048 127.0.0.1:8188 0.0.0.0:* users:(("python3",pid=777,fd=3))';
  const host = sparkHost({ comfyUp: false, inactiveUnits: ["zb-comfy"], listeners: { 8188: listener } });
  try {
    const result = host.run(["up"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /port 8188 is already in use, so ComfyUI cannot start/);
    assert.doesNotMatch(host.calls(), /^systemctl --user start zb-comfy\.service$/m);
  } finally {
    host.cleanup();
  }
});

test("a free port, or the Studio's own unit already starting, is not a conflict", () => {
  const free = sparkHost({ comfyUp: false, inactiveUnits: ["zb-comfy"] });
  try {
    free.run(["up"]);
    assert.match(free.calls(), /^systemctl --user start zb-comfy\.service$/m, "nothing listens: the unit is started");
  } finally {
    free.cleanup();
  }
  /* The unit is active (systemctl's default here) but not answering yet: its own listener is not a conflict. */
  const starting = sparkHost({ comfyUp: false, listeners: { 8188: 'LISTEN 0 2048 127.0.0.1:8188 0.0.0.0:*' } });
  try {
    const result = starting.run(["up"]);
    assert.doesNotMatch(result.stderr, /already in use/);
    assert.match(starting.calls(), /^systemctl --user start zb-comfy\.service$/m);
  } finally {
    starting.cleanup();
  }
});

/* Without linger, the user manager stops every Studio unit when the last login session closes. */
test("up says how to keep the Studio running after logout when linger is off, and nothing when it is on", () => {
  const off = sparkHost({ linger: "no" });
  try {
    const result = off.run(["up"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /linger is off for .*: systemd stops every Studio service when your last login session ends/);
    assert.match(result.stdout, /sudo loginctl enable-linger /);
  } finally {
    off.cleanup();
  }
  const on = sparkHost({ linger: "yes" });
  try {
    const result = on.run(["up"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout, /linger is off/);
  } finally {
    on.cleanup();
  }
});
