import type { ComfyRef, Shot } from "@/lib/projects/types";
import { HELD_FRAMING_PHRASE } from "@/lib/projects/presets";
import {
  PROMPT_TEXT_MAX_LENGTH,
  validatePromptText,
} from "@/lib/projects/prompt-text";

/*
 * Renamed from `ltx-2.3-i2v-guide@1` on 2026-08-19. The profile and compiler were
 * named for a model commit ab87ed5 deleted; nothing about the guide was ever 2.3
 * specific. Free to rename right now and NOT free later: the candidate is
 * sha256-bound and `parseFields` is a fail-closed exact-key parser, so a stored
 * candidate would make this a hashed migration. Measured before renaming — the
 * store holds ZERO promptCandidates and zero of 333 generation_receipt_events
 * mention the guide.
 */
export const LTX_I2V_GUIDE_PROFILE_ID = "ltx-2.5-i2v-guide@1" as const;
export const LTX_I2V_GUIDE_COMPILER_ID = "ltx-2.5-i2v-guide-compiler@1" as const;

export interface GuidedTextField {
  readonly mode: "text";
  readonly text: string;
}

export interface GuidedSourceOwnedField {
  readonly mode: "source-owned";
}

export interface GuidedNotApplicableField {
  readonly mode: "not-applicable";
}

export interface GuidedStaticCameraField {
  readonly mode: "static";
}

export interface GuidedSilentAudioField {
  readonly mode: "silence";
}

export interface LtxI2vGuideV1Fields {
  readonly initialFraming: GuidedTextField | GuidedSourceOwnedField;
  readonly action: GuidedTextField;
  readonly interaction: GuidedTextField | GuidedNotApplicableField;
  readonly performance: GuidedTextField | GuidedNotApplicableField;
  readonly camera: GuidedTextField | GuidedStaticCameraField;
  readonly audio: GuidedTextField | GuidedSilentAudioField | GuidedNotApplicableField;
  readonly atmosphere:
    | GuidedTextField
    | GuidedSourceOwnedField
    | GuidedNotApplicableField;
}

export interface PromptGuideIssue {
  readonly field: keyof LtxI2vGuideV1Fields | "candidate";
  readonly message: string;
}

export type CompileLtxI2vGuideV1Result =
  | {
      readonly ok: true;
      readonly profileId: typeof LTX_I2V_GUIDE_PROFILE_ID;
      readonly compilerId: typeof LTX_I2V_GUIDE_COMPILER_ID;
      readonly fields: LtxI2vGuideV1Fields;
      /** The full joined text. This is what the acceptance proof hashes. */
      readonly exactPrompt: string;
      /** The same text split by destination — see the compiler for the grouping. */
      readonly keyframePrompt: string;
      readonly motionPrompt: string;
    }
  | {
      readonly ok: false;
      readonly profileId: typeof LTX_I2V_GUIDE_PROFILE_ID;
      readonly compilerId: typeof LTX_I2V_GUIDE_COMPILER_ID;
      readonly issues: readonly PromptGuideIssue[];
    };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index]);
}

function textField(value: unknown): GuidedTextField | null {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, ["mode", "text"])
    || candidate.mode !== "text"
    || validatePromptText(candidate.text, "executable") !== null
  ) {
    return null;
  }
  return { mode: "text", text: candidate.text as string };
}

function markerField<T extends string>(value: unknown, mode: T): { readonly mode: T } | null {
  const candidate = record(value);
  return candidate && hasExactKeys(candidate, ["mode"]) && candidate.mode === mode
    ? { mode }
    : null;
}

const GUIDE_FIELD_ORDER = [
  "initialFraming",
  "action",
  "interaction",
  "performance",
  "camera",
  "audio",
  "atmosphere",
] as const satisfies readonly (keyof LtxI2vGuideV1Fields)[];

const GUIDE_FIELD_RECOMMENDATION = {
  initialFraming:
    "Enter only the framing change or preservation the motion needs, or keep “Use source framing” selected.",
  action:
    "Required: describe what moves, its path through the frame or space, and how the action ends. Example: “She crosses frame left to right and stops at the doorway.”",
  interaction:
    "Describe the contact and physical response, or select “Not applicable” instead.",
  performance:
    "Describe a visible physical cue, or select “Not applicable” instead.",
  camera:
    "Describe camera motion relative to the subject, when it happens, and the ending frame, or select “Static camera” instead.",
  audio:
    "Describe ambience, music, or quoted dialogue, or select “Silence” instead.",
  atmosphere:
    "Describe a visible change over time, or select “Use source atmosphere” or “Not applicable” instead.",
} as const satisfies Record<keyof LtxI2vGuideV1Fields, string>;

function invalidFieldIssue(
  field: keyof LtxI2vGuideV1Fields,
  value: unknown,
): PromptGuideIssue {
  const recommendation = GUIDE_FIELD_RECOMMENDATION[field];
  const candidate = record(value);
  if (
    candidate
    && hasExactKeys(candidate, ["mode", "text"])
    && candidate.mode === "text"
  ) {
    if (typeof candidate.text === "string") {
      if (candidate.text.trim().length === 0) {
        return { field, message: recommendation };
      }
      if (candidate.text.length > PROMPT_TEXT_MAX_LENGTH) {
        const excess = candidate.text.length - PROMPT_TEXT_MAX_LENGTH;
        return {
          field,
          message:
            `This exact text is ${candidate.text.length}/${PROMPT_TEXT_MAX_LENGTH} characters. Shorten it by at least ${excess} characters. ${recommendation}`,
        };
      }
      const validation = validatePromptText(candidate.text, "executable");
      if (validation?.includes("unsupported control character")) {
        return {
          field,
          message:
            `Remove the unsupported pasted control character. New lines and tabs are allowed. ${recommendation}`,
        };
      }
      if (validation) return { field, message: `${validation} ${recommendation}` };
    }
  }
  return {
    field,
    message: `This field has an unsupported selection or malformed value. ${recommendation}`,
  };
}

interface ParsedGuideFields {
  readonly fields: LtxI2vGuideV1Fields | null;
  readonly issues: readonly PromptGuideIssue[];
}

function parseFields(value: unknown): ParsedGuideFields {
  const candidate = record(value);
  if (
    !candidate
    || !hasExactKeys(candidate, GUIDE_FIELD_ORDER)
  ) {
    return {
      fields: null,
      issues: [{
        field: "candidate",
        message:
          "Guided authoring state is invalid or from an unsupported profile version. Reset the Guided fields and try again.",
      }],
    };
  }

  const initialFraming = textField(candidate.initialFraming)
    ?? markerField(candidate.initialFraming, "source-owned");
  const action = textField(candidate.action);
  const interaction = textField(candidate.interaction)
    ?? markerField(candidate.interaction, "not-applicable");
  const performance = textField(candidate.performance)
    ?? markerField(candidate.performance, "not-applicable");
  const camera = textField(candidate.camera)
    ?? markerField(candidate.camera, "static");
  const audio = textField(candidate.audio)
    ?? markerField(candidate.audio, "silence")
    ?? markerField(candidate.audio, "not-applicable");
  const atmosphere = textField(candidate.atmosphere)
    ?? markerField(candidate.atmosphere, "source-owned")
    ?? markerField(candidate.atmosphere, "not-applicable");
  const parsedByField = {
    initialFraming,
    action,
    interaction,
    performance,
    camera,
    audio,
    atmosphere,
  };
  const issues = GUIDE_FIELD_ORDER.flatMap((field) => (
    parsedByField[field]
      ? []
      : [invalidFieldIssue(field, candidate[field])]
  ));
  if (
    !initialFraming
    || !action
    || !interaction
    || !performance
    || !camera
    || !audio
    || !atmosphere
  ) {
    return { fields: null, issues };
  }
  return {
    fields: {
      initialFraming,
      action,
      interaction,
      performance,
      camera,
      audio,
      atmosphere,
    },
    issues: [],
  };
}

/**
 * Compile only producer-supplied fields and explicit static/silence choices.
 * Source-owned/not-applicable markers are authoring state and emit no text.
 */
export function compileLtxI2vGuideV1(value: unknown): CompileLtxI2vGuideV1Result {
  const parsed = parseFields(value);
  if (!parsed.fields) {
    return {
      ok: false,
      profileId: LTX_I2V_GUIDE_PROFILE_ID,
      compilerId: LTX_I2V_GUIDE_COMPILER_ID,
      issues: parsed.issues,
    };
  }
  const fields = parsed.fields;

  /*
   * A PAIRING THIS RIG HAS ALREADY WATCHED FAIL DOES NOT COMPILE.
   *
   * Measured 2026-09-17: a push-in at wide framing grew a face inside a chest,
   * and a sideways track at mid-thigh grew legs on a being that has none. Both
   * moves are fine -- both were re-shot at chest framing and approved. The
   * FRAMING was the variable, and the panel offered no way to know that.
   *
   * A warning was the first instinct and it is not enough: the producer who made
   * those two shots would have had to read a tooltip on a chip they had already
   * decided to click. The owner's standing rule is that the product, not the
   * operator, prevents a broken shot, so this refuses to compile instead.
   *
   * It is deliberately narrow. Only our own chip sentences are recognised, so
   * only the pairing a producer assembles from the panel's own vocabulary is
   * refused; hand-written prose is never guessed at. And only a REFUTED pairing
   * is blocked -- an untested one compiles, because untested is not broken.
   *
   * MOVED OUT OF THIS FUNCTION, later the same day. The check lived here for a
   * few hours and was wrong here, because a verdict is only about the being it
   * was measured on: `lateral-tracking` was refuted at mid-thigh for GROWING
   * LEGS on a being that has none, and a human has legs. Enforcing it on text
   * alone refused a track alongside a walking person -- ordinary
   * cinematography -- on evidence that could not apply.
   *
   * This compiler sees only the seven prompt fields. It cannot know who is in
   * the shot, so it cannot be the place that decides this. The check now runs in
   * `issueLtxI2vPromptCandidate`, which loads the Shot and therefore knows its
   * cast. See `refutedCameraPairing`, which now takes that cast.
   */

  /*
   * The seven fields belong to TWO stages, and this compiler used to flatten them
   * into one string.
   *
   * On a sheet lane the acceptance path wrote that single string into
   * `motionPrompt` — so a producer's framing and atmosphere, which describe the
   * START FRAME, went into the CLIP text and the keyframe box stayed empty. The
   * split is by destination, following the vendor's own "Key Elements to Include"
   * grouping (docs.ltx.io/open-source-model/usage-guides/prompting-guide):
   *
   *   keyframe  1. Establish the Shot   -> initialFraming
   *             2. Set the Scene        -> atmosphere
   *   motion    3. Describe the Action  -> action, interaction, performance
   *             5. Camera Movement      -> camera
   *             6. Describe the Audio   -> audio
   *
   * `exactPrompt` remains the full joined text and remains what the acceptance
   * proof hashes, so the sha256 contract is untouched. The two halves are
   * DERIVED beside it, for a caller that knows the shot has two boxes.
   */
  const keyframeParts = [
    fields.initialFraming.mode === "text" ? fields.initialFraming.text : null,
    fields.atmosphere.mode === "text" ? fields.atmosphere.text : null,
  ];
  /*
   * "STATIC CAMERA" EMITS THE SENTENCE MEASURED TO HOLD A FRAMING, NOT A
   * REQUEST FOR STILLNESS.
   *
   * This field used to compile to "The camera remains static." — measured
   * across twenty-two clips (§8r) to hold FIVE TIMES IN TWELVE, drifting 0.43x
   * to 1.62x in both directions. A controlled replication held two in five. So
   * the sentence the artist got when they chose "Static camera" was one that
   * does not deliver static, and it put a camera noun in every guided prompt
   * besides (§8t).
   *
   * `HELD_FRAMING_PHRASE` measured 0.97x on the same rig (§8v). It names a small
   * move and bounds it instead of asking for none, which is the only thing
   * found so far that actually holds a frame. presets.ts made this same call
   * for the control with the same label; the Director's two subject-layer moves
   * followed. This was the last live path still asking.
   *
   * The `camera` field is exactly `GuidedTextField | GuidedStaticCameraField`,
   * so the non-text branch means precisely "the artist chose Static camera" —
   * there is no other mode falling through here.
   *
   * This changes `exactPrompt`, so guided candidates accepted before this go
   * stale and recompile. That is the intended mechanism: the stored instruction
   * is the provenance, and a wording change does not bump the profile version.
   */
  const motionParts = [
    fields.action.text,
    fields.interaction.mode === "text" ? fields.interaction.text : null,
    fields.performance.mode === "text" ? fields.performance.text : null,
    fields.camera.mode === "text" ? fields.camera.text : HELD_FRAMING_PHRASE,
    fields.audio.mode === "text"
      ? fields.audio.text
      : fields.audio.mode === "silence" ? "The shot is silent." : null,
  ];
  const join = (parts: readonly (string | null)[]) =>
    parts.filter((part): part is string => part !== null).join(" ");
  const keyframePrompt = join(keyframeParts);
  const motionPrompt = join(motionParts);
  // Field order is unchanged from the single-string form: framing, action,
  // interaction, performance, camera, audio, atmosphere. Reordering it would move
  // the sha256 for no reason.
  const exactPrompt = join([
    fields.initialFraming.mode === "text" ? fields.initialFraming.text : null,
    fields.action.text,
    fields.interaction.mode === "text" ? fields.interaction.text : null,
    fields.performance.mode === "text" ? fields.performance.text : null,
    fields.camera.mode === "text" ? fields.camera.text : HELD_FRAMING_PHRASE,
    fields.audio.mode === "text"
      ? fields.audio.text
      : fields.audio.mode === "silence" ? "The shot is silent." : null,
    fields.atmosphere.mode === "text" ? fields.atmosphere.text : null,
  ]);
  const candidateError = validatePromptText(exactPrompt, "executable");
  if (candidateError) {
    const message = exactPrompt.length > PROMPT_TEXT_MAX_LENGTH
      ? `The assembled prompt is ${exactPrompt.length}/${PROMPT_TEXT_MAX_LENGTH} characters. Shorten one or more exact-text fields by at least ${exactPrompt.length - PROMPT_TEXT_MAX_LENGTH} characters.`
      : candidateError;
    return {
      ok: false,
      profileId: LTX_I2V_GUIDE_PROFILE_ID,
      compilerId: LTX_I2V_GUIDE_COMPILER_ID,
      issues: [{ field: "candidate", message }],
    };
  }

  return {
    ok: true,
    profileId: LTX_I2V_GUIDE_PROFILE_ID,
    compilerId: LTX_I2V_GUIDE_COMPILER_ID,
    fields,
    exactPrompt,
    keyframePrompt,
    motionPrompt,
  };
}

// DTOs for the later route/UI seam live here so client code never imports a
// server-only hashing or project-store module.
export interface PromptCandidateDiff {
  readonly before: string;
  readonly after: string;
  readonly changed: boolean;
}

export interface LtxI2vPromptCandidate {
  readonly version: 1;
  readonly id: string;
  readonly candidateSha256: string;
  readonly projectId: string;
  readonly shotId: string;
  readonly shotRevision: string;
  readonly profileId: typeof LTX_I2V_GUIDE_PROFILE_ID;
  readonly compilerId: typeof LTX_I2V_GUIDE_COMPILER_ID;
  readonly state: "candidate";
  readonly authorship: "guided";
  readonly sourcePrompt: string;
  readonly sourcePromptSha256: string;
  readonly sourceFields: LtxI2vGuideV1Fields;
  readonly sourceFieldsSha256: string;
  readonly keyframe: {
    readonly ref: ComfyRef;
    readonly sha256: string;
    readonly byteLength: number;
  };
  readonly exactPrompt: string;
  readonly exactPromptSha256: string;
  /*
   * The same text, split by which STAGE it describes.
   *
   * A Shot has two prompt boxes on a sheet lane — `prompt` is the keyframe and
   * `motionPrompt` is the clip — and acceptance used to write the whole joined
   * string into whichever one the lane selected. On a sheet lane that meant the
   * producer's framing and atmosphere landed in the CLIP text while the keyframe
   * box stayed empty.
   *
   * `exactPrompt` above is still the hashed artifact and still what the
   * acceptance proof compares. These two are what gets STORED.
   */
  readonly keyframePrompt: string;
  readonly motionPrompt: string;
  readonly diff: PromptCandidateDiff;
  readonly issuedAt: string;
}

export interface IssueLtxI2vPromptCandidateInput {
  readonly fields: LtxI2vGuideV1Fields;
}

/** Fail-closed parser for the candidate-issue command. Unknown keys are errors. */
export function parseIssueLtxI2vPromptCandidateInput(
  value: unknown,
): IssueLtxI2vPromptCandidateInput | null {
  const candidate = record(value);
  if (!candidate || !hasExactKeys(candidate, ["fields"])) return null;
  const compilation = compileLtxI2vGuideV1(candidate.fields);
  return compilation.ok ? { fields: compilation.fields } : null;
}

/** The shape complaint, for a body that is not even a request. */
export const ISSUE_CANDIDATE_MALFORMED =
  "Guided Prompt Candidate fields are malformed or contain unknown keys.";

/**
 * WHY A PREVIEW WAS REFUSED, in words the producer can act on.
 *
 * `parseIssueLtxI2vPromptCandidateInput` collapses two very different failures
 * into one `null`: a body that is not shaped like a request, and a body that is
 * PERFECTLY well-formed but does not compile. The route reported both as
 * "malformed or contain unknown keys", so every compiler issue reached the
 * producer as a complaint about their JSON.
 *
 * That was survivable while the compiler only rejected genuinely broken fields.
 * It stopped being survivable on 2026-09-17, when the compiler began refusing a
 * camera move paired with a framing this rig measured as broken: the one thing
 * that refusal has to do is explain itself, and instead it sent a producer
 * hunting for a typo. Caught by probing the deployed route rather than by a
 * test, which is exactly the gap a green suite cannot see.
 *
 * Returns null when the input is fine, so a caller can use it as a guard.
 */
export function issueLtxI2vPromptCandidateRefusal(value: unknown): {
  readonly error: string;
  readonly issues: readonly PromptGuideIssue[];
} | null {
  const candidate = record(value);
  if (!candidate || !hasExactKeys(candidate, ["fields"])) {
    return { error: ISSUE_CANDIDATE_MALFORMED, issues: [] };
  }
  const compilation = compileLtxI2vGuideV1(candidate.fields);
  if (compilation.ok) return null;
  const error = compilation.issues.map((issue) => issue.message).join(" ").trim();
  return {
    error: error.length > 0 ? error : ISSUE_CANDIDATE_MALFORMED,
    issues: compilation.issues,
  };
}

export type IssueLtxI2vPromptCandidateResult =
  | { readonly outcome: "issued"; readonly candidate: LtxI2vPromptCandidate }
  | {
      readonly outcome: "invalid" | "missing" | "stale";
      readonly candidate: null;
      readonly reason: string;
    };

export function issuePromptCandidateHttpStatus(
  outcome: IssueLtxI2vPromptCandidateResult["outcome"],
): 201 | 400 | 404 | 409 {
  switch (outcome) {
    case "issued":
      return 201;
    case "invalid":
      return 400;
    case "missing":
      return 404;
    case "stale":
      return 409;
  }
}

export interface VisibleLtxI2vPromptCandidateSource {
  readonly prompt: string;
  readonly fields: LtxI2vGuideV1Fields;
  readonly keyframe: ComfyRef | null;
}

/**
 * Browser-side freshness projection for the preview gate. This is UX state,
 * never acceptance authority: the server still re-hashes every proof input.
 */
export function promptCandidateMatchesVisibleSource(
  candidate: LtxI2vPromptCandidate,
  source: VisibleLtxI2vPromptCandidateSource,
): boolean {
  const compilation = compileLtxI2vGuideV1(source.fields);
  if (!compilation.ok || !source.keyframe) return false;
  return source.prompt === candidate.sourcePrompt
    && JSON.stringify(compilation.fields) === JSON.stringify(candidate.sourceFields)
    && source.keyframe.filename === candidate.keyframe.ref.filename
    && source.keyframe.subfolder === candidate.keyframe.ref.subfolder
    && source.keyframe.type === candidate.keyframe.ref.type;
}

export interface AcceptPromptCandidateInput {
  readonly candidateId: string;
  readonly candidateSha256: string;
  readonly exactPromptSha256: string;
  readonly sourcePromptSha256: string;
  readonly sourceFieldsSha256: string;
  readonly keyframeSha256: string;
  readonly shotRevision: string;
}

const SHA256 = /^[a-f0-9]{64}$/;

/** Fail-closed parser for the later route body. Unknown keys are not ignored. */
export function parseAcceptPromptCandidateInput(
  value: unknown,
): AcceptPromptCandidateInput | null {
  const candidate = record(value);
  const keys = [
    "candidateId",
    "candidateSha256",
    "exactPromptSha256",
    "sourcePromptSha256",
    "sourceFieldsSha256",
    "keyframeSha256",
    "shotRevision",
  ] as const;
  if (
    !candidate
    || !hasExactKeys(candidate, keys)
    || typeof candidate.candidateId !== "string"
    || candidate.candidateId.trim().length === 0
    || typeof candidate.shotRevision !== "string"
    || candidate.shotRevision.length === 0
    || ![
      candidate.candidateSha256,
      candidate.exactPromptSha256,
      candidate.sourcePromptSha256,
      candidate.sourceFieldsSha256,
      candidate.keyframeSha256,
    ].every((part) => typeof part === "string" && SHA256.test(part))
  ) {
    return null;
  }
  return {
    candidateId: candidate.candidateId,
    candidateSha256: candidate.candidateSha256 as string,
    exactPromptSha256: candidate.exactPromptSha256 as string,
    sourcePromptSha256: candidate.sourcePromptSha256 as string,
    sourceFieldsSha256: candidate.sourceFieldsSha256 as string,
    keyframeSha256: candidate.keyframeSha256 as string,
    shotRevision: candidate.shotRevision,
  };
}

export type PromptAuthorshipProvenance =
  | { readonly authorship: "exact"; readonly state: "exact" }
  | {
      readonly authorship: "guided";
      readonly state: "accepted-unmodified" | "modified-after-guidance";
      readonly candidateId: string;
      readonly candidateSha256: string;
      readonly acceptedPromptSha256: string;
      readonly acceptedAt: string;
      readonly profileId: typeof LTX_I2V_GUIDE_PROFILE_ID;
      readonly compilerId: typeof LTX_I2V_GUIDE_COMPILER_ID;
    };

/** Project the visible state without rewriting or normalizing current text. */
export function projectPromptAuthorship(
  shot: Pick<Shot, "prompt" | "promptAuthorship">,
  candidate: LtxI2vPromptCandidate | null,
): PromptAuthorshipProvenance | null {
  const accepted = shot.promptAuthorship;
  if (accepted === undefined || accepted === null) {
    return { authorship: "exact", state: "exact" };
  }
  const pointer = record(accepted);
  const acceptedAt = pointer?.acceptedAt;
  const acceptedAtMillis = typeof acceptedAt === "string" ? Date.parse(acceptedAt) : Number.NaN;
  if (
    !candidate
    || !pointer
    || !hasExactKeys(pointer, [
      "version",
      "authorship",
      "candidateId",
      "candidateSha256",
      "acceptedPromptSha256",
      "acceptedAt",
    ])
    || pointer.version !== 1
    || pointer.authorship !== "guided"
    || pointer.candidateId !== candidate.id
    || pointer.candidateSha256 !== candidate.candidateSha256
    || pointer.acceptedPromptSha256 !== candidate.exactPromptSha256
    || !SHA256.test(pointer.candidateSha256 as string)
    || !SHA256.test(pointer.acceptedPromptSha256 as string)
    || !Number.isFinite(acceptedAtMillis)
    || new Date(acceptedAtMillis).toISOString() !== acceptedAt
  ) {
    return null;
  }
  return {
    authorship: "guided",
    state: shot.prompt === candidate.exactPrompt
      ? "accepted-unmodified"
      : "modified-after-guidance",
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    acceptedPromptSha256: pointer.acceptedPromptSha256 as string,
    acceptedAt,
    profileId: candidate.profileId,
    compilerId: candidate.compilerId,
  };
}

export type AcceptPromptCandidateResult =
  | {
      readonly outcome: "accepted" | "already-accepted";
      readonly shot: Shot;
      readonly provenance: Extract<PromptAuthorshipProvenance, { authorship: "guided" }>;
    }
  | {
      readonly outcome: "invalid" | "missing" | "stale" | "busy";
      readonly shot: Shot | null;
      readonly provenance: null;
      readonly reason: string;
    };

export function acceptPromptCandidateHttpStatus(
  outcome: AcceptPromptCandidateResult["outcome"],
): 200 | 400 | 404 | 409 {
  switch (outcome) {
    case "accepted":
    case "already-accepted":
      return 200;
    case "invalid":
      return 400;
    case "missing":
      return 404;
    case "stale":
    case "busy":
      return 409;
  }
}

export function promptCandidateAcceptanceInput(
  candidate: LtxI2vPromptCandidate,
): AcceptPromptCandidateInput {
  return {
    candidateId: candidate.id,
    candidateSha256: candidate.candidateSha256,
    exactPromptSha256: candidate.exactPromptSha256,
    sourcePromptSha256: candidate.sourcePromptSha256,
    sourceFieldsSha256: candidate.sourceFieldsSha256,
    keyframeSha256: candidate.keyframe.sha256,
    shotRevision: candidate.shotRevision,
  };
}
