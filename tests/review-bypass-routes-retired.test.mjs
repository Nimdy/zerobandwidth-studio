/**
 * ROUTES THAT DECIDED FOR THE ARTIST ARE RETIRED, AND WRITE NOTHING (2026-11-23).
 *
 * The owner's security decision C: the route-only pathways "must not silently authorize creative decisions that the
 * normal workflow requires a human to approve ... Do not leave an unadvertised API that bypasses artist approval just
 * because it is accessible only locally." Three routes did, and none had a caller (the UI, scripts/, the Spark's
 * qualification tooling, the Director and forensics were searched on 2026-11-23):
 *
 *   POST /api/projects/[id]/still-directions  drafted and ACCEPTED every undirected shot's still direction at once;
 *   POST /api/projects/[id]/one-shot          chose a direction, made cast cards official and approved the board;
 *   POST /api/experiments                     built a comparison project and accepted its directions the same way.
 *
 * Each now answers 410 `{ code: "retired" }` in fixed words naming the reviewed path, takes no arguments, imports
 * nothing and writes nothing. The legacy render batch's POST and PATCH are paused with them (`lib/recovery/
 * authority.ts`): a batch drew stills for shots with no accepted still direction and retook takes with fresh random
 * seeds. Its GET and DELETE still read and stop a batch left from before.
 *
 * Held against the real route handlers on isolated data (tests/setup.mjs): every byte under the project and
 * Ingredients data directories (projects and the character library) and every row of every SQLite table, before and
 * after each request.
 *
 * Break-tested 2026-11-23, each mutation reverted: restoring the three old handlers with their writers fails all six
 * route tests (200, 500 and 409 instead of 410, and the imports); a retired route that creates a project and then
 * answers the right 410 fails on the snapshot alone, and on its import; dropping the batch route's own refusal fails
 * the batch test (the refusal lost its code); a paused PATCH that writes a ledger row before refusing fails on the
 * snapshot's `cockpit_jobs`; and turning the flag back on fails the batch test, as does the feature matrix's.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { register } from "node:module";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import ts from "typescript";
import { mkShot } from "./helpers.mjs";
import { componentRuntime, renderedText } from "./component-runtime.mjs";

/* The render batch route imports `next/server`, which resolves only with its extension under plain Node. */
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const store = await import("@/lib/projects/store");
const characters = await import("@/lib/projects/character-store");
const jobs = await import("@/lib/projects/gpu-job-store");
const { cockpitDb } = await import("@/lib/server/sqlite");
const authority = await import("@/lib/recovery/authority");
const stillDirections = await import("@/app/api/projects/[projectId]/still-directions/route");
const oneShot = await import("@/app/api/projects/[projectId]/one-shot/route");
const experiments = await import("@/app/api/experiments/route");
const renderBatch = await import("@/app/api/projects/[projectId]/render-batch/route");

const DATA_DIRS = [process.env.ZB_TEST_PROJECT_DATA_DIR, process.env.ZB_TEST_INGREDIENTS_DATA_DIR];
const DB_FILE = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json");
const sha = (value) => createHash("sha256").update(value).digest("hex");

/* ------------------------------------------------------------------------------------------------ what "nothing" is */

async function filesUnder(root, relative = "") {
  const found = {};
  let entries;
  try { entries = await fs.readdir(path.join(root, relative), { withFileTypes: true }); } catch { return found; }
  for (const entry of entries) {
    const child = path.join(relative, entry.name);
    if (entry.isDirectory()) Object.assign(found, await filesUnder(root, child));
    else found[child] = sha(await fs.readFile(path.join(root, child)));
  }
  return found;
}

/** Every file of both data directories by its bytes, and every SQLite table by its rows. */
async function snapshot() {
  const files = {};
  for (const root of DATA_DIRS) files[root] = await filesUnder(root);
  const db = cockpitDb();
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name);
  const rows = Object.fromEntries(tables.map((table) => [
    table,
    sha(JSON.stringify(db.prepare(`SELECT * FROM "${table}"`).all(), (_key, value) => (typeof value === "bigint" ? String(value) : value))),
  ]));
  return { files, rows };
}

/* ----------------------------------------------------------------------------------------------------- fixtures */

const ctx = (projectId) => ({ params: Promise.resolve({ projectId }) });
const request = (url, method = "POST", body = "{}") =>
  new Request(`http://sandbox${url}`, { method, headers: { "content-type": "application/json" }, ...(body === null ? {} : { body }) });

async function patchStored(projectId, mutate) {
  const db = JSON.parse(await fs.readFile(DB_FILE(), "utf8"));
  mutate(db.projects.find((project) => project.id === projectId));
  await fs.writeFile(DB_FILE(), JSON.stringify(db, null, 2), "utf8");
}

/**
 * A project with every gate the retired routes used to pass still open: two shots with words and no still direction,
 * a board of two clean panels with two directions and none chosen, a cast card nobody made official, and no
 * approval. Each retired route, restored, writes into it.
 */
async function undecidedProject() {
  const project = await store.createProject({ name: `Undecided ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  await store.addStoryboardPanel(project.id, { beat: "one", sketchPrompt: "an empty platform at dawn", sceneNumber: 1 });
  await store.addStoryboardPanel(project.id, { beat: "two", sketchPrompt: "a tiled underpass", sceneNumber: 2 });
  await store.addShot(project.id, { label: "Platform", sceneNumber: 1, prompt: "An empty platform at dawn." });
  await store.addShot(project.id, { label: "Underpass", sceneNumber: 2, prompt: "A tiled underpass, empty." });
  await patchStored(project.id, (stored) => {
    stored.storyboardBoard.directions = {
      options: [{ id: "d1", title: "Dawn" }, { id: "d2", title: "Dusk" }],
      chosenOptionId: null,
      createdAt: "2026-11-23T00:00:00.000Z",
    };
    stored.storyboardBoard.casting = [{
      id: "c1", kind: "character", name: "Quill", role: "", description: "", picture: "", status: "kept",
      proofConceptId: null, officialId: null, createdAt: "", updatedAt: "",
    }];
  });
  const stored = await store.getProject(project.id);
  assert.equal(stored.shots.length, 2, "fixture: two shots");
  assert.ok(stored.shots.every((shot) => !shot.stillDirection), "fixture: no shot has a still direction");
  assert.equal(stored.storyboardBoard.directions.chosenOptionId, null, "fixture: no direction is chosen");
  assert.ok(!stored.storyboardBoard.approvedAt && !stored.storyboardBoard.approval, "fixture: the board is not approved");
  return stored;
}

/** The route file as the TypeScript parser reads it: what it imports, statically or dynamically. */
function importsOf(file) {
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const found = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || (ts.isExportDeclaration(node) && node.moduleSpecifier)) found.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) found.push(node.arguments[0]?.getText(source));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const RETIRED = [
  {
    route: "app/api/projects/[projectId]/still-directions/route.ts",
    handler: stillDirections,
    url: (projectId) => `/api/projects/${projectId}/still-directions`,
    body: () => "{}",
    names: /Accept each shot's still direction in its still panel: preview the exact inputs and instruction, then accept it\.$/,
  },
  {
    route: "app/api/projects/[projectId]/one-shot/route.ts",
    handler: oneShot,
    url: (projectId) => `/api/projects/${projectId}/one-shot`,
    body: () => "{}",
    names: /Choose the direction, make each cast member official, and approve the board yourself in its build panel\.$/,
  },
  {
    route: "app/api/experiments/route.ts",
    handler: experiments,
    url: () => "/api/experiments",
    /* A body the old lane would have built a project from: a real character, two arms on one axis. */
    body: (characterId) => JSON.stringify({ characterId, axis: "seed", values: ["424242", "515151"], name: "Seed arms" }),
    names: /Compare one change at a time with a Ladder in the R&D Lab, where each arm is compiled beside an unchanged control\.$/,
  },
];

for (const retired of RETIRED) {
  test(`${retired.route} answers 410 in fixed words naming the reviewed path, and writes nothing`, async () => {
    const project = await undecidedProject();
    const character = await characters.createCharacter({ name: `Moth ${randomUUID().slice(0, 6)}`, description: "" });
    const projectCount = JSON.parse(await fs.readFile(DB_FILE(), "utf8")).projects.length;
    const before = await snapshot();
    for (const body of [retired.body(character.id), "{not json", null]) {
      const response = await retired.handler.POST(request(retired.url(project.id), "POST", body), ctx(project.id));
      assert.equal(response.status, 410, `body ${JSON.stringify(body)}`);
      const answer = await response.json();
      assert.deepEqual(Object.keys(answer).sort(), ["code", "error"]);
      assert.equal(answer.code, "retired");
      assert.match(answer.error, retired.names);
    }
    assert.deepEqual(await snapshot(), before, "not a byte of a store and not a row of a table changed");
    assert.equal(JSON.parse(await fs.readFile(DB_FILE(), "utf8")).projects.length, projectCount, "no project was made");
    const after = await store.getProject(project.id);
    assert.ok(after.shots.every((shot) => !shot.stillDirection), "no still direction was accepted");
    assert.equal(after.storyboardBoard.directions.chosenOptionId, null, "no direction was chosen");
    assert.ok(!after.storyboardBoard.approvedAt && !after.storyboardBoard.approval, "the board was not approved");
    assert.equal(after.storyboardBoard.casting[0].officialId, null, "no cast card was made official");
  });

  test(`${retired.route} cannot read a request or reach a writer: no arguments, no imports`, () => {
    assert.equal(retired.handler.POST.length, 0, "the handler takes no request");
    assert.deepEqual(importsOf(retired.route), [], "the route imports nothing");
    assert.deepEqual(Object.keys(retired.handler).filter((name) => /^(GET|PUT|PATCH|DELETE)$/.test(name)), [], "and has no other handler");
  });
}

/* ---------------------------------------------------------------------------------------- the legacy render batch */

/**
 * A project whose shots are stored lip-sync takes. A batch refuses those without admitting anything
 * (`deadEngineRefusal`), so the deliberate un-pause mutation of the test below creates its ledger row -- which the
 * snapshot catches -- and its worker then ends at once instead of reaching a GPU lane.
 */
async function lipSyncProject() {
  const project = await store.createProject({ name: `Batch ${randomUUID().slice(0, 8)}` });
  const ids = [randomUUID(), randomUUID()];
  await patchStored(project.id, (stored) => {
    stored.shots = ids.map((id, index) => mkShot({ id, index, label: `Take ${index + 1}`, prompt: "She sings to the empty hall.", method: "lipsync" }));
  });
  return store.getProject(project.id);
}

async function settledBatch(projectId, ms = 20_000) {
  const until = Date.now() + ms;
  for (;;) {
    const body = await (await renderBatch.GET(request(`/api/projects/${projectId}/render-batch`, "GET", null), ctx(projectId))).json();
    if (["completed", "failed", "stopped"].includes(body.batch.phase)) return body.batch;
    if (Date.now() > until) assert.fail(`the batch never settled: ${JSON.stringify(body.batch)}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

test("the legacy render batch's POST and PATCH refuse, paused, before reading anything, and write nothing", async () => {
  assert.equal(authority.PUBLIC_ALPHA_RENDER_BATCH_ENABLED, false,
    "paused on 2026-11-23 (security review, decision C); un-pausing is the owner's call and must answer lib/recovery/authority.ts");
  const project = await lipSyncProject();
  const before = await snapshot();
  const paused = { error: authority.PUBLIC_ALPHA_RENDER_BATCH_PAUSED_MESSAGE, code: "paused" };
  for (const [method, body, projectId] of [
    ["POST", JSON.stringify({ mode: "keyframes-only" }), project.id],
    ["POST", JSON.stringify({ mode: "auto-produce" }), project.id],
    /* Neither a malformed body nor a missing project is read: the pause answers first. */
    ["POST", "{not json", project.id],
    ["POST", JSON.stringify({ mode: "not-a-mode" }), project.id],
    ["POST", JSON.stringify({ mode: "generate-all" }), "no-such-project"],
    ["PATCH", null, project.id],
    ["PATCH", null, "no-such-project"],
  ]) {
    const response = await renderBatch[method](request(`/api/projects/${projectId}/render-batch`, method, body), ctx(projectId));
    assert.equal(response.status, 409, `${method} ${body} ${projectId}`);
    assert.deepEqual(await response.json(), paused, `${method} ${body} ${projectId}`);
  }
  assert.deepEqual(await snapshot(), before, "no batch row, no project write, nothing admitted");
});

test("a batch started before the pause can still be read and stopped, and stopping it admits nothing", async () => {
  const project = await lipSyncProject();
  const read = async () => (await renderBatch.GET(request(`/api/projects/${project.id}/render-batch`, "GET", null), ctx(project.id))).json();
  assert.equal((await read()).batch.phase, "idle", "no batch yet: GET is a pure read");

  /* A row as a batch started before the pause left it: running, with its targets. */
  jobs.createRenderBatchJob(project.id, "keyframes-only", project.shots.map((shot) => shot.id));
  assert.equal((await read()).batch.phase, "running", "GET still reads it");

  const stop = await renderBatch.DELETE(request(`/api/projects/${project.id}/render-batch`, "DELETE", null), ctx(project.id));
  assert.equal(stop.status, 200);
  assert.equal((await settledBatch(project.id)).phase, "stopped", "DELETE still stops it");
  assert.deepEqual(
    cockpitDb().prepare("SELECT kind, stage FROM cockpit_jobs WHERE project_id = ? AND kind != 'render-batch'").all(project.id),
    [],
    "stopping admitted no still or clip",
  );
  /* Let the stopped worker write its last activity line before the next test runs. */
  await new Promise((resolve) => setTimeout(resolve, 100));
});

/* ------------------------------------------------------------------------------------- the readers of what it wrote */

test("a board the retired one-shot lane approved still says so: the build panel's badge reads it", async (t) => {
  t.mock.method(globalThis, "fetch", () => assert.fail("the badge reads the board; nothing is fetched"));
  const runtime = await componentRuntime({ clientModules: ["@/components/storyboard/storyboard-build-panel"] });
  t.after(() => runtime.dispose());
  const { StoryboardBuildPanel } = await runtime.load("@/components/storyboard/storyboard-build-panel");
  const board = (by) => ({
    version: 1, id: "board", title: "Storyboard", panels: [], updatedAt: "t", approvedAt: "2026-09-24T00:00:00.000Z",
    approval: { at: "2026-09-24T00:00:00.000Z", by, contentSha256: "a".repeat(64), findingsSnapshotSha256: "b".repeat(64), acknowledged: [] },
  });
  const header = (by) => renderedText(runtime.render(StoryboardBuildPanel, {
    projectId: "p", board: board(by), disabled: false, onBoardChanged() {}, onBuilt() {},
  })).replace(/\s+/g, " ");
  assert.match(header("autopilot"), /approved by a one-shot run/, "a stored autopilot approval reads as the one-shot run's");
  assert.match(header("artist"), /Build the project approved/);
  assert.doesNotMatch(header("artist"), /one-shot/, "and the artist's reads as theirs");
});
