/**
 * THE MEASURED CRAFT FACTS THE DIRECTOR MAY STATE (wave 2, cap-craft-facts, 2026-11-23).
 *
 * K3b, "Recommend a camera move for the jetty moment. I would like a slow tilt from her boots up to her face.", was
 * answered "a compelling and emotionally resonant camera move" from a pack with one generic camera sentence. The facts
 * this rig measured (MEASURED_REFERENCE §8v-ii, §8bo, §8dd, §8dg) are now read from the R&D register with their ids,
 * carried in the project records on a message that names the camera, and a reply citing a section or finding the pack did
 * not carry is withheld.
 *
 * PLAIN NAMES (2026-11-24): the pack carries each fact in words, cited as measured in this Studio's test renders; its
 * register id and sections are the answer's sources, never the model's reading (the replay's R023 and R070 put
 * "MEASURED_REFERENCE" in front of the artist).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

process.env.BRAIN_URL = "http://brain.test";

const { DIRECTOR_CRAFT_FACT_IDS, directorCraftFacts, directorCraftFactsReading, directorCraftFactWords, directorCitedSections, directorCraftCitationIssues } = await import("@/lib/director/craft-facts");
const { DIRECTOR_PACK_HEADINGS } = await import("@/lib/director/pack-labels");
const { RND_FINDINGS } = await import("@/lib/rnd/findings");
const { buildDirectorContextPack } = await import("@/lib/director/context-pack");
const store = await import("@/lib/projects/store");
const { POST } = await import("@/app/api/projects/[projectId]/director/route");
const { mkProject, mkShot } = await import("./helpers.mjs");
const { qwenPromptTokens, qwenTokenEstimate } = await import("./qwen-token-estimate.mjs");

test("every camera fact is a settled register row whose MEASURED_REFERENCE sections exist", async () => {
  const doc = await readFile(new URL("../docs/MEASURED_REFERENCE.md", import.meta.url), "utf8");
  const facts = directorCraftFacts("camera");
  assert.deepEqual(facts.map(fact => fact.finding), [...DIRECTOR_CRAFT_FACT_IDS.camera]);
  for (const fact of facts) {
    const row = RND_FINDINGS.find(finding => finding.id === fact.finding);
    assert.ok(row, fact.finding);
    assert.ok(["proven", "refuted"].includes(row.verdict), `${fact.finding} is ${row.verdict}`);
    assert.equal(fact.claim, row.claim, "the claim is the register's, never retyped");
    assert.equal(fact.reference, row.reference);
    const sections = [...directorCitedSections(fact.reference)];
    assert.ok(sections.length > 0, `${fact.finding} cites a section`);
    for (const section of sections) assert.match(doc, new RegExp(`^#{2,3} ${section.replace(/[-]/g, "\\-")}[. ]`, "m"), `${fact.finding}: MEASURED_REFERENCE §${section} exists`);
  }
  assert.ok(!DIRECTOR_CRAFT_FACT_IDS.camera.includes("eight-moves-execute"), "'execute reliably' is contradicted by 8v-ii and 8an");
  for (const id of ["push-in-loses-person", "pull-back-loses-person"]) assert.ok(DIRECTOR_CRAFT_FACT_IDS.camera.includes(id), id);
});

const project = { ...mkProject([mkShot({ id: "shot-1", index: 1, label: "The jetty" })]), id: "craft-pack", name: "Craft", kind: "visual", song: null };
const retrieval = { projectId: project.id, sourceSha: "a".repeat(64), projectSourceSha: "b".repeat(64), artifacts: [], shots: [], jobsRead: true, jobs: [], jobScope: "this project",
  budgetsRead: true, budgets: [], hardware: { profileId: "dgx-spark", packages: [], admission: "not-requested" }, errors: [] };
const production = { messages: [], question: null, summary: "", state: { planningStages: [], artifacts: [], proofs: [], proofAuthorizations: [], preference: null, error: null, retrieval } };
const pack = (message) => buildDirectorContextPack({ project, production, productionSummary: "", program: null, focusShot: null, turns: [], hardwareProfileId: "dgx-spark", message },
  { countTokens: qwenPromptTokens, budgetTokens: 4096 });
const through = (built) => { const system = built.messages[0].content; return system.slice(0, system.indexOf("\n\n## ", system.indexOf(`## ${DIRECTOR_PACK_HEADINGS.capabilities.heading}`))); };

test("a camera message carries every measured camera fact in the project records, in words; another carries none; the prefix is the same", async () => {
  const camera = await pack("Would a slow tilt up suit the jetty moment?"), ending = await pack("How should the ending feel?");
  const production = (built) => built.messages[0].content.slice(built.messages[0].content.indexOf(`## ${DIRECTOR_PACK_HEADINGS.production.heading}`));
  for (const fact of directorCraftFacts("camera")) {
    assert.ok(production(camera).includes(directorCraftFactWords(fact)), `${fact.finding} rides with the project records`);
    assert.ok(!ending.messages[0].content.includes(fact.claim), `${fact.finding} is not in a pack whose message does not name the camera`);
  }
  assert.deepEqual(camera.measured.map(fact => fact.finding), [...DIRECTOR_CRAFT_FACT_IDS.camera], "the pack records what it carried, by register id");
  assert.deepEqual(ending.measured, []);
  /* What the model reads cites no register id, section or document: those were what it repeated to the artist. */
  for (const id of DIRECTOR_CRAFT_FACT_IDS.camera) assert.ok(!camera.messages[0].content.includes(id), `${id} is not in the model's reading`);
  assert.deepEqual([...directorCitedSections(camera.messages[0].content)], [], "no MEASURED_REFERENCE section is in the model's reading");
  assert.ok(!camera.messages[0].content.includes("MEASURED_REFERENCE"));
  assert.equal(through(camera), through(ending), "the prompt through the capabilities is byte-identical");
  const cost = qwenTokenEstimate(JSON.stringify(directorCraftFactsReading("camera")));
  assert.ok(cost <= 300, `the camera facts cost ${cost} estimated tokens`);
});

/* The specialist reads its own motion production text (`motionProductionText`), not CURRENT PRODUCTION's retrieval, so the facts do not ride there. */
test("the motion specialist's pack keeps its focused Shot whole on a camera message", async () => {
  const focused = project.shots[0];
  const built = await buildDirectorContextPack({ project, production, productionSummary: "", program: null, focusShot: focused, turns: [], hardwareProfileId: "dgx-spark",
    message: "Prepare a motion draft for Shot 1: the view pushes slowly in toward her as she reaches the jetty.", motionProposal: true, libraryCharacters: [] },
  { countTokens: qwenPromptTokens, budgetTokens: 4096 });
  assert.equal(built.sections.find(section => section.id === "focus")?.status, "whole", "the specialist's focus section still fits whole");
  assert.ok(built.promptTokens <= 4096);
});

test("a citation is the pack's own: an invented section or finding is an issue; one the pack carried is not", async () => {
  const system = (await pack("Would a slow tilt up suit the jetty moment?")).messages[0].content;
  assert.deepEqual([...directorCitedSections("See §8v-ii and MEASURED_REFERENCE 8dd, 8dg; also MEASURED_REFERENCE §8bo.")].sort(), ["8bo", "8dd", "8dg", "8v-ii"]);
  assert.deepEqual(directorCraftCitationIssues(`A tilt overshoots: ${directorCraftFactsReading("camera")[0]}`, system), [], "the fact in the pack's own words cites nothing");
  assert.equal(directorCraftCitationIssues("A tilt overshoots (§8v-ii, finding move-magnitude-uncontrolled).", system).length, 2,
    "a section and a finding id are no longer in what the Director read, so citing them is not the pack's own");
  assert.equal(directorCraftCitationIssues("Tilts are smooth here (MEASURED_REFERENCE §8zz).", system).length, 1);
  assert.equal(directorCraftCitationIssues("As eight-moves-execute shows, the tilt is reliable.", system).length, 1, "a register finding the pack did not carry");
});

function fakeBrain(context, answer) {
  const seen = { completions: [] };
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith("http://127.0.0.1:8188/")) return new Response("Fixture inventory unavailable", { status: 503 });
    assert.ok(href.startsWith("http://brain.test/"), `only the brain may be reached, not ${href}`);
    if (href.endsWith("/health")) return Response.json({ status: "ok" });
    if (href.endsWith("/props")) return Response.json({ default_generation_settings: { n_ctx: 16_384 }, model_path: "/models/fixture-chat-4b.gguf" });
    if (href.endsWith("/tokenize")) return Response.json({ tokens: new Array(Math.ceil(JSON.parse(init.body).content.length / 4)).fill(1) });
    if (href.endsWith("/v1/chat/completions")) { seen.completions.push(JSON.parse(init.body)); return Response.json({ choices: [{ message: { content: answer } }] }); }
    throw new Error(`unexpected brain request ${href}`);
  });
  return seen;
}
const post = (body) => new Request("http://sandbox/api", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

test("through the route, a fabricated citation is withheld and a carried one is shown", async (context) => {
  const created = await store.createProject({ name: `Craft film ${randomUUID()}`, kind: "visual", castPolicy: "none", targetDurationSeconds: 30 });
  await store.updateProject(created.id, { brief: "She walks to the jetty.", treatment: "She walks to the jetty and watches the water." });
  await store.addShot(created.id, { label: "The jetty", prompt: "the jetty" });
  const ctx = { params: Promise.resolve({ projectId: created.id }) };
  fakeBrain(context, "Tilts on this rig are smooth and land where asked (MEASURED_REFERENCE §8zz).");
  const invented = (await (await POST(post({ requestId: `cite-${randomUUID()}`, text: "Would a slow tilt up suit the jetty moment?" }), ctx)).json()).assistantMessage;
  assert.ok(invented.conversation.reading.validation.some(issue => /^craft-citation:/.test(issue)), JSON.stringify(invented.conversation.reading.validation));
  assert.doesNotMatch(invented.text, /§8zz/);
  context.mock.restoreAll();
  fakeBrain(context, "A tilt is obeyed as a direction but overshoots until her face leaves the frame; that was measured in this Studio's test renders. A held framing with her walking toward the water keeps her.");
  const carried = (await (await POST(post({ requestId: `cite-ok-${randomUUID()}`, text: "Would a slow tilt up suit the jetty moment?" }), ctx)).json()).assistantMessage;
  assert.ok(!carried.conversation.reading.validation.some(issue => /^(?:craft-citation|instruction-copy|internal-record):/.test(issue)), JSON.stringify(carried.conversation.reading.validation));
  /* Its provenance keeps the register ids, in the sources the conversation's "Sources and timing" shows. */
  for (const fact of directorCraftFacts("camera")) {
    assert.ok(carried.conversation.reading.sources.some(row => row.kind === "rnd-finding" && row.id === fact.finding && row.label.includes(fact.reference)), fact.finding);
    assert.ok(carried.conversation.reading.provenance.context.records.some(row => row.kind === "rnd-finding" && row.id === fact.finding), fact.finding);
  }
});
