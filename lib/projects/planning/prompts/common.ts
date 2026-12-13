import type { ChatMsg } from "@/lib/brain/client";
import type { PlanningSongDigest, PlanningWordsDigest } from "../sources";

/**
 * WHAT EVERY DIRECTOR PASS'S PROMPT SHARES (ARTIST_DIRECTOR_DESIGN §3.4, §4.6;
 * the wording measured on the 35B in the design review's probes, `vbible.py` and `vb_pitch.json`,
 * 2026-09-24).
 *
 * ONE PROMPT, BUILT FRESH (NO BLEED 2). Each call is a system message and one
 * user message, built from this project's stored digests and nothing else: no
 * chat history, no Director context pack, no persona shared with the chat
 * brain, no answer from another project. A retake is the same prompt again
 * with a list of what the last answer got wrong -- never the last answer.
 * The one exception is a REPAIR (stage-kit convention 8): when the checker's
 * schema refused an answer, the same prompt is sent again with that answer,
 * the planner's own for THIS prompt, and the refusal after it, so one slip is
 * corrected instead of the whole answer being rewritten with a new one.
 *
 * THE CRAFT RULES are the measured list the pitch prompt carried
 * (`vbible.py` CRAFT), with the failures found since added, every one of them
 * a render that went wrong. They are written for any piece: no character,
 * place or colour of any real board is named in them.
 *
 * THE EXAMPLE is written for a FICTIONAL song (`exemplar.ts`). It shows the
 * format and the depth; the leak check refuses any answer that reuses five of
 * its content words in a row.
 */

export const DIRECTOR_ROLE =
  "You are the Director of this music video: an artist with a strong point of view, a cinematographer and a production designer "
  + "whose choices are specific, concrete and your own. You write for an image model, which draws exactly the nouns it is given.";

export const DIRECTOR_SYSTEM = `${DIRECTOR_ROLE} You answer with one JSON object and nothing else.`;

/**
 * The craft rules. Each is a measured failure (MEASURED_REFERENCE, AGENTS.md,
 * the approved board's revisions); `planning-findings.ts` holds the words
 * each one refuses, so a slip is caught even when the rule was read.
 */
export const DIRECTOR_CRAFT_RULES: readonly string[] = [
  "The image model draws NOUNS. Never use a word whose everyday meaning is an object you do not want in the picture: no \"key light\", \"key\", \"low key\" or \"high key\" (a key was drawn in a man's mouth), no tripod, dolly, crane, rig, camera body, flag, gel or kicker. Say what the light does: \"a band of light crosses the wall\".",
  "Never ask for a sign, a screen, a poster, a label, a book page or anything that carries writing: the model prints garbled letters. A glowing tube is a tube and its colour, never a sign.",
  "A reflection of a person, a mirror image, a shadow of them or a silhouette of them is drawn as a SECOND PERSON. Never write one.",
  "A ring, circle, arc or halo of light above or around a head is drawn as a halo. Keep light away from above anyone's head; put it behind them, low, or far away.",
  "State everything positively. A negation injects the word it excludes: \"no hands\" puts hands in the picture. Say what IS there.",
  "Never write a word followed by a colon inside a description; a label is printed as a caption.",
  "Wet surfaces, glaze, bloom, sheen and droplets appear only in a place that is genuinely water. On a dry place they make everything look cheap and plastic.",
  "Hands: give them nothing to hold, grip, touch or lean on. A hand on an object is drawn large, doubled and with the wrong fingers.",
  "A small light held in a hand, cupped in the palms, lifted to a face, glowing from below the frame or \"lit from below\" is drawn as a PHONE SCREEN. Keep every light in the place, away from hands and chins.",
  "A person who is frontal, centred and looking straight into the lens reads as posing, and a frame that shows only a head loses the ground and floats them in front of the place. Choose each person's size, turn, place in the frame and gaze for the shot; nothing here is a default.",
  "An extreme close-up is described physically: \"the thing fills the entire frame from edge to edge at very close range\".",
  "A camera move is travel toward or away from something named in the place (\"the view travels in toward the lamp\"). Never name camera equipment and never ask for stillness: stillness does not work.",
  "A character's NAME never appears in words that become a picture: a name is drawn as a stranger or as lettering. Write the form and the pronoun (\"the man ... he\").",
  "Wardrobe belongs to the artist. Never describe anyone's clothes, hair, face or body; the reference image carries them.",
  "No brand names (cameras, film stocks, software, studios) and no quality words (8k, masterpiece, highly detailed, octane render). Describe the look itself.",
  "Colours are named from the colour list you are given. Never write a hex code.",
  "The picture has no sound. Never write a sound or a music word into words that become a picture (beat, pulse, rhythm, hum, tone, bass, kick, sub, drop, sound waves, waveform, equalizer, EDM, frequency, vibrate): a sound draws nothing, or is drawn as a screen or a graphic. Show what the music DOES to the world's matter (the SPECTACLE VOCABULARY).",
  "Rings of light lie FLAT on a floor or on water (\"spreading across the floor\"). Rings in the air are drawn as an upright hoop or a bubble, and rings around a person as a halo.",
  "Light that breaks out of something comes from a light burning INSIDE it and shining out through splits across its surface. \"Glowing cracks\" is drawn as lightning.",
  "A simile's comparison is drawn: \"like stars\" draws stars and \"as if on fire\" draws flames. Say what is there.",
  "Name a thing by what it is, never by a phrase that is another object's everyday name: a \"spinning wheel\" is drawn as a wheel for spinning yarn.",
  "An event ADDS: make something arrive -- a light, a force, a form -- and let it cover or outshine what was there. Never darken, remove or empty anything: \"every window is now dark\" left every window lit.",
  "Size an event against a thing already in the picture (\"as tall as the towers\", \"as wide as the street\") and name what its light falls on (\"its violet light falling across the water\").",
];

export function craftBlock(): string {
  return `=== CRAFT RULES (each is a render that went wrong; obey them in every sentence) ===\n${DIRECTOR_CRAFT_RULES.map((rule) => `- ${rule}`).join("\n")}`;
}

/**
 * THE SPECTACLE VOCABULARY (the wow lab's verdict, 2026-09-25): what music
 * does to matter, in words written for ANY piece -- no place, object or
 * colour of any board. The owner judged the Director's films "lack luster"
 * and "still boring... I want WOW, a lot going on"; a hand-made reel of klein
 * edits used as bridge landings proved what that looks like on this rig
 * (MEASURED_REFERENCE §8bw). The lines are the lab's vocabulary with its
 * piece's own nouns taken out. MEASURED, each on ONE seed and opened: flat
 * rings "across the floor" (c3b9ad2e), the light burning inside and shining
 * out through splits, the column of light, the crown of shards and sparks.
 * Everything else is the lab's proposal, UNMEASURED (the implosion, standing
 * ripples, the rising cluster, the lit-from-the-street skyline). The music
 * words these replace (MUSICWORD) draw nothing. Every line is clean under
 * the prose checks (tested), so a line copied into a picture is never
 * retaken.
 */
export const SPECTACLE_VOCABULARY: readonly string[] = [
  "a kick: flat rings of light spreading across a floor or across water from one place, one inside another",
  "a kick: a low wall of fine dust rising off the floor along each ring",
  "a low hit: a flat wave of dust bursting outward at shoulder height, its leading edge lit",
  "a sub swell (only where the place is water): the surface of the water standing up in concentric ripples",
  "a break-through: a blinding light burning INSIDE a thing and shining out through deep splits across its surface",
  "a break-through: a straight column of white light rising from the thing to the ceiling or into the sky",
  "a burst: a crown of shards flying outward, sparks streaming between them",
  "a hold: hundreds of pieces hanging in the air a little wider than the thing, still keeping its shape",
  "a return: the hanging pieces rushing inward and locking together into the whole thing again",
  "a transformation: the thing rising and splitting into a cluster of tall thin forms",
  "a transformation: the thing glowing orange-white from deep inside, sparks rising from its rim, the air above it rippling with heat",
  "a change of light: a wave of light passing over the tops of distant buildings, every window flaring",
  "a change of light: the far world lit from the street up to every roof in a new colour",
  "a person taking the force: the face turning up into a band of light, the eyes opening, turning sharply away, standing and stepping back",
];

export function spectacleBlock(): string {
  return [
    "=== THE SPECTACLE VOCABULARY (what the music does to the world's matter) ===",
    "The picture has no sound, and the model follows no timing: the cut puts each event on the beat. Show the music as FORCE ON MATTER (light, dust, water, shards, fire), never as a graphic, a screen, a word or a timing. For example:",
    ...SPECTACLE_VOCABULARY.map((line) => `- ${line}`),
    "A SET PIECE is an opening picture and ONE change to it: \"<the thing> is now <its new form>\", written so everything else in the picture stays as it is. Use this world's own things; these lines show the kind of event, not its nouns.",
  ].join("\n");
}

/**
 * THE TWO POLES EVERY PASS SEES (the wow lab, 2026-09-25). The only example
 * of a film was a vigil -- its peak "the storm at its height and nothing
 * breaks", its law "every frame has exactly one warm source" -- and Love Has a
 * Shape copied its restraint down to a verbatim imageryForbidden entry. Every
 * pass now sees two fictional answers labelled as opposite poles: the quiet
 * vigil, and a spectacle for a different made-up song, place and object. The
 * piece chooses its own point between them from its song's energy.
 */
export interface ExemplarPole {
  /** The made-up song, in one line: why this pole answers the way it does. */
  readonly song: string;
  readonly example: unknown;
}

export function exemplarPolesBlock(what: string, quiet: ExemplarPole, spectacle: ExemplarPole): string {
  return [
    `=== TWO EXAMPLE ANSWERS, FOR TWO DIFFERENT MADE-UP SONGS (${what}) ===`,
    "They are OPPOSITE POLES. The first is a quiet vigil: small events, one world held close. The second is a spectacle: at every peak something physically impossible happens to the world's matter. Two opposite answers; your piece chooses its own point between them from the song's energy.",
    "They show the format, the field names and the depth expected. Both belong to other pieces entirely: reuse none of their places, objects, colours, images or sentences, and none of their numbers, which are those made-up songs' own choices.",
    `POLE 1, THE QUIET VIGIL: ${quiet.song}`,
    JSON.stringify(quiet.example, null, 2),
    `POLE 2, THE SPECTACLE: ${spectacle.song}`,
    JSON.stringify(spectacle.example, null, 2),
  ].join("\n");
}

/** The answer contract: one JSON object, and why a cut one is thrown away. */
export function answerBlock(shape: string): string {
  return [
    "=== YOUR ANSWER ===",
    "Answer with ONE JSON object and nothing before or after it: no Markdown fence, no commentary.",
    "An answer cut off before its closing brace is thrown away whole, so keep every field to its stated length.",
    shape,
  ].join("\n");
}

/** A retake's note: what was wrong, never the rejected answer itself (a repair, below, is the one that shows it). */
export function retakeBlock(lines: readonly string[]): string {
  return [
    "=== YOUR LAST ANSWER WAS REFUSED; WRITE A NEW ONE ===",
    "Fix every point below. Everything else in this prompt still applies.",
    ...lines,
  ].join("\n");
}

/**
 * A repair's note (stage-kit convention 8), appended after the prompt the
 * refused answer was written for: the planner's own JSON object, verbatim,
 * and the checker's one refusal. Written for every stage: no stage's field or
 * example is named, and the words stay the planner's to correct.
 */
export function repairBlock(answerJson: string, refusal: string): string {
  return [
    "=== YOUR ANSWER WAS REFUSED BY THE CHECKER: REPAIR IT ===",
    "This is the JSON object you wrote for the prompt above, exactly as you wrote it:",
    answerJson,
    "The checker refused it for this reason:",
    `- ${refusal}`,
    "Answer with the WHOLE JSON object again, corrected: change what the refusal names, and only what that change needs to stay consistent (an id you change or add must match everything that refers to it). Keep every other field exactly as you wrote it, word for word. The corrected words obey every rule above, including each field's stated length and list.",
  ].join("\n");
}

export function messages(user: string): ChatMsg[] {
  return [
    { role: "system", content: DIRECTOR_SYSTEM },
    { role: "user", content: user },
  ];
}

/* ----------------------------------------------------------- song material */

const seconds = (value: number) => `${value.toFixed(1)} s`;

/** The measured song, one line per section: what the picture is cut to. */
export function songMapBlock(song: PlanningSongDigest): string {
  const lines = song.sections.map((section) => {
    const parts = [
      `Section ${section.index}`,
      `${seconds(section.start)}-${seconds(section.end)}`,
      `${section.bars} bars`,
      `energy ${section.energyLevel} (rank ${section.energyRank})`,
      `playing: ${section.layers.length ? section.layers.join(", ") : "none of the measured layers"}`,
    ];
    if (section.changes.length) parts.push(`at its start: ${section.changes.join(", ")}`);
    if (section.label) parts.push(`the artist calls it "${section.label}"`);
    else if (section.suggestedLabel) parts.push(`the tag's phase here may be "${section.suggestedLabel}"`);
    return `- ${parts.join(" · ")}`;
  });
  return [
    `=== THIS SONG: MEASURED (the audio decides time) ===`,
    `"${song.title}". ${seconds(song.durationSeconds)} long, ${song.bpm} BPM, one bar is ${song.barSeconds.toFixed(3)} s`
      + `${song.key ? `, measured key ${song.key}${song.mode ? ` ${song.mode}` : ""}` : ""}.`
      + (song.tag.declaredBpm ? ` The tag declares ${song.tag.declaredBpm} BPM.` : ""),
    ...lines,
  ].join("\n");
}

/** The tag's own phases, notes and lyrics, whole, for the given tag sections. */
export function tagBlock(song: PlanningSongDigest, sectionIndexes?: readonly number[]): string {
  if (!song.tag.present || (song.tag.sections.length === 0 && song.tag.preamble.length === 0)) {
    return "=== THIS SONG: ITS TAG ===\nThe file carries no tag: no phases, no lyrics.";
  }
  const shown = sectionIndexes ?? song.tag.sections.map((_, index) => index);
  const body = shown.map((index) => {
    const section = song.tag.sections[index];
    return [
      `[${section.header}${section.declaredBars ? ` · ${section.declaredBars} bars declared` : ""}]`,
      ...section.notes.map((note) => `(${note})`),
      ...section.lyrics,
    ].join("\n");
  });
  return [
    "=== THIS SONG: ITS TAG (the artist's phases and lyrics, verbatim) ===",
    ...(sectionIndexes === undefined || sectionIndexes.includes(0) ? song.tag.preamble : []),
    ...body,
  ].join("\n");
}

/** The artist's words, whole, labelled as theirs. */
export function wordsBlock(words: PlanningWordsDigest, text?: string): string {
  const treatment = text ?? words.treatment;
  if (!treatment && !words.brief) {
    return "=== THE ARTIST'S WORDS ===\nThe artist has written no treatment and no brief for this piece. Nothing here is a quotation; do not invent one.";
  }
  return [
    "=== THE ARTIST'S WORDS (theirs, verbatim; quote them exactly or not at all) ===",
    ...(words.brief ? ["Brief:", words.brief] : []),
    ...(treatment ? ["Treatment:", treatment] : []),
  ].join("\n");
}
