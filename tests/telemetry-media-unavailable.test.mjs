/*
 * HISTORICAL TELEMETRY WHOSE MEDIA WAS DELETED (2026-12-02). Telemetry rows outlive the projects and files they
 * describe; the page asked /api/comfy/view for each deleted picture, got a 404 and drew a broken image (four on the
 * live Telemetry page after deploy 256). GET /api/telemetry now marks a reference whose file is gone from this host's
 * ComfyUI folder `available: false`, and the page shows "media deleted" without requesting it. The stored rows are
 * read, never written, and nothing is recreated.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { componentRuntime, renderedNodes } from "./component-runtime.mjs";

const { cockpitDb } = await import("@/lib/server/sqlite");
const telemetryRoute = await import("@/app/api/telemetry/route");
const { markUnavailableTelemetryMedia } = await import("@/lib/telemetry/media-availability-server");
const { pictureUrl } = await import("@/lib/telemetry/telemetry-view");

const OUTPUT = process.env.COMFY_OUTPUT_DIR;
const present = { filename: "kept_00001_.png", subfolder: "keyframe/projects/p-kept/shots/s1", type: "output" };
const deleted = { filename: "gone_00001_.png", subfolder: "keyframe/projects/p-deleted/shots/s1", type: "output" };

test.before(() => {
  fs.mkdirSync(path.join(OUTPUT, present.subfolder), { recursive: true });
  fs.writeFileSync(path.join(OUTPUT, present.subfolder, present.filename), "png");
  const insert = cockpitDb().prepare(
    `INSERT INTO telemetry_render_attempts (id, kind, status, engine, context_json, artifact_keyframe_json, created_at, updated_at)
     VALUES (?, 'render-stage', 'succeeded', 'qwen', '{}', ?, ?, ?)`,
  );
  insert.run("attempt-kept", JSON.stringify({ image: present }), "2026-11-01T10:00:00.000Z", "2026-11-01T10:00:00.000Z");
  insert.run("attempt-deleted", JSON.stringify({ image: deleted }), "2026-11-01T11:00:00.000Z", "2026-11-01T11:00:00.000Z");
});

test("GET /api/telemetry marks a deleted picture unavailable, keeps a present one, and writes nothing", async () => {
  const db = cockpitDb();
  const before = db.prepare("SELECT total_changes() AS n").get().n;
  const stored = db.prepare("SELECT artifact_keyframe_json FROM telemetry_render_attempts WHERE id = 'attempt-deleted'").get();
  const response = await telemetryRoute.GET(new Request("http://localhost/api/telemetry?limit=20"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  const byId = new Map(payload.forensics.cases.map((entry) => [entry.id, entry]));
  assert.deepEqual(byId.get("attempt-deleted").keyframeRef, { ...deleted, available: false });
  assert.deepEqual(byId.get("attempt-kept").keyframeRef, present, "a file that exists is passed through unmarked");
  assert.equal(db.prepare("SELECT total_changes() AS n").get().n, before, "the telemetry read writes nothing");
  assert.deepEqual(
    db.prepare("SELECT artifact_keyframe_json FROM telemetry_render_attempts WHERE id = 'attempt-deleted'").get(),
    stored,
    "the historical record keeps the deleted file's name",
  );
  assert.equal(fs.existsSync(path.join(OUTPUT, deleted.subfolder, deleted.filename)), false, "nothing is recreated");
});

test("only a file this host demonstrably lacks is marked; temp, unresolvable and traversal refs are left alone", () => {
  const roots = { output: OUTPUT, input: process.env.COMFY_INPUT_DIR };
  const temp = { filename: "x.png", subfolder: "", type: "temp" };
  const escape = { filename: "x.png", subfolder: "../elsewhere", type: "output" };
  const value = { a: [deleted, present], b: { nested: temp }, c: escape, d: "text" };
  const marked = markUnavailableTelemetryMedia(value, roots);
  assert.deepEqual(marked, { a: [{ ...deleted, available: false }, present], b: { nested: temp }, c: escape, d: "text" });
  assert.deepEqual(value.a[0], deleted, "the input is not mutated");
  assert.deepEqual(markUnavailableTelemetryMedia(value, { output: path.join(OUTPUT, "no-such-root"), input: roots.input }), value,
    "with no ComfyUI folder to consult, nothing is claimed deleted");
});

test("the page requests nothing for a deleted picture and says the media was deleted", async (t) => {
  assert.equal(pictureUrl({ ...deleted, available: false }, 320), null);
  assert.match(pictureUrl(present, 320), /^\/api\/comfy\/view\?/);
  const runtime = await componentRuntime();
  t.after(() => runtime.dispose());
  const { MediaThumb } = await runtime.load("@/components/telemetry/telemetry-kit");
  const gone = runtime.render(MediaThumb, { picture: { ...deleted, available: false }, label: "Shot 1" });
  assert.equal(renderedNodes(gone, (node) => node.type === "img" || node.type === "video").length, 0);
  assert.equal(renderedNodes(gone, (node) => node.props?.["data-media-unavailable"] === "").length, 1);
  const kept = runtime.render(MediaThumb, { picture: present, label: "Shot 2" });
  assert.equal(renderedNodes(kept, (node) => node.type === "img").length, 1);
});
