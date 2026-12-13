import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { createProject, addShot, getProjectReadOnly, updateShot } from "@/lib/projects/store";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { saveOutputFile } from "@/lib/comfy/comfy-io";
import { setIngredientsReferenceSheet } from "@/lib/projects/ingredients-reference-sheet-server";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
async function fixture() {
  assert.ok(process.env.ZB_TEST_PROJECT_DATA_DIR && process.env.ZB_TEST_INGREDIENTS_DATA_DIR);
  const project = await createProject({ name: "Sheet input", ltxRenderBudgetId: "native" });
  const shot = await addShot(project.id, { label: "Reference only", prompt: "The exact scene." });
  await updateShot(project.id, shot.id, {
    keyframe: { filename: "old-still.png", subfolder: "prior-art", type: "output" },
    clip: { filename: "old-clip.mp4", subfolder: "prior-art", type: "output" },
    clipRunId: "11111111-1111-4111-8111-111111111111",
  });
  return { project, shot, before: (await getProjectReadOnly(project.id)).shots[0] };
}

test("Ingredients sheet upload retains exact bytes and changes only the shot input", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("No network or GPU in CPU sheet preparation"); });
  const f = await fixture();
  const bytes = await sharp({ create: { width: 960, height: 544, channels: 3, background: "#5e317a" } }).png().withMetadata().toBuffer();
  const result = await setIngredientsReferenceSheet(f.project.id, f.shot.id, { kind: "upload", bytes });
  assert.equal(result.sheet.version, 1);
  assert.equal(result.sheet.width, 960);
  assert.equal(result.sheet.height, 544);
  assert.equal(result.sheet.sha256, sha(bytes));
  assert.equal(result.sheet.byteLength, bytes.length);
  assert.deepEqual(await fs.readFile(refToPath(result.sheet.ref)), bytes);
  assert.equal(result.sheet.ref.subfolder, `keyframe/projects/${f.project.id}/shots/${f.shot.id}/ingredients-reference-sheets`);
  const after = (await getProjectReadOnly(f.project.id)).shots[0];
  assert.deepEqual(after.ingredientsReferenceSheet, result.sheet);
  const { ingredientsReferenceSheet, updatedAt, ...other } = after;
  const { updatedAt: beforeUpdatedAt, ...before } = f.before;
  assert.deepEqual(other, before, "preparing a reference sheet preserves all earlier still, clip, take and direction fields");
});

test("Ingredients composition contains every panel on black without cropping or burning labels", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("No network during composition"); });
  const f = await fixture();
  const sources = [];
  for (const [index, width, height, color] of [[0, 100, 200, "red"], [1, 200, 100, "lime"], [2, 100, 100, "blue"]]) {
    // White corners reach all four source edges. Cover-fit would discard the
    // portrait's ends, the landscape's sides, or the square's left/right edges.
    const marker = await sharp({ create: { width: 15, height: 15, channels: 3, background: "white" } }).png().toBuffer();
    const bytes = await sharp({ create: { width, height, channels: 3, background: color } })
      .composite([{ left: 0, top: 0, input: marker }, { left: width - 15, top: 0, input: marker },
        { left: 0, top: height - 15, input: marker }, { left: width - 15, top: height - 15, input: marker }]).png().toBuffer();
    const ref = await saveOutputFile("sheet-test-panels", `${f.shot.id}-${index}.png`, bytes);
    sources.push({ label: ["Face", "Full body", "Courtyard"][index], ref, bytes, width, height });
  }
  const result = await setIngredientsReferenceSheet(f.project.id, f.shot.id, { kind: "panels", panels: sources.map(({ label, ref }) => ({ label, ref })) });
  assert.deepEqual(result.sheet.panels, sources.map(({ label, ref, bytes }) => ({ label, ref, sha256: sha(bytes) })));
  const bytes = await fs.readFile(refToPath(result.sheet.ref));
  assert.equal(sha(bytes), result.sheet.sha256);
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [960, 544]);
  const pixel = (x, y) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  assert.deepEqual(pixel(0, 0), [0, 0, 0]);
  for (const [index, left, panelWidth] of [[0, 8, 309], [1, 325, 309], [2, 642, 310]]) {
    const source = sources[index];
    const scale = Math.min(panelWidth / source.width, 528 / source.height);
    const fittedWidth = Math.round(source.width * scale), fittedHeight = Math.round(source.height * scale);
    const x = left + Math.floor((panelWidth - fittedWidth) / 2), y = 8 + Math.floor((528 - fittedHeight) / 2);
    for (const [px, py] of [[x + 3, y + 3], [x + fittedWidth - 4, y + 3], [x + 3, y + fittedHeight - 4], [x + fittedWidth - 4, y + fittedHeight - 4]]) {
      assert.deepEqual(pixel(px, py), [255, 255, 255], `all four edges of ${source.label} remain visible`);
    }
  }
  const relabeled = await setIngredientsReferenceSheet(f.project.id, f.shot.id, {
    kind: "panels", panels: sources.map(({ ref }, i) => ({ ref, label: `Entirely different label ${i}` })),
  });
  assert.deepEqual(await fs.readFile(refToPath(relabeled.sheet.ref)), bytes, "labels are provenance only, never picture pixels");
  assert.deepEqual(await fs.readFile(refToPath(result.sheet.ref)), bytes, "replacement retains the prior committed sheet");
  for (const source of sources) assert.deepEqual(await fs.readFile(refToPath(source.ref)), source.bytes);
});

/**
 * RETIREMENT IS PER SHOT, NOT PER LANE (2026-09-16).
 *
 * The 2026-09-08 retirement of reference-only Ingredients was applied by gutting
 * this lane's POST handler into an argument-less 410. It never inspected which
 * package the shot pinned, so it refused sheets for `ltx25-ingredients` as well —
 * a package that was never retired — leaving that lane selectable in the
 * capability menu, backed by a recipe and receipt readers, and unable to execute
 * at all because nothing could supply its one required input.
 */
test("a live sheet package accepts a sheet while a retired one still refuses", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("No network or GPU in CPU sheet preparation"); });
  const { ltxPackageRetirementReason } = await import("@/lib/comfy/ltx-package-selection");
  const bytes = await sharp({ create: { width: 960, height: 544, channels: 3, background: "#123456" } }).png().withMetadata().toBuffer();

  /* The lane that was never retired must work. */
  const live = await fixture();
  await updateShot(live.project.id, live.shot.id, { ltxPackageId: "ltx25-ingredients" });
  assert.equal(ltxPackageRetirementReason("ltx25-ingredients"), null, "precondition: this package is not retired");
  const saved = await setIngredientsReferenceSheet(live.project.id, live.shot.id, { kind: "upload", bytes });
  assert.equal(saved.sheet.byteLength, bytes.byteLength, "a live lane accepts its required input");
  assert.equal(saved.shot.ingredientsReferenceSheet.sha256, sha(bytes));

  /* The retired one must still refuse, with its own reason and 410. */
  const retired = await fixture();
  await updateShot(retired.project.id, retired.shot.id, { ltxPackageId: "ltx25-ingredients-reference-only" });
  await assert.rejects(
    () => setIngredientsReferenceSheet(retired.project.id, retired.shot.id, { kind: "upload", bytes }),
    (error) => error.status === 410 && /retired experiment/.test(error.message),
    "a retired package refuses, and says why",
  );
  /* and refusing it must not have touched the live shot */
  const stillThere = (await getProjectReadOnly(live.project.id)).shots[0];
  assert.equal(stillThere.ingredientsReferenceSheet.sha256, sha(bytes), "one package's retirement never clears another's sheet");
});

test("the layout follows the pictures: portraits go wide, landscapes stack", async t => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("No network during composition"); });
  /*
   * Panels are letterboxed into their cell, so the tidy-looking grid can waste
   * most of the sheet. Four PORTRAIT sources fit bigger in one row of four
   * (234x528 cells) than in a 2x2 (472x264); four LANDSCAPE sources are the other
   * way round. Face pixels decide whether a face is reproduced or substituted
   * here, so the composer measures instead of assuming.
   */
  async function sheetFor(w, h) {
    const f = await fixture();
    const panels = [];
    for (let index = 0; index < 4; index++) {
      const marker = await sharp({ create: { width: 9, height: 9, channels: 3, background: "white" } }).png().toBuffer();
      const bytes = await sharp({ create: { width: w, height: h, channels: 3, background: "red" } })
        .composite([{ left: 0, top: 0, input: marker }, { left: w - 9, top: h - 9, input: marker }]).png().toBuffer();
      panels.push({ label: `Panel ${index}`, ref: await saveOutputFile("sheet-grid", `${f.shot.id}-${w}x${h}-${index}.png`, bytes) });
    }
    const result = await setIngredientsReferenceSheet(f.project.id, f.shot.id, { kind: "panels", panels });
    const image = sharp(await fs.readFile(refToPath(result.sheet.ref)));
    const { data, info } = await image.removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const lit = (x, y) => {
      const o = (y * info.width + x) * 3;
      return data[o] + data[o + 1] + data[o + 2] > 60;
    };
    // How many distinct lit bands exist down the vertical centre of the sheet.
    let bands = 0, inside = false;
    for (let y = 0; y < info.height; y++) {
      const on = lit(Math.floor(info.width / 2), y) || lit(60, y) || lit(info.width - 60, y);
      if (on && !inside) bands += 1;
      inside = on;
    }
    return { bands, painted: (() => { let n = 0; for (let y = 0; y < info.height; y += 2) for (let x = 0; x < info.width; x += 2) if (lit(x, y)) n += 1; return n; })() };
  }
  const portrait = await sheetFor(120, 200);
  assert.equal(portrait.bands, 1, "four portraits belong in ONE row, where each cell is tall and narrow");
  const landscape = await sheetFor(200, 120);
  assert.equal(landscape.bands, 2, "four landscapes belong in TWO rows");
  /* Both layouts must actually use the sheet, not merely differ. */
  assert.ok(portrait.painted > 15000, `portrait layout covers the sheet (${portrait.painted})`);
  assert.ok(landscape.painted > 15000, `landscape layout covers the sheet (${landscape.painted})`);
});
