/**
 * THE ARTIST'S VERDICT PRESS ON THE MOUNTED EDITOR (completion matrix P0 #7, 2026-11-23). The master's row in Export ▸
 * says what is recorded for that exact master and when, or that approval is pending, and offers a note with Approve and
 * Reject. A press sends one `export-verdict` naming the master on screen (its export id, SHA-256 and sequence SHA-256)
 * under the cut's own precondition; the real history owner (`changeProjectEditor`) records it, and the row, the footer
 * and the history list then show it. A verdict on one master is never shown on another. HTTP is intercepted: no
 * project, take or GPU is touched; the route and the store are tests/edit-sequence-export-verdict.test.mjs's.
 *
 * AND THE FILM'S OWN DECISION (owner decision D, 2026-11-23), in both editors: "Mark film complete…" appears only on an
 * approved master, asks first with that master named, and sends one `film-completion`; "Reopen the film" sends its own.
 * The route and the store are tests/edit-sequence-film-completion.test.mjs's.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { changeProjectEditor, currentEditSequence } from "@/lib/projects/edit-sequence-state";
import { planEditSequence } from "@/lib/projects/edit-sequence";

const HASH = "a".repeat(64), ZERO = "2026-11-23T09:30:00.000Z";
const words = (node) => renderedText(node).replace(/\s+/g, " ").trim();
const frozen = (id, run, shotId) => ({ id, label: `${shotId} · ${run}`, kind: "video", shotId, hasAudio: true, ref: ref(`${id}.mp4`), clipRunId: run, sha256: HASH, byteLength: 100,
  frameCount: 96, fpsNumerator: 24, fpsDenominator: 1 });
const track = (id, kind, order) => ({ id, kind, label: id.toUpperCase(), order, muted: false, solo: false, locked: false, gain: 1 });
const clip = (id, sourceId, trackId, startFrame) => ({ id, sourceId, trackId, startFrame, inFrame: 0, outFrame: 48, holdFrames: 0, fadeInFrames: 0, fadeOutFrames: 0, gain: 1, opacity: 1 });
const MODULES = ["@/components/editor/edit-sequence-editor", "@/components/editor/edit-sequence-inspector", "@/components/editor/edit-sequence-timeline", "@/components/editor/edit-sequence-updates",
  "@/components/editor/edit-sequence-titles", "@/components/editor/edit-sequence-mixer", "@/components/editor/edit-sequence-beats", "@/components/editor/edit-sequence-popover", "@/components/export-panel",
  "@/components/editor/export-verdict", "@/components/editor/film-completion", "@/components/editor/film-editor-export"];

/** A master of the entry the cut is on, as the export boundary publishes it. */
function master(state, id, sha256) {
  const sequence = currentEditSequence(state.editor);
  return { id, entryId: state.editor.cursor, sequenceSha256: `${sha256.slice(0, 1)}${"e".repeat(63)}`, ref: ref("sequence.mp4", `export/p8-cut/${id}`), sha256,
    byteLength: 1000, createdAt: ZERO, plan: planEditSequence(sequence) };
}

/**
 * The mounted cut: the Edit stage's editor, or (`film`) Editor mode's Export, which reads the same cut through its own
 * request owner. `approved` approves the first master before mounting; `finished` also marks the film complete with it.
 */
async function fixture(context, { second = false, approved = false, finished = false, film = false, reexport = false } = {}) {
  const project = { ...mkProject([mkShot({ id: "shot-one", index: 1, label: "The hum", clip: ref("one.mp4"), clipRunId: "run-one" })]), id: "p8-cut" };
  const state = { project, requests: [], nextId: 0 };
  const change = (value, requestId) => { state.editor = changeProjectEditor(state.editor, value, { id: `entry-${++state.nextId}`, requestId, payloadSha256: HASH, createdAt: ZERO }); state.project = { ...state.project, editor: state.editor }; };
  const publish = (record) => { state.editor = { ...state.editor, revision: state.editor.revision + 1, exports: [...state.editor.exports, record] }; state.project = { ...state.project, editor: state.editor }; };
  change({ action: "create", sequence: { version: 1, id: "cut", name: "The cut", fps: 24, width: 1920, height: 1080, sources: [frozen("take-one", "run-one", "shot-one")],
    tracks: [track("v1", "video", 0), track("v2", "video", 1), track("a1", "audio", 0)], instances: [clip("hum", "take-one", "v1", 0), clip("again", "take-one", "v1", 48)] } }, "start");
  const one = master(state, "export-one", "1".repeat(64));
  publish(one);
  const named = (record) => ({ exportId: record.id, sha256: record.sha256, sequenceSha256: record.sequenceSha256 });
  const approveOne = (requestId, note) => change({ action: "export-verdict", actor: "human", ...named(one), verdict: "approved", note }, requestId);
  if (approved || finished) approveOne("approve-one", null);
  if (finished) change({ action: "film-completion", actor: "human", ...named(one), decision: "complete", note: "The one." }, "finish-one");
  let two = null;
  if (second) {
    /* The first master was approved; then the cut moved on and was exported again. */
    if (!approved && !finished) approveOne("earlier-press", "Holds the dusk light.");
    change({ action: "commands", commands: [{ kind: "rename", name: "The cut, later" }] }, "later-edit");
    two = master(state, "export-two", "2".repeat(64));
    publish(two);
  }
  if (reexport) {
    /* The same entry exported again (a re-export of the unchanged cut): two masters share the cursor's entry. */
    two = { ...master(state, "export-two", "2".repeat(64)), createdAt: "2026-11-27T17:57:18.539Z" };
    publish(two);
  }
  state.client = state.project;
  const reading = () => { const sequence = currentEditSequence(state.editor); return { editor: state.editor, sequence, plan: planEditSequence(sequence), expected: `rev-${state.editor.revision}`, sources: [] }; };
  const exportsReading = () => ({ busy: null, master: null, exports: [],
    cut: { entryId: state.editor.cursor, revision: state.editor.revision, preview: { width: 960, height: 540, pictures: 1, proxiesReady: 1, estimate: "under half a minute" },
      master: { width: 1920, height: 1080, estimate: "under a minute" }, interchange: { files: 1, bytes: 1000, estimate: "under half a minute" } } });
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", address = String(url), body = options.body ? JSON.parse(options.body) : null;
    state.requests.push({ method, address, body });
    if (address.endsWith("/edit-sequence")) {
      if (method === "GET") return Response.json(reading());
      if (body.expected !== reading().expected) return Response.json({ error: "The sequence changed." }, { status: 409 });
      /* The route records it as the human, through the real history owner, which may refuse it. */
      try {
        if (body.action === "export-verdict") change({ action: "export-verdict", actor: "human", exportId: body.exportId, sha256: body.sha256, sequenceSha256: body.sequenceSha256,
          verdict: body.verdict, note: body.note ?? null }, body.requestId);
        if (body.action === "film-completion") change({ action: "film-completion", actor: "human", exportId: body.exportId, sha256: body.sha256, sequenceSha256: body.sequenceSha256,
          decision: body.decision, note: body.note ?? null }, body.requestId);
      } catch (error) { return Response.json({ error: error.message }, { status: error.status ?? 422 }); }
      return Response.json({ ...reading(), project: state.project });
    }
    if (address.endsWith("/edit-sequence/export") && method === "GET") return Response.json(exportsReading());
    if (address.endsWith("/edit-sequence/export?archive=plan")) return Response.json({ files: 1, bytes: 1000, takes: 1, receipts: 1, planning: 1, leftOut: [], estimate: "under a minute" });
    return new Response(null, { status: 503 });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: MODULES });
  context.after(() => runtime.dispose());
  const { EditSequenceEditor } = await runtime.load("@/components/editor/edit-sequence-editor");
  const { FilmEditorExport } = await runtime.load("@/components/editor/film-editor-export");
  const draw = () => film
    ? runtime.render(FilmEditorExport, { project: state.client, hasCut: true, model: { shots: [] }, onProjectUpdated: (value) => { state.client = value; }, onOpenCut: () => {} })
    : runtime.render(EditSequenceEditor, { project: state.client, keyboard: false, onProjectUpdated: (value) => { state.client = value; } });
  const settle = async () => { for (let i = 0; i < 8; i++) { draw(); await runtime.flushEffects(); await new Promise((resolve) => setTimeout(resolve, 0)); } return draw(); };
  const panelId = film ? "film-editor-export" : "edit-export";
  const panel = () => renderedNodes(draw(), (node) => node.props.id === panelId)[0];
  const open = async () => { const node = renderedNodes(draw(), (row) => row.type === "button" && row.props["aria-controls"] === panelId)[0]; assert.ok(node, "Export"); await clickRendered(node); return settle(); };
  const verdictBox = () => renderedNodes(panel(), (node) => node.props["data-export-verdict"] !== undefined)[0];
  const filmBox = () => renderedNodes(panel(), (node) => node.props["data-film-completion"] !== undefined)[0] ?? null;
  const buttonIn = (box, label) => renderedNodes(box, (row) => row.type === "button" && words(row).startsWith(label));
  const press = async (label) => {
    const found = buttonIn(verdictBox(), label);
    assert.equal(found.length, 1, `one button starting ${JSON.stringify(label)}, saw ${found.length}`);
    await clickRendered(found[0]); return settle();
  };
  const pressFilm = async (label) => {
    const found = buttonIn(filmBox(), label);
    assert.equal(found.length, 1, `one film button starting ${JSON.stringify(label)}, saw ${found.length}`);
    await clickRendered(found[0]); return settle();
  };
  const note = async (value) => { const node = renderedNodes(verdictBox(), (row) => row.props["aria-label"] === "Note on this master")[0]; assert.ok(node, "the note field"); node.props.onChange({ target: { value } }); return settle(); };
  const filmNote = async (value) => { const node = renderedNodes(filmBox(), (row) => row.props["aria-label"] === "Note on finishing the film")[0]; assert.ok(node, "the film note field"); node.props.onChange({ target: { value } }); return settle(); };
  const footer = () => words(renderedNodes(draw(), (node) => node.props["data-export-verdict-words"] === "footer")[0]);
  const listed = (id) => words(renderedNodes(draw(), (node) => node.props["data-export-verdict-words"] === id)[0]);
  const filmWords = (id) => renderedNodes(draw(), (node) => node.props["data-film-complete-words"] === id).map(words);
  const writes = () => state.requests.filter((row) => row.method !== "GET").map(({ method, address, body }) => ({ method, address, body }));
  await settle();
  return { state, one, two, open, press, pressFilm, note, filmNote, verdictBox, filmBox, buttonIn, footer, listed, filmWords, writes };
}

const when = new Date(ZERO).toLocaleString();
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("the master's row offers a note, Approve and Reject; Approve sends one export-verdict for the master on screen, and the verdict and when it was made are then shown", async (context) => {
  const f = await fixture(context);
  assert.equal(f.footer(), "Artist approval pending");
  await f.open();
  assert.equal(f.verdictBox().props["data-export-verdict"], "pending");
  assert.match(words(f.verdictBox()), /Artist approval pending\. Watch this master, then approve or reject it\./);
  assert.deepEqual(f.writes(), [], "opening the panel records nothing");
  await f.note("Holds the dusk light.");
  await f.press("Approve this master");
  const writes = f.writes();
  assert.equal(writes.length, 1, "one press, one request");
  const { requestId, ...sent } = writes[0].body;
  assert.equal(writes[0].address, "/api/projects/p8-cut/edit-sequence");
  assert.ok(requestId, "a stable request identity");
  assert.deepEqual(sent, { action: "export-verdict", exportId: "export-one", sha256: f.one.sha256, sequenceSha256: f.one.sequenceSha256, verdict: "approved",
    note: "Holds the dusk light.", expected: "rev-2" });
  assert.equal(f.verdictBox().props["data-export-verdict"], "approved");
  assert.match(words(f.verdictBox()), new RegExp(`Approved by the artist · ${escape(when)} “Holds the dusk light\\.”`));
  assert.equal(f.footer(), `Approved by the artist · ${when}`);
  assert.equal(f.listed("export-one"), `Approved by the artist · ${when}`);
});

test("a verdict on one master is not shown on another: the newer master reads pending until its own press, and Reject records only it", async (context) => {
  const f = await fixture(context, { second: true });
  assert.equal(f.listed("export-one"), `Approved by the artist · ${when}`, "the earlier master keeps its verdict");
  assert.equal(f.listed("export-two"), "Artist approval pending", "the newer master starts with none");
  assert.equal(f.footer(), "Artist approval pending", "the cut's current master is the newer one");
  await f.open();
  assert.equal(f.verdictBox().props["data-export-verdict"], "pending");
  await f.press("Reject this master");
  const [write] = f.writes();
  assert.deepEqual([write.body.action, write.body.exportId, write.body.sha256, write.body.verdict, Object.hasOwn(write.body, "note")],
    ["export-verdict", "export-two", f.two.sha256, "rejected", false]);
  assert.equal(f.verdictBox().props["data-export-verdict"], "rejected");
  assert.equal(f.listed("export-two"), `Rejected by the artist · ${when}`);
  assert.equal(f.listed("export-one"), `Approved by the artist · ${when}`, "and the earlier master's is untouched");
  assert.equal(f.state.editor.exportVerdicts.length, 2);
});

test("Mark film complete appears only on an approved master and asks first, naming that master; Cancel sends nothing", async (context) => {
  const f = await fixture(context);
  await f.open();
  assert.equal(f.filmBox(), null, "a pending master offers no film decision");
  await f.press("Approve this master");
  assert.equal(f.writes().length, 1);
  assert.equal(f.filmBox().props["data-film-completion"], "open");
  await f.pressFilm("Mark film complete…");
  assert.equal(f.writes().length, 1, "the first press only asks");
  const confirm = renderedNodes(f.filmBox(), (node) => node.props["data-film-completion-confirm"] !== undefined)[0];
  assert.equal(confirm.props["data-film-completion-confirm"], "export-one");
  assert.match(words(confirm), new RegExp(`Mark the film complete with this master, exported ${escape(when)} \\(SHA-256 111111111111…\\)\\?`));
  assert.match(words(confirm), /Approving a master does not finish the film; this does\./);
  await f.pressFilm("Cancel");
  assert.equal(renderedNodes(f.filmBox(), (node) => node.props["data-film-completion-confirm"] !== undefined).length, 0, "Cancel closes the question");
  assert.equal(f.writes().length, 1, "and records nothing");
  assert.deepEqual(f.filmWords("footer"), [], "the film is not complete");
});

test("confirming sends one film-completion for the master on screen; the row, the history list and the footer then show the finished film, and Reopen the film sends its own decision", async (context) => {
  const f = await fixture(context, { approved: true });
  await f.open();
  await f.pressFilm("Mark film complete…");
  await f.filmNote("  This is the film.  ");
  await f.pressFilm("Mark the film complete with this master");
  const writes = f.writes();
  assert.equal(writes.length, 1, "one confirmed press, one request");
  const { requestId, ...sent } = writes[0].body;
  assert.ok(requestId, "a stable request identity");
  assert.equal(writes[0].address, "/api/projects/p8-cut/edit-sequence");
  assert.deepEqual(sent, { action: "film-completion", exportId: "export-one", sha256: f.one.sha256, sequenceSha256: f.one.sequenceSha256, decision: "complete",
    note: "This is the film.", expected: "rev-3" });
  assert.equal(f.filmBox().props["data-film-completion"], "complete");
  assert.match(words(f.filmBox()), new RegExp(`✓ Film complete This master is the finished film · marked by the artist ${escape(when)} “This is the film\\.”`));
  assert.equal(f.buttonIn(f.filmBox(), "Mark film complete").length, 0, "the finished master is not offered again");
  assert.deepEqual(f.filmWords("footer"), ["✓ The finished film"]);
  assert.deepEqual(f.filmWords("export-one"), [`✓ The finished film · marked by the artist ${when}`]);
  assert.equal(f.verdictBox().props["data-export-verdict"], "approved", "the verdict is its own record, unchanged");

  await f.pressFilm("Reopen the film");
  const [, reopen] = f.writes();
  assert.deepEqual([reopen.body.action, reopen.body.exportId, reopen.body.sha256, reopen.body.decision, Object.hasOwn(reopen.body, "note")],
    ["film-completion", "export-one", f.one.sha256, "reopened", false]);
  assert.equal(f.filmBox().props["data-film-completion"], "open", "the film is open again and the approved master can be marked again");
  assert.deepEqual(f.filmWords("footer"), []);
  assert.deepEqual(f.state.editor.filmCompletions.map((row) => row.decision), ["complete", "reopened"], "both decisions are kept");
});

test("a newer master is not the finished film: its row names the earlier finished master, plays it and offers Reopen, and offers no Mark until it is approved itself", async (context) => {
  const f = await fixture(context, { finished: true, second: true });
  assert.deepEqual(f.filmWords("export-one"), [`✓ The finished film · marked by the artist ${when}`]);
  assert.deepEqual(f.filmWords("export-two"), [], "the newer master never inherits it");
  assert.equal(f.listed("export-two"), "Artist approval pending");
  assert.deepEqual(f.filmWords("footer"), ["✓ Film complete with another master"]);
  await f.open();
  assert.equal(f.filmBox().props["data-film-completion"], "complete");
  assert.match(words(f.filmBox()), new RegExp(`The finished film is the master exported ${escape(when)} \\(SHA-256 111111111111…\\)`));
  assert.match(words(f.filmBox()), /A newer master has been exported since\. It is not the film until you approve it and mark it complete\./);
  assert.deepEqual(renderedNodes(f.filmBox(), (node) => node.type === "a").map((node) => [words(node), node.props.href.includes("export-one")]), [["Play the finished film", true]]);
  assert.equal(f.buttonIn(f.filmBox(), "Mark film complete").length, 0, "a pending master is never offered as the film");
  await f.press("Approve this master");
  await f.pressFilm("Mark film complete…");
  const confirm = renderedNodes(f.filmBox(), (node) => node.props["data-film-completion-confirm"] !== undefined)[0];
  assert.equal(confirm.props["data-film-completion-confirm"], "export-two");
  assert.match(words(confirm), new RegExp(`It replaces the finished film, the master exported ${escape(when)}; that decision stays in the history\\.`));
  await f.pressFilm("Mark the film complete with this master");
  assert.deepEqual(f.writes().map((row) => [row.body.action, row.body.exportId, row.body.verdict ?? row.body.decision]),
    [["export-verdict", "export-two", "approved"], ["film-completion", "export-two", "complete"]]);
  assert.deepEqual(f.filmWords("footer"), ["✓ The finished film"]);
  assert.deepEqual(f.filmWords("export-one"), [], "the earlier master is no longer the film");
  assert.equal(f.state.editor.filmCompletions.length, 2, "and its decision stays in the history");
});

test("Editor mode's Export sends the same film decision through its own request owner", async (context) => {
  const f = await fixture(context, { approved: true, film: true });
  assert.equal(f.writes().length, 0);
  await f.open();
  assert.equal(f.filmBox().props["data-film-completion"], "open", "the Film editor's Export shows the same master row");
  await f.pressFilm("Mark film complete…");
  await f.pressFilm("Mark the film complete with this master");
  const [write] = f.writes();
  const { requestId, ...sent } = write.body;
  assert.ok(requestId);
  assert.deepEqual(sent, { action: "film-completion", exportId: "export-one", sha256: f.one.sha256, sequenceSha256: f.one.sequenceSha256, decision: "complete", expected: "rev-3" });
  assert.equal(f.filmBox().props["data-film-completion"], "complete");
  await f.pressFilm("Reopen the film");
  assert.deepEqual(f.writes().map((row) => row.body.decision), ["complete", "reopened"]);
  assert.equal(f.filmBox().props["data-film-completion"], "open");
});

for (const film of [false, true]) {
  test(`a re-export of the same cut: the verdict row offers the NEWEST master of the entry, and a press names it (${film ? "Editor mode" : "Edit stage"})`, async (context) => {
    const f = await fixture(context, { reexport: true, film });
    await f.open();
    assert.equal(f.verdictBox().props["data-export-verdict"], "pending");
    await f.press("Approve this master");
    const writes = f.writes();
    assert.equal(writes.length, 1, "one press, one request");
    assert.equal(writes[0].body.exportId, "export-two", "the newest master on the entry, never the first one exported");
    assert.equal(writes[0].body.sha256, f.two.sha256);
  });
}
