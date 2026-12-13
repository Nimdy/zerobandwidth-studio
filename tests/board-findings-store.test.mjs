import { randomUUID } from "node:crypto";
import { register } from "node:module";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { CASTING, E20174A7_CONTRACT, REVISION_1 } from "./fixtures/board-lint-fixtures.mjs";

/**
 * THE BOARD CHECKS' OWN STORE, AND WHO MAY CLEAR IT (design §3.1 R1, §8.3).
 *
 * Board findings live in `board_findings`, keyed by the board's content sha,
 * and only a later lint snapshot clears one. The design names the regression
 * this file exists for: "write a board finding, run runDirectorReview, it
 * stays open". The Director's review resolves every marked open ledger
 * finding its own validators did not re-emit, about every 30 s -- so the test
 * also writes one of THOSE, and watches the review resolve it in the same
 * pass. That is what makes it a test of the separation rather than of an idle
 * review: the resolver ran, and the board finding was out of its reach.
 *
 * Also here, against the real store in a sandbox: the findings route, the
 * approval refusal set gaining the new engine's BLOCKs at the board's own
 * severity, and the planning artifacts a Director board's design is read from.
 */
const sandbox = await fs.mkdtemp(path.join(os.tmpdir(), "board-findings-"));
const dataDir = path.join(sandbox, "data");
process.env.ZB_TEST_PROJECT_DATA_DIR = dataDir;
process.env.ZB_TEST_INGREDIENTS_DATA_DIR = dataDir;
process.env.COCKPIT_DB_PATH = path.join(dataDir, "cockpit.db");
await fs.mkdir(dataDir, { recursive: true });
register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);

const store = await import("@/lib/projects/store");
const findingsStore = await import("@/lib/projects/board-findings-store");
const approval = await import("@/lib/projects/board-approval");
const planning = await import("@/lib/projects/planning/artifact-store");
const director = await import("@/lib/director/service");
const { cockpitDb } = await import("@/lib/server/sqlite");
const { sha256Hex } = await import("@/lib/comfy/template-parity");
const findingsRoute = await import("@/app/api/projects/[projectId]/storyboard-board/findings/route");
const boardRoute = await import("@/app/api/projects/[projectId]/storyboard-board/route");
const build = await import("@/lib/projects/storyboard-build-server");
const characters = await import("@/lib/projects/character-store");
const lintContext = await import("@/lib/projects/board-lint-context-server");
const { drawEveryPanel } = await import("./board-drawn-fixture.mjs");

after(async () => {
  await fs.rm(sandbox, { recursive: true, force: true });
});

const DB_FILE = path.join(dataDir, "db.json");

async function patchStored(projectId, mutate) {
  const db = JSON.parse(await fs.readFile(DB_FILE, "utf8"));
  mutate(db.projects.find((p) => p.id === projectId));
  await fs.writeFile(DB_FILE, JSON.stringify(db, null, 2), "utf8");
}

async function boardProject(panels) {
  const project = await store.createProject({ name: `Findings ${randomUUID().slice(0, 8)}` });
  await store.createStoryboardBoard(project.id, "A board");
  for (const panel of panels) await store.addStoryboardPanel(project.id, panel);
  /* Drawn first, because a board is approved only once every panel is sketched. */
  await drawEveryPanel(DB_FILE, project.id);
  return project;
}

function ctx(projectId) {
  return { params: Promise.resolve({ projectId }) };
}

function patchRequest(body) {
  return new Request("http://sandbox/api/projects/x/storyboard-board", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

/* An approval names the build preview it was given (Completion Matrix P0 #5): its content and findings hashes. */
async function reviewed(projectId, body) {
  const { review } = await build.previewStoryboardBuild(projectId);
  return { ...body, expectedContentSha256: review.contentSha256, expectedFindingsSha256: review.findingsSha256 };
}

async function getFindings(projectId) {
  const response = await findingsRoute.GET(new Request("http://sandbox/findings"), ctx(projectId));
  return { status: response.status, body: await response.json() };
}

/* ------------------------------------------------------------------------ *
 * The store.
 * ------------------------------------------------------------------------ */

function snapshotRows(projectId) {
  return cockpitDb().prepare("SELECT COUNT(*) AS n FROM board_finding_snapshots WHERE project_id = ?").get(projectId).n;
}

test("the route answers every finding live, with its segment, and writes nothing", async () => {
  const project = await boardProject([
    { beat: "one", sketchPrompt: REVISION_1.key, sceneNumber: 1 },
    { beat: "two", sketchPrompt: REVISION_1.sign, sceneNumber: 1 },
  ]);
  const { status, body } = await getFindings(project.id);
  assert.equal(status, 200);
  assert.equal(body.recorded, false, "nothing has judged this content yet");
  assert.equal(snapshotRows(project.id), 0, "a GET records no snapshot (review 2026-09-24)");
  assert.equal(body.boardContentSha256, approval.storyboardBoardContentSha256(await store.getProject(project.id)));
  assert.equal(body.mode, "artist");
  const w2 = body.findings.find((f) => f.code === "W2");
  assert.equal(w2.segment, "panel.words");
  assert.equal(w2.status, "open");
  assert.equal(w2.id, null, "no stored row until a server path records one");
  assert.ok(body.findings.some((f) => f.code === "W1"));
  assert.equal(body.counts.report, body.findings.length, "on an artist board, W1 and W2 are advice");
});

test("approving records the snapshot the approval was granted on, and the route then reads its rows", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: REVISION_1.key, sceneNumber: 1 }]);
  await store.setStoryboardBoardApproval(project.id, true);
  const current = await store.getProject(project.id);
  const sha = approval.storyboardBoardContentSha256(current);
  const snapshot = findingsStore.readStoryboardBoardFindingsSnapshot(project.id, sha);
  assert.ok(snapshot, "the approval recorded its findings for this content");
  assert.equal(snapshot.findingsSha256, current.storyboardBoard.approval.findingsSnapshotSha256,
    "the record binds exactly the findings the store recorded -- library names included");
  const { body } = await getFindings(project.id);
  assert.equal(body.recorded, true);
  const w2 = body.findings.find((f) => f.code === "W2");
  assert.ok(w2.id, "the live finding carries its stored row");
  assert.equal(snapshotRows(project.id), 1, "and reading it wrote nothing more");
});

test("the approval binds the findings the approver was shown, library names and W22 included", async () => {
  await characters.createCharacter({ name: "Moth", description: "" });
  const project = await boardProject([{ beat: "one", sketchPrompt: "Moth drifts over the empty road.", sceneNumber: 1 }]);
  const approved = await store.setStoryboardBoardApproval(project.id, true);
  const current = await store.getProject(project.id);
  const libraryNames = (await characters.listCharacters()).map((character) => character.name);
  const shown = lintContext.storyboardBoardFindingsNow(current, { libraryNames });
  assert.ok(shown.some((finding) => finding.code === "W22"), "fixture: the build preview shows W22 for the library name");
  assert.equal(approved.approval.findingsSnapshotSha256, approval.storyboardFindingsSnapshotSha256(shown));
});

test("a refused approval records its snapshot too, and a build records what it judged", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "An empty platform", sceneNumber: 1 }]);
  await patchStored(project.id, (p) => {
    p.storyboardBoard.styleContract = E20174A7_CONTRACT;
    p.storyboardBoard.casting = CASTING;
  });
  await assert.rejects(store.setStoryboardBoardApproval(project.id, true));
  const sha = approval.storyboardBoardContentSha256(await store.getProject(project.id));
  assert.ok(findingsStore.readStoryboardBoardFindingsSnapshot(project.id, sha).findings.some((f) => f.code === "S1"));

  const built = await boardProject([{ beat: "one", sketchPrompt: REVISION_1.sign, sceneNumber: 1 }]);
  await patchStored(built.id, (p) => { p.storyboardBoard.approvedAt = new Date().toISOString(); });
  await build.buildProjectFromStoryboardBoard(built.id);
  const builtSha = approval.storyboardBoardContentSha256(await store.getProject(built.id));
  assert.ok(findingsStore.readStoryboardBoardFindingsSnapshot(built.id, builtSha), "the build recorded the findings it judged");
});

test("an edit that fixes a finding clears it at the next snapshot; one that brings it back reopens it", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: REVISION_1.key, sceneNumber: 1 }]);
  const approveAndRead = async () => {
    await store.setStoryboardBoardApproval(project.id, true);
    return (await getFindings(project.id)).body;
  };
  const first = await approveAndRead();
  const w2 = first.findings.find((f) => f.code === "W2");
  const panelId = (await store.getProject(project.id)).storyboardBoard.panels[0].id;

  await store.updateStoryboardPanel(project.id, panelId, { sketchPrompt: REVISION_1.keyFixed });
  const second = await approveAndRead();
  assert.notEqual(second.boardContentSha256, first.boardContentSha256, "the edit is content");
  assert.equal(second.findings.some((f) => f.code === "W2"), false);
  const history = findingsStore.listStoryboardBoardFindings(project.id).find((f) => f.id === w2.id);
  assert.equal(history.status, "cleared", "a later snapshot without it clears it");
  assert.equal(history.boardContentSha256, first.boardContentSha256, "it keeps the content it was last seen at");

  await store.updateStoryboardPanel(project.id, panelId, { sketchPrompt: REVISION_1.key });
  const third = await approveAndRead();
  const back = third.findings.find((f) => f.code === "W2");
  assert.equal(back.id, w2.id, "the same finding, reopened");
  assert.equal(back.status, "open");
  assert.equal(back.firstSeenAt, w2.firstSeenAt);
});

test("a finding the approval acknowledges is stored acknowledged, with the artist's note; a stale approval answers nothing", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "An empty platform", sceneNumber: 1 }]);
  await patchStored(project.id, (p) => {
    p.storyboardBoard.styleContract = E20174A7_CONTRACT;
    p.storyboardBoard.casting = CASTING;
  });
  const response = await boardRoute.PATCH(patchRequest(await reviewed(project.id, {
    approval: true,
    acknowledge: [{ code: "S1", panelId: "contract.staging", note: "Zero is the whole piece; the staging names him on purpose." }],
  })), ctx(project.id));
  assert.equal(response.status, 200, "the artist answered the one BLOCK by its scope id");
  const { body } = await getFindings(project.id);
  const s1 = body.findings.find((f) => f.code === "S1");
  assert.equal(s1.status, "acknowledged");
  assert.match(s1.note, /on purpose/);
  assert.equal(s1.acknowledgedBy, "artist");
  const stored = findingsStore.listStoryboardBoardFindings(project.id).find((f) => f.code === "S1");
  assert.equal(stored.status, "acknowledged", "the approval's snapshot stored it acknowledged");

  /* The song swapped outside the store: the approval is stale and its notes answer content the board no longer has. */
  await patchStored(project.id, (p) => { p.song = { ...(p.song ?? {}), durationSeconds: 99, sha256: "f".repeat(64) }; });
  const stale = await store.getProject(project.id);
  assert.equal(approval.storyboardApprovalState(stale).approved, false, "fixture: the approval is stale");
  const after = await getFindings(project.id);
  assert.equal(after.body.findings.find((f) => f.code === "S1").status, "open");
  findingsStore.recordStoryboardBoardFindingsForProject(stale, [after.body.findings.find((f) => f.code === "S1")]);
  const recorded = findingsStore.readStoryboardBoardFindingsSnapshot(project.id, approval.storyboardBoardContentSha256(stale));
  assert.equal(recorded.findings.find((f) => f.code === "S1").status, "open", "a snapshot under a stale approval stores it open");
});

/* ------------------------------------------------------------------------ *
 * R1: the Director's review cannot resolve a board finding.
 * ------------------------------------------------------------------------ */

test("a board finding stays open through runDirectorReview, which resolves a marked ledger finding in the same pass", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: REVISION_1.halo, sceneNumber: 1 }]);
  await store.setStoryboardBoardApproval(project.id, true);
  const w5 = findingsStore.listStoryboardBoardFindings(project.id).find((f) => f.code === "W5");
  assert.ok(w5, "fixture: a board finding is stored");

  /* The counterfactual: a finding in the Director ledger, marked as its evidence, that no validator re-emits. */
  const ledgerId = director.writeLedger({
    id: `board-finding-in-the-wrong-place-${randomUUID()}`,
    kind: "finding",
    projectId: project.id,
    title: "W5 halo on panel 1",
    status: "open",
  });
  assert.ok(director.readOpenFindings(project.id).some((row) => row.id === ledgerId), "fixture: the ledger row is open");

  const review = await director.runDirectorReview(project.id, { quiet: true });
  const ledgerRow = cockpitDb().prepare("SELECT status FROM director_ledger WHERE id = ?").get(ledgerId);
  assert.equal(ledgerRow.status, "resolved", `the review ran its resolver (resolved ${review.resolved})`);

  const after = findingsStore.listStoryboardBoardFindings(project.id).find((f) => f.id === w5.id);
  assert.equal(after.status, "open", "the board finding is out of the review's reach");
  assert.equal(
    director.readOpenFindings(project.id).some((row) => /board-lint|W5/.test(row.kind) && row.id === w5.id),
    false,
    "and the Director's readers never see it as their own",
  );
});

/* ------------------------------------------------------------------------ *
 * Approval: the new engine's BLOCKs join the refusal set, at the board's severity.
 * ------------------------------------------------------------------------ */

test("an S1 BLOCK in the contract refuses approval; the artist-severity S3 beside it does not", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "An empty platform", sceneNumber: 1 }]);
  await patchStored(project.id, (p) => {
    p.storyboardBoard.styleContract = E20174A7_CONTRACT;
    p.storyboardBoard.casting = CASTING;
  });
  const refused = await boardRoute.PATCH(patchRequest(await reviewed(project.id, { approval: true })), ctx(project.id));
  assert.equal(refused.status, 409);
  const body = await refused.json();
  assert.deepEqual(body.openBlocks.map((f) => [f.code, f.scope.id]), [["S1", "contract.staging"]],
    "S3, S4, S7 and S11 are advice on a board a person made");
});

test("on a Director board the same contract is refused on S3, S4, S5, S7 and S11 as well", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "An empty platform", sceneNumber: 1 }]);
  await patchStored(project.id, (p) => {
    p.storyboardBoard.styleContract = E20174A7_CONTRACT;
    p.storyboardBoard.casting = CASTING;
    const panel = p.storyboardBoard.panels[0];
    panel.plan = {
      artifactId: "plan", slot: 0, placeId: null, facetId: null, presence: { kind: "none" },
      composerVersion: "test", timing: "bars", composedSha256: sha256Hex(panel.sketchPrompt),
    };
  });
  const refused = await boardRoute.PATCH(patchRequest(await reviewed(project.id, { approval: true })), ctx(project.id));
  assert.equal(refused.status, 409);
  const codes = (await refused.json()).openBlocks.map((f) => f.code).sort();
  assert.deepEqual(codes, ["S1", "S11", "S3", "S4", "S5", "S7"]);
});

test("the build preview carries the new findings beside Slice 0's", async () => {
  const project = await boardProject([
    { beat: "one", sketchPrompt: REVISION_1.sign, sceneNumber: 1 },
    { beat: "two", sketchPrompt: "a platform", sceneNumber: 3 },
  ]);
  const preview = await build.previewStoryboardBuild(project.id);
  const codes = preview.findings.map((f) => f.code);
  assert.ok(codes.includes("T1"), "Slice 0's scene gap");
  assert.ok(codes.includes("W1"), "the new engine's lettering");
});

/* ------------------------------------------------------------------------ *
 * The design a Director board is checked against comes from its accepted planning artifacts.
 * ------------------------------------------------------------------------ */

function acceptDesign(projectId, kind, key, content) {
  return planning.createArtistPlanningVersion({
    projectId, kind, key, schemaVersion: 1, passVersion: "test", inputs: {}, content,
  }, "artist");
}

test("accepted design.place, design.presence, design.style and plan.sections reach the checks in their documented shapes", async () => {
  const words = "The man looks up at the moon over the road.";
  const project = await boardProject([
    { beat: "one", sketchPrompt: words, sceneNumber: 1, holdSeconds: 3 },
    { beat: "two", sketchPrompt: "An empty road at night", sceneNumber: 1, holdSeconds: 3 },
  ]);
  await patchStored(project.id, (p) => {
    p.storyboardBoard.styleContract = { ...E20174A7_CONTRACT, world: "", staging: "", light: "", filmLook: "Purple and cyan neon", tags: "" };
    const [cast, empty] = p.storyboardBoard.panels;
    cast.plan = {
      artifactId: "plan", slot: 0, placeId: "road", facetId: null,
      presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
      gazeTarget: "the moon", composerVersion: "test", timing: "bars", composedSha256: sha256Hex(cast.sketchPrompt),
    };
    empty.plan = { ...cast.plan, slot: 1, presence: { kind: "none" }, gazeTarget: null, composedSha256: sha256Hex(empty.sketchPrompt) };
  });
  const before = (await getFindings(project.id)).body.findings.map((f) => f.code);
  assert.deepEqual(before.filter((code) => ["P5", "S6", "T4"].includes(code)), [], "no design, nothing to hold it to");
  assert.ok(before.includes("P15"), "and no presence means no confirmed wardrobe, which is reported without one");

  acceptDesign(project.id, "design.place", "road", { id: "road", paragraph: "The place is a road at night.", furniture: ["the palms"], timeOfDay: "night", paletteGroupId: "night", surfaces: ["dry"] });
  acceptDesign(project.id, "design.presence", "", { people: [{ characterId: "char-zero", wardrobe: null }] });
  acceptDesign(project.id, "design.style", "", { paletteGroups: [{ id: "night", names: ["purple", "cyan"] }, { id: "white", names: ["white"] }], pieceRules: {} });
  acceptDesign(project.id, "plan.sections", "", { sections: [{ sceneNumber: 1, panelCount: 2, bars: 4, barSeconds: 2 }] });

  const { body } = await getFindings(project.id);
  const found = (code) => body.findings.filter((f) => f.code === code);
  assert.match(found("P5")[0]?.observed ?? "", /"the moon" is not in/, "design.place furniture");
  assert.equal(found("P15")[0]?.observed, "no confirmed wardrobe", "design.presence");
  assert.match(found("S6")[0]?.message ?? "", /"white"/, "design.style palette groups");
  assert.equal(found("T4")[0]?.observed, "6 s", "plan.sections: 4 bars of 2 s is 8 s");
  assert.equal(body.mode, "director");
});

test("a draft design is not yet the design", async () => {
  const project = await boardProject([{ beat: "one", sketchPrompt: "The man looks up at the moon.", sceneNumber: 1 }]);
  await patchStored(project.id, (p) => {
    const panel = p.storyboardBoard.panels[0];
    panel.plan = {
      artifactId: "plan", slot: 0, placeId: "road", facetId: null, presence: { kind: "cast", characterId: "char-zero", wardrobe: "upper" },
      gazeTarget: "the moon", composerVersion: "test", timing: "bars", composedSha256: sha256Hex(panel.sketchPrompt),
    };
  });
  planning.createPlanningDraft({
    projectId: project.id, kind: "design.place", key: "road", schemaVersion: 1, passVersion: "test", inputs: {},
    content: { id: "road", paragraph: "A road.", furniture: ["the palms"] }, origin: "brain",
  });
  const { body } = await getFindings(project.id);
  assert.equal(body.findings.some((f) => f.code === "P5"), false);
});

test("a board with no project or no board answers 404", async () => {
  assert.equal((await getFindings(randomUUID())).status, 404);
  const project = await store.createProject({ name: `No board ${randomUUID().slice(0, 8)}` });
  assert.equal((await getFindings(project.id)).status, 404);
});
