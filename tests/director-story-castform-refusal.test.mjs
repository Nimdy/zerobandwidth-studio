/**
 * A REFUSED STORY PROPOSAL SPEAKS PLAINLY (wave 2, 2026-11-23). The Director baseline's probe 006 ("Propose a story for
 * this film.") showed the artist "castForm.form describes clothing or appearance (hair). Say what the character is…":
 * the record's field path. The artist now reads plain words; the field path stays in the server log.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const store = await import("@/lib/projects/store");
const { executeDirectorStoryCommand, directorStorySourceSha, directorStoryCastFormWords } = await import("@/lib/director/story-development-server");
const { refusalText } = await import("@/lib/server/refusal-text");

const story = (form) => ({ title: "Dawn walk",
  outline: "Bandwidth leaves the Stone Farmhouse at dawn. She walks the field path to the Lake Jetty, where Orin waits, and stops to watch the still water.",
  characters: [{ name: "Bandwidth", role: "walks to the lake", design: "An adult woman.", castForm: { embodiment: "human", form, pronoun: "she" } },
    { name: "Orin", role: "waits at the jetty", design: "An adult man.", castForm: { embodiment: "human", form: "a man", pronoun: "he" } }],
  locations: [{ name: "Stone Farmhouse", description: "A stone farmhouse." }, { name: "Lake Jetty", description: "A wooden jetty." }] });

test("a proposal whose person is described by what she wears is refused in plain words; the field path goes to the server log", async (context) => {
  const created = await store.createProject({ name: `Cast form ${randomUUID()}`, kind: "visual", castPolicy: "ensemble", directorCastsLibrary: false, targetDurationSeconds: 60 });
  await store.updateProject(created.id, { brief: "Bandwidth walks from the farmhouse to the lake at dawn." });
  const project = await store.getProject(created.id);
  const logged = [];
  context.mock.method(console, "warn", (...args) => { logged.push(args.join(" ")); });
  let calls = 0;
  const failure = await executeDirectorStoryCommand({ projectId: project.id, requestId: randomUUID(), userMessageId: randomUUID(), assistantMessageId: randomUUID(),
    command: { kind: "propose-story", sourceSha: directorStorySourceSha(project), note: "Propose the story." } },
  { brain: async () => { calls++; return JSON.stringify(story("a woman's long red hair")); }, queue: async () => { throw new Error("A proposal cannot queue planning"); } })
    .then(() => null, (error) => error);
  assert.ok(failure, "the proposal is refused");
  assert.equal(calls, 2, "one repair, then the plain answer");
  const shown = refusalText(failure, "fallback", "test");
  assert.doesNotMatch(shown, /castForm|\.form\b|embodiment|pronoun must/, "no field path reaches the artist");
  assert.match(shown, /^The story writer described Bandwidth by what they wear or look like \(hair\) instead of what they are, such as “a woman”/);
  assert.match(shown, /No story was drafted; ask again for a new one\.$/);
  assert.ok(logged.some((line) => line.includes("castForm.form describes clothing or appearance (hair)")), "the field path is in the server log");
});

test("any other refused form is said plainly too", () => {
  const words = directorStoryCastFormWords("Orin", "castForm.pronoun must be one of he, she, they, it.");
  assert.doesNotMatch(words, /castForm|pronoun must/);
  assert.match(words, /^The story writer described Orin in a way the Studio cannot use: it should be a short phrase saying what they are/);
  assert.match(directorStoryCastFormWords("", "castForm.form contains a control character."), /^The story writer described one of the people/);
});
