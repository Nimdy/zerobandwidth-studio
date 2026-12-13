import assert from "node:assert/strict";
import { test } from "node:test";
import { projectExportSource } from "@/lib/projects/export-source";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { componentRuntime, renderedNodes, renderedText, clickRendered, renderedButton } from "./component-runtime.mjs";

const track = (name, extra = {}) => ({
  ref: ref(`${name}.wav`, "songs/project"), name, durationSeconds: 12,
  source: "upload", attachedAt: "2026-09-07T20:00:00.000Z", ...extra,
});
const clip = (extra = {}) => ({ ...mkShot(), clip: ref("clip.mp4"), ...extra });

async function renderExport(project) {
  const runtime = await componentRuntime();
  const { ExportPanel } = await runtime.load("@/components/export-panel");
  const render = () => runtime.render(ExportPanel, { project });
  return { render, tree: render() };
}

function audioCopy(tree) {
  const paragraphs = renderedNodes(tree, (node) => node.type === "p");
  assert.ok(paragraphs.length, "the audio summary accompanies the cut-order explanation");
  return renderedText(paragraphs[0]).replace(/\s+/g, " ").trim();
}

test("without a song, export only promises to retain audio that clips actually contain", async (context) => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("copy rendering must not call an API"));
  const project = mkProject([clip()]);
  assert.equal(projectExportSource(project).plan.audio, null);
  const text = audioCopy((await renderExport(project)).tree);
  assert.match(text, /Keeps any audio already in those clips/);
  assert.doesNotMatch(text, /attached song|attached narration|ambience underneath|each clip.s own joint audio/);
  /* Owner decision A (2026-11-23): this older export is left as it was, and says plainly that it keeps every clip's
     generated sound, heard or not, where the cut starts it muted until kept. */
  assert.match(text, /This export keeps every clip's generated sound, heard or not; the cut is where the film's sound is chosen\./);
});

test("an attached song replaces clip audio when no rendered clip opts into ambience", async () => {
  const project = { ...mkProject([clip()]), song: track("song") };
  assert.deepEqual(projectExportSource(project).plan.audio, project.song.ref);
  const text = audioCopy((await renderExport(project)).tree);
  assert.match(text, /Uses your attached song; clip audio is off/);
  assert.doesNotMatch(text, /Keeps any audio|ambience underneath|attached narration/);
});

test("narration is described only when its ref is attached, above either clip audio or the song", async () => {
  for (const song of [null, track("song")]) {
    const project = { ...mkProject([clip()]), song, voiceover: track("voice") };
    assert.deepEqual(projectExportSource(project).plan.voiceover, project.voiceover.ref);
    const text = audioCopy((await renderExport(project)).tree);
    assert.match(text, /Adds your attached narration and lowers any other audio beneath it/);
    assert.equal(/Uses your attached song/.test(text), Boolean(song));
    assert.equal(/Keeps any audio already in those clips/.test(text), !song);
  }
});

test("enabled opted-in rendered clips describe ambience as conditional on available audio", async () => {
  for (const ambienceGain of [undefined, 0.2, -1]) {
    const project = { ...mkProject([clip({ keepAmbience: true })]), song: track("song", { ambienceGain }) };
    const plan = projectExportSource(project).plan;
    assert.equal(plan.clips[0].keepAudio, true);
    assert.ok(plan.ambienceGain > 0, "default and invalid stored gains use the existing song owner");
    const text = audioCopy((await renderExport(project)).tree);
    assert.match(text, /Uses your attached song/);
    assert.match(text, /Keeps selected clip ambience underneath, when available/);
    assert.doesNotMatch(text, /clip audio is off/);
  }
});

test("zero ambience level and an unrendered opt-in do not promise clip audio under the song", async () => {
  const projects = [
    { ...mkProject([clip({ keepAmbience: true })]), song: track("song", { ambienceGain: 0 }) },
    { ...mkProject([clip(), { ...mkShot({ id: "undrawn" }), keepAmbience: true }]), song: track("song") },
  ];
  for (const project of projects) {
    const plan = projectExportSource(project).plan;
    assert.ok(plan.ambienceGain === 0 || !plan.clips.some((candidate) => candidate.keepAudio));
    const text = audioCopy((await renderExport(project)).tree);
    assert.match(text, /Uses your attached song; clip audio is off/);
    assert.doesNotMatch(text, /ambience underneath/);
  }
});

test("audio metadata without refs does not claim a song or narration will be exported", async () => {
  const project = { ...mkProject([clip({ keepAmbience: true })]), song: track("song", { ref: null }), voiceover: track("voice", { ref: null }) };
  const plan = projectExportSource(project).plan;
  assert.equal(plan.audio, null);
  assert.equal(plan.voiceover, null);
  const text = audioCopy((await renderExport(project)).tree);
  assert.match(text, /Keeps any audio already in those clips/);
  assert.doesNotMatch(text, /attached song|attached narration|ambience underneath/);
});

test("CPU cost is visible before export and smoothing retains its current default", async (context) => {
  context.mock.method(globalThis, "fetch", async () => assert.fail("presentation and local toggles must not start export"));
  const { render, tree } = await renderExport(mkProject([clip()]));
  const switches = renderedNodes(tree, (node) => node.props.role === "switch");
  const smoothing = switches.find((node) => /Smooth motion and sharpen/.test(renderedText(node)));
  assert.ok(smoothing, "smoothing has a plain artist label");
  assert.equal(smoothing.props["aria-checked"], true, "copy changes keep smoothing enabled by default");
  assert.equal(switches.find((node) => /Crossfade/.test(renderedText(node))).props["aria-checked"], false);
  assert.ok(renderedNodes(tree, (node) => node.type === "select" && node.props.value === "32").length, "default smoothing remains 32 fps");
  assert.match(renderedText(tree), /Export runs on the CPU/);
  assert.match(renderedText(tree), /Smoothing can take several minutes/);
  const action = renderedNodes(tree, (node) => node.type === "button" && /Export final video/.test(renderedText(node)));
  assert.equal(action.length, 1);
  assert.equal(action[0].props.disabled, false);
  await clickRendered(smoothing);
  const off = render();
  assert.match(renderedText(off), /Export runs on the CPU/);
  assert.doesNotMatch(renderedText(off), /Smoothing can take several minutes/);
  assert.equal(renderedNodes(off, (node) => node.type === "select" && node.props.value === "32").length, 0);
});

test("without rendered clips the export action stays disabled and no audio is invented", async () => {
  const tree = (await renderExport(mkProject([]))).tree;
  const action = renderedNodes(tree, (node) => node.type === "button" && /Export final video/.test(renderedText(node)));
  assert.equal(action.length, 1);
  assert.equal(action[0].props.disabled, true);
  assert.doesNotMatch(audioCopy(tree), /attached song|attached narration|ambience underneath/);
});

test("edited export keeps its per-join choices and original cadence, including a mounted mode change", async t => {
  let project = mkProject([clip()]);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push({ url, body: JSON.parse(init.body) });
    return Response.json({ project });
  });
  const runtime = await componentRuntime();
  t.after(() => runtime.dispose());
  const { ExportPanel } = await runtime.load("@/components/export-panel");
  const draw = () => runtime.render(ExportPanel, { project });
  await clickRendered(renderedNodes(draw(), n => n.props.role === "switch" && /Crossfade/.test(renderedText(n)))[0]);
  project = { ...project, timelineEditMode: { version: 1, fps: 24 } };
  const tree = draw();
  assert.match(renderedText(tree), /saved trims.*independent audio overlaps/);
  for (const toggle of renderedNodes(tree, n => n.props.role === "switch")) {
    assert.equal(toggle.props["aria-checked"], false);
    assert.equal(toggle.props.disabled, true);
  }
  assert.equal(renderedNodes(tree, n => n.type === "select" && n.props.value === "32").length, 0);
  await clickRendered(renderedNodes(tree, n => n.type === "button" && /Export final video/.test(renderedText(n)))[0]);
  assert.deepEqual(requests, [{ url: `/api/projects/${project.id}/export`, body: { aspect: "16:9", crossfade: 0, enhance: false, enhanceFps: 32 } }]);
});
