/**
 * THE TREATMENT HAS AN EDITOR, AND NO EDITOR CUTS (#151).
 *
 * `project.treatment` held 20,000 characters and nothing in the UI wrote it:
 * the Brief card only displayed it. The Brief stage now edits it through the
 * ordinary project PATCH, saved exactly as written, counted against the limit
 * the PATCH refuses past. Neither the brief nor the board writer's concept box
 * uses `maxLength` any more -- a browser cuts a longer paste to fit without a
 * word, and the concept box stopped at 2,000 while its route takes 6,000.
 *
 * Mounted components with the actual api-client; the project PATCH runs as the
 * actual route against the sandboxed store.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { componentRuntime, clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const { PATCH } = await import("../app/api/projects/[projectId]/route.ts");
const { PROJECT_TREATMENT_MAX_CHARS, PROJECT_BRIEF_MAX_CHARS } = await import("@/lib/projects/contracts");
const { STORYBOARD_GENERATE_CONCEPT_MAX_CHARS } = await import("@/lib/projects/storyboard-board-types");

/* JSX expression children render with a space between them; the copy is compared as a reader sees it. */
const flat = (tree) => renderedText(tree).replace(/\s+/g, " ").replace(/ ?\/ ?/g, "/").replace(/ ([.,;])/g, "$1");
const textareaLabelled = (tree, label) => renderedNodes(tree, (node) => node.type === "textarea" && node.props["aria-label"] === label)[0];

function serveProjectPatch(context, projectId) {
  const patches = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    /* The project mutation guard asks ComfyUI's queue before a source write; it is idle here. */
    if (String(url).endsWith("/queue")) return Response.json({ queue_running: [], queue_pending: [] });
    assert.equal(url, `/api/projects/${projectId}`);
    assert.equal(options.method, "PATCH");
    const body = JSON.parse(options.body);
    patches.push(body);
    return PATCH(new Request(`http://sandbox/api/projects/${projectId}`, {
      method: "PATCH", headers: { "content-type": "application/json" }, body: options.body,
    }), { params: Promise.resolve({ projectId }) });
  });
  return patches;
}

async function mountBrief(context, project) {
  const runtime = await componentRuntime({ clientModules: ["@/components/project-brief"] });
  context.after(() => runtime.dispose());
  const { ProjectBrief } = await runtime.load("@/components/project-brief");
  let current = project;
  const updates = [];
  const draw = () => runtime.render(ProjectBrief, { project: current, onUpdated(next) { updates.push(next); current = next; } });
  return { draw, updates };
}

test("the Brief stage pastes a long treatment and saves it exactly as written through the project PATCH", async (context) => {
  const project = await store.createProject({ name: "A treatment piece" });
  const patches = serveProjectPatch(context, project.id);
  const view = await mountBrief(context, project);
  assert.match(flat(view.draw()), /No treatment yet/);

  await clickRendered(renderedButton(view.draw(), "Paste a treatment"));
  const treatment = `  Opening.\n\n${Array.from({ length: 300 }, (_, i) => `Movement ${i + 1}: the one figure keeps still in the light.`).join("\n")}\n`;
  assert.ok(treatment.length > 12_000 && treatment.length < PROJECT_TREATMENT_MAX_CHARS);
  const editor = textareaLabelled(view.draw(), "Treatment");
  assert.ok(editor, "the treatment has its own editor");
  assert.equal(editor.props.maxLength, undefined, "no maxLength: a browser would cut a longer paste without a word");
  editor.props.onChange({ target: { value: treatment } });
  const counted = flat(view.draw());
  assert.match(counted, new RegExp(`${treatment.length.toLocaleString("en-US")}/${PROJECT_TREATMENT_MAX_CHARS.toLocaleString("en-US")}`), "counted against the PATCH's own limit");
  assert.match(counted, /read the first 6,000 characters, cut at a sentence, and each says how much it read/);

  await clickRendered(renderedButton(view.draw(), "Save treatment"));
  /* The actual route holds the store lock; wait for its answer to reach the component, bounded. */
  for (let tick = 0; tick < 200 && view.updates.length === 0; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.match(flat(view.draw()), /Edit treatment/, `the save answered: ${flat(view.draw()).slice(-200)}`);
  assert.deepEqual(patches, [{ treatment }], "the draft is sent exactly as typed, untrimmed");
  assert.equal((await store.getProject(project.id)).treatment, treatment, "and stored byte for byte");
  assert.equal(view.updates.at(-1).treatment, treatment);
  assert.match(flat(view.draw()), /Edit treatment/, "the editor closes onto the saved treatment");
});

test("a treatment or brief past its limit says so and Save waits; the PATCH refuses the same with the limit named", async (context) => {
  const project = await store.createProject({ name: "Too long", brief: "A short brief." });
  const patches = serveProjectPatch(context, project.id);
  const view = await mountBrief(context, project);

  await clickRendered(renderedButton(view.draw(), "Paste a treatment"));
  textareaLabelled(view.draw(), "Treatment").props.onChange({ target: { value: "x".repeat(PROJECT_TREATMENT_MAX_CHARS + 1) } });
  const tree = view.draw();
  const limit = PROJECT_TREATMENT_MAX_CHARS.toLocaleString("en-US");
  const over = (PROJECT_TREATMENT_MAX_CHARS + 1).toLocaleString("en-US");
  assert.match(flat(tree), new RegExp(`The treatment is ${over} characters; it holds ${limit}\\. Shorten it to save\\. Nothing is cut for you\\.`));
  assert.equal(renderedButton(tree, "Save treatment").props.disabled, true);

  await clickRendered(renderedButton(view.draw(), "Edit"));
  const brief = textareaLabelled(view.draw(), "Creative brief");
  assert.equal(brief.props.maxLength, undefined, "the brief editor does not cut a paste either");
  brief.props.onChange({ target: { value: "b".repeat(PROJECT_BRIEF_MAX_CHARS + 1) } });
  assert.match(flat(view.draw()), /The brief is 4,001 characters; it holds 4,000/);
  assert.equal(renderedButton(view.draw(), "Save brief").props.disabled, true);
  assert.deepEqual(patches, [], "nothing was sent");

  const refused = await PATCH(new Request(`http://sandbox/api/projects/${project.id}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ treatment: "x".repeat(PROJECT_TREATMENT_MAX_CHARS + 1) }),
  }), { params: Promise.resolve({ projectId: project.id }) });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, new RegExp(`The treatment is ${over} characters; the limit is ${limit}`));
  assert.equal((await store.getProject(project.id)).treatment, undefined);
});

test("the board writer's concept box counts against the route's 6,000, sends a long concept whole and waits past it", async (context) => {
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-generate-panel"] });
  context.after(() => runtime.dispose());
  const { StoryboardGeneratePanel } = await runtime.load("@/components/storyboard/storyboard-generate-panel");
  const board = { panels: [] };
  const sent = [];
  context.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (options.method === "POST") {
      assert.equal(url, "/api/projects/p1/storyboard-board/generate");
      sent.push(JSON.parse(options.body));
      return Response.json({ panels: [], notes: [] }, { status: 201 });
    }
    assert.equal(url, "/api/projects/p1/storyboard-board");
    return Response.json({ board: null, staleSketchPanelIds: [], staleStillShotIds: [] });
  });
  const draw = () => runtime.render(StoryboardGeneratePanel, { projectId: "p1", brief: "", board, disabled: false, onGenerated() {} });
  const box = () => renderedNodes(draw(), (node) => node.type === "textarea")[0];
  assert.equal(box().props.maxLength, undefined, "no 2,000 stop in a box whose route takes 6,000");

  const concept = "A slow piece about one figure in a hall of glass. ".repeat(100).trim();
  assert.ok(concept.length > 2_000 && concept.length <= STORYBOARD_GENERATE_CONCEPT_MAX_CHARS);
  box().props.onChange({ target: { value: concept } });
  assert.match(flat(draw()), new RegExp(`${concept.length.toLocaleString("en-US")}/6,000 characters`));
  await clickRendered(renderedButton(draw(), "Write 9 panels"));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].concept, concept, "the whole concept reaches the route");

  box().props.onChange({ target: { value: "y".repeat(STORYBOARD_GENERATE_CONCEPT_MAX_CHARS + 1) } });
  assert.match(flat(draw()), /6,001\/6,000 characters\. Too long for the board writer/);
  assert.equal(renderedButton(draw(), "Write 9 panels").props.disabled, true);
});
