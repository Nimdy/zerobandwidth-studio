/**
 * THE GLASS BOX SHOWS A FILM'S OWN STEP AND IS NAMED FOR WHAT IT IS (wave 2, FR6, 2026-11-23).
 *
 * On deploy 194 the Operations Glass Box over a Film read "No current evidence-epoch finding. Build the board: scenes,
 * shots, prompts, beat-sync." beside a stepper of AUDIO, DESIGN, STORYBOARD, KEYFRAMES, QA GATE, ANIMATE, EXPORT, while
 * the page and the Director's header said "Step 2 of 7 · Look". Its overview stays a read-only database read, so the
 * Director panel publishes the card's step it already reads, and the Glass Box shows that, with the Film's seven steps.
 * And its button and popover were labelled "AI Director": they are the flight check; the AI Director is the project
 * conversation.
 */
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, clickRendered, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mkProject } from "./helpers.mjs";

mock.module("react-dom", { namedExports: { createPortal: children => children } });
const flat = tree => renderedText(tree).replace(/\s+/g, " ").trim();
const MUSIC_PIPELINE = [["audio", "AUDIO", "done"], ["design", "DESIGN", "done"], ["storyboard", "STORYBOARD", "current"], ["keyframes", "KEYFRAMES", "pending"],
  ["gate", "QA GATE", "pending"], ["animate", "ANIMATE", "pending"], ["export", "EXPORT", "pending"]].map(([id, label, state]) => ({ id, label, state, findings: 0, blocks: 0 }));

function globals(context) {
  const saved = new Map();
  for (const [name, value] of Object.entries({ EventSource: class { close() {} }, document: { body: {} }, localStorage: { getItem: () => null, setItem() {} } })) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name)); Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  }
  context.after(() => { for (const [name, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else delete globalThis[name]; } });
  context.mock.method(globalThis, "setInterval", () => 1); context.mock.method(globalThis, "clearInterval", () => {});
}

/* The look step, built the way the Director panel's header builds it (`filmCardStep`). */
async function lookStep() {
  const { directorProgram } = await import("@/lib/director/program");
  const { filmCardStep } = await import("@/lib/director/film-next-step");
  const project = { ...mkProject([]), id: "film-glass", kind: "visual", song: null, targetDurationSeconds: 180, treatment: "She walks one road through the year." };
  const key = (fields) => ({ key: "", status: "ready", acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [], staleSummary: [],
    findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs: [], ...fields });
  const row = (stage, keys) => ({ stage, applicable: true, kind: stage, passVersion: "1", schemaVersion: 1, order: null, keyed: false, choosable: false, keysError: null, keys });
  const stages = [row("film-notes", [key({ status: "accepted", acceptedId: "n", acceptedVersion: 1 })]), row("film-look", [key({})])];
  return filmCardStep({ project, snapshot: null, stages, program: directorProgram(project, [], { planningStages: stages }), tab: "look" });
}

async function openBadge(context, { film, publish }) {
  globals(context);
  context.mock.method(globalThis, "fetch", async (url) => {
    const parsed = new URL(String(url), "http://sandbox");
    assert.equal(parsed.pathname, "/api/director", `only the overview is read, not ${parsed.pathname}`);
    return Response.json({ ledger: [], findings: [], pipeline: MUSIC_PIPELINE, project: { id: "film-glass", name: "Four Seasons", film }, stats: { open: 0, blocks: 0, rewarded: 0, corrected: 0 },
      evidenceEpoch: "fixture", review: { state: "complete", completedAt: "2026-11-23T12:00:00.000Z" }, brainOnline: true, qualityReview: null });
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, pathname: "/", clientModules: ["@/components/director/director-badge", "@/components/director/use-film-card-step"] });
  context.after(() => runtime.dispose());
  const store = await runtime.load("@/components/director/use-film-card-step");
  if (publish) store.publishFilmCardStep("film-glass", publish);
  const { DirectorBadge } = await runtime.load("@/components/director/director-badge"), draw = () => runtime.render(DirectorBadge, {});
  draw(); await runtime.flushEffects(); draw();
  const badge = renderedNodes(draw(), node => node.type === "button" && node.props["aria-label"] === "Operations Glass Box")[0];
  assert.ok(badge, "the header button is the Operations Glass Box");
  await clickRendered(badge);
  for (let tick = 0; tick < 6; tick++) { draw(); await runtime.flushEffects(); }
  return { tree: draw(), badge };
}
const nextMove = (tree) => flat(renderedNodes(tree, node => node.type === "div" && flat(node).startsWith("next move"))[0] ?? { props: {} });

test("over a Film, NEXT MOVE is the card's published step and the stepper is the Film's seven steps, never the music-video pipeline", async (context) => {
  const step = await lookStep();
  const { filmStepWords } = await import("@/lib/director/film-next-step");
  assert.equal(filmStepWords(step), "Step 2 of 7 · Look");
  const { tree } = await openBadge(context, { film: true, publish: step });
  const move = nextMove(tree);
  assert.ok(move.includes("Step 2 of 7 · Look") && move.includes(step.title), move);
  assert.doesNotMatch(flat(tree), /Build the board: scenes, shots, prompts, beat-sync/);
  const steps = renderedNodes(tree, node => node.props?.["data-glass-box-film-steps"] === "")[0];
  assert.ok(steps, "the Film's own stepper");
  assert.equal(flat(steps), "Story Look Cast and places Shot list Stills Motion Edit");
  assert.doesNotMatch(flat(tree), /QA GATE|STORYBOARD|ANIMATE/, "no music-video stage name");
});

test("over a Film with nothing published, NEXT MOVE says where the step is, in no music-video words", async (context) => {
  const { tree } = await openBadge(context, { film: true, publish: null });
  assert.match(nextMove(tree), /This film's next step is on its page and in the project Director conversation\./);
  assert.doesNotMatch(flat(tree), /Build the board|QA GATE/);
});

test("over any other project the pipeline and its coach line are unchanged", async (context) => {
  const { tree } = await openBadge(context, { film: false, publish: await lookStep() });
  assert.match(nextMove(tree), /Build the board: scenes, shots, prompts, beat-sync\./);
  assert.match(flat(tree), /QA GATE/);
});

test("the button and its popover are the Operations Glass Box and its flight check; 'AI Director' names only the project conversation", async (context) => {
  const { tree, badge } = await openBadge(context, { film: true, publish: null });
  assert.equal(badge.props["aria-label"], "Operations Glass Box");
  assert.match(badge.props.title, /^Operations Glass Box: the flight check\./);
  assert.match(flat(tree), /◈ flight check · Four Seasons/);
  assert.doesNotMatch(`${badge.props.title} ${badge.props["aria-label"]} ${flat(tree)}`, /AI Director/, "neither the button nor its popover is named the AI Director");
});
