/**
 * THE PARITY HARNESS IS SMOKE-TESTED LINE BY LINE AGAINST THE COCKPIT'S REAL
 * ANSWERS BEFORE IT GOES NEAR THE GPU (2026-09-27, Visualize v2 #1).
 *
 * `scripts/lab-prism-parity.py` is the runner the main session starts on the
 * Spark after the pack is installed. AGENTS.md: a syntax check is not a smoke
 * test, stubs must be faithful, outputs sandboxed, both sides of every guard
 * driven, and every exit path must write its completion line. So:
 *
 *  1. this test makes, for EACH lane's gate (i2v, a2v, t2v and t2v-adapter, LAB_PRISM_GATES),
 *     the five takes it compares (the untapped twin, the prism with every arm
 *     off, the prism with DEAF, the lane's break-test, and the twin's repeat
 *     through the REAL Reproduce; the a2v ones with a real song after the
 *     picture) through the REAL saga, worker, adapter and ledger, with tap
 *     folders the REAL cockpit-taps pack wrote for both stages (the
 *     break-test's in break-test mode, so its receipt carries the pack's own
 *     batch sizes, and every receipt the pack's own hash and hooked-source
 *     report), and records what the real routes answer: GET /api/lab/runs/<id>
 *     (the repeat's reads `retry-of` the twin), GET /api/receipts/<id>, and GET
 *     /api/queue idle and busy (against a ComfyUI stub that answers an empty
 *     queue);
 *  2. `scripts/lab-prism-parity-smoke.py` serves those answers from a stub
 *     cockpit and runs the harness in-process through every scenario, and
 *     fails unless every executable line of the harness ran, every scenario
 *     ended with the verdict it should, its verdict file and its completion
 *     line, and a refused take stopped the run (no re-admission). Among them
 *     (prism-parity/v3, after the Spark's first i2v gate read FAIL on audio
 *     alone, MEASURED_REFERENCE §8ce): that run's own ten digests replayed,
 *     which must PASS scoped to video with no audio claim; audio that
 *     reproduces but a tapped take's does not, FAIL; video that differs,
 *     FAIL, with or without reproducible audio; a break-test that decodes to
 *     the twin's video, GATE-BLIND, even when its audio differs because no
 *     audio reproduces; a twin that does not reproduce its own video, or a
 *     repeat that is not its Reproduce, INCONCLUSIVE. And after the review of
 *     v3 (2026-09-27): the a2v lane's PASS is scoped to video with its audio
 *     checks null, even when the break-test's audio differs, because its
 *     clip's audio is the song passed through (LoadAudio, TrimAudioDuration,
 *     CreateVideo; `clipAudioFromSampler`, traced in the templates by
 *     tests/lab-prism-packages.test.mjs); takes with no audio stream PASS
 *     scoped to video (None == None compares nothing); and a break-test whose
 *     audio decodes to the twin's reproducible audio narrows the PASS to
 *     video, since the audio comparison was not shown able to see a mistake;
 *  3. the four bodies the harness POSTed in each lane's passing scenario are
 *     then admitted through the real contract and saga here, and its fifth
 *     request, the Reproduce of the twin, through the real Reproduce, so what
 *     the harness sends is what the cockpit accepts;
 *  4. the harness's own LANES are held equal to the cockpit's LAB_PRISM_GATES
 *     (with each lane's `clipAudioFromSampler`), and its scope words to
 *     LAB_PRISM_PARITY_SCOPES, which every prism receipt's
 *     `observationalStreams` reads: a PASS scoped to video never covers an
 *     audio tensor, and on the a2v lane no scope does.
 *
 * What it cannot show: that the Spark's GB10 decodes a tapped take to its
 * twin's planes. That is what the harness is for.
 *
 * Break-tested 2026-09-27: making the harness keep going after a failed take
 * (a `continue` in place of the INCOMPLETE stop) fails the refusal scenario
 * ("posted 4 takes; it must stop at 3"); deleting the break-test's
 * `breakTestDiffers` check leaves the GATE-BLIND scenario reading PASS and
 * fails it; removing the `except OSError` around writing the verdict loses the
 * unwritable --out scenario's completion line and fails it ("main raised
 * NotADirectoryError"); dropping the "a checkout with no templates" scenario
 * leaves the two lines of the harness only it reaches unexecuted, and the
 * coverage check fails naming them; restored each time. And after the review
 * of 2026-09-27: deleting the `packIsCheckout` check leaves "ComfyUI still
 * running an older pack" reading PASS and fails it; deleting
 * `comfyuiSourcesMatch` does the same to "hooked ComfyUI sources that do not
 * match"; deleting `bothStagesRecorded` to "a take that recorded one stage";
 * hard-coding the a2v lane's twin back to the i2v fork fails the LANES test and
 * the a2v pass (the stub holds no such take); writing `certifies` for every
 * verdict fails the INCONCLUSIVE scenarios' checks; restored each time.
 * And for prism-parity/v3 (2026-09-27), each against these fixtures, red and
 * restored: `audioReproducible` forced true (v2's assumption) turns the
 * replayed Spark run into FAIL; forced false loses the video+audio scope of
 * both passes and PASSES a tapped take whose audio differs; forcing
 * `videoObserveIsTwin`, `videoArmIsTwin`, `audioObserveIsTwin`,
 * `audioArmIsTwin`, `videoReproducible` or `repeatReproducesTwin` true, or
 * deleting the audio FAIL branch, turns its own scenario PASS; letting the
 * break-test "differ" on audio as well as video PASSES the GATE-BLIND case
 * with non-reproducible audio; taking the repeat by a fresh POST in place of
 * the Reproduce fails on its lineage; writing scope "video+audio" always fails
 * the video-only checks; renaming the harness's scope word fails the scope
 * test, and letting a "video" scope cover the audio tensors in
 * `labPrismTapsLimits` fails it too.
 * And after the review of v3 (2026-09-27), each red and restored: forcing the
 * harness's `clipAudioFromSampler` true fails the LANES test and both a2v
 * scenarios (the one whose break-test's audio differs reads "video+audio");
 * setting it true in LAB_PRISM_GATES fails the LANES test, the template trace
 * and the a2v label tests; letting `labPrismTapsLimits` give the a2v audio
 * tensors the "video+audio" scope fails the scope test and the adoption
 * label test; dropping the audio-present guard (None == None) fails "no take
 * has an audio stream"; dropping `audioBreakTestDiffers` from the scope reads
 * "video+audio" for the break-test whose audio is the twin's and fails it.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { promises as fs, readFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

/* A ComfyUI that answers an empty queue, so GET /api/queue reads "reachable and idle" for real. */
const comfy = http.createServer((request, response) => {
  const body = request.url?.startsWith("/queue") ? { queue_running: [], queue_pending: [] } : {};
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
});
await new Promise((resolve) => comfy.listen(0, "127.0.0.1", resolve));
after(() => comfy.close());
process.env.COMFY_URL = `http://127.0.0.1:${comfy.address().port}`;
const previousProfile = process.env.COCKPIT_HARDWARE_PROFILE;
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
after(() => { process.env.COCKPIT_HARDWARE_PROFILE = previousProfile; });

const fx = await import("./lab-prism-fixtures.mjs");
const prism = await import("@/lib/comfy/ltx25-lab-prism-packages");
const lab = await import("@/lib/lab/lab-run-server");
const contract = await import("@/lib/lab/lab-run-contract");
const runRoute = await import("@/app/api/lab/runs/[id]/route");
const reproduceRoute = await import("@/app/api/lab/runs/[id]/reproduce/route");
const receiptRoute = await import("@/app/api/receipts/[runId]/route");
const queueRoute = await import("@/app/api/queue/route");
const { LAB_PRISM_PARITY_SCOPES, labPrismTapsLimits } = await import("@/lib/lab/lab-prism-taps-server");

const ARMS_OFF = Object.fromEntries(prism.LAB_PRISM_ARM_SLOT_IDS.map((id) => [id, 0]));
const PROMPT = "A kettle begins to whistle on a gas ring.\n";
const AUDIO_START = 0.5;

const listing = async (id) => (await runRoute.GET(new Request(`http://cockpit.test/api/lab/runs/${id}`), { params: Promise.resolve({ id }) })).json();
const receipt = async (runId) => JSON.parse(await (await receiptRoute.GET(new Request(`http://cockpit.test/api/receipts/${runId}`), { params: Promise.resolve({ runId }) })).text());
const queue = async () => (await queueRoute.GET()).json();

const harnessConstants = () => {
  const run = spawnSync("python3", ["-c", [
    "import json, sys",
    "m = {'__name__': 'h', '__file__': 'scripts/lab-prism-parity.py'}",
    "exec(compile(sys.argv[1], m['__file__'], 'exec'), m)",
    "print(json.dumps({'lanes': m['LANES'], 'scopes': [m['SCOPE_VIDEO'], m['SCOPE_VIDEO_AUDIO']], 'schema': m['SCHEMA']}))",
  ].join("\n"), readFileSync("scripts/lab-prism-parity.py", "utf8")], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
};

test("the harness's lanes are exactly the cockpit's parity gates", () => {
  const { lanes } = harnessConstants();
  assert.deepEqual(lanes, Object.fromEntries(prism.LAB_PRISM_GATES.map((gate) => [gate.lane, { twin: gate.twin, prism: gate.prism, breakTest: gate.breakTest, clipAudioFromSampler: gate.clipAudioFromSampler }])));
  assert.deepEqual(Object.fromEntries(Object.entries(lanes).map(([lane, gate]) => [lane, gate.clipAudioFromSampler])), { t2v: true, "t2v-adapter": true, i2v: true, a2v: false }, "the i2v fork's clip carries the sampler's audio; the a2v lane's carries the song");
});

test("the scopes the harness writes are the ones every prism receipt reads, a video-scoped PASS covers no audio tensor, and on the a2v lane no PASS does", () => {
  const { scopes: [video, videoAndAudio], schema } = harnessConstants();
  assert.equal(schema, "prism-parity/v3");
  assert.deepEqual({ video, videoAndAudio }, { ...LAB_PRISM_PARITY_SCOPES }, "the receipt label names the scope words the verdict file carries");
  for (const gate of prism.LAB_PRISM_GATES) {
    const streams = labPrismTapsLimits(gate.prism).observationalStreams;
    assert.ok(streams.video.coveredByScopes.includes(video), `${gate.lane}: a PASS scoped "${video}" covers the video tensors`);
    assert.ok(streams.video.coveredByScopes.includes(videoAndAudio), `${gate.lane}: and so does one scoped "${videoAndAudio}"`);
    assert.ok(!streams.audio.coveredByScopes.includes(video), `${gate.lane}: a PASS scoped "${video}" never covers the audio tensors`);
    /* Where the clip carries the song, the gate's audio digest compares the song with itself: no scope covers the audio tensors. */
    assert.deepEqual(streams.audio.coveredByScopes, gate.clipAudioFromSampler ? [videoAndAudio] : [], `${gate.lane}: only a PASS scoped "${videoAndAudio}" covers them, and only where the clip's audio is the sampler's`);
    const breakTest = labPrismTapsLimits(gate.breakTest).observationalStreams;
    assert.deepEqual([breakTest.video.coveredByScopes, breakTest.audio.coveredByScopes], [[], []], `${gate.lane}: no verdict covers the break-test's tensors`);
  }
  const a2v = labPrismTapsLimits(prism.LTX25_LAB_PRISM_A2V_PACKAGE_ID).observationalStreams.audio;
  assert.deepEqual(a2v.coveredByScopes, [], "the a2v prism's audio tensors are covered by no verdict");
  assert.match(a2v.meaning, /carries its input song \(LoadAudio, TrimAudioDuration, CreateVideo\)/, "and the label says why");
  const outside = labPrismTapsLimits(prism.LAB_PRISM_GATES[0].twin).observationalStreams;
  assert.deepEqual([outside.video.coveredByScopes, outside.audio.coveredByScopes], [[], []], "nor a package in no gate");
});

test("the parity harness runs every line against the cockpit's real answers, on all lanes, every exit writes its verdict, and what it posts is admitted", async () => {
  await fx.drainQueue();
  const start = await fx.picture({ r: 33, g: 66, b: 99 });
  const track = await fx.song(8);
  const adapter = await fx.parityAdapter();
  const common = { startSha256: start.sha256, prompt: PROMPT, seed: fx.SEED };
  const lanes = {};
  const listings = {};
  const receipts = {};
  for (const gate of prism.LAB_PRISM_GATES) {
    const a2v = gate.lane === "a2v";
    const textOnly = gate.lane.startsWith("t2v");
    const adapterSlots = gate.lane === "t2v-adapter" ? { adapter: `cockpit/${adapter.sha256}.safetensors`, adapterStrength: 1 } : {};
    const geometry = a2v ? { ...fx.GEOMETRY, audioStartSeconds: AUDIO_START } : fx.GEOMETRY;
    /*
     * The break-test's take is other frames: the gate must see it differ. Its sound differs too where the
     * sampler makes the sound (i2v, as it did on the Spark); on a2v the clip's sound is the song passed
     * through, so every take carries the same track.
     */
    const breakTone = gate.clipAudioFromSampler ? 660 : 440;
    const plan = [
      ["twin", gate.twin, {}, null, "testsrc2", 440],
      ["observe", gate.prism, ARMS_OFF, "", "testsrc2", 440],
      ["arm", gate.prism, { ...ARMS_OFF, prismArmDeaf: 1 }, "deaf", "testsrc2", 440],
      ["breaktest", gate.breakTest, { ...ARMS_OFF, prismArmNegative: 1 }, "negative,breaktest", "smptebars", breakTone],
      /* The twin's repeat: the same frames and sound, so this fixture's audio reproduces; a scenario says when it does not. */
      ["repeat", gate.twin, {}, null, "testsrc2", 440],
    ];
    const admissions = {};
    const takes = {};
    for (const [name, packageId, arms, tapArms, color, tone] of plan) {
      /* The fifth take is the twin again, through the REAL Reproduce (what POST /api/lab/runs/<id>/reproduce calls). */
      const admitted = name === "repeat"
        ? await lab.reproduceLabRun(takes.twin, fx.NO_KICK)
        : await fx.admit(packageId, { ...common, songSha256: a2v ? track.sha256 : null, mode: textOnly ? "t2v" : "i2v", slotValues: { ...geometry, ...adapterSlots, ...arms } });
      const outputs = { "1001": { images: [await fx.takeClip(admitted.runId, { color, tone })], animated: [true] } };
      if (tapArms !== null) {
        const session = fx.writeTapSession(admitted.runId, tapArms);
        if (session === null) {
          fx.comfyPackNotRun("the parity harness smoke (its fixtures are takes whose tap folders the real pack wrote)");
          await fx.drainQueue();
          return;
        }
        outputs["1230"] = session.ui;
      }
      assert.equal(await fx.settle(admitted.runId, outputs), "settled", `${gate.lane} ${name}`);
      admissions[name] = { runs: [admitted] };
      takes[name] = admitted.runId;
      listings[admitted.runId] = await listing(admitted.runId);
      receipts[admitted.runId] = await receipt(admitted.runId);
      assert.equal(receipts[admitted.runId].status, "available");
    }
    const { run: repeated } = listings[takes.repeat];
    assert.deepEqual(
      { packageId: repeated.packageId, parentRunId: repeated.parentRunId, relation: repeated.relation },
      { packageId: gate.twin, parentRunId: takes.twin, relation: "retry-of" },
      `${gate.lane}: the listing says what the harness reads, that the repeat is the twin's Reproduce`,
    );
    lanes[gate.lane] = {
      packages: { twin: gate.twin, prism: gate.prism, breaktest: gate.breakTest },
      admissions,
      takes,
      mode: textOnly ? "t2v" : "i2v",
      adapterSha: gate.lane === "t2v-adapter" ? adapter.sha256 : null,
      adapterStrength: gate.lane === "t2v-adapter" ? 1 : null,
      songSha: a2v ? track.sha256 : null,
      audioStart: a2v ? AUDIO_START : null,
      clipAudioFromSampler: gate.clipAudioFromSampler,
    };
  }
  const idle = await queue();
  assert.equal(idle.comfyReachable, true);
  assert.deepEqual(idle.items, [], "nothing is left on the card");
  const extra = await fx.admit(prism.LAB_PRISM_GATES[0].twin, common);
  const busy = await queue();
  assert.ok(busy.items.some((item) => item.jobId === extra.runId && item.jobClass === "gpu"), "a queued Lab Run is a GPU row");
  await fx.drainQueue();

  const packageIds = prism.LAB_PRISM_GATES.flatMap((gate) => [gate.twin, gate.prism, gate.breakTest]);
  const sandbox = path.join(process.env.COMFY_OUTPUT_DIR, "..", "prism-parity-smoke");
  await fs.mkdir(sandbox, { recursive: true });
  // Freeze exact source bytes for the subprocess too; its Python reads must see the same templates as admission.
  const templates = path.join(sandbox, "templates"), scripts = path.join(sandbox, "scripts");
  await fs.mkdir(templates, { recursive: true }); await fs.mkdir(scripts, { recursive: true });
  for (const id of packageIds) await fs.writeFile(path.join(templates, `${id}.json`), await fs.readFile(path.resolve("templates", `${id}.json`)));
  for (const name of ["lab-prism-parity.py", "lab-prism-parity-smoke.py"]) await fs.writeFile(path.join(scripts, name), await fs.readFile(path.resolve("scripts", name)));
  await fs.symlink(path.resolve("comfy-nodes"), path.join(sandbox, "comfy-nodes"), "dir");
  const fixtures = path.join(sandbox, "fixtures.json");
  await fs.writeFile(fixtures, JSON.stringify({
    imageSha: start.sha256,
    prompt: PROMPT,
    seed: fx.SEED,
    templates,
    lanes,
    revisions: Object.fromEntries(packageIds.map((id) => [id, fx.revision(id)])),
    listings,
    receipts,
    queue: { idle, busy },
  }));

  // The unchanged smoke owns a server and a closed connection-refusal probe.
  // Permit only those two actual ephemeral ports; production ports stay denied.
  const smoke = [
    "import http.server, os, runpy, socket, sys",
    "from unittest.mock import patch",
    "original_server = http.server.ThreadingHTTPServer",
    "original_bind = socket.socket.bind",
    "original_ports = os.environ.get('ZB_CPU_TEST_ALLOWED_PORTS')",
    "owned_ports = []",
    "bound_ports = []",
    "def owned_bind(sock, address):",
    "    assert sock.family == socket.AF_INET and sock.type == socket.SOCK_STREAM",
    "    assert address == ('127.0.0.1', 0), address",
    "    original_bind(sock, address)",
    "    host, port = sock.getsockname()[:2]",
    "    assert host == '127.0.0.1' and port > 0 and port not in (3000,3080,3081,8000,8001,8090,8091,8092,8188)",
    "    bound_ports.append(port)",
    "    os.environ['ZB_CPU_TEST_ALLOWED_PORTS'] = ','.join(filter(None, [original_ports, *map(str, bound_ports)]))",
    "def owned_server(address, *args, **kwargs):",
    "    assert address == ('127.0.0.1', 0), address",
    "    server = original_server(address, *args, **kwargs)",
    "    host, port = server.server_address[:2]",
    "    assert host == '127.0.0.1' and port > 0 and port not in (3000,3080,3081,8000,8001,8090,8091,8092,8188)",
    "    owned_ports.append(port)",
    "    assert port in bound_ports",
    "    return server",
    "sys.argv = sys.argv[1:]",
    "exit_code = 0",
    "try:",
    "    with patch('socket.socket.bind', owned_bind), patch('http.server.ThreadingHTTPServer', owned_server):",
    "        try:",
    "            runpy.run_path(sys.argv[0], run_name='__main__')",
    "        except SystemExit as result:",
    "            exit_code = result.code",
    "finally:",
    "    if original_ports is None:",
    "        os.environ.pop('ZB_CPU_TEST_ALLOWED_PORTS', None)",
    "    else:",
    "        os.environ['ZB_CPU_TEST_ALLOWED_PORTS'] = original_ports",
    "assert http.server.ThreadingHTTPServer is original_server",
    "assert socket.socket.bind is original_bind",
    "assert os.environ.get('ZB_CPU_TEST_ALLOWED_PORTS') == original_ports",
    "assert len(owned_ports) == 1",
    "assert len(bound_ports) == len(set(bound_ports)) == 2",
    "sys.exit(exit_code)",
  ].join("\n");
  const run = spawnSync("python3", ["-c", smoke, path.join(scripts, "lab-prism-parity-smoke.py"), fixtures, sandbox], { encoding: "utf8", timeout: 300_000 });
  const lines = run.stdout.trim().split("\n");
  let report;
  try {
    report = JSON.parse(lines.at(-1));
  } catch {
    assert.fail(`the smoke printed no report:\n${run.stdout.slice(-3000)}\n${run.stderr.slice(-3000)}`);
  }
  const problems = report.scenarios.filter((scenario) => scenario.problems.length > 0);
  assert.deepEqual(problems, [], "every scenario ended as it should");
  assert.deepEqual(report.missingLines, [], "every executable line of the harness ran");
  assert.equal(run.status, 0, run.stderr.slice(-3000));
  const verdicts = new Set(report.scenarios.map((scenario) => scenario.expect));
  for (const verdict of ["PASS", "FAIL", "GATE-BLIND", "INCONCLUSIVE", "INCOMPLETE", "ERROR", "INTERRUPTED"]) {
    assert.ok(verdicts.has(verdict), `a scenario ends ${verdict}`);
  }

  const posted = JSON.parse(await fs.readFile(path.join(sandbox, "posted.json"), "utf8"));
  assert.equal(typeof reproduceRoute.POST, "function", "the route the harness posts its repeat to exists");
  for (const gate of prism.LAB_PRISM_GATES) {
    const requests = posted[gate.lane];
    assert.equal(requests.length, 5, gate.lane);
    const [repeat, ...admissions] = [requests.at(-1), ...requests.slice(0, 4)];
    assert.ok(admissions.every((request) => request.path === "/api/lab/runs"), `${gate.lane}: four admissions`);
    assert.deepEqual(admissions.map((request) => request.body.packageId), [gate.twin, gate.prism, gate.prism, gate.breakTest], gate.lane);
    for (const { body } of admissions) {
      assert.equal(body.prompt, PROMPT, "the prompt file's exact bytes");
      assert.deepEqual(body.inputs, gate.lane.startsWith("t2v") ? [] : gate.lane === "a2v" ? [start.sha256, track.sha256] : [start.sha256], `${gate.lane}: a picture, and on a2v the song after it`);
      assert.equal(body.mode, gate.lane.startsWith("t2v") ? "t2v" : "i2v");
      assert.equal(body.slotValues.adapter, gate.lane === "t2v-adapter" ? `cockpit/${adapter.sha256}.safetensors` : undefined);
      assert.equal(body.slotValues.adapterStrength, gate.lane === "t2v-adapter" ? 1 : undefined);
      assert.equal(body.slotValues.audioStartSeconds, gate.lane === "a2v" ? AUDIO_START : undefined);
      const runs = await lab.admitLabRuns(contract.parseLabRunRequest(body), fx.NO_KICK);
      assert.equal(runs.length, 1, `${body.packageId} is admitted as the harness sent it`);
    }
    /* The last take is the Reproduce of the twin the stub admitted (app/api/lab/runs/[id]/reproduce), with no body. */
    assert.deepEqual(repeat, { path: `/api/lab/runs/${lanes[gate.lane].takes.twin}/reproduce`, body: null }, `${gate.lane}: the repeat is the twin's Reproduce`);
    const reproduced = await lab.reproduceLabRun(lanes[gate.lane].takes.twin, fx.NO_KICK);
    assert.ok(reproduced.runId, `${gate.lane}: the Reproduce the harness asks for is admitted`);
    assert.notEqual(reproduced.runId, lanes[gate.lane].takes.twin, `${gate.lane}: as a new Run`);
  }
  await fx.drainQueue();
});
