/**
 * THE SPARK INSTALLS THE COCKPIT'S COMFYUI NODE PACKS (2026-09-27).
 *
 * `scripts/spark/studio-ensure.sh` copies `comfy-nodes/cockpit-taps` from the
 * synced tree into a content-hashed folder and points ComfyUI's custom_nodes at
 * it with one rename. When the pack ComfyUI LOADED (read from /object_info)
 * differs from the one installed, it never restarts ComfyUI itself: it asks the
 * cockpit's guardian (POST /api/system/comfy/node-packs), which decides and
 * restarts inside the heavy slot (tests/comfy-node-pack-reload.test.mjs holds
 * that side), and relays the answer. Otherwise it says the pack loads at
 * ComfyUI's next start.
 *
 * Every line runs for real under bash in a sandbox HOME, with the real
 * pack_hash.py on the system python3, and stubbed `curl` (the cockpit and
 * ComfyUI, the guardian's answer included), `systemctl`, `nvidia-smi` and a
 * restart-comfy-user.sh that records any call. Nothing real is started or
 * stopped.
 *
 * Break-tested 2026-09-27, each mutation against the test named:
 *   - staging the link inside custom_nodes      -> "a fresh install with ComfyUI down" (the mv stub sees it)
 *   - ignoring the once-per-version marker      -> "a pack that does not load after its restart"
 *   - overwriting a real folder                 -> "a folder a person put in custom_nodes"
 *   - asking for a ComfyUI that has the pack    -> "a ComfyUI that already loaded the installed pack"
 *   - not verifying the copy against its source -> "a copy that does not hash like its source"
 * and, after the review of 2026-09-27 moved the restart into the guardian:
 *   - the installer running restart-comfy-user.sh itself again (the old
 *     `ZB_COMFY_VRAM_POLICY="$policy" ... restart-comfy-user.sh` block)
 *                                               -> "an idle ComfyUI running an older pack" (restart script called)
 *   - writing the marker for a refusal          -> "the guardian's refusal is relayed"
 *   - asking a cockpit that is down             -> "a cockpit that is down is not asked"
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync, chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  readlinkSync, rmSync, writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";

const REPO = process.cwd();
const PACK_SRC = path.join(REPO, "comfy-nodes/cockpit-taps");
const ATTENTION_SRC = path.join(REPO, "comfy-nodes/cockpit-attention-v1");
const ATTENTION_PROBE_URL = "http://127.0.0.1:8188/object_info/CockpitAttentionManifestV1";
const ATTENTION_V2_SRC = path.join(REPO, "comfy-nodes/cockpit-attention-v2");
const ATTENTION_V2_PROBE_URL = "http://127.0.0.1:8188/object_info/CockpitAttentionManifestV2";
const ATTENTION_V3_SRC = path.join(REPO, "comfy-nodes/cockpit-attention-v3");
const ATTENTION_V3_PROBE_URL = "http://127.0.0.1:8188/object_info/CockpitAttentionManifestV3";
const ATTENTION_V4_SRC = path.join(REPO, "comfy-nodes/cockpit-attention-v4");
const ATTENTION_V4_PROBE_URL = "http://127.0.0.1:8188/object_info/CockpitAttentionManifestV4";
const PROBE_URL = "http://127.0.0.1:8188/object_info/CockpitTapManifest";

function executable(file, body) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

function packHash(dir) {
  const run = spawnSync("python3", [path.join(PACK_SRC, "pack_hash.py"), dir], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return run.stdout.trim();
}

const OLD_HASH = "a".repeat(64);

/**
 * A Spark: the studio tree with a copy of the real pack, a ComfyUI root, the
 * ComfyUI unit, and HTTP answers kept as files the curl stub serves.
 */
function spark({
  comfyUp = true, nextUp = true, gpuRunning = false,
  comfyQueue = { queue_running: [], queue_pending: [] }, loaded = OLD_HASH,
  policy = "studio", setBy = "hand", withPack = true, withAttention = false, attentionLoaded = null, withAttentionV2 = false, attentionV2Loaded = null, withAttentionV3 = false, attentionV3Loaded = null, withAttentionV4 = false, attentionV4Loaded = null,
} = {}) {
  const root = mkdtempSync(path.join(os.tmpdir(), "zb-node-packs-"));
  const bin = path.join(root, "bin");
  const home = path.join(root, "home");
  const studio = path.join(home, "work/zb-studio/zerobandwidth-studio");
  const comfy = path.join(home, "work/zb-studio/ComfyUI");
  const store = path.join(home, "work/zb-studio/comfy-node-packs/cockpit-taps");
  const link = path.join(comfy, "custom_nodes/cockpit-taps");
  const attentionStore = path.join(home, "work/zb-studio/comfy-node-packs/cockpit-attention-v1");
  const attentionLink = path.join(comfy, "custom_nodes/cockpit-attention-v1");
  const attentionV2Store = path.join(home, "work/zb-studio/comfy-node-packs/cockpit-attention-v2");
  const attentionV2Link = path.join(comfy, "custom_nodes/cockpit-attention-v2");
  const attentionV3Store = path.join(home, "work/zb-studio/comfy-node-packs/cockpit-attention-v3");
  const attentionV3Link = path.join(comfy, "custom_nodes/cockpit-attention-v3");
  const attentionV4Store = path.join(home, "work/zb-studio/comfy-node-packs/cockpit-attention-v4");
  const attentionV4Link = path.join(comfy, "custom_nodes/cockpit-attention-v4");
  const http = path.join(root, "http");
  const flags = path.join(root, "flags");
  const log = path.join(root, "calls.log");
  for (const dir of [http, flags, path.join(comfy, "custom_nodes")]) mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(comfy, "main.py"), "# ComfyUI\n");
  writeFileSync(log, "");
  if (withPack) {
    for (const name of ["__init__.py", "pack_hash.py", "taps.py"]) {
      mkdirSync(path.join(studio, "comfy-nodes/cockpit-taps"), { recursive: true });
      cpSync(path.join(PACK_SRC, name), path.join(studio, "comfy-nodes/cockpit-taps", name));
    }
  }
  if (withAttention) {
    mkdirSync(path.join(studio, "comfy-nodes/cockpit-attention-v1"), { recursive: true });
    for (const name of ["__init__.py", "bootstrap.py", "bridge.py", "conditioning.py", "observer.py", "pack_hash.py"]) {
      cpSync(path.join(ATTENTION_SRC, name), path.join(studio, "comfy-nodes/cockpit-attention-v1", name));
    }
  }
  if (withAttentionV2) {
    mkdirSync(path.join(studio, "comfy-nodes/cockpit-attention-v2"), { recursive: true });
    for (const name of ["__init__.py", "bootstrap.py", "bridge.py", "conditioning.py", "observer.py", "pack_hash.py"]) {
      cpSync(path.join(ATTENTION_V2_SRC, name), path.join(studio, "comfy-nodes/cockpit-attention-v2", name));
    }
  }
  if (withAttentionV3) {
    mkdirSync(path.join(studio, "comfy-nodes/cockpit-attention-v3"), { recursive: true });
    for (const name of ["__init__.py", "bootstrap.py", "bridge.py", "conditioning.py", "observer.py", "pack_hash.py"]) {
      cpSync(path.join(ATTENTION_V3_SRC, name), path.join(studio, "comfy-nodes/cockpit-attention-v3", name));
    }
  }
  if (withAttentionV4) {
    mkdirSync(path.join(studio, "comfy-nodes/cockpit-attention-v4"), { recursive: true });
    for (const name of ["__init__.py", "bootstrap.py", "bridge.py", "conditioning.py", "observer.py", "pack_hash.py"]) {
      cpSync(path.join(ATTENTION_V4_SRC, name), path.join(studio, "comfy-nodes/cockpit-attention-v4", name));
    }
  }
  mkdirSync(path.join(home, ".config/systemd/user"), { recursive: true });
  writeFileSync(path.join(home, ".config/systemd/user/zb-comfy.service"),
    `[Service]\nEnvironment=HOME=%h\nEnvironment=ZB_COMFY_VRAM_POLICY=${policy}\nEnvironment=ZB_COMFY_POLICY_SET_BY=${setBy}\nRestart=on-failure\n`);

  const file = (url) => path.join(http, url.replace(/[^a-zA-Z0-9]/g, "_"));
  const endpoint = (url, body) => (body === null ? rmSync(file(url), { force: true }) : writeFileSync(file(url), body));
  const describe = (hash) => JSON.stringify({ CockpitTapManifest: { description: `Re-hashes... (cockpit-taps pack sha256:${hash})` } });
  const describeAttention = (hash) => JSON.stringify({ CockpitAttentionManifestV1: { description: `Unqualified sparse attention sidecar (cockpit-attention-v1 pack sha256:${hash}). Loaded identity only; no parity or semantic claim.` } });
  const describeAttentionV2 = (hash) => JSON.stringify({ CockpitAttentionManifestV2: { description: `(cockpit-attention-v2 pack sha256:${hash})` } });
  const describeAttentionV3 = (hash) => JSON.stringify({ CockpitAttentionManifestV3: { description: `(cockpit-attention-v3 pack sha256:${hash})` } });
  const describeAttentionV4 = (hash) => JSON.stringify({ CockpitAttentionManifestV4: { description: `(cockpit-attention-v4 pack sha256:${hash})` } });
  if (comfyUp) {
    endpoint("http://127.0.0.1:8188/system_stats", "{}");
    endpoint("http://127.0.0.1:8188/queue", JSON.stringify(comfyQueue));
    endpoint(PROBE_URL, loaded ? describe(loaded) : "{}");
    endpoint(ATTENTION_PROBE_URL, attentionLoaded ? describeAttention(attentionLoaded) : "{}");
    endpoint(ATTENTION_V2_PROBE_URL, attentionV2Loaded ? describeAttentionV2(attentionV2Loaded) : "{}");
    endpoint(ATTENTION_V3_PROBE_URL, attentionV3Loaded ? describeAttentionV3(attentionV3Loaded) : "{}");
    endpoint(ATTENTION_V4_PROBE_URL, attentionV4Loaded ? describeAttentionV4(attentionV4Loaded) : "{}");
  }
  if (nextUp) {
    endpoint("http://127.0.0.1:3000/api/health", '{"online":true,"profileId":"dgx-spark"}');
    endpoint("http://127.0.0.1:3000/api/system", JSON.stringify({ busy: null, workers: { gpu: { running: gpuRunning } } }));
  }

  const record = `printf '%s %s\\n' "$(basename "$0")" "$*" >> "${log}"`;
  /* What `up` and `deploy` need around the node-pack step, as studio-launcher.test.mjs stubs them. */
  executable(path.join(home, "bin/zb-studio-mode.sh"), `${record}\n[ "$1" = status ] && echo "mode=studio"\nexit 0`);
  executable(path.join(studio, "brain/brain-server.sh"), record);
  executable(path.join(studio, "brain/vlm-server.sh"), record);
  writeFileSync(path.join(studio, ".env.local"), "COCKPIT_HARDWARE_PROFILE=dgx-spark\n");
  writeFileSync(path.join(home, ".config/systemd/user/zb-studio-next.service"), "[Service]\nTimeoutStopSec=15\n");
  executable(path.join(bin, "docker"), "true");
  executable(path.join(bin, "pgrep"), 'echo "1 python main.py --listen 127.0.0.1 --port 8188 --gpu-only"');
  executable(path.join(bin, "sleep"), "exit 0");
  executable(path.join(bin, "node"), `${record}
case " $* " in *" build "*) mkdir -p "$ZB_NEXT_DIST_DIR" && echo built > "$ZB_NEXT_DIST_DIR/BUILD_ID" ;; esac
exit 0`);
  executable(path.join(bin, "nvidia-smi"), 'echo "NVIDIA GB10"');
  /* The real python3, except that a copy can be told to come out different from its source (a disk that lies). */
  executable(path.join(bin, "python3"), `
if [ "\${2:-}" = "--copy" ] && [ -f "${flags}/corrupt-copy" ]; then
  /usr/bin/python3 "$@" >/dev/null || exit $?
  if [ -f "$4/taps.py" ]; then echo "# flipped in the copy" >> "$4/taps.py"; else echo "# flipped in the copy" >> "$4/observer.py"; fi
  exec /usr/bin/python3 "$1" "$4"
fi
exec /usr/bin/python3 "$@"`);
  /* Every move records what custom_nodes holds at that instant: a staging entry there would be loaded by a ComfyUI starting right then. */
  executable(path.join(bin, "mv"), `printf 'mv-sees %s\\n' "$(ls -A "${path.join(comfy, "custom_nodes")}" | tr '\\n' ' ')" >> "${log}"\nexec /bin/mv "$@"`);
  /*
   * GETs are answered from files. The one POST is the guardian's restart
   * (app/api/system/comfy/node-packs): it answers only while the cockpit does,
   * with flags/reload-code (200 by default) and flags/reload-reason, and on
   * 200 it does what the guardian's restart does to ComfyUI: afterwards
   * /object_info lists whatever the link points at, unless the pack fails to
   * import.
   */
  executable(path.join(bin, "curl"), `
url=""; code=0; out=""; data=""; post=0; prev=""
for a in "$@"; do
  case "$prev" in -o) out="$a" ;; --data) data="$a" ;; esac
  case "$a" in http*) url="$a" ;; %\\{http_code\\}) code=1 ;; POST) post=1 ;; esac
  prev="$a"
done
f="${http}/$(printf '%s' "$url" | tr -c 'a-zA-Z0-9' '_')"
if [ "$post" = 1 ]; then
  [ -f "${file("http://127.0.0.1:3000/api/health")}" ] || { printf 000; exit 7; }
  printf 'reload %s %s\\n' "$url" "$data" >> "${log}"
  rc=200; [ -f "${flags}/reload-code" ] && rc="$(cat "${flags}/reload-code")"
  reason="busy"; [ -f "${flags}/reload-reason" ] && reason="$(cat "${flags}/reload-reason")"
  if [ "$rc" = 000 ]; then printf 000; exit 28; fi
  if [ "$rc" = 200 ]; then
    probe="${file(PROBE_URL)}"
    if [ -f "${flags}/load-fails" ]; then echo '{}' > "$probe"; else
      h="$(basename "$(readlink "${link}")")"
      printf '{"CockpitTapManifest":{"description":"(cockpit-taps pack sha256:%s)"}}' "$h" > "$probe"
    fi
    if [ -L "${attentionLink}" ]; then
      attention_probe="${file(ATTENTION_PROBE_URL)}"
      if [ -f "${flags}/load-fails" ]; then echo '{}' > "$attention_probe"; else
        h="$(basename "$(readlink "${attentionLink}")")"
        printf '{"CockpitAttentionManifestV1":{"description":"(cockpit-attention-v1 pack sha256:%s)"}}' "$h" > "$attention_probe"
      fi
    fi
    if [ -L "${attentionV2Link}" ]; then
      attention_probe="${file(ATTENTION_V2_PROBE_URL)}"
      if [ -f "${flags}/load-fails" ]; then echo '{}' > "$attention_probe"; else
        h="$(basename "$(readlink "${attentionV2Link}")")"
        printf '{"CockpitAttentionManifestV2":{"description":"(cockpit-attention-v2 pack sha256:%s)"}}' "$h" > "$attention_probe"
      fi
    fi
    if [ -L "${attentionV3Link}" ]; then
      attention_probe="${file(ATTENTION_V3_PROBE_URL)}"
      if [ -f "${flags}/load-fails" ]; then echo '{}' > "$attention_probe"; else
        h="$(basename "$(readlink "${attentionV3Link}")")"
        printf '{"CockpitAttentionManifestV3":{"description":"(cockpit-attention-v3 pack sha256:%s)"}}' "$h" > "$attention_probe"
      fi
    fi
    if [ -L "${attentionV4Link}" ]; then
      attention_probe="${file(ATTENTION_V4_PROBE_URL)}"
      if [ -f "${flags}/load-fails" ]; then echo '{}' > "$attention_probe"; else
        h="$(basename "$(readlink "${attentionV4Link}")")"
        printf '{"CockpitAttentionManifestV4":{"description":"(cockpit-attention-v4 pack sha256:%s)"}}' "$h" > "$attention_probe"
      fi
    fi
    body='{"ok":true,"outcome":"restarted","record":{"id":"s-1"}}'
  elif [ "$rc" = 409 ]; then body="{\\"ok\\":false,\\"outcome\\":\\"refused\\",\\"reason\\":\\"$reason\\"}"
  else body="{\\"ok\\":false,\\"outcome\\":\\"failed\\",\\"reason\\":\\"$reason\\",\\"record\\":null}"; fi
  if [ -n "$out" ]; then printf '%s' "$body" > "$out"; else printf '%s' "$body"; fi
  printf '%s' "$rc"
  exit 0
fi
if [ -f "$f" ]; then [ "$code" = 1 ] && printf 200 || cat "$f"; exit 0; fi
[ "$code" = 1 ] && printf 000
exit 7`);
  /* Starting the ComfyUI unit brings ComfyUI up, and records whether the pack was already installed when it started. */
  executable(path.join(bin, "systemctl"), `${record}
case "$*" in
  *"start zb-comfy.service"*)
    [ -L "${link}" ] && echo "comfy-start sees-pack=yes" >> "${log}" || echo "comfy-start sees-pack=no" >> "${log}"
    echo '{}' > "${file("http://127.0.0.1:8188/system_stats")}"
    echo '{"queue_running":[],"queue_pending":[]}' > "${file("http://127.0.0.1:8188/queue")}" ;;
esac
exit 0`);
  /* The installer must never run this itself (the guardian restarts ComfyUI); any call is recorded. */
  executable(path.join(studio, "scripts/spark/restart-comfy-user.sh"), `
printf 'restart-comfy-user policy=%s setby=%s\\n' "$ZB_COMFY_VRAM_POLICY" "$ZB_COMFY_POLICY_SET_BY" >> "${log}"
exit 0`);

  const env = { PATH: `${bin}:/usr/bin:/bin`, HOME: home, ZB_STUDIO_ROOT: studio };
  return {
    run: (args = ["node-packs"]) => spawnSync("bash", [path.join(REPO, "scripts/spark/studio-ensure.sh"), ...args], { env, encoding: "utf8", input: "" }),
    calls: () => readFileSync(log, "utf8").split("\n").filter(Boolean),
    /* What the installer asked the cockpit's guardian for. */
    reloads: () => readFileSync(log, "utf8").split("\n").filter((line) => line.startsWith("reload ")),
    /* Any restart the installer made itself: there must never be one. */
    ownRestarts: () => readFileSync(log, "utf8").split("\n").filter((line) => line.startsWith("restart-comfy-user ")),
    flag: (name, content = "") => writeFileSync(path.join(flags, name), content),
    endpoint,
    describe, describeAttention, describeAttentionV2, describeAttentionV3, describeAttentionV4,
    studio, comfy, store, link, attentionStore, attentionLink, attentionV2Store, attentionV2Link, attentionV3Store, attentionV3Link, attentionV4Store, attentionV4Link, home, root,
    attentionV2Hash: () => packHash(path.join(studio, "comfy-nodes/cockpit-attention-v2")),
    attentionV3Hash: () => packHash(path.join(studio, "comfy-nodes/cockpit-attention-v3")),
    attentionV4Hash: () => packHash(path.join(studio, "comfy-nodes/cockpit-attention-v4")),
    attentionHash: () => packHash(path.join(studio, "comfy-nodes/cockpit-attention-v1")),
    sourceHash: () => packHash(path.join(studio, "comfy-nodes/cockpit-taps")),
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

test("a fresh install with ComfyUI down: a verified versioned copy, one link, no dot entry in custom_nodes, nothing restarted", () => {
  const s = spark({ comfyUp: false });
  try {
    const run = s.run();
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const hash = s.sourceHash();
    assert.equal(hash, packHash(PACK_SRC), "the tree's copy is the repo's pack");
    assert.ok(lstatSync(s.link).isSymbolicLink());
    assert.equal(readlinkSync(s.link), path.join(s.store, hash));
    assert.equal(packHash(path.join(s.store, hash)), hash, "the installed copy hashes like its source");
    assert.deepEqual(readdirSync(path.join(s.comfy, "custom_nodes")), ["cockpit-taps"], "no staging or temporary link where ComfyUI loads from");
    const seen = s.calls().filter((line) => line.startsWith("mv-sees"));
    assert.ok(seen.length >= 2, "the copy and the link were moved into place");
    assert.deepEqual(seen.filter((line) => /(^|\s)\./.test(line.slice("mv-sees".length))), [], `never a dot entry in custom_nodes, even for an instant:\n${seen.join("\n")}`);
    assert.match(run.stdout, new RegExp(`cockpit-taps ${hash.slice(0, 12)} installed`));
    assert.match(run.stdout, /ComfyUI is not running; it loads cockpit-taps when it starts/);
    assert.deepEqual(s.reloads(), []);
    assert.deepEqual(s.calls().filter((line) => line.startsWith("systemctl")), []);
  } finally {
    s.cleanup();
  }
});

test("idempotent: a second run copies nothing and moves no link", () => {
  const s = spark({ comfyUp: false });
  try {
    assert.equal(s.run().status, 0);
    const hash = s.sourceHash();
    const before = { copy: lstatSync(path.join(s.store, hash)).ino, link: lstatSync(s.link).ino };
    const again = s.run();
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /already installed/);
    assert.deepEqual({ copy: lstatSync(path.join(s.store, hash)).ino, link: lstatSync(s.link).ino }, before);
  } finally {
    s.cleanup();
  }
});

test("an idle ComfyUI running an older pack: the installer asks the guardian once, with the installed hash, and never restarts ComfyUI itself", () => {
  const s = spark({ policy: "d0", setBy: "cockpit:switch-7" });
  try {
    const run = s.run();
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const hash = s.sourceHash();
    assert.deepEqual(s.ownRestarts(), [], "restart-comfy-user.sh is the guardian's to run, never the installer's");
    assert.equal(s.reloads().length, 1);
    const [, url, body] = /^reload (\S+) (.*)$/.exec(s.reloads()[0]);
    assert.equal(url, "http://127.0.0.1:3000/api/system/comfy/node-packs");
    assert.deepEqual(JSON.parse(body), { packs: [{ pack: "cockpit-taps", sha256: hash }] });
    assert.match(run.stdout, /asking the cockpit's guardian to restart it for cockpit-taps/);
    assert.match(run.stdout, new RegExp(`ComfyUI has cockpit-taps ${hash.slice(0, 12)} loaded`));
    assert.equal(readFileSync(path.join(s.store, ".restarted-for"), "utf8").trim(), hash);
    const again = s.run();
    assert.equal(again.status, 0);
    assert.equal(s.reloads().length, 1, "loaded now; nothing asked again");
  } finally {
    s.cleanup();
  }
});

test("a ComfyUI that already loaded the installed pack: nothing is asked", () => {
  const s = spark({ comfyUp: false });
  try {
    assert.equal(s.run().status, 0);
    const hash = s.sourceHash();
    s.endpoint("http://127.0.0.1:8188/system_stats", "{}");
    s.endpoint("http://127.0.0.1:8188/queue", JSON.stringify({ queue_running: [], queue_pending: [] }));
    s.endpoint(PROBE_URL, s.describe(hash));
    const run = s.run();
    assert.match(run.stdout, /ComfyUI has cockpit-taps .* loaded/);
    assert.deepEqual(s.reloads(), []);
    assert.deepEqual(s.ownRestarts(), []);
  } finally {
    s.cleanup();
  }
});

test("the guardian's refusal is relayed in its own words, is not counted, and the next run asks again", () => {
  const s = spark();
  try {
    s.flag("reload-code", "409");
    s.flag("reload-reason", "GPU work is on the ledger: workflow-package 3ecc922f");
    const run = s.run();
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /it loads cockpit-taps [0-9a-f]{12} at its next start \(the guardian refused: GPU work is on the ledger: workflow-package 3ecc922f\)/);
    assert.equal(existsSync(path.join(s.store, ".restarted-for")), false, "a refusal is not a restart");
    assert.ok(lstatSync(s.link).isSymbolicLink(), "installed all the same");
    s.run();
    assert.equal(s.reloads().length, 2, "asked again on the next run");
    assert.deepEqual(s.ownRestarts(), []);
  } finally {
    s.cleanup();
  }
});

test("a restart the guardian could not verify, and a cockpit that did not answer in time, are said and not counted", () => {
  for (const [code, expected] of [
    ["500", /the guardian's restart for cockpit-taps [0-9a-f]{12} did not verify \(HTTP 500: flags read d0\); it loads at ComfyUI's next start/],
    ["000", /the cockpit did not answer the restart request for cockpit-taps [0-9a-f]{12} in time; a restart may still be finishing/],
  ]) {
    const s = spark();
    try {
      s.flag("reload-code", code);
      s.flag("reload-reason", "flags read d0");
      const run = s.run();
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, expected);
      assert.equal(existsSync(path.join(s.store, ".restarted-for")), false, `${code}: not counted`);
      assert.deepEqual(s.ownRestarts(), []);
    } finally {
      s.cleanup();
    }
  }
});

test("a cockpit that is down is not asked, and the pack waits for ComfyUI's next start", () => {
  const s = spark({ nextUp: false });
  try {
    const run = s.run();
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /at its next start \(the cockpit is not answering, so its guardian cannot restart ComfyUI\)/);
    assert.deepEqual(s.reloads(), []);
    assert.deepEqual(s.ownRestarts(), []);
    assert.ok(lstatSync(s.link).isSymbolicLink(), "installed all the same");
  } finally {
    s.cleanup();
  }
});

test("a pack that does not load after its restart is not asked for again", () => {
  const s = spark();
  try {
    s.flag("load-fails");
    const first = s.run();
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /ComfyUI restarted but lists no cockpit-taps; see journalctl/);
    const second = s.run();
    assert.match(second.stdout, /already restarted for cockpit-taps .* not restarting it again/);
    assert.equal(s.reloads().length, 1);
  } finally {
    s.cleanup();
  }
});

test("a folder a person put in custom_nodes is never replaced", () => {
  const s = spark();
  try {
    mkdirSync(s.link);
    writeFileSync(path.join(s.link, "mine.py"), "# by hand\n");
    const run = s.run();
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /is a folder someone put there, not the Cockpit's link; cockpit-taps is left as it is/);
    assert.equal(lstatSync(s.link).isDirectory(), true);
    assert.equal(readFileSync(path.join(s.link, "mine.py"), "utf8"), "# by hand\n");
    assert.deepEqual(s.reloads(), []);
  } finally {
    s.cleanup();
  }
});

test("each changed pack gets its own folder and the link moves; this version and two before it are kept", () => {
  const s = spark({ comfyUp: false });
  try {
    const hashes = [];
    for (let i = 0; i < 5; i += 1) {
      appendFileSync(path.join(s.studio, "comfy-nodes/cockpit-taps/taps.py"), `\n# revision ${i}\n`);
      assert.equal(s.run().status, 0);
      hashes.push(s.sourceHash());
    }
    assert.equal(new Set(hashes).size, 5);
    assert.equal(readlinkSync(s.link), path.join(s.store, hashes[4]));
    const kept = readdirSync(s.store).filter((name) => /^[0-9a-f]{64}$/.test(name)).sort();
    assert.deepEqual(kept, hashes.slice(2).sort());
  } finally {
    s.cleanup();
  }
});

test("a copy that does not hash like its source is thrown away and nothing is linked", () => {
  const s = spark({ comfyUp: false });
  try {
    s.flag("corrupt-copy");
    const run = s.run();
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /the copy of cockpit-taps did not hash like its source; nothing installed/);
    assert.equal(existsSync(s.link), false);
    assert.deepEqual(readdirSync(s.store), [], "no version folder, no staging left behind");
  } finally {
    s.cleanup();
  }
});

test("a tree without the pack installs nothing and says so", () => {
  const s = spark({ withPack: false });
  try {
    const run = s.run();
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /this tree has no comfy-nodes\/cockpit-taps; nothing installed/);
    assert.equal(existsSync(s.link), false);
  } finally {
    s.cleanup();
  }
});

test("status reports the installed and the loaded pack", () => {
  const s = spark({ comfyUp: false });
  try {
    assert.equal(s.run().status, 0);
    const hash = s.sourceHash();
    const down = s.run(["status"]);
    assert.match(down.stdout, new RegExp(`^cockpitTaps=installed ${hash.slice(0, 12)} loaded comfy-down$`, "m"));
    s.endpoint("http://127.0.0.1:8188/system_stats", "{}");
    s.endpoint(PROBE_URL, s.describe(hash));
    const up = s.run(["status"]);
    assert.match(up.stdout, new RegExp(`^cockpitTaps=installed ${hash.slice(0, 12)} loaded ${hash.slice(0, 12)}$`, "m"));
  } finally {
    s.cleanup();
  }
});

test("up installs the pack BEFORE it starts ComfyUI, so the ComfyUI it starts loads it", () => {
  const s = spark({ comfyUp: false });
  try {
    const run = s.run(["up"]);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const calls = s.calls();
    assert.ok(calls.includes("comfy-start sees-pack=yes"), calls.join("\n"));
    assert.deepEqual(s.reloads(), [], "a ComfyUI that was down is started, never restarted for a pack");
    assert.deepEqual(s.ownRestarts(), []);
  } finally {
    s.cleanup();
  }
});

test("deploy installs after the Next switch, and asks the new build's guardian only then", () => {
  const s = spark();
  try {
    const run = s.run(["deploy"]);
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const calls = s.calls();
    const nextRestart = calls.indexOf("systemctl --user restart zb-studio-next.service");
    const comfyRestart = calls.findIndex((line) => line.startsWith("reload "));
    assert.ok(nextRestart >= 0 && comfyRestart > nextRestart, calls.join("\n"));
    assert.deepEqual(s.ownRestarts(), []);
    assert.match(run.stdout, /serving \.next\/slot-a[\s\S]*▸ ComfyUI node packs[\s\S]*ComfyUI has cockpit-taps [0-9a-f]{12} loaded/);
  } finally {
    s.cleanup();
  }
});


test("attention installs a separately hashed six-file pack and reports installed versus loaded without changing the parent", () => {
  const s = spark({ comfyUp: false, withAttention: true });
  try {
    const parent = s.sourceHash();
    const run = s.run();
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const hash = s.attentionHash();
    assert.equal(readlinkSync(s.attentionLink), path.join(s.attentionStore, hash));
    assert.equal(packHash(path.join(s.attentionStore, hash)), hash);
    assert.equal(packHash(readlinkSync(s.link)), parent);
    assert.equal(s.sourceHash(), parent);
    assert.deepEqual(readdirSync(readlinkSync(s.attentionLink)).sort(), ["__init__.py", "bootstrap.py", "bridge.py", "conditioning.py", "observer.py", "pack_hash.py"]);
    assert.deepEqual(s.reloads(), []);
    assert.deepEqual(s.ownRestarts(), []);
    assert.match(s.run(["status"]).stdout, new RegExp(`^cockpitAttention=installed ${hash.slice(0, 12)} loaded comfy-down$`, "m"));
    const before = lstatSync(s.attentionLink).ino;
    s.endpoint("http://127.0.0.1:8188/system_stats", "{}");
    s.endpoint(PROBE_URL, s.describe(parent));
    s.endpoint(ATTENTION_PROBE_URL, s.describeAttention(hash));
    const again = s.run();
    assert.equal(again.status, 0, again.stderr);
    assert.equal(lstatSync(s.attentionLink).ino, before);
    assert.deepEqual(s.reloads(), []);
    assert.match(s.run(["status"]).stdout, new RegExp(`^cockpitAttention=installed ${hash.slice(0, 12)} loaded ${hash.slice(0, 12)}$`, "m"));
  } finally { s.cleanup(); }
});

test("attention asks the same guardian for only its own loaded mismatch and never restarts a service", () => {
  const s = spark({ withAttention: true, loaded: packHash(PACK_SRC) });
  try {
    const run = s.run();
    assert.equal(run.status, 0, run.stdout + run.stderr);
    const hash = s.attentionHash();
    assert.equal(s.reloads().length, 1);
    const [, url, body] = /^reload (\S+) (.*)$/.exec(s.reloads()[0]);
    assert.equal(url, "http://127.0.0.1:3000/api/system/comfy/node-packs");
    assert.deepEqual(JSON.parse(body), { packs: [{ pack: "cockpit-attention-v1", sha256: hash }] });
    assert.match(run.stdout, new RegExp(`ComfyUI has cockpit-attention-v1 ${hash.slice(0, 12)} loaded`));
    assert.equal(readFileSync(path.join(s.attentionStore, ".restarted-for"), "utf8").trim(), hash);
    assert.equal(s.run().status, 0);
    assert.equal(s.reloads().length, 1);
    assert.deepEqual(s.ownRestarts(), []);
    assert.equal(s.sourceHash(), packHash(PACK_SRC));
  } finally { s.cleanup(); }
});

test("attention preserves a planning guardian refusal and does not write a restart marker", () => {
  const s = spark({ withAttention: true, loaded: packHash(PACK_SRC) });
  try {
    s.flag("reload-code", "409");
    s.flag("reload-reason", "planning pass is running: film-design-style");
    const run = s.run();
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, /guardian refused: planning pass is running: film-design-style/);
    assert.equal(s.reloads().length, 1);
    assert.equal(existsSync(path.join(s.attentionStore, ".restarted-for")), false);
    assert.deepEqual(s.ownRestarts(), []);
  } finally { s.cleanup(); }
});

test("attention load failure cannot inherit the parent probe or cause a restart loop", () => {
  const s = spark({ withAttention: true, loaded: packHash(PACK_SRC) });
  try {
    s.flag("load-fails");
    const first = s.run();
    assert.equal(first.status, 0, first.stderr);
    assert.match(first.stdout, /ComfyUI restarted but lists no cockpit-attention-v1/);
    s.endpoint(PROBE_URL, s.describe(s.sourceHash()));
    const again = s.run();
    assert.equal(again.status, 0, again.stderr);
    assert.match(again.stdout, /already restarted for cockpit-attention-v1 .* not restarting it again/);
    assert.equal(s.reloads().length, 1);
    assert.deepEqual(s.ownRestarts(), []);
  } finally { s.cleanup(); }
});

test("attention missing files, mixed files, corrupted copy and user-owned folder stay uninstalled", () => {
  for (const fault of ["missing", "mixed", "copy", "folder"]) {
    const s = spark({ comfyUp: false, withAttention: true });
    try {
      const source = path.join(s.studio, "comfy-nodes/cockpit-attention-v1");
      if (fault === "missing") rmSync(path.join(source, "observer.py"));
      if (fault === "mixed") writeFileSync(path.join(source, "other.py"), "# mixed\n");
      if (fault === "copy") s.flag("corrupt-copy");
      if (fault === "folder") { mkdirSync(s.attentionLink); writeFileSync(path.join(s.attentionLink, "mine.py"), "# own\n"); }
      const parent = s.sourceHash();
      const run = s.run();
      assert.equal(run.status, 0, run.stdout + run.stderr);
      assert.equal(s.sourceHash(), parent);
      if (fault === "folder") {
        assert.equal(lstatSync(s.attentionLink).isDirectory(), true);
        assert.equal(readFileSync(path.join(s.attentionLink, "mine.py"), "utf8"), "# own\n");
      } else assert.equal(existsSync(s.attentionLink), false, fault);
      assert.deepEqual(s.reloads(), []);
      assert.deepEqual(s.ownRestarts(), []);
    } finally { s.cleanup(); }
  }
});


test("attention V2 installs alongside exact V1 and parent, then observes its own loaded probe", () => {
  const s = spark({ comfyUp: false, withAttention: true, withAttentionV2: true });
  try {
    const result = s.run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const old = s.attentionHash(), fresh = s.attentionV2Hash(), parent = s.sourceHash();
    assert.equal(readlinkSync(s.attentionV2Link), path.join(s.attentionV2Store, fresh));
    assert.equal(packHash(readlinkSync(s.attentionV2Link)), fresh);
    assert.equal(packHash(readlinkSync(s.attentionLink)), old);
    assert.equal(packHash(readlinkSync(s.link)), parent);
    assert.notEqual(fresh, old);
    assert.deepEqual(readdirSync(path.join(s.comfy, "custom_nodes")).sort(), ["cockpit-attention-v1", "cockpit-attention-v2", "cockpit-taps"]);
    assert.deepEqual(s.reloads(), []);
    const inode = lstatSync(s.attentionV2Link).ino;
    s.endpoint("http://127.0.0.1:8188/system_stats", "{}");
    s.endpoint(PROBE_URL, s.describe(parent));
    s.endpoint(ATTENTION_PROBE_URL, s.describeAttention(old));
    s.endpoint(ATTENTION_V2_PROBE_URL, s.describeAttentionV2(fresh));
    assert.equal(s.run().status, 0);
    assert.equal(lstatSync(s.attentionV2Link).ino, inode);
    assert.deepEqual(s.reloads(), []);
    assert.match(s.run(["status"]).stdout, new RegExp(`^cockpitAttentionV2=installed ${fresh.slice(0, 12)} loaded ${fresh.slice(0, 12)}$`, "m"));
  } finally { s.cleanup(); }
});

test("attention V2 mismatch asks only the existing guardian and preserves V1 bytes", () => {
  const old = packHash(ATTENTION_SRC), parent = packHash(PACK_SRC);
  const s = spark({ withAttention: true, withAttentionV2: true, loaded: parent, attentionLoaded: old });
  try {
    const result = s.run();assert.equal(result.status, 0, result.stdout + result.stderr);
    const fresh = s.attentionV2Hash();
    assert.equal(s.reloads().length, 1);
    const [, url, body] = /^reload (\S+) (.*)$/.exec(s.reloads()[0]);
    assert.equal(url, "http://127.0.0.1:3000/api/system/comfy/node-packs");
    assert.deepEqual(JSON.parse(body), { packs: [{ pack: "cockpit-attention-v2", sha256: fresh }] });
    assert.deepEqual(s.ownRestarts(), []);
    assert.equal(packHash(readlinkSync(s.attentionLink)), old);
    assert.equal(readFileSync(path.join(s.attentionV2Store, ".restarted-for"), "utf8").trim(), fresh);
    assert.equal(s.run().status, 0);assert.equal(s.reloads().length, 1);
  } finally { s.cleanup(); }
});

test("attention V2 guardian refusal is not retried or recorded as loaded", () => {
  const s = spark({ withAttentionV2: true, loaded: packHash(PACK_SRC) });
  try {
    s.flag("reload-code", "409");s.flag("reload-reason", "scoped training job is running");
    const result=s.run();assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /guardian refused: scoped training job is running/);
    assert.equal(s.reloads().length, 1);
    assert.equal(existsSync(path.join(s.attentionV2Store, ".restarted-for")), false);
    assert.deepEqual(s.ownRestarts(), []);
  } finally { s.cleanup(); }
});

test("attention V2 bad copy cannot replace installed V1 or invoke a restart", () => {
  const s = spark({ withAttention: true, withAttentionV2: true, comfyUp: false });
  try {
    assert.equal(s.run().status, 0);
    const old=readlinkSync(s.attentionLink), fresh=readlinkSync(s.attentionV2Link);
    appendFileSync(path.join(s.studio, "comfy-nodes/cockpit-attention-v2/observer.py"), "\n# new candidate fixture\n");
    s.flag("corrupt-copy");const result=s.run();
    assert.equal(result.status, 0);
    assert.equal(readlinkSync(s.attentionLink), old);assert.equal(readlinkSync(s.attentionV2Link), fresh);
    assert.deepEqual(s.reloads(), []);assert.deepEqual(s.ownRestarts(), []);
  } finally { s.cleanup(); }
});

test("attention V3 installs alongside exact V1 and parent, then observes its own loaded probe", () => {
  const s = spark({ comfyUp: false, withAttention: true, withAttentionV2: true, withAttentionV3: true });
  try {
    const result = s.run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const second=s.attentionV2Hash();
    const old = s.attentionHash(), fresh = s.attentionV3Hash(), parent = s.sourceHash();
    assert.equal(readlinkSync(s.attentionV3Link), path.join(s.attentionV3Store, fresh));
    assert.equal(packHash(readlinkSync(s.attentionV3Link)), fresh);
    assert.equal(packHash(readlinkSync(s.attentionLink)), old);
    assert.equal(packHash(readlinkSync(s.attentionV2Link)), packHash(ATTENTION_V2_SRC));
    assert.equal(packHash(readlinkSync(s.link)), parent);
    assert.notEqual(fresh, old);
    assert.deepEqual(readdirSync(path.join(s.comfy, "custom_nodes")).sort(), ["cockpit-attention-v1", "cockpit-attention-v2", "cockpit-attention-v3", "cockpit-taps"]);
    assert.deepEqual(s.reloads(), []);
    const inode = lstatSync(s.attentionV3Link).ino;
    s.endpoint("http://127.0.0.1:8188/system_stats", "{}");
    s.endpoint(PROBE_URL, s.describe(parent));
    s.endpoint(ATTENTION_PROBE_URL, s.describeAttention(old));
    s.endpoint(ATTENTION_V2_PROBE_URL, s.describeAttentionV2(second));
    s.endpoint(ATTENTION_V3_PROBE_URL, s.describeAttentionV3(fresh));
    assert.equal(s.run().status, 0);
    assert.equal(lstatSync(s.attentionV3Link).ino, inode);
    assert.deepEqual(s.reloads(), []);
    assert.match(s.run(["status"]).stdout, new RegExp(`^cockpitAttentionV3=installed ${fresh.slice(0, 12)} loaded ${fresh.slice(0, 12)}$`, "m"));
  } finally { s.cleanup(); }
});

test("attention V3 mismatch asks only the existing guardian and preserves V1 bytes", () => {
  const old = packHash(ATTENTION_SRC), parent = packHash(PACK_SRC);
  const s = spark({ withAttention: true, withAttentionV2: true, withAttentionV3: true, loaded: parent, attentionLoaded: old, attentionV2Loaded: packHash(ATTENTION_V2_SRC) });
  try {
    const result = s.run();assert.equal(result.status, 0, result.stdout + result.stderr);
    const fresh = s.attentionV3Hash();
    assert.equal(s.reloads().length, 1);
    const [, url, body] = /^reload (\S+) (.*)$/.exec(s.reloads()[0]);
    assert.equal(url, "http://127.0.0.1:3000/api/system/comfy/node-packs");
    assert.deepEqual(JSON.parse(body), { packs: [{ pack: "cockpit-attention-v3", sha256: fresh }] });
    assert.deepEqual(s.ownRestarts(), []);
    assert.equal(packHash(readlinkSync(s.attentionLink)), old);
    assert.equal(packHash(readlinkSync(s.attentionV2Link)), packHash(ATTENTION_V2_SRC));
    assert.equal(readFileSync(path.join(s.attentionV3Store, ".restarted-for"), "utf8").trim(), fresh);
    assert.equal(s.run().status, 0);assert.equal(s.reloads().length, 1);
  } finally { s.cleanup(); }
});

test("attention V3 guardian refusal is not retried or recorded as loaded", () => {
  const s = spark({ withAttentionV3: true, loaded: packHash(PACK_SRC) });
  try {
    s.flag("reload-code", "409");s.flag("reload-reason", "scoped training job is running");
    const result=s.run();assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /guardian refused: scoped training job is running/);
    assert.equal(s.reloads().length, 1);
    assert.equal(existsSync(path.join(s.attentionV3Store, ".restarted-for")), false);
    assert.deepEqual(s.ownRestarts(), []);
  } finally { s.cleanup(); }
});

test("attention V3 bad copy cannot replace installed V1 or invoke a restart", () => {
  const s = spark({ withAttention: true, withAttentionV2: true, withAttentionV3: true, comfyUp: false });
  try {
    assert.equal(s.run().status, 0);
    const old=readlinkSync(s.attentionLink), second=readlinkSync(s.attentionV2Link), fresh=readlinkSync(s.attentionV3Link);
    appendFileSync(path.join(s.studio, "comfy-nodes/cockpit-attention-v3/observer.py"), "\n# new candidate fixture\n");
    s.flag("corrupt-copy");const result=s.run();
    assert.equal(result.status, 0);
    assert.equal(readlinkSync(s.attentionLink), old);assert.equal(readlinkSync(s.attentionV2Link), second);assert.equal(readlinkSync(s.attentionV3Link), fresh);
    assert.deepEqual(s.reloads(), []);assert.deepEqual(s.ownRestarts(), []);
  } finally { s.cleanup(); }
});

test("attention V4 installs alongside exact V1 and parent, then observes its own loaded probe", () => {
  const s = spark({ comfyUp: false, withAttention: true, withAttentionV2: true, withAttentionV3: true, withAttentionV4: true });
  try {
    const result = s.run();
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const second=s.attentionV2Hash();
    const old = s.attentionHash(), fresh = s.attentionV4Hash(), parent = s.sourceHash();
    assert.equal(readlinkSync(s.attentionV4Link), path.join(s.attentionV4Store, fresh));
    assert.equal(packHash(readlinkSync(s.attentionV4Link)), fresh);
    assert.equal(packHash(readlinkSync(s.attentionLink)), old);
    assert.equal(packHash(readlinkSync(s.attentionV2Link)), packHash(ATTENTION_V2_SRC));
    assert.equal(packHash(readlinkSync(s.attentionV3Link)), packHash(ATTENTION_V3_SRC));
    assert.equal(packHash(readlinkSync(s.link)), parent);
    assert.notEqual(fresh, old);
    assert.deepEqual(readdirSync(path.join(s.comfy, "custom_nodes")).sort(), ["cockpit-attention-v1", "cockpit-attention-v2", "cockpit-attention-v3", "cockpit-attention-v4", "cockpit-taps"]);
    assert.deepEqual(s.reloads(), []);
    const inode = lstatSync(s.attentionV4Link).ino;
    s.endpoint("http://127.0.0.1:8188/system_stats", "{}");
    s.endpoint(PROBE_URL, s.describe(parent));
    s.endpoint(ATTENTION_PROBE_URL, s.describeAttention(old));
    s.endpoint(ATTENTION_V2_PROBE_URL, s.describeAttentionV2(second));
    s.endpoint(ATTENTION_V3_PROBE_URL, s.describeAttentionV3(s.attentionV3Hash()));
    s.endpoint(ATTENTION_V4_PROBE_URL, s.describeAttentionV4(fresh));
    assert.equal(s.run().status, 0);
    assert.equal(lstatSync(s.attentionV4Link).ino, inode);
    assert.deepEqual(s.reloads(), []);
    assert.match(s.run(["status"]).stdout, new RegExp(`^cockpitAttentionV4=installed ${fresh.slice(0, 12)} loaded ${fresh.slice(0, 12)}$`, "m"));
  } finally { s.cleanup(); }
});

test("attention V4 mismatch asks only the existing guardian and preserves V1 bytes", () => {
  const old = packHash(ATTENTION_SRC), parent = packHash(PACK_SRC);
  const s = spark({ withAttention: true, withAttentionV2: true, withAttentionV3: true, withAttentionV4: true, loaded: parent, attentionLoaded: old, attentionV2Loaded: packHash(ATTENTION_V2_SRC), attentionV3Loaded: packHash(ATTENTION_V3_SRC) });
  try {
    const result = s.run();assert.equal(result.status, 0, result.stdout + result.stderr);
    const fresh = s.attentionV4Hash();
    assert.equal(s.reloads().length, 1);
    const [, url, body] = /^reload (\S+) (.*)$/.exec(s.reloads()[0]);
    assert.equal(url, "http://127.0.0.1:3000/api/system/comfy/node-packs");
    assert.deepEqual(JSON.parse(body), { packs: [{ pack: "cockpit-attention-v4", sha256: fresh }] });
    assert.deepEqual(s.ownRestarts(), []);
    assert.equal(packHash(readlinkSync(s.attentionLink)), old);
    assert.equal(packHash(readlinkSync(s.attentionV2Link)), packHash(ATTENTION_V2_SRC));
    assert.equal(packHash(readlinkSync(s.attentionV3Link)), packHash(ATTENTION_V3_SRC));
    assert.equal(readFileSync(path.join(s.attentionV4Store, ".restarted-for"), "utf8").trim(), fresh);
    assert.equal(s.run().status, 0);assert.equal(s.reloads().length, 1);
  } finally { s.cleanup(); }
});

test("attention V4 guardian refusal is not retried or recorded as loaded", () => {
  const s = spark({ withAttentionV4: true, loaded: packHash(PACK_SRC) });
  try {
    s.flag("reload-code", "409");s.flag("reload-reason", "scoped training job is running");
    const result=s.run();assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /guardian refused: scoped training job is running/);
    assert.equal(s.reloads().length, 1);
    assert.equal(existsSync(path.join(s.attentionV4Store, ".restarted-for")), false);
    assert.deepEqual(s.ownRestarts(), []);
  } finally { s.cleanup(); }
});

test("attention V4 bad copy cannot replace installed V1 or invoke a restart", () => {
  const s = spark({ withAttention: true, withAttentionV2: true, withAttentionV3: true, withAttentionV4: true, comfyUp: false });
  try {
    assert.equal(s.run().status, 0);
    const old=readlinkSync(s.attentionLink), second=readlinkSync(s.attentionV2Link), fresh=readlinkSync(s.attentionV4Link);
    appendFileSync(path.join(s.studio, "comfy-nodes/cockpit-attention-v4/observer.py"), "\n# new candidate fixture\n");
    s.flag("corrupt-copy");const result=s.run();
    assert.equal(result.status, 0);
    assert.equal(readlinkSync(s.attentionLink), old);assert.equal(readlinkSync(s.attentionV2Link), second);assert.equal(readlinkSync(s.attentionV4Link), fresh);
    assert.deepEqual(s.reloads(), []);assert.deepEqual(s.ownRestarts(), []);
  } finally { s.cleanup(); }
});
