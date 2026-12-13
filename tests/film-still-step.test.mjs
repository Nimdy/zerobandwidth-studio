import test from "node:test";
import assert from "node:assert/strict";
import { componentRuntime, renderedNodes, renderedText, clickRendered } from "./component-runtime.mjs";
import { mkProject, mkShot } from "./helpers.mjs";
import { artistDirection } from "./artist-direction-fixture.mjs";
import { directorProgram } from "@/lib/director/program";

/*
 * THE DIRECTOR LEADS STILLS (owner, 2026-11-18, on a freshly built 17-shot film: "the AI director is suppose to help
 * users through this... a NEW USER looking at this will be confused"). The sentences below are the film's own: its
 * accepted shot list predates the checks, so twelve stills said "A figure" and one "at a low angle".
 */
const { filmStillStep, filmStillWords } = await import("@/lib/director/film-still-step");

const SHOT_1 = "digital sensor recording, in ink black, smoke grey and ice blue An extreme wide shot of A figure moves deliberately through a corridor where walls ripple and static hangs in the air.";
const SHOT_2 = "Use Image 1 for the place: keep its layout, light, and surfaces.\n\ndigital sensor recording, in ink black, smoke grey and ice blue The woman is at the left third of the frame. A figure calculates each step over damp stone while suspended dust catches the faint ambient haze.";
const SHOT_5 = "digital sensor recording, in ink black, smoke grey and ice blue She steps closer to the threshold where interlocking charcoal stone panels and ice-blue metallic seams fill the frame at a low angle. A heavy vault entrance composed of interlocking charcoal stone panels and ice blue metallic seams.";
const HER = { form: "a woman", pronoun: "she" };

test("the Director names her where the film said 'A figure': her pronoun at a sentence's head, 'the woman' inside one, and says why", () => {
  const two = filmStillWords(SHOT_2, HER);
  assert.equal(two.text, SHOT_2.replace("A figure calculates", "She calculates"));
  assert.deepEqual(two.changes.map(change => [change.from, change.to]), [["A figure", "She"]]);
  assert.match(two.changes[0].why, /flat cut-out/);
  assert.match(two.text, /^Use Image 1 for the place: keep its layout, light, and surfaces\.\n\n/, "the composer's own line is untouched");
  const one = filmStillWords(SHOT_1, HER);
  assert.equal(one.text, SHOT_1.replace("of A figure moves", "of the woman moves"));
  assert.deepEqual(filmStillWords(SHOT_1, { form: "a man", pronoun: "he" }).changes.map(change => change.to), ["the man"]);
  assert.deepEqual(filmStillWords("A figure waits.", { form: "a small being of light", pronoun: "it" }).text, "The small being of light waits.", "no pronoun for it: the form's own noun");
});

test("an angle named by adjective is taken out, and nothing else in the sentence moves", () => {
  const five = filmStillWords(SHOT_5, HER);
  assert.equal(five.text, SHOT_5.replace(" at a low angle.", "."));
  assert.deepEqual(five.changes.map(change => [change.from, change.to]), [["at a low angle", ""]]);
  assert.match(five.changes[0].why, /eye level/);
});

test("without one cast person whose form the library records, the Director fixes nothing and says what needs the artist's words", () => {
  const unknown = filmStillWords(SHOT_2, null);
  assert.equal(unknown.text, SHOT_2);
  assert.deepEqual(unknown.changes, []);
  assert.equal(unknown.open[0].match, "A figure");
  assert.match(unknown.open[0].why, /Name the person/);
  for (const text of ["Her figure is lit from the side.", "She wears a figure-hugging black dress.", "The woman is at the left third of the frame. She calculates each step."]) {
    const words = filmStillWords(text, HER);
    assert.equal(words.text, text, text);
    assert.deepEqual([...words.changes, ...words.open], [], text);
  }
});

const ref = (filename) => ({ filename, subfolder: "fixture", type: "output" });
const film = (shots) => mkProject(shots);

test("the still step follows the open shot through its states, then the next shot, then Motion", () => {
  const fresh = [1, 2, 3].map(index => mkShot({ id: `s${index}`, index, label: `Shot ${index} words` }));
  let step = filmStillStep(film(fresh), "s2");
  assert.equal(step.kind, "direct");
  assert.equal(step.shot.id, "s2");
  assert.equal(step.next.id, "s3", "the next shot without a still follows the open one");
  assert.equal(step.drawn, 0); assert.equal(step.total, 3);
  assert.equal(filmStillStep(film([fresh[0], { ...fresh[1], stillDirection: artistDirection() }, fresh[2]]), "s2").kind, "draw");
  step = filmStillStep(film([fresh[0], { ...fresh[1], status: "queued" }, fresh[2]]), "s2");
  assert.equal(step.kind, "drawing"); assert.match(step.body, /shot 3/);
  step = filmStillStep(film([fresh[0], { ...fresh[1], keyframe: ref("s2.png") }, fresh[2]]), "s2");
  assert.equal(step.kind, "drawn"); assert.equal(step.next.id, "s3"); assert.equal(step.drawn, 1);
  step = filmStillStep(film([fresh[0], { ...fresh[1], keyframe: ref("s2.png") }, { ...fresh[2], keyframe: ref("s3.png") }]), "s3");
  assert.equal(step.next.id, "s1", "past the last shot, it wraps to the first still missing");
  step = filmStillStep(film(fresh.map(shot => ({ ...shot, keyframe: ref(`${shot.id}.png`) }))), "s1");
  assert.equal(step.kind, "done"); assert.equal(step.title, "All 3 stills are drawn");
  assert.equal(filmStillStep(film([]), null), null);
});

const words = node => renderedText(node).replace(/\s+/g, " ").trim();
const button = (tree, pattern) => renderedNodes(tree, node => node.type === "button" && pattern.test(words(node)))[0];

async function mount(t, { shot, characters, routes, project: extra = {} }) {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  const requests = [], updates = [], selected = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ method, url, body });
    return Response.json(routes(method, url, body));
  });
  let project = { ...mkProject([mkShot({ id: "s1", index: 1 }), shot, mkShot({ id: "s3", index: 3 })]), ...extra };
  const props = { project, characters, selectedShotId: shot.id, onSelectShot: id => selected.push(id), onProjectUpdated: next => { updates.push(next); }, onOpenStage() {} };
  const draw = () => runtime.render(FilmStillStep, props);
  async function until(pattern) {
    for (let tick = 0; tick < 200; tick += 1) {
      draw(); await runtime.flushEffects();
      if (pattern.test(words(draw()))) return draw();
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.match(words(draw()), pattern);
  }
  return { requests, updates, selected, until, draw };
}

const DRAFT = { version: 1, composition: { source: "location", text: "x" }, identities: [{ characterId: "c1", view: "source" }], subjectText: "", treatment: { mode: "reference", referenceInputIndex: 1, text: "" }, exactInstruction: SHOT_2 };
const BASE = "/api/projects/p/shots/s2/still-direction";
/* The words a card shows as the ones its press accepts: each paragraph's own text, in order, joined as an instruction joins them. */
const shownInstruction = node => renderedNodes(node, row => row.props?.["data-exact-text"] !== undefined).map(row => renderedText(row)).join("\n\n");
const shownParagraphs = (node, kind) => renderedNodes(node, row => row.props?.["data-exact-paragraph"] === kind);
const PLACE_LINE = "Use Image 1 for the place: keep its layout, light, and surfaces.";
const TREATMENT_LINE = "Retain the rendering treatment and appearance of Image 2.";
/* A studio line at the head AND between the artist's paragraphs, so the order is tested, not only the presence. */
const MIXED = `${PLACE_LINE}\n\nA figure waits at the far rail of the jetty, her collar turned up.\n\n${TREATMENT_LINE}\n\nThe lake lies flat and grey under low cloud.`;
const MIXED_FIXED = MIXED.replace("A figure waits", "She waits");
const preview = (body, id = "1") => ({ preview: { expected: body.expected, draft: body.draft, previewSha256: `sha-${id}`,
  direction: { revision: `rev-${id}`, exactInstruction: body.draft.exactInstruction, inputs: [{ role: "composition", origin: { kind: "location", locationId: "l1", view: "medium" }, ref: ref("place.png"), sha256: "a".repeat(64), byteLength: 1 }] } } });

/*
 * EXACT CONSENT (Completion Matrix P0 gap 5, 2026-11-23). The card showed `artistAuthoredInstruction`, which drops the
 * composer's "Use Image 1 for the place…" line, while its one press accepted the preview with that line bound. The shown
 * words are now the preview's exact instruction, every paragraph in order, and the studio's own lines are marked.
 */
function assertShowsExactly(box, bound, what) {
  assert.equal(shownInstruction(box), bound, `${what} shows the exact bound bytes, every paragraph in order`);
  assert.deepEqual(shownParagraphs(box, "studio").map(words), [`Added by the studio ${PLACE_LINE}`, `Added by the studio ${TREATMENT_LINE}`],
    `${what} marks each studio line plainly, where it sits`);
  const own = shownParagraphs(box, "words");
  assert.deepEqual(own.map(row => shownInstruction(row)), [MIXED_FIXED.split("\n\n")[1], MIXED_FIXED.split("\n\n")[3]], `${what} shows the artist's words as written`);
  for (const row of own) assert.doesNotMatch(String(row.props.className), /text-muted/, `${what} keeps the artist's words in the card's own type`);
  for (const row of shownParagraphs(box, "studio")) assert.match(String(row.props.className), /text-muted/, `${what} mutes the studio's lines`);
}

test("mounted, the card shows every paragraph its press accepts, byte for byte and in order, with the studio's own lines marked rather than hidden", async t => {
  const shot = { ...mkShot({ id: "s2", index: 2, label: "The Jetty" }), castMemberIds: ["c1"] };
  const page = await mount(t, { shot, characters: [{ id: "c1", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
    routes: (method, url, body) => {
      if (url === BASE && method === "GET") return { draft: { ...DRAFT, exactInstruction: MIXED }, expected: "exp-1" };
      if (url === BASE && method === "POST") return preview(body);
      if (url === BASE && method === "PUT") return { project: mkProject([mkShot({ id: "s1", index: 1 }), { ...shot, stillDirection: artistDirection() }, mkShot({ id: "s3", index: 3 })]), accepted: { revision: "rev-1" } };
      if (url === "/api/projects/p/shots/s2/keyframe/render/artist") return { shot: { ...shot, status: "queued" }, runId: "run-1" };
      throw new Error(`unexpected ${method} ${url}`);
    } });
  const tree = await page.until(/The Director changed/);
  const box = renderedNodes(tree, node => node.props?.["data-film-still-words"] !== undefined)[0];
  assert.equal(page.requests[1].body.draft.exactInstruction, MIXED_FIXED, "the preview is of the Director's fixed words");
  assertShowsExactly(box, MIXED_FIXED, "the card");
  await clickRendered(button(tree, /^Use these words and draw it/));
  const put = page.requests.find(row => row.method === "PUT");
  assert.equal(put.body.draft.exactInstruction, shownInstruction(box), "the press accepts exactly the words the card showed");
  assert.equal(put.body.previewSha256, "sha-1");
});

test("mounted, each batch row shows every paragraph the batch press accepts for it, byte for byte and in order, with the studio's own lines marked", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  const done = { ...mkShot({ id: "s1", index: 1, label: "Descent" }), keyframe: ref("s1.png"), castMemberIds: ["c1"] };
  const rows = [2, 3].map(index => ({ ...mkShot({ id: `s${index}`, index, label: `Shot ${index}` }), castMemberIds: ["c1"] }));
  const project = mkProject([done, ...rows]);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ method, url, body });
    const id = /shots\/([^/]+)\/still-direction/.exec(url)?.[1];
    if (id && method === "GET") return Response.json({ draft: { ...DRAFT, exactInstruction: MIXED }, expected: `exp-${id}` });
    if (id && method === "POST") return Response.json(preview(body, id));
    if (id && method === "PUT") return Response.json({ project, accepted: { revision: `rev-${id}` } });
    if (url === "/api/projects/p/shots/render-all") return Response.json({ phase: "keyframes", admitted: body.shotIds.map(shotId => ({ shotId, label: shotId, runId: `run-${shotId}` })), refused: [], project });
    throw new Error(`unexpected ${method} ${url}`);
  });
  const props = { project, characters: [{ id: "c1", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
    selectedShotId: "s1", onSelectShot() {}, onProjectUpdated() {}, onOpenStage() {} };
  const draw = () => runtime.render(FilmStillStep, props);
  async function until(pattern) {
    for (let tick = 0; tick < 200; tick += 1) { draw(); await runtime.flushEffects(); if (pattern.test(words(draw()))) return draw(); await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.match(words(draw()), pattern);
  }
  await clickRendered(button(draw(), /^Review all 2 remaining stills$/));
  const tree = await until(/2 ready to draw/);
  const shown = {};
  for (const id of ["s2", "s3"]) {
    const row = renderedNodes(tree, node => node.props?.["data-batch-shot"] === id)[0];
    const box = renderedNodes(row, node => node.props?.["data-film-still-words"] !== undefined)[0];
    assertShowsExactly(box, MIXED_FIXED, `shot ${id}'s row`);
    shown[id] = shownInstruction(box);
  }
  await clickRendered(button(tree, /^Accept these 2 and draw them · 2 stills on the GPU$/));
  await until(/2 stills queued/);
  assert.deepEqual(requests.find(row => row.url === "/api/projects/p/shots/render-all").body.expectedDirectionRevisions, { s2: "rev-s2", s3: "rev-s3" },
    "each still is drawn from the revision its row showed");
  assert.deepEqual(requests.filter(row => row.method === "PUT").map(row => [row.url, row.body.draft.exactInstruction, row.body.previewSha256]),
    [["/api/projects/p/shots/s2/still-direction", shown.s2, "sha-s2"], ["/api/projects/p/shots/s3/still-direction", shown.s3, "sha-s3"]],
    "the batch press accepts, for each shot, exactly the words its row showed");
});

test("mounted, the card previews the Director's fixed words with the shot's pictures, and one press accepts exactly that preview and draws one still", async t => {
  const shot = { ...mkShot({ id: "s2", index: 2, label: "Tactile Navigation" }), castMemberIds: ["c1"] };
  const page = await mount(t, { shot, characters: [{ id: "c1", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
    routes: (method, url, body) => {
      if (url === BASE && method === "GET") return { draft: DRAFT, expected: "exp-1", status: "unreviewed" };
      if (url === BASE && method === "POST") return { preview: { expected: "exp-1", draft: body.draft, previewSha256: "sha-1",
        direction: { exactInstruction: body.draft.exactInstruction, inputs: [{ role: "composition", origin: { kind: "location", locationId: "l1", view: "medium" }, ref: ref("place.png"), sha256: "a".repeat(64), byteLength: 1 }] } } };
      if (url === BASE && method === "PUT") return { project: mkProject([mkShot({ id: "s1", index: 1 }), { ...shot, stillDirection: artistDirection() }, mkShot({ id: "s3", index: 3 })]), accepted: { revision: "rev-1" } };
      if (url === "/api/projects/p/shots/s2/keyframe/render/artist") return { shot: { ...shot, status: "queued" }, runId: "run-1" };
      throw new Error(`unexpected ${method} ${url}`);
    } });
  const tree = await page.until(/The Director changed/);
  const [picture] = renderedNodes(tree, node => node.type === "img" && node.props.alt?.startsWith("Picture 1:"));
  assert.ok(picture, "the picture it starts from is shown");
  const shown = new URL(picture.props.src, "http://sandbox").searchParams;
  assert.deepEqual([shown.get("filename"), shown.get("w")], ["place.png", "320"], "a 128 px picture is a thumbnail");
  assert.match(words(tree), /She calculates each step/);
  assert.equal(renderedNodes(tree, node => node.props?.["data-film-still-framing"] !== undefined).length, 1,
    "a still drawn from the place's picture says the plan's stand, facing and size are not guaranteed (P0 #2)");
  assert.equal(shownInstruction(renderedNodes(tree, node => node.props?.["data-film-still-words"] !== undefined)[0]), SHOT_2.replace("A figure calculates", "She calculates"),
    "the composer's own place line is shown with the words, because the press accepts it too");
  assert.match(words(tree), /The Director changed “ ?A figure ?” to “ ?She ?”/);
  assert.equal(page.requests[1].body.draft.exactInstruction, SHOT_2.replace("A figure calculates", "She calculates"), "the server previews the fixed words, not the recorded ones");
  await clickRendered(button(tree, /^Use these words and draw it/));
  assert.deepEqual(page.requests.slice(2).map(row => [row.method, row.url, row.body]), [
    ["PUT", BASE, { expected: "exp-1", draft: { ...DRAFT, exactInstruction: SHOT_2.replace("A figure calculates", "She calculates") }, previewSha256: "sha-1" }],
    ["POST", "/api/projects/p/shots/s2/keyframe/render/artist", { expectedDirectionRevision: "rev-1" }],
  ], "accept the exact preview, then draw from the revision it accepted");
  assert.equal(page.updates.at(-1).shots.find(row => row.id === "s2").status, "queued");
});

test("mounted, a phrase the Director cannot fix keeps the press off and points at the artist's own words; nothing is accepted", async t => {
  const shot = { ...mkShot({ id: "s2", index: 2, label: "Tactile Navigation" }), castMemberIds: [] };
  const page = await mount(t, { shot, characters: [],
    routes: (method, url, body) => {
      if (url === BASE && method === "GET") return { draft: DRAFT, expected: "exp-1" };
      if (url === BASE && method === "POST") return { preview: { expected: "exp-1", draft: body.draft, previewSha256: "sha-1", direction: { exactInstruction: body.draft.exactInstruction, inputs: [] } } };
      throw new Error(`unexpected ${method} ${url}`);
    } });
  const tree = await page.until(/Name the person/);
  assert.equal(renderedNodes(tree, node => node.props?.["data-film-still-framing"] !== undefined).length, 0, "no place picture, no framing line");
  assert.equal(button(tree, /^Use these words and draw it/).props.disabled, true);
  assert.ok(button(tree, /^Change the words myself$/));
  await clickRendered(button(tree, /^Skip to shot 3$/));
  assert.deepEqual(page.selected, ["s3"]);
  assert.deepEqual(page.requests.map(row => row.method), ["GET", "POST"], "reading and previewing only");
});

test("led by the Director, the stills deck keeps its batch and leaves the review press to the step card", async t => {
  const runtime = await componentRuntime({ clientModules: ["@/components/project-render-queue"] }); t.after(() => runtime.dispose());
  const { ProjectRenderQueue } = await runtime.load("@/components/project-render-queue");
  const project = mkProject([1, 2].map(index => mkShot({ id: `s${index}`, index })));
  const controller = { busy: null, watch: null, landed: 0, failed: [], refused: [], summary: null, run: async () => null };
  const led = runtime.render(ProjectRenderQueue, { project, onProjectUpdated() {}, only: "keyframes", controller, selectedShotId: "s1", onReview() {}, ledByDirector: true });
  assert.equal(renderedNodes(led, node => node.type === "button" && /^Review /.test(words(node))).length, 0);
  assert.equal(renderedNodes(led, node => node.props?.["data-still-review"] !== undefined).length, 0);
  assert.ok(button(led, /^Generate all stills/));
  const alone = runtime.render(ProjectRenderQueue, { project, onProjectUpdated() {}, only: "keyframes", controller, selectedShotId: "s1", onReview() {} });
  assert.equal(renderedNodes(alone, node => node.type === "button" && /^Review /.test(words(node))).length, 1);
});

/* The Director's panel on Still: the step card's shot in one line, the production record folded under it. */
test("mounted on Still, the Director's panel names the step card's shot and folds its production record, instead of the generic next step", async context => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "EventSource");
  class Events { constructor(url) { this.url = url; } close() {} }
  Object.defineProperty(globalThis, "EventSource", { configurable: true, writable: true, value: Events });
  context.after(() => { if (original) Object.defineProperty(globalThis, "EventSource", original); else delete globalThis.EventSource; });
  context.mock.method(globalThis, "setInterval", () => 1);
  context.mock.method(globalThis, "clearInterval", () => {});
  const SHA = "a".repeat(64);
  const project = { ...mkProject([1, 2, 3].map(index => mkShot({ id: `s${index}`, index, label: ["Descent", "Tactile Navigation", "Dormant Signals"][index - 1] }))), id: "film-p",
    kind: "visual", song: null, targetDurationSeconds: 120, treatment: "Bandwidth walks the tunnels.", brief: "",
    directorStoryAdoption: { version: 1, proposalMessageId: "m1", contentSha: SHA, sourceSha: SHA, userMessageId: "u1", requestId: "r1", adoptedAt: "2026-11-16T09:00:00.000Z", planningJobId: "j" } };
  const GENERIC = "Some opening images are still missing. Review the current outputs and recorded jobs before authorizing further generation.";
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, story: null, assets: null,
    production: { stillCount: 0, clipCount: 0, nextStep: GENERIC, shots: project.shots.map(shot => ({ id: shot.id, label: shot.label, index: shot.index, still: null, clip: null })) } } };
  context.mock.method(globalThis, "fetch", async (url) => {
    const path = new URL(String(url), "http://sandbox").pathname;
    if (path === "/api/projects/film-p/director") return Response.json({ ...snapshot, project });
    if (path === "/api/projects/film-p/director/proposals") return Response.json({ proposals: [] });
    if (path === "/api/projects/film-p") return Response.json({ project });
    return Response.json({});
  });
  const runtime = await componentRuntime({ mountEffects: true, memoizeHooks: true, clientModules: ["@/components/director/use-director-conversation"] });
  context.after(() => runtime.dispose());
  const { DirectorChat } = await runtime.load("@/components/director-chat");
  const panel = tab => () => runtime.render(() => ({ type: DirectorChat, props: { project, selectedShot: project.shots[1], onClearSelection() {}, onProjectUpdated() {}, showHeader: false,
    filmCard: tab ? { stages: [], program: directorProgram(project, [], { planningStages: [] }), tab } : null } }), {});
  const settle = async draw => { for (let i = 0; i < 6; i++) { draw(); await runtime.flushEffects(); await new Promise(resolve => setImmediate(resolve)); } return draw(); };
  const still = await settle(panel("still"));
  /* The panel's one strip names the same step and takes the artist to it; the production record is under its Details. */
  const strip = tree => renderedNodes(tree, node => node.props?.["data-director-now"] !== undefined)[0];
  assert.match(words(strip(still)), /^Your turn Shot 2 of 3 · Tactile Navigation Show me/);
  const recordIn = tree => renderedNodes(renderedNodes(tree, node => node.props?.["data-director-details"] !== undefined)[0], node => node.props?.["aria-label"] === "Current production review").length;
  assert.equal(recordIn(still), 1, "the production record stays one press away");
  /* On Board the film's card leads too: the strip names the card's own step, never the generic production line. */
  const board = await settle(panel("board"));
  assert.match(words(strip(board)), /^Your turn \S/, "the card's step, named");
  assert.doesNotMatch(words(strip(board)).split("Details")[0], /authorizing further generation/);
  assert.equal(recordIn(board), 1);
  const elsewhere = await settle(panel(null));
  assert.equal(strip(elsewhere).props["data-director-now"], "ready", "without a step on the page the panel asks for nothing");
});

test("mounted, the remaining stills are reviewed together: one press accepts every shown preview and queues the drawable ones in one batch, never a shot that needs the artist's words", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  const done = { ...mkShot({ id: "s1", index: 1, label: "Descent" }), keyframe: ref("s1.png"), castMemberIds: ["c1"] };
  const reviewed = { ...mkShot({ id: "s2", index: 2, label: "Tactile" }), castMemberIds: ["c1"], stillDirection: artistDirection() };
  const fixable = { ...mkShot({ id: "s3", index: 3, label: "Dormant" }), castMemberIds: ["c1"] };
  const nobody = { ...mkShot({ id: "s4", index: 4, label: "Approach" }), castMemberIds: [] };
  const project = mkProject([done, reviewed, fixable, nobody]);
  const requests = [];
  const base = id => `/api/projects/p/shots/${id}/still-direction`;
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ method, url, body });
    const id = /shots\/([^/]+)\/still-direction/.exec(url)?.[1];
    if (id === "s2" && method === "GET") return Response.json({ draft: null, expected: "exp-s2", accepted: reviewed.stillDirection, status: "ready" });
    if (id && method === "GET") return Response.json({ draft: { ...DRAFT, exactInstruction: SHOT_2 }, expected: `exp-${id}` });
    if (id && method === "POST") return Response.json({ preview: { expected: body.expected, draft: body.draft, previewSha256: `sha-${id}`,
      direction: { revision: `rev-${id}`, exactInstruction: body.draft.exactInstruction, inputs: [{ role: "composition", origin: { kind: "location", locationId: "l1", view: "medium" }, ref: ref("place.png"), sha256: "a".repeat(64), byteLength: 1 }] } } });
    if (id && method === "PUT") return Response.json({ project, accepted: { revision: `rev-${id}` } });
    if (url === "/api/projects/p/shots/render-all") return Response.json({ phase: "keyframes", admitted: body.shotIds.map(shotId => ({ shotId, label: shotId, runId: `run-${shotId}` })), refused: [], project });
    throw new Error(`unexpected ${method} ${url}`);
  });
  const props = { project, characters: [{ id: "c1", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
    selectedShotId: "s1", onSelectShot() {}, onProjectUpdated() {}, onOpenStage() {} };
  const draw = () => runtime.render(FilmStillStep, props);
  async function until(pattern) {
    for (let tick = 0; tick < 200; tick += 1) { draw(); await runtime.flushEffects(); if (pattern.test(words(draw()))) return draw(); await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.match(words(draw()), pattern);
  }
  await clickRendered(button(draw(), /^Review all 3 remaining stills$/));
  const tree = await until(/2 ready to draw · 1 needs your words first/);
  assert.match(words(tree), /Shot 4 · Approach needs your words/);
  const press = button(tree, /^Accept these 2 and draw them · 2 stills on the GPU$/);
  assert.ok(press && !press.props.disabled);
  await clickRendered(press);
  await until(/2 stills queued/);
  const writes = requests.filter(row => row.method !== "GET" && !(row.method === "POST" && row.url.endsWith("/still-direction")));
  assert.deepEqual(writes.map(row => [row.method, row.url, row.body]), [
    ["PUT", base("s3"), { expected: "exp-s3", draft: { ...DRAFT, exactInstruction: SHOT_2.replace("A figure calculates", "She calculates") }, previewSha256: "sha-s3" }],
    ["POST", "/api/projects/p/shots/render-all", { phase: "keyframes", shotIds: ["s2", "s3"], expectedDirectionRevisions: { s2: reviewed.stillDirection.revision, s3: "rev-s3" } }],
  ], "the fixable shot is accepted exactly as shown, then the two drawable shots are queued in one batch, each bound to the revision its row showed; the shot needing words is never drawn");
  assert.deepEqual(requests.filter(row => row.url.includes("/s2/still-direction")).map(row => row.method), ["GET"],
    "an already reviewed shot is read back to be shown, never accepted again");
  const s2 = renderedNodes(tree, node => node.props?.["data-batch-shot"] === "s2")[0];
  assert.equal(shownInstruction(s2), reviewed.stillDirection.exactInstruction, "and its row shows the accepted words it draws");
});

/*
 * EVERY PRESS BINDS WHAT IT SHOWED (Completion Matrix P0 #5, 2026-11-27). A row shows the whole instruction, however
 * long, and every picture with its SHA-256; the draw names per shot the revision its row showed; a shot whose accepted
 * revision is not the one shown is refused for itself and named, and the others still queue.
 */
test("mounted, the batch draws each still from the revision its row showed, and a shot refused for a moved direction is named while the others queue", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  const LONG = Array.from({ length: 12 }, (_, index) => `Paragraph ${index + 1}: ${"the lake lies flat and grey under low cloud, ".repeat(6).trim()}`).join("\n\n");
  const picture = { role: "composition", origin: { kind: "location", locationId: "l1", view: "medium" }, ref: ref("place.png"), sha256: "b".repeat(64), byteLength: 9 };
  const done = { ...mkShot({ id: "s1", index: 1, label: "Descent" }), keyframe: ref("s1.png"), castMemberIds: ["c1"] };
  const accepted = { ...mkShot({ id: "s2", index: 2, label: "Moved" }), castMemberIds: ["c1"], stillDirection: artistDirection([picture], LONG) };
  const mismatched = { ...mkShot({ id: "s3", index: 3, label: "Mismatch" }), castMemberIds: ["c1"] };
  const fine = { ...mkShot({ id: "s5", index: 5, label: "Fine" }), castMemberIds: ["c1"] };
  const project = mkProject([done, accepted, mismatched, fine]);
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    const method = options.method ?? "GET", body = options.body ? JSON.parse(options.body) : null;
    requests.push({ method, url, body });
    const id = /shots\/([^/]+)\/still-direction/.exec(url)?.[1];
    if (id === "s2" && method === "GET") return Response.json({ draft: null, expected: "exp-s2", accepted: accepted.stillDirection, status: "ready" });
    if (id && method === "GET") return Response.json({ draft: { ...DRAFT, exactInstruction: MIXED }, expected: `exp-${id}` });
    if (id && method === "POST") return Response.json(preview(body, id));
    /* The server accepted something other than what s3's row showed: that shot is refused, never drawn. */
    if (id && method === "PUT") return Response.json({ project, accepted: { revision: id === "s3" ? "rev-other" : `rev-${id}` } });
    if (url === "/api/projects/p/shots/render-all") return Response.json({ phase: "keyframes", project,
      admitted: body.shotIds.filter(shotId => shotId !== "s2").map(shotId => ({ shotId, label: shotId, runId: `run-${shotId}` })),
      refused: [{ shotId: "s2", label: "Shot 2", reason: "The displayed accepted direction changed. Reload and review the current direction before rendering." }] });
    throw new Error(`unexpected ${method} ${url}`);
  });
  const props = { project, characters: [{ id: "c1", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
    selectedShotId: "s1", onSelectShot() {}, onProjectUpdated() {}, onOpenStage() {} };
  const draw = () => runtime.render(FilmStillStep, props);
  async function until(pattern) {
    for (let tick = 0; tick < 200; tick += 1) { draw(); await runtime.flushEffects(); if (pattern.test(words(draw()))) return draw(); await new Promise(resolve => setTimeout(resolve, 10)); }
    assert.match(words(draw()), pattern);
  }
  await clickRendered(button(draw(), /^Review all 3 remaining stills$/));
  const tree = await until(/3 ready to draw/);
  const row = renderedNodes(tree, node => node.props?.["data-batch-shot"] === "s2")[0];
  assert.equal(shownInstruction(row), LONG, "the accepted row shows its whole instruction, every paragraph, unclamped");
  assert.deepEqual(renderedNodes(row, node => node.props?.["data-batch-input-sha"] !== undefined).map(node => [node.props["data-batch-input-sha"], node.props.href.includes("w=")]),
    [["b".repeat(64), false]], "and every picture it binds, by SHA-256, opening at full size");
  assert.equal(renderedNodes(row, node => node.props?.["data-batch-revision"] !== undefined)[0].props["data-batch-revision"], accepted.stillDirection.revision);

  await clickRendered(button(tree, /^Accept these 3 and draw them · 3 stills on the GPU$/));
  const after = await until(/1 still queued/);
  const render = requests.filter(entry => entry.url === "/api/projects/p/shots/render-all");
  assert.equal(render.length, 1);
  assert.deepEqual(render[0].body, { phase: "keyframes", shotIds: ["s2", "s5"], expectedDirectionRevisions: { s2: accepted.stillDirection.revision, s5: "rev-s5" } },
    "the mismatched shot is left out; the rest name the revision each row showed");
  assert.match(words(after), /Not drawn: Shot 3: What was accepted differs from what was shown\. Nothing was drawn for it; read the shot again\. · Shot 2: The displayed accepted direction changed\./,
    "each refused shot is named with its reason");
});

/* --------------------------------------------------------------------------------------------- the film's outfits */

const filmStillStepModule = await import("@/lib/director/film-still-step");
const { filmOutfitSentence } = filmStillStepModule;

test("the outfit is one last sentence in the person's pronoun, tidied of empty list items, and never added twice", () => {
  assert.equal(filmOutfitSentence("ripped black denim jacket, faded green band tee, olive corduroy pants, scuffed combat boots, , torn flannel underneath, fingerless gloves,", "she"),
    "She wears ripped black denim jacket, faded green band tee, olive corduroy pants, scuffed combat boots, torn flannel underneath, fingerless gloves.");
  assert.equal(filmOutfitSentence("a grey coat", "he"), "He wears a grey coat.");
  assert.equal(filmOutfitSentence("matching robes.", "they"), "They wear matching robes.");
  const words = filmStillWords(SHOT_2, HER, "black cargo pants, a white sleeveless top, black boots");
  assert.equal(words.text, `${SHOT_2.replace("A figure calculates", "She calculates")}\n\nShe wears black cargo pants, a white sleeveless top, black boots.`, "the fixes first, the outfit last");
  assert.equal(words.added, "She wears black cargo pants, a white sleeveless top, black boots.");
  assert.equal(filmStillWords(words.text, HER, "black cargo pants, a white sleeveless top, black boots").added, null, "already there: not added again");
  assert.equal(filmStillWords(SHOT_2, null, "black boots").added, null, "without one cast person whose form is known, no outfit is added");
});

test("a close shot's still names the outfit above the waist, a medium one leaves out only the feet, and each says what it left out; a wide one names it all (§8cs)", () => {
  const { filmOutfitForSize } = filmStillStepModule;
  const outfit = "an olive canvas field jacket over a cream knit sweater, dark jeans and brown leather walking boots";
  const close = filmStillWords(SHOT_2, HER, outfit, "close");
  assert.equal(close.added, "She wears an olive canvas field jacket over a cream knit sweater.");
  assert.equal(close.left, "dark jeans and brown leather walking boots");
  assert.ok(close.text.endsWith("She wears an olive canvas field jacket over a cream knit sweater."), "still the last sentence");
  /* Take 4, 2026-11-20: without the legs named, a medium drew olive or black trousers; with "and dark jeans", jeans 8 of 8. */
  const medium = filmStillWords(SHOT_2, HER, outfit, "medium");
  assert.equal(medium.added, "She wears an olive canvas field jacket over a cream knit sweater and dark jeans.", "exactly the measured words");
  assert.equal(medium.left, "brown leather walking boots");
  for (const size of ["wide", "unset", null]) {
    const words = filmStillWords(SHOT_2, HER, outfit, size);
    assert.equal(words.added, `She wears ${outfit}.`, String(size)); assert.equal(words.left, null);
  }
  assert.deepEqual(filmOutfitForSize("black cargo pants, a white sleeveless top, black boots", "close"), { text: "a white sleeveless top", left: "black cargo pants and black boots" });
  assert.deepEqual(filmOutfitForSize("a long coat over jeans, a red scarf", "close"), { text: "a long coat and a red scarf", left: "jeans" });
  assert.deepEqual(filmOutfitForSize("a long coat over jeans, a red scarf, black boots", "medium"), { text: "a long coat over jeans and a red scarf", left: "black boots" });
  assert.deepEqual(filmOutfitForSize("a black and white striped shirt, grey trousers", "close"), { text: "a black and white striped shirt", left: "grey trousers" }, "an 'and' inside a garment stays");
  assert.deepEqual(filmOutfitForSize("a black and white striped shirt, grey trousers", "medium"), { text: "a black and white striped shirt, grey trousers", left: null }, "nothing on the feet: a medium names it all");
  assert.deepEqual(filmOutfitForSize("black boots", "close"), { text: "black boots", left: null }, "nothing above the waist: the outfit is named as it is");
  const accepted = `${SHOT_2.replace("A figure calculates", "She calculates")}\n\nShe wears ${outfit}.`;
  const again = filmStillWords(accepted, HER, outfit, "close");
  assert.equal(again.text.match(/She wears/g).length, 1, "words accepted with the whole outfit get the shown part in its place, not a second sentence");
  assert.ok(again.text.endsWith("She wears an olive canvas field jacket over a cream knit sweater."));
});

test("PUT film-outfits saves the artist's words for a cast person, clears them, and refuses a stranger, a name and a second line", async () => {
  const store = await import("@/lib/projects/store");
  const { PUT } = await import("@/app/api/projects/[projectId]/film-outfits/route");
  const { readFile, writeFile } = await import("node:fs/promises");
  const path = await import("node:path");
  const person = { id: `c-${Math.random().toString(36).slice(2, 8)}`, name: "Bandwidth" };
  const created = await store.createProject({ name: `Outfit ${Math.random().toString(36).slice(2, 8)}`, castPolicy: "single" });
  const shot = await store.addShot(created.id, { label: "One" });
  /* Casting through the store needs a hashed Source Artifact; this route only reads who is cast, so the isolated
     sandbox's own record is given its cast directly. */
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await readFile(file, "utf8"));
  const row = db.projects.find(project => project.id === created.id);
  row.shots.find(candidate => candidate.id === shot.id).castMemberIds = [person.id];
  row.castDescriptors = { [person.id]: { name: person.name, description: "" } };
  await writeFile(file, JSON.stringify(db));
  const put = body => PUT(new Request(`http://sandbox/api/projects/${created.id}/film-outfits`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId: created.id }) });
  let response = await put({ characterId: person.id, text: "  black cargo pants, black boots  ", source: { kind: "canvas-look", lookId: "look-1" } });
  assert.equal(response.status, 200, await response.clone().text());
  let saved = (await store.getProject(created.id)).filmOutfits[person.id];
  assert.deepEqual([saved.text, saved.source], ["black cargo pants, black boots", { kind: "canvas-look", lookId: "look-1" }]);
  assert.equal((await put({ characterId: "someone-else", text: "a coat" })).status, 409, "only a person cast in this film");
  assert.equal((await put({ characterId: person.id, text: `${person.name}'s black boots` })).status, 400, "a name is drawn as lettering");
  assert.equal((await put({ characterId: person.id, text: "boots\nand a hat" })).status, 400, "one line");
  saved = (await store.getProject(created.id)).filmOutfits[person.id];
  assert.equal(saved.text, "black cargo pants, black boots", "a refused write changes nothing");
  response = await put({ characterId: person.id, text: null });
  assert.equal(response.status, 200);
  assert.equal((await store.getProject(created.id)).filmOutfits[person.id], undefined, "cleared");
});

test("mounted, the card shows the person's outfit row; a Canvas look is one press, Use this outfit saves it, and the still's words end with it", async t => {
  const shot = { ...mkShot({ id: "s2", index: 2, label: "Tactile Navigation" }), castMemberIds: ["c1"] };
  const looks = [{ id: "look-a", name: "Look", description: "ripped black denim jacket, faded green band tee, , combat boots,", image: null }];
  const characters = [{ id: "c1", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" }, looks }];
  const page = await mount(t, { shot, characters,
    routes: (method, url, body) => {
      if (url === BASE && method === "GET") return { draft: DRAFT, expected: "exp-1" };
      if (url === BASE && method === "POST") return { preview: { expected: "exp-1", draft: body.draft, previewSha256: "sha-1", direction: { exactInstruction: body.draft.exactInstruction, inputs: [] } } };
      if (url === "/api/projects/p/film-outfits" && method === "PUT") return { project: { ...mkProject([shot]), filmOutfits: { c1: { version: 1, text: body.text, source: body.source, updatedAt: "now" } } } };
      throw new Error(`unexpected ${method} ${url}`);
    } });
  let tree = await page.until(/Not set, so what she wears changes from shot to shot/);
  await clickRendered(button(tree, /^Set the outfit$/));
  await clickRendered(button(page.draw(), /^Look 1$/));
  await clickRendered(button(page.draw(), /^Use this outfit · no GPU$/));
  assert.deepEqual(page.requests.filter(row => row.method === "PUT").map(row => row.body),
    [{ characterId: "c1", text: "ripped black denim jacket, faded green band tee, combat boots", source: { kind: "canvas-look", lookId: "look-a" } }],
    "the chosen look's garments, tidied, saved as the film's outfit");
  assert.equal(page.updates.at(-1).filmOutfits.c1.text, "ripped black denim jacket, faded green band tee, combat boots");
});

test("mounted, a close shot's card reads its planned size off the board and previews the outfit above the waist, saying what it left out", async t => {
  const shot = { ...mkShot({ id: "s2", index: 2, label: "Tactile Navigation" }), castMemberIds: ["c1"], storyboardPanelId: "pan-2" };
  const outfit = "an olive canvas field jacket over a cream knit sweater, dark jeans and brown leather walking boots";
  const page = await mount(t, { shot, characters: [{ id: "c1", name: "Bandwidth", castForm: { embodiment: "human", form: "a woman", pronoun: "she" } }],
    project: { storyboardBoard: { panels: [{ id: "pan-2", shotSize: "close" }] }, filmOutfits: { c1: { version: 1, text: outfit, source: { kind: "artist" }, updatedAt: "now" } } },
    routes: (method, url, body) => {
      if (url === BASE && method === "GET") return { draft: DRAFT, expected: "exp-1" };
      if (url === BASE && method === "POST") return { preview: { expected: "exp-1", draft: body.draft, previewSha256: "sha-1", direction: { exactInstruction: body.draft.exactInstruction, inputs: [] } } };
      throw new Error(`unexpected ${method} ${url}`);
    } });
  await page.until(/Left out of this closer shot: “\s*dark jeans and brown leather walking boots/);
  const previewed = page.requests.find(row => row.method === "POST" && row.url === BASE).body.draft.exactInstruction;
  assert.ok(previewed.endsWith("She wears an olive canvas field jacket over a cream knit sweater."), previewed);
  assert.doesNotMatch(previewed, /boots/);
});

/* Four Seasons take 2, 2026-11-19: "A woman stands at the stone path" beside "The woman fills the frame" drew two of her. */
test("words naming the one cast person as 'a woman' are made hers, in the open, so the still draws one woman", () => {
  const words = filmStillWords("The woman fills the frame from the waist up. A woman stands at the stone path, looking out toward a woman's garden of a womanly calm.", HER);
  assert.equal(words.text, "The woman fills the frame from the waist up. She stands at the stone path, looking out toward the woman's garden of a womanly calm.");
  assert.deepEqual(words.changes.map((change) => [change.from, change.to]), [["A woman", "She"], ["a woman", "the woman"]]);
  assert.equal(filmStillWords("A woman waits.", null).text, "A woman waits.", "without the cast form nothing is changed");
});

test("mounted, a Still card with every still drawn names the step the film is on, Motion, as the Director's header does", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  const drawn = [1, 2].map(index => ({ ...mkShot({ id: `s${index}`, index, label: `Shot ${index}` }), keyframe: ref(`s${index}.png`), castMemberIds: [] }));
  t.mock.method(globalThis, "fetch", async (url, options = {}) => { throw new Error(`unexpected ${options.method ?? "GET"} ${url}`); });
  const tree = runtime.render(FilmStillStep, { project: mkProject(drawn), characters: [], selectedShotId: "s1",
    onSelectShot() {}, onProjectUpdated() {}, onOpenStage() {} });
  assert.match(words(tree), /Step 6 of 7 · Motion · 2 of 2 drawn/);
});

/*
 * THE SHEET OF FRAMES LEADS STILL (owner, 2026-12-06, 15 stills queued under a wall of words: "the UX is broke on this
 * phase... this phase render needs completely reworked"). One line says what the film's stills are doing; every shot is a
 * frame showing its still as it lands, or its place held back with its state; the open shot sits large below.
 */
test("mounted, Still leads with every frame of the film and one line for what its stills are doing", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "no request expected" }, { status: 404 }));
  const shots = [
    { ...mkShot({ id: "s1", index: 1, label: "Shoreline" }), keyframe: ref("s1.png") },
    { ...mkShot({ id: "s2", index: 2, label: "Walk" }), status: "rendering", stillDirection: artistDirection() },
    { ...mkShot({ id: "s3", index: 3, label: "Ice" }), status: "queued", stillDirection: artistDirection() },
    { ...mkShot({ id: "s4", index: 4, label: "Birds" }), keyframe: ref("s4.png") },
  ];
  const selected = [];
  const tree = runtime.render(FilmStillStep, { project: mkProject(shots), characters: [], selectedShotId: "s1", onSelectShot: id => selected.push(id), onProjectUpdated() {}, onOpenStage() {} });
  assert.match(words(tree), /Drawing your stills · 2 of 4 done/);
  assert.match(words(tree), /2 on the GPU, one at a time/);
  const frames = renderedNodes(tree, node => node.props?.["data-still-frame"] !== undefined);
  assert.deepEqual(frames.map(node => [node.props["data-still-frame"], node.props["data-still-frame-state"]]),
    [["s1", "drawn"], ["s2", "rendering"], ["s3", "queued"], ["s4", "drawn"]], "every shot is a frame, in film order, with its state");
  assert.equal(renderedNodes(tree, node => node.props?.["data-film-still-batch"] !== undefined).length, 0, "no list of words while they draw");
  await clickRendered(frames[2]);
  assert.deepEqual(selected, ["s3"], "a frame opens its shot below");
  assert.equal(renderedNodes(tree, node => node.props?.["data-film-still-shot"] === "s1").length, 1, "the open shot sits large below the sheet");
});

/* Owner, 2026-12-07: "the modal is completely basic AF it should have options in it to do stuff as well". */
test("mounted, a drawn still opens in the viewer with its words and what can be done there, and the viewer's Draw it again draws the shot it shows", async t => {
  const target = new EventTarget();
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: Object.assign(target, { setTimeout }) });
  t.after(() => { if (original) Object.defineProperty(globalThis, "window", original); else delete globalThis.window; });
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  const requests = [];
  const shots = [
    { ...mkShot({ id: "s1", index: 1, label: "Shoreline" }), keyframe: ref("s1.png"), keyframeRunId: "run-1", stillDirection: artistDirection() },
    { ...mkShot({ id: "s2", index: 2, label: "Walk" }), keyframe: ref("s2.png"), stillDirection: artistDirection() },
  ];
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    requests.push([options.method ?? "GET", url]);
    return Response.json({ shot: { ...shots[1], status: "queued", stage: "keyframe" } });
  });
  const selected = [], updates = [];
  const draw = () => runtime.render(FilmStillStep, { project: mkProject(shots), characters: [], selectedShotId: "s1", onSelectShot: id => selected.push(id), onProjectUpdated: next => updates.push(next), onOpenStage() {} });
  const tree = draw(); await runtime.flushEffects();
  const large = renderedNodes(tree, node => node.type === "img" && node.props["data-zoom"] === true)[0];
  assert.equal(large.props["data-zoom-group"], "film-stills");
  assert.equal(large.props["data-zoom-title"], "Shot 1 · Shoreline");
  assert.equal(large.props["data-zoom-note"], artistDirection().exactInstruction, "the exact words it was drawn from");
  assert.equal(large.props["data-receipt"], "/runs/run-1");
  assert.deepEqual(JSON.parse(large.props["data-zoom-actions"]).map(action => action.id), ["draw-again", "by-hand", "motion"]);
  const ring = renderedNodes(tree, node => node.type === "img" && node.props["data-zoom-group"] === "film-stills" && node.props["data-zoom"] === undefined);
  assert.deepEqual(ring.map(node => node.props["data-zoom-key"]), ["s1", "s2"], "the sheet's stills are the ring the viewer walks; pressing one still opens its shot");
  assert.ok(renderedNodes(tree, node => node.type === "button" && /^Change it by hand$/.test(words(node))).length, "By hand, said as a press beside the still");
  window.dispatchEvent(new CustomEvent("zb:zoom-action", { detail: { action: "draw-again", key: "s2" } }));
  for (let tick = 0; tick < 50 && !requests.length; tick += 1) { draw(); await runtime.flushEffects(); await new Promise(resolve => setTimeout(resolve, 10)); }
  assert.deepEqual(requests, [["POST", "/api/projects/p/shots/s2/keyframe/render/artist"]], "the shot the viewer showed, from its accepted words");
  assert.deepEqual(selected, ["s2"]);
});

/* Owner, 2026-12-07: "two people in the image, why wasn't this caught". The reader's count, said where the still is. */
test("mounted, a still the picture reader counted more people in than the shot plans says so, leads with Draw it again, and marks its frame", async t => {
  const runtime = await componentRuntime({ mountEffects: true, clientModules: ["@/components/director/film-still-step", "@/components/director/film-still-people-note"] });
  t.after(() => runtime.dispose());
  const { FilmStillStep } = await runtime.load("@/components/director/film-still-step");
  t.mock.method(globalThis, "fetch", async () => Response.json({ error: "no request expected" }, { status: 404 }));
  const shots = [
    { ...mkShot({ id: "s1", index: 1, label: "Shoreline" }), keyframe: ref("s1.png"), keyframeRunId: "run-1", stillDirection: artistDirection() },
    { ...mkShot({ id: "s2", index: 2, label: "Walk" }), keyframe: ref("s2.png"), keyframeRunId: "run-2", stillDirection: artistDirection() },
    mkShot({ id: "s3", index: 3, label: "Ice" }),
  ];
  const check = (shotId, keyframeRunId, people, where = []) => ({ shotId, keyframeRunId, expected: 1, state: "read", people, where, error: null, readAt: "2026-12-07T10:00:00.000Z" });
  const stillPeople = { s1: check("s1", "run-1", 2, ["A woman at the right", "A see-through figure at the left holding a bag"]), s2: check("s2", "run-2", 1) };
  const draw = (selectedShotId) => runtime.render(FilmStillStep, { project: mkProject(shots), characters: [], selectedShotId, stillPeople, onSelectShot() {}, onProjectUpdated() {}, onOpenStage() {} });
  let tree = draw("s1"); await runtime.flushEffects(); tree = draw("s1");
  const alert = renderedNodes(tree, node => node.props?.["data-still-people"] === "differs")[0];
  assert.ok(alert, "the count is said under the shot");
  assert.match(words(alert), /The picture reader counted 2 people in Shot 1's still; the shot plans 1 person\./);
  assert.match(words(alert), /A see-through figure at the left holding a bag/, "with where it saw each one");
  const shown = renderedNodes(tree, node => node.type === "button").map(words);
  const again = shown.findIndex(text => /^Draw it again/.test(text)), next = shown.findIndex(text => /^Next: shot 3/.test(text));
  assert.ok(again >= 0 && next > again, "Draw it again leads, before going on");
  assert.equal(shown.filter(text => /^Draw it again/.test(text)).length, 1, "offered once");
  const marks = renderedNodes(tree, node => node.props?.["data-still-frame-people"] !== undefined);
  assert.deepEqual(marks.map(words), ["2 people?"], "only the frame whose count differs is marked");

  tree = draw("s2"); await runtime.flushEffects(); tree = draw("s2");
  assert.match(words(renderedNodes(tree, node => node.props?.["data-still-people"] === "matches")[0]), /counted 1 person, as the shot plans/);
  const order = renderedNodes(tree, node => node.type === "button").map(words);
  assert.ok(order.findIndex(text => /^Next: shot 3/.test(text)) < order.findIndex(text => /^Draw it again/.test(text)), "a matching count keeps Next first");
});
