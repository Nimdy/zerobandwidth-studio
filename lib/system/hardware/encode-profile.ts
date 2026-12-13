/**
 * HOW EACH MACHINE ENCODES WHAT IT MAKES (DGX unlock audit ranks 1 and 6,
 * 2026-09-26).
 *
 * Nothing here was ever a measured choice. The clip lanes left SaveVideo at
 * `codec: auto`, which is x264's CRF 23 at preset medium; the stitch arrived as
 * `-preset veryfast -crf 18` with the first export commit (49b11ac3) and no
 * rationale; the timeline-edit intermediate took `veryfast -crf 16` on two
 * threads (748d9305), also unexplained. On the 5090 they stay exactly as they
 * are. On the DGX Spark — 20 idle cores, 4 TB of disk, an owner who asked for
 * quality over speed — the audit measured each of them as the weakest link in
 * a chain of up to four lossy generations, and `spark-master` is its answer:
 *
 *   masterClip   The clip lanes and Creative Lab effects save through their
 *                CRF-12 master-encode revisions (H.264 High, 8-bit 4:2:0, so
 *                the browser still plays every clip).
 *   stitch       The delivered master: `-preset slower -crf 16`, still 8-bit
 *                4:2:0 H.264 on the same canvas. Measured on the darkest Spark
 *                clip: VMAF 97.90 against 95.72 for veryfast/18, at a SMALLER
 *                file; the gain shows under a shadow lift, which is what a
 *                grade does.
 *   stitchIntermediates
 *                The files only the stitch reads — the timeline-edit clip and
 *                the export's finishing pass — are LOSSLESS (`-qp 0`), so the
 *                stitch is the one lossy generation after the master. That took
 *                the edit chain from VMAF 94.15 to 97.87 on the same clip.
 *                Lossless x264 is High 4:4:4 Predictive, which a browser cannot
 *                play; that is fine here precisely because nothing plays these.
 *
 * OPT-IN UNTIL MEASURED (corrected 2026-09-26, the same day). This profile
 * first shipped as the Spark's DEFAULT, before one Spark render had used a
 * CRF-12 revision and before anyone had looked at one. The audit's own plan
 * said measure first and only then resolve new Spark pins to the revisions, and
 * the owner was promised a side-by-side before any of it became a default. So
 * every machine, the Spark included, runs `codec-default` until the switch
 * says otherwise.
 *
 * THE SWITCH. `COCKPIT_ENCODE_PROFILE=spark-master` in the Spark's
 * `.env.local`, and a restart of the Next server (never mid-batch), turns all
 * three of these ON for new Runs and exports. It can only ever turn them on
 * for the DGX Spark: the same value on any other machine is ignored, and the
 * CRF-12 packages are declared DGX-only in workflow-hosts.json regardless.
 * `codec-default`, an unknown value or no value leaves today's settings. The
 * measurement owed before the default flips is in docs/RIG_DGX_SPARK.md, "How
 * this rig encodes"; flipping it is ONE line in `encodeProfileFor` and its
 * tests.
 */

import { currentRuntimePolicy } from "./profiles";

export type EncodeProfileId = "codec-default" | "spark-master";

/** The switch: `spark-master` opts the DGX Spark in; nothing else turns anything on. */
export const ENCODE_PROFILE_ENV = "COCKPIT_ENCODE_PROFILE";

export interface EncodeProfile {
  readonly id: EncodeProfileId;
  /** Which revision of a clip lane or Creative Lab effect a NEW Run executes. */
  readonly masterClip: "codec-default" | "crf12";
  /** The delivered master's x264 settings. Always 8-bit 4:2:0 H.264 on the aspect canvas. */
  readonly stitch: { readonly preset: "veryfast" | "slower"; readonly crf: number };
  /** Intermediates that only the stitch reads. */
  readonly stitchIntermediates: "lossy" | "lossless";
}

/** Today's settings, byte for byte: every machine, and the Spark until it opts in. */
export const CODEC_DEFAULT_ENCODE_PROFILE: EncodeProfile = Object.freeze({
  id: "codec-default",
  masterClip: "codec-default",
  stitch: Object.freeze({ preset: "veryfast", crf: 18 }),
  stitchIntermediates: "lossy",
});

/** The DGX Spark with `COCKPIT_ENCODE_PROFILE=spark-master`, and nothing else. */
export const SPARK_MASTER_ENCODE_PROFILE: EncodeProfile = Object.freeze({
  id: "spark-master",
  masterClip: "crf12",
  stitch: Object.freeze({ preset: "slower", crf: 16 }),
  stitchIntermediates: "lossless",
});

/** The switch's value, or null when it is unset or names no profile. */
export function encodeProfileOverride(env: NodeJS.ProcessEnv = process.env): EncodeProfileId | null {
  const value = env[ENCODE_PROFILE_ENV]?.trim();
  return value === "codec-default" || value === "spark-master" ? value : null;
}

/**
 * Only the DGX Spark can encode at master quality, and only when the switch
 * asks for it. Unmeasured, so NOT a default on any machine yet.
 */
export function encodeProfileFor(
  hardwareProfileId: string | null | undefined,
  override: EncodeProfileId | null = null,
): EncodeProfile {
  return hardwareProfileId === "dgx-spark" && override === "spark-master"
    ? SPARK_MASTER_ENCODE_PROFILE
    : CODEC_DEFAULT_ENCODE_PROFILE;
}

/** This process's profile: its machine, and the switch. Read per call, like `enhanceThreads`. */
export function currentEncodeProfile(): EncodeProfile {
  return encodeProfileFor(currentRuntimePolicy().id, encodeProfileOverride());
}
