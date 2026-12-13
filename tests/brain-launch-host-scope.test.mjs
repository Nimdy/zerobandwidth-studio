/**
 * THE HELPER BRAINS RETURN THEIR IDLE MEMORY ON THE SPARK, AND ONLY THERE
 * (DGX unlock audit, step "Return idle memory", 2026-09-26).
 *
 * The 4B chat brain and the VLM critic ran on llama.cpp's default 8 GiB host
 * prompt cache. On the Spark both caches were full, the VLM's with single-use
 * keyframe reviews, and between them they held ~15 GiB resident plus a swap
 * they had exhausted, inside the one pool every clip peaks into. The critic
 * also ran six unpinned threads, which made every fresh review (310-341 s)
 * outlast its own 240 s client timeout.
 *
 * So with COCKPIT_HARDWARE_PROFILE=dgx-spark the scripts add `-cram` and the
 * critic runs ten threads pinned to the X925 cores; since 2026-11-23 the 4B also
 * runs one slot with flash attention off (§8dr). The branch keys on the
 * PROFILE, not on `uname -m`: an aarch64 box without the pin keeps its old
 * command, and the pin works whatever the architecture reads. Everything is
 * observed through the real scripts: `--print-cmd`, and `--start` against a
 * fake llama-server that records what it was launched with.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { brainHost, launchedAsCommand } from "./brain-launch-harness.mjs";

const hosts = [];
function host(options) {
  const created = brainHost(options);
  hosts.push(created);
  return created;
}
after(() => { for (const created of hosts) created.cleanup(); });

const SPARK = { COCKPIT_HARDWARE_PROFILE: "dgx-spark" };

function printed(h, script, env = {}) {
  const result = h.run(script, ["--print-cmd"], env);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function tokens(command) {
  return command.split(" && ")[1].split(" ");
}

/** A llama-server flag's value; taskset's own `-c` comes before the server and is not one. */
function flag(command, name) {
  const all = tokens(command);
  const argv = all.slice(all.indexOf("./llama-server"));
  const at = argv.indexOf(name);
  return at < 0 ? null : argv[at + 1];
}

test("on the Spark the VLM critic drops its prompt cache and runs ten threads pinned to the X925 cores", () => {
  const h = host({ arch: "aarch64" });
  const command = printed(h, "vlm", SPARK);
  assert.equal(flag(command, "-cram"), "0");
  assert.equal(flag(command, "-t"), "10");
  assert.deepEqual(tokens(command).slice(0, 3), ["taskset", "-c", "5-9,15-19"], "pinned before llama-server starts");
  assert.equal(flag(command, "-c"), "8192", "the context is not what this changes");
});

test("on the Spark the 4B drops its prompt cache and keeps its threads; the planner keeps a small cache", () => {
  const h = host({ arch: "aarch64" });
  const brain = printed(h, "brain", SPARK);
  assert.equal(flag(brain, "-cram"), "0");
  assert.equal(flag(brain, "-t"), "8");
  assert.equal(flag(brain, "-c"), "16384");
  assert.ok(!tokens(brain).includes("taskset"), "only the critic is pinned");
  const planner = printed(h, "planner", SPARK);
  assert.equal(flag(planner, "-cram"), "1024");
  assert.equal(flag(planner, "-np"), "1");
  assert.equal(flag(planner, "-c"), "65536");
});

test("the Spark branch keys on the profile, not on uname: aarch64 without the pin launches exactly as before", () => {
  const h = host({ arch: "aarch64" });
  const dir = `${h.brainDir}/llama-b9864`;
  const models = `${h.brainDir}/models`;
  assert.equal(printed(h, "vlm"),
    `cd ${dir} && ./llama-server -m ${models}/Qwen3-VL-8B-Instruct-Q4_K_M.gguf --mmproj ${models}/Qwen3-VL-8B-mmproj-F16.gguf --host 127.0.0.1 --port 8091 -c 8192 -t 6 --jinja`);
  assert.equal(printed(h, "brain"),
    `cd ${dir} && LD_LIBRARY_PATH=. ./llama-server -m ${models}/Qwen3-4B-Instruct-2507-Q4_K_M.gguf --host 127.0.0.1 --port 8090 -c 16384 -t 8 --jinja`);
  assert.equal(printed(h, "planner"),
    `cd ${dir} && LD_LIBRARY_PATH=. ./llama-server -m ${models}/Qwen3.6-35B-A3B-UD-Q4_K_M.gguf --host 127.0.0.1 --port 8092 -c 65536 -np 1 -t 12 --jinja`);

  const x86 = host({ arch: "x86_64" });
  const pinned = printed(x86, "vlm", SPARK);
  assert.equal(flag(pinned, "-cram"), "0", "the pin wins whatever uname reads");
  assert.equal(flag(pinned, "-t"), "10");
  assert.equal(flag(pinned, "-np"), "1", "one slot: four share one 8,192-token cache, and a picture finding it full kills the server (take 7)");
  for (const other of ["rtx5090", "generic-nvidia"]) {
    const command = printed(x86, "vlm", { COCKPIT_HARDWARE_PROFILE: other });
    assert.equal(flag(command, "-cram"), null, `${other} gets no cache flag`);
    assert.equal(flag(command, "-np"), null, `${other} keeps llama-server's own slot count`);
    assert.equal(flag(command, "-t"), "12", `${other} keeps its thread count`);
    assert.ok(!tokens(command).includes("taskset"), `${other} is not pinned`);
  }
});

test("each Spark default has a switch: explicit threads, cache sizes and an empty cpuset win", () => {
  const h = host({ arch: "aarch64" });
  const vlm = printed(h, "vlm", { ...SPARK, VLM_THREADS: "20", VLM_CPUSET: "", VLM_CACHE_RAM: "8192", VLM_SLOTS: "2" });
  assert.equal(flag(vlm, "-t"), "20");
  assert.equal(flag(vlm, "-np"), "2");
  assert.equal(flag(vlm, "-cram"), "8192");
  assert.ok(!tokens(vlm).includes("taskset"), "VLM_CPUSET= runs the critic unpinned");
  assert.equal(flag(printed(h, "brain", { ...SPARK, BRAIN_CACHE_RAM: "1024" }), "-cram"), "1024");
  assert.equal(flag(printed(h, "planner", { ...SPARK, PLANNER_CACHE_RAM: "0" }), "-cram"), "0");
});

/*
 * ONE SLOT, FLASH ATTENTION OFF, FOR THE SPARK 4B (2026-11-23, MEASURED_REFERENCE §8dr). On an isolated copy, `-np 1
 * -fa off` read a 2,680-token Director pack and wrote 128 tokens in 26.5 s against 70.4 s. Each is a switch whose EMPTY
 * value is llama.cpp's own default, which is the revert: BRAIN_SLOTS= and BRAIN_FLASH_ATTN= print the argv the 4B ran
 * before. No other host takes either, whatever the environment says.
 */
test("on the Spark the 4B runs one slot with flash attention off, after its cache flag", () => {
  const h = host({ arch: "aarch64" });
  const dir = `${h.brainDir}/llama-b9864`;
  const models = `${h.brainDir}/models`;
  const brain = printed(h, "brain", SPARK);
  assert.equal(brain,
    `cd ${dir} && LD_LIBRARY_PATH=. ./llama-server -m ${models}/Qwen3-4B-Instruct-2507-Q4_K_M.gguf --host 127.0.0.1 --port 8090 -c 16384 -t 8 --jinja -cram 0 -np 1 -fa off`);
  assert.equal(flag(brain, "-np"), "1");
  assert.equal(flag(brain, "-fa"), "off");
});

test("each 4B switch, set empty, gives back llama.cpp's own default, and either can be set on its own", () => {
  const h = host({ arch: "aarch64" });
  const dir = `${h.brainDir}/llama-b9864`;
  const models = `${h.brainDir}/models`;
  const before = `cd ${dir} && LD_LIBRARY_PATH=. ./llama-server -m ${models}/Qwen3-4B-Instruct-2507-Q4_K_M.gguf --host 127.0.0.1 --port 8090 -c 16384 -t 8 --jinja -cram 0`;
  assert.equal(printed(h, "brain", { ...SPARK, BRAIN_SLOTS: "", BRAIN_FLASH_ATTN: "" }), before, "both empty: the argv the Spark 4B ran before");
  const slotsOnly = printed(h, "brain", { ...SPARK, BRAIN_FLASH_ATTN: "" });
  assert.equal(flag(slotsOnly, "-np"), "1");
  assert.equal(flag(slotsOnly, "-fa"), null, "BRAIN_FLASH_ATTN= leaves flash attention to llama.cpp");
  const flashOnly = printed(h, "brain", { ...SPARK, BRAIN_SLOTS: "" });
  assert.equal(flag(flashOnly, "-np"), null, "BRAIN_SLOTS= leaves the slot count to llama.cpp");
  assert.equal(flag(flashOnly, "-fa"), "off");
  const chosen = printed(h, "brain", { ...SPARK, BRAIN_SLOTS: "2", BRAIN_FLASH_ATTN: "on" });
  assert.deepEqual([flag(chosen, "-np"), flag(chosen, "-fa")], ["2", "on"]);
});

test("no other host takes the 4B's slot or flash-attention switch, whatever the environment says", () => {
  const asked = { BRAIN_SLOTS: "1", BRAIN_FLASH_ATTN: "off" };
  const arm = host({ arch: "aarch64" });
  assert.equal(printed(arm, "brain", asked),
    `cd ${arm.brainDir}/llama-b9864 && LD_LIBRARY_PATH=. ./llama-server -m ${arm.brainDir}/models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf --host 127.0.0.1 --port 8090 -c 16384 -t 8 --jinja`,
    "aarch64 without the pin");
  const x86 = host({ arch: "x86_64" });
  for (const env of [asked, { ...asked, COCKPIT_HARDWARE_PROFILE: "rtx5090" }, { ...asked, COCKPIT_HARDWARE_PROFILE: "generic-nvidia" }]) {
    assert.equal(printed(x86, "brain", env),
      `cd ${x86.brainDir}/llama-b9864 && LD_LIBRARY_PATH=. ./llama-server -m ${x86.brainDir}/models/Qwen3-4B-Instruct-2507-Q4_K_M.gguf --host 127.0.0.1 --port 8090 -c 16384 -t 16 --jinja`,
      JSON.stringify(env));
  }
});

test("a Spark without taskset runs the critic unpinned and says so, rather than failing to start", () => {
  const h = host({ arch: "aarch64", taskset: false });
  const result = h.run("vlm", ["--print-cmd"], SPARK);
  assert.equal(result.status, 0);
  assert.ok(!tokens(result.stdout.trim()).includes("taskset"));
  assert.match(result.stderr, /taskset is not installed here; the critic runs unpinned/);
  assert.equal(flag(result.stdout.trim(), "-cram"), "0", "the cache flag does not depend on the pin");
});

test("--start executes exactly what --print-cmd prints, pin included, on the Spark", () => {
  const h = host({ arch: "aarch64" });
  for (const script of ["vlm", "brain", "planner"]) {
    h.reset();
    const env = { ...SPARK, PLANNER_GUARDIAN_CHECKED: "1" };
    const command = printed(h, script, env);
    const started = h.run(script, ["--start"], env);
    assert.equal(started.status, 0, `${script}: ${started.stdout}${started.stderr}`);
    const launch = h.launched();
    assert.ok(launch, `${script} launched`);
    assert.equal(launchedAsCommand(launch, h.taskset()), command, `${script} ran what it printed`);
    if (script === "vlm") assert.equal(h.taskset(), `-c 5-9,15-19 ./llama-server ${launch.argv.split(" ").slice(1).join(" ")}`);
    else assert.equal(h.taskset(), null, `${script} is not pinned`);
  }
});
