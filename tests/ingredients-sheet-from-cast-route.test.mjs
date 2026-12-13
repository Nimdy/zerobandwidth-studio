/**
 * THE SHEET CAN BE BUILT FROM THE SHOT'S CAST, THROUGH THE ROUTE (2026-09-18).
 *
 * `composePanels` composited a character's own art into the shape the adapter
 * card asks for -- a face close-up plus a body turnaround, on black -- and had NO
 * production caller. The only way to attach a sheet was hand-uploading an image
 * at exactly the output geometry, and the only check was the geometry, so a
 * render of a DIFFERENT CHARACTER served as the cast's reference sheet and every
 * guard passed it.
 *
 * These cover the endpoint behind the "Build sheet from cast" control.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { register } from "node:module";
import sharp from "sharp";
import { mkProject, mkShot, ref } from "./helpers.mjs";
import { getProject } from "@/lib/projects/store";

register(`data:text/javascript,${encodeURIComponent(`export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }`)}`);
const route = await import("@/app/api/projects/[projectId]/shots/[shotId]/ingredients-reference-sheet/route");

const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function writeArtifact(reference, colour) {
  const bytes = await sharp({ create: { width: 900, height: 1200, channels: 3, background: colour } }).png().toBuffer();
  const directory = path.join(process.env.COMFY_OUTPUT_DIR, reference.subfolder);
  await fs.mkdir(directory, { recursive: true });
  await fs.writeFile(path.join(directory, reference.filename), bytes);
  return { ref: reference, sha256: sha(bytes), byteLength: bytes.length };
}

/** A project whose shot is cast, with the cast snapshot frozen the way `updateShot` freezes it. */
async function fixture(id, { cast = true, body = true } = {}) {
  const faceRef = ref(`face-${id}.png`, `character-library/${id}`);
  const bodyRef = ref(`body-${id}.png`, `character-library/${id}`);
  const face = await writeArtifact(faceRef, "#2b3f8f");
  const bodyArtifact = body ? await writeArtifact(bodyRef, "#1d7f6a") : null;
  const shot = {
    ...mkShot({ keyframe: null, width: 1920, height: 1088, status: "draft", stage: "idle" }),
    ltxPackageId: "ltx25-ingredients",
    ltxRenderBudgetId: "native",
    castMemberIds: cast ? [id] : [],
  };
  const project = mkProject([shot], {
    id, slug: id, ltxRenderBudgetId: "native", castPolicy: "single",
    castDescriptors: cast
      ? {
          [id]: {
            name: "Zero",
            description: "",
            image: face.ref,
            sourceArtifact: face,
            ...(bodyArtifact ? { viewArtifacts: { body: bodyArtifact } } : {}),
          },
        }
      : {},
  });
  await fs.writeFile(
    path.join(process.env.ZB_TEST_PROJECT_DATA_DIR, "db.json"),
    JSON.stringify({ projects: [project], __itemsMigrated: true }),
  );
  return { project, shot, face, bodyArtifact, context: { params: Promise.resolve({ projectId: project.id, shotId: shot.id }) } };
}

function buildRequest(body) {
  return new Request("http://sandbox/api/reference-sheet", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("building a reference sheet from the cast composites the cast's own reviewed art", async () => {
  const f = await fixture("sheet-from-cast");
  const response = await route.POST(buildRequest({ from: "cast" }), f.context);
  assert.equal(response.status, 200, await response.clone().text());
  const { sheet } = await response.json();

  /* The sheet is composed at the shot's native geometry, which is what makes the
   * guide node's "disabled" crop a straight resize rather than a stretch. */
  assert.equal(sheet.width, 960);
  assert.equal(sheet.height, 544);

  /* Provenance is the point: an uploaded sheet is bound to nothing, and that is
   * how a different character came to be the reference. */
  assert.equal(sheet.origin, "cast");
  assert.deepEqual([...sheet.castMemberIds], ["sheet-from-cast"]);

  /* Face first -- panel 0 is the composer's hero region -- then the turnaround,
   * each recorded by the EXACT bytes that went in. */
  assert.deepEqual(sheet.panels.map((panel) => panel.label), ["Zero face", "Zero full body"]);
  assert.deepEqual(sheet.panels.map((panel) => panel.ref.filename), [f.face.ref.filename, f.bodyArtifact.ref.filename]);
  assert.deepEqual(sheet.panels.map((panel) => panel.sha256), [f.face.sha256, f.bodyArtifact.sha256]);

  /* It is really on the shot, and the bytes are really on disk. */
  const saved = (await getProject(f.project.id)).shots[0].ingredientsReferenceSheet;
  assert.equal(saved.sha256, sheet.sha256);
  const onDisk = await fs.readFile(path.join(process.env.COMFY_OUTPUT_DIR, saved.ref.subfolder, saved.ref.filename));
  assert.equal(sha(onDisk), sheet.sha256);
  assert.equal(onDisk.length, sheet.byteLength);
});

test("building refuses an uncast shot, a cast with no body, and an unknown request shape", async () => {
  const uncast = await fixture("sheet-from-cast-none", { cast: false });
  const noCast = await route.POST(buildRequest({ from: "cast" }), uncast.context);
  assert.equal(noCast.status, 409, await noCast.clone().text());
  assert.match((await noCast.json()).error, /Cast a character onto the shot first/);

  /* A face-only sheet was measured to transfer no wardrobe at all -- the model
   * invents clothing it was never shown -- so this refuses rather than builds. */
  const faceOnly = await fixture("sheet-from-cast-faceonly", { body: false });
  const noBody = await route.POST(buildRequest({ from: "cast" }), faceOnly.context);
  assert.equal(noBody.status, 409, await noBody.clone().text());
  assert.match((await noBody.json()).error, /invents its own/);

  /* The route accepts exactly two shapes; anything else must say so rather than
   * guessing which one was meant, because `origin` is recorded from the answer. */
  const f = await fixture("sheet-from-cast-shape");
  for (const body of [{ from: "nope" }, { from: "cast", panels: [] }, { nothing: true }]) {
    const response = await route.POST(buildRequest(body), f.context);
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.match((await response.json()).error, /from.*cast|panels array/i);
  }
  assert.equal((await getProject(f.project.id)).shots[0].ingredientsReferenceSheet ?? null, null);
});
