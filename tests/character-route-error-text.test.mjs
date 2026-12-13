import { after, mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { register } from "node:module";

/**
 * AN UNEXPECTED FAILURE IN A CHARACTER ROUTE ANSWERS IN PLAIN WORDS AND LOGS ITS DETAIL (completion matrix P0 #12).
 *
 * Five character routes put an unexpected error's own text into their answer, where it can name host paths and
 * database files. Each now answers `{ error }` with a fixed, plain sentence and the status it always had, and hands
 * the error itself to the server log. Each route is driven for real; only the dependency it calls is replaced, and
 * only while the test that asks for it runs (otherwise the real function answers). A typed refusal still answers
 * with its own message.
 */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const SECRET = "ENOENT: no such file or directory, open '/home/private-user/.zb-secret/cockpit.db'";
const fail = () => { throw new Error(SECRET); };
/** name -> stand-in, for the running test only. */
const standIns = new Map();
async function replaceable(specifier, names) {
  const real = await import(specifier);
  const overrides = Object.fromEntries(names.map((name) => [name,
    (...args) => (standIns.get(name) ?? real[name])(...args)]));
  const mocked = mock.module(specifier, { namedExports: { ...real, ...overrides } });
  after(() => mocked.restore());
}
await replaceable("@/lib/projects/character-lab-picture-server", ["storeLabCharacterReference"]);
await replaceable("@/lib/projects/character-look-workflow-package-server", ["admitCharacterLookWorkflowPackage"]);
await replaceable("@/lib/projects/character-reference-workflow-package-contract", ["parseCharacterReferenceRequest"]);
await replaceable("@/lib/projects/character-store", ["selectCharacterSourceArtifact"]);
await replaceable("@/lib/projects/character-look-decision-server", ["readCharacterLookRunOutputMedia"]);

const characters = await import("@/lib/projects/character-store");
const labInput = await import("@/app/api/characters/[id]/lab-input/route");
const lookRuns = await import("@/app/api/characters/[id]/looks/[lookId]/runs/route");
const referenceRender = await import("@/app/api/characters/[id]/reference-render/route");
const source = await import("@/app/api/characters/[id]/source/route");
const lookOutput = await import("@/app/api/characters/[id]/looks/[lookId]/runs/[runId]/output/[contentSha]/route");

const request = (method, body) => new Request("http://sandbox/api/characters/x", {
  method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
});

/** Installs `stands`, calls the route, and checks the answer is plain and the failure itself reached the log. */
async function plainFailure(t, stands, call, { status, error }) {
  const logged = t.mock.method(console, "error", () => undefined);
  for (const [name, standIn] of Object.entries(stands)) standIns.set(name, standIn);
  let response;
  try { response = await call(); } finally { standIns.clear(); }
  assert.equal(response.status, status);
  const text = await response.text();
  assert.deepEqual(JSON.parse(text), { error }, "the answer is the repo's plain { error } shape");
  assert.equal(text.includes("private-user"), false, "the failure's own text never reaches the client");
  assert.ok(logged.mock.calls.some((entry) => entry.arguments.some((value) => value instanceof Error && value.message === SECRET)),
    "the failure itself goes to the server log");
}

test("handing a character picture to the Lab", async (t) => {
  await plainFailure(t, { storeLabCharacterReference: fail },
    () => labInput.POST(request("POST", { view: "front" }), { params: Promise.resolve({ id: randomUUID() }) }),
    { status: 500, error: "The picture could not be handed to the Lab." });
});

test("admitting a Character Look Run", async (t) => {
  await plainFailure(t, { admitCharacterLookWorkflowPackage: fail },
    () => lookRuns.POST(request("POST"), { params: Promise.resolve({ id: randomUUID(), lookId: randomUUID() }) }),
    { status: 500, error: "Character Look Run admission failed." });
});

test("admitting a character reference Run", async (t) => {
  await plainFailure(t, { parseCharacterReferenceRequest: fail },
    () => referenceRender.POST(request("POST", {}), { params: Promise.resolve({ id: randomUUID() }) }),
    { status: 500, error: "Failed to admit the character reference Run." });
});

test("selecting a character's Source Artifact keeps its 422", async (t) => {
  const character = await characters.createCharacter({ name: `Source ${randomUUID()}`, description: "" });
  await plainFailure(t, { selectCharacterSourceArtifact: fail },
    () => source.PUT(request("PUT", { view: "front", expectedRef: { filename: "front.png", subfolder: "", type: "output" }, expectedSourceSha256: null }),
      { params: Promise.resolve({ id: character.id }) }),
    { status: 422, error: "Failed to identify the Source Artifact. Check that the reference's file is still in place, then select it again." });
});

test("reading a Character Look output", async (t) => {
  await plainFailure(t, { readCharacterLookRunOutputMedia: fail },
    () => lookOutput.GET(request("GET"), { params: Promise.resolve({ id: randomUUID(), lookId: randomUUID(), runId: randomUUID(), contentSha: "a".repeat(64) }) }),
    { status: 500, error: "Character Look output could not be read." });
});

test("a typed refusal still answers with its own words and status", async () => {
  const response = await lookOutput.GET(request("GET"), { params: Promise.resolve({ id: randomUUID(), lookId: randomUUID(), runId: randomUUID(), contentSha: "a".repeat(64) }) });
  assert.ok(response.status >= 400 && response.status < 500, `status ${response.status}`);
  assert.notEqual((await response.json()).error, "Character Look output could not be read.");
});
