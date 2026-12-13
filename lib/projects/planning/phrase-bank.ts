/**
 * THE PHRASE BANK (ARTIST_DIRECTOR_DESIGN §7.3): Model Law, stated as "this
 * wording lands for this intent".
 *
 * The composer never writes a framing, a head turn, a placement or a gaze in
 * its own words. It picks one of these, and every wording carries what is
 * known about it:
 *
 *   `lands`       measured (a MEASURED_REFERENCE section, or a controlled run);
 *   `observed`    used on the owner's approved board `decdcc9d` and seen to work
 *                 when its sketches were opened -- one board, one engine, and
 *                 confounded, because each revision changed several words at
 *                 once (R14). Recorded as "decdcc9d rev2/rev3, confounded";
 *   `hypothesis`  written but never seen to work (H21, H10);
 *   `fails`       seen NOT to work on the approved board. Never composed.
 *
 * WHO MAY EMIT WHAT (the first slice's policy). Director mode composes only
 * `lands` and `observed`; an artist who asks for a hypothesis gets it; nobody
 * gets a `fails` wording, and a frame kind with no emittable wording is not
 * offered (P17). The `fails` wordings stay in the bank for two reasons: so the
 * next person does not re-derive them, and so typed text that uses one can be
 * found (`phraseBankFailingIn`, read by the board check P17).
 *
 * ONE FIX MUST NOT BECOME ONE COMPOSITION (Q2). Revision 3 fixed three frontal
 * panels with one phrasing and all three came back as the same picture (08,
 * 22, 48 on `lead_rev3.jpg`). So a slot with several emittable wordings picks
 * among them by the RUN SEED and the panel's own key, deterministically: the
 * same run composes the same text, and a second run on the same song does not.
 *
 * Every panel number below is the approved board's 0-based index, as the
 * recipe (`panels5.py`) and the design number them. The images named are the
 * contact sheets opened on 2026-09-24: `lead_sheet2.jpg` (the board after
 * revision 2), `vf_rev1_vs_rev2.png` (revision 1 against 2, full size) and
 * `lead_rev3.jpg` (revision 3's 08, 22, 48).
 *
 * Pure and client-importable: the board checks read it in the browser too.
 */

export type PhraseStatus = "lands" | "observed" | "hypothesis" | "fails";

export type PhraseSlot =
  | "fill" | "profile" | "three-quarter" | "from-behind" | "placement" | "gaze" | "size" | "silhouette" | "overhead";

/**
 * How a wording sits in the composed sentence:
 *   `sentence`   a whole sentence of its own;
 *   `opener`     leads the panel's own words ("A wide shot of" + "the forecourt ...");
 *   `predicate`  follows "The man is ..." ("at the left third of the frame");
 *   `absolute`   follows a comma ("his eyes on the pumps");
 *   `shot-size`  composes nothing into the words: the panel's `shotSize` carries it,
 *                through the existing `STORYBOARD_SHOT_SIZES` clause;
 *   `default`    composes nothing because the model's default already is it.
 */
export type PhraseForm = "sentence" | "opener" | "predicate" | "absolute" | "shot-size" | "default";

export interface PhraseWording {
  readonly id: string;
  readonly slot: PhraseSlot;
  /** The intents it answers: a side, a viewpoint, a distance or a size. */
  readonly variants: readonly string[];
  readonly form: PhraseForm;
  /**
   * `{subject}`/`{Subject}` a fill or overhead subject; `{side}` left/right;
   * `{viewpoint}` above/below; `{poss}`/`{Poss}` the pronoun's possessive;
   * `{target}` an in-frame gaze target; `{Ref}` "The man".
   */
  readonly template: string;
  readonly status: PhraseStatus;
  readonly measuredRef: string;
  /** Literal phrases that identify this wording in typed text, for P17. `fails` wordings only. */
  readonly detect?: readonly string[];
}

const SIDES = ["left", "right"] as const;

export const PHRASE_BANK: readonly PhraseWording[] = Object.freeze([
  /* ------------------------------------------------------------------ size */
  {
    id: "size.shot-size-clause",
    slot: "size",
    variants: ["wide", "medium", "close", "detail"],
    form: "shot-size",
    template: "",
    status: "lands",
    measuredRef: "MEASURED_REFERENCE §8u; design §7.3 (6/6 on klein): the existing STORYBOARD_SHOT_SIZES clause, composed from panel.shotSize by the sketch composer",
  },
  {
    id: "size.open.extreme-wide",
    slot: "size",
    variants: ["open:extreme-wide"],
    form: "opener",
    template: "An extreme wide shot of",
    status: "observed",
    measuredRef: "decdcc9d 01, 12 and 31 opened 'An extreme wide shot ...' and came back extreme wide (lead_sheet2); the '... of' continuation is this bank's; confounded",
  },
  {
    id: "size.open.wide",
    slot: "size",
    variants: ["open:wide"],
    form: "opener",
    template: "A wide shot of",
    status: "observed",
    measuredRef: "decdcc9d 07, 26 and 36 'A wide shot of ...' came back wide (lead_sheet2); confounded",
  },
  {
    id: "size.open.medium",
    slot: "size",
    variants: ["open:medium"],
    form: "opener",
    template: "A medium shot of",
    status: "observed",
    measuredRef: "decdcc9d 10 and 27 'A medium shot of ...' came back at middle distance (lead_sheet2); confounded",
  },
  {
    id: "size.open.distant-view",
    slot: "size",
    variants: ["open:extreme-wide", "open:wide"],
    form: "opener",
    template: "A distant view of",
    status: "hypothesis",
    measuredRef: "never drawn",
  },
  /* ------------------------------------------------------------------ fill */
  {
    id: "fill.edge-to-edge.vertical",
    slot: "fill",
    variants: ["above", "below"],
    form: "sentence",
    template: "{Subject} fills the entire frame from edge to edge, seen from directly {viewpoint} at very close range.",
    status: "fails",
    measuredRef: "decdcc9d rev2 06 (a puddle, from directly above) and 21 (tubes, from directly below) came back wide (vf_rev1_vs_rev2, lead_sheet2); H10",
    detect: ["seen from directly above at very close range", "seen from directly below at very close range"],
  },
  {
    id: "fill.edge-to-edge.level",
    slot: "fill",
    variants: ["level"],
    form: "sentence",
    template: "{Subject} fills the entire frame from edge to edge at very close range.",
    status: "hypothesis",
    measuredRef: "decdcc9d rev2 30 (a curtain) came back as the whole doorway at middle distance (lead_sheet2); H10",
  },
  {
    id: "fill.edge-to-edge.side",
    slot: "fill",
    variants: ["side"],
    form: "sentence",
    template: "{Subject} fills the entire frame from edge to edge, seen from the side at very close range.",
    status: "hypothesis",
    measuredRef: "never drawn; H10",
  },
  /* --------------------------------------------------------------- profile */
  {
    id: "profile.face-turned",
    slot: "profile",
    variants: [...SIDES],
    form: "absolute",
    template: "{poss} face in profile turned toward the {side} edge of the frame",
    status: "observed",
    measuredRef: "decdcc9d rev2/rev3, confounded: rev3 08 and 48 held the named side (lead_rev3.jpg); placement changed in the same revision (R14, H21)",
  },
  {
    id: "profile.facing-edge",
    slot: "profile",
    variants: [...SIDES],
    form: "predicate",
    template: "in profile facing the {side} edge of the frame",
    status: "observed",
    measuredRef: "decdcc9d rev2/rev3, confounded: rev2 35 came back in profile facing the named edge (lead_sheet2); H21",
  },
  /* --------------------------------------------------------- three-quarter */
  {
    id: "three-quarter.facing",
    slot: "three-quarter",
    variants: [...SIDES],
    form: "predicate",
    template: "in three-quarter view facing the {side} of the frame",
    status: "observed",
    measuredRef: "decdcc9d rev2/rev3, confounded: rev2 15 and 40 turned toward the named side, opened at full size (vf_rev1_vs_rev2); the gaze changed in the same revision (H21)",
  },
  {
    id: "three-quarter.turned-toward",
    slot: "three-quarter",
    variants: [...SIDES],
    form: "predicate",
    template: "turned in three-quarter view toward the {side}",
    status: "hypothesis",
    measuredRef: "decdcc9d rev2 11 used it; not opened at full size; H21",
  },
  /* ----------------------------------------------------------- from behind */
  {
    id: "from-behind.seen",
    slot: "from-behind",
    variants: ["*"],
    form: "predicate",
    template: "seen from behind",
    status: "observed",
    measuredRef: "decdcc9d rev2/rev3, confounded: rev2 42 came back from behind (lead_sheet2); its ring of light is W5's defect, not this wording's; H21",
  },
  /* ------------------------------------------------------------- placement */
  {
    id: "placement.third",
    slot: "placement",
    variants: [...SIDES],
    form: "predicate",
    template: "at the {side} third of the frame",
    status: "observed",
    measuredRef: "decdcc9d rev2/rev3, confounded: rev3 08 and 48 (left) and 22 (right) sat on the named third (lead_rev3.jpg); H21",
  },
  {
    id: "placement.edge",
    slot: "placement",
    variants: [...SIDES],
    form: "predicate",
    template: "near the {side} edge of the frame",
    status: "hypothesis",
    measuredRef: "never drawn; H21",
  },
  {
    id: "placement.lower",
    slot: "placement",
    variants: [...SIDES],
    form: "predicate",
    template: "in the lower {side} of the frame",
    status: "hypothesis",
    measuredRef: "never drawn; H21",
  },
  {
    id: "placement.centre-default",
    slot: "placement",
    variants: ["centre"],
    form: "default",
    template: "",
    status: "observed",
    measuredRef: "decdcc9d rev1 08, 22 and 48 asked for no placement and came back centred (design §1.3, I2's known answers): centre is the default",
  },
  /* ------------------------------------------------------------------ gaze */
  {
    id: "gaze.eyes-on",
    slot: "gaze",
    variants: ["*"],
    form: "absolute",
    template: "{poss} eyes on {target}",
    status: "observed",
    measuredRef: "decdcc9d rev2/rev3, confounded: rev2 40 'his eyes on the far horizon' looked where named (vf_rev1_vs_rev2, full size); H21",
  },
  {
    id: "gaze.eyes-resting-on",
    slot: "gaze",
    variants: ["*"],
    form: "absolute",
    template: "{poss} eyes resting on {target}",
    status: "observed",
    measuredRef: "decdcc9d rev2/rev3, confounded: rev2 28 looked at the light in frame (lead_sheet2); H21",
  },
  {
    id: "gaze.looking-at",
    slot: "gaze",
    variants: ["*"],
    form: "predicate",
    template: "looking at {target}",
    status: "hypothesis",
    measuredRef: "never drawn; H21",
  },
  /* ------------------------------------------------------------ silhouette */
  {
    id: "silhouette.small-far",
    slot: "silhouette",
    variants: ["*"],
    form: "sentence",
    template: "{Ref} is a small dark silhouette far away, about one fifth of the frame's height.",
    status: "fails",
    measuredRef: "decdcc9d 02 came back a lit standing figure at full height (lead_sheet2); MEASURED_REFERENCE §8ac; H10",
    detect: ["small dark silhouette", "about one fifth of the frame's height"],
  },
  {
    id: "silhouette.backlit",
    slot: "silhouette",
    variants: ["*"],
    form: "absolute",
    template: "{poss} body a dark silhouette with no inner detail against the bright light behind",
    status: "observed",
    measuredRef: "decdcc9d rev2/rev3, confounded: rev2 29 came back a dark silhouette in the doorway (lead_sheet2); a writer's phrasing, not composed from a Shot Spec field",
  },
  {
    id: "silhouette.from-behind",
    slot: "silhouette",
    variants: ["*"],
    form: "predicate",
    template: "seen from behind as a dark silhouette",
    status: "hypothesis",
    measuredRef: "design §7.3 'only from behind'; never drawn; H10",
  },
  /* -------------------------------------------------------------- overhead */
  {
    id: "overhead.directly",
    slot: "overhead",
    variants: ["*"],
    form: "sentence",
    template: "Seen from directly overhead, looking straight down at {subject}.",
    status: "fails",
    measuredRef: "decdcc9d rev2 14 and 47 came back as high-angle views, not overhead (lead_sheet2); design §7.3; H10",
    detect: ["seen from directly overhead"],
  },
  {
    id: "overhead.birds-eye",
    slot: "overhead",
    variants: ["*"],
    form: "sentence",
    template: "A bird's-eye view straight down onto {subject}.",
    status: "fails",
    measuredRef: "decdcc9d 37 came back as a view across the water, not down onto it (lead_sheet2); design §7.3; H10",
    detect: ["bird's-eye view straight down", "straight down onto"],
  },
]);

export type PhraseMode = "director" | "artist";

/** Which statuses each mode may compose. `fails` is in neither. */
export const PHRASE_STATUSES_EMITTED: Readonly<Record<PhraseMode, ReadonlySet<PhraseStatus>>> = Object.freeze({
  director: new Set<PhraseStatus>(["lands", "observed"]),
  artist: new Set<PhraseStatus>(["lands", "observed", "hypothesis"]),
});

/** The wordings a mode may compose for one slot and intent, in bank order. */
export function emittableWordings(
  slot: PhraseSlot,
  variant: string,
  mode: PhraseMode,
  forms?: readonly PhraseForm[],
): PhraseWording[] {
  const allowed = PHRASE_STATUSES_EMITTED[mode];
  return PHRASE_BANK.filter((wording) =>
    wording.slot === slot
    && (wording.variants.includes(variant) || wording.variants.includes("*"))
    && allowed.has(wording.status)
    && (!forms || forms.includes(wording.form)));
}

/** Every wording for one slot and intent, whatever its status: what an explanation of a refusal cites. */
export function wordingsFor(slot: PhraseSlot, variant: string): PhraseWording[] {
  return PHRASE_BANK.filter((wording) => wording.slot === slot && (wording.variants.includes(variant) || wording.variants.includes("*")));
}

/*
 * FNV-1a, 32-bit, then murmur3's finaliser: a pure, stable choice, used for
 * spread and never for identity. The finaliser is not decoration. FNV-1a's low
 * bit is the parity of the input's characters, so without it every two-way
 * choice keyed off the same seed came out the SAME way -- the head and the gaze
 * of a panel always picked their first wordings together, or their second,
 * and half the combinations could never be composed (caught by the composer
 * tests, which search for every pair).
 */
function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash ^= hash >>> 16;
  return hash >>> 0;
}

/** A deterministic whole number from a run seed and a key, for any choice a run must repeat. */
export function phraseBankSeeded(runSeed: number, key: string, range: number): number {
  if (!Number.isFinite(range) || range <= 0) return 0;
  return fnv1a(`${Math.trunc(runSeed)}|${key}`) % Math.trunc(range);
}

/**
 * THE RUN SEED CHOOSES. Among the wordings a mode may compose for this slot
 * and intent, one is picked by the run seed and the panel's key, so the same
 * run repeats itself and another run does not repeat it. Null when none may
 * be composed, which the composer turns into a refusal naming the slot.
 */
export function choosePhrase(
  slot: PhraseSlot,
  variant: string,
  options: { readonly mode: PhraseMode; readonly runSeed: number; readonly key: string; readonly forms?: readonly PhraseForm[] },
): PhraseWording | null {
  const candidates = emittableWordings(slot, variant, options.mode, options.forms);
  if (candidates.length === 0) return null;
  return candidates[phraseBankSeeded(options.runSeed, `${options.key}|${slot}|${variant}`, candidates.length)];
}

/**
 * Fill a template. Refuses (returns null) when a placeholder is left without a
 * value, so a wording can never reach a prompt with "{target}" in it.
 */
export function fillPhrase(template: string, values: Readonly<Record<string, string>>): string | null {
  let missing = false;
  const out = template.replace(/\{([A-Za-z]+)\}/g, (_match, key: string) => {
    const value = values[key];
    if (typeof value !== "string" || value.length === 0) {
      missing = true;
      return "";
    }
    return value;
  });
  return missing ? null : out;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * P17's reader: every `fails` wording whose phrasing appears in typed text,
 * with the words that matched. Whole words, case-insensitive.
 */
export function phraseBankFailingIn(text: string): { readonly wording: PhraseWording; readonly match: string }[] {
  const out: { wording: PhraseWording; match: string }[] = [];
  for (const wording of PHRASE_BANK) {
    if (wording.status !== "fails") continue;
    for (const phrase of wording.detect ?? []) {
      const found = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}])`, "iu").exec(text);
      if (found) {
        out.push({ wording, match: found[0] });
        break;
      }
    }
  }
  return out;
}
