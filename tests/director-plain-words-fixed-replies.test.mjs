/**
 * EVERY FIXED REPLY IN PLAIN WORDS (plain names follow-up, 2026-11-24). The model's answers go through the plain-names
 * guard; the replies the Studio writes itself never pass a model, so they are held here. The camera reply printed its
 * finding ids, MEASURED_REFERENCE sections and the composer's "film-panel@N"; the records answer printed "Current host
 * profile: dgx-spark (env)", job, Run and authorization ids, character ids and picture hashes, and export file paths.
 *
 * Every record in these fixtures has an id that cannot read as a word ("qz7x…"), so finding one in a reply is a leak and
 * never a coincidence. Each reply must carry no finding id, section id, recipe@version, host id, planning step id,
 * camelCase key or fixture id. A reply asked for ids (the artist's own message asks for them) may name them; that is
 * held too, so the words are not bought by dropping the records.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

const { readDirectorFacts, renderDirectorFacts, DIRECTOR_RECORDS_LEAD } = await import("@/lib/director/project-facts");
const { directorFilmCameraAnswer, directorFilmInsideAnswer } = await import("@/lib/director/film-limits");
const { directorWithheldLead, DIRECTOR_PLAIN_WITHHELD } = await import("@/lib/director/plain-names");
const { RND_FINDINGS } = await import("@/lib/rnd/findings");
const { directorCitedSections } = await import("@/lib/director/craft-facts");
const { FIRST_PARTY_PROFILE_IDS } = await import("@/lib/system/hardware/profiles");
const { mkProject, mkShot } = await import("./helpers.mjs");
const { filmLookFixture } = await import("./film-design-fixture.mjs");

/* Ids no reply can say by accident. */
const id = (tag) => `qz7x${tag}k9vw`;
const HEX = (tag) => `${tag}`.padEnd(64, "9f1c").slice(0, 64);
const PROJECT = id("p0"), SHOT = id("s1"), RUN = id("r1"), CLIP_RUN = id("r2"), GRANT = id("g1"), JOB = id("j1"), LOOK = id("a1"), ENTRY = id("e1"), CHARACTER = id("c1");
const STILL_SHA = HEX("aa01"), CLIP_SHA = HEX("bb02"), SOURCE_SHA = HEX("cc03"), STATE_SHA = HEX("dd04");
const FILES = ["qz7xmasterk9vw.mp4", "qz7xexportk9vw.mp4"];

function fixture() {
  const look = filmLookFixture();
  look.chosen = "A";
  look.pitches[0].cast = [{ characterId: CHARACTER, role: "the walker" }, ...look.pitches[0].cast.slice(1)];
  const shot = { ...mkShot({ id: SHOT, index: 1, label: "The jetty", keyframe: { filename: "still.png", subfolder: PROJECT, type: "output" },
    clip: { filename: "clip.mp4", subfolder: PROJECT, type: "output" }, clipRunId: CLIP_RUN }), keyframeRunId: RUN, durationSeconds: 5 };
  const project = { ...mkProject([shot]), id: PROJECT, name: "Plain words fixture", kind: "visual", song: null, brief: "She walks to the jetty.", treatment: "", targetDurationSeconds: 30 };
  const media = (runId, sha256, filename) => ({ ref: { filename, subfolder: PROJECT, type: "output" }, runId, sha256, receiptBound: true,
    verdict: { eventId: id("v1"), artifactSha256: sha256, verdict: "approved", actor: "human", recordedAt: "2026-11-24T00:00:00Z", note: "Keep her coat." }, error: null });
  const exportRow = (filename, sourceMatch) => ({ id: id("x1"), ref: { filename, subfolder: PROJECT, type: "output" }, entryId: ENTRY, sequenceSha256: HEX("ee05"),
    sha256: HEX("ff06"), byteLength: 2048, createdAt: "2026-11-24T00:00:00Z", seconds: 5, sourceMatch });
  const retrieval = {
    projectId: PROJECT, sourceSha: STATE_SHA, recordsSha: STATE_SHA, projectSourceSha: STATE_SHA, artifacts: [],
    shots: [{ shotId: SHOT, index: 1, label: "The jetty", still: media(RUN, STILL_SHA, "still.png"), clip: media(CLIP_RUN, CLIP_SHA, "clip.mp4"), manualReview: null,
      sourceSha: SOURCE_SHA, directionRevision: id("d1"), sourceError: null, stillPackageId: "ltx25-i2v-two-stage-crf12", motionPackageId: "ltx25-i2v-two-stage-crf12" }],
    jobsRead: true, jobs: [{ runId: id("r3"), shotId: SHOT, kind: "render", stage: "keyframe", status: "running", stopRequested: false, startedAt: null, updatedAt: "2026-11-24T00:00:00Z", error: null }],
    jobScope: "this project", budgetsRead: true,
    budgets: [{ authorizationId: GRANT, scope: "production-stills", status: "active", maxNewRuns: 2, effectiveMaxNewRuns: 2, usedRuns: 1, remainingNewRuns: 1,
      targets: [`${SHOT}:${SOURCE_SHA}:${id("d1")}`], runIds: [RUN], error: null }],
    hardware: { profileId: "dgx-spark", profileSource: "env", arch: "aarch64", memoryModel: "unified", physicalCapacityBytes: 130661003264, observedAt: "2026-11-24T00:00:00Z",
      modelListingReadable: true, memoryPolicy: "studio", memorySwitch: { available: true, setBy: "cockpit", hold: null }, packages: [], admission: "not-requested", error: null },
    cut: { sequence: { id: id("q1"), historyEntryId: ENTRY, revision: 3, name: "Main cut", fps: 24, frames: 120, seconds: 5, sourceSha256: HEX("ab07"), sources: [],
        exports: [exportRow(FILES[1], "current"), exportRow(FILES[1], "older-entry")], releaseApproval: "approved", error: null },
      edit: { enabled: true, fps: 24, seconds: 5, error: null },
      master: { ref: { filename: FILES[0], subfolder: PROJECT, type: "output" }, createdAt: "2026-11-24T00:00:00Z", sha256: HEX("ac08"), byteLength: 4096, clipCount: 1, seconds: 5,
        approved: false, sourceMatch: "older-entry", sourceMatchReason: "Its recorded inputs are an earlier entry's.", error: null } },
    errors: [],
  };
  const key = (status, jobs = []) => ({ key: "", status, acceptedId: null, acceptedVersion: null, acceptedOrigin: null, draftIds: [], locked: false, stale: false, staleReasons: [],
    staleSummary: [], findingCounts: { accepted: 0, drafts: 0 }, missingInputs: null, missingSummary: null, inputsError: null, orphaned: false, chosen: null, jobs });
  const planningJob = { id: JOB, projectId: PROJECT, stage: "film-design-style", key: "", status: "failed", artifactId: null, error: "The pass ran out of time.",
    createdAt: "2026-11-24T00:00:00Z", updatedAt: "2026-11-24T00:00:00Z" };
  const stages = [["film-notes", "film.notes", "ready"], ["film-look", "film.look", "draft"], ["film-design-style", "film.design.style", "failed"], ["film-design-presence", "film.design.presence", "waiting-upstream"]]
    .map(([stage, kind, status], order) => ({ stage, applicable: true, kind, passVersion: `${stage}@1`, schemaVersion: 1, order, keyed: false, choosable: false, keysError: null,
      keys: [key(status, stage === "film-design-style" ? [planningJob] : [])] }));
  const lookArtifact = { id: LOOK, projectId: PROJECT, kind: "film.look", key: "", version: 2, status: "draft", stale: false, content: look, contentSha: HEX("ad09"), inputsSha: HEX("ae10"),
    findings: [{ code: "QZ7X-K9VW", severity: "report", path: "pitches[0]", message: "The second frame repeats the first." }], origin: "planner", roomPassId: null, planningJobId: JOB };
  const snapshot = { messages: [], question: null, summary: "", state: { planningStages: stages, artifacts: [lookArtifact], proofs: [],
    proofAuthorizations: [{ authorizationId: id("g2"), artifactId: LOOK, letters: ["A"], status: "completed", maxNewRuns: 2, usedRuns: 2, completedImages: 2, reusedImages: 0, createdAt: "2026-11-24T00:00:00Z" }],
    preference: null, error: null, retrieval, production: { shots: [], stillCount: 1, clipCount: 1, nextStep: "Watch the cut." } } };
  return { project, snapshot };
}

const TOPICS = ["project", "story", "notes", "pitches", "proofs", "acceptance", "preference", "authorization", "findings", "identities", "jobs", "next", "places",
  "production", "review", "hardware", "cut", "length", "cast", "rendered", "editor"];
const FIXTURE_IDS = [PROJECT, SHOT, RUN, CLIP_RUN, GRANT, JOB, LOOK, ENTRY, CHARACTER, id("r3"), id("g2"), id("d1"), id("q1"), id("v1"), id("x1"),
  STILL_SHA, CLIP_SHA, SOURCE_SHA, STATE_SHA, ...FILES];
const SECTIONS = [...new Set(RND_FINDINGS.flatMap(row => [...directorCitedSections(row.reference ?? "")]))];

/** What a plain reply must never carry, by name. */
function leaks(text) {
  const found = [];
  for (const value of FIXTURE_IDS) if (text.includes(value)) found.push(`fixture id ${value}`);
  for (const row of RND_FINDINGS) if (new RegExp(`(?<![\\w-])${row.id}(?![\\w-])`).test(text)) found.push(`finding ${row.id}`);
  if (/§|MEASURED_REFERENCE/.test(text)) found.push("a MEASURED_REFERENCE section");
  for (const section of SECTIONS) if (new RegExp(`(?<![\\w-])${section.replace(/-/g, "\\-")}(?![\\w-])`, "i").test(text)) found.push(`section ${section}`);
  for (const match of text.matchAll(/(?<![\w-])[a-z][a-z0-9-]*@\d+\b/g)) found.push(`recipe@version ${match[0]}`);
  for (const host of FIRST_PARTY_PROFILE_IDS) if (new RegExp(`(?<![\\w-])${host}(?![\\w-])`).test(text)) found.push(`host id ${host}`);
  if (/\(env\)|aarch64/.test(text)) found.push("how the machine was detected");
  for (const match of text.matchAll(/(?<![\w-])film-[a-z]+(?:-[a-z]+)*(?![\w-])/g)) found.push(`planning step id ${match[0]}`);
  for (const match of text.matchAll(/(?<![\w$])[a-z]+[A-Z][A-Za-z0-9]*(?![\w])/g)) found.push(`camelCase key ${match[0]}`);
  return found;
}

test("the records answer, on every topic, carries no record id, hash, host id, step id, finding code or key", () => {
  const { project, snapshot } = fixture();
  const facts = readDirectorFacts(project, snapshot);
  const request = { topics: TOPICS, letter: null, latest: true, historical: true, quote: true, how: true };
  const text = renderDirectorFacts(facts, request, []);
  assert.ok(text.startsWith(DIRECTOR_RECORDS_LEAD), "the records lead opens it");
  assert.deepEqual(leaks(text), [], text);
  /* The facts are still there, in words: the machine, the allowance, the job, the exports, the finding. */
  for (const words of ["This machine: DGX Spark", "production stills allowance", "Shot 1's still render: running", "Export 1: made from this current entry",
    "Export 2: made from an earlier entry", "Report, version 2: The second frame repeats the first.", "Film style lock: failed"]) assert.ok(text.includes(words), words);
});

test("asked for ids, the records answer names them, so the plain words cost no record", () => {
  const { project, snapshot } = fixture();
  const text = renderDirectorFacts(readDirectorFacts(project, snapshot), { topics: TOPICS, letter: null, latest: true, historical: true }, [], { identities: true });
  for (const value of [GRANT, JOB, ENTRY, id("r3"), FILES[0], "QZ7X-K9VW"]) assert.ok(text.includes(value), value);
});

test("the camera and inside-scene replies say what the Studio does and measured, with no id, section or composer version", () => {
  const film = { kind: "visual", song: null };
  for (const profile of FIRST_PARTY_PROFILE_IDS) {
    const camera = directorFilmCameraAnswer("I want a slow tilt up from her boots to her face.", film, profile);
    assert.ok(camera, "precondition: a camera ask on a Film");
    assert.deepEqual(leaks(camera.text), [], `${profile}: ${camera.text}`);
    assert.ok(camera.sources.filter(row => row.kind === "rnd-finding").length > 0, "the findings are its sources");
  }
  const inside = directorFilmInsideAnswer("For the farmhouse part, I want a scene inside the Stone Farmhouse, in its kitchen, with her making tea before she leaves. Can we do that with the place we have?", film);
  assert.ok(inside, "precondition: an inside scene asked for on a Film");
  assert.deepEqual(leaks(inside.text), [], inside.text);
});

test("the withheld leads say why in words: an invented setting and a leak by their kind, never what they quoted", () => {
  const leads = [
    directorWithheldLead({ invented: ["eyeOrientation: strict", "face_anchor: true"], leaks: [], claims: false }),
    directorWithheldLead({ invented: [], leaks: ["instruction", "record"], claims: false }),
    directorWithheldLead({ invented: [], leaks: ["record"], claims: true, completion: "Only you can mark the film complete, in the Editor." }),
    ...Object.values(DIRECTOR_PLAIN_WITHHELD).flatMap(row => [row.reason, row.lead]),
  ];
  for (const lead of leads) assert.deepEqual(leaks(lead), [], lead);
  assert.match(leads[0], /referred to settings that do not exist in this app\./, "the invented settings are said not to exist");
  assert.doesNotMatch(leads[0], /eye ?orientation|face[ _]anchor|strict/i, "S1 disclosure audit: never the words it withheld");
});

/*
 * THE RECEIPT CARD AND THE CONFIRMATIONS (owner's decision, 2026-11-24). The Run-settings card keeps its ids, because it
 * is the receipt the artist asked for; so it appears only when the artist asks what a render used, never for advice or
 * an ordinary question. A verdict or render confirmation says what was recorded; its Run id and bytes are its sources,
 * and come back in brackets only when the artist's own words ask for ids.
 */
const { isRunSettingsQuestion, directorRunSettingsEvidenceText } = await import("@/lib/director/run-settings-evidence");
const { directorClipVerdictConfirmation, directorImageVerdictConfirmation, directorStillRenderConfirmation, directorMotionTestConfirmation } = await import("@/lib/director/production-commands");

test("the receipt card answers only a question about what a render used, and keeps its ids there", () => {
  for (const text of ["What settings did Shot 3's clip use?", "What seed and prompt did Shot 2 render with?", "Show the workflow this Run used.",
    "What sampler steps, CFG, and model did this Run use?"]) assert.equal(isRunSettingsQuestion(text), true, text);
  for (const text of ["Hello. What can you help me with on this film?", "Recommend an ordered plan to fix this film's weakest shots, starting with the most important.",
    "Mark the film complete for me.", "Can you draw the location views for me?", "Make the jetty scene longer.",
    "Suggest how to make the ending feel warmer while keeping her outfit and the order of the places unchanged.",
    "What model should I use for the jetty scene?", "Which workflow would you suggest to render the ending?", "What prompt is best to generate a warmer dawn?",
    "What is my next step now, and will it use the GPU?"]) assert.equal(isRunSettingsQuestion(text), false, text);
  /* Advice is read by its phrasing, never by a bare modal (review of d1104688): a polite ask for the receipt is still one. */
  for (const text of ["Could you tell me what seed Shot 3 used?", "Would you show me the settings Shot 2 rendered with?",
    "What seed did shot 3 use? I want to try it again."]) assert.equal(isRunSettingsQuestion(text), true, text);
  for (const text of ["Should I use a higher seed for Shot 3's render?", "What would you recommend for the settings of the next render?",
    "Which settings are best to render the jetty?", "Is it better to render with more steps?", "What seed do you suggest I use for Shot 2?"]) assert.equal(isRunSettingsQuestion(text), false, text);
  const card = directorRunSettingsEvidenceText({ state: "unknown", reason: "The receipt could not be read.", runId: id("r9") });
  assert.ok(card.includes(id("r9")), "asked for, the receipt names its Run");
});

test("a verdict or render confirmation says what was recorded; its Run and bytes are its sources, in brackets only when asked", () => {
  const RUN9 = id("r9"), SHA9 = HEX("9e9e");
  const unasked = [
    directorClipVerdictConfirmation({ shotIndex: 3, actor: "human", verdict: "approved", runId: RUN9, artifactSha256: SHA9, words: "Keep Shot 3 clip." }),
    directorClipVerdictConfirmation({ shotIndex: 3, actor: "agent", verdict: "rejected", runId: RUN9, artifactSha256: SHA9, words: "Reject Shot 3 clip." }),
    directorImageVerdictConfirmation({ shotIndex: 3, actor: "human", verdict: "approved", runId: RUN9, artifactSha256: SHA9, words: "Approve Shot 3's opening image." }),
    directorStillRenderConfirmation({ shotIndex: 3, runId: RUN9, words: "Render Shot 3's still." }),
    directorMotionTestConfirmation({ shotIndex: 3, runId: RUN9, usedRuns: 1, maximum: 1, remaining: 0, words: "Run 1 motion test for Shot 3." }),
  ];
  for (const reply of unasked) {
    assert.deepEqual(leaks(reply.text), [], reply.text);
    for (const value of [RUN9, SHA9]) assert.ok(!reply.text.includes(value), reply.text);
    assert.ok(reply.sources.some(row => row.id === RUN9), "its Run is a source");
    assert.match(reply.text, /Shot 3/);
  }
  assert.match(unasked[0].text, /^Your KEEP decision on Shot 3's clip is recorded\./);
  const asked = directorClipVerdictConfirmation({ shotIndex: 3, actor: "human", verdict: "approved", runId: RUN9, artifactSha256: SHA9, words: "Keep Shot 3 clip and give me its Run id and hash." });
  assert.ok(asked.text.includes(RUN9) && asked.text.includes(SHA9), "asked for, the ids are given");
  /* The re-review's explicit asks (86005b0f): "ID", "receipt" shown, "fingerprint", "UUID". */
  for (const words of ["Keep Shot 3 clip. What is Shot 3's ID?", "Keep Shot 3 clip and show me Shot 3's receipt.", "Keep Shot 3 clip. What's the fingerprint of its clip?",
    "Keep Shot 3 clip. What is the UUID of its Run?"]) {
    const reply = directorClipVerdictConfirmation({ shotIndex: 3, actor: "human", verdict: "approved", runId: RUN9, artifactSha256: SHA9, words });
    assert.ok(reply.text.includes(RUN9) && reply.text.includes(SHA9), words);
  }
});
