/**
 * THE PROJECT BIBLE (#166). The owner's 38,781-character manifest could not
 * be saved (a 20,000 limit), and every planning pass read its first 6,000
 * characters. The Bible keeps it whole, splits it into sections losslessly,
 * reads one section per brain call, and keeps only quotes that are really in
 * their section.
 */
import { register } from "node:module";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const B = await import("@/lib/projects/project-bible");
const store = await import("@/lib/projects/store");
const server = await import("@/lib/projects/project-bible-server");
const projectRoute = await import("@/app/api/projects/[projectId]/route");
const { projectBibleReadMessages } = await import("@/lib/brain/prompts");

const MANIFEST = fs.readFileSync("public/sample-storypack/Producer-Storyboard.md", "utf8");
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");

test("the manifest splits into its sections losslessly, each hashed as node hashes it, with every track's table rows verbatim", () => {
  const sections = B.projectBibleSections(MANIFEST);
  assert.equal(sections.map((s) => s.text).join(""), MANIFEST, "joined, the sections are the manifest byte for byte");
  assert.equal(sections.length, 13);
  for (const section of sections) {
    assert.equal(section.sha256, sha(section.text), `§${section.index}`);
    assert.ok(section.text.length <= B.PROJECT_BIBLE_SECTION_MAX_CHARS);
  }
  const tracks = sections.filter((s) => s.title.startsWith("Track "));
  assert.equal(tracks.length, 11);
  for (const track of tracks) assert.equal(track.table?.rows.length, 12, track.title);
  const first = tracks[0].table;
  assert.deepEqual(first.columns, ["#", "Time", "Shot", "Visual action", "Camera", "Animation motion"]);
  assert.deepEqual(first.rows[0], ["1", "0:00–0:28", "BEFORE EXISTENCE", "No horizon, ground, direction, or identity. Only pressure moving through an immeasurable black-indigo field.", "Imperceptible drift", "Sub-bass pressure expands the particle field"]);
  assert.deepEqual(sections[1].path, ["CODING REALITY — Complete Animated Storyboard Production Manifest", "Global animation language"]);
  for (const s of ["", "é🎵", "x".repeat(55), "x".repeat(56), "y".repeat(1000)]) assert.equal(B.projectBibleSha256(s), sha(s));
});

test("a section past the cap is cut into parts at line ends, still lossless, and a long table keeps its header in every part", () => {
  const rows = Array.from({ length: 400 }, (_, i) => `| ${i + 1} | 0:${String(i).padStart(2, "0")} | A beat with some words in it for row ${i + 1} |`).join("\n");
  const source = `# One long track\n\n| # | Time | Visual action |\n| -: | :--- | :--- |\n${rows}\n\nAfter the table.\n`;
  const sections = B.projectBibleSections(source);
  assert.ok(sections.length > 2);
  assert.equal(sections.map((s) => s.text).join(""), source);
  assert.ok(sections.every((s) => s.text.length <= B.PROJECT_BIBLE_SECTION_MAX_CHARS));
  assert.match(sections[1].title, /^One long track \(part 2 of \d+\)$/);
  assert.equal(sections.reduce((n, s) => n + (s.table?.rows.length ?? 0), 0), 400, "every row is kept once");
  assert.ok(sections.every((s) => !s.table || s.table.columns.join() === "#,Time,Visual action"), "the header is carried into later parts");
  const plain = "A sentence of prose. ".repeat(900);
  const parts = B.projectBibleSections(plain);
  assert.equal(parts.map((s) => s.text).join(""), plain);
  assert.equal(parts[0].title, "Opening (part 1 of 4)");
});

test("the index keeps only quotes and names that are in the section, and says why it left the rest out", () => {
  const section = "Zero exists first as one **cyan circular core**, a center before a body. The Source is never personified.";
  const { digest, dropped } = B.parseProjectBibleDigest({
    summary: "Zero's first appearance.",
    characters: [
      { name: "Zero", form: "wisp", quote: "Zero exists first as one cyan circular core" },
      { name: "Zero", form: null, quote: "Zero is a tall man in a coat" },
      { name: "Bandwidth", form: null, quote: "a center before a body" },
    ],
    rules: [{ quote: "The Source is never personified." }, { quote: "The Source is sometimes a person." }],
    look: [{ quote: "cyan circular core" }],
    places: "not a list",
  }, section);
  assert.deepEqual(digest.characters, [{ name: "Zero", form: null, quote: "Zero exists first as one cyan circular core" }], "markdown marks do not make a true quote false; its quote names no form");
  assert.deepEqual(digest.rules, [{ quote: "The Source is never personified." }]);
  assert.deepEqual(digest.places, []);
  assert.deepEqual(dropped.map((d) => d.reason), ["the quote is not in this section", "the name is not in this section", "the quote is not in this section"]);
  assert.deepEqual(B.parseProjectBibleDigest("nope", section).dropped, [{ what: "the answer", reason: "not an object" }]);
  /* Measured on the Spark's 4B brain: quote lists come back as bare strings, and every figure is labelled "human". */
  const spark = B.parseProjectBibleDigest({
    rules: ["The Source is never personified.", "The Source is a person."],
    characters: [{ name: "Zero", form: "human", quote: "Zero exists first as one cyan circular core" }, { name: "Zero", form: "core", quote: "one cyan circular core, a center before a body" }],
  }, section);
  assert.deepEqual(spark.digest.rules, [{ quote: "The Source is never personified." }], "a bare string is the quote, and it is still checked");
  assert.deepEqual(spark.digest.characters.map((c) => c.form), [null, "core"], "a form its quote does not say is not kept");
  const pronouns = B.parseProjectBibleDigest({ characters: [{ name: "Her", quote: "Zero exists first as one cyan circular core" }, { name: "wisp", form: "wisp", quote: "Zero exists first as one cyan circular core" }] }, `${section} Her wisp.`);
  assert.deepEqual(pronouns.digest.characters, [], "a pronoun or a bare form word is not a character");
  assert.deepEqual(pronouns.dropped.map((d) => d.reason), ["a pronoun or a form word, not a name", "a pronoun or a form word, not a name"]);
  const stored = { version: 1, entries: [{ sectionSha256: "s", title: "t", dropped: [], passId: "p", readAt: "t", digest: { ...B.PROJECT_BIBLE_EMPTY_DIGEST, characters: [{ name: "Zero", form: null, quote: "q" }, { name: "Her", form: null, quote: "q" }, { name: "wisp", form: "wisp", quote: "q" }] } }] };
  assert.deepEqual(B.projectBibleCharacters(stored).map((c) => c.name), ["Zero"], "an index read before the check does not cast a pronoun");
});

test("an edit to one section makes only that section unread", () => {
  const sections = B.projectBibleSections(MANIFEST);
  const entries = sections.map((s) => ({ sectionSha256: s.sha256, title: s.title, digest: B.PROJECT_BIBLE_EMPTY_DIGEST, dropped: [], passId: "p", readAt: "2026-09-15T00:00:00.000Z" }));
  const bible = { version: 1, entries };
  assert.equal(B.projectBibleView(MANIFEST, bible).complete, true);
  const edited = MANIFEST.replace("Only pressure moving through an immeasurable black-indigo field.", "Only pressure, moving.");
  const view = B.projectBibleView(edited, bible);
  assert.equal(view.complete, false);
  assert.deepEqual(view.sections.filter((s) => !s.read).map((s) => s.title), ["Track 01 — Source Before Syntax"]);
});

test("every section's reader call fits the 4B brain's shared 16k context with its answer", () => {
  const sections = B.projectBibleSections(MANIFEST);
  for (const section of sections) {
    const messages = projectBibleReadMessages({ piece: { name: "CODING REALITY" }, section: { index: section.index, total: sections.length, path: section.path, text: section.text, tableColumns: section.table?.columns ?? null, tableRows: section.table?.rows.length ?? 0 } });
    const promptTokens = messages.reduce((n, m) => n + Math.ceil(m.content.length / 3) + 8, 0);
    assert.ok(promptTokens + server.PROJECT_BIBLE_ANSWER_TOKENS <= 16_384 / 2, `§${section.index}: ${promptTokens} prompt tokens`);
  }
});

const patch = (projectId, body) => projectRoute.PATCH(
  new Request("http://sandbox/api/projects", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  { params: Promise.resolve({ projectId }) },
);

test("the 38,781-character manifest saves byte for byte, and the reader walks it section by section, recording each pass", async () => {
  const project = await store.createProject({ name: "CODING REALITY" });
  const saved = await patch(project.id, { treatment: MANIFEST });
  assert.equal(saved.status, 200, await saved.clone().text());
  assert.equal((await store.getProject(project.id)).treatment, MANIFEST);

  const seen = [];
  const brain = async (messages) => {
    seen.push(messages[1].content);
    return JSON.stringify({
      summary: "A section of the manifest.",
      characters: /Zero exists first/.test(messages[1].content) ? [{ name: "Zero", form: "masculine wisp", quote: "Geometric pressure crystallizes Zero's masculine wisp form around the core." }, { name: "Zero", quote: "Zero wears a leather jacket" }] : [],
      rules: /never personified/.test(messages[1].content) ? [{ quote: "The Source is never personified." }] : [],
    });
  };
  const first = await server.readProjectBibleSection(project.id, {}, { brain });
  assert.equal(first.readSection, 1);
  assert.equal(first.view.read, 1);
  assert.match(seen[0], /SECTION 1 of 13/);
  let result = first;
  while (result.readSection !== null) result = await server.readProjectBibleSection(project.id, {}, { brain });
  assert.equal(result.view.complete, true);
  assert.equal(seen.length, 13, "one call per section, and none once all are read");
  const track01 = result.view.sections[2].entry;
  assert.deepEqual(track01.digest.characters, [{ name: "Zero", form: "masculine wisp", quote: "Geometric pressure crystallizes Zero's masculine wisp form around the core." }]);
  assert.deepEqual(track01.dropped, [{ what: "characters: Zero", reason: "the quote is not in this section" }]);
  assert.match(seen[2], /holds a table of 12 rows/);
  assert.deepEqual(result.view.sections[0].entry.digest.rules, [{ quote: "The Source is never personified." }]);
});

test("a section is not marked read when the answer is not JSON twice, when it changed during the read, or when it does not exist", async () => {
  const project = await store.createProject({ name: "Refusals" });
  await patch(project.id, { treatment: "# One\n\nThe first section.\n\n# Two\n\nThe second section.\n" });
  let calls = 0;
  await assert.rejects(
    server.readProjectBibleSection(project.id, {}, { brain: async () => { calls += 1; return "no json here"; } }),
    (error) => error.status === 502 && /could not read section 1/.test(error.message),
  );
  assert.equal(calls, 2, "retried once");
  assert.equal((await server.projectBibleProjection(project.id)).read, 0);

  await assert.rejects(
    server.readProjectBibleSection(project.id, {}, { brain: async () => { await patch(project.id, { treatment: "# One\n\nChanged while reading.\n\n# Two\n\nThe second section.\n" }); return JSON.stringify({ summary: "x" }); } }),
    (error) => error.status === 409,
  );
  assert.equal((await server.projectBibleProjection(project.id)).read, 0, "the entry for words no longer there was not written");
  await assert.rejects(server.readProjectBibleSection(project.id, { sectionIndex: 9 }, { brain: async () => "{}" }), (error) => error.status === 400);
});

test("the Bible as a pass reads it: indexed by section, the named sections word for word, and whatever does not fit is named", () => {
  const sections = B.projectBibleSections(MANIFEST);
  const entries = sections.map((s) => ({ sectionSha256: s.sha256, title: s.title, digest: { ...B.PROJECT_BIBLE_EMPTY_DIGEST, summary: `About ${s.title}.` }, dropped: [], passId: "p", readAt: "t" }));
  const bible = { version: 1, entries };
  const whole = B.projectBibleContext(MANIFEST, bible, { maxChars: 50_000, verbatimSections: [3] });
  assert.match(whole, /13 of 13 sections read/);
  assert.match(whole, /\[§3\] Track 01 — Source Before Syntax\n  About Track 01/);
  assert.match(whole, /THE ARTIST'S WORDS, \[§3\] Track 01 — Source Before Syntax, verbatim:\n# Track 01/);
  const tight = B.projectBibleContext(MANIFEST, bible, { maxChars: 1_200, verbatimSections: [3] });
  assert.ok(tight.length <= 1_200 + 400);
  assert.match(tight, /Not included for length: .*§3 words/);
});

test("the Director's context pack carries the Bible's index, cited by section, ahead of the raw treatment", async () => {
  const { buildDirectorContextPack } = await import("@/lib/director/context-pack");
  const { mkProject } = await import("./helpers.mjs");
  const sections = B.projectBibleSections(MANIFEST);
  const track01 = sections[2];
  const entries = [{ sectionSha256: track01.sha256, title: track01.title, digest: { ...B.PROJECT_BIBLE_EMPTY_DIGEST, rules: [], characters: [{ name: "Zero", form: "wisp", quote: "Zero exists first as one cyan circular core" }] }, dropped: [], passId: "p", readAt: "t" }];
  const project = { ...mkProject([]), treatment: MANIFEST, bible: { version: 1, entries } };
  const countTokens = (messages) => messages.reduce((n, m) => n + Math.ceil(m.content.length / 3) + 8, 0);
  const pack = await buildDirectorContextPack({ project, focusShot: null, program: null, turns: [], message: "Who is Zero?" }, { countTokens, budgetTokens: 7_528 });
  const system = pack.messages.filter((m) => m.role === "system").map((m) => m.content).join("\n");
  const { DIRECTOR_PACK_HEADINGS } = await import("@/lib/director/pack-labels");
  assert.ok(new RegExp(`## ${DIRECTOR_PACK_HEADINGS.bible.heading}[^\\n]*\\nPROJECT BIBLE: the artist's manifest, 1 of 13 sections read`).test(system));
  assert.match(system, /\[§3\] Track 01 — Source Before Syntax\n  character Zero \(wisp\): "Zero exists first as one cyan circular core"/);
  assert.match(system, /\[§4\] Track 02 — Compile The Night: NOT READ YET/, "an unread section is named, not skipped");
  assert.ok(pack.promptTokens <= 7_528);
});
