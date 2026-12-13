import type { ChatMsg } from "@/lib/brain/client";
import type { PitchV1 } from "../look-types";
import type { SongNotesV1 } from "../song-notes-types";
import type { PlanningCastEntry } from "../sources";
import { answerBlock, craftBlock, exemplarPolesBlock, messages, retakeBlock, spectacleBlock } from "./common";
import { EXEMPLAR_PRESENCE, SPECTACLE_PRESENCE, exemplarPoles } from "./exemplar";

/**
 * THE PRESENCE PROMPT (design §3.4 S10, §6.2 PresenceV1): who is in the piece,
 * by FORM and PRONOUN, and what the non-person presences (a voice, a force)
 * are drawn as.
 *
 * A voice may take a form of the world's own material (the wow lab, 2026-09-25).
 * "None of these may describe a person, a figure, a body or a face" forbade
 * the low male voice any form at all, so it became "a rotating disc of
 * polished metal". A face rising from the same clay is allowed when its words
 * name the material and carry no person, clothes or skin; code gates those
 * words (`voiceFormFindings`) and reports every such form as UNMEASURED until
 * the Ghost in the Clay cell passes on two seeds.
 *
 * WARDROBE IS NOT ASKED FOR. The text brain never sees the reference image, so
 * its clothes would be a proposal the picture then obeys over the pixels (R2,
 * D5). Every person is written with `wardrobe: null`; the artist enters their
 * own wardrobe through the edit path, and code refuses any other origin.
 */

export interface DesignPresencePromptMaterial {
  readonly pitch: PitchV1;
  readonly notes: SongNotesV1;
  /** The chosen pitch's cast, each with its library record. */
  readonly castMembers: readonly { readonly characterId: string; readonly library: PlanningCastEntry }[];
}

const TASK = [
  "=== YOUR TASK: WHO IS IN THIS PIECE ===",
  "Write the presence for the chosen pitch below.",
  "- embodiment: the pitch's cast form (\"human\", \"drawn\", \"light-being\"; \"other\" when it casts nobody).",
  "- people: exactly the characters the pitch casts, each {characterId, pronoun, form, wardrobe: null, relativeScale}. The pronoun and form are the ones the library records. relativeScale says how big they are against the places (for example \"small against the stacks\"). Always write wardrobe: null: wardrobe comes from the artist.",
  "- nonPerson: each voice or force the pitch puts on screen that is NOT a person, {name, renderedAs (what it is drawn as, in picture words), phrases (two or three exact phrases to use for it)}. None of these may describe a person or a figure. A voice MAY take a form made of this world's OWN material (\"a calm face with closed eyes rising in low relief from the same stone wall, the same colour and grain\", \"a tall shape of glowing dust\"), provided every phrase that gives it a face or a body names the material it is made of, and none carries a person word (man, woman, person, figure), clothes or skin. Such a form is unmeasured: say it plainly and keep it rare.",
].join("\n");

const SHAPE = "{\"embodiment\":\"...\",\"people\":[{\"characterId\":\"...\",\"pronoun\":\"he\",\"form\":\"a man\",\"wardrobe\":null,\"relativeScale\":\"...\"}],\"nonPerson\":[{\"name\":\"...\",\"renderedAs\":\"...\",\"phrases\":[\"...\"]}]}";

export function designPresenceMessages(material: DesignPresencePromptMaterial, retake: readonly string[] | null): ChatMsg[] {
  const castRows = material.castMembers.map(({ characterId, library }) =>
    `- characterId ${characterId}: ${library.castForm ? `${library.castForm.embodiment}, form "${library.castForm.form}", pronoun ${library.castForm.pronoun}` : "form not recorded"}`);
  const user = [
    TASK,
    `=== THE CHOSEN PITCH ===\n${JSON.stringify({
      title: material.pitch.title,
      idea: material.pitch.idea,
      castForm: material.pitch.castForm,
      voice: material.pitch.voice,
      worldSentence: material.pitch.worldSentence,
      anchors: material.pitch.anchors,
      places: material.pitch.places.map((place) => place.name),
      ...(material.pitch.layersVisible ? { layersVisible: material.pitch.layersVisible } : {}),
      needs: material.pitch.cast.flatMap((entry) => ("needs" in entry ? [entry.needs] : [])),
    }, null, 2)}`,
    `=== ITS CAST, AS THE LIBRARY RECORDS THEM ===\n${castRows.length ? castRows.join("\n") : "Nobody is cast: write \"people\": []."}`,
    ...(material.notes.voiceRoles.length
      ? [`=== THE VOICES (song notes) ===\n${material.notes.voiceRoles.map((row) => `- ${row.voice}: ${row.role}`).join("\n")}`]
      : []),
    spectacleBlock(),
    craftBlock(),
    exemplarPolesBlock("the presence for each", ...exemplarPoles(EXEMPLAR_PRESENCE, SPECTACLE_PRESENCE)),
    answerBlock(SHAPE),
    ...(retake?.length ? [retakeBlock(retake)] : []),
  ].join("\n\n");
  return messages(user);
}
