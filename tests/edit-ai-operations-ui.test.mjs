/**
 * THE AI OPERATIONS' POPOVERS ON THE MOUNTED EDITOR (P7). Every gesture opens a popover that writes nothing until its one
 * labelled press; each press sends its exact requests, in order, to the owners that already exist, and nothing else:
 *
 *   - the bridge knob on a cut: refused across a scene boundary, "will cut or dissolve" between separately drawn
 *     pictures (no bridge press; the landing-still path previews, accepts and draws through the still direction's own
 *     route), and continuous onto a landing whose still is an edit of the opening (lane PATCH, then `shots/render-all`);
 *   - slow motion, a clip effect (Upscale ×2 states its ceiling before the press), a new take, the cut at quality;
 *   - a refused admission puts back the settings the press wrote;
 *   - Range Retake is listed with no press anywhere; the new-take popover mounts "Make this shot longer" on the shot.
 * HTTP is intercepted: no Shot, Run or GPU is touched.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { changeProjectEditor, currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { planEditSequence } from "@/lib/projects/edit-sequence";

const HASH = "a".repeat(64), ZERO = "2026-11-18T00:00:00.000Z";
const words = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const source = (n) => ({ id: `src${n}`, label: `Shot ${n} take`, kind: "video", shotId: `s${n}`, hasAudio: true, ref: ref(`c${n}.mp4`, "video"), clipRunId: `run-${n}`,
  sha256: HASH, byteLength: 100, frameCount: 96, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind) => ({ id, kind, label: id.toUpperCase(), order: 0, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame, linkedId) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 96, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1, linkedId });

function shotsFor(patch = {}) {
  const shot = (n, fields = {}) => ({ ...mkShot({ id: `s${n}`, index: n, label: ["Opening", "Landing", "Elsewhere", "Next scene"][n - 1], sceneNumber: n === 4 ? 2 : 1,
    keyframe: ref(`k${n}.png`, "kf"), clip: ref(`c${n}.mp4`, "video"), clipRunId: `run-${n}`, status: "completed", stage: "done", castMemberIds: ["bw"], durationSeconds: 4,
    prompt: n === 1 ? "She lifts the lamp from the console." : `Shot ${n} words.` }), keyframeRunId: `kr${n}`, ...fields, ...(patch[`s${n}`] ?? {}) });
  return [shot(1), shot(2, { keyframeOpening: { keyframeRunId: "kr2", shotId: "s1", runId: "kr1", keyframe: ref("k1.png", "kf") } }), shot(3), shot(4)];
}

async function fixture(context, { patch, answer, effects = ["deblur", "pixel-upscaler-x2"], candidates = [], trim = {} } = {}) {
  const project = { ...mkProject(shotsFor(patch)), id: "aiops" };
  const sequence = { version: 1, id: "cut", name: "The cut", fps: 24, width: 1920, height: 1080, sources: [1, 2, 3, 4].map(source), tracks: [track("v1", "video"), track("a1", "audio")],
    instances: [1, 2, 3, 4].flatMap((n) => [clip(`i${n}`, `src${n}`, "v1", (n - 1) * 96, `g${n}`), clip(`i${n}-snd`, `src${n}`, "a1", (n - 1) * 96, `g${n}`)])
      .map((row) => ({ ...row, ...(trim[row.id.replace("-snd", "")] ?? {}) })) };
  const state = { project, client: null, requests: [] };
  state.editor = changeProjectEditor(undefined, { action: "create", sequence }, { id: "entry-1", requestId: "start", payloadSha256: HASH, createdAt: ZERO });
  state.project = { ...state.project, editor: state.editor };
  state.client = state.project;
  const reading = () => { const value = currentEditSequence(state.editor); return { editor: state.editor, sequence: value, plan: planEditSequence(value), expected: `rev-${state.editor.revision}`, sources: [] }; };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const call = { url: String(url), method: options.method ?? "GET", body: options.body ? JSON.parse(options.body) : null };
    state.requests.push(call);
    if (call.method === "GET") {
      if (call.url.endsWith("/edit-sequence")) return Response.json(reading());
      if (call.url === "/api/system") return Response.json({ platform: { profileId: "dgx-spark" } });
      if (call.url.endsWith("/storyboard-board")) return Response.json({ board: null, handEditedPanelIds: [] });
      if (call.url.startsWith("/api/telemetry")) return Response.json({ renders: [] });
      if (call.url === "/api/clip-effects") return Response.json({ effects });
      if (call.url.endsWith("/clip-effects")) return Response.json({ effects, scene: "", hasClip: true, candidates, running: false });
    }
    if (answer) { const answered = await answer(call, state); if (answered) return answered; }
    /* The cut's own route, through the real immutable history owner: a free edit is one commands request. */
    if (call.method === "POST" && call.url.endsWith("/edit-sequence") && call.body.action === "commands") {
      state.editor = changeProjectEditor(state.editor, { action: "commands", commands: call.body.commands, label: call.body.label }, { id: `entry-${state.editor.revision + 1}`, requestId: call.body.requestId, payloadSha256: HASH, createdAt: ZERO });
      state.project = { ...state.project, editor: state.editor };
      return Response.json({ ...reading(), project: state.project });
    }
    if (call.method === "PATCH") return Response.json({ shot: state.project.shots.find((shot) => call.url.endsWith(`/shots/${shot.id}`)), project: state.project });
    if (call.method === "POST" && call.url.endsWith("/shots/render-all")) return Response.json({ phase: call.body.phase, admitted: call.body.shotIds.map((shotId) => ({ shotId, label: shotId, runId: `run-new-${shotId}` })), refused: [], project: state.project });
    throw new Error(`no request expected: ${call.method} ${call.url}`);
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/editor/edit-sequence-editor", "@/components/editor/edit-sequence-inspector",
    "@/components/editor/edit-sequence-timeline", "@/components/editor/edit-sequence-updates", "@/components/editor/edit-ai-operations", "@/components/production/render-cost-chip"] });
  context.after(() => runtime.dispose());
  const { EditSequenceEditor } = await runtime.load("@/components/editor/edit-sequence-editor");
  const draw = () => runtime.render(EditSequenceEditor, { project: state.client, keyboard: false, onProjectUpdated: (value) => { state.client = value; } });
  const settle = async () => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); } return draw(); };
  const select = async (id) => { renderedNodes(draw(), (node) => node.props["data-editor-instance"] === id)[0].props.onKeyDown({ key: "Enter", preventDefault() {} }); return settle(); };
  const press = async (label) => { const node = renderedNodes(draw(), (row) => row.type === "button" && words(row).startsWith(label)); assert.equal(node.length, 1, `one button starting ${JSON.stringify(label)}, saw ${node.length}`); await clickRendered(node[0]); return settle(); };
  const knob = async (id) => { await renderedNodes(draw(), (node) => node.props["data-bridge-cut"] === id)[0].props.onClick(); return settle(); };
  const dialog = () => renderedNodes(draw(), (node) => node.props.role === "dialog" && node.props["data-aiop"])[0];
  const writes = () => state.requests.filter((call) => call.method !== "GET").map(({ method, url, body }) => ({ method, url, body }));
  await settle();
  return { state, draw, settle, select, press, knob, dialog, writes };
}
const buttonsIn = (node) => renderedNodes(node, (row) => row.type === "button").map(words);

test("the bridge knob refuses continuity across a scene boundary: the reason, no press, nothing sent", async (context) => {
  const f = await fixture(context);
  await f.knob("i3");
  const popover = f.dialog();
  assert.equal(popover.props["data-aiop"], "bridge");
  assert.match(words(popover), /A bridge works within one scene\. 03 is in Scene 1 and 04 in Scene 2: a scene boundary is a hard cut and is never bridged/);
  assert.ok(!buttonsIn(popover).some((label) => /^Make /.test(label)), "no bridge press");
  assert.deepEqual(f.writes(), []);
});

test("between separately drawn pictures the bridge says it will cut or dissolve; the landing-still path previews, then accepts and draws exactly", async (context) => {
  const text = "The lamp on the console is now lit. The console and the chair stay exactly as they are.";
  const f = await fixture(context, { answer: async (call, state) => {
    /* The still direction's own read answers the source proof and the landing it offers. */
    if (call.url.endsWith("/shots/s3/still-direction") && call.method === "GET") return Response.json({ expected: "e".repeat(64), options: { landing: { shotId: "s2", runId: "kr2", ref: ref("k2.png", "kf"), label: "Landing" } } });
    if (call.url.endsWith("/shots/s3/still-direction") && call.method === "POST") return Response.json({ preview: { expected: "e".repeat(64), previewSha256: "f".repeat(64), draft: call.body.draft, engine: "qwen-image-edit",
      direction: { exactInstruction: call.body.draft.exactInstruction, inputs: [{ role: "composition", origin: { kind: "landing", shotId: "s2", runId: "kr2" }, ref: ref("k2.png", "kf"), sha256: HASH, byteLength: 1 }] } } });
    if (call.url.endsWith("/shots/s3/still-direction") && call.method === "PUT") return Response.json({ project: state.project, shot: state.project.shots[2], accepted: {} });
    return null;
  } });
  await f.knob("i2");
  let popover = f.dialog();
  assert.equal(renderedNodes(popover, (node) => node.props["data-aiop-continuity"])[0].props["data-aiop-continuity"], "cut-or-dissolve");
  assert.match(words(popover), /Will cut or dissolve/);
  assert.match(words(popover), /03's still was drawn separately from 02's/);
  assert.ok(!buttonsIn(popover).some((label) => /^Make a bridge/.test(label)), "no bridge press where it would cut or dissolve");
  assert.match(words(popover), /No dissolve fits here: 03 has no footage before its In/);
  assert.deepEqual(f.writes(), [], "opening it writes nothing");
  await f.press("Write the change…");
  const box = renderedNodes(f.draw(), (node) => node.props["aria-label"] === "Landing still instruction")[0];
  box.props.onChange({ target: { value: text } });
  await f.settle();
  await f.press("Preview the exact instruction");
  popover = f.dialog();
  const preview = renderedNodes(popover, (node) => node.props["data-aiop-landing-preview"] !== undefined)[0];
  assert.match(words(preview), new RegExp(text.replace(/\./g, "\\.")), "the exact words are shown before the press");
  assert.match(words(preview), /GPU · 1 still/);
  await f.press("Accept and draw 03's still");
  assert.deepEqual(f.writes(), [
    { method: "POST", url: "/api/projects/aiops/shots/s3/still-direction", body: { expected: "e".repeat(64), draft: { version: 1, composition: { source: "landing", text }, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: text } } },
    { method: "PUT", url: "/api/projects/aiops/shots/s3/still-direction", body: { expected: "e".repeat(64), draft: { version: 1, composition: { source: "landing", text }, identities: [], subjectText: "", treatment: { mode: "custom", text: "" }, exactInstruction: text }, previewSha256: "f".repeat(64) } },
    { method: "POST", url: "/api/projects/aiops/shots/render-all", body: { phase: "keyframes", shotIds: ["s3"] } },
  ]);
});

test("onto a landing whose still is an edit of the opening, the bridge is continuous: its words, its cost, one lane PATCH and the shot's admission", async (context) => {
  const f = await fixture(context);
  await f.knob("i1");
  const popover = f.dialog();
  assert.match(words(popover), /Continuous · an edit of the opening/);
  assert.match(words(popover), /She lifts the lamp from the console\./);
  assert.match(words(popover), /GPU · 1 clip · 4\.0 s · time not measured on this machine yet/);
  assert.match(words(popover), /This press sets its lane to the bridge lane first; it stays set/);
  assert.deepEqual(f.writes(), []);
  await f.press("Make a bridge take of 01 · lands on 02");
  assert.deepEqual(f.writes(), [
    { method: "PATCH", url: "/api/projects/aiops/shots/s1", body: { ltxPackageId: "ltx25-i2v-bridge" } },
    { method: "POST", url: "/api/projects/aiops/shots/render-all", body: { phase: "clips", shotIds: ["s1"] } },
  ]);
  assert.match(words(f.dialog()), /Queued\. 01's new take lands on top of its stack/);
});

test("a refused admission puts back the lane the press set, and says the owner's reason", async (context) => {
  const f = await fixture(context, { answer: (call, state) => call.url.endsWith("/shots/render-all")
    ? Response.json({ phase: "clips", admitted: [], refused: [{ shotId: "s1", label: "Opening", reason: "The guardian is holding the card." }], project: state.project }) : null });
  await f.knob("i1");
  await f.press("Make a bridge take of 01");
  assert.deepEqual(f.writes(), [
    { method: "PATCH", url: "/api/projects/aiops/shots/s1", body: { ltxPackageId: "ltx25-i2v-bridge" } },
    { method: "POST", url: "/api/projects/aiops/shots/render-all", body: { phase: "clips", shotIds: ["s1"] } },
    { method: "PATCH", url: "/api/projects/aiops/shots/s1", body: { ltxPackageId: null } },
  ]);
  assert.match(words(f.dialog()), /Not queued: Opening: The guardian is holding the card\. Their settings are back to what they were\./);
});

test("slow motion, a new take and a longer take each send their exact requests from the clip's inspector", async (context) => {
  const f = await fixture(context);
  await f.select("i1");
  await f.press("Smooth slow motion…");
  assert.match(words(f.dialog()), /speed 0\.2 \(the lane's own value\)/);
  await f.press("Make a slow-motion take of 01");
  assert.deepEqual(f.writes(), [
    { method: "PATCH", url: "/api/projects/aiops/shots/s1", body: { ltxPackageId: "ltx25-i2v-speed" } },
    { method: "POST", url: "/api/projects/aiops/shots/render-all", body: { phase: "clips", shotIds: ["s1"] } },
  ]);
  f.state.requests.length = 0;
  await f.press("New take…");
  const label = buttonsIn(f.dialog()).find((row) => row.startsWith("New take of 01 · seed "));
  const seed = Number(label.split("seed ")[1]);
  assert.ok(Number.isSafeInteger(seed), "the new seed is said before the press");
  await f.press("New take of 01 · seed");
  assert.deepEqual(f.writes(), [
    { method: "PATCH", url: "/api/projects/aiops/shots/s1", body: { motionSeed: seed } },
    { method: "POST", url: "/api/projects/aiops/shots/render-all", body: { phase: "clips", shotIds: ["s1"] } },
  ]);
  /* The whole shot again, longer, up to the model's 20 s (§8dw). */
  f.state.requests.length = 0;
  assert.match(words(f.dialog()), /up to 20 s, the longest take LTX 2\.5 makes/);
  await f.press("New 6.0 s take of 01");
  assert.deepEqual(f.writes(), [
    { method: "PATCH", url: "/api/projects/aiops/shots/s1", body: { motionSeed: seed, durationSeconds: 6 } },
    { method: "POST", url: "/api/projects/aiops/shots/render-all", body: { phase: "clips", shotIds: ["s1"] } },
  ]);
});

test("Upscale ×2 says its ceiling before the press, and the effect's press sends the artist's exact instruction", async (context) => {
  const f = await fixture(context, { answer: (call) => call.method === "POST" && call.url.endsWith("/shots/s1/clip-effects")
    ? Response.json({ effects: ["deblur", "pixel-upscaler-x2"], scene: "", hasClip: true, candidates: [], running: true }, { status: 202 }) : null });
  await f.select("i1");
  await f.press("Effects…");
  const choose = renderedNodes(f.draw(), (node) => node.props["aria-label"] === "Clip effect for this take")[0];
  choose.props.onChange({ target: { value: "pixel-upscaler-x2" } });
  const popover = await f.settle().then(() => f.dialog());
  assert.match(words(popover), /Upscale ×2 tops out at a 1088 short side/);
  assert.match(words(popover), /GPU · 1 clip · 4\.0 s · time not measured on this machine yet/);
  assert.deepEqual(f.writes(), []);
  await f.press("Run Upscale x2 on 01's take");
  assert.deepEqual(f.writes(), [{ method: "POST", url: "/api/projects/aiops/shots/s1/clip-effects",
    body: { effectId: "pixel-upscaler-x2", instruction: "She lifts the lamp from the console.", seed: 1, shortSide: 1088, loraStrength: 1 } }]);
});

test("Render at quality shows the whole budget and renders only the picks below master size, in one admission", async (context) => {
  const f = await fixture(context, { patch: { s2: { ltxRenderBudgetId: "native" }, s4: { ltxRenderBudgetId: "native" } } });
  await f.press("Render at quality ▸");
  const popover = f.dialog();
  assert.deepEqual(renderedNodes(popover, (node) => node.props["data-aiop-pick"]).map((node) => node.props["data-aiop-pick"]), ["master", "offered", "master", "offered"]);
  assert.match(words(popover), /8\.0 s of picture in all/);
  assert.match(words(popover), /GPU · 2 clips · time not measured on this machine yet/);
  await f.press("Render 2 picks at master size");
  assert.deepEqual(f.writes(), [
    { method: "PATCH", url: "/api/projects/aiops/shots/s2", body: { ltxRenderBudgetId: "upscaled-2x" } },
    { method: "PATCH", url: "/api/projects/aiops/shots/s4", body: { ltxRenderBudgetId: "upscaled-2x" } },
    { method: "POST", url: "/api/projects/aiops/shots/render-all", body: { phase: "clips", shotIds: ["s2", "s4"] } },
  ]);
});

test("Range Retake is listed as not in the product with no press anywhere, and the new-take popover offers Make this shot longer", async (context) => {
  const f = await fixture(context);
  const inspector = await f.select("i1");
  const listed = renderedNodes(inspector, (node) => node.props["data-ai-unavailable"]);
  assert.deepEqual(listed.map((node) => node.props["data-ai-unavailable"]), ["range-retake"]);
  assert.ok(listed.every((node) => buttonsIn(node).length === 0), "no button inside an unavailable row");
  await f.press("New take…");
  const rows = renderedNodes(f.dialog(), (node) => node.props["data-aiop-unavailable-op"]);
  assert.deepEqual(rows.map((node) => node.props["data-aiop-unavailable-op"]), ["range-retake"]);
  /* Extend is built: the popover mounts the shot's own "Make this shot longer" panel (its presses: tests/shot-extend-take-ui.test.mjs). */
  const longer = renderedNodes(f.dialog(), (node) => node.props.component === "@/components/shot-extend-take:ShotExtendTake");
  assert.deepEqual(longer.map((node) => [node.props.projectId, node.props.shot.id]), [["aiops", "s1"]]);
  assert.ok(rows.every((node) => buttonsIn(node).length === 0 && /not in the product/.test(words(node))));
  const all = buttonsIn(f.draw());
  assert.ok(!all.some((label) => /Range Retake|^Extend|first and last frame|video-to-video|V2V/i.test(label)), "no press for an operation that is not built");
  assert.deepEqual(f.writes(), []);
});

const commandsOf = (writes) => writes.filter((call) => call.url.endsWith("/edit-sequence")).map(({ body }) => ({ action: body.action, label: body.label, commands: body.commands }));

test("instead of a bridge that would dissolve anyway, the dissolve over the take's real handle is one free edit of the cut", async (context) => {
  const f = await fixture(context, { trim: { i3: { inFrame: 24 } } });
  await f.knob("i2");
  assert.match(words(f.dialog()), /A dissolve into 03 · no GPU/);
  await f.press("Dissolve 12 f into 03");
  assert.deepEqual(commandsOf(f.writes()), [{ action: "commands", label: "Dissolve 12 f",
    commands: [{ kind: "set-overlap", instanceId: "i3", frames: 12 }, { kind: "set-overlap", instanceId: "i3-snd", frames: 12 }] }]);
  assert.equal(f.writes().length, 1, "nothing but the cut's own edit");
});

test("holding the last frame is a free edit that moves what follows with its sound, in one request", async (context) => {
  const f = await fixture(context);
  await f.select("i2");
  await f.press("New take…");
  await f.press("Hold the last frame 1 s");
  assert.deepEqual(commandsOf(f.writes()), [{ action: "commands", label: "Hold the last frame", commands: [
    { kind: "move", instanceId: "i4", startFrame: 312 }, { kind: "move", instanceId: "i4-snd", startFrame: 312 },
    { kind: "move", instanceId: "i3", startFrame: 216 }, { kind: "move", instanceId: "i3-snd", startFrame: 216 },
    { kind: "update", instanceId: "i2", patch: { holdFrames: 24 } },
  ] }]);
  assert.equal(f.writes().length, 1);
});

test("a finished effect becomes the shot's take only when used, through its own candidate route", async (context) => {
  const candidate = { id: "cand-1", effectId: "deblur", effectLabel: "Deblur", instruction: "x", state: "completed", error: null, video: ref("deblur.mp4", "video"), sourceClip: ref("c1.mp4", "video"),
    inUse: false, fromCurrentClip: true, shortSide: 544, loraStrength: 1, createdAt: ZERO, windows: null };
  const f = await fixture(context, { candidates: [candidate], answer: (call, state) => call.method === "POST" && call.url.endsWith("/clip-effects/cand-1")
    ? Response.json({ effects: ["deblur"], scene: "", hasClip: true, candidates: [{ ...candidate, inUse: true }], running: false, shot: { ...state.project.shots[0], clip: ref("deblur.mp4", "video"), clipRunId: "run-deblur" } }) : null });
  await f.select("i1");
  await f.press("Effects…");
  assert.deepEqual(f.writes(), [], "listing the results writes nothing");
  await f.press("Use as 01’s take");
  assert.deepEqual(f.writes(), [{ method: "POST", url: "/api/projects/aiops/shots/s1/clip-effects/cand-1", body: { op: "use" } }]);
  assert.equal(f.state.client.shots[0].clipRunId, "run-deblur", "the editor holds the shot's new take; the cut offers it under Newer take");
  assert.match(words(f.dialog()), /Deblur is 01's take now\. The cut offers it under “Newer take”; nothing in the cut changed\./);
});
