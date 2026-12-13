/**
 * A PLANNING-PHASE FILM ON THE REAL ROUTE, WITH THE 35B READER STUBBED (r15, PLANNING-CONTRACTS section 5): a Film with no
 * Shots whose planning has begun and whose planning question is waiting, built through the real planning owners on the
 * isolated store (tests/setup.mjs). `phase`: "notes" (Film Notes version 1, a draft), "notes-accepted" (accepted Notes and no
 * look: the "Develop three Film directions" question), "pitches" (accepted Notes and three Film pitches waiting).
 * Every model call is the brain at its HTTP boundary; the reader is `setDirectorSemanticForTests`, counted.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { filmLookFixture } from "./film-design-fixture.mjs";

process.env.BRAIN_URL = process.env.BRAIN_URL ?? "http://brain.test";

export const PITCH_TITLES = { A: "Mistbound Stillness", B: "Lantern Road", C: "Iron Quiet" };
export const MODEL_ANSWER = "A quiet ending earns itself when the film has let her hold still long enough for the choice to feel like hers.";
const BRIEF = "Mara walks slowly across the Old Stone Bridge at night. She stops beside the iron lamp while small wooden boats pass below, then turns back toward the farmhouse.";

/** The reading the stub returns: a full schema-shaped reading with `fields` over a studio default. */
export const stubReading = (NO_ARGS, fields) => ({ agreesToPending: false, operation: "studio", studioKind: null, args: { ...NO_ARGS }, shot: null, shotEvidence: "none", targetWords: "",
  candidates: [], changes: [], keep: [], camera: "unspecified", pace: "unspecified", mode: "do-now", presupposes: "nothing", declined: [], reason: "", ...fields });

export async function planningRoute(context, { phase = "notes" } = {}) {
  const store = await import("@/lib/projects/store");
  const artifacts = await import("@/lib/projects/planning/artifact-store");
  const planningJobs = await import("@/lib/projects/planning/job-store");
  const { readRoomPasses } = await import("@/lib/brain/room-pass");
  const { filmNotesStageDefinition } = await import("@/lib/projects/planning/stages/film-notes");
  const { filmLookStageDefinition } = await import("@/lib/projects/planning/stages/film-look");
  const { parseFilmLookV1 } = await import("@/lib/projects/planning/film-look-types");
  const { filmWordsSource } = await import("@/lib/projects/planning/film-sources");
  const { filmNotesPages, parseFilmNotesPage, mergeFilmNotesPages, FILM_NOTES_PAGE_CHARS } = await import("@/lib/projects/planning/film-notes");
  const { readDirectorConversation } = await import("@/lib/director/project-conversation-server");
  const server = await import("@/lib/director/semantic-shot-server");
  const { DIRECTOR_STUDIO_NO_ARGS: NO_ARGS } = await import("@/lib/director/semantic-shot-intent");
  const { POST } = await import("@/app/api/projects/[projectId]/director/route");

  const created = await store.createProject({ name: `Planning ${randomUUID()}`, kind: "visual", castPolicy: "single", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: BRIEF });
  const project = await store.getProject(created.id), words = filmWordsSource(project);
  const reading = mergeFilmNotesPages(filmNotesPages(words).map(page => parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"],
    dialogue: [], durations: [], ambiguities: [] }, page, words)), words, FILM_NOTES_PAGE_CHARS);
  const common = { projectId: project.id, key: "", schemaVersion: 1, origin: "brain", model: "fixture-planner" };
  const notes = artifacts.createPlanningDraft({ ...common, kind: "film.notes", passVersion: "film-notes@4", inputs: await filmNotesStageDefinition.inputs(project, ""), content: reading });
  if (phase !== "notes") artifacts.acceptPlanningArtifact(project.id, "film.notes", notes.id, { decidedBy: "artist" });
  if (phase === "pitches") {
    /* Each pitch casts one real library character (a pitch casting an unknown id cannot be chosen). */
    const characters = await import("@/lib/projects/character-store");
    const actor = await characters.createCharacter({ name: `Mara ${randomUUID().slice(0, 6)}`, description: "" });
    await characters.updateCharacter(actor.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
    const raw = filmLookFixture(reading.notes.scenes[0].id);
    for (const pitch of raw.pitches) {
      pitch.title = PITCH_TITLES[pitch.letter];
      pitch.cast = [{ characterId: actor.id, form: "a woman", why: "Mara, named by the brief." }];
      pitch.keyFrames = pitch.keyFrames.map(frame => ({ ...frame, characterId: actor.id }));
    }
    const parsed = parseFilmLookV1(raw);
    assert.equal(parsed.ok, true, parsed.error);
    artifacts.createPlanningDraft({ ...common, kind: "film.look", passVersion: "film-look@4", inputs: await filmLookStageDefinition.inputs(await store.getProject(project.id), ""), content: parsed.value });
  }
  const snapshot = async () => readDirectorConversation(await store.getProjectReadOnly(created.id));
  const shown = await snapshot();
  const expected = { notes: ["film-notes", "draft"], "notes-accepted": ["film-notes", "accepted"], pitches: ["film-look", "draft"] }[phase];
  assert.deepEqual([shown.question?.binding.stage, shown.question?.status], expected, `precondition: the ${phase} question is waiting`);

  const completions = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return href.endsWith("/queue") ? Response.json({ queue_running: [], queue_pending: [] }) : new Response("unavailable", { status: 503 });
    if (!href.startsWith("http://brain.test/")) return new Response("unavailable", { status: 503 });
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) {
      const body = JSON.parse(init.body);
      completions.push(body);
      if (!body.stream) return Response.json({ choices: [{ message: { content: MODEL_ANSWER }, finish_reason: "stop" }] });
      const encoder = new TextEncoder();
      return new Response(new ReadableStream({ start(controller) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: MODEL_ANSWER } }] })}\n\n`));
        controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`));
        controller.close();
      } }), { headers: { "content-type": "text/event-stream" } });
    }
    throw new Error(`unexpected request ${href}`);
  });
  let next = null, readings = 0;
  const prompts = [], schemas = [];
  const set = (fields) => { next = fields; server.setDirectorSemanticForTests({ select: async () => ({ role: "planner", basis: "planner-idle", reason: "" }), sleep: async () => undefined, waitMs: 10,
    brain: async (messages, options) => { readings += 1; prompts.push(messages); schemas.push(options?.jsonSchema ?? null); return JSON.stringify(stubReading(NO_ARGS, next)); } }); };
  const call = async (body) => { const response = await POST(new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ projectId: created.id }) }); return { status: response.status, json: await response.json() }; };
  /** A typed turn exactly as the composer sends it while the question shows: bound to the question waiting. */
  const say = async (text, body = {}) => {
    const question = (await snapshot()).question;
    return call({ text, shotId: null, requestId: `r15-${randomUUID()}`, ...(question ? { replyToMessageId: question.binding.messageId } : {}), ...body });
  };
  const press = async (message, overrides = {}) => { const card = message.conversation.semanticProposal;
    return call({ text: card.button, requestId: `r15-${randomUUID()}`, command: card.command, semanticPress: { proposalMessageId: message.id, commandSha: card.commandSha }, ...overrides }); };
  /** What a turn could write: the planning versions, the planning jobs, the project's story adoption, and the Room Pass count. */
  const state = async () => ({
    artifacts: ["film.notes", "film.look"].flatMap(kind => artifacts.listPlanningArtifactsOfKind(created.id, kind)).map(row => [row.kind, row.version, row.status]).sort(),
    /* By id, stage and note (a runner may move a queued job's status on its own; a new job is what a turn would add). */
    jobs: planningJobs.listPlanningJobs(created.id).map(row => [row.id, row.stage, row.note ?? null]).sort(),
    adoption: (await store.getProjectReadOnly(created.id)).directorStoryAdoption ?? null,
  });
  const roomPasses = () => readRoomPasses(created.id, 200).length;
  return { id: created.id, store, artifacts, planningJobs, NO_ARGS, set, say, call, press, snapshot, state, roomPasses, completions, server,
    counts: () => ({ readings }), prompts: () => prompts, schemas: () => schemas };
}

export const flagOn = (planning) => {
  const before = process.env.ZB_DIRECTOR_SEMANTIC, beforePlanning = process.env.ZB_DIRECTOR_SEMANTIC_PLANNING;
  process.env.ZB_DIRECTOR_SEMANTIC = "on";
  if (planning === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC_PLANNING; else process.env.ZB_DIRECTOR_SEMANTIC_PLANNING = planning;
  return () => {
    if (before === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC; else process.env.ZB_DIRECTOR_SEMANTIC = before;
    if (beforePlanning === undefined) delete process.env.ZB_DIRECTOR_SEMANTIC_PLANNING; else process.env.ZB_DIRECTOR_SEMANTIC_PLANNING = beforePlanning;
  };
};
