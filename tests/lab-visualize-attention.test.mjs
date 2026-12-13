/**
 * THE ATTENTION VIEWER IN VISUALIZE (2026-11-23, the owner's "brain view").
 *
 * Held here, through the real module and the real mounted component, on the
 * REAL answers of Run 8f690971 (attention v4 on ComfyUI v0.45.0, 2026-11-11),
 * committed under tests/fixtures/lab-attention-view/: its
 * GET /api/lab/runs/[id]/prism/attention answer (the two long raw/manifest
 * UTF-8 strings trimmed to a marker naming their length and SHA-256, every
 * other field as served), its bench and pixel-meta answers, and of each
 * capture file the real safetensors header and the real `selected_mass`
 * bytes, which the test lays into a file of the real length (zeros where
 * all_keys and selected_queries were):
 *
 *   1. the reading: the prompt in the encoder's own pieces from the recorded
 *      offsets (no tokenizer here), the chosen spans' columns, BOS and the
 *      1,001 registers; each point's t-y-x place; a latent frame's video
 *      frames; the atlas tile; and the recorded shares, equal to Python's own
 *      float64 arithmetic on the same bytes;
 *   2. the mounted section on the real take: the limits said plainly, the
 *      take's identity with its adapter strength of 0 said plainly, the band,
 *      the points on their frames at their latent time, the bars per span with
 *      BOS, registers and the derived rest; only GETs, of the attention record
 *      and of the two recorded capture paths; choosing the other span re-marks
 *      the frames;
 *   3. a take on any other lane: one honest line and how to capture one, and
 *      no request; an attention take whose receipt recorded nothing says so and
 *      reads no capture;
 *   4. refusals reach the panel in words and show no value: a pruned capture
 *      (410), a served file that is not the recorded one, a mass tensor whose
 *      bytes do not re-hash, a header from another stage;
 *   5. the tab hands every opened take to the section, with its bench, its
 *      pixel meta and the atlas URL;
 *   6. the section and its reading compile for the browser without the
 *      receipt readers or node:crypto;
 *   7. the derived rest ("other prompt rows", 1 minus the recorded shares) is
 *      drawn only where that arithmetic holds: BOS, the pieces and the
 *      registers each text row once, and no column in two chosen spans. The
 *      selection allows overlapping spans ("glass sphere" and "sphere") and two
 *      spans inside one piece; the observer then counts the shared column in
 *      each, so 1 minus the sum is not the rest and the card says why instead;
 *      shares that add past 1 are refused, not clamped to a rest of 0;
 *   8. a take past 256 frames: the pixels route's atlas.frames counts TILES,
 *      so each latent frame still shows its own video frame;
 *   9. each remaining check refuses in words: the served length, the header's
 *      pack, stream and dtype, the recorded mass shape, a share outside 0..1,
 *      an observation of another Run, a stage twice, a span's words; and
 *      without Web Crypto the result says the mass was not re-hashed here.
 *
 * Independently reviewed 2026-11-23: every recorded share of Run 8f690971
 * recomputed in float64 from the capture file's own selected_queries and
 * all_keys (softmax over all 1,024 keys, heads split as the observer splits
 * them) agrees with selected_mass to 2.8e-15, in the order spans, BOS,
 * registers; the rest so derived equals the prompt rows' own sum; and the
 * t-y-x reading of a row matches the recorded patchifier coordinates' hash
 * (a t-x-y order does not).
 *
 * Break-tested 2026-11-23 on the Spark, each mutation applied to a copy of the
 * tree, this file run, and the source restored (scratchpad mutate.py); every
 * one turned it red:
 *   - verifyAttentionCapture without the massSha256 re-hash, or without the
 *     served file's SHA-256 check, fails 4 (values shown from a tampered or
 *     different file); readAttentionMass not checking the header's stage
 *     fails 4;
 *   - a masked row read as zero fails 1;
 *   - the section asking for attention on every take fails 3;
 *   - every piece its own word (the band + width view lost) fails 1 and 2;
 *   - a point's y and x swapped fails 1 and 2; a latent frame drawn from
 *     video frame 0 fails 1 and 2;
 *   - strength 0 not said, the limits not on the panel, or the frames marked
 *     with the first span whatever is chosen each fail 2.
 * And in review, the same way (scratchpad attnrev/mutate-review.py), nineteen
 * more, every one red:
 *   - spans sharing a column not detected, the text rows not checked to be
 *     BOS, pieces and registers once each, a span column outside the pieces
 *     not detected, the rest derived whatever the mapping, shares adding past
 *     1 clamped to a rest of 0, or the 100% bar drawn when the rest is not
 *     derived, each fail 7;
 *   - the atlas tile count divided by the stride again fails 8;
 *   - the served length, the header's pack, stream or dtype, the recorded mass
 *     shape, the 0..1 range, an observation's Run, a stage twice or a span's
 *     words not checked, each fail 9; Web Crypto missing treated as a failed
 *     re-hash fails 9's last test;
 *   - the not-the-word-alone limit dropped, or the heading back to "where the
 *     words land", fails 2.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";

const view = await import("@/lib/lab/viz/attention-view");
const { projectLabFlightSpans } = await import("@/lib/lab/viz/flight-spans");

const FIXTURES = "tests/fixtures/lab-attention-view";
const read = (name) => JSON.parse(readFileSync(`${FIXTURES}/${name}`, "utf8"));
const ANSWER = read("attention-8f690971.json");
const BENCH = read("bench-8f690971.json");
const META = read("meta-8f690971.json");
const CAPTURES = read("captures-8f690971.json");
const RUN = "8f690971-d422-483b-ac01-9561bc186793";
const ATLAS = `/api/lab/runs/${RUN}/pixels?kind=atlas&v=1`;
const text = (tree) => renderedText(tree).replace(/\s+/g, " ");
const near = (actual, expected, tolerance = 1e-9) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not ${expected}`);
const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

/** A capture file of the real length: the real header and the real mass bytes where the header puts them. */
function captureBytes(stage, mutate) {
  const capture = CAPTURES[stage];
  const header = Buffer.from(capture.headerBase64, "base64");
  const mass = Buffer.from(capture.massBase64, "base64");
  const bytes = new Uint8Array(capture.bytes);
  new DataView(bytes.buffer).setBigUint64(0, BigInt(header.length), true);
  bytes.set(header, 8);
  const at = 8 + header.length + JSON.parse(header.toString("utf8")).selected_mass.data_offsets[0];
  bytes.set(mass, at);
  mutate?.(bytes, at);
  return bytes;
}

const served = (stage) => ({ status: 200, bytes: captureBytes(stage), sha256: CAPTURES[stage].sha256 });

/** The same file with one same-length edit to its JSON header, so every offset still holds and only the edited field differs. */
function captureBytesWithHeader(stage, from, to) {
  assert.equal(from.length, to.length, "a same-length header edit");
  const bytes = captureBytes(stage);
  const length = Number(new DataView(bytes.buffer).getBigUint64(0, true));
  const header = Buffer.from(bytes.subarray(8, 8 + length)).toString("utf8");
  assert.equal(header.split(from).length, 2, `the header holds ${from} once`);
  bytes.set(Buffer.from(header.replace(from, to), "utf8"), 8);
  return bytes;
}

/** A deep copy of the real answer with each observation's witnessed mapping changed by `edit`. */
function answerWithMapping(edit) {
  const copy = structuredClone(ANSWER);
  for (const observation of copy.observations) edit(observation.projection.witness.mapping);
  return copy;
}
const GLASS_SPHERE = { text: "glass sphere", startUtf16: 30, endUtf16: 42, columns: [6, 7] };

/** Every request the section sends, answered as the live routes answer; anything else throws. */
function intercept({ answer = ANSWER, tap = served } = {}) {
  const requests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    const method = (init.method ?? "GET").toUpperCase();
    requests.push({ url, method });
    if (url === `/api/lab/runs/${RUN}/prism/attention`) return Response.json(answer, { headers: { "cache-control": "no-store" } });
    const match = url.match(/^\/api\/lab\/runs\/([^/?]+)\/pixels\?kind=tap&path=(.+)$/);
    if (match && match[1] === RUN) {
      const stage = Object.keys(CAPTURES).find((key) => CAPTURES[key].path === decodeURIComponent(match[2]));
      if (!stage) return Response.json({ error: "path must be one of the tensor files this Run's receipt lists." }, { status: 400 });
      const answerOf = tap(stage);
      if (answerOf.status !== 200) return Response.json({ error: answerOf.error }, { status: answerOf.status });
      return new Response(answerOf.bytes, { status: 200, headers: { "content-type": "application/octet-stream", "x-tap-sha256": answerOf.sha256, etag: `"${answerOf.sha256}"` } });
    }
    throw new Error(`unexpected ${method} ${url}`);
  };
  return requests;
}

/** Mount the section and let its reads settle: the capture checks hash on the thread pool, so wait in real time. */
async function mount(t, props, options) {
  const requests = intercept(options);
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/rnd/lab/viz/attention-panel"] });
  t.after(() => runtime.dispose());
  const { LabAttentionSection } = await runtime.load("@/components/rnd/lab/viz/attention-panel");
  const draw = () => runtime.render(LabAttentionSection, props);
  const settled = (tree) => {
    const [section] = renderedNodes(tree, (node) => node.props?.["data-attention-section"] !== undefined);
    if (!section || section.props["data-attention-section"] === "reading") return false;
    if (section.props["data-attention-section"] !== "ready") return true;
    if (renderedNodes(tree, (node) => node.props?.["data-attention-not-recorded"] !== undefined).length > 0) return true;
    return !/Reading the capture file/.test(text(tree)) && renderedNodes(tree, (node) => node.props?.["data-attention-stage"] !== undefined).length > 0;
  };
  let tree = draw();
  for (let round = 0; round < 400; round += 1) {
    await runtime.flushEffects();
    tree = draw();
    if (round > 2 && settled(tree)) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  await runtime.flushEffects();
  return { runtime, requests, draw, tree: draw() };
}

const PROPS = { runId: RUN, bench: BENCH, meta: META, atlasUrl: ATLAS };
const stageNode = (tree, stage) => renderedNodes(tree, (node) => node.props?.["data-attention-stage"] === stage)[0];
const pointRow = (tree, stage, row) => renderedNodes(stageNode(tree, stage), (node) => node.props?.["data-attention-point-row"] === row)[0];

// ---------------------------------------------------------------- 1. the reading

test("the reading: pieces from the recorded offsets, points on the t-y-x grid, and the recorded shares", () => {
  const answer = view.readAttentionAnswer(ANSWER, RUN);
  assert.equal(answer.availability, "recorded");
  assert.deepEqual(answer.stages.map((stage) => stage.stage), ["stage1", "stage2"]);
  assert.deepEqual(answer.limits, ANSWER.limits, "the route's own limits, verbatim");
  const [one, two] = answer.stages;
  assert.equal(one.witness.status, "witnessed");
  const mapping = one.witness.mapping;
  assert.equal(mapping.tokenizerClass, "Gemma4UnifiedTokenizer");
  assert.deepEqual(mapping.groups.map((group) => [group.text, group.columns]), [["sphere", [7]], ["light", [17]]]);
  assert.deepEqual(mapping.bosColumns, [0]);
  assert.equal(mapping.registerColumns.length, 1001);
  assert.equal(view.attentionColumnRange(mapping.registerColumns), "23–1023");

  /* The band: the prompt's own characters at each token's offsets, grouped into words by the word-start space. */
  const { words, uncoveredAfter } = view.attentionWords(mapping);
  assert.equal(uncoveredAfter, "");
  assert.equal(words.flatMap((word) => word.pieces).length, 22);
  assert.equal(words.map((word) => word.pieces.map((piece) => piece.text).join("")).join(""), mapping.prompt, "the pieces are the prompt, no character added or lost");
  assert.deepEqual(words[0].pieces.map((piece) => piece.shown), ["zb", "acceptance"], "one word, two pieces: the band + width view");
  assert.deepEqual(words.find((word) => word.pieces[0].shown === "▁surface").pieces.map((piece) => piece.shown), ["▁surface", ","]);
  const sphere = words.flatMap((word) => word.pieces).find((piece) => piece.column === 7);
  assert.equal(sphere.shown, "▁sphere");
  assert.equal(sphere.id, 20946, "the recorded token id");
  assert.deepEqual(sphere.spans, [0]);
  assert.deepEqual(words.flatMap((word) => word.pieces).find((piece) => piece.column === 17).spans, [1]);
  assert.ok(words.every((word, index) => index === 0 || word.pieces[0].shown.startsWith("▁")), "every word after the first starts at the tokenizer's word-start space");

  /* Where each point sits: the executed t-y-x grid, one latent cell a row. */
  assert.deepEqual(one.witness.capture.queryGrid, [10, 7, 12]);
  assert.deepEqual(one.witness.capture.queryRows.map((row) => view.attentionPoint(row, one.witness.capture.queryGrid)), [
    { row: 0, t: 0, y: 0, x: 0 }, { row: 7, t: 0, y: 0, x: 7 }, { row: 120, t: 1, y: 3, x: 0 },
  ]);
  assert.deepEqual(two.witness.capture.queryRows.map((row) => view.attentionPoint(row, two.witness.capture.queryGrid)), [
    { row: 8, t: 0, y: 0, x: 8 }, { row: 64, t: 0, y: 2, x: 16 },
  ]);
  assert.throws(() => view.attentionPoint(840, [10, 7, 12]), /outside the 10 x 7 x 12 grid/);
  assert.deepEqual(view.attentionLatentFrames(0, 73), { first: 0, last: 0, shown: 0 });
  assert.deepEqual(view.attentionLatentFrames(1, 73), { first: 1, last: 8, shown: 4 });
  assert.deepEqual(view.attentionLatentFrames(9, 73), { first: 65, last: 72, shown: 68 });
  assert.deepEqual(view.attentionLatentFrames(10, 73), { first: 72, last: 72, shown: 72 }, "clamped to the take's last frame");
  assert.deepEqual(view.attentionAtlasTile(META.atlas, 4), { backgroundSize: "1500% 500%", backgroundPosition: `${(4 / 14) * 100}% 0%`, tileFrame: 4 });
  assert.deepEqual(view.attentionAtlasTile(META.atlas, 72), { backgroundSize: "1500% 500%", backgroundPosition: `${(12 / 14) * 100}% ${(4 / 4) * 100}%`, tileFrame: 72 });

  /* The shares: the recorded float64s, equal to Python's arithmetic on the same bytes (make_fixtures.py). */
  const mass = view.readAttentionMass(captureBytes("stage1"), one.witness.capture, "stage1", mapping);
  assert.deepEqual(mass.rest, { derived: true }, "two spans on two columns: the rest is 1 minus the recorded shares");
  assert.equal(mass.heads, 32);
  assert.equal(mass.points.length, 3);
  const [p0, p1] = mass.points;
  near(p0.spans[0].mean, 0.000709072614, 1e-12);
  near(p0.spans[1].mean, 0.00120631749, 1e-11);
  near(p0.bos.mean, 0.000101707664, 1e-12);
  near(p0.registers.mean, 0.98890042, 1e-8);
  near(p0.otherPromptRows, 0.00908248236, 1e-10);
  near(p1.spans[1].max, 0.0579666072, 1e-10);
  near(p0.spans[0].min, 3.90155591e-6, 1e-14);
  assert.equal(p0.spans[0].heads.length, 32);
  const late = view.readAttentionMass(captureBytes("stage2"), two.witness.capture, "stage2", two.witness.mapping);
  near(late.points[1].registers.mean, 0.994199181, 1e-9);
  assert.equal(view.formatAttentionShare(p0.spans[0].mean), "0.071%");
  assert.equal(view.formatAttentionShare(p0.registers.mean), "98.9%");
  assert.equal(view.formatAttentionShare(p1.otherPromptRows), "3.88%");
  assert.equal(view.formatAttentionShare(null), "unknown (masked)");
  assert.equal(view.formatAttentionShare(1e-9), "<0.0001%");
  assert.equal(view.attentionNiceCeiling(0.00264142526), 0.005);
  assert.equal(view.attentionNiceCeiling(0.002), 0.002);

  /* A masked row stays unknown, never zero. */
  const masked = captureBytes("stage1", (bytes, at) => {
    const values = new DataView(bytes.buffer, bytes.byteOffset + at);
    for (let head = 0; head < 32; head += 1) for (let column = 0; column < 4; column += 1) values.setFloat64(((head * 3 + 2) * 4 + column) * 8, Number.NaN, true);
  });
  const unknown = view.readAttentionMass(masked, one.witness.capture, "stage1", mapping).points[2];
  assert.equal(unknown.masked, true);
  assert.equal(unknown.spans[0].mean, null);
  assert.equal(unknown.otherPromptRows, null);
});

// ---------------------------------------------------------------- 2. the mounted section on the real take

test("the section on Run 8f690971: limits, identity with strength 0, the band, the points on their frames and the shares", async (t) => {
  const { requests, tree, draw } = await mount(t, PROPS);
  const [section] = renderedNodes(tree, (node) => node.props?.["data-attention-section"] !== undefined);
  assert.equal(section.props["data-attention-section"], "ready");
  const all = text(tree);

  /* Only GETs: the attention record, then each recorded capture path through the tap reader. */
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"]);
  assert.deepEqual(requests.map((request) => request.url), [
    `/api/lab/runs/${RUN}/prism/attention`,
    `/api/lab/runs/${RUN}/pixels?kind=tap&path=${encodeURIComponent(CAPTURES.stage1.path)}`,
    `/api/lab/runs/${RUN}/pixels?kind=tap&path=${encodeURIComponent(CAPTURES.stage2.path)}`,
  ]);

  /* The limits, plainly. */
  const [limits] = renderedNodes(tree, (node) => node.props?.["data-attention-limits"] !== undefined);
  const limitText = text(limits);
  assert.match(limitText, /Sparse: chosen points only\..*3 in stage 1 and 2 in stage 2; eight at most a stage/);
  assert.match(limitText, /Not a heat map\. Nothing between those points was measured/);
  assert.match(limitText, /Not proof that a word was drawn\./);
  assert.match(limitText, /Not the word alone\. A word's row is its position after the text encoder and the connector have run the whole prompt through it, and the registers have been through the same mixing: a word's share is not that word's alone, and the registers' share is not attention to nothing\./);
  assert.match(limitText, /a float64 reconstruction on the CPU from the recorded queries and keys, not the GPU kernel's own weights, and that parity is not qualified/);
  assert.doesNotMatch(all, /where the words land/, "the heading names what was measured, not a map of where words land");
  for (const limit of ANSWER.limits) assert.ok(all.includes(limit), `the route's limit is on the panel: ${limit}`);

  /* The take's identity, and its adapter strength of 0 said plainly. */
  const [identity] = renderedNodes(tree, (node) => node.props?.["data-attention-identity"] !== undefined);
  const idText = text(identity);
  assert.ok(idText.includes(RUN));
  assert.match(idText, /Run 424242 · stage 1 424242 \(node 1025\) · stage 2 42 \(node 1109\)/);
  assert.ok(idText.includes("ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045@sha256:488a3c3c91fedaa3e8cfdb42f320c6bf0882cf90ac665b5c83bbaf91762fc283"));
  assert.match(idText, /cockpit-attention-v4 e803161b on cockpit-taps d51515ad/);
  assert.match(idText, /cockpit\/27f4f7ba552d3bf7273dd817291123a5934f17e7698ca9cd8945b079a5358393\.safetensors \(sha256 27f4f7ba552d\)/);
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-attention-adapter-strength"] === 0).length, 1);
  assert.match(text(renderedNodes(tree, (node) => node.props?.["data-attention-zero-strength"] !== undefined)[0]), /Adapter strength is 0: .* changed nothing\. This take is the base model's/);

  /* The band: every piece as the tokenizer wrote it, the chosen spans marked, BOS and the registers. */
  const pieces = renderedNodes(tree, (node) => node.props?.["data-attention-piece"] !== undefined);
  assert.equal(pieces.length, 22);
  const piece = (column) => pieces.find((node) => node.props["data-attention-piece"] === column);
  assert.equal(text(piece(7)).trim(), "▁sphere 7");
  assert.equal(piece(7).props["data-attention-span"], "0");
  assert.match(piece(7).props.className, /bg-accent\/20/, "the span the frames show is lit");
  assert.equal(piece(17).props["data-attention-span"], "1");
  assert.doesNotMatch(piece(17).props.className, /bg-accent\/20/);
  assert.equal(piece(3).props["data-attention-span"], undefined);
  assert.match(piece(7).props.title, /column 7 · token id 20946 · UTF-16 35–42 · chosen span “sphere”/);
  const firstWord = renderedNodes(tree, (node) => node.props?.["data-attention-word"] !== undefined)[0];
  assert.equal(text(firstWord).replace(/\s/g, ""), "zb1+acceptance2", "a word split into its pieces, each with its column");
  assert.match(text(renderedNodes(tree, (node) => node.props?.["data-attention-column"] === "bos")[0]), /BOS 0/);
  assert.match(text(renderedNodes(tree, (node) => node.props?.["data-attention-column"] === "registers")[0]), /registers × 1,001 23–1023/);

  /* The points, each on the take's frame at its latent time, at its cell of the grid. */
  const frames = (stage) => renderedNodes(stageNode(tree, stage), (node) => node.props?.["data-attention-frame"] !== undefined);
  assert.deepEqual(frames("stage1").map((node) => node.props["data-attention-frame"]), [0, 4], "stage 1's points sit on latent frames 0 and 1; frame 1 is drawn from video frame 4");
  assert.deepEqual(frames("stage2").map((node) => node.props["data-attention-frame"]), [0]);
  const late = frames("stage1")[1];
  assert.equal(late.props.style.backgroundImage, `url("${ATLAS}")`);
  assert.equal(late.props.style.backgroundPosition, `${(4 / 14) * 100}% 0%`);
  assert.equal(late.props.style.aspectRatio, "12 / 7");
  const marker = (stage, row) => renderedNodes(stageNode(tree, stage), (node) => node.props?.["data-attention-point"] === row)[0];
  assert.deepEqual(renderedNodes(late, (node) => node.props?.["data-attention-point"] !== undefined).map((node) => node.props["data-attention-point"]), [120]);
  near(Number.parseFloat(marker("stage1", 120).props.style.top), (3 / 7) * 100, 1e-9);
  assert.equal(marker("stage1", 120).props.style.left, "0%");
  near(Number.parseFloat(marker("stage1", 7).props.style.left), (7 / 12) * 100, 1e-9);
  near(Number.parseFloat(marker("stage2", 64).props.style.left), (16 / 24) * 100, 1e-9);
  near(Number.parseFloat(marker("stage2", 64).props.style.top), (2 / 14) * 100, 1e-9);
  assert.equal(text(marker("stage1", 0)).trim(), "1 · 0.071%", "each point carries its share of the span the frames show");
  assert.match(text(stageNode(tree, "stage1")), /Latent frame 1: video frames 1–8, showing 4\./);
  assert.match(text(stageNode(tree, "stage1")), /transformer_blocks\.29\.attn2 · callback 2 \(evaluation 2\) · grid 10 × 7 × 12 \(t × y × x\) · 32 heads/);
  assert.match(text(stageNode(tree, "stage1")), /64 × 64 px of the 768 × 448 take/);
  assert.match(text(stageNode(tree, "stage2")), /32 × 32 px of the 768 × 448 take/);

  /* The shares, per span with its heads, then BOS, the registers and the derived rest. */
  const first = pointRow(tree, "stage1", 0);
  assert.match(text(first), /Point 1 · row 0 · t 0, y 0, x 0/);
  const shares = renderedNodes(first, (node) => node.props?.["data-attention-share"] !== undefined);
  assert.deepEqual(shares.map((node) => node.props["data-attention-share"]), ["sphere", "light"]);
  assert.match(text(shares[0]), /“sphere” heads 0\.00039%–0\.4% 0\.071%/);
  assert.match(text(shares[1]), /“light” heads 0\.00044%–2\.41% 0\.12%/);
  assert.equal(renderedNodes(shares[0], (node) => node.props?.["data-attention-heads"] !== undefined)[0].props["data-attention-heads"], 32);
  assert.match(text(renderedNodes(first, (node) => node.props?.["data-attention-rest"] !== undefined)[0]), /BOS 0\.01% · registers 98\.9% · other prompt rows 0\.91% \(derived: 1 minus the recorded shares\)/);
  const [scale] = renderedNodes(tree, (node) => node.props?.["data-attention-scale"] !== undefined);
  assert.equal(scale.props["data-attention-scale"], 0.005);
  assert.match(text(scale), /full width is 0\.5% of a point's attention\. The cells under each are its 32 heads, the darkest at 5\.80%\./);
  const bar = renderedNodes(shares[0], (node) => typeof node.props?.style?.width === "string")[0];
  near(Number.parseFloat(bar.props.style.width), (0.000709072614 / 0.005) * 100, 1e-6);
  assert.deepEqual(renderedNodes(tree, (node) => node.props?.["data-attention-check"] !== undefined).map((node) => node.props["data-attention-check"]), ["browser", "browser"], "both mass tensors re-hashed here");

  /* Choosing the other span re-marks every point and lights its piece. */
  const radios = renderedNodes(tree, (node) => node.type === "button" && node.props.role === "radio");
  assert.deepEqual(radios.map((node) => text(node).trim()), ["“sphere”", "“light”"]);
  await clickRendered(radios[1]);
  const after = draw();
  assert.equal(text(renderedNodes(stageNode(after, "stage1"), (node) => node.props?.["data-attention-point"] === 0)[0]).trim(), "1 · 0.12%");
  assert.equal(text(renderedNodes(stageNode(after, "stage2"), (node) => node.props?.["data-attention-point"] === 64)[0]).trim(), "2 · 0.028%");
  assert.match(renderedNodes(after, (node) => node.props?.["data-attention-piece"] === 17)[0].props.className, /bg-accent\/20/);
  assert.deepEqual(requests.length, 3, "choosing a span reads nothing new");
});

// ---------------------------------------------------------------- 3. other takes, and an attention take with nothing recorded

test("a take on another lane gets one honest line and how to capture one, and asks nothing", async (t) => {
  const other = { ...BENCH, packageId: "ltx25-lab-prism-i2v-two-stage" };
  const { requests, tree } = await mount(t, { ...PROPS, bench: other });
  const [section] = renderedNodes(tree, (node) => node.props?.["data-attention-section"] !== undefined);
  assert.equal(section.props["data-attention-section"], "not-an-attention-take");
  const words = text(tree);
  assert.match(words, /This take recorded no attention: it was made on ltx25-lab-prism-i2v-two-stage ?, which is not an attention lane/);
  assert.match(words, /To capture one: Text → Video, lane "Sparse attention research v4"; choose the words and up to eight points a stage before you render\./);
  assert.deepEqual(requests, []);
});

test("an attention take whose receipt recorded nothing says so and reads no capture", async (t) => {
  const { requests, tree } = await mount(t, PROPS, { answer: { ...ANSWER, observations: [], availability: "not-recorded" } });
  assert.equal(renderedNodes(tree, (node) => node.props?.["data-attention-not-recorded"] !== undefined).length, 1);
  assert.match(text(tree), /its receipt holds no recorded attention observation, so there is nothing to draw/);
  assert.deepEqual(requests.map((request) => request.url), [`/api/lab/runs/${RUN}/prism/attention`]);
});

// ---------------------------------------------------------------- 4. refusals, in words, with no value shown

test("a pruned capture, a different file, a mass that does not re-hash and another stage's header are refused in words", async (t) => {
  const pruned = await mount(t, PROPS, {
    tap: (stage) => (stage === "stage1"
      ? { status: 410, error: `${CAPTURES.stage1.path} is unavailable. cockpit-taps prunes the oldest tap folders past its budget (34359738368 bytes); its recorded hash stays in the receipt.` }
      : served(stage)),
  });
  const refusal = renderedNodes(stageNode(pruned.tree, "stage1"), (node) => node.props?.["data-attention-capture-refused"] !== undefined)[0];
  assert.match(text(refusal), /The capture's values cannot be shown: .*is unavailable\. cockpit-taps prunes the oldest tap folders/);
  assert.equal(renderedNodes(stageNode(pruned.tree, "stage1"), (node) => node.props?.["data-attention-share"] !== undefined).length, 0, "no value under a refusal");
  assert.equal(text(renderedNodes(stageNode(pruned.tree, "stage1"), (node) => node.props?.["data-attention-point"] === 0)[0]).trim(), "1", "the point is placed, with no share");
  assert.equal(renderedNodes(stageNode(pruned.tree, "stage2"), (node) => node.props?.["data-attention-share"] !== undefined).length, 4, "the other stage still reads");

  const other = await mount(t, PROPS, { tap: (stage) => ({ ...served(stage), sha256: "0".repeat(64) }) });
  assert.match(text(stageNode(other.tree, "stage1")), /did not serve the recorded capture file/);
  assert.equal(renderedNodes(other.tree, (node) => node.props?.["data-attention-share"] !== undefined).length, 0);

  const tampered = await mount(t, PROPS, { tap: (stage) => ({ ...served(stage), bytes: captureBytes(stage, (bytes, at) => { bytes[at + 3] ^= 1; }) }) });
  assert.match(text(stageNode(tampered.tree, "stage1")), /do not re-hash to the recorded massSha256/);
  assert.equal(renderedNodes(tampered.tree, (node) => node.props?.["data-attention-share"] !== undefined).length, 0);

  const answer = view.readAttentionAnswer(ANSWER, RUN);
  const mapping = answer.stages[0].witness.mapping;
  assert.throws(() => view.readAttentionMass(captureBytes("stage2"), answer.stages[0].witness.capture, "stage1", mapping), /names another stage, stream or pack/);
  const glass = { text: "glass", startUtf16: 30, endUtf16: 35, columns: [6] };
  assert.throws(() => view.readAttentionMass(captureBytes("stage1"), answer.stages[0].witness.capture, "stage1", { ...mapping, groups: [...mapping.groups, glass] }), /is not float64 \[1, 32, 3, 5\] as recorded/);
  assert.throws(() => view.readAttentionAnswer({ ...ANSWER, runId: "11111111-2222-4333-8444-555555555555" }, RUN), /not this take's/);
});

// ---------------------------------------------------------------- 5. the tab hands every take to the section

test("the tab hands every opened take to the section, with its bench, pixel meta and atlas", async (t) => {
  const flight = {
    runId: RUN, runStatus: "succeeded", record: "none", source: "none", label: "no timeline recorded", provenance: "nothing recorded",
    expiresAt: null, clock: "cockpit", t0: null, events: 0, capped: false, projection: projectLabFlightSpans([]), receiptWindow: null, check: null,
    coverage: { checked: false, basis: "no graph", expected: 0, accounted: 0, missing: [] }, gaps: [],
  };
  const requests = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, method: (init.method ?? "GET").toUpperCase() });
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("/api/lab/runs?")) return json({ runs: [] });
    if (url.endsWith("/bench")) return json(BENCH);
    if (url.endsWith("/flight")) return json(flight);
    if (url.includes("/pixels?kind=meta")) return json(META);
    if (url.includes("/pixels?kind=lattice")) return new Response(new Uint8Array(10 * 14 * 24 * 3), { status: 200, headers: { "x-lattice-dims": "10,14,24,3" } });
    if (url.endsWith("/prism")) return json({ error: "That Lab Run's receipt holds no Prism taps." }, 404);
    return json({ error: "not in this fixture" }, 404);
  };
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/rnd/lab/viz/visualize-tab"] });
  t.after(() => runtime.dispose());
  const { LabVisualizeTab } = await runtime.load("@/components/rnd/lab/viz/visualize-tab");
  const props = { initialRunId: RUN, initialMoment: { regime: "make", seconds: 1 } };
  for (let round = 0; round < 4; round += 1) {
    runtime.render(LabVisualizeTab, props);
    await runtime.flushEffects();
  }
  const tree = runtime.render(LabVisualizeTab, props);
  const sections = renderedNodes(tree, (node) => node.type === "opaque-component" && node.props.component === "@/components/rnd/lab/viz/attention-panel:LabAttentionSection");
  assert.equal(sections.length, 1, "one attention section for the open take");
  assert.equal(sections[0].props.runId, RUN);
  assert.equal(sections[0].props.bench.packageId, "ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045");
  assert.deepEqual(sections[0].props.meta.atlas, META.atlas);
  assert.equal(sections[0].props.atlasUrl, ATLAS);
  assert.deepEqual([...new Set(requests.map((request) => request.method))], ["GET"]);
});

// ---------------------------------------------------------------- 7. the derived rest holds only where its arithmetic does

test("the rest is derived only where the spans share no column; spans that overlap are said, not summed twice", async (t) => {
  const answer = view.readAttentionAnswer(ANSWER, RUN);
  const capture = answer.stages[0].witness.capture;
  const mapping = answer.stages[0].witness.mapping;
  assert.equal(view.attentionRestUnderivable(mapping), null, "the live take's spans sit on two columns: the rest holds");

  /* "glass sphere" and "sphere" both hold column 7 (the selection refuses only an identical span), */
  const overlapping = { ...mapping, groups: [mapping.groups[0], GLASS_SPHERE] };
  assert.match(view.attentionRestUnderivable(overlapping), /“sphere” and “glass sphere” share column 7, so their recorded shares count it twice/);
  const read = view.readAttentionMass(captureBytes("stage1"), capture, "stage1", overlapping);
  assert.equal(read.rest.derived, false);
  assert.ok(read.points.every((point) => point.otherPromptRows === null && !point.masked), "no rest is drawn from a double count, and nothing is called masked");
  near(read.points[0].spans[0].mean, 0.000709072614, 1e-12);
  /* and so do two spans inside one piece: "accept" and "ance" are both column 2, "acceptance". */
  const inOnePiece = { ...mapping, groups: [{ text: "accept", startUtf16: 2, endUtf16: 8, columns: [2] }, { text: "ance", startUtf16: 8, endUtf16: 12, columns: [2] }] };
  assert.match(view.attentionRestUnderivable(inOnePiece), /share column 2/);
  /* A mapping whose rows are not BOS, the pieces and the registers once each is not derived either. */
  assert.match(view.attentionRestUnderivable({ ...mapping, registerColumns: mapping.registerColumns.slice(1) }), /not each of the 1024 text rows exactly once/);
  assert.match(view.attentionRestUnderivable({ ...mapping, groups: [{ ...mapping.groups[0], columns: [23] }] }), /names column 23, which is not one of the prompt's pieces/);

  /* Disjoint groups over every key cannot add past 1: a record that does is refused, not clamped to a rest of 0. */
  const overfull = captureBytes("stage1", (bytes, at) => {
    const values = new DataView(bytes.buffer, bytes.byteOffset + at);
    for (let head = 0; head < 32; head += 1) values.setFloat64(((head * 3 + 0) * 4 + 3) * 8, 0.9999, true);
  });
  assert.throws(() => view.readAttentionMass(overfull, capture, "stage1", mapping), /point 1's recorded shares add to 1\.0\d+, more than all of its attention/);

  /* On the panel: the rest is said to be not derived, with its reason, and no bar claims to be 100%. */
  const { tree } = await mount(t, PROPS, { answer: answerWithMapping((m) => { m.groups = [m.groups[0], GLASS_SPHERE]; }) });
  const rests = renderedNodes(tree, (node) => node.props?.["data-attention-rest"] !== undefined);
  assert.equal(rests.length, 5, "three points in stage 1 and two in stage 2");
  assert.ok(rests.every((node) => node.props["data-attention-rest"] === "not-derived"));
  assert.match(text(rests[0]), /other prompt rows not derived: the chosen spans “sphere” and “glass sphere” share column 7/);
  assert.doesNotMatch(text(tree), /the whole bar is 100%|\(derived: 1 minus the recorded shares\)/);
});

// ---------------------------------------------------------------- 8. a long take's frames

test("a take past 256 frames shows each latent frame's own tile: the atlas counts tiles, not frames", async () => {
  const { labAtlasLayout, labPixelsGeometry } = await import("@/lib/lab/viz/pixels");
  /* A 20-second take at 24 fps, 768 x 448: the pixels route tiles every second frame (lib/lab/viz/pixels-server.ts). */
  const frames = 481, geometry = labPixelsGeometry(768, 448), layout = labAtlasLayout(frames, geometry.decodeWidth, geometry.decodeHeight);
  assert.equal(layout.stride, 2);
  const atlas = {
    tileWidth: layout.tileWidth, tileHeight: layout.tileHeight, columns: layout.columns, rows: layout.rows,
    frames: Math.min(layout.tiles, Math.ceil(frames / layout.stride)), stride: layout.stride, quality: 85, width: layout.width, height: layout.height,
  };
  assert.equal(atlas.frames, 241, "the route's atlas.frames is its tile count");
  const last = view.attentionLatentFrames(60, frames);
  assert.deepEqual(last, { first: 473, last: 480, shown: 476 });
  assert.equal(view.attentionAtlasTile(atlas, last.shown).tileFrame, 476, "latent frame 60 is drawn from its own video frame 476");
  assert.equal(view.attentionAtlasTile(atlas, view.attentionLatentFrames(50, frames).shown).tileFrame, 396);
  assert.equal(view.attentionAtlasTile(atlas, 480).tileFrame, 480);
  assert.equal(view.attentionAtlasTile(atlas, 9999).tileFrame, 480, "past the end, the last tile");
});

// ---------------------------------------------------------------- 9. every other guard that stands between the bytes and a value

test("each remaining check refuses in words: length, pack, stream, dtype, recorded shape, range, the Run, a stage twice, a span's words", async () => {
  const answer = view.readAttentionAnswer(ANSWER, RUN);
  const capture = answer.stages[0].witness.capture;
  const mapping = answer.stages[0].witness.mapping;
  const sha = CAPTURES.stage1.sha256;

  /* The served file must be the recorded length even when the reader names the recorded SHA-256. */
  const longer = new Uint8Array(CAPTURES.stage1.bytes + 1);
  longer.set(captureBytes("stage1"));
  await assert.rejects(() => view.verifyAttentionCapture(longer, sha, capture, "stage1", mapping), /the capture file served is 16840545 bytes; the receipt records 16840544/);

  /* The header must name this stage's stream and pack, and the mass as float64 of the recorded shape. */
  const pack = capture.packSha256;
  const otherPack = `${pack[0] === "0" ? "1" : "0"}${pack.slice(1)}`;
  assert.throws(() => view.readAttentionMass(captureBytesWithHeader("stage1", `"pack":"${pack}"`, `"pack":"${otherPack}"`), capture, "stage1", mapping), /names another stage, stream or pack/);
  assert.throws(() => view.readAttentionMass(captureBytesWithHeader("stage1", '"stream":"picture-text-v1"', '"stream":"picture-text-v2"'), capture, "stage1", mapping), /names another stage, stream or pack/);
  assert.throws(() => view.readAttentionMass(captureBytesWithHeader("stage1", '"selected_mass":{"dtype":"F64"', '"selected_mass":{"dtype":"F32"'), capture, "stage1", mapping), /is not float64 \[1, 32, 3, 4\] as recorded/);
  assert.throws(() => view.readAttentionMass(captureBytes("stage1"), { ...capture, actual: { ...capture.actual, massShape: [1, 32, 3, 5] } }, "stage1", mapping), /is not float64 \[1, 32, 3, 4\] as recorded/);

  /* Every recorded share is a share. */
  const outside = captureBytes("stage1", (bytes, at) => { new DataView(bytes.buffer, bytes.byteOffset + at).setFloat64(0, 1.5, true); });
  assert.throws(() => view.readAttentionMass(outside, capture, "stage1", mapping), /a recorded share is outside 0 to 1/);

  /* The answer: each observation this Run's, each stage once, each span the prompt's own words at its offsets. */
  const otherRun = structuredClone(ANSWER);
  otherRun.observations[1].authority.runId = "11111111-2222-4333-8444-555555555555";
  assert.throws(() => view.readAttentionAnswer(otherRun, RUN), /an observation lacks its stage, Run or package/);
  const twice = structuredClone(ANSWER);
  twice.observations[1] = structuredClone(twice.observations[0]);
  assert.throws(() => view.readAttentionAnswer(twice, RUN), /holds a stage twice/);
  assert.throws(() => view.readAttentionAnswer(answerWithMapping((m) => { m.groups[0].text = "spheres"; }), RUN), /a chosen span's words differ from the prompt at its offsets/);
});

test("without Web Crypto the values rest on the tap reader's re-hash, and the result says so", async () => {
  const answer = view.readAttentionAnswer(ANSWER, RUN);
  const capture = answer.stages[0].witness.capture;
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true, writable: true });
  try {
    const read = await view.verifyAttentionCapture(captureBytes("stage1"), CAPTURES.stage1.sha256, capture, "stage1", answer.stages[0].witness.mapping);
    assert.equal(read.check, "server");
    near(read.points[0].spans[0].mean, 0.000709072614, 1e-12);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "crypto", descriptor);
    else delete globalThis.crypto;
  }
  assert.ok(globalThis.crypto?.subtle, "Web Crypto restored");
});

// ---------------------------------------------------------------- 6. the browser build

test("the section and its reading compile for the browser without the receipt readers or node:crypto", async (t) => {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const require = createRequire(import.meta.url);
  const { webpack } = require("next/dist/compiled/webpack/webpack");
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "lab-attention-view-"));
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  const root = process.cwd(), loader = path.join(scratch, "typescript.cjs"), entry = path.join(scratch, "entry.js");
  await fs.writeFile(loader, `const ts=require(${JSON.stringify(require.resolve("typescript"))});module.exports=source=>ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}}).outputText;`);
  await fs.writeFile(entry, `export {LabAttentionSection} from ${JSON.stringify(path.join(root, "components/rnd/lab/viz/attention-panel.tsx"))};
  export {readAttentionAnswer,readAttentionMass,verifyAttentionCapture} from ${JSON.stringify(path.join(root, "lib/lab/viz/attention-view.ts"))};`);
  const compiler = webpack({
    mode: "development", context: root, target: "web", devtool: false, entry,
    output: { path: scratch, filename: "browser.cjs", library: { type: "commonjs2" } },
    resolve: { extensions: [".ts", ".tsx", ".mjs", ".js", ".json"], alias: { "@": root } },
    module: { rules: [{ test: /\.tsx?$/, use: loader }] },
  });
  const stats = await new Promise((resolve, reject) => compiler.run((error, value) => (error ? reject(error) : resolve(value)))).finally(() => new Promise((resolve) => compiler.close(resolve)));
  assert.equal(stats.hasErrors(), false, stats.toString({ all: false, errors: true }));
  const modules = stats.toJson({ all: false, modules: true }).modules.map((module) => module.name).join("\n");
  assert.doesNotMatch(modules, /node:crypto|template-parity|lab-prism-attention-server|lab-prism-taps-server|receipts\/prism-attention|server-only/);
});
