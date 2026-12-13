import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { CABLE_STATES, DEFAULT_ANSWERS, reviseAnswer, shotSpec, shotsAnswer, shotsPromptFacts, stubEvent } from "./director-planner-stub.mjs";
import { CAST_NAME, PALETTE_GROUPS, PLACES, design, presence, spec, timing } from "./fixtures/director-design-fixtures.mjs";
import { setPieceRuntime } from "./director-set-piece-harness.mjs";

/**
 * A SECTION'S SET PIECE AS SHOTS (the set-piece design, 2026-09-26): the
 * writer writes the opening and its event; code writes the landing from it.
 *
 *   - the landing placeholder becomes a slot with the opening's place, facet,
 *     frame and presence and a `landing` of the event's change and keeps, and
 *     a landing the writer wrote anyway is replaced and said;
 *   - the opening's composed clip is the event line itself: no camera
 *     sentence, no speed;
 *   - KEEP-ABSENT, SETPIECE-SUBSTRATE, EVENT-BODY and SETPIECE-PERSON each
 *     hold a planted answer;
 *   - a partial retake of the opening re-derives its landing and never asks
 *     for it;
 *   - a plan with no event composes byte for byte as HEAD 70ea0686 did
 *     (`fixtures/no-event-compose-golden.json`, computed by that tree).
 *
 * On the DGX Spark, where the bridge lane renders (the suite pins the 5090,
 * which has none).
 */
const rt = await setPieceRuntime("director-set-piece-shots", { hardware: "dgx-spark" });
// Canned planner HTTP does not grant authority to start the host planner.
rt.runner.ensurePlanningRunner({ heartbeatMs: 20, expireMs: 5_000, maxAttempts: 3, plannerResidency: { configured: () => false } });
const compose = await import("@/lib/projects/planning/compose-panel");
const still = await import("@/lib/projects/planning/director-still");
const motion = await import("@/lib/projects/planning/director-motion");

/** Every shots answer, until restored, is the stub's with `edit(answer, facts)` applied. */
function answering(edit) {
  let calls = 0;
  const original = DEFAULT_ANSWERS.shots;
  DEFAULT_ANSWERS.shots = (messages) => {
    calls += 1;
    const facts = shotsPromptFacts(messages);
    return edit(shotsAnswer(messages), facts, calls, messages);
  };
  return { calls: () => calls, restore: () => { DEFAULT_ANSWERS.shots = original; } };
}

/** A section's shots (section 0 unless named), written through the stage: the opening is slot 0, its landing slot 1. */
async function sectionShots(project, options = {}, key = "0") {
  return rt.settle(project.id, "shots", key, options);
}

test("the landing placeholder becomes the opening's picture with its one change: same place, facet, frame and presence, and a landing of the event's change and keeps", async () => {
  const { project } = await rt.plannedProject();
  const shots = await sectionShots(project);
  const [opening, landing] = shots.content.shots;
  assert.ok(opening.event, "slot 0 is the set piece's opening, with its event");
  assert.equal(opening.lane, "bridge", "the opening bridges onto its landing on the Spark");
  for (const field of ["placeId", "facetId", "frame", "presence", "placement", "head", "gazeTarget", "props"]) {
    assert.deepEqual(landing[field], opening[field], `the landing's ${field} is the opening's`);
  }
  assert.equal(landing.action, null);
  assert.equal(landing.lane, "i2v");
  assert.equal(landing.words, opening.event.change);
  assert.equal(landing.landing.change, opening.event.change);
  assert.deepEqual(landing.landing.keeps.slice(0, opening.event.keeps.length), opening.event.keeps, "the event's keeps, then what the place adds");
  assert.equal(landing.event ?? null, null);
  /* The card's record of it. */
  assert.equal(shots.content.setPiece.slot, 0);
  assert.equal(shots.content.setPiece.placeId, opening.placeId);

  /* A landing the writer wrote anyway, in another frame with someone in it, is replaced and said. */
  const written = answering((answer, facts) => ({
    shots: answer.shots.map((entry) => (entry.slot === 1 ? shotSpec(facts, 1, { frame: { kind: "size", size: "close" } }) : entry)),
  }));
  try {
    const again = await sectionShots(project, { fresh: true });
    const [first, second] = again.content.shots;
    assert.deepEqual(second.frame, first.frame, "the opening's frame, never the writer's");
    assert.deepEqual(second.presence, first.presence);
    assert.equal(second.landing.change, first.event.change);
    assert.ok(again.findings.some((finding) => finding.code === "LANDING-DERIVED" && finding.severity === "report"), JSON.stringify(again.findings.map((finding) => finding.code)));
  } finally {
    written.restore();
  }
});

test("a set piece is the section's change happening: its opening shows the story object as the section began, its landing what the section made it", async () => {
  const { project } = await rt.plannedProject();
  const shots = await sectionShots(project, {}, "1");
  const prompt = rt.planner.completionsFor("shots").at(-1).body.messages[1].content;
  assert.ok(prompt.includes(`Up to and including the set piece's opening (slot 0) it is still ${CABLE_STATES[0]}`), "the writer is told which state the opening shows");
  const [opening, landing] = shots.content.shots;
  assert.ok(opening.event && opening.props.includes("cable-coil"), "the opening shows the story object and carries the event");
  const [openingWords, landingWords] = [0, 1].map((slot) => shots.content.composed.find((row) => row.slot === slot).sketchPrompt);
  const sentence = (state) => `${state[0].toUpperCase()}${state.slice(1)}.`;
  assert.ok(openingWords.includes(sentence(CABLE_STATES[0])), `the opening holds the state section 0 left: ${openingWords}`);
  assert.ok(!openingWords.includes(CABLE_STATES[1]), "never the state its own event makes (SETPIECE-SHOWN by code)");
  assert.ok(landingWords.includes(sentence(CABLE_STATES[1])), `the landing holds the section's new state: ${landingWords}`);
  assert.equal(landing.landing.change, opening.event.change);
});

test("the opening's composed clip is its event line: no camera sentence and no speed; the landing's clip is its aftermath", async () => {
  const { project } = await rt.plannedProject();
  /* The landing's aftermath line is said whatever is playing (`keptMotionLines`; review of ae0fb4d7), then its camera sentence. */
  const shots = await sectionShots(project, {}, "1");
  const opening = shots.content.shots[0];
  const clip = shots.content.composed.find((row) => row.slot === 0).motionPrompt;
  assert.equal(clip, opening.event.motion, "the bridge says the event, word for word");
  assert.doesNotMatch(clip, /\bview\b|\bslowly\b|\bcamera\b/i);
  const after = shots.content.composed.find((row) => row.slot === 1).motionPrompt;
  assert.ok(after.startsWith(opening.event.after), `the landing's clip opens on what keeps moving: ${after}`);
});

/** One planted fault in the opening's event, in every answer, so the kept artifact carries its finding. */
async function planted(extra) {
  const { project } = await rt.plannedProject();
  const plant = answering((answer, facts) => {
    const place = facts.places.find((candidate) => candidate.id === facts.setPiece.placeId) ?? facts.places[0];
    const base = stubEvent(place);
    return { shots: answer.shots.map((entry) => (entry.slot === facts.setPiece.slot ? { ...entry, ...extra(base, place) } : entry)) };
  });
  try {
    const shots = await sectionShots(project);
    return shots.findings;
  } finally {
    plant.restore();
  }
}

test("a planted event is held: a keep that is not there, a change to nothing in the picture, a figure's whole-body move, and the person as the thing that changes", async () => {
  const codes = (findings) => findings.map((finding) => `${finding.code}/${finding.severity}`);
  const absent = await planted((event) => ({ event: { ...event, keeps: [...event.keeps, "the grand piano"] } }));
  assert.ok(absent.some((finding) => finding.code === "KEEP-ABSENT" && finding.severity === "gate" && finding.match === "the grand piano"), codes(absent).join(" "));

  const substrate = await planted((event) => ({ event: { ...event, change: "A paper kite now floats high over a silver lake, its tail rippling in the wind." } }));
  assert.ok(substrate.some((finding) => finding.code === "SETPIECE-SUBSTRATE" && finding.severity === "gate"), codes(substrate).join(" "));

  const body = await planted((event) => ({ event: { ...event, motion: `${event.motion} Then the figure runs toward the light.` } }));
  assert.ok(body.some((finding) => finding.code === "EVENT-BODY"), codes(body).join(" "));

  const person = await planted((event, place) => ({
    presence: { kind: "anonymous", what: "a lone keeper" },
    frame: { kind: "size", size: "wide" },
    placement: "right",
    head: "three-quarter-left",
    gazeTarget: place.furniture[1],
    event: { ...event, change: `The lone keeper is now lit from within by a red glow that spills across the ${place.furniture[0]}.` },
  }));
  assert.ok(person.some((finding) => finding.code === "SETPIECE-PERSON" && finding.severity === "gate"), codes(person).join(" "));
});

test("an opening with no event is asked again (SETPIECE-UNSHOT); an event on another slot is dropped and said; the place's lights left out of the keeps are added and said; a short event is said", async () => {
  /* No event on the opening: both slots are asked again, and until then the landing holds a copy of the opening as a cut. */
  const { project } = await rt.plannedProject();
  const unshot = answering((answer, facts) => ({ shots: answer.shots.map((entry) => (entry.slot === facts.setPiece.slot ? { ...entry, event: null } : entry)) }));
  try {
    const shots = await sectionShots(project);
    assert.ok(unshot.calls() >= 2, "asked again");
    const gates = shots.findings.filter((finding) => finding.code === "SETPIECE-UNSHOT");
    assert.deepEqual(gates.map((finding) => [finding.severity, finding.path]), [["gate", "shots[0].event"], ["gate", "shots[1]"]]);
    assert.equal(shots.content.shots[1].landing ?? null, null, "no landing without an event");
    assert.equal(shots.content.setPiece, undefined, "and the card lists no set piece that is not shot");
  } finally {
    unshot.restore();
  }

  /* An event written on a slot that is not the opening (section 3, whose fourteen bars cut into three). */
  const other = await rt.plannedProject();
  const stray = answering((answer, facts) => {
    const place = facts.places[0];
    return { shots: answer.shots.map((entry) => (entry.slot === 2 ? { ...entry, event: stubEvent(place) } : entry)) };
  });
  try {
    const shots = await sectionShots(other.project, {}, "3");
    assert.ok(shots.content.shots.length >= 3);
    assert.ok(shots.findings.some((finding) => finding.code === "EVENT-DROPPED" && finding.severity === "report" && finding.path === "shots[2].event"), JSON.stringify(shots.findings.map((finding) => finding.code)));
    assert.equal(shots.content.shots[2].event ?? null, null);
  } finally {
    stray.restore();
  }

  /* The stub's event keeps two pieces of furniture and not the place's lamps: they are added to what stays, and said. */
  const plain = await rt.plannedProject();
  const shots = await sectionShots(plain.project);
  const added = shots.findings.find((finding) => finding.code === "KEEP-ADDED");
  assert.ok(added && added.severity === "report", JSON.stringify(shots.findings.map((finding) => finding.code)));
  const [opening, landing] = shots.content.shots;
  assert.ok(landing.landing.keeps.length > opening.event.keeps.length);
  for (const thing of landing.landing.keeps.slice(opening.event.keeps.length)) assert.ok(added.match.includes(thing), `${thing} is named in the finding`);

  const short = await planted((event) => ({ event: { ...event, motion: "A faint glow gathers and grows." } }));
  assert.ok(short.some((finding) => finding.code === "EVENT-LENGTH" && finding.severity === "report"), short.map((finding) => finding.code).join(" "));
});

test("a partial retake of the opening re-derives its landing from the new event, and never asks for the landing", async () => {
  const { project } = await rt.plannedProject();
  const PLANTED = "A red glow now burns inside the grand piano and shines across the floor.";
  const retake = answering((answer, facts, calls) => {
    if (calls > 1) return answer;
    const place = facts.places.find((candidate) => candidate.id === facts.setPiece.placeId) ?? facts.places[0];
    const event = stubEvent(place);
    return { shots: answer.shots.map((entry) => (entry.slot === facts.setPiece.slot ? { ...entry, event: { ...event, change: PLANTED, keeps: [...event.keeps, "the grand piano"] } } : entry)) };
  });
  try {
    const shots = await sectionShots(project);
    assert.equal(retake.calls(), 2);
    const asked = rt.planner.completionsFor("shots").at(-1).body.messages[1].content;
    const only = /holding ONLY slots ([\d, ]+), each/.exec(asked)?.[1];
    assert.equal(only, "0", `the retake asks for the opening alone: ${only}`);
    const [opening, landing] = shots.content.shots;
    assert.notEqual(opening.event.change, PLANTED, "the opening was rewritten");
    assert.equal(landing.landing.change, opening.event.change, "and its landing derived again from the new event");
    assert.ok(!landing.landing.keeps.includes("the grand piano"));
  } finally {
    retake.restore();
  }
});

test("a plan with no event composes byte for byte as it did before set pieces (HEAD 70ea0686)", () => {
  const golden = JSON.parse(readFileSync(new URL("./fixtures/no-event-compose-golden.json", import.meta.url), "utf8"));
  const groups = PALETTE_GROUPS.map((group) => ({ ...group, finishSentence: "Soft graphite on warm paper, quiet and matte." }));
  const cases = {
    "empty-push": spec({ motion: { subject: null, envStems: ["dust hangs in the air"], move: "push-in", destination: "the pumps" } }),
    "empty-pull": spec({ slot: 1, words: "The payphone under its hood at the edge of the forecourt.", motion: { subject: null, envStems: [], move: "pull-back", destination: "the canopy" } }),
    "anonymous-turn": spec({
      slot: 2,
      presence: { kind: "anonymous", what: "a lone figure in a long coat" },
      frame: { kind: "size", size: "medium" },
      placement: "left",
      head: "three-quarter-right",
      gazeTarget: "the payphone",
      words: "A lone figure in a long coat stands at the left third of the forecourt, turned toward the payphone.",
      motion: { subject: "the figure turns toward the payphone", envStems: ["the canopy light flickers"], move: "push-in", destination: "the payphone" },
    }),
    "bridge-no-event": spec({ slot: 3, lane: "bridge", motion: { subject: null, envStems: ["dust hangs in the air"], move: "push-in", destination: "the pumps" } }),
  };
  const now = {};
  for (const [name, shot] of Object.entries(cases)) {
    const result = compose.composeDirectorPanel({ spec: shot, design: design(), timing: timing(), artifactId: "artifact-1", runSeed: 7, mode: "director", castNames: [CAST_NAME] });
    assert.equal(result.ok, true, name);
    const plan = { ...result.panel.plan, frame: shot.frame, motion: { ...shot.motion, layers: ["drums"] }, lane: shot.lane };
    const stillText = still.composeDirectorStillText({ sketchPrompt: result.panel.sketchPrompt, plan, shotSize: result.panel.shotSize }, { presence: presence(), places: PLACES, paletteGroups: groups }, { names: [CAST_NAME] });
    assert.equal(stillText.ok, true, name);
    now[name] = { sketchPrompt: result.panel.sketchPrompt, motionText: motion.composeDirectorMotionText(plan, [CAST_NAME]), stillText: stillText.text };
  }
  const { $comment: _comment, ...expected } = golden;
  assert.deepEqual(now, expected);
});

/*
 * THE TEXT REVISION REWRITES A SET PIECE THROUGH ITS OPENING (review of
 * ae0fb4d7). It used to target the landing's slot like any other, rewrite it
 * as a spec of its own -- dropping its `landing`, so it would be drawn
 * separately -- and a kept rewrite of the opening never re-derived the
 * landing, which went on saying the old change.
 */
test("the text revision rewrites a set piece through its opening: the landing's finding asks the opening, and the landing follows the rewritten event", async () => {
  const { project } = await rt.plannedProject();
  const jargon = answering((answer, facts) => ({
    shots: answer.shots.map((entry) => (entry.slot === facts.setPiece?.slot
      ? { ...entry, event: { ...entry.event, change: entry.event.change.replace("A bright glow now burns", "A bright glow under a hard key light now burns") } }
      : entry)),
  }));
  let shots;
  try {
    shots = await sectionShots(project);
  } finally {
    jargon.restore();
  }
  assert.match(shots.content.shots[1].landing.change, /key light/);
  assert.ok(shots.findings.some((finding) => finding.code === "W2" && finding.path.startsWith("shots[1]")), JSON.stringify(shots.findings.map((finding) => [finding.code, finding.path])));
  await rt.accept(project.id, "shots", shots.id);

  const original = DEFAULT_ANSWERS["revise-panel"];
  DEFAULT_ANSWERS["revise-panel"] = (messages) => reviseAnswer(messages, (shot) => (shot.event
    ? { ...shot, event: { ...shot.event, change: shot.event.change.replace(" under a hard key light", "") } }
    : { ...shot, words: shot.words.replace(" under a hard key light", "") }));
  let revised;
  try {
    revised = await rt.settle(project.id, "revise-panel", "0");
  } finally {
    DEFAULT_ANSWERS["revise-panel"] = original;
  }
  const [opening, landing] = revised.content.shots;
  assert.deepEqual(revised.content.revisions.map((row) => [row.slot, row.kept]), [[0, true]], "only the opening is rewritten, and the rewrite is kept");
  assert.doesNotMatch(opening.event.change, /key light/);
  assert.ok(landing.landing, "the landing is still a landing, never a slot drawn from its own words");
  assert.equal(landing.landing.change, opening.event.change, "derived again from the rewritten event");
  assert.equal(landing.words, opening.event.change);
  assert.doesNotMatch(revised.content.composed[1].stillPrompt, /key light/, "the landing's still binds the new change");
});

/*
 * AN ARTIST'S EDIT OF A SET PIECE KEEPS ITS EVENT AND LANDING IN STEP
 * (review of ae0fb4d7). The card's editor starts from the stored version, so
 * an edit of the event's change never reached the landing's bound edit, and
 * the card went on showing the old still and clip words.
 */
test("an artist's edit of a set piece's event reaches its landing, the board and the card's words; an edit of the landing alone is refused", async () => {
  const { project } = await rt.plannedProject();
  const shots = await sectionShots(project);
  await rt.accept(project.id, "shots", shots.id);
  /* What the card's editor starts from: the stored content, composed words and all (planning-card.tsx). */
  const content = JSON.parse(JSON.stringify(shots.content));
  const change = content.shots[0].event.change.replace("A bright glow", "A fierce white glow");
  assert.notEqual(change, content.shots[0].event.change);
  const motionWords = `${content.shots[0].event.motion} Sparks drift down after it.`;
  content.shots[0].event = { ...content.shots[0].event, change, motion: motionWords };
  const saved = await rt.routes.savePlanningArtistEdit(project.id, "shots", { key: "0", content });
  assert.equal(saved.body.projection.status, "done", saved.body.projection.error);
  const stored = saved.body.artifact.content;
  assert.equal(stored.shots[1].landing.change, change, "the landing's edit is the edited change");
  assert.equal(stored.shots[1].words, change);
  assert.ok(stored.composed[1].stillPrompt.startsWith(change), stored.composed[1].stillPrompt);
  assert.equal(stored.composed[0].motionPrompt, motionWords, "the card's clip words are the edited event");
  const board = (await rt.store.getProject(project.id)).storyboardBoard;
  const landingPanel = board.panels.find((panel) => panel.plan?.artifactId === saved.body.artifact.id && panel.plan.slot === 1);
  assert.equal(landingPanel.plan.landing.change, change, "and the board's landing binds it");

  /* The landing edited on its own is refused: it is written from its opening's event. */
  const landingOnly = JSON.parse(JSON.stringify(stored));
  landingOnly.shots[1].landing = { ...landingOnly.shots[1].landing, change: "A cold blue light now fills the whole place." };
  await assert.rejects(
    rt.routes.savePlanningArtistEdit(project.id, "shots", { key: "0", content: landingOnly }),
    (error) => error.status === 422 && /Edit shots\[0\]\.event/.test(error.message),
  );
  /* An opening whose event is removed leaves its landing nothing to be the landing of. */
  const orphan = JSON.parse(JSON.stringify(stored));
  orphan.shots[0].event = null;
  await assert.rejects(
    rt.routes.savePlanningArtistEdit(project.id, "shots", { key: "0", content: orphan }),
    (error) => error.status === 422 && /has no event now/.test(error.message),
  );
  /* An edit that leaves the event alone keeps the landing it was stored with. */
  const beat = JSON.parse(JSON.stringify(stored));
  beat.shots[0] = { ...beat.shots[0], beat: "A new beat for the opening" };
  const again = await rt.routes.savePlanningArtistEdit(project.id, "shots", { key: "0", content: beat });
  assert.deepEqual(again.body.artifact.content.shots[1], stored.shots[1]);
});
