/**
 * NEVER --SYNC OR DEPLOY UNDER A TRAINING RUN (issue #181; AGENTS.md "never
 * --sync while a batch is running"). A training run's trainer lives in a
 * systemd scope of its own and keeps the GPU pool for hours WHILE NEXT IS DOWN
 * OR RESTARTING, so the Spark's sync guard cannot learn about it only from
 * Next: `studio-ensure.sh` reads the run folders and /proc itself
 * (`training_live`: a supervisor.pid whose process is still
 * trainer_supervisor.py) and GET /api/queue's training rows
 * (`training_queued`), beside GET /api/system's `busy`.
 *
 * The launchers run as real bash against stubbed host commands (the harness
 * of tests/studio-launcher.test.mjs), with a real process whose command line
 * is a trainer supervisor's standing in for a live training run. What is held:
 *   1. deploy is refused while a supervisor is live, with Next up;
 *   2. and with Next DOWN, where GET /api/system cannot answer;
 *   3. `studio:dgx --sync` compares and writes nothing while one is live;
 *   4. deploy is refused while a training Run is only QUEUED (GET /api/queue),
 *      even if /api/system's busy line says nothing;
 *   5. `down` is refused while one is live unless --force;
 *   6. a finished run's supervisor.pid (a dead pid) and a pid recycled by a
 *      process that is not a supervisor hold nothing;
 *   7. a supervisor that goes live WHILE the deploy builds, with Next down:
 *      the build is kept and never served (the post-build re-check reads the
 *      run folders, not Next).
 *
 * Break-tested 2026-09-28, each mutation by hand, seen red, restored:
 *   - cmd_deploy without its `training_live` check: test 2 fails;
 *   - sync_tree without its trainingLive refusal: test 3 fails;
 *   - gpu_busy without `training_queued`: test 4 fails;
 *   - (after the review of 2026-09-28) cmd_deploy's post-build re-check
 *     reduced to `next_up && gpu_busy`: test 7 fails (Next is restarted onto
 *     the new build under the live trainer).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();

function executable(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

function sparkHost({ nextUp = true, queue = { items: [] }, supervisorDuringBuild = false } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-training-sync-"));
  const bin = path.join(root, "bin");
  const home = path.join(root, "home");
  const studio = path.join(home, "work/zb-studio/zerobandwidth-studio");
  const http = path.join(root, "http");
  const log = path.join(root, "calls.log");
  mkdirSync(http, { recursive: true });
  writeFileSync(log, "");
  const record = `printf '%s %s\\n' "$(basename "$0")" "$*" >> "${log}"`;
  const endpoint = (url, body) => writeFileSync(path.join(http, url.replace(/[^a-zA-Z0-9]/g, "_")), body);
  endpoint("http://127.0.0.1:8188/system_stats", "{}");
  endpoint("http://127.0.0.1:8188/queue", '{"queue_running":[],"queue_pending":[]}');
  if (nextUp) {
    endpoint("http://127.0.0.1:3000/api/health", '{"online":true,"profileId":"dgx-spark","generationQualified":true}');
    endpoint("http://127.0.0.1:3000/api/system", JSON.stringify({ busy: null, workers: { gpu: { running: false } } }));
    endpoint("http://127.0.0.1:3000/api/queue", JSON.stringify(queue));
  }
  executable(path.join(bin, "nvidia-smi"), 'echo "NVIDIA GB10"');
  executable(path.join(bin, "curl"), `${record}
url=""; code=0
for a in "$@"; do case "$a" in http*) url="$a" ;; %\\{http_code\\}) code=1 ;; esac; done
f="${http}/$(printf '%s' "$url" | tr -c 'a-zA-Z0-9' '_')"
if [ -f "$f" ]; then [ "$code" = 1 ] && printf 200 || cat "$f"; exit 0; fi
[ "$code" = 1 ] && printf 000
exit 7`);
  executable(path.join(bin, "systemctl"), record);
  const runs = path.join(home, "work/zb-studio/trainers/runs");
  mkdirSync(runs, { recursive: true });
  const lateRun = path.join(runs, "44444444-2222-4333-8444-555555555555");
  const lateSupervisor = path.join(root, "late-supervisor.pid");
  /* A trainer supervisor that goes live while the build runs: started by the stubbed build itself, detached from it. */
  const duringBuild = supervisorDuringBuild
    ? `mkdir -p "${lateRun}"
  python3 -c "import time; time.sleep(120)" /studio/scripts/trainer/trainer_supervisor.py --run-dir "${lateRun}" </dev/null >/dev/null 2>&1 &
  printf '{"pid": %s, "launchId": "L2"}\\n' "$!" > "${lateRun}/supervisor.pid"
  echo "$!" > "${lateSupervisor}"`
    : ":";
  executable(path.join(bin, "node"), `printf 'node %s\\n' "$*" >> "${log}"
case " $* " in *" build "*)
  mkdir -p "$ZB_NEXT_DIST_DIR" && echo built > "$ZB_NEXT_DIST_DIR/BUILD_ID"
  ${duringBuild}
  ;;
esac
exit 0`);
  executable(path.join(bin, "pkill"), record);
  executable(path.join(bin, "pgrep"), 'echo "1 python main.py --listen 127.0.0.1 --port 8188 --gpu-only"');
  executable(path.join(bin, "docker"), "true");
  executable(path.join(bin, "rsync"), `${record}
case " $* " in *" -ani "*) printf '<fcst...... lib/example.ts\\n' ;; esac`);
  executable(path.join(bin, "ssh"), `${record}
case " $* " in
  *" -G "*) echo "controlmaster auto"; exit 0 ;;
  *" -O "*) exit 1 ;;
  *"bash -s"*) joined="$*"; shift_args="\${joined#*bash -s -- }"; HOME="${home}" ZB_STUDIO_ROOT="${studio}" exec bash -s -- $shift_args ;;
  *) exit 0 ;;
esac`);
  executable(path.join(home, "bin/zb-studio-mode.sh"), `${record}
[ "$1" = status ] && echo "mode=studio"
exit 0`);
  executable(path.join(studio, "brain/brain-server.sh"), record);
  executable(path.join(studio, "brain/vlm-server.sh"), record);
  writeFileSync(path.join(studio, ".env.local"), "COCKPIT_HARDWARE_PROFILE=dgx-spark\n");
  mkdirSync(path.join(home, ".config/systemd/user"), { recursive: true });
  writeFileSync(path.join(home, ".config/systemd/user/zb-studio-next.service"), "[Service]\nTimeoutStopSec=15\n");
  endpoint("http://127.0.0.1:39991/api/health", '{"online":true,"profileId":"dgx-spark"}');
  /* Short waits: a guard that fails lets the launcher go on to wait for a Next that is not coming, and that must fail fast. */
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ZB_STUDIO_ROOT: studio, ZB_DGX_SSH: "spark-test", ZB_DGX_LOCAL_PORT: "39991", ZB_NEXT_WAIT_SECS: "4", ZB_COMFY_WAIT_SECS: "4" };
  const children = [];
  return {
    studio,
    run: (script, args) => spawnSync("bash", [path.join(REPO, script), ...args], { env, encoding: "utf8", cwd: REPO, input: "" }),
    calls: () => readFileSync(log, "utf8"),
    /** A live process whose command line is a trainer supervisor's, and its run folder's supervisor.pid. */
    liveSupervisor(runId = "11111111-2222-4333-8444-555555555555") {
      const runDir = path.join(runs, runId);
      mkdirSync(runDir, { recursive: true });
      const child = spawn("python3", ["-c", "import time; time.sleep(120)", "/studio/scripts/trainer/trainer_supervisor.py", "--run-dir", runDir], { stdio: "ignore" });
      children.push(child);
      writeFileSync(path.join(runDir, "supervisor.pid"), JSON.stringify({ pid: child.pid, launchId: "L1" }));
      return child;
    },
    /** A supervisor.pid naming a pid that is some other program. */
    recycledPid(runId = "22222222-2222-4333-8444-555555555555") {
      const runDir = path.join(runs, runId);
      mkdirSync(runDir, { recursive: true });
      const child = spawn("python3", ["-c", "import time; time.sleep(120)"], { stdio: "ignore" });
      children.push(child);
      writeFileSync(path.join(runDir, "supervisor.pid"), JSON.stringify({ pid: child.pid, launchId: "L1" }));
      return child;
    },
    deadPid(runId = "33333333-2222-4333-8444-555555555555") {
      const runDir = path.join(runs, runId);
      mkdirSync(runDir, { recursive: true });
      writeFileSync(path.join(runDir, "supervisor.pid"), JSON.stringify({ pid: 999_999_9, launchId: "L1" }));
    },
    cleanup() {
      for (const child of children) child.kill("SIGKILL");
      try {
        process.kill(Number(readFileSync(lateSupervisor, "utf8").trim()), "SIGKILL");
      } catch {
        /* no supervisor was started during a build */
      }
      rmSync(root, { recursive: true, force: true });
    },
  };
}

test("1. deploy is refused while a trainer supervisor is live, with Next up", async () => {
  const host = sparkHost();
  try {
    const supervisor = host.liveSupervisor();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const result = host.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, new RegExp(`a training run is live \\(run 11111111-2222-4333-8444-555555555555, supervisor pid ${supervisor.pid}\\)`));
    assert.doesNotMatch(host.calls(), /^node /m, "nothing was built");
    const status = host.run("scripts/spark/studio-ensure.sh", ["status"]);
    assert.match(status.stdout, /^trainingLive=yes$/m);
    assert.match(status.stdout, /^gpuBusy=yes$/m);
  } finally {
    host.cleanup();
  }
});

test("2. and with Next DOWN, where /api/system cannot answer", async () => {
  const host = sparkHost({ nextUp: false });
  try {
    host.liveSupervisor();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const result = host.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /a training run is live/);
    assert.doesNotMatch(host.calls(), /^node /m);
    assert.doesNotMatch(host.calls(), /^systemctl .*restart/m, "Next was not restarted");
  } finally {
    host.cleanup();
  }
});

test("3. studio:dgx --sync compares and writes nothing while a training run is live (Next down)", async () => {
  const host = sparkHost({ nextUp: false });
  try {
    host.liveSupervisor();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const result = host.run("scripts/studio-dgx.sh", ["up", "--sync", "--yes"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /a training run is live on the Spark \(run 11111111-2222-4333-8444-555555555555/);
    assert.doesNotMatch(host.calls(), /^rsync /m, "not even the comparison ran");
  } finally {
    host.cleanup();
  }
});

test("4. deploy is refused while a training Run is only queued, even if /api/system's busy line says nothing", () => {
  const host = sparkHost({ queue: { items: [{ jobId: "j1", kind: "training", status: "queued", jobClass: "gpu", shotLabel: "Training Bandwidth · queued" }], comfyReachable: true } });
  try {
    const result = host.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /render is in flight/);
    assert.doesNotMatch(host.calls(), /^node /m);
  } finally {
    host.cleanup();
  }
});

test("5. down is refused while a training run is live, unless --force", async () => {
  const host = sparkHost();
  try {
    host.liveSupervisor();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const refused = host.run("scripts/spark/studio-ensure.sh", ["down"]);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /a training run is live .* pass --force/);
    assert.doesNotMatch(host.calls(), /^systemctl .*stop/m);
    const forced = host.run("scripts/spark/studio-ensure.sh", ["down", "--force"]);
    assert.equal(forced.status, 0, forced.stdout + forced.stderr);
  } finally {
    host.cleanup();
  }
});

test("6. a finished run's dead pid, and a pid recycled by another program, hold nothing", async () => {
  const host = sparkHost();
  try {
    host.deadPid();
    host.recycledPid();
    await new Promise((resolve) => setTimeout(resolve, 150));
    const status = host.run("scripts/spark/studio-ensure.sh", ["status"]);
    assert.match(status.stdout, /^trainingLive=no$/m);
    const deployed = host.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(deployed.status, 0, deployed.stdout + deployed.stderr);
    assert.match(host.calls(), /^node .*next build/m, "the deploy went ahead");
  } finally {
    host.cleanup();
  }
});

test("7. a training run that goes live DURING the build stops the switch, with Next down: built, never served", () => {
  const host = sparkHost({ nextUp: false, supervisorDuringBuild: true });
  try {
    const result = host.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /a render or a training run started while building; \.next\/slot-a is ready but the server was not restarted/);
    assert.match(host.calls(), /^node .*next build/m, "the build ran: nothing was live when it started");
    assert.doesNotMatch(host.calls(), /^systemctl .*restart/m, "Next was not restarted onto the new build");
    assert.throws(() => readFileSync(path.join(host.studio, ".zb-next-slot"), "utf8"), "the served slot was not switched");
  } finally {
    host.cleanup();
  }
});
