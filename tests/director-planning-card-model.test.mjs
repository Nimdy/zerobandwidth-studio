import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * THE PLANNING CARD'S READING OF THE TABLE, without a mounted card
 * (`planning-card-model.ts`). The mounted card is held by
 * director-planning-card-ui.test.mjs; this holds the rules it reads by.
 */

await import("@/lib/projects/planning/stages");
const { registeredPlanningPasses } = await import("@/lib/projects/planning/registry");
const model = await import("@/lib/projects/planning/planning-card-model");

test("public Director stages are reachable from workspace cards while internal operations have no Film acceptance card", () => {
  const passes = registeredPlanningPasses();
  const stages = passes.filter((pass) => !pass.internal).map((pass) => pass.stage);
  assert.ok(stages.length >= 9);
  for (const stage of stages) {
    assert.ok(model.planningCardStageOf(stage), `${stage} is on no workspace stage: add it to PLANNING_CARD_FOCUS`);
    assert.notEqual(model.planningStageName(stage), stage, `${stage} has a name for the artist`);
  }
  for (const pass of passes.filter((pass) => pass.internal)) {
    assert.equal(model.planningCardStageOf(pass.stage), null, `${pass.stage} must retain its own review owner rather than a Film acceptance card`);
  }
  assert.deepEqual(Object.keys(model.PLANNING_CARD_FOCUS), ["brief", "look", "references", "board"], "the four stages the Director fills");
});

test("a scene's hand panels are the unplanned ones and the planned ones a person touched; the confirmation names the whole scene", () => {
  const board = {
    panels: [
      { id: "a", sceneNumber: 1, plan: { artistEdits: [] } },
      { id: "b", sceneNumber: 1, plan: null },
      { id: "c", sceneNumber: 1, plan: { artistEdits: ["camera"] } },
      { id: "d", sceneNumber: 2, plan: null },
    ],
  };
  assert.deepEqual(model.planningHandPanelIds(board, 1), ["b", "c"]);
  assert.deepEqual(model.planningScenePanelIds(board, 1), ["a", "b", "c"]);
  assert.deepEqual(model.planningHandPanelIds(null, 1), []);
  assert.equal(model.planningSceneNumber("shots", "0"), 1);
  assert.equal(model.planningSceneNumber("revise-panel", "3"), 4);
  assert.equal(model.planningSceneNumber("design-place", "0"), null);
});

test("findings are read defensively and ordered block, gate, report; the metrics line names a thrown-away truncated answer", () => {
  const findings = model.planningFindings([
    { code: "W1", severity: "report", path: "a", message: "m" },
    { code: "LEAK", severity: "gate", path: "b", message: "m" },
    { code: "S5", severity: "block", path: "c", message: "m" },
    { code: "X", severity: "nonsense", path: "d", message: "m" },
    "not a finding",
  ]);
  assert.deepEqual(findings.map((finding) => finding.code), ["S5", "LEAK", "W1"]);
  assert.deepEqual(model.planningFindingCounts(findings), { block: 1, gate: 1, report: 1 });
  assert.equal(
    model.planningMetricsLine({ attempts: [{ outcome: "truncated" }, { outcome: "invalid" }, { outcome: "ok" }], wallMs: 61_400, thinking: true }),
    "3 attempts (1 truncated, 1 invalid) · 61 s · thinking on",
  );
  /* A repair (stage-kit convention 8) is counted apart from the written attempts, the one that worked included. */
  assert.equal(
    model.planningMetricsLine({ attempts: [{ attempt: 1, outcome: "invalid" }, { attempt: 1, repair: 1, outcome: "ok" }], wallMs: 61_400, thinking: true }),
    "1 attempt (1 invalid) · 1 repair (1 ok) · 61 s · thinking on",
  );
  assert.equal(
    model.planningMetricsLine({
      attempts: [
        { attempt: 1, outcome: "invalid" }, { attempt: 1, repair: 1, outcome: "invalid" }, { attempt: 1, repair: 2, outcome: "unfit" },
        { attempt: 2, outcome: "ok" },
      ],
      wallMs: 5_000,
      thinking: false,
    }),
    "2 attempts (1 invalid) · 2 repairs (1 invalid, 1 unfit) · 5 s · thinking off",
  );
  assert.equal(model.planningMetricsLine(null), "");
});

test("a planned shot is one whose panel carries a plan; the card waits while any pass is queued or running", () => {
  const project = {
    storyboardBoard: { panels: [{ id: "p1", plan: { slot: 0 } }, { id: "p2", plan: null }] },
    shots: [{ id: "s1", storyboardPanelId: "p1" }, { id: "s2", storyboardPanelId: "p2" }, { id: "s3", storyboardPanelId: null }],
  };
  assert.deepEqual(model.directorPlannedShotIds(project), ["s1"]);
  assert.equal(model.planningInFlight([{ keys: [{ status: "accepted" }] }, { keys: [{ status: "queued" }] }]), true);
  assert.equal(model.planningInFlight([{ keys: [{ status: "draft" }] }]), false);
  assert.equal(model.planningInFlight(null), false);
});

test("the roster counts a person in the panels the build casts from the plan, and calls a scene the Director's only when no panel in it is a person's", () => {
  const plan = (presence, extra = {}) => ({ presence, placeId: null, ...extra });
  const panels = [
    { sceneNumber: 1, plan: plan({ kind: "cast", characterId: "bw", wardrobe: "upper" }) },
    { sceneNumber: 1, plan: plan({ kind: "cast-distant", characterId: "bw" }) },
    { sceneNumber: 1, plan: plan({ kind: "cast", characterId: "bw", wardrobe: "upper" }), castExcluded: true },
    { sceneNumber: 2, plan: plan({ kind: "cast", characterId: "bw", wardrobe: "upper" }, { artistEdits: ["sketchPrompt"] }) },
    { sceneNumber: 3, plan: plan({ kind: "anonymous", what: "a crowd" }) },
    { sceneNumber: 3, plan: plan({ kind: "cast", characterId: "zero", wardrobe: "full" }, { artistEdits: ["holdSeconds"] }) },
    { sceneNumber: 4, plan: null },
  ];
  assert.deepEqual([...model.directorPlannedCast(panels)], [["bw", 2], ["zero", 1]], "an excluded panel and one whose words a person rewrote are not the plan's");
  assert.deepEqual([1, 2, 3, 4, 5].map((scene) => model.directorCastsScene(panels, scene)), [true, false, true, false, false], "an edited hold is still the Director's casting; edited words and a hand panel are not; an empty scene is not");
  assert.deepEqual(model.directorPiecePlaces([{ key: "a", acceptedId: "v", orphaned: false, stale: false }], { a: ["not", "a", "place"] }, []), [], "content that is not a place is not shown");
  assert.equal(model.directorPiecePlaces([{ key: "the-long-hall", acceptedId: "v", orphaned: false, stale: false }], { "the-long-hall": { paragraph: 7 } }, [])[0].name, "The long hall", "a place with no name of its own is called by its key");
});

test("a section is counted from 1 on the card, the way its board scene is, and section keys sort by number", () => {
  assert.equal(model.planningSectionNumber(0), 1);
  assert.equal(model.planningKeyLabel("shots", "0"), "Section 1");
  assert.equal(model.planningKeyLabel("revise-panel", "11"), "Section 12");
  assert.equal(model.planningKeyLabel("shots", "3"), `Section ${model.planningSceneNumber("shots", "3")}`, "a section's number is its scene's");
  assert.equal(model.planningKeyLabel("design-place", "the-drying-loft"), "The drying loft", "a place keeps its name");
  assert.deepEqual(["0", "1", "10", "11", "2", "9"].sort(model.comparePlanningKeys), ["0", "1", "2", "9", "10", "11"]);
  assert.deepEqual(["the-yard", "a-loft"].sort(model.comparePlanningKeys), ["a-loft", "the-yard"]);
  /* A measured layer is said as the page says it; the rest of the planner's sentence is untouched. */
  assert.equal(model.planningPlainWords("drums, lowHits, sub enter at start"), "drums, low hits, sub enter at start");
  assert.equal(model.planningPlainWords("lowHitsy stays"), "lowHitsy stays", "only the whole word");
});

test("a missing or stale input is named as the card names its stage, never as its raw `kind:key`", async () => {
  const { DIRECTOR_KINDS } = await import("@/lib/projects/planning/stages/shared");
  const { describeMissingPlanningInputs } = await import("@/lib/projects/planning/sources");
  for (const kind of Object.values(DIRECTOR_KINDS)) {
    assert.match(model.planningInputWords(`${kind}:`), /^“[A-Z][^”]+”$/, `${kind} is named by its stage`);
    assert.doesNotMatch(describeMissingPlanningInputs([`${kind}:`]), /:/, `${kind}: no raw ref in the sentence`);
  }
  assert.equal(model.planningInputWords("plan.shots:3"), "“Shots” for section 4");
  assert.equal(model.planningInputWords("design.place:the-drying-loft"), "“Places” for the drying loft");
  assert.equal(model.planningInputWords("source.song:"), "the song reading");
  /* The Worlds Lab's two Waiting lines read "…for song.notes:; the song…" and "…for look:; …song.notes:." (2026-09-26). */
  for (const refs of [["song.notes:", "source.song:"], ["look:", "song.notes:"]]) {
    const waiting = `Waiting: ${describeMissingPlanningInputs(refs)}.`;
    assert.doesNotMatch(waiting, /:[;.]/, waiting);
  }
  assert.equal(model.planningStaleReasonWords({ input: "look:", reason: "changed", recorded: "a".repeat(64), current: "b".repeat(64) }), "“Three pitches” changed since this was made");
  assert.equal(model.planningStaleReasonWords({ input: "plan.sections:", reason: "missing", recorded: "a".repeat(64), current: null }), "“Section plan” has no accepted version any more");
});

test("a finding is said in words: where it is by name, never its `name[n].field` path, and a section plan's numbers from 1", () => {
  const RAW_PATH = /\b[a-zA-Z]+\[\d+\](?:\.[a-zA-Z]+)+/;
  const look = { pitches: [{ letter: "A" }, { letter: "B", places: [{ name: "The kiln yard" }, { name: "The reed marsh" }, { name: "The drying loft" }] }] };
  const wet = { code: "S7", severity: "gate", path: "pitches[1].places[2].oneLine", message: '"pitches[1].places[2].oneLine" asks for dripping. Wet words reach dry surfaces.', match: "dripping" };
  const said = model.planningFindingWords(wet, look);
  assert.equal(said.message, "Pitch B · The drying loft · one line asks for dripping. Wet words reach dry surfaces.", "the path in the sentence is said once, in words");
  assert.equal(said.where, "", "and not printed again in front of it");
  assert.equal(said.match, "dripping");
  assert.equal(model.planningFindingWords(wet, look, { withinPitch: true }).message, "The drying loft · one line asks for dripping. Wet words reach dry surfaces.", "inside B's card, B is not named again");
  assert.equal(model.planningFindingPitchIndex(wet), 1);
  assert.equal(model.planningFindingPitchIndex({ path: "pitches" }), null, "a finding about the three together belongs to none");
  /* A one-word path is also a word of the sentence: it is said in front, never replaced inside ("All three pitches build…"). */
  const motif = model.planningFindingWords({ code: "DIVERGE-MOTIF", severity: "gate", path: "pitches", message: "All three pitches build their worlds from \"shadow\"." }, look);
  assert.equal(motif.message, "All three pitches build their worlds from \"shadow\".");
  assert.equal(motif.where, "the pitches");
  const layers = model.planningFindingWords({ code: "LAYERS-VISIBLE", severity: "gate", path: "pitches[0].layersVisible", message: 'Pitch A does not say what "drums and sub" is on screen.' }, look);
  assert.equal(layers.where, "Pitch A · the music on screen");
  /* The section plan's own sentences count from 0, as its indexes do; the card counts from 1. Quoted words are as written. */
  const plan = { sections: [{ sectionIndex: 0 }, { sectionIndex: 1 }, { sectionIndex: 2 }] };
  const pace = model.planningFindingWords({ code: "PACE", severity: "report", path: "sections[0].slots", message: 'Section 0: the lengths asked for do not make "Section 3" bars.' }, plan);
  assert.equal(pace.where, "Section 1 · slots");
  assert.equal(pace.message, 'the lengths asked for do not make "Section 3" bars.', "where is said once, in front; quoted words as written");
  const numbered = model.planningFindingWords({ code: "PACE", severity: "report", path: "sections[2].slots", message: "Section 1 leans on Section 2." }, plan);
  assert.equal(numbered.message, "Section 2 leans on Section 3.", "a section plan's own sentence counts from 1");
  const repeat = model.planningFindingWords({ code: "SETPIECE-REPEAT", severity: "report", path: "sections[2].setPiece", message: "Sections 1 and 2 both put a small set piece in the loft." }, plan);
  assert.equal(repeat.message, "Sections 2 and 3 both put a small set piece in the loft.");
  assert.equal(repeat.where, "Section 3 · set piece");
  const mood = model.planningFindingWords({ code: "NEG", severity: "report", path: "sectionMoods[7].mood", message: '"sectionMoods[7].mood" states what is absent (no drums).' }, { sectionMoods: [] });
  assert.equal(mood.message, "Section 8 · mood states what is absent (no drums).");
  for (const finding of [said, pace, repeat, mood, layers]) assert.doesNotMatch(`${finding.where} ${finding.message}`, RAW_PATH);
});

/*
 * EVERY SECTION NUMBER A FINDING SAYS COUNTS FROM 1 (2026-09-27). Only a capitalised "Section 3" on a section-plan path
 * was renumbered, so a finding contradicted itself: "Section 4 · set piece: The song turns in section 3 (to minor)", and a
 * pitch's "set piece \"Flood\" is in section 7" sat beside its own Set pieces row reading Section 8. Any case, any list,
 * and the pitch's set pieces too; a match that is the sentence's own list of sections is counted the same way, and
 * quoted words (the planner's harmonic-turn text) stay as written.
 */
test("a finding's section numbers count from 1 in any case and any list, on the section plan and on a pitch's set pieces", () => {
  const plan = { sections: [0, 1, 2, 3, 4, 5, 6, 7].map((sectionIndex) => ({ sectionIndex })) };
  const turn = model.planningFindingWords({ code: "SETPIECE-TURN", severity: "report", path: "sections[3].setPiece", match: "section 3, the last chorus",
    message: "The song turns in section 3 (to minor) and the section has no set piece; the turn is a visible change." }, plan);
  assert.equal(turn.where, "Section 4 · set piece");
  assert.equal(turn.message, "The song turns in section 4 (to minor) and the section has no set piece; the turn is a visible change.", "lowercase, as the check writes it");
  assert.equal(turn.match, "section 3, the last chorus", "the planner's own words, quoted as written");
  const stall = model.planningFindingWords({ code: "ARC-STALL", severity: "report", path: "sections[5].propStates", message: 'Sections 4 and 5 show the story object the same way ("a bowl").' }, plan);
  assert.equal(stall.message, 'Sections 5 and 6 show the story object the same way ("a bowl").');
  const look = { pitches: [{ letter: "A", setPieces: [] }, { letter: "B", setPieces: [{ name: "Flood", sectionIndex: 7 }] }] };
  const missing = model.planningFindingWords({ code: "SETPIECE-SECTION", severity: "gate", path: "pitches[1].setPieces[0].sectionIndex",
    message: 'Pitch B\'s set piece "Flood" is in section 7, which this song does not have.' }, look, { withinPitch: true });
  assert.equal(missing.message, 'Pitch B\'s set piece "Flood" is in section 8, which this song does not have.', "counted as the pitch card's Set pieces row counts it");
  const peak = model.planningFindingWords({ code: "SETPIECE-PEAK", severity: "gate", path: "pitches[0].setPieces", match: "3, 7",
    message: "Pitch A has no set piece in sections 3, 7, where the song is at its most energetic." }, look);
  assert.equal(peak.message, "Pitch A has no set piece in sections 4, 8, where the song is at its most energetic.");
  assert.equal(peak.match, "4, 8", "the match is the sentence's own list, counted the same way");
  const three = model.planningFindingWords({ code: "SETPIECE-PEAK", severity: "gate", path: "pitches[0].setPieces", message: "Pitch A has no set piece in sections 0, 2 and 9." }, look);
  assert.equal(three.message, "Pitch A has no set piece in sections 1, 3 and 10.");
  /* A finding about anything else keeps its numbers: they are not section indexes. */
  const other = model.planningFindingWords({ code: "SETPIECE-COUNT", severity: "gate", path: "pitches[0].layersVisible", message: "Pitch A shows section 2 of the chorus." }, look);
  assert.equal(other.message, "Pitch A shows section 2 of the chorus.");
});

test("the dock's status line counts each stage's keys by status, what waits on the artist first, and ignores an orphaned key", () => {
  const key = (status, orphaned = false) => ({ status, orphaned });
  const summary = model.planningDockSummary([
    { stage: "section-plan", keyed: false, keys: [key("draft")] },
    { stage: "shots", keyed: true, keys: [...Array.from({ length: 11 }, () => key("accepted")), key("draft"), key("stale", true)] },
    { stage: "revise-panel", keyed: true, keys: [] },
  ]);
  assert.deepEqual(summary.stages.map((entry) => [entry.name, entry.parts.map((part) => part.words).join(", ")]), [
    ["Section plan", "draft to review"],
    ["Shots", "1 draft to review, 11 accepted"],
    ["Revise panels", "waiting"],
  ]);
  assert.equal(summary.attention, 2, "two drafts wait on the artist; the orphaned stale key is not one of this piece's");
  assert.equal(model.planningDockSummary([{ stage: "song-notes", keys: [key("accepted")] }]).attention, 0, "nothing waits: the line is quiet");
  assert.equal(model.planningDockSummary([{ stage: "song-notes", keys: [key("ready")] }]).attention, 1, "ready to run waits on the artist's Run");
});

test("the planning card supports both source modes; the server owns which stages are offered", () => {
  assert.equal(model.directorPlanningPlansPiece({ kind: "music-video", song: null }), true, "a music video attaches its song later");
  assert.equal(model.directorPlanningPlansPiece({ song: null }), true, "no kind is a music video, the field's default");
  assert.equal(model.directorPlanningPlansPiece({ kind: "visual", song: null }), true, "Film stages read its treatment without a song");
  assert.equal(model.directorPlanningPlansPiece({ kind: "visual" }), true);
  assert.equal(model.directorPlanningPlansPiece({ kind: "visual", song: { name: "bed.mp3" } }), true, "a song attached can be read");
});
