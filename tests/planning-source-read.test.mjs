/**
 * NO SILENT CUTS IN THE DIRECTOR'S PLANNING PASSES (#151).
 *
 * A project's treatment holds 20,000 characters and the treatment card, the
 * worlds and the casting room each read at most 6,000 of it, cut at a
 * sentence. That shortening is deliberate -- the brain is one shared context
 * -- but it was silent: a card read from the first third of a treatment looked
 * exactly like one read from all of it. Each pass now RECORDS how much it read
 * (on the board and on the pass record) and the planning results SHOW it.
 *
 * The routes run for real against the sandboxed store and cockpit database;
 * only the local brain's HTTP is answered here, and no render route exists on
 * this path.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { componentRuntime, renderedNodes, renderedText } from "./component-runtime.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const store = await import("@/lib/projects/store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { STORYBOARD_PLANNING_WORDS_MAX_CHARS } = await import("@/lib/projects/storyboard-board-types");
const { POST: treatmentCard } = await import("../app/api/projects/[projectId]/storyboard-board/treatment-card/route.ts");
const { POST: worlds } = await import("../app/api/projects/[projectId]/storyboard-board/concepts/route.ts");
const { POST: casting } = await import("../app/api/projects/[projectId]/storyboard-board/casting/route.ts");
const { POST: stylePicks } = await import("../app/api/projects/[projectId]/storyboard-board/style-picks/route.ts");

/* A treatment of whole sentences, well past what a planning pass reads. */
const TREATMENT = Array.from({ length: 400 }, (_, i) => `Movement ${String(i + 1).padStart(3, "0")} keeps the one figure in the light.`).join(" ");
const TAIL = "Movement 400 keeps the one figure in the light.";

const CARD = {
  logline: "One figure stays whole in the light.",
  frames: ["Dark", "Glass", "Held", "Whole"].map((title) => ({ title, picture: `${title}: the figure in the hall, lit from within.` })),
  arc: [{ movement: "Held", emotion: "a long exhale", seconds: 0 }],
  palette: [{ hex: "#e9d8a6", role: "the light that arrives" }],
  thinking: "Read as one figure.",
};
const WORLD = {
  title: "Glass Hall",
  tags: ["glass", "signal"],
  target: ["one figure", "a hall"],
  design: "A black hall of glass sheets, each lit from within, the figure small at the centre, dust in the beams, a pale point of light far down the axis where the hall ends in open air.",
  style: ["near-black", "warm signal light"],
  thinking: "The treatment is one hall.",
};
const PLACE = {
  name: "The hall",
  role: "Where every movement happens.",
  description: "A vast hall of translucent black glass sheets, overlapping like shields, a pale point of light far down the axis.",
  picture: "An establishing view down the axis of the hall, empty of people.",
};

function serveBrain(t, answer) {
  const prompts = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const pathname = new URL(url).pathname;
    if (pathname === "/props") return Response.json({ default_generation_settings: { n_ctx: 16384 } });
    if (pathname === "/tokenize") return Response.json({ tokens: [1, 2, 3] });
    assert.equal(pathname, "/v1/chat/completions", "only the local brain is called on a planning pass");
    const body = JSON.parse(init.body);
    prompts.push(body.messages.map((message) => message.content).join("\n"));
    return Response.json({ choices: [{ message: { content: JSON.stringify(answer) } }] });
  });
  return prompts;
}

async function projectWithBoard({ treatment = TREATMENT, look = false } = {}) {
  const created = await store.createProject({ name: `Read ${Math.random().toString(36).slice(2, 8)}`, castPolicy: "none" });
  await store.createStoryboardBoard(created.id, "A board");
  await store.updateProject(created.id, { treatment });
  if (look) {
    const saved = await store.updateStoryboardBoardStyleContract(created.id, {
      world: "a hall of black glass", staging: "one figure, small", light: "", filmLook: "near-black, warm signal light", tags: "glass", styleTags: "",
    });
    assert.equal(saved.outcome, "saved");
  }
  return store.getProject(created.id);
}

const call = (handler, projectId, body = {}) => handler(
  new Request(`http://sandbox/api/projects/${projectId}/storyboard-board`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ projectId }) },
);

function passResult(projectId, pass) {
  const row = cockpitDb().prepare("SELECT result_json FROM room_passes WHERE project_id = ? AND pass = ? ORDER BY ts DESC LIMIT 1").get(projectId, pass);
  assert.ok(row?.result_json, `the ${pass} pass left its record`);
  return JSON.parse(row.result_json);
}

function expectedRead() {
  const whole = TREATMENT.trim();
  assert.ok(whole.length > STORYBOARD_PLANNING_WORDS_MAX_CHARS * 2, "the fixture must be longer than a pass reads");
  const head = whole.slice(0, STORYBOARD_PLANNING_WORDS_MAX_CHARS);
  const readChars = head.slice(0, head.lastIndexOf(".") + 1).trim().length;
  return { readChars, totalChars: whole.length };
}

test("the treatment card records and returns how much of a long treatment it read", async (t) => {
  const project = await projectWithBoard();
  const prompts = serveBrain(t, CARD);
  const response = await call(treatmentCard, project.id);
  assert.equal(response.status, 200);
  const { card } = await response.json();
  const read = expectedRead();
  assert.deepEqual(card.sourceRead, read, "the card carries the read, not only the words");
  assert.deepEqual((await store.getProject(project.id)).storyboardBoard.treatmentCard.sourceRead, read, "and the stored card keeps it");
  assert.deepEqual(passResult(project.id, "treatment-card").read, read, "and the pass record keeps it");
  assert.ok(prompts.every((prompt) => !prompt.includes(TAIL)), "the part past the read never reached the brain, which is why it must be said");
});

test("the worlds record how much of the treatment every world was designed from", async (t) => {
  const project = await projectWithBoard();
  serveBrain(t, WORLD);
  const response = await call(worlds, project.id, { words: "" });
  assert.equal(response.status, 200);
  const { concepts } = await response.json();
  assert.ok(concepts.length > 0);
  const read = expectedRead();
  for (const concept of concepts) assert.deepEqual(concept.sourceRead, read);
  assert.equal(concepts[0].words.length, read.readChars, "the record of the words is what was read, not its first thousand characters");
  assert.deepEqual(passResult(project.id, "worlds").read, read);
});

test("the casting room records how much of the treatment the cards were read from", async (t) => {
  const project = await projectWithBoard({ look: true });
  serveBrain(t, { thinking: "One place.", people: [], places: [PLACE] });
  const response = await call(casting, project.id);
  assert.equal(response.status, 200);
  const { board } = await response.json();
  const read = expectedRead();
  assert.deepEqual(board.castingRead, read);
  assert.deepEqual(passResult(project.id, "casting").read, read);
});

test("a treatment the passes read whole is recorded as read whole", async (t) => {
  const short = "One figure stays in the light. The hall holds.";
  const project = await projectWithBoard({ treatment: short });
  serveBrain(t, CARD);
  const response = await call(treatmentCard, project.id);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).card.sourceRead, { readChars: short.length, totalChars: short.length });
});

test("the planning results show how much each pass read, in warm when it stopped short", async () => {
  const runtime = await componentRuntime();
  const { GuidedPlanningResults } = await runtime.load("@/components/guided/guided-table");
  const project = await projectWithBoard();
  const board = project.storyboardBoard;
  const partial = { readChars: 5_980, totalChars: 16_040 };
  const shown = (stage, nextBoard) => renderedText(runtime.render(GuidedPlanningResults, {
    stage: { table: stage }, project: { ...project, storyboardBoard: nextBoard }, characters: [], locations: [], busy: false,
    styleCards: null, drawing: [], castingPending: [],
    onLockStyle: async () => {}, onLockConcept: async () => {}, onDrawConcepts: async () => {},
    onDrawProof: async () => {}, onCreateOfficial: async () => {}, onSaveConcept: async () => {},
  })).replace(/\s+/g, " ");
  const withCard = { ...board, treatmentCard: { version: 1, ...CARD, sourceSha256: "a".repeat(64), sourceRead: partial, createdAt: "2026-09-14T00:00:00.000Z" } };
  assert.match(shown("board", withCard), /read 5,980 of 16,040 characters of the treatment/);
  const concept = { id: "w1", ...WORLD, angle: "one angle", words: "w", seed: 1, art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: "x", updatedAt: "x", sourceRead: partial };
  assert.match(shown("style", { ...board, concepts: [concept] }), /read 5,980 of 16,040 characters of the source/);
  const card = { id: "c1", kind: "place", ...PLACE, status: "proposed", proofConceptId: null, officialId: null, createdAt: "x", updatedAt: "x" };
  assert.match(shown("refs", { ...board, casting: [card], castingRead: partial }), /read 5,980 of 16,040 characters of the treatment/);
  assert.match(shown("refs", { ...board, casting: [card], castingRead: { readChars: 900, totalChars: 900 } }), /read all 900 characters of the treatment/);
  const badgeTone = (read) => {
    const tree = runtime.render(GuidedPlanningResults, {
      stage: { table: "refs" }, project: { ...project, storyboardBoard: { ...board, casting: [card], castingRead: read } }, characters: [], locations: [], busy: false,
      styleCards: null, drawing: [], castingPending: [],
      onLockStyle: async () => {}, onLockConcept: async () => {}, onDrawConcepts: async () => {},
      onDrawProof: async () => {}, onCreateOfficial: async () => {}, onSaveConcept: async () => {},
    });
    const [badge] = renderedNodes(tree, (node) => node.type === "span" && /^read /.test(renderedText(node).replace(/\s+/g, " ").trim()) && /border-/.test(String(node.props.className)));
    assert.ok(badge, "the read is a badge on the result");
    return String(badge.props.className);
  };
  assert.match(badgeTone(partial), /text-warm/, "a pass that stopped short is marked");
  assert.doesNotMatch(badgeTone({ readChars: 900, totalChars: 900 }), /text-warm/, "a whole read is not");
  runtime.dispose();
});

test("style picks refuse words past the planning limit instead of reading their start", async (t) => {
  const project = await projectWithBoard();
  serveBrain(t, { picks: [] });
  const over = await call(stylePicks, project.id, { concept: "x ".repeat(STORYBOARD_PLANNING_WORDS_MAX_CHARS).trim() + " gouache" });
  assert.equal(over.status, 400, "a longer description is refused, not cut to 2,000");
  assert.match((await over.json()).error, /characters; picking a style reads at most 6,000/);
  const brief = `${"A quiet piece about one figure in a hall of glass. ".repeat(60).trim()}`;
  assert.ok(brief.length > 2_000 && brief.length <= STORYBOARD_PLANNING_WORDS_MAX_CHARS);
  const whole = await call(stylePicks, project.id, { concept: brief });
  assert.equal(whole.status, 200, "a brief past the old 2,000 cut is read, not refused");
});
