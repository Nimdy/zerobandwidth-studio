import type { ChatMsg } from "@/lib/brain/client";
import type { DesignStyleV1, PlaceV1, PresenceV1 } from "../director-types";
import type { PitchV1 } from "../look-types";
import { answerBlock, craftBlock, exemplarPolesBlock, messages, retakeBlock } from "./common";
import { EXEMPLAR_PROPS, SPECTACLE_PROPS, exemplarPoles } from "./exemplar";

/**
 * THE PROPS PROMPT (design §3.4 S13, §6.2 PropV1): the recurring objects and
 * light phenomena of the piece, each with the ONE phrase every panel uses for
 * it, how big it is against something known, where it may appear and how
 * often. A prop is a thing, never a person (A5), and never something that
 * carries writing (W1).
 */

export interface DesignPropsPromptMaterial {
  readonly pitch: PitchV1;
  readonly style: DesignStyleV1;
  readonly places: readonly PlaceV1[];
  readonly presence: PresenceV1;
}

const TASK = [
  "=== YOUR TASK: THE PROPS ===",
  "Name the recurring objects and light phenomena of this piece: three to eight of them.",
  "Each is {id (lower-case, hyphens), phrase (the exact words every panel uses for it), sizeAnchor (its size against something known), allowedPlaceIds (the place ids where it may appear), maxShare (the largest share of panels it may be in, 0-1), kind (\"object\" or \"light\"), nearHead (\"never\" for anything bright, round or ring-like, which is drawn as a halo near a head; otherwise \"allowed\")}.",
  "A prop is a thing: never a person, a figure or a face, never anything with writing on it, never camera or lighting equipment.",
].join("\n");

const SHAPE = "{\"props\":[{\"id\":\"...\",\"phrase\":\"...\",\"sizeAnchor\":\"...\",\"allowedPlaceIds\":[\"...\"],\"maxShare\":0.2,\"kind\":\"object\",\"nearHead\":\"allowed\"}]}";

export function designPropsMessages(material: DesignPropsPromptMaterial, retake: readonly string[] | null): ChatMsg[] {
  const user = [
    TASK,
    `=== THE PIECE ===\nWorld: ${material.style.world}\nAnchors: ${material.pitch.anchors.join(", ")}\nMedium: ${material.pitch.medium.phrase}`,
    `=== ITS PLACES ===\n${material.places.map((place) => `- ${place.id} · ${place.name} (${place.kind}, ${place.timeOfDay}) · furniture: ${place.furniture.join(", ") || "none named"} · lights: ${place.practicalLights.join(", ") || "none named"}`).join("\n")}`,
    ...(material.presence.nonPerson.length
      ? [`=== WHAT THE VOICES ARE DRAWN AS (not props; do not repeat them) ===\n${material.presence.nonPerson.map((being) => `- ${being.renderedAs}`).join("\n")}`]
      : []),
    craftBlock(),
    exemplarPolesBlock("the props for each", ...exemplarPoles(EXEMPLAR_PROPS, SPECTACLE_PROPS)),
    answerBlock(SHAPE),
    ...(retake?.length ? [retakeBlock(retake)] : []),
  ].join("\n\n");
  return messages(user);
}
