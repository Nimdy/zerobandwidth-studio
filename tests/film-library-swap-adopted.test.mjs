/**
 * SWAP OR REMOVE WHAT THE ADOPTED STORY CAST (owner, 2026-11-16: "if I removed bandwidth because it was the wrong
 * one... we just gotta cover that"). Bandwidth is adopted: the story the artist adopted cast her library record by
 * name. Before this, nothing could swap or remove her short of rewriting the story, which made every later stage
 * out of date. Now the film records the change; the story's words, its content hash and its adoption are untouched,
 * and every planning reader of the adopted bindings sees the change through one owner (`filmEffectiveAdoptedRows`):
 * the film's library, the look's prompt, who it may cast, and the asset phase's new people.
 * Hermetic: no model, no network, no render.
 */
import { register } from "node:module";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import assert from "node:assert/strict";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);
const previousFetch = globalThis.fetch;
globalThis.fetch = async () => { throw new Error("This test cannot invoke a model or network"); };
after(() => { globalThis.fetch = previousFetch; });

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const locations = await import("@/lib/projects/location-store");
const { appendDirectorMessage } = await import("@/lib/projects/director");
const { executeDirectorStoryCommand, directorStorySourceSha } = await import("@/lib/director/story-development-server");
const { currentFilmAdoptedDesigns } = await import("@/lib/projects/planning/film-adopted-design-source-server");
const { filmEffectiveAdoptedRows, filmLibraryOverrideRefs } = await import("@/lib/projects/planning/film-library");
const artifacts = await import("@/lib/projects/planning/artifact-store");
const pages = await import("@/lib/projects/planning/film-notes");
const words = await import("@/lib/projects/planning/film-sources");
const { FILM_SOURCE_REFS } = await import("@/lib/projects/planning/film-types");
const { filmLookStageDefinition: lookStage } = await import("@/lib/projects/planning/stages/film-look");
const projectRoute = await import("@/app/api/projects/[projectId]/route");
const libraryRoute = await import("@/app/api/projects/[projectId]/film-library/route");

const ctx = (projectId) => ({ params: Promise.resolve({ projectId }) });
const patch = (projectId, body) => projectRoute.PATCH(new Request("http://sandbox/api/projects", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), ctx(projectId));
const view = async (projectId) => (await libraryRoute.GET(new Request("http://sandbox/api"), ctx(projectId))).json();

async function film() {
  const tag = randomUUID().slice(0, 8);
  const bandwidth = await characters.createCharacter({ name: `Bandwidth ${tag}`, description: "" });
  await characters.updateCharacter(bandwidth.id, { castForm: { embodiment: "human", form: "a woman", pronoun: "she" } });
  const zero = await characters.createCharacter({ name: `Zero ${tag}`, description: "" });
  await characters.updateCharacter(zero.id, { castForm: { embodiment: "human", form: "a tall man", pronoun: "he" } });
  const core = await locations.createLocation({ name: `Deep Core ${tag}`, description: "A round chamber of humming server pillars." });
  const spare = await locations.createLocation({ name: `Neon Gutter ${tag}`, description: "A wet alley of signs." });
  let project = await store.createProject({ name: `Adopted swap ${tag}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: true, targetDurationSeconds: 90 });
  const content = { title: "The Turn", outline: `${bandwidth.name} leaves ${core.name} with Orin. Orin follows her into Alder Courtyard.`,
    characters: [{ name: bandwidth.name, role: "leads the way", design: "Her part in this story: she leads.", existing: true }, { name: "Orin", role: "follows", design: "An adult man in a navy work jacket.", castForm: { embodiment: "human", form: "a man", pronoun: "he" }, existing: false }],
    locations: [{ name: core.name, description: "Where it starts.", existing: true }, { name: "Alder Courtyard", description: "A courtyard paved with red basalt.", existing: false }] };
  const assistantMessageId = randomUUID();
  const proposed = await executeDirectorStoryCommand({ projectId: project.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId,
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(project), note: `A short story with ${bandwidth.name} in ${core.name}.` } },
  { brain: async () => JSON.stringify(content), queue: async () => { throw new Error("A proposal cannot queue planning"); } });
  await appendDirectorMessage(project.id, { role: "assistant", shotId: null, shotLabel: null, text: proposed.text, roomPassId: proposed.roomPassId,
    conversation: { kind: "reply", source: "advisor", story: proposed.story } }, undefined, { id: assistantMessageId });
  const adopted = await store.adoptProjectStoryIfCurrent(project.id, directorStorySourceSha(project), proposed.story.content,
    { proposalMessageId: proposed.story.binding.messageId, contentSha: proposed.story.binding.contentSha, userMessageId: randomUUID(), requestId: randomUUID() });
  assert.equal(adopted.outcome, "saved");
  project = adopted.project;
  return { project, story: proposed.story, bandwidth, zero, core, spare };
}

/** The look's admission context after the Film notes are accepted, with the inputs the look declares now. */
async function lookContext(project) {
  const raw = words.filmWordsSource(project), page = pages.filmNotesPages(raw)[0];
  const notes = pages.mergeFilmNotesPages([pages.parseFilmNotesPage({ version: 3, pageId: page.pageId, headings: [], narratives: ["L1"], dialogue: [], durations: [], ambiguities: [] }, page, raw)], raw);
  const existing = artifacts.currentAcceptedPlanningArtifact(project.id, "film.notes", "");
  const note = existing ?? (() => {
    const draft = artifacts.createPlanningDraft({ projectId: project.id, kind: "film.notes", key: "", schemaVersion: 1, passVersion: "film-notes@4", origin: "brain",
      inputs: { [FILM_SOURCE_REFS.words]: notes.notes.sourceSha256 }, content: notes });
    artifacts.acceptPlanningArtifact(project.id, "film.notes", draft.id, { decidedBy: "isolated-fixture-artist" });
    return artifacts.getPlanningArtifact(draft.id);
  })();
  const inputs = await lookStage.inputs(project, "");
  return { projectId: project.id, project, stage: "film-look", key: "", jobId: randomUUID(), inputs, readInput: (ref) => ref === "film.notes:" ? note : null,
    signal: new AbortController().signal, ensurePlanner: async () => { throw new Error("This test cannot start a Planner"); } };
}
const promptLine = (messages, label) => {
  const line = messages.flatMap((message) => message.content.split("\n")).find((row) => row.startsWith(`${label}: `));
  return line ? JSON.parse(line.slice(label.length + 2)) : null;
};

test("an adopted character is swapped by the film, not by rewriting the story: every reader of the binding sees the replacement through one owner", async () => {
  const f = await film();
  assert.equal(f.story.content.characters[0].libraryId, f.bandwidth.id, "the story cast her record by name");
  assert.equal(f.story.content.locations[0].libraryId, f.core.id);
  const before = await view(f.project.id);
  assert.deepEqual(before.characters.map((row) => [row.id, row.source]), [[f.bandwidth.id, "adopted"]]);

  const refused = await patch(f.project.id, { filmLibrary: { locationIds: [], characterIds: [], overrides: { characters: { [f.zero.id]: f.bandwidth.id } } } });
  assert.equal(refused.status, 400, "a record the film does not use cannot be swapped");
  assert.match((await refused.json()).error, /not in this film/);

  const saved = await patch(f.project.id, { filmLibrary: { locationIds: [], characterIds: [], overrides: { characters: { [f.bandwidth.id]: f.zero.id } } } });
  assert.equal(saved.status, 200, await saved.clone().text());
  const project = await store.getProject(f.project.id);
  assert.deepEqual(project.directorStoryAdoption, f.project.directorStoryAdoption, "the adoption is untouched");
  assert.equal(project.treatment, f.project.treatment, "the story's words are untouched");
  assert.equal((await currentFilmAdoptedDesigns(project)).contentSha, f.story.binding.contentSha, "the adopted content and its hash are untouched");
  const after = await view(f.project.id);
  assert.deepEqual(after.characters.map((row) => [row.id, row.source, row.replaces]), [[f.zero.id, "adopted", f.bandwidth.id]], "Zero plays the part, still marked adopted");
  assert.deepEqual(after.changed.map((row) => [row.kind, row.id, row.name, row.to, row.toName, row.source]), [["character", f.bandwidth.id, f.bandwidth.name, f.zero.id, f.zero.name, "adopted"]]);

  const context = await lookContext(project);
  assert.deepEqual(Object.keys(context.inputs).filter((ref) => ref.startsWith("source.library-override:")), filmLibraryOverrideRefs(project), "the look records the swap");
  const material = await lookStage.gather(context);
  const designs = promptLine(lookStage.messages(material, null, null), "ADOPTED_STORY_DESIGNS_JSON");
  assert.deepEqual(designs.characters[0], { name: f.bandwidth.name, role: "leads the way", design: "Her part in this story: she leads.",
    castForm: { embodiment: "human", form: "a tall man", pronoun: "he" }, libraryId: f.zero.id }, "the role keeps its story words; the record that plays it, and its recorded form, are Zero's");
  assert.equal(designs.contentSha, f.story.binding.contentSha);
  assert.deepEqual(promptLine(lookStage.messages(material, null, null), "FILM_LIBRARY_JSON").characters, [{ characterId: f.zero.id, name: f.zero.name, source: "adopted" }]);
  assert.equal(material.cast.characters.some((row) => row.id === f.bandwidth.id), false, "the swapped-away record is not cast in this film");
  assert.equal(material.cast.characters.some((row) => row.id === f.zero.id), true);
});

test("removing an adopted place or person unbinds the role: the story keeps it, no library record plays it, and the asset phase would make it new", async () => {
  const f = await film();
  const saved = await patch(f.project.id, { filmLibrary: { locationIds: [], characterIds: [], overrides: { locations: { [f.core.id]: null }, characters: { [f.bandwidth.id]: null } } } });
  assert.equal(saved.status, 200, await saved.clone().text());
  const project = await store.getProject(f.project.id);
  const read = await view(f.project.id);
  assert.deepEqual([read.locations, read.characters], [[], []], "nothing from the library plays a part now");
  const material = await lookStage.gather(await lookContext(project));
  const designs = promptLine(lookStage.messages(material, null, null), "ADOPTED_STORY_DESIGNS_JSON");
  assert.equal(Object.hasOwn(designs.characters[0], "libraryId"), false);
  assert.equal(Object.hasOwn(designs.locations[0], "libraryId"), false);
  assert.equal(designs.characters[0].name, f.bandwidth.name, "the role is the story's, word for word");
  assert.equal(promptLine(lookStage.messages(material, null, null), "FILM_LIBRARY_JSON"), null, "with nothing from the library the prompt is asked as a film with none");
  /* The one owner, read the way the asset phase reads the story: a removed role is a new person to develop, a swapped one stays bound. */
  const rows = filmEffectiveAdoptedRows(f.story.content, project, []);
  assert.deepEqual(rows.characters.filter((row) => !row.libraryId).map((row) => row.name), [f.bandwidth.name, "Orin"]);
  const swapped = filmEffectiveAdoptedRows(f.story.content, { filmLibrary: { locationIds: [], characterIds: [], overrides: { characters: { [f.bandwidth.id]: f.zero.id } } } },
    [{ id: f.zero.id, castForm: { embodiment: "human", form: "a tall man", pronoun: "he" } }]);
  assert.deepEqual(swapped.characters.map((row) => row.libraryId ?? null), [f.zero.id, null]);
  assert.deepEqual(filmEffectiveAdoptedRows(f.story.content, { filmLibrary: { locationIds: [], characterIds: [] } }, []), { characters: f.story.content.characters, locations: f.story.content.locations },
    "a film that changed nothing reads the story exactly as adopted");
});
