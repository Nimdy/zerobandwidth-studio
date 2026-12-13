import { LAB_PRISM_ARMS, type LabPrismArm } from "@/lib/comfy/ltx25-lab-prism-packages";

/**
 * THE PRISM'S HONESTY LABELS (Visualize v2 #1, 2026-09-27; pure, client-safe).
 *
 * The words every Prism answer and every Prism lane carries, in one place so
 * the derivation route and the Visualize layer say the same thing:
 *
 *  - every lane is a "one-step counterfactual on the real take": at each step
 *    the arm sees the real x, runs once, is recorded, and never feeds back;
 *  - DEAF, MUTE and PROBE change the model: "intervention";
 *  - UNPROMPTED and NEGATIVE change its input, which the distilled model was
 *    never trained to take at cfg 1: "outside the distilled model's cfg-1 use";
 *  - on an i2v take DEAF is deaf to the sound the model is INVENTING and no
 *    song is drawn: that lane never hears one; only an a2v take has a song;
 *  - a picture made from a latent is a "depiction (latent2rgb), not a decode";
 *  - a result from one take is a one-seed result until it holds on a second
 *    (AGENTS §8au).
 *
 * Whether a lane is observational at all is not decided here: that is the
 * lane's recorded parity verdict (lib/lab/prism-parity-verdicts.ts).
 */

export const PRISM_LABELS = Object.freeze({
  oneStep: "one-step counterfactual on the real take",
  intervention: "intervention",
  outsideCfg1: "outside the distilled model's cfg-1 use",
  depiction: "depiction (latent2rgb), not a decode",
  depictionFrameZero: "latent frame 0 holds the take's first frame alone, not eight, so the same fixed map draws it in other colours than the rest (seen on Run 2245e3ae); compare frame 0 with frame 0",
  latentSpace: "the guider's x0 prediction at each step, in the sampler's latent space, before the denoise mask and before any decode",
  words: "no words are in this answer: the text arms' prompt and negative never leave the take and never reach an export",
  map: "per token (latent frame, row, column): ||arm - real|| over the 128 latent channels, divided by the median over tokens of ||real||",
  ruler: "the real guess's own change: into this step ||real_k - real_k-1|| / ||real_k-1||, out of it ||real_k+1 - real_k|| / ||real_k||",
  direction: "cos(arm - real, the real guess's own move): below 0 the arm's guess sits back along the real step, above 0 it runs ahead",
  channelConstant: "the share of the delta that is one constant per latent channel (a global grade): ||per-channel mean|| / ||delta||",
  oneSeed: (seeds: readonly { readonly stage: string; readonly seed: number | null }[]): string =>
    `one take at one seed (${seeds.map((entry) => `${entry.stage} ${entry.seed ?? "unknown"}`).join(", ")}): a one-seed result until it holds on a second (AGENTS §8au)`,
});

export interface PrismArmLabel {
  readonly arm: string;
  readonly kind: LabPrismArm["kind"] | "unknown";
  /** "intervention" or "outside the distilled model's cfg-1 use". */
  readonly tag: string;
  readonly meaning: string;
  readonly oneStep: string;
  /** A text arm runs your words or the negative: its words never reach an export. */
  readonly textArm: boolean;
}

/** The label for one arm on one lane's take. DEAF's meaning depends on whether the lane hears a song. */
export function prismArmLabel(arm: string, lane: "i2v" | "a2v" | "t2v" | "t2v-adapter" | null): PrismArmLabel {
  const known = LAB_PRISM_ARMS.find((candidate) => candidate.arm === arm);
  if (!known) return { arm, kind: "unknown", tag: "unknown arm", meaning: `an arm this build does not know (${arm})`, oneStep: PRISM_LABELS.oneStep, textArm: false };
  const meaning = arm === "deaf"
    ? lane === "a2v"
      ? "deaf to your song: a2v cross-attention off, so the picture cannot hear the song this take was given"
      : "deaf to the sound the model is inventing: a2v cross-attention off; this lane never hears your song"
    : known.meaning;
  return {
    arm,
    kind: known.kind,
    tag: known.kind === "intervention" ? PRISM_LABELS.intervention : PRISM_LABELS.outsideCfg1,
    meaning,
    oneStep: PRISM_LABELS.oneStep,
    textArm: known.kind === "counterfactual-input",
  };
}

/** Whether a song may be drawn under this lane's Prism: only an a2v take was given one. */
export function prismSongLabel(lane: "i2v" | "a2v" | "t2v" | "t2v-adapter" | null): { readonly drawn: boolean; readonly reason: string } {
  return lane === "a2v"
    ? { drawn: true, reason: "an a2v take's song is its fixed input: the song and its measured beats may be drawn under it" }
    : { drawn: false, reason: "no song is drawn: this lane never hears your song; its soundtrack is invented from an empty audio latent" };
}
