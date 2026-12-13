import { isStoryboardCameraMoveId, storyboardCameraMove } from "./storyboard-board-types";

/**
 * WHICH CAMERA MOVES EXIST, AND AT WHICH FRAMING EACH ONE HOLDS.
 *
 * Two different kinds of fact live here and they must not be confused, so they
 * are kept in two registries:
 *
 *   VENDOR DOCUMENTED   what Lightricks says the model was trained to do.
 *                       Not measured by us, and not ours to edit.
 *   RIG MEASURED        what the owner judged on OUR hardware, with the framing
 *                       it ran at. Measured by us, and nowhere in vendor docs.
 *
 * ## Why the vendor half exists
 *
 * The camera vocabulary in this repo was invented sentence by sentence. It works,
 * but "works" was never checked against the model's own documentation, and on
 * 2026-09-17 the owner asked for exactly that check. The prompting guide's
 * Element 5 turns out to name the moves outright, and three of them are moves
 * this product cannot express at all. That is not a quality problem to measure
 * away; it is a missing control, and no amount of rendering would have revealed
 * it because you cannot render a move you cannot ask for.
 *
 * ## Why the measured half exists
 *
 * The vendor documents moves. It documents NO relationship between a move and
 * the shot scale it runs at -- the prompting guide warns about matching detail
 * to shot scale and says nothing about pairing a move with a framing.
 *
 * On this rig that pairing is the whole game. Two owner-judged failures,
 * 2026-09-17, same twelve-shot scene, same being, same seed:
 *
 *   push-in at WIDE          "looks [wrong] a face shows up in the chest as it
 *                             zooms in"
 *   lateral tracking at
 *   MID-THIGH                "start growing legs"
 *
 * Neither move is broken. Both were re-shot at chest framing and judged "i think
 * these three look good now". The move was never the variable; the pairing was.
 *
 * ## The mechanism, so the extrapolation is principled and not convenient
 *
 * A wider frame contains more of a body the still never pinned down, and a
 * moving camera asks the model to re-draw exactly that unbound region every
 * frame. Both failures are the model INVENTING anatomy it was never given -- a
 * face in a chest, legs on a being that has none -- and both happened wide.
 * `docs/MEASURED_REFERENCE.md` records the same direction from the other end:
 * face pixels rise monotonically as framing tightens, and identity is
 * substituted rather than blurred once they fall far enough.
 *
 * So wide is the dangerous direction and it is the only one this file
 * extrapolates in. A move proven at chest is reported proven at chest AND
 * TIGHTER; wider than where it was measured it is unproven, or refuted when a
 * measurement wider than it exists.
 *
 * ## What this file may not do
 *
 * It may not decide anything. The artist owns motion and framing, and a
 * refutation is a sentence beside a control, never a block: a producer who wants
 * a wide push-in is entitled to one and may be right about their own piece. Same
 * shape as `judgeStillIdentityLegibility`, same reason.
 *
 * It may not promote a move on an agent's reading of a thumbnail either. Every
 * measured entry quotes the owner's verdict and names the shot. Most of the
 * vocabulary is absent from the measured registry, which is the honest state:
 * unjudged is not the same as fine.
 */

/**
 * The moves Lightricks names, quoted from the prompting guide's Element 5
 * ("Technical Style Markers"), read 2026-09-17:
 *
 *   "Follows · Tracks · Pans across · Circles around · Tilts upward ·
 *    Pushes in / pulls back · Overhead view · Handheld movement ·
 *    Over-the-shoulder"
 *
 * Two of those nine are not moves at all -- "Overhead view" and
 * "Over-the-shoulder" describe where the camera IS, not what it does. They are
 * marked `kind: "angle"` because our clip lane is image-to-video, where the
 * still fixes the viewpoint: a motion sentence cannot swing the camera around to
 * a profile the start frame does not already show. An angle has to be drawn into
 * the keyframe, which is a different control on a different stage.
 *
 * The guide's two rules about camera text, also quoted:
 *   - "Describing how subjects appear after the movement helps the model
 *      complete the motion accurately."
 *   - Camera movement happens within a continuous take; a multi-shot scene uses
 *     explicit cuts instead.
 */
export interface VendorCameraMove {
  /** The vendor's own word for it. */
  readonly vendorTerm: string;
  /** A move the camera makes, or a viewpoint the keyframe must be drawn at. */
  readonly kind: "move" | "angle";
  /**
   * The board move id that expresses it, or null when no storyboard panel can
   * DRAW it. Null here does NOT mean the producer cannot ask for it -- see
   * `offeredOnPanel`. Conflating the two produced a wrong gap list on
   * 2026-09-17 that had to be retracted, so they are two fields on purpose.
   */
  readonly boardMoveId: string | null;
  /** Whether the guided panel's camera strip offers it as a chip today. */
  readonly offeredOnPanel: boolean;
}

export const VENDOR_CAMERA_MOVES: readonly VendorCameraMove[] = Object.freeze([
  Object.freeze({ vendorTerm: "Follows", kind: "move", boardMoveId: null, offeredOnPanel: false }),
  Object.freeze({ vendorTerm: "Tracks", kind: "move", boardMoveId: "lateral-tracking", offeredOnPanel: true }),
  Object.freeze({ vendorTerm: "Pans across", kind: "move", boardMoveId: null, offeredOnPanel: false }),
  /* Pickable on the panel, undrawable on a board — offered, but not boardable. */
  Object.freeze({ vendorTerm: "Circles around", kind: "move", boardMoveId: null, offeredOnPanel: true }),
  Object.freeze({ vendorTerm: "Tilts upward", kind: "move", boardMoveId: "tilt-up", offeredOnPanel: false }),
  Object.freeze({ vendorTerm: "Pushes in", kind: "move", boardMoveId: "push-in", offeredOnPanel: true }),
  Object.freeze({ vendorTerm: "Pulls back", kind: "move", boardMoveId: "pull-back", offeredOnPanel: true }),
  Object.freeze({ vendorTerm: "Handheld movement", kind: "move", boardMoveId: null, offeredOnPanel: true }),
  Object.freeze({ vendorTerm: "Overhead view", kind: "angle", boardMoveId: null, offeredOnPanel: false }),
  Object.freeze({ vendorTerm: "Over-the-shoulder", kind: "angle", boardMoveId: null, offeredOnPanel: false }),
]);

/**
 * Vendor-named MOVES a producer cannot ask for anywhere.
 *
 * A gap list, not a to-do. It is deliberately NOT "everything without a board
 * id": Orbit, Handheld and Track are pickable chips that no board can draw,
 * which is a different (and lesser) problem than a move that cannot be requested
 * at all.
 */
export function vendorCameraMoveGaps(): readonly string[] {
  return VENDOR_CAMERA_MOVES
    .filter((entry) => entry.kind === "move" && !entry.offeredOnPanel && entry.boardMoveId === null)
    .map((entry) => entry.vendorTerm);
}

/** Vendor-named moves a producer CAN pick but cannot draw on a storyboard. */
export function vendorCameraMovesNotBoardable(): readonly string[] {
  return VENDOR_CAMERA_MOVES
    .filter((entry) => entry.kind === "move" && entry.offeredOnPanel && entry.boardMoveId === null)
    .map((entry) => entry.vendorTerm);
}

/**
 * THE VENDOR'S OWN GUARANTEED-STATIC CAMERA.
 *
 * `LTX-2.5-22b-LoRA-Cinemagraph` is trained on "locked-off, tripod-mounted
 * static cameras to eliminate parallax and camera drift", and its card tells you
 * to OMIT "camera movement", "pan", "zoom" and "parallax" and to say "tripod
 * locked-off static camera, zero camera movement" instead.
 *
 * Recorded here because it is the one instrument that removes camera motion as a
 * variable by training rather than by asking nicely -- which matters directly,
 * since every anatomy failure measured on this rig happened under a moving
 * camera. The adapter is already in this tree; this constant is documentation of
 * WHY a producer would reach for it, not a second way to invoke it.
 */
export const CINEMAGRAPH_LOCKED_OFF = Object.freeze({
  triggerWord: "CINEMAGRAPH_MOTION",
  loraStrengthRange: Object.freeze([0.5, 1.5] as const),
  loraStrengthSweetSpot: Object.freeze([1.0, 1.2] as const),
  promptShape:
    "CINEMAGRAPH_MOTION, tripod locked-off static camera, zero camera movement, only the [element] moves; everything else frozen, seamless natural loop",
  avoidWords: Object.freeze(["camera movement", "pan", "zoom", "parallax"] as const),
  provenance:
    "huggingface.co/Lightricks/LTX-2.5-22b-LoRA-Cinemagraph model card, read 2026-09-17.",
});

/**
 * The framing ladder, TIGHTEST FIRST.
 *
 * Five of these six are the panel's own chips (`FRAMING_PRESETS`). `mid-thigh`
 * is the one tier the panel does not offer and it is in the list anyway, because
 * it is where the tracking failure was measured and rounding it to a neighbour
 * would report a measurement that was never taken.
 */
export const CAMERA_FRAMING_TIERS = Object.freeze([
  "close-up",
  "portrait",
  "medium",
  "mid-thigh",
  "full-body",
  "wide",
] as const);

export type CameraFramingTier = (typeof CAMERA_FRAMING_TIERS)[number];

export function isCameraFramingTier(value: unknown): value is CameraFramingTier {
  return typeof value === "string" && (CAMERA_FRAMING_TIERS as readonly string[]).includes(value);
}

/** How far out along the ladder a tier sits. Larger is wider. */
function tierIndex(tier: CameraFramingTier): number {
  return CAMERA_FRAMING_TIERS.indexOf(tier);
}

/**
 * WHAT KIND OF BEING A VERDICT WAS MEASURED ON.
 *
 * Added 2026-09-17, same day the registry shipped, because the first version
 * silently applied wisp verdicts to every subject and that is wrong in a way
 * that matters:
 *
 *   `lateral-tracking` was refuted at mid-thigh because the take GREW LEGS on a
 *   being that has none. A human has legs. Tracking alongside a walking person
 *   framed from mid-thigh is ordinary cinematography, and refusing it on the
 *   strength of a legless subject would block a correct shot.
 *
 * The failure mode both refutations share is the model INVENTING anatomy for a
 * region the still never pinned down. How much anatomy is unbound depends
 * entirely on what the character is, so a verdict does not travel between kinds
 * of being. `Character` carries no species or kind field, so the honest key is
 * the CAST that was actually in front of the camera.
 */
export interface CameraMoveEvidence {
  /** A board move id, or a key listed in `PANEL_ONLY_MOVE_KEYS`. */
  readonly moveKey: string;
  /** The vendor's term for the same move, so the two registries can be joined. */
  readonly vendorTerm: string;
  /** The character names this was measured on. A verdict governs no one else. */
  readonly measuredOnCast: readonly string[];
  /** Why that cast is not a stand-in for every subject. */
  readonly subjectNote: string;
  /** Owner-approved at this tier. Proven here and tighter; null when never approved. */
  readonly provenAt: CameraFramingTier | null;
  /** Owner-rejected at this tier. Refuted here and wider; null when never rejected. */
  readonly refutedAt: CameraFramingTier | null;
  /** The owner's own words, the shot they were said about, and the date. */
  readonly provenance: string;
}

/**
 * Moves the guided panel offers that the BOARD grammar has no id for.
 *
 * The orbit verdict is kept rather than discarded, because the owner gave it and
 * a verdict is expensive. Inventing a board id to hold it would be worse: that
 * union type is stored in saved panels.
 */
export const PANEL_ONLY_MOVE_KEYS: readonly string[] = Object.freeze(["orbit"]);

/**
 * Every move an owner has actually judged on this rig.
 *
 * Absence is the default and means unjudged. Nothing is added from a render an
 * agent looked at; only from a verdict the owner gave.
 */
export const CAMERA_MOVE_EVIDENCE: Readonly<Record<string, CameraMoveEvidence>> = Object.freeze({
  "push-in": Object.freeze({
    moveKey: "push-in",
    vendorTerm: "Pushes in",
    measuredOnCast: Object.freeze(["Bandwidth-Wisp"]),
    subjectNote:
      "A wisp: a legless being of light with no fixed silhouette below the chest. Far more of its body is unbound than a human's, so an invented-anatomy failure here does not predict one on a human or an object.",
    provenAt: "portrait",
    refutedAt: "wide",
    provenance:
      'Refuted at wide: s02-wide-pushin, 2026-09-17, "looks [wrong] a face shows up in the chest as it zooms in". Proven at chest: r02-chest-pushin, 2026-09-17, "i think these three look good now".',
  }),
  "lateral-tracking": Object.freeze({
    moveKey: "lateral-tracking",
    vendorTerm: "Tracks",
    measuredOnCast: Object.freeze(["Bandwidth-Wisp"]),
    subjectNote:
      "A wisp: a legless being of light with no fixed silhouette below the chest. Far more of its body is unbound than a human's, so an invented-anatomy failure here does not predict one on a human or an object.",
    provenAt: "portrait",
    refutedAt: "mid-thigh",
    provenance:
      'Refuted at mid-thigh: s11-midthigh-track, 2026-09-17, "start growing legs". Proven at chest: r11-chest-track, 2026-09-17, "i think these three look good now".',
  }),
  orbit: Object.freeze({
    moveKey: "orbit",
    vendorTerm: "Circles around",
    measuredOnCast: Object.freeze(["Bandwidth-Wisp"]),
    subjectNote:
      "A wisp: a legless being of light with no fixed silhouette below the chest. Far more of its body is unbound than a human's, so an invented-anatomy failure here does not predict one on a human or an object.",
    provenAt: "portrait",
    refutedAt: null,
    provenance:
      'Proven at chest: r04-chest-arc, 2026-09-17, "i think these three look good now". Never judged wider than chest.',
  }),
  /*
   * WEAKER EVIDENCE THAN THE THREE ABOVE, and recorded as such.
   *
   * The owner approved the whole second camera batch at once -- "all the video
   * look amazing" -- rather than naming this shot. A blanket verdict is still
   * the owner's verdict and is worth far more than silence, but it is not the
   * same as "i think these three look good now" said about three named retakes,
   * and flattening the two would quietly inflate what this registry claims.
   */
  "pull-back": Object.freeze({
    moveKey: "pull-back",
    vendorTerm: "Pulls back",
    measuredOnCast: Object.freeze(["Bandwidth-Wisp"]),
    subjectNote:
      "A wisp: a legless being of light with no fixed silhouette below the chest. Far more of its body is unbound than a human's, so an invented-anatomy failure here does not predict one on a human or an object.",
    provenAt: "portrait",
    refutedAt: null,
    provenance:
      'Proven at chest: c01-pullback, 2026-09-17, "all the video look amazing" — a blanket verdict over the whole camera batch, not a verdict on this shot by name. Never judged wider than chest.',
  }),
});

export type CameraMoveFramingVerdict = "proven" | "unproven" | "refuted";

export interface CameraMoveFramingJudgement {
  readonly verdict: CameraMoveFramingVerdict;
  /** One sentence for a producer, naming the evidence or its absence. */
  readonly note: string;
  /** True when the tier asked about is not the tier that was measured. */
  readonly extrapolated: boolean;
}

/**
 * Is this pairing proven, unproven or measured broken?
 *
 * Refutation wins over proof when both apply, which can only happen if a future
 * entry is authored with `refutedAt` tighter than `provenAt`. That would be a
 * contradiction in the data rather than a real pairing, and reporting the worse
 * of the two is the safe way to surface it.
 */
export function judgeCameraMoveFraming(
  moveKey: string,
  framing: CameraFramingTier,
  /**
   * The character names in the shot. Omit only when the caller genuinely cannot
   * know them; a caller that CAN know must pass them, because a verdict measured
   * on one kind of being says nothing about another.
   */
  cast?: readonly string[],
): CameraMoveFramingJudgement {
  const evidence = CAMERA_MOVE_EVIDENCE[moveKey];
  if (!evidence) {
    return {
      verdict: "unproven",
      extrapolated: false,
      note: "No one has judged this camera move on this rig yet. It may be fine; nothing has looked.",
    };
  }
  if (cast && !cast.some((name) => evidence.measuredOnCast.includes(name))) {
    /*
     * The verdict exists but was measured on somebody else. Refusing a shot on
     * it would block, for example, a track alongside a walking HUMAN at
     * mid-thigh -- ordinary cinematography -- on the strength of a take that
     * grew legs on a being that has none.
     */
    return {
      verdict: "unproven",
      extrapolated: true,
      note: `This move was judged on ${evidence.measuredOnCast.join(", ")}, not on this shot's cast. ${evidence.subjectNote}`,
    };
  }
  if (evidence.refutedAt !== null && tierIndex(framing) >= tierIndex(evidence.refutedAt)) {
    const exact = framing === evidence.refutedAt;
    return {
      verdict: "refuted",
      extrapolated: !exact,
      note: exact
        ? `This pairing was rendered and rejected on this rig. ${evidence.provenance}`
        : `This move was rejected at ${evidence.refutedAt} framing and this is wider, which is the direction that fails. ${evidence.provenance}`,
    };
  }
  if (evidence.provenAt !== null && tierIndex(framing) <= tierIndex(evidence.provenAt)) {
    const exact = framing === evidence.provenAt;
    return {
      verdict: "proven",
      extrapolated: !exact,
      note: exact
        ? `This pairing was rendered and approved on this rig. ${evidence.provenance}`
        : `This move was approved at ${evidence.provenAt} framing and this is tighter, which holds more of the face. ${evidence.provenance}`,
    };
  }
  return {
    verdict: "unproven",
    extrapolated: true,
    note: `This move has been judged, but not at this framing. ${evidence.provenance}`,
  };
}

/** How many moves carry a verdict, for a panel that wants to say "3 judged". */
export function cameraMoveEvidenceCount(): { readonly judged: number; readonly refuted: number } {
  const entries = Object.values(CAMERA_MOVE_EVIDENCE);
  return {
    judged: entries.filter((entry) => entry.provenAt !== null).length,
    refuted: entries.filter((entry) => entry.refutedAt !== null).length,
  };
}

/** Every key is a real board move, or is declared panel-only. Guards typos. */
export function cameraMoveEvidenceKeysAreResolvable(): boolean {
  return Object.keys(CAMERA_MOVE_EVIDENCE).every(
    (key) => isStoryboardCameraMoveId(key) || PANEL_ONLY_MOVE_KEYS.includes(key),
  );
}

/* ------------------------------------------------------------------------- *
 * THE CHIP SENTENCES, OWNED HERE SO TWO SURFACES CANNOT DISAGREE
 *
 * The guided panel offers these as chips and the COMPILER has to recognise the
 * same strings to refuse a measured-broken pairing. When each surface kept its
 * own copy, a one-word edit on the panel would silently un-blocklist a pairing
 * without failing anything. The panel imports these; nobody retypes them.
 *
 * The two moves the board's vocabulary also carries read from it, exactly as the
 * panel did before, so the board and the panel still cannot drift either.
 * ------------------------------------------------------------------------- */

export const CAMERA_MOVE_CHIP_SENTENCES: Readonly<Record<string, string>> = Object.freeze({
  "pull-back": storyboardCameraMove("pull-back").clipPhrase!,
  "push-in": storyboardCameraMove("push-in").clipPhrase!,
  /*
   * `lateral-tracking` carries a measured REFUTATION (mid-thigh and wider) and
   * the panel had no chip for it, so that verdict could never fire: neither a
   * tracking chip nor a mid-thigh framing chip existed, and half the evidence
   * was therefore unenforceable. The sentence is the board's own, so offering it
   * adds no new vocabulary -- it exposes a move the board already had, and lets
   * "Full body + Track" be refused, full-body being wider than the tier that
   * grew legs.
   */
  "lateral-tracking": storyboardCameraMove("lateral-tracking").clipPhrase!,
  orbit: "The camera arcs slowly around the subject, keeping it centred.",
});

export const FRAMING_TIER_CHIP_SENTENCES: Readonly<Record<CameraFramingTier, string>> = Object.freeze({
  "close-up": "Close-up on the subject's face, filling much of the frame.",
  portrait: "Head-and-shoulders portrait framing.",
  medium: "Medium shot from roughly the waist up.",
  /* The panel offers no mid-thigh chip; the tier exists because a failure was measured there. */
  "mid-thigh": "Framed from mid-thigh up, filling most of the frame height.",
  "full-body": "Full-body shot with the subject complete in frame.",
  wide: "Wide shot with the subject small in a large space.",
});

/** The move a camera sentence IS, when it is one of ours. Exact match only. */
export function cameraMoveKeyFromText(text: string): string | null {
  const needle = text.trim();
  return Object.entries(CAMERA_MOVE_CHIP_SENTENCES)
    .find(([, sentence]) => sentence === needle)?.[0] ?? null;
}

/** The tier a framing sentence IS, when it is one of ours. Exact match only. */
export function framingTierFromText(text: string): CameraFramingTier | null {
  const needle = text.trim();
  return (Object.entries(FRAMING_TIER_CHIP_SENTENCES)
    .find(([, sentence]) => sentence === needle)?.[0] as CameraFramingTier | undefined) ?? null;
}

export interface RefutedCameraPairing {
  readonly moveKey: string;
  readonly tier: CameraFramingTier;
  /** Why it is refused, in the owner's own words. */
  readonly note: string;
}

/**
 * THE PAIRING THIS RIG HAS ALREADY WATCHED FAIL.
 *
 * Returns non-null only when BOTH halves are our own chip sentences and the
 * evidence says that pairing was rendered and rejected. Everything else returns
 * null, including a pairing we merely have not tested.
 *
 * ## Why exact matching, and why free text is not caught
 *
 * A producer who writes their own framing or camera sentence gets no refusal.
 * That is a real limit and it is stated rather than papered over: identifying a
 * "wide push-in" inside arbitrary prose would mean guessing, and a block built
 * on a guess refuses shots nobody measured. What this catches is the pairing a
 * producer assembles from the panel's own vocabulary in two clicks -- which is
 * exactly how both shots were lost on 2026-09-17.
 */
export function refutedCameraPairing(
  framingText: string | null | undefined,
  cameraText: string | null | undefined,
  /** The shot's cast. A verdict measured on other beings does not apply. */
  cast?: readonly string[],
): RefutedCameraPairing | null {
  if (!framingText || !cameraText) return null;
  const tier = framingTierFromText(framingText);
  const moveKey = cameraMoveKeyFromText(cameraText);
  if (!tier || !moveKey) return null;
  const judged = judgeCameraMoveFraming(moveKey, tier, cast);
  if (judged.verdict !== "refuted") return null;
  return { moveKey, tier, note: judged.note };
}
