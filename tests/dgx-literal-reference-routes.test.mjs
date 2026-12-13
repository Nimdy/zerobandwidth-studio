import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

/*
 * THE LITERAL SIDE AND HEADSHOT ROUTES SERVE EACH MACHINE'S OWN LANE
 * (2026-09-28, review of the klein swim lane).
 *
 * `references/side/*` and `references/headshot/*` are literal route folders,
 * so Next sends every Side and Headshot request there and never to
 * `references/[targetView]/*`. Their handlers bind the 5090's Qwen Side v8 and
 * Headshot v3 by name; `routeByHostManagedReferenceLane` hands the request to
 * the registered lifecycle on a machine whose lane is not Qwen. That hand-over
 * is what made the owner's own click work on the DGX Spark, and nothing held
 * it: the klein lane test calls the servers directly, never these routes. So
 * this file calls the ROUTE HANDLERS Next calls, as the Spark and as the 5090.
 */
process.env.COCKPIT_HARDWARE_PROFILE = "dgx-spark";
const { resetRuntimePolicyCache, currentRuntimePolicy } = await import("@/lib/system/hardware/profiles");
resetRuntimePolicyCache();

const sideRoute = await import("@/app/api/characters/[id]/references/side/route");
const sideCandidates = await import("@/app/api/characters/[id]/references/side/candidates/route");
const headshotRoute = await import("@/app/api/characters/[id]/references/headshot/route");
const headshotCandidates = await import("@/app/api/characters/[id]/references/headshot/candidates/route");
const { FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID } = await import("@/lib/comfy/flux2-klein-4b-edit");

function onMachine(profile) {
  process.env.COCKPIT_HARDWARE_PROFILE = profile;
  resetRuntimePolicyCache();
  assert.equal(currentRuntimePolicy().id, profile);
}

const sha256 = (value) => createHash("sha256").update(value).digest("hex");

async function writeOutput(ref, bytes) {
  const file = path.join(process.env.COMFY_OUTPUT_DIR, ref.subfolder, ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  return { sha256: sha256(bytes), byteLength: bytes.byteLength };
}

const library = [];
async function addCharacter(character) {
  library.push(character);
  const file = path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "characters.json");
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify({ characters: library }, null, 2), "utf8");
  return character;
}

/** A character as the Spark's live ones are: an uploaded headshot selected as identity, an uploaded Full Body beside it. */
async function uploadedBodyCharacter() {
  const id = `literal-route-${randomUUID()}`;
  const subfolder = `character-library/${id}`;
  const headshotRef = { filename: "upload-headshot-1790000000000.png", subfolder, type: "output" };
  const headshot = await writeOutput(headshotRef, Buffer.from(`uploaded headshot:${id}`));
  const bodyRef = { filename: "upload-body-1790000000001.png", subfolder, type: "output" };
  await writeOutput(bodyRef, Buffer.from(`uploaded full body:${id}`));
  return addCharacter({
    id, name: "Literal Route Fixture", description: "", image: headshotRef,
    sourceArtifact: {
      ref: headshotRef, artifactId: `sha256:${headshot.sha256}`, artifactSha256: headshot.sha256, byteLength: headshot.byteLength,
      provenance: "source-upload", selectedFrom: { kind: "managed-view", view: "headshot" }, selectedAt: "2026-09-18T10:00:00.000Z",
    },
    views: { headshot: headshotRef, body: bodyRef },
    versions: [], promptId: null, createdAt: "2026-09-18T10:00:00.000Z", updatedAt: "2026-09-18T10:05:00.000Z",
  });
}

/** A casting pick made official (#169): sourced from its full-body front, which every Headshot Recipe draws from. */
async function frontSourcedCharacter() {
  const id = `literal-route-front-${randomUUID()}`;
  const subfolder = `character-library/${id}`;
  const frontRef = { filename: "casting-pick-front-1790000000002.png", subfolder, type: "output" };
  const front = await writeOutput(frontRef, Buffer.from(`casting pick, full-body front:${id}`));
  return addCharacter({
    id, name: "Literal Route Front Fixture", description: "", image: frontRef,
    sourceArtifact: {
      ref: frontRef, artifactId: `sha256:${front.sha256}`, artifactSha256: front.sha256, byteLength: front.byteLength,
      provenance: "generated-derivative", selectedFrom: { kind: "managed-view", view: "front" }, selectedAt: "2026-09-18T10:00:00.000Z",
    },
    views: { front: frontRef },
    versions: [], promptId: null, createdAt: "2026-09-18T10:00:00.000Z", updatedAt: "2026-09-18T10:05:00.000Z",
  });
}

const context = (id) => ({ params: Promise.resolve({ id }) });
async function call(handler, id, init) {
  const response = await handler(new Request(`http://localhost/api/characters/${id}/references`, init), context(id));
  return { status: response.status, body: await response.json() };
}

test("as the DGX Spark, the literal Side routes project and issue the klein Side", async () => {
  onMachine("dgx-spark");
  const character = await uploadedBodyCharacter();

  const projected = await call(sideRoute.GET, character.id);
  assert.equal(projected.status, 200, JSON.stringify(projected.body));
  assert.equal(projected.body.targetView, "side");
  assert.equal(projected.body.execution.packageId, FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID, "the projection is the klein lane's");
  assert.equal(projected.body.execution.available, true, projected.body.execution.reason);
  assert.doesNotMatch(projected.body.execution.reason, /runs only on the RTX 5090/);

  const issued = await call(sideCandidates.POST, character.id, { method: "POST", body: "" });
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  assert.equal(issued.body.candidate.recipe.id, "character-side-profile-klein");
  assert.equal(issued.body.candidate.recipe.version, "1");
  assert.equal(issued.body.candidate.package.artifactId, FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID);
  assert.equal(issued.body.candidate.sourceArtifact.selectedFrom.view, "body", "Image 1 is the uploaded Full Body");
});

test("as the DGX Spark, the literal Headshot routes project and issue the klein Headshot", async () => {
  onMachine("dgx-spark");
  const character = await frontSourcedCharacter();

  const projected = await call(headshotRoute.GET, character.id);
  assert.equal(projected.status, 200, JSON.stringify(projected.body));
  assert.equal(projected.body.targetView, "headshot");
  assert.equal(projected.body.execution.packageId, FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID);
  assert.equal(projected.body.execution.available, true, projected.body.execution.reason);

  const issued = await call(headshotCandidates.POST, character.id, { method: "POST", body: "" });
  assert.equal(issued.status, 201, JSON.stringify(issued.body));
  assert.equal(issued.body.candidate.recipe.id, "character-headshot-klein");
  assert.equal(issued.body.candidate.recipe.version, "1");
  assert.equal(issued.body.candidate.package.artifactId, FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID);
});

test("as the RTX 5090, the same literal routes answer with the Qwen Side v8 and Headshot v3, unchanged", async () => {
  onMachine("rtx5090");
  const withBody = await uploadedBodyCharacter();
  const fromFront = await frontSourcedCharacter();

  const side = await call(sideRoute.GET, withBody.id);
  assert.equal(side.status, 200, JSON.stringify(side.body));
  assert.notEqual(side.body.execution.packageId, FLUX2_KLEIN_BASE_4B_EDIT_PACKAGE_ID);
  const sideIssued = await call(sideCandidates.POST, withBody.id, { method: "POST", body: "" });
  assert.equal(sideIssued.status, 201, JSON.stringify(sideIssued.body));
  assert.equal(sideIssued.body.candidate.recipe.id, "character-side-profile");
  assert.equal(sideIssued.body.candidate.recipe.version, "8");
  assert.match(sideIssued.body.candidate.package.artifactId, /^qwen-image-edit-2511/);

  const headshot = await call(headshotRoute.GET, fromFront.id);
  assert.equal(headshot.status, 200, JSON.stringify(headshot.body));
  const headshotIssued = await call(headshotCandidates.POST, fromFront.id, { method: "POST", body: "" });
  assert.equal(headshotIssued.status, 201, JSON.stringify(headshotIssued.body));
  assert.equal(headshotIssued.body.candidate.recipe.id, "character-headshot");
  assert.equal(headshotIssued.body.candidate.recipe.version, "3");
  assert.match(headshotIssued.body.candidate.package.artifactId, /^qwen-image-edit-2511/);
});

test("every exported handler of every literal Side and Headshot route goes through the host hand-over for its own view", async () => {
  /*
   * A SOURCE READ over the route tree, because the defect it guards is a route
   * that EXISTS and serves the 5090's handler directly: behaviourally it only
   * shows on the Spark, on that one URL. 18 files today; a new one added
   * without the hand-over fails here by name.
   */
  const root = path.join(process.cwd(), "app/api/characters/[id]/references");
  let handlers = 0;
  for (const view of ["side", "headshot"]) {
    const files = (await fs.readdir(path.join(root, view), { recursive: true }))
      .filter((file) => file.endsWith("route.ts"));
    assert.equal(files.length, 9, `${view}: nine literal routes`);
    for (const file of files) {
      const source = await fs.readFile(path.join(root, view, file), "utf8");
      const exported = [...source.matchAll(/^export const (GET|POST|PUT|PATCH|DELETE) = (.*)$/gm)];
      assert.ok(exported.length > 0, `${view}/${file} exports a handler`);
      for (const [, method, value] of exported) {
        assert.match(value, new RegExp(`^routeByHostManagedReferenceLane\\("${view}", `), `${view}/${file} ${method} is handed over by host`);
        handlers += 1;
      }
    }
  }
  assert.equal(handlers, 18);
});

/*
 * BREAKS WATCHED FAIL (2026-09-28), each restored after:
 *  - `routeByHostManagedReferenceLane` always serving the literal handler
 *    (`if (true || …)`, the review's mutation) → both Spark tests: the Side
 *    and the Headshot project `qwen-image-edit-2511-project-keyframe`
 *  - the Headshot GET exported as the bare literal handler → the Spark
 *    Headshot test (the Qwen package again) and the source read, by file
 * Not separable by behaviour: on the 5090 the registered lifecycle resolves
 * the same Qwen Side v8 and Headshot v3 the literal handlers bind, so a
 * hand-over that always delegated would pass the 5090 test. The 5090 test
 * holds the answer, not which of the two equivalent handlers gave it.
 */
