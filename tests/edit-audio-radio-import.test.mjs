/**
 * A ZB RADIO TRACK IMPORTED FOR THE CUT. Split from tests/edit-audio-import.test.mjs (2026-12-12) because it reads a
 * track on the shelf (public/ZeroBandwidth_Radio/), which a public candidate does not carry until the owner settles the
 * tracks' rights (D2): docs/public-release-tree-policy.json lists this file as an excluded dependent, and the rest of the
 * import tests ship. The real route body, store and sequence owner with isolated data (tests/setup.mjs). CPU only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { createProject, getProjectReadOnly } from "@/lib/projects/store";
import { editAudioImportResponse } from "@/lib/projects/edit-audio-import-server";
import { editSequenceSourceCandidates } from "@/lib/projects/edit-sequence-authority";

/* A FILM'S SOUND IS THE ARTIST'S (owner, 2026-12-08: "not every film uses music but somebody could use a speech instead or
   a voice recording"). A ZB Radio track comes into the cut by the same route as an upload, byte for byte, and never sets the
   project's song: a song turns a visual project into a song-cut piece (`filmPlanningApplies`), which took a Film's Edit step
   away from it when its music was attached that way. */
test("a ZB Radio track is imported for the cut byte for byte, and the project's song is never set, so a Film stays a Film", async () => {
  const { filmPlanningApplies } = await import("@/lib/projects/planning/film-sources");
  const { RADIO_DIR } = await import("@/lib/projects/radio-shelf");
  const project = await createProject({ name: "Radio film" });
  const film = filmPlanningApplies(project);
  const radio = body => editAudioImportResponse(new Request(`http://local/api/projects/${project.id}/edit-sequence/audio`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), project.id);
  const response = await radio({ radio: "Closer Than Air.mp3" });
  assert.equal(response.status, 201);
  const { sound } = await response.json();
  assert.equal(sound.name, "Closer Than Air");
  assert.deepEqual(await readFile(refToPath(sound.ref)), await readFile(path.join(RADIO_DIR, "Closer Than Air.mp3")), "the shelf's exact bytes");
  assert.ok(sound.durationSeconds > 10);
  const stored = await getProjectReadOnly(project.id);
  assert.equal(stored.song, undefined, "the project's song is not set");
  assert.equal(filmPlanningApplies(stored), film, "what the project is does not change");
  assert.ok(editSequenceSourceCandidates(stored).some(row => row.label === "Sound · Closer Than Air"), "it is in the edit's source bin");
  assert.equal((await radio({ radio: "Not on the shelf.mp3" })).status, 404);
  assert.equal((await radio({ radio: "../package.json" })).status, 404, "only a shelf file");
  assert.equal((await radio({ radio: "Closer Than Air.mp3", name: "x" })).status, 400, "only { radio }");
});
