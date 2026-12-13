/**
 * THE UNMADE (Visualize v2, row 4): everything the Director wrote for a film
 * and did not make, read from real planning records and real room pass rows
 * written by the real writer (`startRoomPass`) with a stub brain, plus the
 * instrument's own selftest.
 *
 * Held here:
 *   1. the selftest on its fixture: the answer each record was kept from is
 *      found by exact text; a refusal is carried verbatim; the pitches not
 *      chosen are the look's other letters and a choice's copy is a fact; a
 *      failed pass hangs from the stage whose pass asked the byte-identical
 *      first prompt, and with ONE prompt byte changed it no longer does (nor
 *      by likeness); a failed pass whose prompt matches nothing is placed by
 *      its job's exact text; a cut says where it stopped; a repair lists
 *      exactly the paths it changed; attempt rows that disagree with their
 *      calls attribute nothing; a slot changed by one letter is kept by no
 *      call; the counts;
 *   2. the reader on a sandboxed project written the way the product writes
 *      it: a look chosen through `acceptPlanningChoice` (v1 rejected, v2 the
 *      copy with B chosen), a pass that made it with a refused and an unkept
 *      answer, a failed pass that asked the same prompt and was cut off in its
 *      reasoning, then met no planner; a section's shots replaced by a second
 *      version and a shot on the film whose unmade sibling is the first
 *      version's slot, its words set against the made words by exact phrase;
 *   3. the writers' room, written by the real writer: a treatment card is
 *      "replaced" only where a LATER treatment card pass recorded the board's
 *      logline verbatim, and that pass is named; a Bible pass no entry names
 *      is "not held" (never "replaced"); "versions replaced" counts planning
 *      records only; a board direction hangs under the directions pass whose
 *      recorded answer holds its logline verbatim;
 *   4. THE REASONING'S WORDS ARE NOT IN THE TREE: a cut call's reasoning holds
 *      a drafted answer with a marker title; the tree never carries the
 *      marker, and the one-call read (`?call=&part=reasoning`) does (so the
 *      search can see it at all);
 *   5. the route answers GET only, serves the tree, one call's words and the
 *      selftest, refuses a bad part, a call of another project and an unknown
 *      project.
 *
 * Break-tested 2026-09-27, each mutation made, seen red and reverted (a
 * script applied each, ran this file, and restored the source byte for byte):
 *   - `alignAttempts` answering aligned whatever the rows say fails tests 1
 *     and 4 (a lost attempt row pins a refusal on a cut call; the route's
 *     selftest answers 500);
 *   - a failed pass placed by the first record pass of its kind instead of
 *     by the sha of its prompt fails tests 1 and 4 (the tampered prompt still
 *     hangs from the look, "sha match");
 *   - `keptBy` comparing only the unit's key, not its words, fails tests 1, 2
 *     and 4 (a slot changed by one letter is still "kept");
 *   - `cutOf` never saying "inside its reasoning" fails tests 1, 2 and 4;
 *   - the server reading a cut call's drafted JSON out of its reasoning as
 *     its answer (`row.answer ?? row.reasoning`) fails tests 2, 3 and 4: the
 *     marker reaches the tree.
 *
 * And again after review (2026-09-27, each applied, run, seen red, restored
 * byte for byte by a script); the selftest failing also fails the route:
 *   - a stage whose content re-hashes to another sha not marked broken, a
 *     shot's made link ignoring its record failing its own hash, or a panel
 *     sha its slot's words no longer hash to falling to "named by record",
 *     fails test 1;
 *   - a sibling carrying the made words' sha link instead of its position
 *     fails tests 1 and 2;
 *   - a treatment card "replaced" whenever the board holds other words, or
 *     when the board holds none, or by a pass that ended before it, fails
 *     test 1; a Bible pass no entry names called "replaced", or "versions
 *     replaced" counting the writers' room again, fails tests 1 and 3;
 *   - direction options hung under a directions pass whose answer does not
 *     hold them fails tests 1 and 3; matched by likeness, fails test 1.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { register } from "node:module";
import { mkProject, mkShot } from "./helpers.mjs";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "film-unmade-"));
process.env.COCKPIT_DB_PATH = path.join(tmp, "cockpit.db");
process.env.ZB_TEST_PROJECT_DATA_DIR = path.join(tmp, "project-data");
process.env.COMFY_OUTPUT_DIR = path.join(tmp, "comfy-output");
process.env.COMFY_INPUT_DIR = path.join(tmp, "comfy-input");
for (const dir of [process.env.ZB_TEST_PROJECT_DATA_DIR, process.env.COMFY_OUTPUT_DIR, process.env.COMFY_INPUT_DIR]) await fs.mkdir(dir, { recursive: true });

const { startRoomPass } = await import("@/lib/brain/room-pass");
const { BrainError } = await import("@/lib/brain/client");
const { planningTransaction, insertPlanningArtifactInTransaction, acceptPlanningChoice } = await import("@/lib/projects/planning/artifact-store");
const model = await import("@/lib/film/unmade-model");
const { filmUnmadeView } = await import("@/lib/film/unmade-view-server");

const sha = (text) => createHash("sha256").update(text).digest("hex");

after(async () => {
  await fs.rm(tmp, { recursive: true, force: true });
});

test("the selftest: kept answers found by exact text, a failed pass placed by the sha of its prompt and unplaced by one byte, cuts, repairs, misaligned rows, one letter", () => {
  const result = model.filmUnmadeSelftest();
  for (const check of result.checks) assert.ok(check.ok, `${check.name}: ${check.detail}`);
  assert.equal(result.ok, true);
  assert.ok(result.checks.length >= 15);
});

/* ------------------------------------------------------------ the film -- */

/** A brain that answers from a script, reporting each result the way the client does. */
function scriptedBrain(script) {
  let index = 0;
  return async (_messages, options = {}) => {
    const next = script[index++];
    if (next instanceof Error) throw next;
    options.onResult?.({ text: next.text, role: "planner", endpoint: "stub", model: "stub-35b", finishReason: "stop", truncated: null, reasoning: next.reasoning ?? null, reasoningTokens: next.tokens ?? 0 });
    return next.text;
  };
}

const MARKER = "Unmade Marker Quartz";
const DRAFTED = `Checking the cast rules again. Drafting the answer now: {"pitches": [{"letter": "A", "title": "${MARKER}", "logline": "A quartz line that only this reasoning ever held."}]} [Output Generation]`;
const PITCHES = [
  { letter: "A", title: "The Chalk Loom", logline: "Ropes and chalk mark the edges of a workshop that keeps its shape." },
  { letter: "B", title: "Stained Glass Tides", logline: "Light moves through leaded glass and settles on still water." },
  { letter: "C", title: "The Clay Kiln", logline: "Wet clay is pressed and fired into a vessel that holds." },
];
const OTHER = [
  { letter: "A", title: "The Rope Aisle", logline: "A rope aisle strung across a barn, lit from one side." },
  { letter: "B", title: "Dust Tides", logline: "Dust hangs in a room where the light settles on still water." },
  { letter: "C", title: "Sepia Room", logline: "A sepia room where nothing moves at all." },
];
const SLOT0_V1 = "The glass nave from the door, cold light on the iron grids and the still water.";
const SLOT0_V2 = "The glass nave seen whole, pale daylight gathering behind the glass panels and the still water.";

function record(projectId, kind, key, content, roomPassId, status = "accepted") {
  return planningTransaction(() => insertPlanningArtifactInTransaction({ projectId, kind, key, schemaVersion: 1, passVersion: `${kind}@test`, inputs: {}, content, origin: "brain", roomPassId }, status, status === "accepted" ? { decidedBy: "artist" } : null));
}

async function makeFilm(projectId) {
  const messages = [{ role: "system", content: "You write three pitches." }, { role: "user", content: `The piece ${projectId}.` }];

  /* The pass that made the look: its first answer kept, the second refused, the third read and not kept. */
  const made = startRoomPass({ pass: "pitches", projectId }, { brain: scriptedBrain([
    { text: JSON.stringify({ pitches: PITCHES }), reasoning: "Three pitches, each its own world.", tokens: 900 },
    { text: JSON.stringify({ pitches: OTHER }), reasoning: "Again.", tokens: 800 },
    { text: JSON.stringify({ pitches: OTHER.map((pitch) => ({ ...pitch, logline: `${pitch.logline} Again.` })) }), reasoning: "Once more.", tokens: 700 },
  ]) });
  for (let call = 1; call <= 3; call += 1) {
    made.attempt(call);
    await made.chat(messages, { role: "planner" });
  }
  made.finish({ status: "thin", summary: "A · B · C", result: { attempts: [
    { page: 0, attempt: 1, outcome: "ok", findings: 14, retakeAsked: true },
    { page: 0, attempt: 2, outcome: "invalid", error: 'The look: look.pitches[2].palette[1].name "sepia" is not a colour in the named vocabulary.' },
    { page: 0, attempt: 3, outcome: "ok", findings: 26, retakeAsked: false },
  ] } });

  /* A pass asked the same prompt that stored nothing: cut off inside its reasoning, then no planner at all. */
  const failed = startRoomPass({ pass: "pitches", projectId }, { brain: scriptedBrain([
    new BrainError("The planner brain ran out of its 16000-token budget (thinking and answer together) before finishing, so its partial answer was not used.", 502, "truncated", { text: "", role: "planner", endpoint: "stub", model: "stub-35b", finishReason: "length", truncated: "length", reasoning: DRAFTED, reasoningTokens: 16000 }),
    new Error("The planner brain (stub) is not running."),
  ]) });
  failed.attempt(1);
  await failed.chat(messages, { role: "planner" }).catch(() => undefined);
  failed.attempt(2);
  await failed.chat(messages, { role: "planner" }).catch(() => undefined);
  failed.finish({ status: "failed", summary: "The planner brain (stub) is not running.", result: { attempts: [{ page: 0, attempt: 1, outcome: "truncated", error: "The planner brain ran out of its 16000-token budget" }], calls: 2 } });

  /* The look, chosen the way the product chooses it: v1 a draft, v2 its copy with B chosen. */
  const draft = record(projectId, "look", "", { chosen: null, pitches: PITCHES }, made.id, "draft");
  acceptPlanningChoice(projectId, "look", draft.id, "B", (content) => ({ ...content, chosen: "B" }), (content) => content?.chosen ?? null, { decidedBy: "artist" });

  /* One section's shots written twice: v1 replaced by v2. */
  const shotsMessages = [{ role: "system", content: "You write one section's shots." }, { role: "user", content: `Section 1 of ${projectId}.` }];
  const shotsV1 = startRoomPass({ pass: "shots", projectId }, { brain: scriptedBrain([{ text: JSON.stringify({ shots: [{ slot: 0, beat: "The nave", words: SLOT0_V1 }] }), reasoning: "One wide shot.", tokens: 400 }]) });
  shotsV1.attempt(1);
  await shotsV1.chat(shotsMessages, { role: "planner" });
  shotsV1.finish({ status: "ok", summary: "section 0", result: { attempts: [{ page: 0, attempt: 1, outcome: "ok", findings: 0, retakeAsked: false }] } });
  record(projectId, "plan.shots", "0", { sectionIndex: 0, shots: [{ slot: 0, beat: "The nave", words: SLOT0_V1 }], composed: [{ slot: 0, sketchPrompt: `A wide shot of ${SLOT0_V1}` }] }, shotsV1.id);
  const shotsV2 = startRoomPass({ pass: "shots", projectId }, { brain: scriptedBrain([{ text: JSON.stringify({ shots: [{ slot: 0, beat: "The nave", words: SLOT0_V2 }] }), reasoning: "The same shot, seen whole.", tokens: 420 }]) });
  shotsV2.attempt(1);
  await shotsV2.chat([...shotsMessages, { role: "user", content: "Again." }], { role: "planner" });
  shotsV2.finish({ status: "ok", summary: "section 0", result: { attempts: [{ page: 0, attempt: 1, outcome: "ok", findings: 0, retakeAsked: false }] } });
  const sketchPrompt = `A wide shot of ${SLOT0_V2}`;
  const row = record(projectId, "plan.shots", "0", { sectionIndex: 0, shots: [{ slot: 0, beat: "The nave", words: SLOT0_V2 }], composed: [{ slot: 0, sketchPrompt }] }, shotsV2.id);

  const panel = {
    id: `${projectId}-panel`, order: 0, sceneNumber: 1, beat: "The nave", sketchPrompt, seed: 1, camera: "static",
    plan: { artifactId: row.id, slot: 0, composedSha256: sha(sketchPrompt), placeId: "the-glass-nave" },
    createdAt: "2026-09-27T00:00:00Z", updatedAt: "2026-09-27T00:00:00Z",
  };
  const shot = Object.assign(mkShot({ id: `${projectId}-shot`, index: 0, label: "The nave", durationSeconds: 2, fps: 24 }), { storyboardPanelId: panel.id, audioStart: 0, audioEnd: 2 });
  const project = { ...mkProject([], { id: projectId, slug: projectId }), shots: [shot], storyboardBoard: { version: 1, id: "board", title: "Board", panels: [panel], createdAt: "2026-09-27T00:00:00Z", updatedAt: "2026-09-27T00:00:00Z" } };
  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const existing = existsSync(dbFile) ? JSON.parse(await fs.readFile(dbFile, "utf8")) : { projects: [], __itemsMigrated: true };
  existing.projects = [...existing.projects.filter((candidate) => candidate.id !== projectId), project];
  await fs.writeFile(dbFile, JSON.stringify(existing));
  return { project, shotId: shot.id, made, failed, shotsV1, shotsV2 };
}

const node = (view, id) => view.nodes.find((entry) => entry.id === id);

test("the reader grows the unmade from the records that made the film: kept, refused, not kept, not chosen, cut off, replaced, and a shot's sibling", async () => {
  const film = await makeFilm("unmade-film");
  const view = await filmUnmadeView(film.project.id);
  assert.ok(!("error" in view), JSON.stringify(view));
  const look = "stage:look:";
  const stage = node(view, look);
  assert.equal(stage.fate, "made");
  assert.match(stage.title, /The look · v2/);
  assert.deepEqual(stage.items.map((item) => [item.key, item.fate]), [["A", "not-chosen"], ["C", "not-chosen"]], "the pitches not chosen, by the look's own \"chosen\"");
  assert.ok(stage.facts.some((fact) => fact.label === "v1 (rejected)" && /the same pitches as v2/.test(fact.value)), "v1 is the version the choice was made from, a fact and not an unmade branch");
  assert.equal(node(view, `${look}:v1`), undefined);

  const pass = `${look}:p${film.made.id}`;
  assert.equal(node(view, `${pass}:c0`).fate, "made");
  assert.match(node(view, `${pass}:c0`).claim, /pitch A, pitch B, pitch C are this answer's words, verbatim/);
  const refused = node(view, `${pass}:c1`);
  assert.equal(refused.fate, "refused");
  assert.equal(refused.refusal, 'The look: look.pitches[2].palette[1].name "sepia" is not a colour in the named vocabulary.');
  assert.equal(refused.link.how, "position");
  assert.deepEqual(refused.items.map((item) => item.title), ["Pitch A · The Rope Aisle", "Pitch B · Dust Tides", "Pitch C · Sepia Room"]);
  const tides = refused.items.find((item) => item.key === "B");
  assert.ok(tides.spans.spans.some((span) => span.match === "exact" && /settles on still water/.test(span.text)), "an unmade pitch's words set against the chosen pitch, exact runs marked");
  assert.equal(node(view, `${pass}:c2`).fate, "not-kept");

  const failed = node(view, `${look}:p${film.failed.id}`);
  assert.equal(failed.parent, look, "the failed pass hangs from the look");
  assert.equal(failed.link.how, "sha");
  assert.match(failed.link.claim, /first prompt is byte-identical to the first prompt of room pass/);
  const cut = node(view, `${look}:p${film.failed.id}:c0`);
  assert.equal(cut.fate, "cut");
  assert.equal(cut.cut.where, "reasoning");
  assert.equal(cut.cut.budgetTokens, 16000);
  assert.equal(cut.size.reasoningTokens, 16000);
  assert.equal(cut.size.reasoningBytes, Buffer.byteLength(DRAFTED));
  assert.ok(cut.hasReasoning && cut.callId, "its reasoning can be read on expand");
  const down = node(view, `${look}:p${film.failed.id}:c1`);
  assert.equal(down.fate, "error");
  assert.match(down.claim, /not running/);

  const shots = "stage:plan.shots:0";
  assert.equal(node(view, shots).fate, "made");
  const replaced = node(view, `${shots}:v1`);
  assert.equal(replaced.fate, "replaced");
  assert.deepEqual(replaced.items.map((item) => [item.key, item.fate]), [["0", "replaced"]]);
  const sibling = view.siblings.find((entry) => entry.shotId === film.shotId);
  assert.equal(sibling.made.link.how, "sha", "the shot's panel carries the sha of the made slot's composed words");
  assert.deepEqual(sibling.made.texts, [SLOT0_V2]);
  assert.deepEqual(sibling.siblings.map(({ nodeId, itemId, link }) => ({ nodeId, itemId, how: link.how, label: link.label })), [{ nodeId: `${shots}:v1`, itemId: `${shots}:v1:slot:0`, how: "position", label: "by slot number" }], "the replaced version's slot, and it says it hangs here by its slot number only");
  const spans = replaced.items[0].spans.spans;
  assert.ok(spans.some((span) => span.match === "exact" && span.text.includes("The glass nave")), "the run the made words hold, found by exact phrase");
  assert.ok(spans.some((span) => span.match === "none" && span.text.includes("cold light")), "and the words they do not");

  assert.equal(view.counts.cut, 1);
  assert.equal(view.counts.cutReasoningBytes, Buffer.byteLength(DRAFTED));
  assert.equal(view.counts.errors, 1);
  assert.equal(view.counts.refused, 1);
  assert.equal(view.counts.notChosen, 2);
  assert.equal(view.counts.replaced, 1);
});

test("the writers' room from the real writer: a card replaced only by a later pass whose logline the board holds, a Bible pass no entry names not held, options under the pass that wrote them", async () => {
  const projectId = "unmade-writers";
  await makeFilm(projectId);
  const pass = async (name, text, result, endAfter = 0) => {
    const room = startRoomPass({ pass: name, projectId }, { brain: scriptedBrain([{ text, reasoning: "", tokens: 0 }]) });
    room.attempt(1);
    await room.chat([{ role: "user", content: `${name} for ${projectId}` }], { role: "planner" });
    if (endAfter) await new Promise((resolve) => setTimeout(resolve, endAfter));
    room.finish({ status: "ok", summary: name, result });
    return room.id;
  };
  const FIRST = "Love has a shape, a warm reflection in stained glass and still water.";
  const SECOND = "Love has a shape, a structured form that emerges through repetition.";
  const first = await pass("treatment-card", JSON.stringify({ logline: FIRST }), { logline: FIRST });
  const second = await pass("treatment-card", JSON.stringify({ logline: SECOND }), { logline: SECOND }, 5);
  const kept = await pass("bible", JSON.stringify({ rules: ["Keep it near."] }), { entries: 1 }, 5);
  const lost = await pass("bible", JSON.stringify({ rules: ["Stay still."] }), { entries: 1 }, 5);
  const directions = await pass("directions", JSON.stringify({ directions: [{ title: "The Shape Remembers", logline: "A quiet return to the familiar." }, { title: "Two Lights Move In", logline: "Two voices converge." }] }), { options: 2 }, 5);

  const dbFile = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
  const db = JSON.parse(await fs.readFile(dbFile, "utf8"));
  db.projects = db.projects.map((project) => (project.id !== projectId ? project : {
    ...project,
    bible: { version: 1, entries: [{ sectionSha256: "a".repeat(64), title: "The piece", digest: {}, dropped: [], passId: kept, readAt: "2026-09-27T00:00:00Z" }] },
    storyboardBoard: {
      ...project.storyboardBoard,
      treatmentCard: { version: 1, logline: SECOND, frames: [], arc: [], palette: [], thinking: "", sourceSha256: "b".repeat(64), createdAt: "2026-09-27T00:00:00Z" },
      directions: { chosenOptionId: null, options: [{ id: "o-a", letter: "A", title: "The Shape Remembers", logline: "A quiet return to the familiar." }, { id: "o-c", letter: "C", title: "The Floor Holds On", logline: "A slow descent into stillness." }] },
    },
  }));
  await fs.writeFile(dbFile, JSON.stringify(db));

  const view = await filmUnmadeView(projectId);
  assert.ok(!("error" in view), JSON.stringify(view));
  const at = (id) => node(view, `beside:p${id}`);
  assert.equal(at(first).fate, "replaced");
  assert.equal(at(first).link.how, "exact-text");
  assert.match(at(first).link.claim, new RegExp(`the logline of room pass ${second.slice(0, 8)}, which ended after this one`));
  assert.match(at(first).claim, new RegExp(`replaced by pass ${second.slice(0, 8)}'s`));
  assert.equal(at(second).fate, "beside", "the card the board holds");
  assert.equal(at(kept).fate, "beside");
  assert.equal(at(lost).fate, "unheld", "a Bible pass no entry names is not held, and not called replaced");
  assert.equal(at(lost).link.how, "none");
  assert.equal(view.counts.replaced, 1, "versions replaced: the shots' v1 only");
  assert.equal(view.counts.writersReplaced, 1);
  assert.equal(view.counts.writersUnheld, 1);
  const options = at(directions).items.filter((item) => item.unit === "option");
  assert.deepEqual(options.map((item) => [item.key, item.link.how]), [["A", "exact-text"]], "the option whose logline the pass's answer holds, under that pass");
  assert.deepEqual(node(view, "beside:options").items.map((item) => [item.key, item.link.how]), [["C", "none"]], "the option no pass wrote hangs from none");
});

test("the reasoning's words never reach the tree; one call's read serves them on expand", async () => {
  const film = await makeFilm("unmade-private");
  const view = await filmUnmadeView(film.project.id);
  const json = JSON.stringify(view);
  assert.equal(json.includes(MARKER), false, "a drafted answer inside a cut call's reasoning is not read as an answer");
  assert.equal(json.includes("Checking the cast rules again"), false);
  const { filmUnmadeCallText } = await import("@/lib/film/unmade-view-server");
  const cut = node(view, `stage:look::p${film.failed.id}:c0`);
  const words = await filmUnmadeCallText(film.project.id, cut.callId, "reasoning");
  assert.equal(words.text, DRAFTED, "the one-call read serves them, so the tree's search could have seen them");
  assert.equal(words.tokens, 16000);
  assert.equal((await filmUnmadeCallText(film.project.id, cut.callId, "answer")).text, null, "a cut call recorded no answer");
});

test("the route answers GET only: the tree, one call's words, the selftest; it refuses a bad part, another project's call and an unknown project", async () => {
  const film = await makeFilm("unmade-route");
  const other = await makeFilm("unmade-other");
  const { NextRequest } = await import("next/server.js");
  const route = await import("@/app/api/projects/[projectId]/film/unmade/route");
  assert.deepEqual(Object.keys(route).filter((key) => /^[A-Z]+$/.test(key)), ["GET"], "the unmade route answers GET only");
  const get = (projectId, query = {}) => route.GET(new NextRequest(`http://cockpit.test/api/projects/${projectId}/film/unmade?${new URLSearchParams(query)}`), { params: Promise.resolve({ projectId }) });
  const tree = await get(film.project.id);
  assert.equal(tree.status, 200);
  assert.equal(tree.headers.get("cache-control"), "no-store");
  const body = await tree.json();
  assert.equal(body.projectId, film.project.id);
  assert.equal(JSON.stringify(body).includes(MARKER), false);
  const cutId = body.nodes.find((entry) => entry.fate === "cut").callId;
  const words = await get(film.project.id, { call: cutId, part: "reasoning" });
  assert.equal(words.status, 200);
  assert.equal((await words.json()).text, DRAFTED);
  assert.equal((await get(film.project.id, { call: cutId, part: "prompt" })).status, 400, "only its reasoning or its answer");
  assert.equal((await get(other.project.id, { call: cutId, part: "reasoning" })).status, 404, "a call is read only through its own project");
  assert.equal((await get("no-such-project")).status, 404);
  const selftest = await get(film.project.id, { selftest: "1" });
  assert.equal(selftest.status, 200);
  assert.equal((await selftest.json()).ok, true);
});
