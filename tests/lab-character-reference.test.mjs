/**
 * "PUT A CHARACTER IN": a character's ADOPTED picture, handed to the Lab.
 *
 * The library hands the picture over from its own routes
 * (`GET /api/characters/adopted-pictures`, `POST /api/characters/[id]/lab-input`);
 * the Lab never reads the library (tests/lab-purity.test.mjs). Through those
 * real routes, the real character library file (isolated by tests/setup.mjs),
 * the real Lab input store and ledger. What is held:
 *
 *   1. the listing offers, for any of headshot, front, body, side and back, a
 *      character's identity Source Artifact while it is still that view's
 *      picture (a body-bound one included, 2026-09-29), a reviewed adoption,
 *      and the artist's upload (hashed now, named "upload"); it offers no
 *      generated view nobody reviewed and no stale binding, and it carries the
 *      name for the picker and nothing about the character's looks;
 *   2. the copy is the picture's own bytes, named by its digest, with its
 *      origin recorded; a picture whose bytes no longer match the recorded
 *      SHA-256 is refused and nothing is stored; the library is never written;
 *   3. (2026-09-29) an upload is copied as the upload it is, and one replaced
 *      after the picker showed it is refused against the expectedSha256 the
 *      picker sent.
 *
 * Break-tested 2026-09-27, each mutation made by hand, seen red, reverted:
 *   - offering any current headshot view (dropping `characterIdentityBound`
 *     and the reviewed-provenance check): test 1 fails (the stale and the
 *     unreviewed characters are offered);
 *   - dropping the recorded-digest comparison in storeLabCharacterReference
 *     (lib/projects/character-lab-picture-server.ts):
 *     test 2 fails (the changed picture is copied).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { register } from "node:module";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const sharp = (await import("sharp")).default;
const inputsRoute = await import("@/app/api/lab/inputs/route");
const charactersRoute = await import("@/app/api/characters/adopted-pictures/route");
const labInputRoute = await import("@/app/api/characters/[id]/lab-input/route");

const LIBRARY = () => path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "characters.json");
const handOver = (characterId, body) => labInputRoute.POST(new Request(`http://localhost/api/characters/${characterId}/lab-input`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
}), { params: Promise.resolve({ id: characterId }) });

async function picture(relative, colour) {
  const file = path.join(process.env.COMFY_OUTPUT_DIR, relative);
  await fs.mkdir(path.dirname(file), { recursive: true });
  const bytes = await sharp({ create: { width: 64, height: 64, channels: 3, background: colour } }).png().toBuffer();
  await fs.writeFile(file, bytes);
  return { ref: { filename: path.basename(relative), subfolder: path.dirname(relative), type: "output" }, file, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

function sourceArtifact(pic, view) {
  return {
    ref: pic.ref, artifactId: `sha256:${pic.sha256}`, artifactSha256: pic.sha256, byteLength: pic.bytes.length,
    provenance: "source-upload", selectedFrom: { kind: "managed-view", view }, selectedAt: "2026-09-01T00:00:00Z",
  };
}

function character(id, name, extra) {
  return { id, name, description: `${name} has long curly black hair and gold hoops`, image: null, promptId: null, createdAt: "2026-09-01T00:00:00Z", updatedAt: "2026-09-01T00:00:00Z", ...extra };
}

async function seedLibrary() {
  const bound = await picture("character-library/bw/upload-headshot-1.png", { r: 120, g: 80, b: 60 });
  const body = await picture("character-library/wisp/upload-body-1.png", { r: 20, g: 200, b: 220 });
  const stale = await picture("character-library/old/upload-headshot-1.png", { r: 10, g: 10, b: 10 });
  const replaced = await picture("character-library/old/upload-headshot-2.png", { r: 30, g: 30, b: 30 });
  const reviewed = await picture("character-library/zero/headshot-reviewed.png", { r: 200, g: 60, b: 20 });
  const unreviewed = await picture("character-library/nobody/upload-headshot-1.png", { r: 90, g: 90, b: 90 });
  const generated = await picture("character-library/side-candidates/zero-side_00001_.png", { r: 70, g: 20, b: 120 });
  const wispBack = await picture("character-library/wisp/upload-back-1.png", { r: 40, g: 60, b: 230 });
  const characters = [
    character("bw", "Bandwidth", { views: { headshot: bound.ref }, sourceArtifact: sourceArtifact(bound, "headshot") }),
    character("wisp", "Wisp", { views: { body: body.ref, back: wispBack.ref }, sourceArtifact: sourceArtifact(body, "body") }),
    /* Bound to a headshot that has since been replaced: not the current picture. */
    character("old", "Old", { views: { headshot: replaced.ref }, sourceArtifact: sourceArtifact(stale, "headshot") }),
    character("zero", "Zero", {
      /* A generated Side nobody reviewed: not his own picture, never offered. */
      views: { headshot: reviewed.ref, side: generated.ref },
      viewProvenance: {
        headshot: {
          version: 1, kind: "reviewed-workflow-package-adoption", adoptionId: "a".repeat(64), runId: "11111111-1111-4111-8111-111111111111",
          candidateId: "c1", acceptanceId: "b".repeat(64), outputCandidateSha256: "c".repeat(64), outputReceiptEventId: "d".repeat(64),
          artifactSha256: reviewed.sha256, byteLength: reviewed.bytes.length, humanReviewEventId: "e".repeat(64), adopterId: "producer", adoptedAt: "2026-09-02T00:00:00Z",
        },
      },
    }),
    character("nobody", "Nobody", { views: { headshot: unreviewed.ref } }),
  ];
  await fs.writeFile(LIBRARY(), JSON.stringify({ characters }, null, 2));
  return { bound, reviewed, body, wispBack, unreviewed, replaced };
}

test("a character's own pictures are offered, each saying why it is theirs, with the name and nothing about their looks", async () => {
  const { bound, reviewed, body, wispBack, unreviewed, replaced } = await seedLibrary();
  const before = await fs.readFile(LIBRARY(), "utf8");
  const { characters } = await (await charactersRoute.GET()).json();
  const offered = characters.map((entry) => `${entry.characterId}:${entry.view}:${entry.authority}`).sort();
  assert.deepEqual(offered, [
    "bw:headshot:identity-source",
    "nobody:headshot:upload",
    "old:headshot:upload",
    "wisp:back:upload",
    "wisp:body:identity-source",
    "zero:headshot:reviewed-adoption",
  ], "no generated Side nobody reviewed; the old binding's replaced picture is offered as the upload it is, never as its identity");
  const sha = (id, view) => characters.find((entry) => entry.characterId === id && entry.view === view).sha256;
  assert.equal(sha("bw", "headshot"), bound.sha256);
  assert.equal(sha("zero", "headshot"), reviewed.sha256);
  assert.equal(sha("wisp", "body"), body.sha256, "a body-bound identity, by its recorded digest");
  assert.equal(sha("wisp", "back"), wispBack.sha256, "an upload, hashed now");
  assert.equal(sha("nobody", "headshot"), unreviewed.sha256);
  assert.equal(sha("old", "headshot"), replaced.sha256);
  assert.equal(characters.find((entry) => entry.characterId === "bw").name, "Bandwidth", "the name, for the picker");
  assert.ok(!JSON.stringify(characters).includes("curly"), "no description travels");
  assert.ok(characters.every((entry) => !("description" in entry) && !("config" in entry)));
  assert.equal(await fs.readFile(LIBRARY(), "utf8"), before, "the library was read, never written");
});

test("the copy is the picture's own bytes with its origin; changed bytes are refused and nothing is stored", async () => {
  const { bound } = await seedLibrary();
  const before = await fs.readFile(LIBRARY(), "utf8");
  const copied = await handOver("bw", { view: "headshot" });
  assert.equal(copied.status, 200, await copied.clone().text());
  const { input, origin } = await copied.json();
  assert.equal(input.sha256, bound.sha256, "the adopted picture's own digest");
  assert.deepEqual(origin, { kind: "character-reference", characterId: "bw", view: "headshot", authority: "identity-source" });
  const listed = await (await inputsRoute.GET(new Request("http://localhost/api/lab/inputs?kind=character-reference"))).json();
  assert.ok(listed.inputs.some((entry) => entry.input.sha256 === bound.sha256 && entry.origin.characterId === "bw"));

  const storeDir = path.join(process.env.COMFY_OUTPUT_DIR, "lab", "inputs");
  const stored = (await fs.readdir(storeDir)).sort();
  await fs.writeFile(bound.file, await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 1, g: 1, b: 1 } } }).png().toBuffer());
  const changed = await handOver("bw", { view: "headshot" });
  assert.equal(changed.status, 409);
  assert.match((await changed.json()).error, /no longer match/);
  assert.deepEqual((await fs.readdir(storeDir)).sort(), stored, "nothing was stored");

  assert.equal((await handOver("wisp", { view: "headshot" })).status, 409, "a view the character has no picture of");
  assert.equal((await handOver("zero", { view: "side" })).status, 409, "a generated view nobody reviewed is not his own picture");
  assert.equal((await handOver("missing", { view: "headshot" })).status, 404);
  assert.equal((await handOver("bw", { view: "three-quarter-left" })).status, 400, "not one of the five views");
  assert.equal((await handOver("bw", { view: "headshot", name: "Bandwidth" })).status, 400, "nothing but the view and its digest");
  assert.equal((await handOver("bw", { view: "headshot", expectedSha256: "ABC" })).status, 400, "a digest is 64 lowercase hex");
  assert.equal(await fs.readFile(LIBRARY(), "utf8"), before, "the library was never written");
});

test("an upload is copied as the upload it is; one replaced after the picker showed it is refused", async () => {
  const { wispBack, body } = await seedLibrary();
  const before = await fs.readFile(LIBRARY(), "utf8");
  const copied = await handOver("wisp", { view: "back", expectedSha256: wispBack.sha256 });
  assert.equal(copied.status, 200, await copied.clone().text());
  const { input, origin } = await copied.json();
  assert.equal(input.sha256, wispBack.sha256);
  assert.deepEqual(origin, { kind: "character-reference", characterId: "wisp", view: "back", authority: "upload" });
  const bodyCopy = await handOver("wisp", { view: "body" });
  assert.equal(bodyCopy.status, 200);
  assert.equal((await bodyCopy.json()).origin.authority, "identity-source", "her Full Body is her identity, by its recorded digest");

  const storeDir = path.join(process.env.COMFY_OUTPUT_DIR, "lab", "inputs");
  const stored = (await fs.readdir(storeDir)).sort();
  const shown = wispBack.sha256;
  await fs.writeFile(wispBack.file, await sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 250, g: 0, b: 0 } } }).png().toBuffer());
  const stale = await handOver("wisp", { view: "back", expectedSha256: shown });
  assert.equal(stale.status, 409);
  assert.match((await stale.json()).error, /changed since it was shown/);
  assert.deepEqual((await fs.readdir(storeDir)).sort(), stored, "nothing was stored");
  assert.equal(body.sha256.length, 64);
  assert.equal(await fs.readFile(LIBRARY(), "utf8"), before, "the library was never written");
});

/*
 * HER LOOKS (2026-09-29): a Look Plan's adopted picture is one of her own, by the digest its reviewed
 * adoption recorded; named by its lookId, never by its name. Break-tested: the look loop removed
 * from labCharacterReferenceCandidates (red); a look copied without its lookId (red: 400 expected).
 */
test("a look's adopted picture is hers, by its recorded digest and its lookId", async () => {
  await seedLibrary();
  const look = await picture("character-library/character-look-previews/look-run_00001_.png", { r: 180, g: 20, b: 60 });
  const library = JSON.parse(await fs.readFile(LIBRARY(), "utf8"));
  const bw = library.characters.find((entry) => entry.id === "bw");
  bw.looks = [{
    id: "look-leather", name: "Black leather jacket", description: "a black leather jacket over a grey tee", image: look.ref, promptId: null,
    imageProvenance: { version: 1, kind: "reviewed-character-look-adoption", runId: "22222222-2222-4222-8222-222222222222", sourceSha256: "1".repeat(64), outputReceiptEventId: "2".repeat(64), artifactSha256: look.sha256, byteLength: look.bytes.length, humanVerdictEventId: "3".repeat(64), adopterId: "producer", adoptedAt: "2026-09-29T00:00:00Z" },
  }];
  await fs.writeFile(LIBRARY(), JSON.stringify(library, null, 2));
  const { characters } = await (await charactersRoute.GET()).json();
  const offered = characters.find((entry) => entry.characterId === "bw" && entry.view === "look");
  assert.ok(offered, "her look is offered");
  assert.deepEqual([offered.lookId, offered.lookName, offered.authority, offered.sha256], ["look-leather", "Black leather jacket", "reviewed-adoption", look.sha256]);
  assert.ok(!JSON.stringify(offered).includes("grey tee"), "the look's words do not travel");

  assert.equal((await handOver("bw", { view: "look", expectedSha256: look.sha256 })).status, 400, "a look is named by its lookId");
  assert.equal((await handOver("bw", { view: "headshot", lookId: "look-leather" })).status, 400, "only a look has a lookId");
  const copied = await handOver("bw", { view: "look", lookId: "look-leather", expectedSha256: look.sha256 });
  assert.equal(copied.status, 200, await copied.clone().text());
  const { input, origin } = await copied.json();
  assert.equal(input.sha256, look.sha256);
  assert.deepEqual(origin, { kind: "character-reference", characterId: "bw", view: "look", authority: "reviewed-adoption", lookId: "look-leather" });
  assert.equal((await handOver("bw", { view: "look", lookId: "no-such-look" })).status, 409);
});
