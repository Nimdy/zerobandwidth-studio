/**
 * A LOCATION'S ANGLES, AS MEASURED (owner, 2026-11-17: "the AI director should have said ... you need X amount of
 * locations with different angles ... we already did a [huge amount] of work on the camera angles ... use that in the
 * planning"). Every library location had ONE picture and every shot in a place started from it, so a film's shots of
 * one place looked alike. A location's coverage is planned from what was measured to work, and nothing else:
 *
 *   side     an EDIT of the location's own picture: "standing close to the left wall, looking diagonally across ...
 *            toward <a thing in the picture>, which now sits in the right third" drew a real new viewpoint of the SAME
 *            room, 2 of 2 seeds (MEASURED_REFERENCE §8cm).
 *   closer   an EDIT of the location's own picture: "from much closer to <a thing>, so it fills most of the frame" drew a
 *            detail view of the same design, 2 of 2 (§8cm).
 *   reverse  DRAWN, not edited: an edit cannot turn round (§8cm: the framing stayed the plate's own and the subject
 *            dissolved), so it is drawn from the place's words and its world's look (§8cl). It is ANOTHER PART of the
 *            place in its look, not the wide's far side: both seeds drew a sibling room with no link to the wide's
 *            layout (§8cq). The clause does steer what it faces.
 *
 * Never offered: a low or a high angle. The still engine ignored both (§8u: low read as eye level, high barely
 * elevated) and an edit did not move the camera down (§8cm: it re-tiled the floor, or ADDED a structure to satisfy
 * "towering above", §8ag). Shot size is not an angle: a shot's own words set it exactly (§8u, six of six).
 *
 * The target is a THING the model can find in the picture (§8as), never a relation: "what stands above the opening
 * frame" drew a man in an aperture in the ceiling, at two seeds (§8bo). The Director chooses the kind, the target and
 * the side; this module writes the measured wording, so a fix is made once (the composer's own rule).
 */
import type { LocationView } from "./types";

export const LOCATION_ANGLE_KINDS = ["side", "closer", "reverse"] as const;
export type LocationAngleKind = typeof LOCATION_ANGLE_KINDS[number];
export type LocationAngleSide = "left" | "right";

/**
 * WHERE THE VIEWPOINT STANDS: IN A ROOM OR OUT IN THE OPEN (2026-11-19). The measured side and reverse words stand in
 * a room ("close to the left wall, looking diagonally across the floor", "the far side of the room"), and an edit
 * obeys them: in the Four Seasons Film run a side view of an open blossom meadow and one of a maple wood each came
 * back with a long blank wall built down one side (evidence/locations/meadow-view1.png, maple-view1.png).
 *
 * Nothing a place or a library location records says which it is. A Film place's `kind` is how it was made (the
 * run's outdoor farmhouse courtyard is "built"), its `scale` is its size ("room" covers a street, and the run's maple
 * wood was "room"), and a library location has only its words. So the setting is STATED by whoever asks for the
 * view, never guessed from the words. Absent, or "interior", is the measured room wording, byte for byte. "exterior"
 * swaps the room's nouns for the ground and names no wall, floor or room; a closer view names none in either.
 * UNMEASURED: the exterior wording has not been drawn yet.
 */
export const LOCATION_ANGLE_SETTINGS = ["interior", "exterior"] as const;
export type LocationAngleSetting = typeof LOCATION_ANGLE_SETTINGS[number];

/** Each angle's library slot (the legacy `Location.views` map onto it, §8cm), how its picture is made, and its words. */
export const LOCATION_ANGLE: Readonly<Record<LocationAngleKind, {
  readonly view: Exclude<LocationView, "establishing">;
  readonly method: "edit" | "draw";
  readonly label: string;
  readonly plain: string;
  /** The plain words for a view of an exterior (`LOCATION_ANGLE_SETTINGS`). */
  readonly plainOutdoors: string;
}>> = Object.freeze({
  side: { view: "medium", method: "edit", label: "Side", plain: "the same room from beside one wall, looking across at one thing",
    plainOutdoors: "the same place from well off to one side, looking across at one thing" },
  closer: { view: "detail", method: "edit", label: "Closer", plain: "the same room from much closer to one thing", plainOutdoors: "the same place from much closer to one thing" },
  reverse: { view: "alternate", method: "draw", label: "Reverse", plain: "another part of this place, drawn from its words and its world's look; it will not match the wide's layout",
    plainOutdoors: "another part of this place, drawn from its words and its world's look; it will not match the wide's layout" },
});

/** Whether this kind's measured words stand in a room, so an exterior gets other words (side and reverse; never closer). */
export function locationAngleNamesRoom(kind: LocationAngleKind): boolean {
  return kind !== "closer";
}

/** Measured to fail; the plan refuses them by name rather than drawing an eye-level medium labelled "low". */
export const LOCATION_ANGLES_NOT_OFFERED = Object.freeze(["low angle", "high angle", "overhead", "from below", "from above", "bird's-eye", "worm's-eye"]);

export interface LocationAngleIntent {
  readonly kind: LocationAngleKind;
  /** A thing in the picture, by its own words ("the dead terminal array"). */
  readonly toward: string;
  /** Side only: the wall the viewpoint stands beside (outdoors, the side it stands to). */
  readonly from: LocationAngleSide | null;
  /** Stated, never guessed: absent or null is "interior", the measured room wording. */
  readonly setting?: LocationAngleSetting | null;
}

/* A relation is resolved by drawing something that satisfies it (§8bo); camera equipment is drawn as a thing (AGENTS.md). */
const RELATIONAL = /\b(?:what|where|whatever|wherever|whoever)\b|\b(?:stands?|lies|lying|sits?) (?:above|below|beyond|behind)\b|\bopening frame\b|\bout of (?:frame|view)\b|\boff[- ]screen\b/i;
const EQUIPMENT = /\b(?:camera|tripod|dolly|crane|gimbal|lens|viewfinder|steadicam)s?\b/i;

/** Why an intent cannot be drawn as measured, or null. Every reason at once would hide which one to fix; the first is enough. */
export function locationAngleProblem(intent: { readonly kind?: unknown; readonly toward?: unknown; readonly from?: unknown; readonly setting?: unknown; readonly words?: unknown }): string | null {
  if (!LOCATION_ANGLE_KINDS.includes(intent.kind as LocationAngleKind)) {
    const asked = typeof intent.kind === "string" ? intent.kind : "";
    return LOCATION_ANGLES_NOT_OFFERED.some((word) => asked.toLowerCase().includes(word.split(" ")[0]))
      ? `"${asked}" was measured and does not work: the still engine reads a low or high angle as eye level. Use side, closer or reverse.`
      : `An angle is side, closer or reverse.`;
  }
  if (intent.setting !== undefined && intent.setting !== null && !LOCATION_ANGLE_SETTINGS.includes(intent.setting as LocationAngleSetting)) {
    return `A view's setting is "interior" (a room) or "exterior" (out in the open).`;
  }
  const toward = typeof intent.toward === "string" ? intent.toward.trim() : "";
  if (!toward) return "Name the thing in the picture this angle looks toward.";
  if (toward.length > 80) return "Name one thing in the picture, in a few words.";
  if (RELATIONAL.test(toward)) return `"${toward}" is a relation, not a thing. A relation is drawn as something new that satisfies it; name a thing already in the picture.`;
  if (EQUIPMENT.test(toward)) return `"${toward}" names camera equipment, which is drawn as an object. Name a thing in the room.`;
  /* A hyphen or a space is the same word ("low-angle view" sits in a library location's own description). */
  const plain = (words: string) => words.toLowerCase().replace(/['’]/g, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ");
  const lowHigh = LOCATION_ANGLES_NOT_OFFERED.find((word) => plain(toward).includes(plain(word)));
  if (lowHigh) return `"${lowHigh}" was measured and does not work. Name a thing to look toward instead.`;
  /* A view whose own words say where it is seen from (a place's suggested views, MEASURED_REFERENCE §8dv) names no wall. */
  const ownWords = typeof intent.words === "string" && intent.words.trim().length > 0;
  if (intent.kind === "side" && intent.from !== "left" && intent.from !== "right" && !(ownWords && (intent.from === null || intent.from === undefined))) return "A side angle stands beside the left or the right wall.";
  if (intent.kind !== "side" && intent.from !== null && intent.from !== undefined) return "Only a side angle names a wall.";
  return null;
}

/** The thing as a noun phrase that reads after "toward" ("the dead terminal array"), keeping the writer's own article. */
function thing(toward: string): string {
  const words = toward.trim().replace(/[.,;:]+$/, "");
  return /^(?:the|a|an|its|their|his|her)\s/i.test(words) ? words.replace(/^\w/, (first) => first.toLowerCase()) : `the ${words}`;
}

/**
 * The measured wording for one angle. Side and closer are the §8cm instructions with the room's own thing in place of
 * the machine; reverse is the clause the place lane appends to the place's words (§8cl), since it cannot be an edit.
 *
 * An exterior keeps each sentence's shape and changes only the room's nouns: "close to the left wall ... across the
 * floor" becomes "well to the left ... across the ground", and "the far side of the room" becomes "the far side". No
 * wall, floor or room is named, and nothing is negated ("no walls" would draw walls, §8w).
 *
 * "SEEN FROM", NEVER "STANDING", OUTDOORS (MEASURED_REFERENCE §8ct, 2026-11-19). The first exterior wording said
 * "standing well to the right", and over an open path the model drew someone standing there: a man on the path, by
 * the bench, in a doorway, 3 of 3 seeds of the Four Seasons farmhouse. "Seen from well to the right", same plate,
 * same seeds, same package, drew the same side move with nobody in it, 0 of 3, checked at full size. The interior
 * wording keeps its measured "standing close to the … wall" byte for byte.
 */
export function composeLocationAngleInstruction(intent: LocationAngleIntent): string {
  const problem = locationAngleProblem(intent);
  if (problem) throw new Error(problem);
  const target = thing(intent.toward);
  const outdoors = intent.setting === "exterior";
  if (intent.kind === "side") {
    if (intent.from !== "left" && intent.from !== "right") return `Show the same place from a different position, looking toward ${target}.`;
    const other = intent.from === "left" ? "right" : "left";
    return outdoors
      ? `Show the same place from a different position: seen from well to the ${intent.from}, looking diagonally across the ground toward ${target}, which now sits in the ${other} third of the frame.`
      : `Show the same place from a different position: standing close to the ${intent.from} wall, looking diagonally across the floor toward ${target}, which now sits in the ${other} third of the frame.`;
  }
  if (intent.kind === "closer") return `Show the same place from much closer to ${target}, so ${target} fills most of the frame.`;
  return outdoors ? `Seen from the far side, facing ${target}.` : `Seen from the far side of the room, facing ${target}.`;
}

/**
 * Whether a target is a thing the picture's own words name (§8as: the model finds what is in the picture). Case and a
 * leading article are ignored; the words must occur whole.
 */
export function locationAngleTargetNamedIn(toward: string, texts: readonly string[]): boolean {
  const bare = toward.trim().toLowerCase().replace(/^(?:the|a|an|its)\s+/, "").replace(/[.,;:]+$/, "");
  if (!bare) return false;
  const escaped = bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const whole = new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, "u");
  return texts.some((text) => whole.test(text.toLowerCase()));
}
