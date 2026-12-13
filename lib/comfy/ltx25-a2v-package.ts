import {
  type WorkflowDeclaredArtifact,
  type WorkflowDeclaredSlot,
  type WorkflowModelDependencyManifest,
} from "./workflow-catalog-types";
import {
  LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS,
  LTX25_I2V_TWO_STAGE_DECLARED_SLOTS,
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST,
  LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
} from "./ltx25-i2v-two-stage-package";

/**
 * LTX 2.5 AUDIO-TO-VIDEO — the lane where the SONG drives the picture.
 *
 * ## Why this exists
 *
 * This product is a music-video cockpit and had no lane in which the music was
 * an input. The hosted API sells audio-to-video on 2.5 (LTX_2_5_REFERENCE §3b),
 * the open-source graph is on the Spark, and every node it needs answers
 * `/object_info` there.
 *
 * ## WHERE THE SLICE COMES FROM, which is NOT where it was supposed to
 *
 * The commission for this lane said "every timeline-placed Shot carries
 * `audioStart`/`audioEnd` over `Project.song` … the lane's audio slice IS that
 * range". Those fields exist, are validated, are patchable and are read by six
 * consumers — and NOTHING WRITES THEM. `remapShotsToSlots`
 * (`lib/projects/store.ts`), the one function that assigns shots onto song
 * slots, has no caller anywhere in the tree, and the pair is absent from
 * `SHOT_EDIT_FIELDS`, so no producer PATCH reaches them either. They are null
 * on every real shot. A lane that simply read them would have found null and
 * refused every render, or worse, defaulted to zero and cut every shot from the
 * top of the track.
 *
 * What the product ACTUALLY lays shots out with is a running cursor — a shot
 * starts where it says it starts or else where the previous one ended — and
 * that rule existed twice, byte for byte, in `previewProjectTimelineEdit` and
 * in `components/timeline-view.tsx`. It is now `shotSongSlices`
 * (`lib/projects/project-song.ts`), called by both of those and by this lane's
 * admission, so the seconds a take is generated against are the seconds the
 * artist was looking at on the timeline. The explicit fields still win where
 * they are set; they are simply not the only answer.
 *
 * ## THE GRAPH is the pinned two-stage bytes with the empty audio replaced
 *
 * `ltx25-i2v-two-stage` GENERATES audio: node 1019 `LTXVEmptyLatentAudio` makes
 * a blank audio latent, the sampler fills it, and node 1028
 * `LTXVAudioVAEDecode` turns the result back into a waveform for the mux. This
 * lane inverts that. The audio is given, and it is held FIXED:
 *
 *   1300  LoadAudio             the project's song, staged like any Run input
 *   1301  TrimAudioDuration     start_index = where the shot sits in the cut, duration derived
 *   1302  ComfyMathExpression   (1 + floor(fps*seconds/8)*8) / fps  — see below
 *   1303  LTXVAudioVAEEncode    the slice, through the audio VAE the parent already loads at 1003
 *   1304  SolidMask value 0     a mask of zeros
 *   1305  SetLatentNoiseMask    zero mask over the audio latent = NOTHING is re-noised
 *   1306  SolidMask value 0     the same, for stage 2
 *   1307  SetLatentNoiseMask    over 1305's output, exactly as the vendor re-masks
 *
 * and three rewires: 1020 and 1107 (`LTXVConcatAVLatent`) take the frozen audio
 * instead of an empty and then a generated one, and 1029 `CreateVideo` muxes
 * the TRIMMED WAVEFORM rather than a decoded latent. Nodes 1019, 1021
 * (`LTXFloatToInt`, which existed only to give 1019 an integer frame rate) and
 * 1028 are gone; every other node keeps its parent id, so every slot path this
 * lane already knows still resolves.
 *
 * ## WHY THE TRIM DURATION IS DERIVED AND NOT A SLOT
 *
 * The vendor's blueprint wires ONE duration primitive to both the frame-count
 * expression and `TrimAudioDuration`, which means the audio is trimmed to the
 * REQUESTED seconds while the video is rendered at `1 + floor(fps*seconds/8)*8`
 * frames. At the blueprint's own 24 fps and 5 s those are 5.000 s of audio
 * against 121 frames = 5.042 s of video. Node 1302 closes that gap by deriving
 * the trim from the frame count the graph actually renders, so the waveform and
 * the picture are the same length by construction and the mux needs no padding.
 *
 * It is DERIVED rather than declared because a second duration slot is a second
 * thing that can disagree with the first. `durationSeconds` (node 1015) remains
 * the one producer-set length, and it now drives the frame count and the audio
 * slice together.
 *
 * ## TWO THINGS READ OUT OF THE INSTALLED NODE SOURCE, not inferred
 *
 * `TrimAudioDuration.execute` (`comfy_extras/nodes_audio.py:471` on ComfyUI
 * v0.34; `:496-518` on the Spark's v0.45.0, re-read 2026-11-23 and unchanged
 * in effect) CLAMPS: `end_frame = min(start + duration*sr, audio_length)`. It
 * never pads. So a slice that runs past the end of the song comes back SHORT,
 * silently.
 *
 * `LTXVConcatAVLatent.fit_audio` (`comfy_extras/nodes_lt.py:766` on v0.34;
 * `:915` on v0.45.0, the same zero-pad with its tail left unmasked) then
 * zero-pads a short audio latent and — its own docstring — leaves "the padded
 * tail unmasked so the model generates it". A slice overrunning the song would
 * therefore render a clip whose ending is INVENTED audio, with nothing thrown
 * and nothing logged. That is why `ltxAudioSliceRefusal`
 * (`lib/projects/project-song.ts`) refuses at enqueue rather than trusting the
 * graph to complain, and why `tests/a2v-song-reaches-the-graph.test.mjs` holds
 * it: deleting that one branch turns the test red on the sentence that names
 * it, which is the only way to know a guard is doing anything.
 *
 * (`fit_audio` is reached only when the video latent is already nested, which
 * it never is here — both concats receive a plain video latent. The padding
 * path is the stage-2 behaviour of a mismatched re-concat, and the refusal
 * keeps us out of both.)
 *
 * ## NO NEW MODEL
 *
 * The five artifacts are the parent's five, unchanged. The audio VAE was
 * ALREADY a dependency of `ltx25-i2v-two-stage` — node 1003 has always loaded
 * `ltx-2.5-audio-vae-bf16.safetensors`, because that lane generates audio. This
 * lane encodes with the same loader at the same node id, so the manifest's
 * `uses` claim stays exactly true and `manifestSha256` is the parent's.
 *
 * The vendor's own A2V blueprint loads the BF16 transformer and BF16 Gemma.
 * This fork keeps the INT8 pair the two-stage lane pins, because the BF16 pair
 * OOMs the GB10 beside each other under `--gpu-only` (RIG_DGX_SPARK.md).
 *
 * ## HOST-SCOPED, and unqualified until a Run says otherwise
 *
 * `dgx-spark` only, like `ltx25-i2v-cinemagraph`, the Creative Lab IC-LoRAs and
 * `ltx25-i2v-speed`. The 5090 is out of scope by the owner's decision of
 * 2026-09-22; "measured on both machines" is not a gate.
 *
 * All hashes below were produced by `scripts/hash-workflow-package.mjs generate`
 * and must never be hand-edited. Re-derive with:
 *
 *   node scripts/hash-workflow-package.mjs verify ltx25-a2v
 */

/** Catalog id. */
export const LTX25_A2V_PACKAGE_ID = "ltx25-a2v" as const;

/** SHA-256 of the exact templates/ltx25-a2v.json source bytes. */
export const LTX25_A2V_SOURCE_SHA256 =
  "5fc1a285a21504f0343e126c0084041755310449a6e8c74910d5e33321c268ce";

/** Stable structural SHA-256 of the parsed source graph. */
export const LTX25_A2V_SOURCE_GRAPH_SHA256 =
  "6e4350d6c8bd7cd4de9e010f1997a250a3bd3da01705f01c780e0b880b87449a";

/**
 * The parent's five artifacts, unchanged.
 *
 * Worth stating because it looks wrong at a glance: an audio lane that adds no
 * audio model. The audio VAE at node 1003 is the parent's own — two-stage loads
 * it to size an empty audio latent and to decode the generated one. Here the
 * same node feeds `LTXVAudioVAEEncode`. Same file, same node id, same role.
 */
export const LTX25_A2V_MODEL_MANIFEST: WorkflowModelDependencyManifest =
  LTX25_I2V_TWO_STAGE_MODEL_MANIFEST;

/**
 * The parent's roster plus the two the song needs.
 *
 * `durationSeconds` is REDESCRIBED rather than moved: its path is unchanged
 * (node 1015), but on this lane it sets the length of the audio slice as well
 * as the length of the take, and a reader who does not know that will not
 * understand why there is no separate trim-duration slot.
 */
export const LTX25_A2V_DECLARED_SLOTS: readonly WorkflowDeclaredSlot[] =
  Object.freeze([
    ...LTX25_I2V_TWO_STAGE_DECLARED_SLOTS.map((slot) => {
      if (slot.id === "durationSeconds") {
        return Object.freeze({
          ...slot,
          description:
            "Clip length in seconds, and on this lane the length of the song slice too. The graph derives the frame count via ComfyMathExpression#1013 (`1 + floor(fps*seconds/8)*8`) and then derives the trim duration back out of it at #1302, so the waveform and the picture are the same length by construction. Never send a frame count.",
        });
      }
      return slot;
    }),
    Object.freeze({
      id: "audioReference",
      label: "Song",
      path: Object.freeze(["1300", "inputs", "audio"]),
      valueKind: "text" as const,
      description:
        "Exact ComfyUI input selector for the project's song, staged as a Run input like the keyframe. REQUIRED: LoadAudio#1300 ships with an empty filename, and ComfyUI answers an empty filename by trying to open the input directory, so an unset song must refuse at bind time rather than submit.",
    }),
    Object.freeze({
      id: "audioStartSeconds",
      label: "Song start",
      path: Object.freeze(["1301", "inputs", "start_index"]),
      valueKind: "number" as const,
      description:
        "Where in the song this take begins, in seconds — the shot's `audioStart`. REQUIRED rather than craft-optional: a dropped value leaves the template's literal 0 and the clip silently renders against the top of the song instead of against its own slice, which is the dead-slot failure this repo keeps paying for. A negative value would be read by TrimAudioDuration as counting BACK FROM THE END, so the enqueue guard refuses one.",
    }),
  ]);

/** The parent's artifacts plus the song, which is a second required input file. */
export const LTX25_A2V_DECLARED_ARTIFACTS: readonly WorkflowDeclaredArtifact[] =
  Object.freeze([
    ...LTX25_I2V_TWO_STAGE_DECLARED_ARTIFACTS.map((artifact) =>
      artifact.id === "generated-clip"
        ? Object.freeze({
            ...artifact,
            description:
              "The take, generated AGAINST the song slice rather than with invented audio: 8-step distilled pass at half resolution with the encoded slice concatenated and noise-masked to zero, latent 2x spatial upscale, then a 3-step refinement with the same frozen slice re-masked. The muxed audio is the trimmed waveform itself, never a decoded latent.",
          })
        : artifact,
    ),
    Object.freeze({
      id: "song-slice",
      direction: "input" as const,
      mediaKind: "audio",
      cardinality: "one" as const,
      slotId: "audioReference",
      description:
        "The project's song. The whole file is staged and the graph trims it, so the Run's evidence records WHICH SECONDS were used rather than a pre-cut file whose provenance would have to be trusted.",
    }),
  ]);

/**
 * The literals the pinned template carries at each bound slot.
 *
 * `audioStartSeconds` is 0 in the template and 0 is also a legitimate producer
 * value — a shot that opens the film. That is exactly why the slot is required
 * and not craft-optional: there is no value here that can be read as "unset".
 */
export const LTX25_A2V_SOURCE_SLOT_VALUES = Object.freeze({
  ...LTX25_I2V_TWO_STAGE_SOURCE_SLOT_VALUES,
  audioReference: "",
  audioStartSeconds: 0,
});

/** Nothing new: the fork changes no craft default the parent ships. */
export const LTX25_A2V_BLUEPRINT_DEFAULTS = Object.freeze({
  keyframeStrength: 0.7,
  inputCompression: 18,
  referenceLongestSide: 1536,
});

/** Every bound node keeps its parent id; 1300 and 1301 are additions. */
export const LTX25_A2V_SLOT_PATHS = Object.freeze({
  ...LTX25_I2V_TWO_STAGE_SLOT_PATHS,
  audioReference: Object.freeze(["1300", "inputs", "audio"]),
  audioStartSeconds: Object.freeze(["1301", "inputs", "start_index"]),
});
