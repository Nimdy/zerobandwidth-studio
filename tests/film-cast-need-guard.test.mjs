/**
 * NO CAST RUN WHILE THE LOOK STILL NEEDS SOMEONE (2026-11-16, the owner's film: look B needed a drawn Bandwidth, the
 * next-step card offered "Start the cast", and the cast came back blocked: "it cannot substitute a character for an
 * unmet need"). The cast pass must name exactly the chosen pitch's cast, so a Run while a need is open can only fail.
 *
 * Held here on the real isolated stores, with only the next model call replaced:
 *   1. the one run admission (`queuePlanningRun`) refuses a cast Run while the accepted look's chosen pitch has a need,
 *      whoever asks (the card, Try again, Update, a correction), and queues nothing;
 *   2. the Director's own continuation waits there too, whether or not the library is cast (it used to wait only
 *      with the library off, which is how the owner's library-on film reached the blocked Run).
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import * as store from "@/lib/projects/store";
import * as artifacts from "@/lib/projects/planning/artifact-store";
import { filmWordsSource } from "@/lib/projects/planning/film-sources";
import { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages } from "@/lib/projects/planning/film-notes";
import { filmLookFixture, filmStyleFixture } from "./film-design-fixture.mjs";
import { parseFilmLookV1 } from "@/lib/projects/planning/film-look-types";
import { filmLookStageDefinition } from "@/lib/projects/planning/stages/film-look";
import { filmStyleStage } from "@/lib/projects/planning/stages/film-design";
import { continueFilmPlanningAfterStyle, readDirectorConversation, executeDirectorPlanningCommand } from "@/lib/director/project-conversation-server";
import { acceptPlanningStageArtifact, queuePlanningRun } from "@/lib/projects/planning/planning-route-server";
import { listPlanningJobs } from "@/lib/projects/planning/job-store";

async function film(t, { castsLibrary }) {
  t.mock.method(globalThis, "fetch", async (url) => {
    if (["http://127.0.0.1:8188/models", "http://127.0.0.1:8188/system_stats"].includes(String(url))) return new Response("Fixture inventory unavailable", { status: 503 });
    throw new Error("This fixture must not contact a service.");
  });
  const created = await store.createProject({ name: `Need guard ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: castsLibrary });
  await store.updateProject(created.id, { treatment: "A courier waits in a concrete hall beside a closed steel door.", brief: "" });
  const project = await store.getProject(created.id), source = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(source).map((page) => parseFilmNotesPage({ version: 3, pageId: page.pageId,
    headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, source)), source);
  const draft = (kind, content, inputs) => artifacts.createPlanningDraft({ projectId: project.id, kind, key: "", schemaVersion: 1, passVersion: "test-need-guard", origin: "brain", inputs, content });
  draft("film.notes", reading, { "source.film-words:": reading.notes.sourceSha256 });
  const calls = [];
  const look = () => {
    const raw = filmLookFixture(reading.notes.scenes[0].id);
    for (const pitch of raw.pitches) {
      pitch.cast = [{ needs: "a drawn version of the courier", why: "the library holds her only as a photograph" }];
      pitch.keyFrames = pitch.keyFrames.map((frame) => ({ ...frame, presence: "anonymous", characterId: null, words: "A courier stands beside a closed steel door." }));
    }
    const parsed = parseFilmLookV1(raw); assert.equal(parsed.ok, true, parsed.error); return parsed.value;
  };
  const next = async (projectId, stage) => {
    calls.push(stage);
    const latest = await store.getProject(project.id);
    if (stage === "film-look") draft("film.look", look(), await filmLookStageDefinition.inputs(latest, ""));
    else if (stage === "film-design-style") draft("film.design.style", filmStyleFixture(), await filmStyleStage.inputs(latest, ""));
    else throw new Error(`The cast must never be queued while the look needs someone: ${stage}`);
    return { body: { planningJobId: `synthetic-${stage}` } };
  };
  const execute = async (kind, extra = {}) => {
    const state = await readDirectorConversation(await store.getProject(project.id));
    return executeDirectorPlanningCommand(project.id, state, { kind, binding: state.question.binding, ...extra }, { correct: next });
  };
  await execute("accept-notes");
  draft("film.look", look(), await filmLookStageDefinition.inputs(await store.getProject(project.id), ""));
  await execute("choose-pitch", { choice: "B", continueTextPlanning: true });
  return { project, calls, execute };
}

for (const castsLibrary of [true, false]) {
  test(`with the library ${castsLibrary ? "cast" : "off"}, the Director's continuation waits at the cast and the run admission refuses it while the look needs someone`, async (t) => {
    const f = await film(t, { castsLibrary });
    assert.deepEqual(f.calls, ["film-design-style"]);
    /* The style is settled with the look (2026-12-04): its accept and the hand-off after it are the planning owner's own. */
    await acceptPlanningStageArtifact(f.project.id, "film-design-style", { artifactId: artifacts.listPlanningArtifactVersions(f.project.id, "film.design.style", "")[0].id });
    const result = { continuation: await continueFilmPlanningAfterStyle(f.project.id, { correct: async () => assert.fail("the cast was queued") }) };
    assert.equal(result.continuation.status, "waiting");
    assert.equal(result.continuation.stage, "film-design-presence");
    assert.match(result.continuation.reason, /Develop and review the new character and location references/);
    assert.deepEqual(f.calls, ["film-design-style"], "the cast was never queued");

    /* Every other way a cast Run is asked for goes through the one admission, which refuses it by name. */
    for (const body of [{}, { fresh: true }, { fresh: true, note: "Fix what the checks found." }]) {
      await assert.rejects(queuePlanningRun(f.project.id, "film-design-presence", body),
        (error) => error.status === 409 && /^Look B still needs “a drawn version of the courier”\. Make that character with the Director and carry it into the look first/.test(error.message));
    }
    assert.deepEqual(listPlanningJobs(f.project.id, { limit: 50 }).filter((job) => job.stage === "film-design-presence"), [], "nothing was queued");
    assert.equal(artifacts.listPlanningArtifactVersions(f.project.id, "film.design.presence", "").length, 0);
  });
}
