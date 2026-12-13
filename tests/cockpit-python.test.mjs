import { test } from "node:test";
import assert from "node:assert/strict";
import { cockpitPythonBin, cockpitPythonExists, cockpitPythonUnavailableMessage } from "@/lib/qa/cockpit-python";

test("the historical QA launcher delegates to the same neutral CPU process owner", async () => {
  const legacy = await import("@/lib/qa/cockpit-python");
  const neutral = await import("@/lib/server/cockpit-python");
  assert.deepEqual(Object.keys(legacy).sort(), Object.keys(neutral).sort());
  for (const name of Object.keys(legacy)) assert.equal(legacy[name], neutral[name], `${name} retains one implementation`);
});

test("the default QA python is the 5090 audio venv, not a Spark invention", () => {
  const prev = process.env.COCKPIT_PYTHON;
  delete process.env.COCKPIT_PYTHON;
  try {
    assert.match(cockpitPythonBin(), /cockpit-audio-venv\/bin\/python$/);
  } finally {
    if (prev !== undefined) process.env.COCKPIT_PYTHON = prev;
  }
});

test("Spark missing venv is a closed measurement, not a spawn ENOENT", () => {
  assert.ok(cockpitPythonUnavailableMessage("/no/such/python").includes("/no/such/python"), "the missing configured interpreter is identified");
  assert.equal(cockpitPythonExists("/no/such/python"), false);
});

test("a measurement runs as the interpreter itself unless a niceness is asked for, then under nice", async () => {
  const { cockpitPythonCommand } = await import("@/lib/qa/cockpit-python");
  assert.deepEqual(cockpitPythonCommand("/venv/python", ["a.py", "--x"]), { file: "/venv/python", args: ["a.py", "--x"] }, "every caller before the soundtrack runner: unchanged");
  assert.deepEqual(cockpitPythonCommand("/venv/python", ["a.py"], 10, "/usr/bin/nice"), { file: "/usr/bin/nice", args: ["-n", "10", "/venv/python", "a.py"] });
  assert.deepEqual(cockpitPythonCommand("/venv/python", ["a.py"], 10, null), { file: "/venv/python", args: ["a.py"] }, "a host without nice runs the interpreter, not a missing binary");
  for (const bad of [0, 20, 2.5, -1]) {
    assert.deepEqual(cockpitPythonCommand("/venv/python", ["a.py"], bad, "/usr/bin/nice").file, "/venv/python", `niceness ${bad} is refused, not passed to nice`);
  }
});

// Executes harmless Node children as the configured interpreter; no Python model,
// service, Comfy transport or GPU is involved in process-owner regressions.
test("CPU instrument stdin reaches the existing process owner with CUDA hidden and bounded output", async () => {
  const previous = process.env.COCKPIT_PYTHON;
  process.env.COCKPIT_PYTHON = process.execPath;
  try {
    const { execCockpitPython } = await import("@/lib/qa/cockpit-python");
    const input = new Uint8Array([0, 1, 255, 10]);
    const { stdout } = await execCockpitPython(["-e", "const chunks=[];process.stdin.on('data',v=>chunks.push(v));process.stdin.on('end',()=>console.log(JSON.stringify({bytes:[...Buffer.concat(chunks)],cuda:process.env.CUDA_VISIBLE_DEVICES})))"], { stdin: input, niceness: 10, timeout: 2000, maxBuffer: 1024 });
    assert.deepEqual(JSON.parse(stdout), { bytes: [...input], cuda: "" });
    await assert.rejects(execCockpitPython(["-e", "throw Error('must not spawn')"], { stdin: new Uint8Array(16 * 1024 * 1024 + 1) }), /stdin exceeds/);
    await assert.rejects(execCockpitPython(["-e", "process.stdout.write('x'.repeat(20000))"], { maxBuffer: 1024 }), /maxBuffer/);
  } finally { if (previous === undefined) delete process.env.COCKPIT_PYTHON; else process.env.COCKPIT_PYTHON = previous; }
});

test("another CPU interpreter (the Word check's ComfyUI one) runs under the same owner: the card stays hidden whatever env is passed", async () => {
  const previous = process.env.COCKPIT_PYTHON;
  process.env.COCKPIT_PYTHON = "/nonexistent/cockpit-python";
  try {
    const { execCockpitPython } = await import("@/lib/qa/cockpit-python");
    const { cpuInterpreterEnv } = await import("@/lib/server/cockpit-python");
    /* The suite's CPU fence hides the card from every child itself, so the order is held on the environment handed over. */
    const handed = cpuInterpreterEnv({ CUDA_VISIBLE_DEVICES: "0", HF_HUB_OFFLINE: "1" });
    assert.equal(handed.CUDA_VISIBLE_DEVICES, "", "a caller's env cannot show the card");
    assert.equal(handed.HF_HUB_OFFLINE, "1");
    const { stdout } = await execCockpitPython(["-e", "console.log(JSON.stringify({cuda:process.env.CUDA_VISIBLE_DEVICES,offline:process.env.HF_HUB_OFFLINE}))"], { interpreter: process.execPath, env: { CUDA_VISIBLE_DEVICES: "0", HF_HUB_OFFLINE: "1" }, niceness: 10, timeout: 2000, maxBuffer: 1024 });
    assert.deepEqual(JSON.parse(stdout), { cuda: "", offline: "1" }, "the other interpreter runs, with the caller's env added");
    await assert.rejects(execCockpitPython(["-e", "1"], { interpreter: "/nonexistent/comfy-python" }), /unavailable at \/nonexistent\/comfy-python/);
    await assert.rejects(execCockpitPython(["-e", "1"], { interpreter: process.execPath, cpuOwnership: "prism-preview" }), /only the cockpit's interpreter/);
  } finally { if (previous === undefined) delete process.env.COCKPIT_PYTHON; else process.env.COCKPIT_PYTHON = previous; }
});

test("CPU instrument timeout and navigation abort kill the same bounded child", async () => {
  const previous = process.env.COCKPIT_PYTHON;
  process.env.COCKPIT_PYTHON = process.execPath;
  try {
    const { execCockpitPython } = await import("@/lib/qa/cockpit-python");
    const args = ["-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},100)"];
    await assert.rejects(execCockpitPython(args, { stdin: new Uint8Array(), timeout: 100, killSignal: "SIGKILL" }), error => error.killed === true && error.signal === "SIGKILL");
    const controller = new AbortController();
    const pending = execCockpitPython(args, { stdin: new Uint8Array(), signal: controller.signal, timeout: 2000, killSignal: "SIGKILL" });
    setTimeout(() => controller.abort(), 50);
    await assert.rejects(pending, error => error.name === "AbortError");
  } finally { if (previous === undefined) delete process.env.COCKPIT_PYTHON; else process.env.COCKPIT_PYTHON = previous; }
});


test("CPU navigation abort returns only after its SIGTERM-resistant child exits", async () => {
  const fs = await import("node:fs/promises"), os = await import("node:os"), path = await import("node:path");
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), "tiny-child-exit-")), pidFile = path.join(folder, "pid");
  const previous = process.env.COCKPIT_PYTHON; process.env.COCKPIT_PYTHON = process.execPath;
  let childPid;
  try {
    const { execCockpitPython } = await import("@/lib/qa/cockpit-python");
    const controller = new AbortController();
    const pending = execCockpitPython(["-e", "process.on('SIGTERM',()=>{});require('fs').writeFileSync(process.argv[1],String(process.pid));setInterval(()=>{},100)", pidFile], { signal: controller.signal, timeout: 3000, killSignal: "SIGKILL" });
    const rejected = assert.rejects(pending, error => error.name === "AbortError");
    for (let i=0;i<100;i++) { try { childPid=Number(await fs.readFile(pidFile,"utf8")); break; } catch { await new Promise(resolve=>setTimeout(resolve,10)); } }
    assert.ok(Number.isInteger(childPid), "the actual child reached its SIGTERM-resistant ready state");
    controller.abort(); await rejected;
    assert.throws(() => process.kill(childPid, 0), error => error.code === "ESRCH", "abort completion must not leave a CPU child behind");
  } finally {
    if (childPid) { try { process.kill(childPid, "SIGKILL"); } catch {} }
    if (previous === undefined) delete process.env.COCKPIT_PYTHON; else process.env.COCKPIT_PYTHON = previous;
    await fs.rm(folder, {recursive:true,force:true});
  }
});
