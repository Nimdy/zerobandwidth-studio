import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";

/**
 * A PASTED STORYBOARD BECOMES PANELS, against a REAL sandboxed store.
 *
 * There used to be two doors into a project's shot list. `createShotsFromStoryboard`
 * wrote shots directly and enforced none of the board processor's gates -- no
 * approval, no locked look, no per-panel shotSize, no framing warning, and clip
 * text that fell back to the KEYFRAME text and so carried a character name into
 * the audio track, which is sung.
 *
 * That writer is deleted. These tests pin what replaced it.
 *
 * AGENTS.md is explicit that isolation needs TWO env vars.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "storyboard-import-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });

const store = await import("@/lib/projects/store");
const importer = await import("@/lib/projects/storyboard-import-server");
const { parseStoryboard } = await import("@/lib/projects/storyboard");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
  delete process.env.ZB_TEST_PROJECT_DATA_DIR;
  delete process.env.ZB_TEST_INGREDIENTS_DATA_DIR;
});

const SOURCE = `
## 0:00-0:06 - The approach
Zero walks a raised walkway between two glass towers, the city below him.

## 0:06-0:12 - The lit window
He stops and looks up at one lit window in a dark facade.
`;

async function project(name = `Import ${randomUUID().slice(0, 8)}`) {
  return store.createProject({ name, castPolicy: "single" });
}

test("an import writes PANELS and never a shot", async () => {
  const p = await project();
  const parsed = parseStoryboard(SOURCE);
  assert.equal(parsed.shots.length, 2, "the fixture must actually parse");

  const result = await importer.importStoryboardPanels({ projectId: p.id, shots: parsed.shots });
  assert.equal(result.outcome, "imported");
  assert.equal(result.panelCount, 2);

  const stored = await store.getProject(p.id);
  assert.equal(stored.shots.length, 0, "AN IMPORT MUST CREATE NO SHOTS");
  assert.equal(stored.storyboardBoard.panels.length, 2);
  assert.deepEqual(
    stored.storyboardBoard.panels.map((panel) => panel.beat),
    ["The approach", "The lit window"],
  );
});

test("the board is created when the project has none, and approval is untouched", async () => {
  const p = await project();
  assert.equal(p.storyboardBoard, undefined, "the fixture must start with no board");

  await importer.importStoryboardPanels({ projectId: p.id, shots: parseStoryboard(SOURCE).shots });
  const stored = await store.getProject(p.id);
  assert.ok(stored.storyboardBoard, "an import implies a board");
  assert.ok(
    !stored.storyboardBoard.approvedAt,
    "AN IMPORT MUST NOT APPROVE ANYTHING -- the old writer created shots on an unapproved board",
  );
});

test("panels carry no camera and no shot size, and the producer is TOLD", async () => {
  /*
   * A pasted document has no shot-size vocabulary and its camera text is
   * documented as planning evidence rather than a render binding. Minting
   * either would claim a decision the document never made -- the same rule the
   * setup proposal follows for an invented look. Saying nothing would be worse:
   * an unsized cast panel draws wide, where a face measures 46 pixels.
   */
  const p = await project();
  const result = await importer.importStoryboardPanels({
    projectId: p.id, shots: parseStoryboard(SOURCE).shots,
  });
  assert.equal(result.outcome, "imported");

  for (const panel of (await store.getProject(p.id)).storyboardBoard.panels) {
    assert.equal(Object.hasOwn(panel, "shotSize"), false);
    assert.equal(panel.camera, "static", "the board's own default, not a guess from prose");
  }
  assert.ok(
    result.notes.some((note) => /shot size/i.test(note) && /46 pixels/.test(note)),
    `expected a note about the missing size, got: ${JSON.stringify(result.notes)}`,
  );
});

test("a second import is REFUSED unless it says replace", async () => {
  const p = await project();
  const shots = parseStoryboard(SOURCE).shots;
  await importer.importStoryboardPanels({ projectId: p.id, shots });

  const again = await importer.importStoryboardPanels({ projectId: p.id, shots });
  assert.equal(again.outcome, "board-not-empty");
  assert.equal(again.panelCount, 2, "and it says how many are already there");
  assert.equal(
    (await store.getProject(p.id)).storyboardBoard.panels.length, 2,
    "a refused import must add nothing",
  );

  const replaced = await importer.importStoryboardPanels({ projectId: p.id, shots, replace: true });
  assert.equal(replaced.outcome, "imported");
  assert.equal((await store.getProject(p.id)).storyboardBoard.panels.length, 2, "replaced, not appended");
});

test("replace REFUSES while a panel is being sketched, rather than binning its render", async () => {
  /*
   * Panels are cleared one at a time so `deleteStoryboardPanel`'s own conflict
   * check runs. A bulk clear would throw away a PNG the GPU had already
   * finished -- the board-level form of the failure the old shot importer's
   * destructive-maintenance wrapper existed to stop.
   */
  const p = await project();
  const shots = parseStoryboard(SOURCE).shots;
  await importer.importStoryboardPanels({ projectId: p.id, shots });

  const board = (await store.getProject(p.id)).storyboardBoard;
  const claimed = board.panels[0];
  const db = JSON.parse(await fs.readFile(path.join(dataDir, "db.json"), "utf8"));
  const target = db.projects.find((entry) => entry.id === p.id);
  target.storyboardBoard.panels[0].artRunId = "a-run-in-flight";
  await fs.writeFile(path.join(dataDir, "db.json"), JSON.stringify(db), "utf8");

  await assert.rejects(
    () => importer.importStoryboardPanels({ projectId: p.id, shots, replace: true }),
    /being sketched/i,
    "a panel mid-render must refuse the replace",
  );
  const after = await store.getProject(p.id);
  assert.ok(
    after.storyboardBoard.panels.some((panel) => panel.id === claimed.id),
    "and the rendering panel must survive",
  );
});

test("an import stays available while a SHOT is rendering, because panels are not shots", async () => {
  /*
   * The property the deleted `createShotsFromStoryboard` suite held as
   * "non-destructive storyboard append remains available during an active Run".
   * It is stronger now: an import touches no shot at all, so there is nothing
   * for an active Run to own.
   */
  const p = await project();
  const shot = await store.addShot(p.id, { label: "a live shot", prompt: "a wet platform" });
  await store.updateShot(p.id, shot.id, { promptId: "owned-run", status: "rendering", stage: "clip" });

  const result = await importer.importStoryboardPanels({
    projectId: p.id, shots: parseStoryboard(SOURCE).shots,
  });
  assert.equal(result.outcome, "imported");

  const stored = await store.getProject(p.id);
  assert.equal(stored.shots.length, 1, "the rendering shot is untouched");
  assert.equal(stored.shots[0].promptId, "owned-run");
});

test("a character NAMED in the source survives into the panel's prose", async () => {
  /*
   * The importer writes no cast field. It does not need one: the planner casts
   * a panel from the scene band UNION the names in its beat and prompt, so a
   * name that reaches the panel's prose reaches the built shot's cast -- and
   * goes through the board processor's preflight, which verifies every cast
   * member has a bound Source Artifact.
   */
  const p = await project();
  await importer.importStoryboardPanels({ projectId: p.id, shots: parseStoryboard(SOURCE).shots });
  const panels = (await store.getProject(p.id)).storyboardBoard.panels;
  assert.match(panels[0].sketchPrompt, /Zero/, "the name must survive for the planner to find");
});

// ── the import's own notices must be true of what it writes ────────────────

test("A PANEL HAS NO CAST FIELD, SO THE IMPORT MUST NOT CLAIM IT TRIMMED ONE", async () => {
  /*
   * The route clamped `shot.castMemberIds` to the piece's cast limit and told
   * the producer: "1 shot(s) name more than one character. Only the first was
   * cast; the rest stay in the prompt text."
   *
   * Nothing about that was true of what gets written. `importStoryboardPanels`
   * calls `addStoryboardPanel` with beat, sketchPrompt, sceneNumber and
   * holdSeconds only, and a PANEL HAS NO CAST FIELD -- so the trim changed
   * nothing stored. Both names stayed in the prose, the planner casts BOTH from
   * that prose at build time, and preflight then refuses the ENTIRE board. The
   * producer was told the problem was handled and sketched a whole board that
   * could not be built.
   *
   * This is the structural half: whatever the route says, the panels it writes
   * carry no cast, so no notice may claim otherwise. The route's replacement
   * wording is asserted below.
   */
  const project = await store.createProject({
    name: `Import ${randomUUID().slice(0, 8)}`,
    kind: "visual",
    castPolicy: "single",
  });
  await store.createStoryboardBoard(project.id, "A board");
  const { importStoryboardPanels } = await import("@/lib/projects/storyboard-import-server");
  await importStoryboardPanels({
    projectId: project.id,
    shots: [{
      label: "the booth",
      prompt: "Zero and Bandwidth stand shoulder to shoulder.",
      sceneNumber: 1,
      durationSeconds: 5,
    }],
  });

  const stored = await store.getProject(project.id);
  const [panel] = stored.storyboardBoard.panels;
  assert.ok(panel, "the panel must be written");
  assert.equal(
    panel.castMemberIds,
    undefined,
    "a panel carries no cast, so a trim at import can never have changed anything",
  );
  assert.match(
    panel.sketchPrompt,
    /Zero and Bandwidth/,
    "both names stay in the prose, which is what the build will read",
  );
});

test("the import route's over-cast notice describes the build, not a trim", async () => {
  /*
   * Source-checked because the notice is composed in a route that needs a
   * request to exercise. The property is that it must not promise a trim that
   * cannot happen, and must name the real consequence -- the build being
   * refused -- while the producer is one edit away from fixing it.
   */
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(
    new URL("../app/api/projects/[projectId]/storyboard/route.ts", import.meta.url),
    "utf8",
  );
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  assert.doesNotMatch(code, /Only the first/, "the trim promise must be gone from the message");
  assert.doesNotMatch(
    code,
    /shot\.castMemberIds\s*=/,
    "nothing may rewrite a parsed shot's cast on a path that writes panels",
  );
  assert.match(code, /the build will be refused|build will be refused/,
    "the notice must name what actually happens");
  assert.match(code, /cast is read from its own words/,
    "and why, so the producer knows which edit fixes it");
});

test("the importer shows the panels it just wrote", async () => {
  /*
   * The import succeeded, the activity log recorded it, and the board directly
   * above the import panel went on saying "No panels yet. Add one to start
   * sketching." Nothing short of a full page reload fixed it: switching tabs
   * remounts the board from the same stale `project` object, and the
   * workspace's 4s poll only refetches when the shot ledger disagrees, which it
   * never does on a board-only project. A producer who believed the board and
   * pasted again met a 409 naming panels the board on screen did not show.
   *
   * `onUpdated` was passed to the component and never called -- the result was
   * destructured for `count` and `warnings` and the rest dropped.
   *
   * Source-checked because the component needs a DOM to execute; the property is
   * that the success path refreshes the workspace and that the prop is not
   * merely accepted and ignored.
   */
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(
    new URL("../components/storyboard-import.tsx", import.meta.url),
    "utf8",
  );
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

  assert.match(code, /onUpdated:\s*\(project: Project\) => void/, "the prop must still exist");
  assert.match(
    code,
    /onUpdated\(await fetchProject\(project\.id\)\)/,
    "a successful import must refresh the workspace, or the board shows stale panels",
  );
  // It must sit on the SUCCESS path, after the write, not in a catch.
  const success = code.slice(
    code.indexOf("await importStoryboardPanels("),
    code.indexOf("} catch", code.indexOf("await importStoryboardPanels(")),
  );
  assert.match(success, /onUpdated\(/, "the refresh must be on the path that just imported");
});

test("the import route distinguishes supplied camera planning from an absent direction without inventing a saved move", async () => {
  const { register } = await import("node:module");
  register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
  const { POST } = await import("../app/api/projects/[projectId]/storyboard/route.ts");
  for (const camera of ["Imperceptible drift", ""]) {
    const p = await project();
    const text = `| Time | Shot | Visual action | Camera | Animation motion |\n| --- | --- | --- | --- | --- |\n| 0:00–0:04 | BEFORE EXISTENCE | An immeasurable black-indigo field. | ${camera} | Pressure expands the particle field |`;
    const response = await POST(new Request(`http://localhost/api/projects/${p.id}/storyboard`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }),
    }), { params: Promise.resolve({ projectId: p.id }) });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.count, 1);
    assert.equal(body.parsed.shots[0].camera, camera);
    assert.equal(body.parsed.shots[0].direction.beats[0].cameraText, camera);
    const saved = await store.getProject(p.id);
    assert.equal(saved.shots.length, 0);
    assert.equal(saved.storyboardBoard.panels[0].camera, "static");
    assert.equal(saved.storyboardBoard.panels[0].motion, "Pressure expands the particle field.");
    assert.equal(saved.storyboardBoard.panels[0].art, null);
    assert.equal(Object.hasOwn(saved.storyboardBoard.panels[0], "shotSize"), false);
    if (camera) {
      assert.ok(body.warnings.some(warning => warning.includes(`“${camera}”`) && /planning direction/.test(warning) && /not.*saved camera move/.test(warning)), JSON.stringify(body.warnings));
      assert.ok(body.warnings.every(warning => !/did not state either|no camera direction was supplied/i.test(warning)));
    } else {
      assert.ok(body.warnings.some(warning => /no camera direction was supplied/i.test(warning)), JSON.stringify(body.warnings));
    }
  }
});

// ── #151: the import cuts nothing and appends nothing ─────────────────────

/*
 * A pasted document is the producer's words. The parser cut a table cell at
 * 900 characters, a composed prompt at 1,000, the art direction at 400 and the
 * concept at 600, and ended every heading-form prompt with "cinematic music
 * video" -- a medium and genre nobody wrote, carried onto the panel and into
 * every sketch drawn from it. Now it cuts and appends nothing; a block longer
 * than a panel holds is named in the preview and refuses the import whole.
 */
/* No closing full stop: the join drops one, and this measures length, not punctuation. */
const LONG_ROW = Array.from({ length: 15 }, (_, i) => `Beat ${i + 1}: the figure turns slowly toward the pale light at the far end of the glass hall`).join("; ");

test("the parser appends nothing to a block and keeps a long cell whole, onto the stored panel", async () => {
  const heading = parseStoryboard(`
## Visual Style
Flat red ink on black paper, visible brush marks, no gradients anywhere at all.

## 0:00-0:06 - The approach
Zero walks a raised walkway between two glass towers, the city below him.
`);
  assert.equal(heading.shots.length, 1);
  assert.equal(
    heading.shots[0].prompt,
    "Zero walks a raised walkway between two glass towers, the city below him. Style: Flat red ink on black paper, visible brush marks, no gradients anywhere at all",
    "the block's words and the document's own style, and nothing the document did not say",
  );
  assert.doesNotMatch(heading.shots[0].prompt, /cinematic music video/);

  assert.ok(LONG_ROW.length > 1_000 && LONG_ROW.length < 2_000, "past the old 900/1,000 cuts, inside a panel");
  const table = parseStoryboard(`| Time | Shot | Visual action |\n| --- | --- | --- |\n| 0:00-0:06 | The hall | ${LONG_ROW} |`);
  assert.deepEqual(table.tooLong, []);
  assert.equal(table.shots[0].prompt, LONG_ROW, "the whole cell is the prompt");

  const p = await project();
  const result = await importer.importStoryboardPanels({ projectId: p.id, shots: table.shots });
  assert.equal(result.outcome, "imported");
  assert.equal((await store.getProject(p.id)).storyboardBoard.panels[0].sketchPrompt, LONG_ROW, "and the panel holds every character of it");
});

test("a block longer than a panel holds is named, and the import refuses before clearing or writing anything", async () => {
  const tooLongWords = `${LONG_ROW} ${LONG_ROW}`;
  const doc = [
    "| Time | Shot | Visual action | Animation motion |",
    "| --- | --- | --- | --- |",
    "| 0:00-0:06 | Fits | A short row that fits. | She turns. |",
    `| 0:06-0:12 | Too long | ${tooLongWords} | ${"The light sweeps across the hall. ".repeat(14).trim()} |`,
  ].join("\n");
  const parsed = parseStoryboard(doc);
  assert.deepEqual(parsed.tooLong.map((entry) => [entry.label, entry.field, entry.limit]), [["Too long", "words", 2_000], ["Too long", "motion", 400]]);
  assert.equal(parsed.tooLong[0].length, tooLongWords.length);

  const p = await project();
  await importer.importStoryboardPanels({ projectId: p.id, shots: parseStoryboard(SOURCE).shots });
  const before = (await store.getProject(p.id)).storyboardBoard.panels.map((panel) => [panel.id, panel.sketchPrompt]);
  const refused = await importer.importStoryboardPanels({ projectId: p.id, shots: parsed.shots, replace: true });
  assert.equal(refused.outcome, "too-long");
  assert.deepEqual(
    (await store.getProject(p.id)).storyboardBoard.panels.map((panel) => [panel.id, panel.sketchPrompt]),
    before,
    "a refused replace leaves the board exactly as it was: nothing cleared, nothing half-written",
  );
});

test("the storyboard route previews the long block by name and answers the import 422 with nothing written", async () => {
  const { register } = await import("node:module");
  register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);
  const { POST } = await import("../app/api/projects/[projectId]/storyboard/route.ts");
  const p = await project();
  const text = `## 0:00-0:06 - The hall\n${LONG_ROW} ${LONG_ROW}\n`;
  const post = (body) => POST(new Request(`http://sandbox/api/projects/${p.id}/storyboard`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  }), { params: Promise.resolve({ projectId: p.id }) });

  const preview = await post({ text, preview: true });
  assert.equal(preview.status, 200);
  const { parsed } = await preview.json();
  assert.equal(parsed.tooLong.length, 1);
  assert.equal(parsed.tooLong[0].label, "The hall");

  const imported = await post({ text });
  assert.equal(imported.status, 422);
  const body = await imported.json();
  assert.match(body.error, /The hall: its visual words .* are [\d,]+ characters; a panel holds 2,000\./);
  assert.match(body.error, /nothing was imported/);
  assert.equal((await store.getProject(p.id)).storyboardBoard, undefined, "no board, no panel: the refusal wrote nothing");
});

test("the import preview lists the long block and holds the import button", async (context) => {
  const { componentRuntime, clickRendered, renderedNodes, renderedText } = await import("./component-runtime.mjs");
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard-import"] });
  context.after(() => runtime.dispose());
  const { StoryboardImport } = await runtime.load("@/components/storyboard-import");
  const p = await project();
  const parsed = parseStoryboard(`## 0:00-0:06 - The hall\n${LONG_ROW} ${LONG_ROW}\n`);
  context.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(url, `/api/projects/${p.id}/storyboard`);
    assert.equal(JSON.parse(options.body).preview, true, "only the preview is asked; nothing is imported");
    return Response.json({ parsed });
  });
  const draw = () => runtime.render(StoryboardImport, { project: p, onUpdated() {} });
  await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && /Text Storyboard Builder/.test(renderedText(node)))[0]);
  const textarea = renderedNodes(draw(), (node) => node.type === "textarea")[0];
  textarea.props.onChange({ target: { value: `## 0:00-0:06 - The hall\n${LONG_ROW} ${LONG_ROW}\n` } });
  await clickRendered(renderedNodes(draw(), (node) => node.type === "button" && /Preview Shots/.test(renderedText(node)))[0]);
  const tree = draw();
  const text = renderedText(tree).replace(/\s+/g, " ");
  assert.match(text, /Nothing can be imported yet: 1 block field is longer than a panel holds/);
  assert.match(text, /The hall: its visual words .* are [\d,]+ characters; a panel holds 2,000\./);
  const [importButton] = renderedNodes(tree, (node) => node.type === "button" && /Import 1 Panel/.test(renderedText(node).replace(/\s+/g, " ")));
  assert.equal(importButton.props.disabled, true, "the import waits until the block is shorter");
});
