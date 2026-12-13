/**
 * The animatic as a file, against the running server.
 *
 * NOTHING HERE QUEUES A RENDER. The panels are left unsketched on purpose --
 * sketching is a governed z-image render and belongs to the GPU suite -- so
 * the export renders two blank cards held for their holds, with a generated
 * tone as the song. That is enough to prove the pipeline: ffmpeg ran, the
 * file exists at the panel raster, its length is the SUM OF THE HOLDS rather
 * than the song's, it carries audio when a song is attached and none when
 * not, and it streams through the view route.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  BASE,
  post,
  patch,
  del,
  createLiveProject,
  cleanupLiveProjects,
  deleteLiveProject,
  requireStack,
} from "./harness.mjs";

const scratch = await fs.mkdtemp(path.join(os.tmpdir(), "zb-live-animatic-"));
/*
 * MEASURE WHAT THE SERVER SERVES (2026-11-07). The app's probes resolve a ref
 * under COMFY_OUTPUT_DIR, read once when the module loads, and this process is
 * not the server: on the DGX Spark the server writes under
 * ~/work/zb-studio/ComfyUI/output while this process defaulted to
 * ~/ComfyUI/output, so a correct animatic read as "missing or unreadable". The
 * probes now read a private mirror of the bytes the view route streams, which
 * is the same file on any machine without this suite knowing where the server
 * keeps it.
 */
const served = path.join(scratch, "served-output");
process.env.COMFY_OUTPUT_DIR = served;
const { probeClipInfo, probeClipMediaInfo, resolveFfmpeg } = await import("@/lib/comfy/ffmpeg");
const { STORYBOARD_PANEL_HEIGHT, STORYBOARD_PANEL_WIDTH } = await import("@/lib/projects/storyboard-board-types");
const execFileP = promisify(execFile);

const created = [];
const track = (project) => (created.push(project.id), project);

after(async () => {
  for (const id of created) await deleteLiveProject(id);
  await cleanupLiveProjects();
  await fs.rm(scratch, { recursive: true, force: true });
});

async function toneWav(seconds) {
  const file = path.join(scratch, `live-tone-${seconds}s.wav`);
  await execFileP(await resolveFfmpeg(), [
    "-y", "-hide_banner", "-loglevel", "error",
    "-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`,
    "-ac", "1", "-ar", "22050", file,
  ]);
  return file;
}

async function uploadSong(projectId, file) {
  const form = new FormData();
  form.append("audio", new Blob([await fs.readFile(file)], { type: "audio/wav" }), path.basename(file));
  const res = await fetch(`${BASE}/api/projects/${projectId}/song`, { method: "POST", body: form });
  return { status: res.status, body: await res.json().catch(() => null) };
}

function viewPath(ref) {
  const q = new URLSearchParams({ filename: ref.filename, subfolder: ref.subfolder ?? "", type: ref.type ?? "output" });
  return `/api/comfy/view?${q}`;
}

/** Stream a ref through the view route into the mirror the probes read; returns its byte length. */
async function mirrorServed(ref) {
  const res = await fetch(`${BASE}${viewPath(ref)}`);
  assert.equal(res.status, 200, "the animatic streams through the view route");
  const bytes = Buffer.from(await res.arrayBuffer());
  const file = path.join(served, ref.subfolder ?? "", ref.filename);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, bytes);
  return bytes.byteLength;
}

test("the board renders as an mp4 cut to its holds with the song underneath", async () => {
  await requireStack();
  const project = track(await createLiveProject("animatic"));
  const opened = await post(`/api/projects/${project.id}/storyboard-board`, { title: "Live animatic" });
  assert.equal(opened.status, 201);

  const empty = await post(`/api/projects/${project.id}/storyboard-board/animatic`, {});
  assert.equal(empty.status, 400, "an empty board has nothing to play");

  const holds = [2, 3];
  for (const [i, hold] of holds.entries()) {
    const added = await post(`/api/projects/${project.id}/storyboard-board/panels`, {
      beat: `beat ${i + 1}`,
      sketchPrompt: "a dark hall with floating scrolls",
    });
    assert.equal(added.status, 201, JSON.stringify(added.body).slice(0, 200));
    const timed = await patch(
      `/api/projects/${project.id}/storyboard-board/panels/${added.body.panel.id}`,
      { holdSeconds: hold },
    );
    assert.equal(timed.status, 200, JSON.stringify(timed.body).slice(0, 200));
  }
  const song = await uploadSong(project.id, await toneWav(2));
  assert.equal(song.status, 201, "the song attaches (2s, shorter than the 5s of holds)");

  const rendered = await post(`/api/projects/${project.id}/storyboard-board/animatic`, {});
  assert.equal(rendered.status, 200, JSON.stringify(rendered.body).slice(0, 300));
  const { animatic, board } = rendered.body;
  assert.deepEqual(
    { panelCount: animatic.panelCount, blankPanels: animatic.blankPanels, seconds: animatic.seconds, song: animatic.song },
    { panelCount: 2, blankPanels: 2, seconds: 5, song: "live-tone-2s" },
  );
  assert.deepEqual(board.animatic, animatic, "the pointer is on the board");
  assert.match(animatic.ref.filename, /^animatic-.*\.mp4$/);

  /* Measure the file the server streams, with the app's own probes. */
  assert.ok((await mirrorServed(animatic.ref)) > 10_000, "a real file, not an empty response");
  const info = await probeClipInfo(animatic.ref);
  assert.ok(Math.abs(info.seconds - 5) < 0.2, `the file runs the holds' 5s, not the song's 2s: ${info.seconds}`);
  assert.deepEqual([info.width, info.height], [STORYBOARD_PANEL_WIDTH, STORYBOARD_PANEL_HEIGHT], "rendered at the panel raster");
  const media = await probeClipMediaInfo(animatic.ref);
  assert.notEqual(media.audioSha256, null, "the song is in the file (the decoded audio hashes)");

  /* Detach the song: the next render is silent and says so. */
  assert.equal((await del(`/api/projects/${project.id}/song`)).status, 200);
  const silent = await post(`/api/projects/${project.id}/storyboard-board/animatic`, {});
  assert.equal(silent.status, 200);
  assert.equal(silent.body.animatic.song, null);
  await mirrorServed(silent.body.animatic.ref);
  assert.equal((await probeClipMediaInfo(silent.body.animatic.ref)).audioSha256, null, "no song, no audio stream");

  const noBoard = track(await createLiveProject("animatic-none"));
  const missing = await post(`/api/projects/${noBoard.id}/storyboard-board/animatic`, {});
  assert.equal(missing.status, 404, "a project without a board has nothing to render");
});
