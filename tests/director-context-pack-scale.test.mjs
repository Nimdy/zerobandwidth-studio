/**
 * THE DIRECTOR'S PACK ON A BUILT FILM OF REAL SIZE (director-architecture U1, 2026-11-23).
 *
 * Measured on the Spark with the Director brain's own tokenizer
 * (`scripts/director-pack-size.mjs`): on every built take of the Four Seasons
 * Film, 32 to 40 Shots with stills and clips, the smallest production reading
 * the pack could carry was 4,871 to 13,045 tokens against the 4,096-token
 * budget, so every general question got scripted guidance and no model call.
 * The pack tests could not see it: they counted characters / 4, which prices a
 * UUID at 9 tokens where Qwen spends about 25, and their largest production
 * fixture had seven Shots.
 *
 * These fixtures are built Films of 12, 24, 32 and 40 Shots, read through the
 * real retrieval owner with UUID identities, receipts, verdicts and notes,
 * counted by the calibrated Qwen-like estimator at the real budget. Against
 * the code before the compact tier, the 40-Shot case is refused with
 * "The current production review could not fit its 4096-token context budget".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkProject, mkShot } from "./helpers.mjs";
import { qwenPromptTokens, qwenTokenEstimate } from "./qwen-token-estimate.mjs";
import { buildDirectorContextPack, directorPackBudgetTokens, DIRECTOR_COMPACT_NAMED_IDENTITY_ROWS, DIRECTOR_UNMATCHED_MEDIA_WORDS } from "@/lib/director/context-pack";
import { readDirectorStateRetrieval } from "@/lib/director/project-conversation-server";
import { DIRECTOR_MEDIA_STATE_WORDS, DIRECTOR_PACK_HEADINGS, DIRECTOR_RECORDS_DATA_LEAD } from "@/lib/director/pack-labels";

const BUDGET = directorPackBudgetTokens(16_384, 600, 64, { role: "chat", hardwareProfileId: "dgx-spark" });
const sha = (text) => createHash("sha256").update(text).digest("hex");
const uuid = (text) => { const h = sha(text); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const PLACES = ["Farmhouse Gate", "Wet Stone Path", "Maple Bridge", "Frozen Field", "Orchard Edge", "Cabin Door", "Birch Grove", "River Bend"];
const MOMENTS = ["Dawn at the", "Pausing by the", "Leaving the", "Light on the", "Walking past the"];
const STORY = "Bandwidth walks the same road through each season, beginning in spring at the farmhouse. She leaves the gate, follows the wet stone path under blossom, "
  + "crosses the maple bridge in autumn and reaches the frozen field in winter, where the road ends at the cabin door. ".repeat(5);
const hardware = { profileId: "dgx-spark", profileSource: "env", arch: "aarch64", memoryModel: "unified", physicalCapacityBytes: 130661003264,
  observedAt: "2026-11-23T12:00:00Z", modelListingReadable: true, memoryPolicy: "studio", memorySwitch: { available: true, setBy: "cockpit", hold: null },
  packages: [{ id: "ltx25-i2v-two-stage", hostEligible: true, operationalStatus: "sovereign", hostRefusal: null, runtimeRefusal: null, memoryPolicyRequirement: null, missingWeights: [], installed: true }],
  admission: "not-requested", error: null };

/** A built Film: every Shot has a still and a clip bound to its own Run receipt; some carry verdicts, notes and a manual review. */
async function builtFilm(count, { quality = false } = {}) {
  const projectId = uuid(`film-${count}`);
  const shots = Array.from({ length: count }, (_, offset) => {
    const index = offset + 1;
    return { ...mkShot({ id: uuid(`shot-${count}-${index}`), index, label: `${MOMENTS[offset % MOMENTS.length]} ${PLACES[Math.floor(offset / 5) % PLACES.length]}`,
      sceneNumber: 1 + Math.floor(offset / 4), keyframe: { filename: `still-${index}.png`, subfolder: projectId, type: "output" },
      clip: { filename: `clip-${index}.mp4`, subfolder: projectId, type: "output" }, clipRunId: uuid(`clip-run-${count}-${index}`) }),
    keyframeRunId: uuid(`still-run-${count}-${index}`), motionPrompt: "She walks forward along the path while the light shifts." };
  });
  const project = { ...mkProject(shots), id: projectId, name: `Four Seasons scale fixture (${count} Shots)`, kind: "visual", song: null, treatment: STORY, targetDurationSeconds: count * 5 };
  const byRun = new Map(shots.flatMap(shot => [[shot.keyframeRunId, { shot, stage: "keyframe", ref: shot.keyframe }], [shot.clipRunId, { shot, stage: "clip", ref: shot.clip }]]));
  const verdictFor = (shot, stage) => shot.index % 7 === 0 && stage === "keyframe" ? { verdict: "approved", actor: "human", note: `Shot ${shot.index} keeps her coat and the path; the light is right for the season.` }
    : shot.index % 11 === 0 && stage === "clip" ? { verdict: "rejected", actor: "human", note: "She turns back toward the gate halfway through; reshoot with the walk continuing away." } : null;
  const deps = {
    identify: async (ref) => ({ sha256: sha(`${ref.subfolder}/${ref.filename}`), byteLength: 2048 }),
    receipt: (runId) => {
      const row = byRun.get(runId), digest = sha(`${row.ref.subfolder}/${row.ref.filename}`), verdict = verdictFor(row.shot, row.stage);
      // Shot 29's current still is not the bytes its Run produced.
      const produced = row.shot.index === 29 && row.stage === "keyframe" ? sha("replaced") : digest;
      return { status: "available", runId, run: { id: runId, projectId, shotId: row.shot.id, stage: row.stage, status: "succeeded" },
        artifacts: { inputs: [], outputs: [{ state: "present", identity: { sha256: produced, byteLength: 2048, locator: row.ref } }] },
        links: { "human-verdict": { latestEvent: verdict ? { eventId: sha(`event-${runId}`), runId, state: "present", recordedAt: "2026-11-22T10:00:00Z",
          payload: { contractVersion: 1, artifactSha256: digest, ...verdict } } : null } } };
    },
    manualClipReview: ({ shot }) => shot.index % 13 === 0 ? { source: "shot-review", status: "current", verdict: "reshoot", note: "Her outfit changes colour in the last second.",
      recordedAt: "2026-11-22T11:00:00Z", clipFilename: shot.clip.filename, runId: shot.clipRunId, artifactSha256: sha(`${projectId}/${shot.clip.filename}`), preferenceId: uuid(`pref-${shot.id}`), error: null } : null,
    jobs: () => ({ jobs: [], error: null }), planningJobs: () => ({ jobs: [], error: null }), hardware: async () => hardware, productionAuthorizations: async () => [],
  };
  const production = { messages: [], question: null, summary: "Every Shot has an opening still and a clip; the cut is assembled.",
    state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null,
      production: { shots: shots.map(shot => ({ id: shot.id, index: shot.index, label: shot.label, still: shot.keyframe, stillRunId: shot.keyframeRunId, clip: shot.clip, clipRunId: shot.clipRunId })),
        stillCount: count, clipCount: count, nextStep: "Watch the cut and review each take." } } };
  production.state.retrieval = await readDirectorStateRetrieval(project, production, deps);
  if (quality) {
    const frames = shots.slice(0, 8).map(shot => ({ id: `frame-${shot.index}`, shotId: shot.id, runId: shot.clipRunId, sourceFrame: 24, sourceSeconds: 1, movieSeconds: shot.index * 5,
      artifactSha256: sha(`${projectId}/${shot.clip.filename}`), sha256: sha(`frame-${shot.index}`) }));
    const sources = [{ id: "story-source", sourcePath: "project.treatment", sha256: sha("story") }];
    const requirements = Array.from({ length: 6 }, (_, at) => ({ id: `requirement-${at}`, sourceId: "story-source", feature: "The seasons stay in order along one road.", quote: "She walks the same road through each season." }));
    production.state.qualityReview = { requestId: uuid("quality-request"), sourceSha: sha("quality"), scope: "movie", status: "complete", stale: false, phase: "Evidence ready",
      report: { findings: shots.slice(0, 6).map((shot, at) => ({ id: `finding-${at}`, classification: "authored-coverage-gap", shotIds: [shot.id, shots[at + 6].id], runIds: [shot.clipRunId],
        requirementIds: [`requirement-${at}`], observed: `Shot ${shot.index} turns her back toward the farmhouse while the plan walks her away; the following Shot opens with her facing the lens again. `.repeat(2),
        confidence: "medium", limitations: ["Only two sampled frames were inspected for this finding.", "Audio was not decoded."],
        correction: { kind: "still", proposalOnly: true, text: `Redraw Shot ${shot.index}'s still from behind so the walk continues away from the house, then animate it again.` },
        evidenceFrameIds: [frames[at].id, frames[at + 1].id] })), requirements, sources, frames,
        limitations: ["A completed review does not accept the movie."], omissions: ["Unretained source tails were not reviewed."] } };
  }
  return { project, production };
}

const input = (film, message, focusShot = null) => ({ project: film.project, production: film.production, productionSummary: film.production.summary,
  program: null, focusShot, turns: [], message, hardwareProfileId: "dgx-spark" });
const stateOf = (pack) => {
  const system = pack.messages[0].content, marker = DIRECTOR_RECORDS_DATA_LEAD;
  return JSON.parse(system.slice(system.indexOf(marker) + marker.length).split("\n")[0]);
};
const production = (pack) => pack.sections.find(section => section.id === "production");
const expandRanges = (states) => states.flatMap(([range]) => { const [first, last = first] = range.split("-").map(Number); return Array.from({ length: last - first + 1 }, (_, at) => first + at); });
/** A Shot's compact state: its listed range, or the common state every unlisted Shot shares. */
const compactState = (retrieval, index) => retrieval.otherStates.find(([range]) => expandRanges([[range]]).includes(index)) ?? retrieval.commonState;

for (const count of [12, 24, 32, 40]) {
  test(`a built ${count}-Shot Film still gets a general answer read from its current production at the DGX budget`, async () => {
    const film = await builtFilm(count);
    const request = input(film, "How would you make the whole film stronger? Suggest the first change you would make.");
    const before = structuredClone(request);
    const pack = await buildDirectorContextPack(request, { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
    assert.ok(pack.promptTokens <= BUDGET, `${pack.promptTokens} prompt tokens`);
    assert.notEqual(production(pack).status, "omitted", "the current production reading is never what yields");
    const state = stateOf(pack);
    assert.equal(state.project.id, film.project.id);
    assert.deepEqual([state.productionReview.shotCount, state.productionReview.stillCount, state.productionReview.clipCount], [count, count, count]);
    if (production(pack).shown === 1 && production(pack).total === 5) {
      assert.deepEqual(state.retrieval.shots, film.project.shots.map(shot => [shot.index, shot.label]), "every current Shot keeps its number and label");
      const listed = expandRanges(state.retrieval.otherStates);
      assert.equal(new Set(listed).size, listed.length, "no Shot is listed twice");
      assert.ok(listed.every(index => index >= 1 && index <= count));
      assert.match(state.retrieval.commonState[0], new RegExp(`\\(${count - listed.length}\\)$`), "the common state counts every Shot it covers");
      assert.match(production(pack).note, /compact current facts.*not read/);
      const section = pack.messages[0].content.slice(pack.messages[0].content.indexOf(`## ${DIRECTOR_PACK_HEADINGS.production.heading}`));
      assert.doesNotMatch(section, /Current identities and authority are read below/, "the compact reading's lead never says every identity was read");
      assert.match(section, /other Shots' identities, instruction excerpts and pixels were not\. Do not infer them\./);
      assert.equal(state.retrieval.cryptographicDetailRead.otherShotAndRunIds, false);
      assert.equal(state.retrieval.cryptographicDetailRead.otherMediaHashes, false);
      assert.equal(state.retrieval.cryptographicDetailRead.otherVerdictEventIds, false);
      assert.match(state.retrieval.cryptographicDetailRead.meaning, /unread by this model/);
      for (const group of ["nonfocusedShotAndRunIds", "nonfocusedMediaHashes", "imagePixels"]) assert.ok(state.omittedGroups.includes(group), group);
      for (const shot of film.project.shots) assert.ok(!pack.messages[0].content.includes(shot.id), `Shot ${shot.index}'s unread identity is not shown as if read`);
    }
    if (count === 40) {
      assert.deepEqual([production(pack).shown, production(pack).total], [1, 5], "forty built Shots read compactly rather than being refused");
      assert.ok(production(pack).tokens <= 2000, `the compact reading of forty Shots costs ${production(pack).tokens} tokens`);
    }
    assert.equal(pack.messages.at(-1).content, request.message, "the artist's message is never trimmed");
    assert.deepEqual(request, before, "packing is read-only");
  });
}

/* wave 2, cap-craft-facts: a camera message adds the measured camera facts to the project records; forty Shots still fit. */
test("a camera question on a built 40-Shot Film still fits the DGX budget, carrying every measured camera fact", async () => {
  const { DIRECTOR_CRAFT_FACT_IDS, directorCraftFacts, directorCraftFactWords } = await import("@/lib/director/craft-facts");
  const film = await builtFilm(40);
  for (const focus of [null, film.project.shots[19]]) {
    const pack = await buildDirectorContextPack(input(film, "Would a slow tilt up from her boots to her face suit Shot 20?", focus), { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
    assert.ok(pack.promptTokens <= BUDGET, `${pack.promptTokens} prompt tokens`);
    assert.notEqual(production(pack).status, "omitted");
    /* Carried in words; the register ids are the pack's record of what it carried, for the answer's sources (plain names). */
    for (const fact of directorCraftFacts("camera")) assert.ok(pack.messages[0].content.includes(directorCraftFactWords(fact)), `${fact.finding} is carried${focus ? " with a focused Shot" : ""}`);
    assert.deepEqual(pack.measured.map(fact => fact.finding), [...DIRECTOR_CRAFT_FACT_IDS.camera]);
  }
});

test("the focused Shot and the Shots a message names keep their complete identity rows in the compact reading", async () => {
  const film = await builtFilm(40);
  const focus = film.project.shots.find(shot => shot.index === 12);
  const pack = await buildDirectorContextPack(input(film, "Suggest how Shot 12 could feel more like early spring, compared with Shot 3 and Shot 7.", focus),
    { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  assert.deepEqual([production(pack).shown, production(pack).total], [1, 5]);
  const state = stateOf(pack), retrieval = film.production.state.retrieval;
  const rows = new Map(state.retrieval.identityRows.map(row => [row[0], row]));
  assert.deepEqual([...rows.keys()].sort(), [3, 7, 12].map(index => film.project.shots.find(shot => shot.index === index).id).sort());
  const focused = rows.get(focus.id), exact = retrieval.shots.find(row => row.shotId === focus.id);
  assert.deepEqual(focused.slice(0, 3), [focus.id, 12, focus.label]);
  assert.deepEqual(focused[3].slice(0, 3), [exact.still.runId, exact.still.sha256, true], "the focused still keeps its Run and its full hash");
  assert.deepEqual(focused[4].slice(0, 3), [exact.clip.runId, exact.clip.sha256, true], "the focused clip keeps its Run and its full hash");
  assert.equal(rows.get(film.project.shots.find(shot => shot.index === 7).id)[3][1], "not-read", "a named unfocused Shot keeps its identity row, its hash still marked unread");
  assert.equal(state.retrieval.cryptographicDetailRead.focusedShotId, focus.id);
  assert.match(state.retrieval.identityMediaColumns[1], /unfocused: not-read/, "the identity columns keep their not-read marker");
  const unnamed = film.project.shots.find(shot => shot.index === 20);
  assert.ok(!pack.messages[0].content.includes(unnamed.id), "a Shot neither focused nor named shows no identity");
  const crowded = await buildDirectorContextPack(input(film, `Compare Shot 1, 2, 4, 5, 6 and 8 with Shot 12.`, focus), { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  const crowdedState = stateOf(crowded);
  assert.equal(crowdedState.retrieval.identityRows.length, 1 + DIRECTOR_COMPACT_NAMED_IDENTITY_ROWS, "named identity rows are bounded");
  assert.equal(crowdedState.retrieval.namedIdentityRowsOmitted, 6 - DIRECTOR_COMPACT_NAMED_IDENTITY_ROWS, "and the rest are counted");
});

/*
 * REVIEW OF f4be472a: filled right behind the records, the film as it is now and the question's operations (added
 * 2026-11-24) took the selected Shot out of these packs, and the treatment and the bible out of a framing question.
 * Measured at e39e82f with this fixture and budget: the selected Shot whole and the bible whole beside six named Shots
 * (the treatment shortened, 121 of its 721 characters); the treatment and the bible whole on the framing question,
 * selected or not. The new sections now fill after all of them, and a left-out heading spends nothing before they fill.
 */
test("the selected Shot, the treatment and the bible keep the place they had before the film as it is now was added", async () => {
  const film = await builtFilm(40);
  const section = (pack, id) => pack.sections.find(row => row.id === id);
  const twelve = film.project.shots.find(shot => shot.index === 12), nine = film.project.shots.find(shot => shot.index === 9);
  const crowded = await buildDirectorContextPack(input(film, "Compare Shot 1, 2, 4, 5, 6 and 8 with Shot 12.", twelve), { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  assert.ok(crowded.promptTokens <= BUDGET, `${crowded.promptTokens} prompt tokens`);
  assert.equal(section(crowded, "focus").status, "whole", "the selected Shot is carried whole");
  assert.equal(section(crowded, "bible").status, "whole");
  assert.equal(section(crowded, "treatment").status, "shortened", "the treatment is read in part, as before");
  assert.ok(crowded.messages[0].content.includes(`## ${DIRECTOR_PACK_HEADINGS.focus.heading}\n`), "and its section is in the prompt");
  for (const focus of [nine, null]) {
    const framing = await buildDirectorContextPack(input(film, "Is Shot 9's framing right for the scene?", focus), { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
    assert.ok(framing.promptTokens <= BUDGET);
    assert.equal(section(framing, "treatment").status, "whole", `the treatment whole${focus ? " with Shot 9 selected" : ""}`);
    assert.equal(section(framing, "bible").status, "whole");
    if (focus) assert.equal(section(framing, "focus").status, "whole");
    /* What the new sections got is what was left; a heading that did not fit is recorded, not spent. */
    for (const id of ["film-now", "operations"]) {
      const row = section(framing, id);
      if (row?.silent) assert.ok(!framing.messages[0].content.includes(`## ${DIRECTOR_PACK_HEADINGS[id].heading}`), `${id} left out without a heading`);
    }
  }
});

test("review verdicts, actors and notes stay readable compactly, with their counts", async () => {
  const film = await builtFilm(40);
  const pack = await buildDirectorContextPack(input(film, "Help me check the story's continuity across the seasons: which moments break it?"),
    { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  assert.deepEqual([production(pack).shown, production(pack).total], [1, 5]);
  const state = stateOf(pack);
  const stateOfShot = (index) => compactState(state.retrieval, index);
  assert.match(stateOfShot(7)[1], /approved by human/, "an approved still keeps its verdict and actor");
  assert.match(stateOfShot(11)[2], /rejected by human/, "a rejected clip keeps its verdict and actor");
  assert.match(stateOfShot(13)[3], /current, reshoot/, "a current manual clip review keeps its verdict");
  /* Every cell opens with whether its still or clip is made (context fixes, 2026-11-24). */
  assert.equal(stateOfShot(1)[1], DIRECTOR_MEDIA_STATE_WORDS.made, "a still bound to its Run receipt with no verdict: made, and no verdict named");
  assert.ok(stateOfShot(29)[1].startsWith(`${DIRECTOR_MEDIA_STATE_WORDS.made}, ${DIRECTOR_UNMATCHED_MEDIA_WORDS}, error: `), "an unbound still says so, in words, with its error");
  assert.match(stateOfShot(29)[1], /receipt binding/);
  assert.ok(state.retrieval.stateMeaning.includes(`unless marked ${DIRECTOR_UNMATCHED_MEDIA_WORDS}`));
  const notes = state.retrieval.reviewNotes, read = state.retrieval.reviewNotesRead;
  assert.ok(read.total > read.shown && read.shown === notes.length, "more notes than the compact reading carries are counted, not dropped silently");
  assert.deepEqual(notes[0], { shot: 7, stage: "still", note: "Shot 7 keeps her coat and the path; the light is right for the season." });
});

test("a quality question on a built Film reads its findings compactly, by Shot number, and says what it did not read", async () => {
  const film = await builtFilm(40, { quality: true });
  const message = "Recommend how to fix the problems the quality review found, starting with the most serious defects.";
  const pack = await buildDirectorContextPack(input(film, message), { countTokens: qwenPromptTokens, budgetTokens: BUDGET });
  assert.ok(pack.promptTokens <= BUDGET);
  const quality = stateOf(pack).retrieval.qualityReview;
  assert.deepEqual(quality.findingsRead, { shown: 4, total: 6, omitted: 2 }, "unread findings are counted");
  assert.deepEqual(quality.findings.map(finding => finding.shots), [[1, 7], [2, 8], [3, 9], [4, 10]], "findings name Shots by number, not by unread ID");
  assert.match(JSON.stringify(quality.findings[0].observed), /turns her back toward the farmhouse/);
  assert.match(quality.findings[0].correction.text, /Redraw Shot 1's still from behind/);
  assert.equal(quality.findings[0].correction.proposalOnly, true);
  assert.equal(quality.evidenceRead.frames, 5);
  assert.match(quality.detailOmission, /never mean zero defects/);
  assert.match(quality.meaning, /never means artist approval/);
  assert.ok(!pack.messages[0].content.includes(sha("frame-1")), "cited frame hashes are not read compactly");
});

test("the compact reading changes nothing off the DGX and still refuses what cannot fit", async () => {
  const film = await builtFilm(40);
  const general = "How would you make the whole film stronger? Suggest the first change you would make.";
  const elsewhere = await buildDirectorContextPack({ ...input(film, general), hardwareProfileId: "rtx5090" }, { countTokens: qwenPromptTokens, budgetTokens: 60_000 });
  assert.equal(production(elsewhere).total, 3, "the protected 5090 lane keeps its established production tiers");
  await assert.rejects(buildDirectorContextPack(input(film, "Preserve this complete artist request. ".repeat(900)), { countTokens: qwenPromptTokens, budgetTokens: BUDGET }),
    /context needs|could not fit/, "an artist message too long for any reading is still refused whole, never trimmed");
});

test("the estimator charges Qwen's digit-per-token cost that characters / 4 hid", () => {
  const id = uuid("digits");
  assert.ok(qwenTokenEstimate(JSON.stringify(id)) >= 20, "a UUID is priced near the real tokenizer's cost, not at nine tokens");
  assert.equal(qwenTokenEstimate("2026"), 4, "each digit is its own token");
});
