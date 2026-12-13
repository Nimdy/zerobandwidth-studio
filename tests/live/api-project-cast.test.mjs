/**
 * The project's lead character, and the post-render controls on a shot.
 *
 * Both were classified into the control registry on 2026-08-23 and neither had
 * any live coverage. The registry refuses to call a control LIVE without a live
 * test naming it, on the principle that "it calls an endpoint" is not evidence
 * the endpoint works -- so these exist to make those entries honest rather than
 * to tick a box.
 *
 * The lead character is load-bearing: `project.character` is what a shot
 * inherits when it declares no cast of its own, and it is read by the keyframe
 * eligibility policy. A shot whose project quietly lost its lead renders a
 * stranger, which is exactly the class of failure that is invisible until the
 * pixels come back.
 *
 * GPU-free. Nothing here queues a render: the polish tests assert the refusals
 * that come BEFORE admission, and the cast writes are metadata.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import {
  api,
  ok,
  post,
  put,
  del,
  createLiveProject,
  patch,
  createLiveShot,
  getProject,
  cleanupLiveProjects,
  deleteLiveProject,
  liveName,
  BASE,
  requireStack,
  requireIdleGpu,
} from "./harness.mjs";

await requireStack();
await requireIdleGpu();

const projects = [];
const characters = [];

async function castProject(suffix) {
  const project = await createLiveProject(`cast-${suffix}`);
  projects.push(project.id);
  return project;
}

async function castCharacter(suffix) {
  const character = (
    await ok("/api/characters", {
      method: "POST",
      body: JSON.stringify({
        name: liveName(`cast-${suffix}`),
        description: "A live-suite fixture character.",
      }),
    })
  ).character;
  characters.push(character.id);
  return character;
}

/** A real PNG, so the upload route (which reads the bytes) accepts it. */
/*
 * 736 x 736: above the 0.5 MP floor `character-source-quality.ts` has enforced
 * since 2026-08-27. This fixture was written four days earlier at 64 x 64 and
 * has been refused with a 400 ever since, so every test through
 * `castableCharacter` has been red on main since then, not since #58.
 */
function pngBytes(size = 736) {
  const table = [...Array(256)].map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const check = Buffer.alloc(4);
    check.writeUInt32BE(crc(typed));
    return Buffer.concat([len, typed, check]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(size * 3, 190)]);
  const raw = Buffer.concat(Array.from({ length: size }, () => row));
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * A character that can actually be cast. Casting demands a hash-bound Source
 * Artifact -- see the refusal test below for why that is the right contract --
 * so a bare character is not enough.
 */
async function castableCharacter(suffix) {
  const character = await castCharacter(suffix);
  const form = new FormData();
  form.append("image", new Blob([pngBytes()], { type: "image/png" }), "headshot.png");
  form.append("view", "headshot");
  const uploaded = await fetch(`${BASE}/api/characters/${character.id}/upload`, {
    method: "POST",
    body: form,
  });
  assert.equal(uploaded.status, 200, "the fixture upload must succeed");
  const ref = (await uploaded.json()).character?.views?.headshot;
  assert.ok(ref, "the upload must land as the headshot view");

  const bound = await put(`/api/characters/${character.id}/source`, {
    view: "headshot",
    expectedRef: ref,
    expectedSourceSha256: null,
  });
  assert.equal(bound.status, 200, JSON.stringify(bound.body));
  return character;
}

after(async () => {
  for (const id of projects) await deleteLiveProject(id).catch(() => {});
  for (const id of characters) await del(`/api/characters/${id}`).catch(() => {});
  await cleanupLiveProjects().catch(() => {});
});

/*
 * CAST HAS ONE OWNER (#58, 2026-09-01): the shot's own list. The project lead
 * and the scene map are gone, so these drive the one door that is left -- the
 * shot PATCH through `updateShot`, which freezes the descriptor on the project.
 */
test("a character is cast onto a shot and read back, with its descriptor frozen", async () => {
  const project = await castProject("cast");
  const character = await castableCharacter("cast");
  const shot = await createLiveShot(project.id, { label: "Cast me", prompt: "a doorway at dusk" });

  const cast = await patch(`/api/projects/${project.id}/shots/${shot.id}`, {
    castMemberIds: [character.id],
  });
  assert.equal(cast.status, 200, JSON.stringify(cast.body));

  const stored = await getProject(project.id);
  const storedShot = stored.shots.find((s) => s.id === shot.id);
  assert.deepEqual(storedShot.castMemberIds, [character.id], "the shot's own list is the cast");
  assert.ok(stored.castDescriptors?.[character.id], "casting freezes the descriptor onto the project");
  assert.ok(
    stored.castDescriptors[character.id].sourceArtifact,
    "the frozen descriptor carries the hash-bound Source Artifact the conditioned lane binds",
  );
  assert.equal(stored.character, undefined, "there is no project lead any more");
  assert.equal(stored.sceneCharacters, undefined, "there is no scene map any more");
});

test("a character with no confirmed identity source cannot be cast", async () => {
  /*
   * The right refusal, and worth pinning rather than working around. Every
   * managed reference is generated FROM the bound Source Artifact, so casting a
   * character whose identity is not yet hashed would produce shots of an
   * arbitrary person, freshly invented per render. The lane refuses at the
   * point of casting rather than at the point of rendering, which is the only
   * place a producer can still act on it.
   */
  const project = await castProject("unbound");
  const character = await castCharacter("unbound");
  const shot = await createLiveShot(project.id, { label: "Unbound", prompt: "a doorway" });

  const refused = await patch(`/api/projects/${project.id}/shots/${shot.id}`, {
    castMemberIds: [character.id],
  });
  assert.equal(refused.status, 409, JSON.stringify(refused.body));
  assert.match(String(refused.body?.error ?? ""), /Source Artifact/i, "the refusal must name what is missing");
  const stored = await getProject(project.id);
  assert.ok(!stored.shots.find((s) => s.id === shot.id).castMemberIds?.length, "a refused cast leaves the shot uncast");
});

test("casting a character that is not in the library is refused, not stored", async () => {
  /*
   * The failure this prevents is silent: a shot whose cast points at nothing
   * renders an arbitrary person, freshly invented per render.
   */
  const project = await castProject("unknown");
  const shot = await createLiveShot(project.id, { label: "Unknown", prompt: "a doorway" });
  const refused = await patch(`/api/projects/${project.id}/shots/${shot.id}`, {
    castMemberIds: ["zb-live-e2e-no-such-character"],
  });
  assert.notEqual(refused.status, 200, "an unknown character must not become the cast");
  assert.ok(
    [400, 404, 409, 422].includes(refused.status),
    `expected a refusal, got ${refused.status}: ${JSON.stringify(refused.body)}`,
  );
  const stored = await getProject(project.id);
  assert.ok(!stored.shots.find((s) => s.id === shot.id).castMemberIds?.length, "a refused cast must leave the shot uncast");
});

test("the cast is removed from a shot, and the shot survives it", async () => {
  const project = await castProject("uncast");
  const character = await castableCharacter("uncast");
  const shot = await createLiveShot(project.id, { label: "Uncast me", prompt: "a doorway" });
  await patch(`/api/projects/${project.id}/shots/${shot.id}`, { castMemberIds: [character.id] });

  const removed = await patch(`/api/projects/${project.id}/shots/${shot.id}`, { castMemberIds: [] });
  assert.equal(removed.status, 200, JSON.stringify(removed.body));

  const stored = await getProject(project.id);
  const storedShot = stored.shots.find((s) => s.id === shot.id);
  assert.deepEqual(storedShot.castMemberIds, [], "an explicit empty list is 'nobody'");
  assert.equal(storedShot.id, shot.id, "and must not take the shot with it");
});

test("Motion Polish on a shot that does not exist is refused before admission", async () => {
  /*
   * Polish is an ffmpeg interpolation pass over an existing clip, and it claims
   * the shared slot. A request naming a shot that is not there must fail at the
   * lookup, not after it has taken the slot.
   */
  const project = await castProject("polish");
  const refused = await post(
    `/api/projects/${project.id}/shots/00000000-0000-4000-8000-000000000000/enhance`,
    { fps: 32 },
  );
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
  assert.match(String(refused.body?.error ?? ""), /shot not found/i);
});

test("cancelling a polish pass that is not running is refused the same way", async () => {
  /*
   * The cancel control sits next to the run control and must be as safe: a
   * cancel that cannot find its subject has to say so rather than clearing
   * somebody else's slot.
   */
  const project = await castProject("polish-cancel");
  const refused = await del(
    `/api/projects/${project.id}/shots/00000000-0000-4000-8000-000000000000/enhance`,
  );
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
  assert.match(String(refused.body?.error ?? ""), /shot not found/i);
});

test("polishing a shot in a project that does not exist is refused as not found", async () => {
  const refused = await api(
    "/api/projects/zb-live-e2e-no-such-project/shots/00000000-0000-4000-8000-000000000000/enhance",
    { method: "POST", body: JSON.stringify({ fps: 32 }) },
  );
  assert.equal(refused.status, 404, JSON.stringify(refused.body));
});
