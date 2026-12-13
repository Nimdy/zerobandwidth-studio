import type { DesignStyleV1 } from "./director-types";
import { contentWords } from "./leak-check";
import type { LookV1, PitchV1 } from "./look-types";
import {
  countLawFindings,
  eventRuleFindings,
  handActionIn,
  microMotionIn,
  ringsInAirIn,
  timingWordsIn,
  voiceFormFindings,
  worldMaterialStems,
  type PlanningFinding,
} from "./planning-findings";

/**
 * WHAT THE DIRECTOR IS ASKED FOR, SO ITS FILMS HAVE SOMETHING GOING ON (the
 * wow lab's verdict, 2026-09-25; the lab file's `directorChanges`).
 *
 * The owner judged the Director's films "lack luster" and then, of a clean
 * in-place transformation, "still boring ... EDM sound waves coming from the
 * clay, breaking through ... not artistic enough ... I want WOW, a lot going
 * on". A hand-made 39 s reel on the Spark proved what WOW looks like on this
 * rig (MEASURED_REFERENCE §8bw): klein edits of an opening still used as
 * bridge landings, each ONE change -- light breaking out of clay, flat shock
 * rings on the floor, shards flying and rushing back. The lab traced what kept
 * the Director from asking for any of it: a single restrained example, a light
 * law that counted one source in every frame, a lyric's "not a cage" turned
 * into a picture ban, allowed actions that were all hands on the work, and no
 * field anywhere for what the music DOES to the picture.
 *
 * These are the checks on what the look and the style lock now carry. Pure:
 * the stage modules hand them the song, the notes and the artist's words.
 */

/* ----------------------------------------------------- what the music does -- */

/** What the look's spectacle checks read of the song, the notes and the artist's words. */
export interface LookSpectacleMaterial {
  readonly song: { readonly sections: readonly { readonly index: number; readonly energyRank: number; readonly layers: readonly string[] }[] };
  readonly notes: { readonly voiceRoles: readonly { readonly voice: string }[] };
  /** The artist's own words (treatment, brief): a count law they wrote is theirs to keep. */
  readonly artistTexts?: readonly string[];
}

const SET_PIECES = { min: 3, max: 5 } as const;

/* "the cello", "Cello", "a cello " are one voice. */
function voiceKey(text: string): string {
  return text.trim().toLowerCase().replace(/^(?:the|a|an)\s+/, "").replace(/\s+/g, " ");
}

/** The sections at the song's two highest energy ranks (rank 1 is the most energetic). */
export function topEnergySections(song: LookSpectacleMaterial["song"]): number[] {
  const ranks = [...new Set(song.sections.map((section) => section.energyRank).filter((rank) => Number.isFinite(rank)))].sort((a, b) => a - b).slice(0, 2);
  return song.sections.filter((section) => ranks.includes(section.energyRank)).map((section) => section.index);
}

const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=\S)/).map((part) => part.trim()).filter(Boolean);

/** What a pitch says its world is made of and built around: what a voice's form must be made of. */
export function pitchMaterialStems(pitch: Pick<PitchV1, "worldSentence" | "anchors">): ReadonlySet<string> {
  return worldMaterialStems([pitch.worldSentence, ...pitch.anchors]);
}

/**
 * THE PICTURE MUST BE AS EVENTFUL AS THE MUSIC. Nothing asked a pitch what
 * the music does to the picture, or where its peaks are; its only music field
 * was a voice that "spins in time with the kick", a prop that sits there with
 * a timing the model cannot follow (§8bi, §8br). Every pitch now carries, and
 * is held to:
 *
 *   - three to five SET PIECES, each ONE change (one sentence, "<thing> is
 *     now <state>") to a thing in one of its places, every section at the
 *     song's top two energy ranks hosting one, and the change held to the
 *     event rules (`eventRuleFindings`: it says "now", it adds rather than
 *     removes, no camera, no body, no relation);
 *   - PLACE SCALES: at least one vast place and at least two scales;
 *   - LAYERS VISIBLE: each measured layer and each voice as a visible thing,
 *     never a timing;
 *   - an ESCALATION of scale, colour and cut rate;
 *   - no count law in its visual law or its colour arc ("one warm source in
 *     every frame"), unless the artist wrote one;
 *   - a voice drawn as a form only in the world's own material.
 *
 * Each structural finding is asked again ONCE and then recorded for the
 * artist, as the divergence checks are; a timing word is a word slip, retaken
 * as the others are.
 */
export function lookSpectacleFindings(look: LookV1, material: LookSpectacleMaterial): PlanningFinding[] {
  const findings: PlanningFinding[] = [];
  const once = (path: string, code: string, message: string, match?: string) => findings.push({
    code, severity: "gate", retake: "once", path, message, ...(match ? { match } : {}),
    measuredRef: "the wow lab 2026-09-25: the owner's 'lack luster' and 'I want WOW'; MEASURED_REFERENCE §8bw",
  });
  const sectionIndexes = new Set(material.song.sections.map((section) => section.index));
  const peaks = topEnergySections(material.song);
  const layers = [...new Set(material.song.sections.flatMap((section) => section.layers))];
  const voices = material.notes.voiceRoles.map((row) => row.voice.trim()).filter(Boolean);
  const voiceNames = new Set(voices.map(voiceKey));
  look.pitches.forEach((pitch, p) => {
    const at = `pitches[${p}]`;
    const pieces = pitch.setPieces ?? [];
    if (pieces.length < SET_PIECES.min || pieces.length > SET_PIECES.max) {
      once(`${at}.setPieces`, "SETPIECE-COUNT", `Pitch ${pitch.letter} has ${pieces.length} set piece${pieces.length === 1 ? "" : "s"}; a pitch carries ${SET_PIECES.min} to ${SET_PIECES.max}, each an opening picture and ONE change to it, placed where the music peaks. The picture must be as eventful as the music.`);
    }
    pieces.forEach((piece, i) => {
      if (!sectionIndexes.has(piece.sectionIndex)) {
        once(`${at}.setPieces[${i}].sectionIndex`, "SETPIECE-SECTION", `Pitch ${pitch.letter}'s set piece "${piece.name}" is in section ${piece.sectionIndex}, which this song does not have.`);
      }
      const said = sentences(piece.change);
      if (said.length > 1) {
        once(`${at}.setPieces[${i}].change`, "SETPIECE-CHANGE", `Pitch ${pitch.letter}'s set piece "${piece.name}" changes its opening in ${said.length} sentences. The change is ONE sentence: what the opening becomes, everything else staying as it is.`);
      }
      /* The change is the landing's edit to come: held to the event rules now (it says "now", it adds, no camera, body or relation). */
      const place = pitch.places.find((candidate) => candidate.id === piece.placeId);
      findings.push(...eventRuleFindings(
        [{ path: `${at}.setPieces[${i}].change`, text: piece.change, kind: "change" }],
        { things: [piece.substrate, ...(place ? [place.name] : [])] },
      ));
    });
    const hosted = new Set(pieces.map((piece) => piece.sectionIndex));
    const bare = peaks.filter((index) => !hosted.has(index));
    if (bare.length > 0) {
      once(`${at}.setPieces`, "SETPIECE-PEAK", `Pitch ${pitch.letter} has no set piece in section${bare.length === 1 ? "" : "s"} ${bare.join(", ")}, where the song is at its most energetic. At each peak something physically impossible happens to the world's matter: give ${bare.length === 1 ? "it" : "each"} a set piece.`, bare.join(", "));
    }
    const shown = new Set((pitch.layersVisible ?? []).map((row) => voiceKey(row.layer)));
    const missing = [...layers, ...voices].filter((name) => !shown.has(voiceKey(name)));
    if (missing.length > 0) {
      once(`${at}.layersVisible`, "LAYERS-VISIBLE", `Pitch ${pitch.letter} does not say what ${missing.map((name) => `"${name}"`).join(", ")} ${missing.length === 1 ? "is" : "are"} on screen. Each measured layer and each voice is a visible THING with a size and a surface ("flat rings of light across the floor"), never a timing.`, missing.join(", "));
    }
    (pitch.layersVisible ?? []).forEach((row, i) => {
      const timing = timingWordsIn(row.thing);
      if (timing.length > 0) {
        findings.push({
          code: "TIMING", severity: "gate", path: `${at}.layersVisible[${i}].thing`, match: timing.join(", "),
          message: `Pitch ${pitch.letter} gives "${row.layer}" a timing (${timing.map((word) => `"${word}"`).join(", ")}). The model hears nothing and follows no timing; the cut puts events on the beat. Say what it IS: a visible thing with a size and a surface.`,
          measuredRef: "MEASURED_REFERENCE §8bi, §8br; the wow lab's pitch A 'spins in time with the kick' (2026-09-25)",
        });
      }
    });
    /* THE WORLD IS NOT ONE ROOM: Love Has a Shape put 30 of 43 shots in one room; the Worlds that read as WOW were vast. */
    const scales = new Set(pitch.places.flatMap((place) => (place.scale ? [place.scale] : [])));
    if (!scales.has("vast") || scales.size < 2) {
      once(
        `${at}.places`,
        "PLACE-SCALE",
        `Pitch ${pitch.letter}'s places are ${scales.size === 0 ? "given no scale" : [...scales].join(" and ")}. Give every place its scale ("vast", "room" or "close"), with at least one VAST place (a plain, a harbour, a skyline, a canyon) and at least two scales: a film in one room is the same shot all night.`,
        scales.size === 0 ? undefined : [...scales].join(", "),
      );
    }
    findings.push(...setPieceTemplateFindings((pitch.setPieces ?? []).map((piece, i) => ({ path: `${at}.setPieces[${i}].change`, text: piece.change }))));
    if (!pitch.escalation || !pitch.escalation.scale || !pitch.escalation.colour || !pitch.escalation.cutRate) {
      once(`${at}.escalation`, "ESCALATION", `Pitch ${pitch.letter} does not say how it escalates: its scale ladder, its colour arc (the harmonic turn a visible change of light) and how its cuts quicken.`);
    }
    findings.push(...countLawFindings([
      { path: `${at}.visualLaw`, text: pitch.visualLaw },
      ...(pitch.escalation ? [{ path: `${at}.escalation.colour`, text: pitch.escalation.colour }] : []),
    ], material.artistTexts ?? []));
    findings.push(...voiceFormFindings([
      ...(pitch.voice ? [{ path: `${at}.voice.phrase`, text: pitch.voice.phrase }] : []),
      ...(pitch.layersVisible ?? []).flatMap((row, i) => (voiceNames.has(voiceKey(row.layer)) ? [{ path: `${at}.layersVisible[${i}].thing`, text: row.thing }] : [])),
    ], pitchMaterialStems(pitch)));
  });
  return findings;
}

/*
 * NOT THE WORLDS' TEMPLATE, EVERY TIME (the set-piece design, 2026-09-26). The
 * night-1 worlds were measured good, and most of them are one picture: a tiny
 * figure seen from behind, something colossal, flat rings of light on the
 * ground. A film whose every set piece repeats it is one set piece. Reported,
 * never retaken: each is fine alone. Unmeasured thresholds (half).
 */
const FROM_BEHIND = /(?<![\p{L}])(?:seen )?from behind(?![\p{L}])|(?<![\p{L}])(?:his|her|their) back to (?:us|the view)(?![\p{L}])/iu;
const FLAT_RING = /(?<![\p{L}])(?:ring|rings|ripples)(?![\p{L}])/iu;

export function setPieceTemplateFindings(fields: readonly { readonly path: string; readonly text: string }[]): PlanningFinding[] {
  if (fields.length < 2) return [];
  const findings: PlanningFinding[] = [];
  const rings = fields.filter((field) => FLAT_RING.test(field.text) && ringsInAirIn(field.text).length === 0);
  if (rings.length * 2 > fields.length) {
    findings.push({
      code: "SETPIECE-TEMPLATE", severity: "report", path: rings[0].path, match: `rings in ${rings.length} of ${fields.length}`,
      message: `Flat rings of light spread in ${rings.length} of ${fields.length} set pieces. It is one of the Worlds' measured events, not every event: give the others their own force.`,
      measuredRef: "the set-piece design 2026-09-26 (anti-template; unmeasured threshold)",
    });
  }
  const behind = fields.filter((field) => FROM_BEHIND.test(field.text));
  if (behind.length * 2 > fields.length) {
    findings.push({
      code: "SETPIECE-TEMPLATE", severity: "report", path: behind[0].path, match: `from behind in ${behind.length} of ${fields.length}`,
      message: `A figure is seen from behind in ${behind.length} of ${fields.length} set pieces. The Worlds' small figure from behind is one framing among many.`,
      measuredRef: "the set-piece design 2026-09-26 (anti-template; unmeasured threshold)",
    });
  }
  return findings;
}

/* ------------------------------------------------------------- the style -- */

/*
 * A PLURAL AND ITS SINGULAR ARE ONE THING ("cages", "a cage"): what an
 * imageryForbidden entry is compared with a pieceIsNot or an example entry in.
 */
function stems(text: string): string[] {
  return contentWords(text).map((word) => (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") ? word.slice(0, -1) : word));
}

/** One entry's stems all within the other's (either way round): "cages" and "a cage", "broken glass" and "no broken glass". */
function sameImage(a: string, b: string): boolean {
  const left = new Set(stems(a));
  const right = new Set(stems(b));
  if (left.size === 0 || right.size === 0) return false;
  return [...left].every((word) => right.has(word)) || [...right].every((word) => left.has(word));
}

/*
 * THE ARTIST'S OWN PICTURE BAN: a sentence of the treatment or the brief that
 * bans a PICTURE ("never show a cage", "keep chains out of the frame", "no
 * shots of fire"). A lyric's negation ("not a cage, not a chain") is a
 * meaning, and a songbook pasted as the treatment carries its lyrics, so a
 * bare "not" is never read as a ban.
 */
const PICTURE_BAN = /\b(?:never|don't|do not|no)\s+(?:show|shows|showing|depict|depicts|picture|pictures|draw|draws)\b|\bnever\s+(?:on screen|in (?:the |any )?(?:frame|picture|shot|video|film))\b|\bkeep\b[^.!?]{0,60}\bout of (?:the |every |any )?(?:frame|picture|shot|video|film)\b|\bno\s+(?:shots?|images?|pictures?)\s+of\b|\bnothing\s+(?:that looks like|resembling)\b/i;

/** Whether a sentence of the artist's words bans this entry's picture outright. */
export function artistBansPicture(entry: string, artistTexts: readonly string[]): boolean {
  const wanted = stems(entry);
  if (wanted.length === 0) return false;
  return artistTexts
    .flatMap((text) => text.split(/(?<=[.!?])\s+|\n+/))
    .some((sentence) => PICTURE_BAN.test(sentence) && wanted.every((word) => stems(sentence).includes(word)));
}

export interface StyleSpectacleMaterial {
  readonly pitch: Pick<PitchV1, "setPieces">;
  /** The accepted song notes' meanings (`pieceIsNot`) and harmonic turns. */
  readonly notes: { readonly pieceIsNot: readonly string[]; readonly harmonicTurns: readonly unknown[] };
  /** Every example's imageryForbidden entries (both poles). */
  readonly exemplarImagery: readonly string[];
  /** The artist's own words (treatment, brief). */
  readonly artistTexts: readonly string[];
}

/**
 * THE STYLE LOCK'S BANS, ACTIONS AND LIGHT ARC (the wow lab, 2026-09-25).
 *
 *   IMAGERY-MEANING  an imageryForbidden entry that is a pieceIsNot meaning or
 *                    an example's own ban ("broken glass" came verbatim from
 *                    the vigil). imageryForbidden holds only render hazards
 *                    and the artist's explicit picture bans; force, fire,
 *                    breaking and storms of matter stay available.
 *   HANDS-ACTION     an allowed action done with the hands ("wedges clay"):
 *                    refused in every shot it reaches, so it is dropped here
 *                    and asked again; a weight shift or a lean (MICRO-ACTION)
 *                    is asked again too.
 *   LIGHT-ARC        the arc missing, a set piece of the pitch it says nothing
 *                    about, or no light at the harmonic turn: asked once.
 *   COUNT-LAW        a count per frame in the arc: asked once.
 *
 * Returns the style with the hand actions dropped, and the findings.
 */
export function styleSpectacleFindings(style: DesignStyleV1, material: StyleSpectacleMaterial): { readonly style: DesignStyleV1; readonly findings: readonly PlanningFinding[] } {
  const findings: PlanningFinding[] = [];
  let value = style;
  const rules = style.pieceRules;
  if (rules) {
    rules.imageryForbidden.forEach((entry, index) => {
      const meaning = material.notes.pieceIsNot.find((row) => sameImage(entry, row));
      const example = material.exemplarImagery.find((row) => sameImage(entry, row));
      if ((!meaning && !example) || artistBansPicture(entry, material.artistTexts)) return;
      findings.push({
        code: "IMAGERY-MEANING", severity: "gate", path: `pieceRules.imageryForbidden[${index}]`, match: entry,
        message: meaning
          ? `imageryForbidden bans "${entry}", which is what the song notes say this piece must never MEAN ("${meaning}"). A lyric's "not X" is a meaning, not a picture ban: force, fire, breaking and storms of matter stay available. imageryForbidden holds only render hazards and pictures the artist's own words ban.`
          : `imageryForbidden bans "${entry}", which is the example's own ban, not this piece's. imageryForbidden holds only render hazards and pictures the artist's own words ban.`,
        measuredRef: "the wow lab 2026-09-25: Love Has a Shape banned 'cages; chains; storms; broken glass' from pieceIsNot and the example, and the breakthrough the owner asked for with them",
      });
    });
    const kept: string[] = [];
    rules.actionsAllowed.forEach((action, index) => {
      const hands = handActionIn(action);
      if (hands.length > 0) {
        findings.push({
          code: "HANDS-ACTION", severity: "gate", path: `pieceRules.actionsAllowed[${index}]`, match: hands.join(", "),
          message: `The allowed action "${action}" is done with the hands (${hands.join(", ")}), which the shots refuse in every picture; it was dropped. Allow whole-body actions done without the hands ("lifts her face into a band of light", "turns sharply on the spot", "stands and steps back", "opens her eyes").`,
          measuredRef: "the wow lab 2026-09-25: 'wedges clay', 'centres the wheel', 'opens the walls' came back as 'shifts her weight'",
        });
        return;
      }
      const micro = microMotionIn(action);
      if (micro.length > 0) {
        findings.push({
          code: "MICRO-ACTION", severity: "gate", path: `pieceRules.actionsAllowed[${index}]`, match: micro.join(", "),
          message: `The allowed action "${action}" is too small for a take to show (${micro.join(", ")}). Allow a whole-body action with a beginning and an end: a turn, a stand, a step back, a run.`,
          measuredRef: "Love Has a Shape asked for a lean 16 times in 27 (2026-09-25)",
        });
      }
      kept.push(action);
    });
    if (kept.length !== rules.actionsAllowed.length) value = { ...value, pieceRules: { ...rules, actionsAllowed: kept } };
  }
  const arc = style.lightArc;
  if (!arc || !arc.start) {
    findings.push({
      code: "LIGHT-ARC", severity: "gate", retake: "once", path: "lightArc",
      message: "The style has no light ARC: the light the film starts with, what each set piece adds to the world, and the light that arrives at the harmonic turn. One light for the whole film holds the picture still while the music climbs.",
      measuredRef: "the wow lab 2026-09-25: one magenta light in every frame of Love Has a Shape",
    });
  } else {
    const named = new Set(arc.setPieces.map((row) => row.name.trim().toLowerCase()));
    const missing = (material.pitch.setPieces ?? []).filter((piece) => !named.has(piece.name.trim().toLowerCase())).map((piece) => piece.name);
    if (missing.length > 0) {
      findings.push({
        code: "LIGHT-ARC", severity: "gate", retake: "once", path: "lightArc.setPieces", match: missing.join(", "),
        message: `The light arc says nothing about what ${missing.map((name) => `"${name}"`).join(", ")} ${missing.length === 1 ? "adds" : "add"} to the light. Each set piece of the chosen pitch changes the world's light: name it exactly as the pitch does and say what it adds.`,
      });
    }
    if (material.notes.harmonicTurns.length > 0 && !arc.turn) {
      findings.push({
        code: "LIGHT-ARC", severity: "gate", retake: "once", path: "lightArc.turn",
        message: "The song turns harmonically and the light arc says nothing about it. The harmonic turn is a visible change of light: say the light that arrives there.",
      });
    }
    findings.push(...countLawFindings([
      { path: "lightArc.start", text: arc.start },
      ...arc.setPieces.map((row, index) => ({ path: `lightArc.setPieces[${index}].adds`, text: row.adds })),
      { path: "lightArc.turn", text: arc.turn },
    ], material.artistTexts));
  }
  return { style: value, findings };
}
