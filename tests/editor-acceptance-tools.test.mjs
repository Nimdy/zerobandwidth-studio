/**
 * THE EDITOR ACCEPTANCE TOOLS HOLD THEIR OWN LINES (zs#2, 2026-11-23; scripts/editor-acceptance/).
 *
 * The real-media acceptance runs on a private sandbox copy of a Film and reads the live app only through a guarded
 * browser. Each of these tools carries one safety line, and each is driven here through its real entry point:
 *
 *  - request-guard.mjs: an automated browser never writes to the live app and NEVER sends an export verdict, which
 *    the edit-sequence route would record as the artist's own press;
 *  - sandbox-next.py: every `*_URL` service the code reads is closed (ComfyUI points at the read-only stand-in), the
 *    stores move into the sandbox, and a code tree holding an `.env*` file is refused;
 *  - comfy-view-standin.py: serves ComfyUI's GET /view the way ComfyUI does and answers nothing that could submit,
 *    upload, interrupt or free;
 *  - seed-project.py: a seed whose bytes differ from what the cut pinned, or that would read through a symlink, is
 *    refused, and a sandbox state is only ever replaced when this tool made it;
 *  - live-guard.py: any change to the guarded project between two snapshots fails the session.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import http from "node:http";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { guardDecision, writesPermitted } from "../scripts/editor-acceptance/request-guard.mjs";

const TOOLS = path.join(process.cwd(), "scripts", "editor-acceptance");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const python = (script, args, options = {}) => spawnSync("python3", ["-I", "-B", path.join(TOOLS, script), ...args], { encoding: "utf8", timeout: 60_000, ...options });
/* A tool that reads this process's own fixture server must not block the event loop that serves it. */
const pythonAsync = (script, args) => new Promise((resolve) => {
  const child = spawn("python3", ["-I", "-B", path.join(TOOLS, script), ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "", stderr = "";
  const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
  child.stdout.on("data", (chunk) => { stdout += chunk; });
  child.stderr.on("data", (chunk) => { stderr += chunk; });
  child.on("close", (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
});
const scratch = () => mkdtempSync(path.join(os.tmpdir(), "zb-editor-acceptance-"));
/* The suite's own network boundary admits only sockets this process listens on, so a Python client asks the stand-in. */
const CLIENT = `import http.client, json, sys
port, out = int(sys.argv[1]), []
for method, target, headers in json.loads(sys.argv[2]):
    c = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    c.request(method, target, body=b"{}" if method in ("POST", "PUT") else None, headers=headers)
    r = c.getresponse(); body = r.read(); c.close()
    out.append({"status": r.status, "headers": {k.lower(): v for k, v in r.getheaders()}, "body": body.hex()})
print(json.dumps(out))`;

test("the browser guard lets reads through, refuses every write on a read-only run, and refuses an export verdict in every mode", () => {
  for (const method of ["GET", "HEAD", "OPTIONS", "get"]) assert.equal(guardDecision({ method, url: "http://127.0.0.1:3001/api/queue" }).action, "continue", method);
  for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
    const decision = guardDecision({ method, url: "http://127.0.0.1:3001/api/projects/p/edit-sequence", postData: "{\"action\":\"undo\"}" });
    assert.equal(decision.action, "abort", method);
    assert.match(decision.reason, /read-only/);
  }
  const verdict = JSON.stringify({ action: "export-verdict", exportId: "e", sha256: "a".repeat(64), sequenceSha256: "b".repeat(64), verdict: "approved", expected: "c".repeat(64), requestId: "r-12345678" });
  assert.equal(guardDecision({ method: "POST", url: "http://127.0.0.1:37291/api/projects/p/edit-sequence", postData: verdict }, { writes: true }).action, "abort",
    "a sandbox run that may write still never sends a verdict");
  assert.match(guardDecision({ method: "POST", postData: verdict }, { writes: true }).reason, /artist's own press/);
  assert.equal(guardDecision({ method: "POST", postData: "{\"action\":\"undo\"}" }, { writes: true }).action, "continue", "a sandbox edit passes when the run may write");
});

test("only a sandbox run on a port that is not the live app's may write at all", () => {
  assert.equal(writesPermitted({ mode: "sandbox", base: "http://127.0.0.1:37291", allowWrites: true }), true);
  assert.equal(writesPermitted({ mode: "sandbox", base: "http://127.0.0.1:37291", allowWrites: false }), false);
  assert.equal(writesPermitted({ mode: "live", base: "http://127.0.0.1:37291", allowWrites: true }), false);
  for (const base of ["http://127.0.0.1:3001", "http://127.0.0.1:3000", "http://localhost:3001/", "not a url"])
    assert.equal(writesPermitted({ mode: "sandbox", base, allowWrites: true }), false, base);
});

test("the sandbox launcher closes every service URL the code reads and moves every store into the sandbox", () => {
  const state = scratch();
  try {
    const run = python("sandbox-next.py", ["--state", state, "--port", "37191", "--comfy-url", "http://127.0.0.1:37194", "--print-env", "--allow-unfenced", "--tree", process.cwd()],
      { env: { ...process.env, AI_STUDIO_AGENT_TOKEN: "live-token", COMFY_URL: "http://127.0.0.1:8188", BRAIN_URL: "http://127.0.0.1:8090" } });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const { environment: env, urlVariablesRead, unclosed } = JSON.parse(run.stdout);
    assert.deepEqual(unclosed, []);
    for (const name of ["BRAIN_URL", "BRAIN_PLANNER_URL", "BRAIN_READER_URL", "COCKPIT_VLM_URL", "VOICE_SERVER_URL", "COMFY_URL"])
      assert.ok(urlVariablesRead.includes(name), `the code's own ${name} read was found`);
    for (const name of urlVariablesRead.filter((name) => name !== "COMFY_URL")) assert.equal(env[name], "http://127.0.0.1:1", name);
    assert.equal(env.COMFY_URL, "http://127.0.0.1:37194");
    assert.ok(env.NODE_TEST_CONTEXT, "the store honours ZB_TEST_PROJECT_DATA_DIR only under NODE_TEST_CONTEXT");
    assert.equal(env.COCKPIT_DEV_FIXTURES, "0", "developer fixtures stay off, as in production");
    for (const name of ["ZB_TEST_PROJECT_DATA_DIR", "ZB_TEST_INGREDIENTS_DATA_DIR", "COCKPIT_DB_PATH", "COMFY_OUTPUT_DIR", "COMFY_INPUT_DIR", "COMFY_MODELS_DIR",
      "EDIT_MEDIA_CACHE_DIR", "EDIT_EXPORT_DIR", "LAB_EVIDENCE_ROOT", "ZB_TRAINERS_DIR", "COCKPIT_TRAINERS_DIR", "COCKPIT_FORENSICS_ROOT", "ZB_STUDIO_STATE_DIR"])
      assert.ok(env[name].startsWith(state + path.sep), `${name} lives in the sandbox: ${env[name]}`);
    assert.equal(env.AI_STUDIO_AGENT_TOKEN, undefined, "an inherited agent token is dropped");
  } finally { rmSync(state, { recursive: true, force: true }); }
});

test("a code tree that reads a service URL the sandbox does not close is refused", () => {
  const tree = scratch(), state = scratch();
  try {
    mkdirSync(path.join(tree, "lib"), { recursive: true });
    writeFileSync(path.join(tree, "lib", "new-service.ts"), "export const URL = process.env.NEW_RENDER_URL ?? \"http://127.0.0.1:8200\";\n");
    const run = python("sandbox-next.py", ["--state", state, "--port", "37191", "--comfy-url", "http://127.0.0.1:37194", "--print-env", "--allow-unfenced", "--tree", tree]);
    assert.equal(run.status, 1);
    assert.deepEqual(JSON.parse(run.stdout).unclosed, ["NEW_RENDER_URL"]);
  } finally { rmSync(tree, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); }
});

test("the sandbox launcher refuses a code tree that carries a live .env file", () => {
  const tree = scratch(), state = scratch();
  try {
    mkdirSync(path.join(tree, ".next", "slot-a"), { recursive: true });
    writeFileSync(path.join(tree, ".next", "slot-a", "BUILD_ID"), "x");
    mkdirSync(path.join(tree, "node_modules", "next"), { recursive: true });
    for (const name of ["projects", "comfy-output", "comfy-input"]) mkdirSync(path.join(state, name));
    writeFileSync(path.join(tree, ".env.local"), "COMFY_URL=http://127.0.0.1:8188\n");
    const run = python("sandbox-next.py", ["--state", state, "--port", "37191", "--comfy-url", "http://127.0.0.1:37194", "--tree", tree],
      { env: { ...process.env, ZB_CPU_DEVICE_FENCE: "landlock-device-tools/v2" } });
    assert.equal(run.status, 97, run.stderr);
    assert.match(run.stderr, /\.env\.local exists in the code tree/);
  } finally { rmSync(tree, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); }
});

/* The suite hands every child its own fence identity back (tests/cpu-gpu-denial.mjs restores ZB_CPU_DEVICE_FENCE
 * even when the caller erased it), so the launcher runs with the variable removed inside its own process. */
const UNFENCED = `import os, runpy, sys
os.environ.pop("ZB_CPU_DEVICE_FENCE", None)
sys.argv = sys.argv[1:]
runpy.run_path(sys.argv[0], run_name="__main__")`;

test("the sandbox launcher never starts a Studio outside the reviewed CPU fence", () => {
  /* Every Next starts the GPU worker at boot, so an unfenced private Next could claim and submit. The tree below is
   * otherwise startable; only the fence is missing. */
  const tree = scratch(), state = scratch();
  try {
    mkdirSync(path.join(tree, ".next", "slot-a"), { recursive: true });
    writeFileSync(path.join(tree, ".next", "slot-a", "BUILD_ID"), "x");
    mkdirSync(path.join(tree, "node_modules", "next"), { recursive: true });
    for (const name of ["projects", "comfy-output", "comfy-input"]) mkdirSync(path.join(state, name));
    const args = ["--state", state, "--port", "37191", "--comfy-url", "http://127.0.0.1:37194", "--tree", tree];
    const unfenced = spawnSync("python3", ["-I", "-B", "-c", UNFENCED, path.join(TOOLS, "sandbox-next.py"), ...args], { encoding: "utf8", timeout: 60_000 });
    assert.equal(unfenced.status, 97, unfenced.stderr);
    assert.match(unfenced.stderr, /not inside the reviewed CPU fence/);
    assert.doesNotMatch(unfenced.stderr, /exists in the code tree|no build|missing|service URLs/, "the fence is the only refusal");
    const forced = spawnSync("python3", ["-I", "-B", "-c", UNFENCED, path.join(TOOLS, "sandbox-next.py"), ...args, "--allow-unfenced"], { encoding: "utf8", timeout: 60_000 });
    assert.notEqual(forced.status, 0, "--allow-unfenced never starts a Studio");
    assert.match(forced.stderr, /--allow-unfenced only applies to --print-env/);
  } finally { rmSync(tree, { recursive: true, force: true }); rmSync(state, { recursive: true, force: true }); }
});

async function standIn(root) {
  const ready = path.join(root, "ready"), log = path.join(root, "view.jsonl");
  /* The suite admits a child's connection only to a port this process has listened on: reserve one, release it, and
   * start the stand-in there. */
  const reserve = http.createServer();
  await new Promise((resolve) => reserve.listen(0, "127.0.0.1", resolve));
  const reserved = reserve.address().port;
  await new Promise((resolve) => reserve.close(resolve));
  const child = spawn("python3", ["-I", "-B", path.join(TOOLS, "comfy-view-standin.py"), "--root", root, "--port", String(reserved), "--ready", ready, "--log", log], { stdio: "ignore" });
  for (let i = 0; i < 100 && !existsSync(ready); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  const port = readFileSync(ready, "utf8").trim();
  assert.equal(port, String(reserved));
  const ask = (cases) => {
    const run = spawnSync("python3", ["-I", "-B", "-c", CLIENT, port, JSON.stringify(cases.map(([method, target, headers = {}]) => [method, target, headers]))], { encoding: "utf8", timeout: 60_000 });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout).map((row) => ({ ...row, body: Buffer.from(row.body, "hex") }));
  };
  return { child, ask, log };
}

test("the /view stand-in serves files as ComfyUI does and refuses everything that could submit, upload or free", async () => {
  const root = scratch();
  const bytes = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 251));
  mkdirSync(path.join(root, "comfy-output", "video", "p"), { recursive: true });
  writeFileSync(path.join(root, "comfy-output", "video", "p", "take.mp4"), bytes);
  const { child, ask, log } = await standIn(root);
  try {
    const url = "/view?filename=take.mp4&subfolder=video%2Fp&type=output";
    const [whole] = ask([["GET", url]]);
    assert.equal(whole.status, 200);
    assert.equal(sha(whole.body), sha(bytes));
    assert.equal(whole.headers["content-type"], "video/mp4");
    assert.equal(whole.headers["accept-ranges"], "bytes");
    assert.match(whole.headers.etag, /^"[0-9a-f]+-1000"$/);
    const [part, beyond, unchanged, escaping, climbing, missing, queue] = ask([["GET", url, { Range: "bytes=10-19" }], ["GET", url, { Range: "bytes=5000-" }],
      ["GET", url, { "If-None-Match": whole.headers.etag }], ["GET", "/view?filename=..%2Fsecret&type=output"],
      ["GET", "/view?filename=take.mp4&subfolder=..%2F..&type=output"], ["GET", "/view?filename=missing.mp4&subfolder=video%2Fp&type=output"], ["GET", "/queue"]]);
    assert.equal(part.status, 206);
    assert.equal(part.headers["content-range"], "bytes 10-19/4096");
    assert.deepEqual(part.body, bytes.subarray(10, 20));
    assert.equal(beyond.status, 416);
    assert.equal(unchanged.status, 304);
    assert.equal(escaping.status, 400);
    assert.equal(climbing.status, 403);
    assert.equal(missing.status, 404);
    assert.equal(queue.status, 200);
    assert.deepEqual(JSON.parse(queue.body), { queue_running: [], queue_pending: [] }, "a sandbox with no ComfyUI has nothing queued");
    const refused = [["POST", "/prompt"], ["POST", "/api/prompt"], ["POST", "/upload/image"], ["POST", "/interrupt"], ["POST", "/free"], ["POST", "/queue"],
      ["GET", "/system_stats"], ["GET", "/history"], ["GET", "/ws?clientId=x"], ["GET", `${url}&preview=webp`], ["PUT", url], ["DELETE", url]];
    ask(refused).forEach((answer, index) => assert.equal(answer.status, 503, refused[index].join(" ")));
    const rows = readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line));
    assert.ok(rows.some((row) => row.method === "POST" && row.path === "/prompt" && row.refused === true), "each refusal is logged");
  } finally { child.kill(); rmSync(root, { recursive: true, force: true }); }
});

async function fakeLive(record, cut) {
  const writes = [];
  const server = http.createServer((req, res) => {
    if (req.method !== "GET") { writes.push(`${req.method} ${req.url}`); res.writeHead(405).end(); return; }
    const body = req.url === "/api/projects" ? { projects: [{ id: "other", shots: [] }, record] }
      : req.url === `/api/projects/${record.id}/edit-sequence` ? cut : null;
    res.writeHead(body ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(body ?? {}));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, writes, base: `http://127.0.0.1:${server.address().port}` };
}

function fixture(root, { pinned } = {}) {
  const output = path.join(root, "ComfyUI", "output"), take = Buffer.from("take bytes"), still = Buffer.from("still bytes");
  mkdirSync(path.join(output, "video", "p"), { recursive: true });
  mkdirSync(path.join(output, "keyframe", "p"), { recursive: true });
  writeFileSync(path.join(output, "video", "p", "take.mp4"), take);
  writeFileSync(path.join(output, "keyframe", "p", "still.png"), still);
  const takeRef = { filename: "take.mp4", subfolder: "video/p", type: "output" };
  const record = { id: "proj-1", name: "Fixture", shots: [{ id: "s1", keyframe: { filename: "still.png", subfolder: "keyframe/p", type: "output" }, clip: takeRef }],
    editor: { version: 1, revision: 1, history: [{ id: "h1", sequence: { sources: [{ id: "src1", ref: takeRef, sha256: pinned ?? sha(take), byteLength: take.length }] } }], exports: [] } };
  return { output, record, take, still, cut: { expected: "e".repeat(64), editor: record.editor } };
}

test("a seed copies every file the record names byte for byte and builds a sandbox state holding only that project", async () => {
  const root = scratch();
  const { output, record, take, still, cut } = fixture(root);
  const live = await fakeLive(record, cut);
  try {
    const seed = path.join(root, "seed"), state = path.join(root, "state");
    const fetched = await pythonAsync("seed-project.py", ["fetch", "--live", live.base, "--project", record.id, "--comfy-output", output, "--seed", seed]);
    assert.equal(fetched.status, 0, fetched.stderr || fetched.stdout);
    const manifest = JSON.parse(readFileSync(path.join(seed, "MANIFEST.json"), "utf8"));
    assert.equal(manifest.files.length, 2);
    assert.equal(manifest.editorPinsChecked, 1);
    assert.equal(manifest.liveExpected, cut.expected);
    assert.deepEqual(live.writes, [], "the seed reads the live app with GET only");
    const built = python("seed-project.py", ["materialize", "--seed", seed, "--state", state]);
    assert.equal(built.status, 0, built.stderr || built.stdout);
    assert.deepEqual(JSON.parse(readFileSync(path.join(state, "projects", "db.json"), "utf8")), { projects: [record] });
    assert.equal(sha(readFileSync(path.join(state, "comfy-output", "video", "p", "take.mp4"))), sha(take));
    assert.equal(sha(readFileSync(path.join(state, "comfy-output", "keyframe", "p", "still.png"))), sha(still));
    const again = python("seed-project.py", ["materialize", "--seed", seed, "--state", state]);
    assert.notEqual(again.status, 0, "an existing state is never replaced without --replace");
    const foreign = path.join(root, "foreign");
    mkdirSync(foreign);
    const refused = python("seed-project.py", ["materialize", "--seed", seed, "--state", foreign, "--replace"]);
    assert.notEqual(refused.status, 0);
    assert.match(refused.stderr, /was not made by this tool/);
    assert.ok(existsSync(foreign), "a directory this tool did not make is left alone");
  } finally { live.server.close(); rmSync(root, { recursive: true, force: true }); }
});

test("a seed whose bytes differ from what the cut pinned is refused", async () => {
  const root = scratch();
  const { output, record, cut } = fixture(root, { pinned: "0".repeat(64) });
  const live = await fakeLive(record, cut);
  try {
    const run = await pythonAsync("seed-project.py", ["fetch", "--live", live.base, "--project", record.id, "--comfy-output", output, "--seed", path.join(root, "seed")]);
    assert.equal(run.status, 1);
    assert.match(run.stderr, /SEED REFUSED: the copied bytes do not match the record/);
    assert.equal(JSON.parse(readFileSync(path.join(root, "seed", "MANIFEST.json"), "utf8")).mismatches.length, 1);
  } finally { live.server.close(); rmSync(root, { recursive: true, force: true }); }
});

test("a seed never reads a file through a symlink", async () => {
  const root = scratch();
  const { output, record, cut } = fixture(root);
  const outside = path.join(root, "outside.png");
  writeFileSync(outside, "not ComfyUI's");
  rmSync(path.join(output, "keyframe", "p", "still.png"));
  symlinkSync(outside, path.join(output, "keyframe", "p", "still.png"));
  const live = await fakeLive(record, cut);
  try {
    const run = await pythonAsync("seed-project.py", ["fetch", "--live", live.base, "--project", record.id, "--comfy-output", output, "--seed", path.join(root, "seed")]);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /symlink/);
  } finally { live.server.close(); rmSync(root, { recursive: true, force: true }); }
});

test("the live guard fails a session when the guarded project changed and passes when it did not", () => {
  const root = scratch();
  try {
    const snap = (revision) => ({ schema: "zb-editor-live-guard/v1", takenAt: `t${revision}`, projectId: "p", record: { sha256: "r", updatedAt: "u", shots: 40 },
      cut: { expected: "e", revision, cursor: "c", history: ["h"], redoIds: [], versions: [], exports: [], requests: [], exportVerdicts: [], sources: 40 } });
    const [a, b, c] = ["a.json", "b.json", "c.json"].map((name) => path.join(root, name));
    writeFileSync(a, JSON.stringify(snap(3))); writeFileSync(b, JSON.stringify(snap(3))); writeFileSync(c, JSON.stringify(snap(4)));
    const same = python("live-guard.py", ["compare", a, b]);
    assert.equal(same.status, 0, same.stdout);
    assert.equal(JSON.parse(same.stdout).unchanged, true);
    const changed = python("live-guard.py", ["compare", a, c]);
    assert.equal(changed.status, 1);
    assert.deepEqual(JSON.parse(changed.stdout).differences, ["cut.revision: 3 -> 4"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
