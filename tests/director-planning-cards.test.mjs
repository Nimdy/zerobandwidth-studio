/**
 * THE DIRECTOR DRAFTS THE PLANNING STEPS (#156), mounted in the real
 * workspace: CPU drafts start on their own when the brain is online, every
 * draft is a proposal until the artist accepts it, a typed "yes" accepts only
 * the one CPU card on screen, a skip is remembered, and no typed text reaches
 * a render.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { clickRendered, renderedButton, renderedNodes, renderedText } from "./component-runtime.mjs";
import { mountedArtistWorkspace } from "./artist-workspace-harness.mjs";
import { mkProject, mkShot } from "./helpers.mjs";

const stamp = "2026-09-14T00:00:00.000Z";
const piece = (o = {}) => ({ ...mkProject([]), castPolicy: "single", targetDurationSeconds: 60, brief: "", ...o });
const board = (o = {}) => ({ version: 1, id: "board", title: "Board", panels: [], createdAt: stamp, updatedAt: stamp, ...o });
const world = (o = {}) => ({ id: "world", title: "Paper waves", angle: "wide", words: "", tags: ["ink"], target: ["paper sea"], design: "Layered waves made of paper.", style: ["visible brush marks"], thinking: "", seed: 9, art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: stamp, updatedAt: stamp, ...o });
const tick = () => new Promise(resolve => setImmediate(resolve));

function storage() {
  const values = new Map();
  return { values, getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key) };
}

async function workspace(context, project, routes, { brain = true, local = storage(), characters = [] } = {}) {
  const requests = [];
  const client = await mountedArtistWorkspace(context, {
    clientModules: ["@/components/director/director-sidebar", "@/components/director/director-step-card"],
    handle: async (url, init = {}) => {
      const call = { url: String(url), method: init.method ?? "GET", body: typeof init.body === "string" && init.body ? JSON.parse(init.body) : null };
      requests.push(call);
      if (call.url.endsWith("/active-work")) return Response.json({ shots: [] });
      if (call.url === "/api/brain/status") return Response.json({ online: brain });
      if (call.url.endsWith("/director/proposals")) return Response.json({ proposals: [] });
      if (call.url.endsWith("/director") && call.method === "GET") return Response.json({ messages: [] });
      const answer = await routes(call);
      if (answer) return answer;
      if (call.url.endsWith("/storyboard-board") && call.method === "GET") return Response.json({ board: null, staleSketchPanelIds: [], staleStillShotIds: [] });
      throw new Error(`unexpected ${call.method} ${call.url}`);
    },
  });
  globalThis.window.localStorage = local;
  globalThis.window.sessionStorage = storage();
  let current = project;
  const draw = () => client.draw(current, { characters });
  const settle = async (rounds = 6) => {
    // These cases exercise the legacy step controls. Enter their shipped
    // disclosure rather than assuming that they occupy the conversation.
    await openSteps(draw());
    for (let i = 0; i < rounds; i += 1) { draw(); await client.runtime.flushEffects(); await tick(); }
    return draw();
  };
  return { requests, draw, settle, local, setProject: next => { current = next; } };
}

const sidebar = tree => renderedNodes(tree, n => n.type === "aside" && n.props["aria-label"] === "Director")[0];
async function openSteps(tree) {
  const button = renderedButton(sidebar(tree), "Steps");
  assert.ok(button, "legacy controls remain accessible from Steps");
  if (!button.props["aria-expanded"]) await clickRendered(button);
}
const chatBox = tree => renderedNodes(sidebar(tree), n => n.type === "textarea" && /Ask the Director|Tell the Director|Select a scene|type @Shot/i.test(String(n.props.placeholder)))[0];
async function type(view, text) {
  chatBox(view.draw()).props.onChange({ target: { value: text } });
  const box = chatBox(view.draw());
  await box.props.onKeyDown({ key: "Enter", shiftKey: false, preventDefault() {} });
  return view.settle(3);
}

const proposal = { draft: { name: "Signal", brief: "A signal wakes in the dark and learns to be seen, alone, over one night.", castPolicy: "single", targetSeconds: 60 }, reading: "One being, one night.", question: "Is it one being?" };

test("the brief step drafts the setup from the treatment on its own, and Use this writes exactly that proposal", async context => {
  const project = piece({ treatment: "A signal wakes in the dark and learns to be seen." });
  const view = await workspace(context, project, call => {
    if (call.url === "/api/studio/setup-proposal") return Response.json({ proposal });
    if (call.url === "/api/projects/p" && call.method === "PATCH") return Response.json({ project: { ...project, name: "Signal", brief: proposal.draft.brief } });
  });
  let tree = await view.settle();
  const posts = view.requests.filter(r => r.url === "/api/studio/setup-proposal");
  assert.equal(posts.length, 1, "one automatic draft, no artist words needed");
  assert.equal(posts[0].body.message, project.treatment, "the Director reads the treatment");
  const card = renderedNodes(sidebar(tree), n => n.props["aria-label"] === "Proposed setup")[0];
  assert.match(renderedText(card), /Signal[\s\S]*One person[\s\S]*A signal wakes in the dark/);
  assert.equal(view.requests.filter(r => r.method === "PATCH").length, 0, "a draft writes nothing");
  await clickRendered(renderedButton(card, "Use this"));
  const patch = view.requests.find(r => r.method === "PATCH");
  assert.deepEqual(patch.body, { name: "Signal", brief: proposal.draft.brief, castPolicy: "single", targetDurationSeconds: 60 });
  tree = await view.settle(2);
  assert.equal(view.requests.filter(r => r.url === "/api/studio/setup-proposal").length, 1, "accepting does not draft again");
});

test("a typed yes accepts the one setup card; a hedged yes is a note to the Director and writes nothing", async context => {
  const project = piece({ treatment: "A signal wakes in the dark and learns to be seen." });
  const view = await workspace(context, project, call => {
    if (call.url === "/api/studio/setup-proposal") return Response.json({ proposal });
    if (call.url === "/api/projects/p/director" && call.method === "POST") return Response.json({ userMessage: { id: "u", ts: stamp, role: "user", shotId: null, shotLabel: null, text: call.body.text }, assistantMessage: { id: "a", ts: stamp, role: "assistant", shotId: null, shotLabel: null, text: "Noted." }, plan: {} });
    if (call.url === "/api/projects/p" && call.method === "PATCH") return Response.json({ project: { ...project, brief: proposal.draft.brief } });
  });
  await view.settle();
  assert.match(renderedText(sidebar(view.draw())), /Type\s+yes\s+to\s+use this setup/);
  await type(view, "yes but make it two beings");
  assert.equal(view.requests.filter(r => r.method === "PATCH").length, 0, "a hedged yes is not an accept");
  assert.equal(view.requests.filter(r => r.url === "/api/projects/p/director" && r.method === "POST").length, 1, "it reaches the Director as words");
  await type(view, "yes");
  const patches = view.requests.filter(r => r.method === "PATCH");
  assert.equal(patches.length, 1);
  assert.equal(patches[0].body.brief, proposal.draft.brief);
  assert.equal(view.requests.filter(r => r.url === "/api/projects/p/director" && r.method === "POST").length, 1, "the accepting yes is not sent as a chat message");
});

test("with the brain offline nothing is drafted, and a skipped step stays skipped when the brain returns", async context => {
  const project = piece({ treatment: "A signal wakes in the dark." });
  const local = storage();
  const offline = await workspace(context, project, () => undefined, { brain: false, local });
  let tree = await offline.settle();
  assert.equal(offline.requests.filter(r => r.url === "/api/studio/setup-proposal").length, 0);
  assert.match(renderedText(sidebar(tree)), /brain is offline, so drafts wait/);
  await clickRendered(renderedButton(sidebar(tree), "Skip the Director's drafts here"));
  assert.equal(local.values.get("zb-director-skips:p"), JSON.stringify(["brief"]));
});

test("a remembered skip suppresses the automatic draft even with the brain online", async context => {
  const local = storage();
  local.setItem("zb-director-skips:p", JSON.stringify(["brief"]));
  const view = await workspace(context, piece({ treatment: "A signal wakes in the dark." }), () => undefined, { local });
  const tree = await view.settle();
  assert.equal(view.requests.filter(r => r.url === "/api/studio/setup-proposal").length, 0, "skipped: no draft");
  assert.ok(renderedButton(sidebar(tree), "Draft anyway"));
});

const { projectBibleSections, PROJECT_BIBLE_EMPTY_DIGEST } = await import("@/lib/projects/project-bible");
const MANIFEST = "# One\n\nA signal wakes in the dark.\n\n# Two\n\nIt learns to be seen.\n";
const readBible = (treatment) => ({ version: 1, entries: projectBibleSections(treatment).map(section => ({ sectionSha256: section.sha256, title: section.title, digest: PROJECT_BIBLE_EMPTY_DIGEST, dropped: [], passId: "pass", readAt: stamp })) });
const bibleView = (read, total) => ({ sourceChars: MANIFEST.length, sections: [], read, total, complete: read === total });
const option = (letter, o = {}) => ({ id: `opt-${letter}`, letter, title: `Title ${letter}`, logline: `Logline ${letter}.`, structure: { name: `Structure ${letter}`, meaning: "How it unfolds." }, cast: [], world: { world: "a black void", staging: "", light: "", filmLook: "particle light", tags: "void, light" }, palette: [{ hex: "#00f0ff", role: "the core" }], arc: [{ movement: "Wake", emotion: "stillness", seconds: 0 }], frames: [0, 1, 2, 3].map(i => ({ title: `Frame ${i + 1}`, picture: `picture ${i + 1}`, conceptId: null })), thinking: "", ...o });
const directions = (o = {}) => ({ version: 1, options: ["A", "B", "C"].map(letter => option(letter)), note: "", bibleSha256: "b", createdAt: stamp, chosenOptionId: null, chosenAt: null, ...o });

test("the Direction step reads the whole manifest, then writes A, B and C, and never draws or chooses on its own", async context => {
  const start = piece({ castPolicy: "none", brief: "A signal in the dark.", treatment: MANIFEST, storyboardBoard: board() });
  let current = start;
  let reads = 0;
  const view = await workspace(context, start, call => {
    if (call.url === "/api/projects/p/bible" && call.method === "POST") { reads += 1; return Response.json({ bible: bibleView(reads, 2), readSection: reads }); }
    if (call.url === "/api/projects/p" && call.method === "GET") { current = { ...current, bible: readBible(MANIFEST) }; view.setProject(current); return Response.json({ project: current }); }
    if (call.url.endsWith("/storyboard-board/directions") && call.method === "POST") { current = { ...current, storyboardBoard: board({ directions: directions() }) }; return Response.json({ directions: current.storyboardBoard.directions, dropped: [] }); }
    if (call.url.endsWith("/storyboard-board") && call.method === "GET") { view.setProject(current); return Response.json({ board: current.storyboardBoard, staleSketchPanelIds: [], staleStillShotIds: [] }); }
  });
  await view.settle(16);
  const posts = view.requests.filter(r => r.method === "POST" && !r.url.endsWith("/director")).map(r => r.url.replace("/api/projects/p", ""));
  assert.deepEqual(posts, ["/bible", "/bible", "/storyboard-board/directions"], "every section read, then the three directions written, each once");
  assert.equal(view.requests.find(r => r.url.endsWith("/storyboard-board/directions")).body !== undefined, true);
  assert.equal(view.requests.filter(r => /\/frames$|\/preview$|\/choose$/.test(r.url)).length, 0, "nothing is drawn and nothing is chosen for the artist");
  const said = renderedText(sidebar(view.draw()));
  assert.match(said, /A: Title A · B: Title B · C: Title C\. Draw their frames, then choose one\./);
  assert.ok(renderedButton(sidebar(view.draw()), "Choose A: Title A"), "choosing is the artist's button");
});

test("drawing an option's frames and choosing one are buttons: typed words draw nothing and choose nothing", async context => {
  const drawn = (id) => ({ id, title: "A · Frame", tags: [], target: [], design: "", style: [], thinking: "", angle: "direction A", words: "", seed: 1, art: { ref: { filename: `${id}.png`, subfolder: "x", type: "output" }, width: 1344, height: 768, sourceSha256: "s", runId: `run-${id}` }, artRunId: null, lastRunId: null, renderError: null, createdAt: stamp, updatedAt: stamp, role: "direction" });
  const start = piece({ castPolicy: "none", brief: "A signal in the dark.", treatment: MANIFEST, bible: readBible(MANIFEST), storyboardBoard: board({ directions: directions() }) });
  let current = start;
  const conceptIds = ["f1", "f2", "f3", "f4"];
  const view = await workspace(context, start, call => {
    if (call.url === "/api/projects/p/director" && call.method === "POST") return Response.json({ userMessage: { id: "u", ts: stamp, role: "user", shotId: null, shotLabel: null, text: call.body.text }, assistantMessage: { id: "a", ts: stamp, role: "assistant", shotId: null, shotLabel: null, text: "Noted." }, plan: {} });
    if (call.url.endsWith("/storyboard-board/directions/frames")) {
      const withFrames = directions({ options: ["A", "B", "C"].map(letter => option(letter, letter === "A" ? { frames: conceptIds.map((id, i) => ({ title: `Frame ${i + 1}`, picture: "p", conceptId: id })) } : {})) });
      current = { ...current, storyboardBoard: board({ directions: withFrames, concepts: conceptIds.map(id => ({ ...drawn(id), art: null })) }) };
      return Response.json({ directions: withFrames, conceptIds });
    }
    const preview = call.url.match(/\/concepts\/(f\d)\/preview$/);
    if (preview && call.method === "POST") return Response.json({ phase: "queued", concept: { ...drawn(preview[1]), art: null }, runId: `run-${preview[1]}`, error: null });
    if (preview && call.method === "GET") return Response.json({ phase: "completed", concept: drawn(preview[1]), runId: `run-${preview[1]}`, error: null });
    if (call.url.endsWith("/storyboard-board/directions/choose")) return Response.json({ board: board({ directions: directions({ chosenOptionId: "opt-A", chosenAt: stamp }), styleConfirmedCandidate: "Direction A · Title A", styleContract: { version: 1, world: "a black void", staging: "", light: "", filmLook: "particle light", tags: "void, light", styleTags: "" } }) });
    if (call.url.endsWith("/storyboard-board") && call.method === "GET") return Response.json({ board: current.storyboardBoard, staleSketchPanelIds: [], staleStillShotIds: [] });
  }, { brain: false });
  let tree = await view.settle();
  await type(view, "yes");
  await type(view, "draw A and choose it");
  assert.deepEqual(view.requests.filter(r => /\/frames$|\/preview$|\/choose$/.test(r.url)), [], "typed words never draw or choose");

  const draw = renderedButton(sidebar(view.draw()), "Draw A's four key frames · GPU");
  assert.ok(draw, "drawing is a labelled GPU button");
  await clickRendered(draw);
  for (let i = 0; i < 120 && view.requests.filter(r => /\/concepts\/f\d\/preview$/.test(r.url) && r.method === "GET").length < 4; i += 1) await new Promise(resolve => setTimeout(resolve, 100));
  await view.settle(3);
  assert.deepEqual(view.requests.filter(r => /\/preview$/.test(r.url) && r.method === "POST").map(r => r.url.split("/concepts/")[1]), ["f1/preview", "f2/preview", "f3/preview", "f4/preview"], "one admission per frame, in order");

  tree = view.draw();
  await clickRendered(renderedButton(sidebar(tree), "Choose A: Title A"));
  const choose = view.requests.find(r => r.url.endsWith("/directions/choose"));
  assert.deepEqual(choose.body, { optionId: "opt-A", expectedCreatedAt: stamp }, "the choice names the set it was read from");
});

const locked = (o = {}) => board({ styleConfirmedCandidate: "Paper cut", styleContract: { version: 1, world: "a paper city", staging: "", light: "", filmLook: "", tags: "Paper cut", styleTags: "" }, ...o });
const control = (tree, label) => renderedNodes(sidebar(tree), n => n.props["aria-label"] === label)[0];

test("the step card's type and cast buttons write through the existing project writer", async context => {
  const untimed = { ...piece(), targetDurationSeconds: undefined };
  const song = await workspace(context, untimed, call => {
    if (call.url === "/api/projects/p" && call.method === "PATCH") return Response.json({ project: { ...untimed, ...call.body } });
  }, { brain: false });
  await clickRendered(renderedButton(sidebar(await song.settle()), "It is a visual piece"));
  assert.deepEqual(song.requests.find(r => r.method === "PATCH").body, { kind: "visual" });
});

test("the references card sets who appears and proposes people and places on request", async context => {
  const start = piece({ brief: "A signal in the dark.", storyboardBoard: locked() });
  const view = await workspace(context, start, call => {
    if (call.url === "/api/projects/p" && call.method === "PATCH") return Response.json({ project: { ...start, ...call.body } });
    if (call.url.endsWith("/storyboard-board/casting") && call.method === "POST") return Response.json({ board: locked({ casting: [] }), people: 1, places: 2 });
  }, { brain: false });
  let tree = await view.settle();
  assert.match(renderedText(sidebar(tree)), /Next ·\s+People and places/);
  await clickRendered(renderedButton(sidebar(tree), "Propose people and places"));
  assert.equal(view.requests.filter(r => r.url.endsWith("/storyboard-board/casting") && r.method === "POST").length, 1);
  tree = await view.settle(2);
  assert.match(renderedText(sidebar(tree)), /1 people and 2 places proposed on References/);
  await clickRendered(renderedButton(sidebar(tree), "Nobody appears"));
  assert.deepEqual(view.requests.find(r => r.method === "PATCH").body, { castPolicy: "none" });
});

test("on References the card talks the first undesigned person through with the Director and draws their three candidates from a button (#169)", async context => {
  const card = { id: "card-zero", kind: "character", name: "Zero", role: "The one who waits.", description: "A lean young man.", picture: "The whole figure.", status: "proposed", proofConceptId: null, officialId: null, createdAt: stamp, updatedAt: stamp };
  const start = piece({ brief: "A signal in the dark.", storyboardBoard: locked({ casting: [card] }) });
  const view = await workspace(context, start, call => {
    if (call.url.endsWith("/storyboard-board/casting/card-zero/talk")) return Response.json({ board: locked({ casting: [{ ...card, description: "A small cartoon robot." }] }), card: { ...card, description: "A small cartoon robot." }, reply: "Zero is a small cartoon robot now.", dropped: [] });
    if (call.url.endsWith("/storyboard-board/casting/card-zero/candidates")) return Response.json({ board: locked({ casting: [card] }), conceptIds: ["a", "b", "c"], toDraw: [], engine: "z-image-turbo" });
    if (call.url.endsWith("/storyboard-board") && call.method === "GET") return Response.json({ board: locked({ casting: [card] }), staleSketchPanelIds: [], staleStillShotIds: [] });
  }, { brain: false });
  let tree = await view.settle();
  assert.match(renderedText(sidebar(tree)), /being designed on References/);
  control(tree, "Tell the Director about Zero").props.onChange({ target: { value: "make him a cartoon robot" } });
  tree = await view.settle(1);
  await clickRendered(renderedButton(sidebar(tree), "Tell the Director about Zero"));
  tree = await view.settle(2);
  assert.deepEqual(view.requests.find(r => r.url.endsWith("/casting/card-zero/talk")).body, { message: "make him a cartoon robot" }, "the artist's words, exactly");
  assert.match(renderedText(sidebar(tree)), /Zero is a small cartoon robot now\./, "the Director's reply is said");
  assert.equal(view.requests.filter(r => /candidates|preview/.test(r.url)).length, 0, "talking draws nothing");
  await clickRendered(renderedButton(sidebar(tree), "Draw three of Zero · GPU"));
  tree = await view.settle(2);
  assert.equal(view.requests.filter(r => r.url.endsWith("/casting/card-zero/candidates") && r.method === "POST").length, 1);
  assert.match(renderedText(sidebar(tree)), /Every candidate is already drawn\./);
});

test("the setup card drafts from typed words, and Discard drops the proposal without writing", async context => {
  const start = piece();
  const view = await workspace(context, start, call => {
    if (call.url === "/api/studio/setup-proposal") return Response.json({ proposal });
  }, { brain: false });
  let tree = await view.settle();
  control(tree, "Tell the Director the piece").props.onChange({ target: { value: "A signal wakes in the dark and learns to be seen over one long night by the sea." } });
  await clickRendered(renderedButton(sidebar(view.draw()), "Draft the setup"));
  assert.equal(view.requests.find(r => r.url === "/api/studio/setup-proposal").body.message, "A signal wakes in the dark and learns to be seen over one long night by the sea.");
  tree = await view.settle(2);
  const card = renderedNodes(sidebar(tree), n => n.props["aria-label"] === "Proposed setup")[0];
  await clickRendered(renderedButton(card, "Discard"));
  tree = await view.settle(2);
  assert.equal(renderedNodes(sidebar(tree), n => n.props["aria-label"] === "Proposed setup").length, 0);
  assert.equal(view.requests.filter(r => r.method === "PATCH").length, 0);
});

test("the board card writes the board from the brief and the artist's guidance", async context => {
  const start = piece({ castPolicy: "none", brief: "A paper sea.", storyboardBoard: locked() });
  const view = await workspace(context, start, call => {
    if (call.url.endsWith("/storyboard-board/generate")) return Response.json({ panels: [{}, {}, {}], notes: [] });
  }, { brain: false });
  const tree = await view.settle();
  assert.match(renderedText(sidebar(tree)), /Next ·\s+Board/);
  control(tree, "Guidance for the board").props.onChange({ target: { value: "End on the horizon." } });
  await clickRendered(renderedButton(sidebar(view.draw()), "Write 3 scenes × 3"));
  const generate = view.requests.find(r => r.url.endsWith("/storyboard-board/generate"));
  assert.deepEqual(generate.body, { concept: "A paper sea.\n\nEnd on the horizon.", sceneCount: 3, panelsPerScene: 3, append: false });
});

test("at Stills the card offers a ready character's missing views (GPU) and refreshes stale Shots from the board", async context => {
  const headshot = { filename: "proof-headshot-1.png", subfolder: "character-library/c1", type: "output" };
  const zero = { id: "c1", name: "Zero", description: "a wisp", image: headshot, views: { headshot },
    sourceArtifact: { ref: headshot, artifactId: `sha256:${"d".repeat(64)}`, artifactSha256: "d".repeat(64), byteLength: 1, provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: stamp } };
  const panel = { id: "panel-one", order: 0, sceneNumber: 1, beat: "A wave rises", sketchPrompt: "A paper boat crosses a folded wave.", motion: "The boat rises.", seed: 2, camera: "static", subjectArrows: [], art: { ref: { filename: "p.png", subfolder: "x", type: "output" }, width: 1184, height: 880, sourceSha256: "s", runId: "sketch" }, artRunId: null, lastRunId: null, renderError: null, createdAt: stamp, updatedAt: stamp };
  const shot = { ...mkShot({ id: "shot-one", index: 0, sceneNumber: 1, prompt: "An old panel description.", motionPrompt: "Old motion." }), storyboardPanelId: "panel-one" };
  const start = piece({ brief: "A paper sea.", shots: [shot], storyboardBoard: locked({ panels: [panel], approvedAt: stamp }) });
  const view = await workspace(context, start, call => {
    if (call.url === "/api/characters/c1/turnaround") return Response.json({ outcome: "advanced", present: ["headshot"], queued: [{ view: "body", runId: "r", candidateId: "c" }], waiting: [{ view: "side", reason: "waits for the Full Body" }] });
    if (call.url.endsWith("/storyboard-board/refresh-shots")) return Response.json({ refreshed: [shot], unchanged: 0, refused: [], warnings: [] });
    if (call.url === "/api/projects/p" && call.method === "GET") return Response.json({ project: start });
  }, { brain: false, characters: [zero] });
  let tree = await view.settle();
  assert.match(renderedText(sidebar(tree)), /Next ·\s+Stills/);
  assert.equal(view.requests.filter(r => r.url.includes("/turnaround")).length, 0, "no view is started before the click");
  const make = renderedNodes(sidebar(tree), n => n.type === "button" && /Make Zero's turnaround .* · GPU/.test(renderedText(n).replace(/\s+/g, " ")))[0];
  assert.ok(make, "a ready character's missing views are offered at Stills");
  await clickRendered(make);
  assert.deepEqual(view.requests.filter(r => r.url === "/api/characters/c1/turnaround").map(r => r.method), ["POST"]);
  tree = await view.settle(2);
  assert.match(renderedText(sidebar(tree)), /Queued: body\. Review each in the character studio\./);
  await clickRendered(renderedButton(sidebar(tree), "Refresh 1 shot from the board"));
  assert.deepEqual(view.requests.find(r => r.url.endsWith("/storyboard-board/refresh-shots")).body, {});
  assert.ok(view.requests.some(r => r.url === "/api/projects/p" && r.method === "GET"), "the refreshed project is re-read");
});

test("on Board the DP and the reviser only preview; their proposals wait on the stage and nothing is written", async context => {
  const panel = { id: "panel-one", order: 0, sceneNumber: 1, beat: "A wave rises", sketchPrompt: "A paper boat crosses a red folded wave.", motion: "The boat rises, no wind on the water.", seed: 2, camera: "static", subjectArrows: [], art: null, artRunId: null, lastRunId: null, renderError: null, createdAt: stamp, updatedAt: stamp };
  const start = piece({ castPolicy: "none", brief: "A paper sea.", storyboardBoard: locked({ panels: [panel], sketchMedium: "graphite" }) });
  const dpChange = { panelId: "panel-one", sceneNumber: 1, beat: "A wave rises", before: { motion: "The boat rises.", camera: "static", subjectArrows: [], cameraDestination: "" }, camera: "push-in", note: "Push in as the wave lifts." };
  const hueChange = { panelId: "panel-one", sceneNumber: 1, beat: "A wave rises", hues: ["red"], before: panel.sketchPrompt, after: "A paper boat crosses a folded wave.", attempts: 1 };
  /*
   * The negation retake (§8bb). Its proposal carries a FIELD, because one panel
   * can offer a rewrite of both bound fields, and a board-level styleChange that
   * has no apply path at all — the look is the artist's.
   */
  const negationChange = { panelId: "panel-one", sceneNumber: 1, beat: "A wave rises", field: "motion", fieldLabel: "motion", negations: ["no wind"], before: panel.motion, after: "The boat rises and the water lies flat.", attempts: 1 };
  const negationStyleChange = { field: "staging", fieldLabel: "staging", negations: ["no shadow"], before: "it sits with no shadow", after: "it sits on clean, unbroken paper", attempts: 1 };
  const requests = [];
  const client = await mountedArtistWorkspace(context, {
    search: "?stage=board",
    clientModules: ["@/components/director/director-sidebar", "@/components/director/director-step-card", "@/components/director/director-proposals", "@/components/director/panel-revision-review"],
    handle: async (url, init = {}) => {
      const call = { url: String(url), method: init.method ?? "GET", body: typeof init.body === "string" && init.body ? JSON.parse(init.body) : null };
      requests.push(call);
      if (call.url.endsWith("/active-work")) return Response.json({ shots: [] });
      if (call.url === "/api/brain/status") return Response.json({ online: false });
      if (call.url.endsWith("/director/proposals")) return Response.json({ proposals: [] });
      if (call.url.endsWith("/director") && call.method === "GET") return Response.json({ messages: [] });
      if (call.url.endsWith("/storyboard-board") && call.method === "GET") return Response.json({ board: start.storyboardBoard, staleSketchPanelIds: [], staleStillShotIds: [] });
      if (call.url.endsWith("/dp-pass")) return Response.json({ mode: "preview", outcome: "read", read: 1, changes: [dpChange], notes: [], refused: [] });
      if (call.url.endsWith("/revise-hues")) return Response.json({ mode: "preview", outcome: "proposed", read: 1, changes: [hueChange], notes: [], refused: [] });
      if (call.url.endsWith("/revise-negations")) return Response.json({ mode: "preview", outcome: "proposed", read: 1, changes: [negationChange], styleChanges: [negationStyleChange], notes: [], refused: [] });
      throw new Error(`unexpected ${call.method} ${call.url}`);
    },
  });
  globalThis.window.localStorage = storage();
  globalThis.window.sessionStorage = storage();
  const settle = async () => { await openSteps(client.draw(start)); for (let i = 0; i < 5; i += 1) { client.draw(start); await client.runtime.flushEffects(); await tick(); } return client.draw(start); };
  let tree = await settle();
  assert.match(renderedText(sidebar(tree)), /Next ·\s+Board/);
  await clickRendered(renderedButton(sidebar(tree), "Have the DP read the shots"));
  assert.deepEqual(requests.find(r => r.url.endsWith("/dp-pass")).body, { mode: "preview" });
  tree = await settle();
  const proposals = renderedNodes(tree, n => n.props["aria-label"] === "The Director's proposals")[0];
  assert.ok(proposals, "the DP's proposal waits on Board");
  assert.match(renderedText(proposals), /Push in as the wave lifts/);
  const hueButton = renderedNodes(sidebar(tree), n => n.type === "button" && /Take the colour out/.test(renderedText(n)))[0];
  assert.ok(hueButton, "a monochrome board with a colour word offers the reviser");
  await clickRendered(hueButton);
  assert.deepEqual(requests.find(r => r.url.endsWith("/revise-hues")).body, { mode: "preview" });
  await settle();

  /*
   * THE NEGATION RETAKE, on the same terms. It previews and writes nothing, and
   * its board-level proposal is READ OUT rather than offered as a tick, because
   * the style contract has no apply path: one negation there reaches every shot
   * and the look is the artist's to change in its own editor.
   */
  tree = await settle();
  const negButton = renderedNodes(sidebar(tree), n => n.type === "button" && /Say what IS there/.test(renderedText(n)))[0];
  assert.ok(negButton, "a board whose words say what is not there offers the retake");
  await clickRendered(negButton);
  assert.ok(requests.some(r => r.url.endsWith("/revise-negations")), "the retake is previewed through its own route");
  tree = await settle();
  assert.match(renderedText(sidebar(tree)), /reaches every shot/, "the board-level rewrite is reported, not silently dropped");

  await settle();
  assert.equal(requests.filter(r => r.method === "PATCH" || /\/apply$/.test(r.url)).length, 0, "no panel is written until the artist applies ticked changes");
});

const pick = (id, name) => ({ id, name, kind: "style", tags: ["Neon Noir"], styleTags: [], note: "", proof: { shipped: `style-proofs/${id}.jpg` } });

test("with drafting off, the artist reads the manifest and writes the directions from the card's own buttons, with a note", async context => {
  const start = piece({ castPolicy: "none", brief: "A signal in the dark.", treatment: MANIFEST, storyboardBoard: board() });
  let current = start;
  let reads = 0;
  const view = await workspace(context, start, call => {
    if (call.url === "/api/projects/p/bible" && call.method === "POST") { reads += 1; return Response.json({ bible: bibleView(reads, 2), readSection: reads }); }
    if (call.url === "/api/projects/p" && call.method === "GET") { current = { ...current, bible: readBible(MANIFEST) }; view.setProject(current); return Response.json({ project: current }); }
    if (call.url.endsWith("/storyboard-board/directions") && call.method === "POST") { current = { ...current, storyboardBoard: board({ directions: directions() }) }; return Response.json({ directions: current.storyboardBoard.directions, dropped: [] }); }
    if (call.url.endsWith("/storyboard-board") && call.method === "GET") { view.setProject(current); return Response.json({ board: current.storyboardBoard, staleSketchPanelIds: [], staleStillShotIds: [] }); }
  }, { brain: false });
  let tree = await view.settle();
  assert.equal(view.requests.filter(r => r.method === "POST").length, 0, "the brain is offline: nothing runs on its own");
  await clickRendered(renderedButton(sidebar(tree), "Read the manifest"));
  tree = await view.settle(6);
  assert.equal(view.requests.filter(r => r.url === "/api/projects/p/bible" && r.method === "POST").length, 2, "every section, from one click");
  assert.match(renderedText(sidebar(tree)), /I read 2 of 2 sections of your manifest\./);
  control(tree, "A note for the directions").props.onChange({ target: { value: "keep it one being" } });
  await clickRendered(renderedButton(sidebar(view.draw()), "Write the three directions"));
  tree = await view.settle(4);
  assert.deepEqual(view.requests.find(r => r.url.endsWith("/storyboard-board/directions")).body, { note: "keep it one being" }, "the note rides with the request");
  assert.match(renderedText(sidebar(tree)), /A: Title A · B: Title B · C: Title C\./);
});

test("a failed automatic draft says so plainly and runs again only when the artist asks", async context => {
  /* A brief alone is the manifest (#166): read, the directions are drafted from it. */
  const brief = "A paper sea.";
  const project = piece({ castPolicy: "none", brief, bible: readBible(brief), storyboardBoard: board() });
  let attempt = 0;
  const view = await workspace(context, project, call => {
    if (call.url.endsWith("/storyboard-board/directions") && call.method === "POST") {
      attempt += 1;
      if (attempt === 1) throw new TypeError("Failed to fetch");
      return Response.json({ directions: directions(), dropped: [] });
    }
  });
  let tree = await view.settle(8);
  assert.equal(view.requests.filter(r => r.url.endsWith("/storyboard-board/directions")).length, 1, "tried once on its own");
  assert.match(renderedText(sidebar(tree)), /The studio did not answer\. Check the connection, then try again\./);
  assert.doesNotMatch(renderedText(sidebar(tree)), /Failed to fetch/);
  await clickRendered(renderedButton(sidebar(tree), "Draft again"));
  tree = await view.settle(3);
  assert.equal(view.requests.filter(r => r.url.endsWith("/storyboard-board/directions")).length, 2, "the artist's click is the only retry");
  assert.equal(renderedNodes(sidebar(tree), n => n.type === "button" && renderedText(n).trim() === "Draft again").length, 0);
});
