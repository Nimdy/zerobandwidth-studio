/**
 * DRAFT STOPPED BEING REFUSED OVER A FORM (2026-11-28). The writer was told `form` is "a noun phrase without clothing"
 * while the reader refuses hair, skin and the like too, so the 4B put appearance in `form` and the whole Draft was
 * refused. The instructions now quote the reader's own vocabulary, and the story parse moves appearance from `form` into
 * `design` (re-reading the head with the unchanged reader) instead of discarding it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { parseDirectorStoryContent } = await import("@/lib/director/story-development-server");
const { parseCharacterCastForm, castFormWriterRule, castFormForbiddenWords, splitCastFormAppearance } = await import("@/lib/projects/character-cast-form");

const story = (form, design = "An adult woman.", pronoun = "she") => ({ title: "Dawn walk",
  outline: "Mara leaves the Stone Farmhouse at dawn and walks to the Lake Jetty, where she stops to watch the still water.",
  characters: [{ name: "Mara", role: "walks to the lake", design, castForm: { embodiment: "human", form, pronoun } }],
  locations: [{ name: "Stone Farmhouse", description: "A stone farmhouse." }] });
const quiet = (fn) => { const warn = console.warn; const lines = []; console.warn = (...a) => lines.push(a.join(" ")); try { return [fn(), lines]; } finally { console.warn = warn; } };

const MOVED = [
  ["a young woman with long dark hair", "a young woman"],
  ["a woman in a red coat", "a woman"],
  ["a barefoot girl", "a girl"],
  ["a man wearing a grey hoodie", "a man"],
  ["an old fisherman, with a white beard", "an old fisherman"],
  ["a girl whose hair is braided", "a girl"],
  ["a woman dressed in a long dress", "a woman"],
  ["a shirtless boy", "a boy"],
  ["a person with long hair", "a person"],
];
for (const [form, head] of MOVED) {
  test(`"${form}" keeps its head as the form and its appearance in the design`, () => {
    const [content, logged] = quiet(() => parseDirectorStoryContent(story(form)));
    const row = content.characters[0];
    assert.equal(row.castForm.form, head);
    assert.ok(row.design.includes(form.charAt(0).toUpperCase() + form.slice(1) + "."), `design keeps it: ${row.design}`);
    assert.ok(row.design.startsWith("An adult woman."), "the writer's own design is untouched");
    assert.ok(logged.some((line) => line.includes("moved appearance")), "the move is logged");
  });
}

test("a form that passes the reader is untouched, and a design that already says it is not repeated", () => {
  const [plain] = quiet(() => parseDirectorStoryContent(story("a tall man with a scar")));
  assert.equal(plain.characters[0].castForm.form, "a tall man with a scar");
  assert.equal(plain.characters[0].design, "An adult woman.");
  const [dup] = quiet(() => parseDirectorStoryContent(story("a woman in a red coat", "A woman in a red coat, tired.")));
  assert.equal(dup.characters[0].design, "A woman in a red coat, tired.");
});

const REFUSED = ["a woman's long red hair", "a long red coat", "wearing a red coat", "with long dark hair", "a hat", "hair", "she has long hair"];
for (const form of REFUSED) {
  test(`"${form}" is still refused`, () => {
    const [outcome] = quiet(() => { try { parseDirectorStoryContent(story(form)); return "accepted"; } catch (error) { return error; } });
    assert.notEqual(outcome, "accepted");
    assert.match(String(outcome.message), /^The story writer described Mara/);
  });
}

test("a design with no room for the moved appearance refuses as before", () => {
  const [outcome] = quiet(() => { try { parseDirectorStoryContent(story("a woman in a red coat", "x".repeat(690))); return "accepted"; } catch (error) { return error; } });
  assert.notEqual(outcome, "accepted");
  assert.match(String(outcome.message), /by what they wear or look like/);
});

test("the reader itself is unchanged: it still refuses every shape the story parse repairs", () => {
  for (const [form] of MOVED) assert.equal(parseCharacterCastForm({ embodiment: "human", form, pronoun: "she" }).ok, false, form);
});

test("the writer's instruction quotes the reader's vocabulary and states its contract", () => {
  const rule = castFormWriterRule();
  for (const word of castFormForbiddenWords()) assert.ok(rule.includes(word), `names ${word}`);
  for (const word of ["hair", "barefoot", "coat"]) assert.ok(castFormForbiddenWords().includes(word));
  assert.match(rule, /design/);
  assert.match(rule, /what the character IS/);
  assert.match(rule, /not the design/);
  // Every form the instruction offers as an example must read.
  for (const form of ["a woman", "an old fisherman", "a small fox"]) {
    assert.equal(parseCharacterCastForm({ embodiment: "human", form, pronoun: "she" }).ok, true, form);
    assert.ok(rule.includes(`"${form}"`));
  }
  const server = readFileSync(new URL("../lib/director/story-development-server.ts", import.meta.url), "utf8");
  assert.ok(server.includes("${castFormWriterRule()}"), "the prompt is built from this same rule");
});

test("MUTATION: without the split, the live shapes are refused", () => {
  assert.equal(splitCastFormAppearance({ embodiment: "human", form: "a woman in a red coat", pronoun: "she" })?.form.form, "a woman");
  assert.equal(splitCastFormAppearance({ embodiment: "human", form: "a person", pronoun: "she" }), null);
  // The same parse with the splitter disabled (what the code did before): the reader alone refuses.
  for (const [form] of MOVED) assert.equal(parseCharacterCastForm({ embodiment: "human", form, pronoun: "she" }).ok, false);
});
