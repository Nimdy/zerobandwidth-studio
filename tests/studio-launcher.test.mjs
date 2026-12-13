import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

// The studio launchers run real bash against stubbed host commands. Every stub
// appends its argv to calls.log, so a test can prove what a script did NOT do.

const REPO = process.cwd();

function executable(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

function sparkHost({ gpu = "NVIDIA GB10", gpuRunning = false, comfyUp = true, nextUp = true, sglangUp = false, buildFails = false, rsyncDiffers = true, pushFails = false } = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-studio-launcher-"));
  const bin = path.join(root, "bin");
  const home = path.join(root, "home");
  const studio = path.join(home, "work/zb-studio/zerobandwidth-studio");
  const http = path.join(root, "http");
  const log = path.join(root, "calls.log");
  mkdirSync(http, { recursive: true });
  writeFileSync(log, "");
  const record = `printf '%s %s\\n' "$(basename "$0")" "$*" >> "${log}"`;

  const endpoint = (url, body) => writeFileSync(path.join(http, url.replace(/[^a-zA-Z0-9]/g, "_")), body);
  if (comfyUp) {
    endpoint("http://127.0.0.1:8188/system_stats", "{}");
    endpoint("http://127.0.0.1:8188/queue", '{"queue_running":[],"queue_pending":[]}');
  }
  if (nextUp) {
    endpoint("http://127.0.0.1:3000/api/health", '{"online":true,"profileId":"dgx-spark","generationQualified":true}');
    endpoint("http://127.0.0.1:3000/api/system", JSON.stringify({ busy: null, workers: { gpu: { running: gpuRunning } } }));
  }

  executable(path.join(bin, "nvidia-smi"), `echo "${gpu}"`);
  executable(path.join(bin, "curl"), `${record}
url=""; code=0
for a in "$@"; do case "$a" in http*) url="$a" ;; %\\{http_code\\}) code=1 ;; esac; done
f="${http}/$(printf '%s' "$url" | tr -c 'a-zA-Z0-9' '_')"
if [ -f "$f" ]; then [ "$code" = 1 ] && printf 200 || cat "$f"; exit 0; fi
[ "$code" = 1 ] && printf 000
exit 7`);
  executable(path.join(bin, "systemctl"), record);
  /* node is the build: it records the slot it was asked to build into and whether Next was told telemetry is off,
     and writes that slot's BUILD_ID unless the build is set to fail. */
  executable(path.join(bin, "node"), `printf 'node %s dist=%s skiptypecheck=%s telemetry=%s\\n' "$*" "\${ZB_NEXT_DIST_DIR:-}" "\${ZB_NEXT_SKIP_TYPECHECK:-}" "\${NEXT_TELEMETRY_DISABLED-unset}" >> "${log}"
case " $* " in *" build "*) ${buildFails ? 'echo "Type error: broken"; exit 1' : 'mkdir -p "$ZB_NEXT_DIST_DIR" && echo built > "$ZB_NEXT_DIST_DIR/BUILD_ID"'} ;; esac
exit 0`);
  executable(path.join(bin, "pkill"), record);
  executable(path.join(bin, "pgrep"), `echo "1 python main.py --listen 127.0.0.1 --port 8188 --gpu-only"`);
  executable(path.join(bin, "docker"), sglangUp ? `echo qwen38-sglang` : "true");
  executable(path.join(bin, "rsync"), `${record}
case " $* " in *" -ani "*) ${rsyncDiffers ? "printf '<fcst...... lib/example.ts\\n'" : "true"} ;; *" --backup "*) ${pushFails ? "exit 23" : "true"} ;; esac`);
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
  /* The Spark's Next unit is installed, as it is on the real machine. */
  mkdirSync(path.join(home, ".config/systemd/user"), { recursive: true });
  writeFileSync(path.join(home, ".config/systemd/user/zb-studio-next.service"), "[Service]\n");

  // A disposable copy of the stop entry point with every 5090 stop target
  // stubbed, so even a broken Spark branch cannot stop a real local stack.
  const tree = path.join(root, "tree");
  for (const file of ["cockpit-down.sh", "scripts/studio-host.sh", "scripts/spark/studio-ensure.sh"]) {
    mkdirSync(path.dirname(path.join(tree, file)), { recursive: true });
    writeFileSync(path.join(tree, file), readFileSync(path.join(REPO, file)));
    chmodSync(path.join(tree, file), 0o755);
  }
  for (const stub of ["ComfyUI/comfyui-server.sh", "brain/brain-server.sh", "brain/vlm-server.sh"]) {
    executable(path.join(tree, stub), record);
  }

  // The local tunnel port is stubbed too, so a real listener on this machine never decides a test.
  endpoint("http://127.0.0.1:39991/api/health", '{"online":true,"profileId":"dgx-spark"}');
  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ZB_STUDIO_ROOT: studio, ZB_DGX_SSH: "spark-test", ZB_DGX_LOCAL_PORT: "39991" };
  return {
    run(script, args) {
      const base = script === "cockpit-down.sh" ? tree : REPO;
      return spawnSync("bash", [path.join(base, script), ...args], { env, encoding: "utf8", cwd: base, input: "" });
    },
    calls: () => readFileSync(log, "utf8"),
    env,
    studio,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test("studio-ensure down refuses while the Spark GPU worker is rendering", () => {
  const host = sparkHost({ gpuRunning: true });
  try {
    const refused = host.run("scripts/spark/studio-ensure.sh", ["down"]);
    assert.equal(refused.status, 1, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /render is in flight/);
    assert.doesNotMatch(host.calls(), /^systemctl .*stop/m, "nothing may be stopped mid-render");

    const forced = host.run("scripts/spark/studio-ensure.sh", ["down", "--force"]);
    assert.equal(forced.status, 0, forced.stdout + forced.stderr);
    assert.match(host.calls(), /^systemctl --user stop zb-studio-next\.service$/m);
    assert.match(host.calls(), /^systemctl --user stop zb-comfy\.service$/m);
  } finally {
    host.cleanup();
  }
});

test("studio-ensure is Spark-only and never manages services on the 5090", () => {
  const host = sparkHost({ gpu: "NVIDIA GeForce RTX 5090" });
  try {
    for (const action of ["up", "down", "deploy"]) {
      const result = host.run("scripts/spark/studio-ensure.sh", [action, "--force"].slice(0, action === "down" ? 2 : 1));
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, /Spark-only/);
    }
    assert.equal(host.calls().split("\n").filter((line) => /^(systemctl|pkill|brain-server|zb-studio-mode|node )/.test(line)).length, 0);
  } finally {
    host.cleanup();
  }
});

test("studio-ensure up on a running studio switches no mode and starts nothing twice", () => {
  const host = sparkHost();
  try {
    const result = host.run("scripts/spark/studio-ensure.sh", ["up"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /already STUDIO/);
    assert.doesNotMatch(host.calls(), /^zb-studio-mode\.sh studio$/m, "a live studio must not be re-switched (mode.sh refuses)");
    assert.doesNotMatch(host.calls(), /^systemctl --user start/m);
  } finally {
    host.cleanup();
  }
});

test("studio-ensure up refuses when SGLang and ComfyUI are both up", () => {
  const host = sparkHost({ sglangUp: true });
  try {
    const result = host.run("scripts/spark/studio-ensure.sh", ["up"]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /both up/);
  } finally {
    host.cleanup();
  }
});

test("studio:dgx --sync writes nothing while the Spark is rendering", () => {
  const host = sparkHost({ gpuRunning: true });
  try {
    const result = host.run("scripts/studio-dgx.sh", ["up", "--sync", "--yes"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /rendering/);
    assert.doesNotMatch(host.calls(), /^rsync /m, "not even a comparison runs while a worker could be superseded");
  } finally {
    host.cleanup();
  }
});

test("studio:dgx --sync compares, then refuses to overwrite without a terminal or --yes", () => {
  const host = sparkHost();
  try {
    const result = host.run("scripts/studio-dgx.sh", ["up", "--sync"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stdout, /1 file\(s\) differ/);
    assert.match(result.stderr, /pass --yes/);
    const rsyncCalls = host.calls().split("\n").filter((line) => line.startsWith("rsync "));
    assert.equal(rsyncCalls.length, 1);
    assert.match(rsyncCalls[0], / -ani /, "the only rsync allowed is the dry-run comparison");
  } finally {
    host.cleanup();
  }
});

/* Sync-backup retention (2026-12-01 storage lifecycle): 271 backups had piled up on the Spark since 2026-09-14. */
function seedSyncBackups(studio, { stamps, named = [], pinned = [] }) {
  const dir = path.join(studio, ".zb-sync-backup");
  for (const name of [...stamps, ...named]) {
    mkdirSync(path.join(dir, name, "lib"), { recursive: true });
    writeFileSync(path.join(dir, name, "lib/example.ts"), name);
  }
  if (pinned.length) writeFileSync(path.join(dir, "PINNED"), `# recovery checkpoints a record names\n${pinned.join("\n")}\n`);
  return () => readdirSync(dir).filter((name) => name !== "PINNED").sort();
}

const STAMPS = Array.from({ length: 14 }, (_, i) => `202609${String(i + 10).padStart(2, "0")}T120000Z`);

test("studio:dgx --sync --yes then keeps the newest ten stamped sync backups, the PINNED ones and every named checkpoint", () => {
  const host = sparkHost();
  try {
    const left = seedSyncBackups(host.studio, { stamps: STAMPS, named: ["f5-d1-20261002", "oracle-init-20261003"], pinned: [STAMPS[0]] });
    const result = host.run("scripts/studio-dgx.sh", ["up", "--sync", "--yes"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.deepEqual(left(), [STAMPS[0], ...STAMPS.slice(4), "f5-d1-20261002", "oracle-init-20261003"].sort(),
      "the three oldest unpinned stamps go; the pinned oldest, the newest ten and the named checkpoints stay");
    assert.match(result.stdout, /sync backups: kept 11 stamped .*pruned 3/);
    const calls = host.calls().split("\n");
    const push = calls.findIndex((line) => /^rsync -a --checksum /.test(line));
    const prune = calls.findIndex((line) => /^ssh .*bash -s -- prune-sync-backups \d{8}T\d{6}Z$/.test(line));
    assert.ok(push >= 0 && prune > push, `retention runs only after the push completed:\n${calls.join("\n")}`);
  } finally {
    host.cleanup();
  }
});

test("a failed studio:dgx push prunes no sync backup", () => {
  const host = sparkHost({ pushFails: true });
  try {
    const left = seedSyncBackups(host.studio, { stamps: STAMPS });
    const result = host.run("scripts/studio-dgx.sh", ["up", "--sync", "--yes"]);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /rsync failed/);
    assert.deepEqual(left(), [...STAMPS].sort(), "every backup is still there: the new one may be incomplete");
    assert.doesNotMatch(host.calls(), /prune-sync-backups/);
  } finally {
    host.cleanup();
  }
});

test("sync-backup retention refuses a bad keep count and leaves every backup", () => {
  const host = sparkHost();
  try {
    const left = seedSyncBackups(host.studio, { stamps: STAMPS });
    for (const keep of ["0", "ten", "-3"]) {
      const result = spawnSync("bash", [path.join(REPO, "scripts/spark/studio-ensure.sh"), "prune-sync-backups"],
        { env: { ...host.env, ZB_SYNC_BACKUP_KEEP: keep }, encoding: "utf8", input: "" });
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(result.stderr, /ZB_SYNC_BACKUP_KEEP must be/);
    }
    assert.deepEqual(left(), [...STAMPS].sort());
  } finally {
    host.cleanup();
  }
});

test("studio:dgx --sync --yes pushes before starting, then marks the Spark tree", () => {
  const host = sparkHost();
  try {
    const result = host.run("scripts/studio-dgx.sh", ["up", "--sync", "--yes"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const calls = host.calls().split("\n");
    const dryRun = calls.findIndex((line) => /^rsync -ani /.test(line));
    const push = calls.findIndex((line) => /^rsync -a --checksum /.test(line));
    const marker = calls.findIndex((line) => /^ssh .*\.zb-deploy-revision/.test(line));
    const start = calls.findIndex((line) => /^ssh .*bash -s -- up/.test(line));
    const deploy = calls.findIndex((line) => /^ssh .*bash -s -- deploy/.test(line));
    const build = calls.findIndex((line) => /^node .*next build/.test(line));
    assert.ok(dryRun >= 0 && push > dryRun && marker > push && start > marker && deploy > start && build > deploy, calls.join("\n"));
    assert.match(result.stdout, /serving \.next\/slot-a/, "pushed files are built and served, never compiled on first use");
    assert.match(result.stdout, /tunnel already serves the Spark/);
  } finally {
    host.cleanup();
  }
});

test("studio-ensure deploy builds into the idle slot while the studio serves, then switches to it and loads the first pages", () => {
  const host = sparkHost();
  try {
    writeFileSync(path.join(host.studio, ".zb-deploy-revision"), "abc1234\n2026-09-15T00:00:00Z\n");
    const first = host.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(first.status, 0, first.stdout + first.stderr);
    const calls = host.calls().split("\n");
    const build = calls.findIndex((line) => /^node .*next build --webpack dist=\.next\/slot-a skiptypecheck=1 telemetry=1$/.test(line));
    const restart = calls.findIndex((line) => line === "systemctl --user restart zb-studio-next.service");
    const warm = calls.findIndex((line, index) => index > restart && /^curl .*http:\/\/127\.0\.0\.1:3000\/api\/projects$/.test(line));
    assert.ok(build >= 0 && restart > build && warm > restart, calls.join("\n"));
    assert.match(readFileSync(path.join(host.studio, ".zb-next-slot"), "utf8"), /^slot-a\nabc1234 /);

    const second = host.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(second.status, 0, second.stdout + second.stderr);
    assert.match(host.calls(), /next build --webpack dist=\.next\/slot-b /, "the next build goes into the other slot, never under the one being served");
    assert.match(readFileSync(path.join(host.studio, ".zb-next-slot"), "utf8"), /^slot-b\n/);
    assert.match(host.run("scripts/spark/studio-ensure.sh", ["status"]).stdout, /^nextMode=production$/m);
  } finally {
    host.cleanup();
  }
});

test("studio-ensure deploy builds nothing while rendering, and a failed build switches nothing", () => {
  const busy = sparkHost({ gpuRunning: true });
  try {
    const refused = busy.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(refused.status, 1, refused.stdout + refused.stderr);
    assert.match(refused.stderr, /render is in flight/);
    assert.doesNotMatch(busy.calls(), /^node /m, "no build competes with a render");
    assert.doesNotMatch(busy.calls(), /^systemctl /m);
  } finally {
    busy.cleanup();
  }
  const broken = sparkHost({ buildFails: true });
  try {
    writeFileSync(path.join(broken.studio, ".zb-next-slot"), "slot-b\nold 2026-09-14T00:00:00Z\n");
    mkdirSync(path.join(broken.studio, ".next/slot-b"), { recursive: true });
    writeFileSync(path.join(broken.studio, ".next/slot-b/BUILD_ID"), "old");
    const failed = broken.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(failed.status, 1, failed.stdout + failed.stderr);
    assert.match(failed.stderr, /Type error: broken/);
    assert.match(failed.stderr, /still serves the previous build/);
    assert.doesNotMatch(broken.calls(), /^systemctl --user restart/m, "the live server is left alone");
    assert.match(readFileSync(path.join(broken.studio, ".zb-next-slot"), "utf8"), /^slot-b\nold /, "the slot being served is unchanged");
  } finally {
    broken.cleanup();
  }
});

test("start-next serves the production build named in .zb-next-slot, and dev only before the first build or when asked", () => {
  const host = sparkHost();
  try {
    const start = (env = {}) => spawnSync("bash", [path.join(REPO, "scripts/spark/start-next.sh")], {
      env: { PATH: `${path.dirname(host.studio)}/../../../bin:/usr/bin:/bin`, HOME: path.join(host.studio, "../../.."), ZB_STUDIO_ROOT: host.studio, ...env }, encoding: "utf8",
    });
    const lastNode = () => host.calls().split("\n").filter((line) => line.startsWith("node ")).at(-1);
    assert.equal(start().status, 0);
    assert.match(lastNode(), /next dev --webpack /, "no build yet: dev");
    writeFileSync(path.join(host.studio, ".zb-next-slot"), "slot-a\nabc 2026-09-15T00:00:00Z\n");
    mkdirSync(path.join(host.studio, ".next/slot-a"), { recursive: true });
    writeFileSync(path.join(host.studio, ".next/slot-a/BUILD_ID"), "built");
    assert.equal(start().status, 0);
    assert.match(lastNode(), /next start --hostname 127\.0\.0\.1 --port 3000 dist=\.next\/slot-a /);
    assert.equal(start({ ZB_NEXT_MODE: "dev" }).status, 0);
    assert.match(lastNode(), /next dev --webpack /, "dev on request");
    mkdirSync(path.join(host.studio, "elsewhere"), { recursive: true });
    writeFileSync(path.join(host.studio, "elsewhere/BUILD_ID"), "planted");
    writeFileSync(path.join(host.studio, ".zb-next-slot"), "../elsewhere\n");
    assert.equal(start().status, 0);
    assert.match(lastNode(), /next dev --webpack /, "a slot name that is not slot-a or slot-b is never served");
  } finally {
    host.cleanup();
  }
});

test("start-next starts Next while ComfyUI is stopped, so the System page stays up to start it (2026-11-23)", () => {
  /* The System page's Stop really stops ComfyUI now, and zb-studio-next.service has Restart=no: a start that refused
   * here left the studio and its System page down after any Next restart or deploy (review of the ComfyUI controls). */
  const host = sparkHost({ comfyUp: false });
  try {
    writeFileSync(path.join(host.studio, ".zb-next-slot"), "slot-a\nabc 2026-11-23T00:00:00Z\n");
    mkdirSync(path.join(host.studio, ".next/slot-a"), { recursive: true });
    writeFileSync(path.join(host.studio, ".next/slot-a/BUILD_ID"), "built");
    const result = spawnSync("bash", [path.join(REPO, "scripts/spark/start-next.sh")], {
      env: { PATH: `${path.dirname(host.studio)}/../../../bin:/usr/bin:/bin`, HOME: path.join(host.studio, "../../.."), ZB_STUDIO_ROOT: host.studio }, encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stderr, /ComfyUI is not up .*starting Next anyway/);
    assert.match(host.calls().split("\n").filter((line) => line.startsWith("node ")).at(-1) ?? "", /next start --hostname 127\.0\.0\.1 --port 3000 dist=\.next\/slot-a /);
  } finally {
    host.cleanup();
  }
});

test("cockpit-down hands a Spark host to studio-ensure instead of the 5090 stop path", () => {
  assert.ok(existsSync("scripts/spark/studio-ensure.sh"));
  const host = sparkHost({ gpuRunning: true });
  try {
    const result = host.run("cockpit-down.sh", []);
    // The Spark path is the one that knows about renders; the 5090 path would
    // have pkilled "next dev" without asking.
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /render is in flight/);
    assert.doesNotMatch(host.calls(), /^(pkill|comfyui-server\.sh) /m);
  } finally {
    host.cleanup();
  }
});

/* 2026-09-28: a sync pushed files, its build was refused because a render had started, and the next
   sync found nothing to push, skipped the build and reported the tree's revision as deployed while
   the studio kept serving the previous build. */
function servedAndTree(host, { built, tree }) {
  mkdirSync(path.join(host.studio, ".next/slot-a"), { recursive: true });
  writeFileSync(path.join(host.studio, ".next/slot-a/BUILD_ID"), "old\n");
  writeFileSync(path.join(host.studio, ".zb-next-slot"), `slot-a\n${built} 2026-09-28T05:00:00Z\n`);
  writeFileSync(path.join(host.studio, ".zb-deploy-revision"), `${tree}\n2026-09-28T13:35:20Z\n`);
}

test("studio:dgx --sync builds a tree that was pushed but never built, although nothing differs now", () => {
  const host = sparkHost({ rsyncDiffers: false });
  try {
    servedAndTree(host, { built: "24913c50", tree: "4d077cce" });
    const result = host.run("scripts/studio-dgx.sh", ["up", "--sync", "--yes"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /already matches this checkout/);
    assert.match(result.stdout, /never built/);
    assert.match(host.calls(), /^node .*next build/m, "the pushed tree must be built");
    assert.match(result.stdout, /serving \.next\/slot-b/);
  } finally {
    host.cleanup();
  }
});

test("studio:dgx --sync builds nothing when the served build is the tree", () => {
  const host = sparkHost({ rsyncDiffers: false });
  try {
    servedAndTree(host, { built: "4d077cce", tree: "4d077cce" });
    const result = host.run("scripts/studio-dgx.sh", ["up", "--sync", "--yes"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(host.calls(), /^node .*next build/m);
    assert.match(result.stdout, /serving +build of 4d077cce/);
  } finally {
    host.cleanup();
  }
});

/* NEXT.JS TELEMETRY OFF (owner, 2026-11-23). The stub node writes down NEXT_TELEMETRY_DISABLED as each Next starts,
   and nothing in these hosts' environments sets it, so only the launcher can. Break-tested 2026-11-23: dropping it
   from the deploy build, or the export from start-next.sh, fails the test that runs it. */
const nextStarts = (calls) => calls.split("\n").filter((line) => /^node .*next\/dist\/bin\/next (build|start|dev) /.test(line));

test("the Spark's deploy build tells Next telemetry is off", () => {
  const host = sparkHost();
  try {
    const result = host.run("scripts/spark/studio-ensure.sh", ["deploy"]);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const builds = nextStarts(host.calls());
    assert.equal(builds.length, 1, host.calls());
    assert.match(builds[0], / telemetry=1$/, "the deploy build must run next build with NEXT_TELEMETRY_DISABLED=1");
  } finally {
    host.cleanup();
  }
});

test("the Spark's unit launcher tells every Next it starts that telemetry is off: dev, the plain build and a slot", () => {
  const host = sparkHost();
  try {
    const start = () => spawnSync("bash", [path.join(REPO, "scripts/spark/start-next.sh")], {
      env: { PATH: `${path.dirname(host.studio)}/../../../bin:/usr/bin:/bin`, HOME: path.join(host.studio, "../../.."), ZB_STUDIO_ROOT: host.studio }, encoding: "utf8",
    });
    assert.equal(start().status, 0, "no build yet: dev");
    mkdirSync(path.join(host.studio, ".next"), { recursive: true });
    writeFileSync(path.join(host.studio, ".next/BUILD_ID"), "built");
    assert.equal(start().status, 0, "an initial install's plain .next build");
    writeFileSync(path.join(host.studio, ".zb-next-slot"), "slot-a\nabc 2026-11-23T00:00:00Z\n");
    mkdirSync(path.join(host.studio, ".next/slot-a"), { recursive: true });
    writeFileSync(path.join(host.studio, ".next/slot-a/BUILD_ID"), "built");
    assert.equal(start().status, 0, "the slot .zb-next-slot names");
    const starts = nextStarts(host.calls());
    assert.deepEqual(starts.map((line) => /\/next (build|start|dev) /.exec(line)[1]), ["dev", "start", "start"], host.calls());
    for (const line of starts) assert.match(line, / telemetry=1$/, `start-next.sh must export NEXT_TELEMETRY_DISABLED=1: ${line}`);
  } finally {
    host.cleanup();
  }
});
