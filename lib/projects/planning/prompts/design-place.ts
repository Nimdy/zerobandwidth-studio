import type { ChatMsg } from "@/lib/brain/client";
import type { DesignStyleV1 } from "../director-types";
import type { PitchPlaceV1, PitchV1 } from "../look-types";
import type { SongNotesV1 } from "../song-notes-types";
import { answerBlock, craftBlock, exemplarPolesBlock, messages, retakeBlock } from "./common";
import { EXEMPLAR_PLACE, SPECTACLE_PLACE, exemplarPoles } from "./exemplar";

/**
 * THE PLACE PROMPT (design §3.4 S12, §6.2 PlaceV1, §6.3): one pass per place
 * the chosen pitch names. The paragraph is composed VERBATIM into every panel
 * set there, so it is written like the approved board's locked places: what a
 * painter could build from, with its lights and furniture named in it word for
 * word, and nobody in it.
 *
 * FACETS are what fixed the approved board's one-point road drag: a panel whose
 * subject is not the place's main axis (a detail, a corner, a view the other
 * way) gets a short paragraph of its own instead of the whole place, so twelve
 * panels are not all set on one vanishing point.
 *
 * THE PIECE'S LIGHT LAW IS NOT HANDED TO A PLACE (2026-09-25). "Light: a
 * single dominant tube source" was read as furniture and became "a single
 * dominant tube light" in five sketch prompts and one camera destination. A
 * place names its own lights from its own kind and hour.
 */

export interface DesignPlacePromptMaterial {
  readonly pitch: PitchV1;
  readonly place: PitchPlaceV1;
  readonly style: DesignStyleV1;
  readonly notes: SongNotesV1;
}

const TASK = [
  "=== YOUR TASK: ONE PLACE, DESIGNED ===",
  "Design the place named below. Its paragraph is copied word for word into every panel set there.",
  "- paragraph: 30-90 words a painter could build from: what it is made of, its scale, its practical light sources, its furniture, what lies in the far background. Nobody is in it: no person, figure or name. No framing words (no \"wide shot\", \"close-up\", \"in the foreground of the frame\"). Its time words must agree with its timeOfDay. It is the room as it STAYS: leave out anything the film works on, makes or changes (the clay, the letter, the half-built thing); those are props, and each section says how they look then.",
  "- practicalLights: the light sources that stand in the place, each copied WORD FOR WORD from the paragraph (required for a built place at night).",
  "- furniture: three or more things in the place a person could look at or a view could travel toward, each copied WORD FOR WORD from the paragraph.",
  "- timeOfDay: as the pitch says, unless the song notes demand otherwise.",
  "- paletteGroupId: one of the style's palette group ids.",
  "- surfaces: [\"dry\"], or \"wet\"/\"water\" only if the place is genuinely wet. Wet words in the paragraph need a wet surface here.",
  "- allowedSections: [] (the section plan decides later).",
  "- facets: one to three, each {id, subject, paragraph (30-70 words)}: a part of the place for panels whose subject is not the place's main view (a corner, a detail, the view back the other way). A facet paragraph also names nobody.",
].join("\n");

const SHAPE = "{\"name\":\"...\",\"kind\":\"built\",\"paragraph\":\"...\",\"practicalLights\":[\"...\"],\"furniture\":[\"...\"],\"timeOfDay\":\"...\",\"paletteGroupId\":\"...\",\"surfaces\":[\"dry\"],\"allowedSections\":[],\"facets\":[{\"id\":\"...\",\"subject\":\"...\",\"paragraph\":\"...\"}]}";

export function designPlaceMessages(material: DesignPlacePromptMaterial, retake: readonly string[] | null): ChatMsg[] {
  const others = material.pitch.places.filter((place) => place.id !== material.place.id);
  const user = [
    TASK,
    `=== THE PLACE ===\n${JSON.stringify(material.place, null, 2)}`,
    `=== THE PIECE ===\nWorld: ${material.style.world}\nMedium: ${material.pitch.medium.phrase}\n`
      + `Palette groups: ${material.style.paletteGroups.map((group) => `${group.id} (${group.names.join(", ")})`).join("; ")}`,
    ...(others.length
      ? [`=== THE PIECE'S OTHER PLACES (keep this one distinct from them) ===\n${others.map((place) => `- ${place.name}: ${place.oneLine}`).join("\n")}`]
      : []),
    ...(material.notes.imageryQuotes.length
      ? [`=== THE ARTIST'S AND THE SONG'S OWN IMAGES ===\n${material.notes.imageryQuotes.map((row) => `- "${row.quote}"`).join("\n")}`]
      : []),
    craftBlock(),
    exemplarPolesBlock("one place for each", ...exemplarPoles(EXEMPLAR_PLACE, SPECTACLE_PLACE)),
    answerBlock(SHAPE),
    ...(retake?.length ? [retakeBlock(retake)] : []),
  ].join("\n\n");
  return messages(user);
}
