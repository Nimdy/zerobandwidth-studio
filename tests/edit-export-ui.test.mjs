/**
 * EXPORT ▸ ON THE MOUNTED EDITOR (P8, spec §4.8 and §6.2): one panel lists the cut's five outputs, each with what it
 * writes and its time beside its press, read from the export route; opening it writes nothing. Each press sends exactly
 * its one request: a preview or an interchange names the history entry on screen, the archive names nothing, the master
 * is the sequence's own `export`, and a new aspect is one `aspect-version` the real history owner reframes. A refused
 * export says the server's words and writes nothing else. HTTP is intercepted: no project, take or GPU is touched.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { changeProjectEditor, currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { planEditSequence } from "@/lib/projects/edit-sequence";
import { editReframeSequence } from "@/lib/projects/edit-export";

const HASH = "a".repeat(64), ZERO = "2026-11-18T00:00:00.000Z", MB = 1024 * 1024;
const words = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const frozen = (id, run, shotId) => ({ id, label: `${shotId} · ${run}`, kind: "video", shotId, hasAudio: true, ref: ref(`${id}.mp4`), clipRunId: run, sha256: HASH, byteLength: 100,
  frameCount: 96, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order) => ({ id, kind, label: id.toUpperCase(), order, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
const MODULES = ["@/components/editor/edit-sequence-editor", "@/components/editor/edit-sequence-inspector", "@/components/editor/edit-sequence-timeline", "@/components/editor/edit-sequence-updates",
  "@/components/editor/edit-sequence-titles", "@/components/editor/edit-sequence-mixer", "@/components/editor/edit-sequence-beats", "@/components/editor/edit-sequence-popover", "@/components/export-panel"];

async function fixture(context, { refuse = null, master = null } = {}) {
  const project = { ...mkProject([mkShot({ id: "shot-one", index: 1, label: "The hum", clip: ref("one.mp4"), clipRunId: "run-one" })]), id: "p8-cut" };
  const state = { project, requests: [], nextId: 0 };
  const change = (value, requestId) => { state.editor = changeProjectEditor(state.editor, value, { id: `entry-${++state.nextId}`, requestId, payloadSha256: HASH, createdAt: ZERO }); state.project = { ...state.project, editor: state.editor }; };
  change({ action: "create", sequence: { version: 1, id: "cut", name: "The cut", fps: 24, width: 1920, height: 1080, sources: [frozen("take-one", "run-one", "shot-one")],
    tracks: [track("v1", "video", 0), track("v2", "video", 1), track("a1", "audio", 0)], instances: [clip("hum", "take-one", "v1", 0), clip("again", "take-one", "v1", 48)] } }, "start");
  state.client = state.project;
  const reading = () => { const sequence = currentEditSequence(state.editor); return { editor: state.editor, sequence, plan: planEditSequence(sequence), expected: `rev-${state.editor.revision}`, sources: [] }; };
  const exportsReading = () => ({ busy: null, master: master ? master(state) : null, exports: [{ version: 1, id: "11111111-1111-4111-8111-111111111111", kind: "preview", file: "the-cut-draft.mp4", sha256: HASH, byteLength: 3 * MB,
    createdAt: ZERO, seconds: 12.5, entryId: state.editor.cursor, sequenceSha256: HASH, sequenceName: "The cut", revision: state.editor.revision, summary: "960 × 540 · 4.00 s · draft · 1 of 1 picture from proxies" }],
    cut: { entryId: state.editor.cursor, revision: state.editor.revision, preview: { width: 960, height: 540, pictures: 1, proxiesReady: 0, estimate: "under half a minute" },
      master: { width: 1920, height: 1080, estimate: "under a minute" }, interchange: { files: 1, bytes: 40 * MB, estimate: "under half a minute" } } });
  const archive = { files: 37, bytes: 412 * MB, takes: 9, receipts: 12, planning: 14, leftOut: [{ name: "x/.env", why: "it looks like a secret or a key" }], estimate: "up to 2 minutes" };
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", address = String(url), body = options.body ? JSON.parse(options.body) : null;
    state.requests.push({ method, address, body });
    if (address.endsWith("/edit-sequence")) {
      if (method === "GET") return Response.json(reading());
      if (body.expected !== reading().expected) return Response.json({ error: "The sequence changed." }, { status: 409 });
      if (body.action === "aspect-version") {
        /* The real history owner, with the reframe the server makes. */
        change({ action: "aspect-version", sequence: editReframeSequence(currentEditSequence(state.editor), body.aspect), label: `Reframe to ${body.aspect}`, name: body.name, before: "The cut · 16:9" }, body.requestId);
      }
      return Response.json({ ...reading(), project: state.project });
    }
    if (address.endsWith("/edit-sequence/export") && method === "GET") return Response.json(exportsReading());
    if (address.endsWith("/edit-sequence/export?archive=plan")) return Response.json(archive);
    if (address.endsWith("/edit-sequence/export") && method === "POST") {
      if (refuse) return Response.json({ error: refuse }, { status: 409 });
      return Response.json({ record: { ...exportsReading().exports[0], kind: body.kind, id: "22222222-2222-4222-8222-222222222222" } });
    }
    return new Response(null, { status: 503 });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: MODULES });
  context.after(() => runtime.dispose());
  const { EditSequenceEditor } = await runtime.load("@/components/editor/edit-sequence-editor");
  const draw = () => runtime.render(EditSequenceEditor, { project: state.client, keyboard: false, onProjectUpdated: (value) => { state.client = value; } });
  const settle = async () => { for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setTimeout(resolve, 0)); } return draw(); };
  const panel = () => renderedNodes(draw(), (node) => node.props.id === "edit-export")[0];
  const open = async () => { const node = renderedNodes(draw(), (row) => row.type === "button" && row.props["aria-controls"] === "edit-export")[0]; assert.ok(node, "Export ▸"); await clickRendered(node); return settle(); };
  const press = async (label) => {
    const found = renderedNodes(panel(), (row) => row.type === "button" && words(row).startsWith(label));
    assert.equal(found.length, 1, `one button starting ${JSON.stringify(label)}, saw ${found.length}`);
    await clickRendered(found[0]); return settle();
  };
  const field = (label, value) => { const node = renderedNodes(panel(), (row) => row.props["aria-label"] === label)[0]; assert.ok(node, label); node.props.onChange({ target: { value } }); };
  const writes = () => state.requests.filter((row) => row.method !== "GET").map(({ method, address, body }) => ({ method, address, body }));
  await settle();
  return { state, draw, settle, panel, open, press, field, writes, archive };
}

test("Export ▸ lists the five outputs with what each writes and its time, and opening it writes nothing", async (context) => {
  const f = await fixture(context);
  assert.equal(renderedNodes(f.draw(), (node) => node.type === "button" && words(node) === "Export this sequence version").length, 0, "the master press lives in the panel now");
  await f.open();
  const rows = renderedNodes(f.panel(), (node) => node.props["data-export-row"] !== undefined);
  assert.deepEqual(rows.map((row) => row.props["data-export-row"]), ["preview", "master", "interchange", "aspect", "archive"]);
  /* Each row's time comes from the route's reading; the archive's press carries the size the route measured. */
  const cost = (kind) => words(renderedNodes(rows.find((row) => row.props["data-export-row"] === kind), (node) => String(node.props.className ?? "").includes("zb-export-cost"))[0]);
  assert.deepEqual(["preview", "master", "interchange", "archive"].map(cost), ["CPU · under half a minute", "CPU · under a minute", "CPU · under half a minute", "CPU · up to 2 minutes"]);
  assert.equal(renderedNodes(f.panel(), (node) => node.type === "button" && words(node) === "Write the archive · 412 MB").length, 1);
  assert.match(words(rows.find((row) => row.props["data-export-row"] === "preview")), /960 × 540/);
  assert.equal(renderedNodes(f.panel(), (node) => node.props["data-export-record"] === "preview").length, 1, "the written preview is listed");
  assert.deepEqual(f.writes(), [], "opening the panel writes nothing");
});

test("each press sends exactly its one request: the entry on screen for a preview and an interchange, nothing for the archive, the sequence's own export for the master", async (context) => {
  const f = await fixture(context);
  await f.open();
  const cursor = f.state.editor.cursor;
  await f.press("Write the preview");
  await f.press("Write the interchange");
  await f.press("Write the archive");
  await f.press("Export the master");
  const writes = f.writes();
  assert.deepEqual(writes.slice(0, 3).map(({ method, address, body }) => [method, address, body]), [
    ["POST", "/api/projects/p8-cut/edit-sequence/export", { kind: "preview", entryId: cursor }],
    ["POST", "/api/projects/p8-cut/edit-sequence/export", { kind: "interchange", entryId: cursor }],
    ["POST", "/api/projects/p8-cut/edit-sequence/export", { kind: "archive" }],
  ]);
  assert.equal(writes.length, 4);
  assert.equal(writes[3].address, "/api/projects/p8-cut/edit-sequence");
  assert.deepEqual([writes[3].body.action, writes[3].body.expected], ["export", `rev-${f.state.editor.revision}`]);
  assert.ok(renderedNodes(f.panel(), (node) => node.props.role === "status").length > 0, "the last written export is reported");
});

test("a new aspect is one aspect-version request the history owner reframes; a refused export shows the server's words and writes nothing else", async (context) => {
  const f = await fixture(context, { refuse: "A project archive is being written (started 4 s ago). Exports run one at a time; press again when it finishes." });
  await f.open();
  f.field("The new version's aspect", "1:1"); await f.settle();
  await f.press("Make the 1:1 version");
  const [write] = f.writes();
  assert.deepEqual([write.address, write.body.action, write.body.aspect, write.body.name], ["/api/projects/p8-cut/edit-sequence", "aspect-version", "1:1", "The cut · 1:1"]);
  const sequence = currentEditSequence(f.state.editor);
  assert.deepEqual([sequence.width, sequence.height], [1080, 1080]);
  assert.deepEqual(f.state.editor.versions.map((row) => row.name), ["The cut · 16:9", "The cut · 1:1"]);
  await f.press("Write the preview");
  const alert = renderedNodes(f.panel(), (node) => node.props.role === "alert")[0];
  assert.equal(words(alert), "A project archive is being written (started 4 s ago). Exports run one at a time; press again when it finishes.");
  assert.equal(f.writes().length, 2, "the refused press wrote nothing else");
});

test("a master being written says how far it has got beside its press and in the panel's status, and holds the press until it is done", async (context) => {
  const f = await fixture(context, { master: (state) => ({ entryId: state.editor.cursor, startedAt: ZERO,
    progress: { stage: "writing", done: 1200, total: 4320, elapsedSeconds: 125, remainingSeconds: 300 } }) });
  await f.open();
  const line = "Frame 1,200 of 4,320 written (27 %) · 2:05 so far · about 5 minutes left";
  assert.equal(words(renderedNodes(f.panel(), (node) => node.props["data-master-progress"] !== undefined)[0]), line);
  const status = words(renderedNodes(f.panel(), (node) => node.props["data-export-progress"] === "master")[0]);
  assert.ok(status.startsWith("The master is being written (started ") && status.endsWith(`): ${line}.`), status);
  const press = renderedNodes(f.panel(), (node) => node.type === "button" && words(node).startsWith("Export the master"))[0];
  assert.equal(press.props.disabled, true, "a second master waits for this one");
  assert.deepEqual(f.writes(), [], "reading the progress writes nothing");
});
