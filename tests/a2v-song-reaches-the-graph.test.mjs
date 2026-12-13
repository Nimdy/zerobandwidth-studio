import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

/**
 * THE SONG, FOLLOWED FROM THE ADMISSION GUARD TO THE SUBMITTED GRAPH AND BACK
 * OUT OF THE RECEIPT.
 *
 * `ltx25-a2v` adds two values — which song, and where in it the take starts —
 * and this repo's recurring defect is not a wrong value but an ABSENT WRITER:
 * four slots shipped in one day that were declared, validated, shown in a panel
 * and supplied by nobody. A unit test on each hop passes while the chain is
 * broken, so this test walks the chain.
 *
 * The hops, in the order a Run meets them:
 *
 *   1. `ltxAudioSliceRefusal`  — does admission refuse the three bad states?
 *   2. `shotSongSlices`        — is the slice the one the TIMELINE draws?
 *   3. `ltxReferenceSlots`     — does the lane bind both, at the right paths,
 *                                and REFUSE when the caller supplies neither?
 *   4. the snapshot            — does `OPTIONAL_V3_KEYS` admit the key, and
 *                                does a malformed slice reject rather than
 *                                parse as "this Run had no song"?
 *   5. the two server sources  — do the admission and compile sites actually
 *                                READ them? A behavioural test cannot see which
 *                                function a server called; that was the whole
 *                                defect in the unattended-composer incident, so
 *                                these two assertions read the source.
 *
 * Every assertion here fails if its hop is removed.
 */

const REPO = process.cwd();
const source = (relative) => readFileSync(path.join(REPO, relative), "utf8");

const SONG = { name: "Not Done Yet", durationSeconds: 180 };
const SHOT = "02-close";

/* ------------------------------------------------------------ 1. the guard -- */

test("admission refuses the three states that would render against the wrong audio", async () => {
  const { ltxAudioSliceRefusal } = await import("@/lib/projects/project-song");
  const slice = { shotId: "s", start: 10, end: 15 };

  assert.equal(
    ltxAudioSliceRefusal({ shotLabel: SHOT, song: SONG, slice, takeSeconds: 5 }),
    null,
    "a slice inside the song is allowed",
  );

  assert.match(
    ltxAudioSliceRefusal({ shotLabel: SHOT, song: null, slice, takeSeconds: 5 }) ?? "",
    /no song attached/i,
    "no song must refuse here, not at LoadAudio with an empty filename",
  );

  assert.match(
    ltxAudioSliceRefusal({ shotLabel: SHOT, song: SONG, slice: null, takeSeconds: 5 }) ?? "",
    /no place on the timeline/i,
    "a shot that is not in the cut has nothing to cut to",
  );

  /*
   * THE QUIET ONE, and the reason this guard is arithmetic rather than a null
   * test. ComfyUI's TrimAudioDuration CLAMPS to the file end and never pads, so
   * an overrunning slice comes back SHORT; LTXVConcatAVLatent.fit_audio then
   * zero-pads it and leaves the padded tail UNMASKED so the model generates it.
   * Without this branch the take ends on invented audio, silently.
   */
  assert.match(
    ltxAudioSliceRefusal({
      shotLabel: SHOT, song: SONG, slice: { shotId: "s", start: 178, end: 183 }, takeSeconds: 5,
    }) ?? "",
    /past the end of/i,
    "a slice running past the end of the song must refuse",
  );

  /* The boundary, exactly: ending ON the last sample is fine, one past is not. */
  assert.equal(
    ltxAudioSliceRefusal({
      shotLabel: SHOT, song: SONG, slice: { shotId: "s", start: 175, end: 180 }, takeSeconds: 5,
    }),
    null,
    "a slice ending exactly at the song's end is legal",
  );
  assert.match(
    ltxAudioSliceRefusal({
      shotLabel: SHOT, song: SONG, slice: { shotId: "s", start: 175, end: 180 }, takeSeconds: 5.01,
    }) ?? "",
    /past the end of/i,
    "one hundredth of a second past the end is not",
  );

  /* Negative is not "a bit before": TrimAudioDuration counts back from the END. */
  assert.match(
    ltxAudioSliceRefusal({
      shotLabel: SHOT, song: SONG, slice: { shotId: "s", start: -1, end: 4 }, takeSeconds: 5,
    }) ?? "",
    /before the beginning/i,
    "a negative start would silently address the end of the file",
  );
});

/* ------------------------------------------------- 2. the slice is the cut -- */

test("the slice is the running-cursor rule the timeline draws, not a second opinion", async () => {
  const { shotSongSlices } = await import("@/lib/projects/project-song");

  /*
   * `audioStart`/`audioEnd` are null on every real shot — `remapShotsToSlots`
   * has no caller and they are absent from SHOT_EDIT_FIELDS — so the fallback
   * IS the rule, not an edge case.
   */
  const slices = shotSongSlices([
    { id: "a", audioStart: null, audioEnd: null, durationSeconds: 5 },
    { id: "b", audioStart: null, audioEnd: null, durationSeconds: 4 },
    { id: "c", audioStart: 20, audioEnd: null, durationSeconds: 6 },
    { id: "d", audioStart: null, audioEnd: null, durationSeconds: 3 },
  ]);
  assert.deepEqual(slices.map((s) => [s.start, s.end]), [[0, 5], [5, 9], [20, 26], [26, 29]],
    "a shot starts where it says, or where the last one ended");

  /* A zero-length shot must not stall the cursor and stack the rest on one
   * instant; the original rule floored at one second and this keeps it. */
  const floored = shotSongSlices([
    { id: "a", audioStart: null, audioEnd: null, durationSeconds: 0 },
    { id: "b", audioStart: null, audioEnd: null, durationSeconds: 2 },
  ]);
  assert.deepEqual(floored.map((s) => [s.start, s.end]), [[0, 1], [1, 3]]);

  /* An explicit end that is not after its start is ignored rather than trusted:
   * nothing validates the pair across fields at write time. */
  const bad = shotSongSlices([{ id: "a", audioStart: 10, audioEnd: 4, durationSeconds: 5 }]);
  assert.deepEqual([bad[0].start, bad[0].end], [10, 15]);
});

/* --------------------------------------------------- 3. the lane binds both -- */

test("the a2v lane binds the song and its start, and refuses when either is missing", async () => {
  const { ltxReferenceSlots, ltxLaneParityExpectation } =
    await import("@/lib/comfy/ltx-reference-lane");
  const { LTX_PACKAGE_IDS } = await import("@/lib/comfy/ltx-package-selection");

  const params = {
    prompt: "p", negativePrompt: "", referenceImageName: "start.png",
    audioReferenceName: "zerobandwidth-runs/r/song.mp3", audioStartSeconds: 12.5,
    seed: 1, outputPrefix: "o",
  };
  const timing = { width: 1920, height: 1088, fps: 24, durationSeconds: 5 };

  const bound = ltxReferenceSlots(params, timing, {}, "ltx25-a2v");
  const song = bound.find((s) => s.name === "audioReference");
  const start = bound.find((s) => s.name === "audioStartSeconds");
  assert.ok(song, "the a2v lane must bind a song");
  assert.equal(song.expected, "zerobandwidth-runs/r/song.mp3");
  assert.deepEqual([...song.path], ["1300", "inputs", "audio"]);
  assert.ok(start, "the a2v lane must bind a start");
  assert.equal(start.expected, 12.5);
  assert.deepEqual([...start.path], ["1301", "inputs", "start_index"]);

  /*
   * BOTH REFUSE WHEN UNSUPPLIED, and they fail differently if they do not.
   * A dropped song leaves LoadAudio#1300 empty and ComfyUI opens the input
   * DIRECTORY. A dropped start leaves the template's literal 0 and renders a
   * perfectly good clip against the TOP OF THE SONG — no error, no log. That
   * second one is why neither may live in the craft group, where an unset value
   * is dropped silently.
   */
  for (const missing of ["audioReferenceName", "audioStartSeconds"]) {
    const partial = { ...params };
    delete partial[missing];
    assert.throws(
      () => ltxReferenceSlots(partial, timing, {}, "ltx25-a2v"),
      /requires slot/i,
      `a2v with no ${missing} must refuse at bind time, not submit the template's own literal`,
    );
  }

  /* A start of ZERO is a real producer value — the shot that opens the film —
   * so it must bind rather than read as "unset". */
  const atZero = ltxReferenceSlots({ ...params, audioStartSeconds: 0 }, timing, {}, "ltx25-a2v")
    .find((s) => s.name === "audioStartSeconds");
  assert.equal(atZero.expected, 0, "zero is a value, not an absence");

  /* REQUIRED, not optional: that is what makes the refusals above reachable. */
  const expectation = ltxLaneParityExpectation("ltx25-a2v");
  for (const name of ["audioReference", "audioStartSeconds"]) {
    assert.ok(expectation.required.some((s) => s.name === name),
      `${name} belongs in the required list, or a missing one is dropped silently`);
  }

  /* And no other lane gains either slot. The a2v lane's own CRF-12 master-encode
   * revision (2026-09-26) IS the a2v lane, so it carries both exactly as a2v does. */
  const { ltxPackageLane } = await import("@/lib/comfy/ltx-package-selection");
  const revision = ltxLaneParityExpectation("ltx25-a2v-crf12");
  assert.deepEqual(revision.required.map((s) => s.name), expectation.required.map((s) => s.name));
  for (const packageId of LTX_PACKAGE_IDS) {
    if (ltxPackageLane(packageId) === "ltx25-a2v") continue;
    const other = ltxLaneParityExpectation(packageId);
    for (const name of ["audioReference", "audioStartSeconds"]) {
      assert.equal(other.required.concat(other.optional).find((s) => s.name === name), undefined,
        `${packageId} must not gain ${name}`);
    }
  }
});

/* ------------------------------------------------------- 4. the snapshot -- */

test("the durable snapshot admits the song slice, and rejects a malformed one outright", async () => {
  const { parseLtxReferenceJobSnapshot } = await import("@/lib/projects/ltx-reference-snapshot");
  const source_ = source("lib/projects/ltx-reference-snapshot.ts");

  /*
   * THE WHITELIST, ASSERTED AGAINST THE VALUE AND NOT THE PROSE.
   *
   * `OPTIONAL_V3_KEYS` is exact-key-matched by a powerset: a key absent from it
   * rejects the whole snapshot with "unsafe or unsupported durable inputs",
   * which names nothing. It has now been missed twice — `msrReferenceNames` and
   * the bridge's `frozenEndKeyframe` — each time with the warning comment
   * already above the list.
   */
  const whitelist = source_.slice(source_.indexOf("const OPTIONAL_V3_KEYS"));
  assert.match(whitelist.slice(0, whitelist.indexOf("]")), /"audioSlice"/,
    "audioSlice must be in OPTIONAL_V3_KEYS or every a2v Run fails at enqueue");

  /*
   * ONE key holding three fields, not three flat ones. This was also held by a
   * cap on the list's length while the exact-key check enumerated a powerset
   * (2**n comparisons on every parse, about nine parses per settlement tick).
   * The check is now one pass over the snapshot's keys, so the list's length
   * costs nothing and the cap went with the powerset; the exact-key semantics
   * are held behaviourally in tests/ltx-reference-snapshot.test.mjs.
   */

  /*
   * A MALFORMED SLICE MUST REJECT, NOT PARSE AS ABSENT. If it parsed as absent
   * the Run would turn into a lane refusal ("requires slot audioReference")
   * instead of a parse failure, which sends the reader to the wrong file.
   */
  assert.equal(parseLtxReferenceJobSnapshot({ version: 3, audioSlice: { startSeconds: 1 } }), null);
  assert.equal(parseLtxReferenceJobSnapshot({ version: 3, audioSlice: "somewhere" }), null);
});

/* ------------------------------------------ 5. the callers actually supply -- */

test("the admission site freezes the song and the compile site reads it back", () => {
  /*
   * READ FROM THE SOURCE, deliberately. A behavioural test cannot see WHICH
   * function a server called, and that was the entire defect in the unattended
   * still-instruction incident: the composer's own docstring said only the
   * artist's Draft button called it, and it had stopped being true.
   *
   * These are the two hops with no other witness. Hop 3 above proves the lane
   * binds whatever it is given; these prove somebody gives it something.
   */
  const admission = source("lib/projects/render-job-server.ts");
  assert.match(admission, /ltxPackageBindsAudio\(workflowPackageId\)/,
    "admission must ask whether this lane takes a song");
  assert.match(admission, /ltxAudioSliceRefusal\(/,
    "admission must run the guard rather than re-deriving its rules inline");
  assert.match(admission, /promoteToInput\(song\.ref, `ltx_a2v_song_\$\{referenceRunId\}`\)/,
    "the song must be FROZEN per Run: Project.song is server-set at any time");
  assert.match(admission, /createLtxReferenceJobSnapshot\([^;]*\bfrozenAudioSlice,[^;]*\);/,
    "the frozen slice must reach createLtxReferenceJobSnapshot");
  assert.match(admission, /if \(frozenAudioSlice\) await removeInputFile\(frozenAudioSlice\.frozenSong\)/,
    "a failed admission must reclaim the song copy; a stranded one is up to 100 MB");

  const compile = source("lib/projects/render-stage-server.ts");
  assert.match(compile, /snapshot\.audioSlice/,
    "the compile site must read the frozen slice");
  assert.match(compile, /audioStartSeconds: snapshot\.audioSlice\.startSeconds/,
    "and bind the start from the SNAPSHOT, never from live project state");

  const receipt = source("lib/receipts/ltx-reference.ts");
  assert.match(receipt, /audioReferenceName: referenceImageLocator\(snapshot\.audioSlice\.frozenSong\)/,
    "the receipt must reconstruct the same locator, with the same helper");
  assert.match(receipt, /audioStartSeconds: snapshot\.audioSlice\.startSeconds/,
    "an input the receipt does not expect fails AFTER the POST and parks the Run");
});

/* ------------------------------------------------- 6. the graph's own claim -- */

test("the a2v template freezes the audio and muxes the waveform, and says so nowhere else", () => {
  const graph = JSON.parse(source("templates/ltx25-a2v.json"));
  const of = (type) => Object.entries(graph).filter(([, n]) => n.class_type === type);

  /* Nothing generates audio on this lane. Both halves matter: the empty latent
   * is what the parent samples into, the decode is what it muxes. */
  assert.equal(of("LTXVEmptyLatentAudio").length, 0);
  assert.equal(of("LTXVAudioVAEDecode").length, 0);

  /* The slice is encoded once and frozen TWICE — the vendor re-masks the
   * already-masked latent for stage 2 and this mirrors it exactly. */
  assert.equal(of("LTXVAudioVAEEncode").length, 1);
  assert.equal(of("SetLatentNoiseMask").length, 2);
  for (const [id, node] of of("SolidMask")) {
    assert.equal(node.inputs.value, 0, `SolidMask#${id} must be zero, or the audio is re-noised`);
  }

  /* Both stages concatenate the FROZEN latent, and stage 2 does not fall back
   * to the stage-1 sampler's audio output the way the parent does. */
  const [trim] = of("TrimAudioDuration").map(([id]) => id);
  const concats = of("LTXVConcatAVLatent").map(([, n]) => n.inputs.audio_latent[0]);
  const separates = new Set(of("LTXVSeparateAVLatent").map(([id]) => id));
  for (const from of concats) {
    assert.equal(graph[from].class_type, "SetLatentNoiseMask",
      "each stage must concatenate a masked audio latent");
    assert.ok(!separates.has(from), "stage 2 must not re-use generated audio");
  }

  /* The muxed track is the trimmed waveform itself. */
  const [, createVideo] = of("CreateVideo")[0];
  assert.deepEqual(createVideo.inputs.audio, [trim, 0],
    "CreateVideo must mux the trim, not a decode");

  /* And the trim length is DERIVED from the frame count, so the sound and the
   * picture are the same length by construction rather than by luck — the
   * vendor's own blueprint trims to the requested seconds and lets them differ. */
  const [, trimNode] = of("TrimAudioDuration")[0];
  const durationFrom = trimNode.inputs.duration[0];
  assert.equal(graph[durationFrom].class_type, "ComfyMathExpression");
  assert.match(graph[durationFrom].inputs.expression, /floor\(a\*b\/8\)\*8/,
    "the trim must be derived from the same 8k+1 rule the frame count uses");
});
