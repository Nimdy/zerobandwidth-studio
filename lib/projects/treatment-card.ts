/**
 * THE TREATMENT CARD: the treatment read back as one card before a scene is
 * written -- a logline, four key frames, the emotional arc by movement, and
 * the palette with what each colour is FOR.
 *
 * The owner, 2026-09-02, holding up the reference product's card: "this is
 * the level of detail I am expecting and I am not seeing it." The board's
 * writers were being handed the treatment whole and converging on its
 * strongest image; a card is the Director's reading of it, small enough to
 * sit on the table and be argued with, and it is what the outline and the
 * panel writers are handed as context afterwards. The scenes are written FROM
 * the card's arc, in order, and a key frame is placed in the scene that owns
 * it.
 *
 * Distinct from the "story card" the style stage draws (the lead panel in a
 * candidate look, brief stage 3): that is a PICTURE proving a style; this is
 * WORDS reading a treatment. Neither is a library entry.
 *
 * Pure apart from the injected brain call. Nothing here writes.
 */
import { createHash } from "node:crypto";
import { extractJson, treatmentCardMessages } from "@/lib/brain/prompts";
import type { WorldConceptPiece } from "./world-concepts";
import { STORYBOARD_PLANNING_WORDS_MAX_CHARS } from "./storyboard-board-types";
import type {
  StoryboardTreatmentCardBeatV1,
  StoryboardTreatmentCardColourV1,
  StoryboardTreatmentCardFrameV1,
  StoryboardTreatmentCardV1,
} from "./storyboard-board-types";

export const TREATMENT_CARD_FRAME_COUNT = 4;
export const TREATMENT_CARD_MIN_BEATS = 1;
export const TREATMENT_CARD_MAX_BEATS = 12;
export const TREATMENT_CARD_MIN_COLOURS = 1;
export const TREATMENT_CARD_MAX_COLOURS = 6;
/**
 * The words a card is designed from, whole; a treatment past this is cut at a
 * sentence by the caller, which records how much it read (#151). One number
 * with the other planning passes, owned by the board types.
 */
export const TREATMENT_CARD_MAX_WORDS_CHARS = STORYBOARD_PLANNING_WORDS_MAX_CHARS;

export type TreatmentCardDraft = Omit<StoryboardTreatmentCardV1, "version" | "createdAt">;

function line(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

function frame(raw: unknown): StoryboardTreatmentCardFrameV1 | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const title = line(value.title, 60);
  const picture = line(value.picture, 700);
  /* Concise pictures are valid; both fields must still be nonempty text. */
  if (!title || !picture) return null;
  return { title, picture };
}

function beat(raw: unknown): StoryboardTreatmentCardBeatV1 | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const movement = line(value.movement, 80);
  const emotion = line(value.emotion, 120);
  const seconds = typeof value.seconds === "number" && Number.isFinite(value.seconds) && value.seconds >= 0
    ? Math.round(value.seconds * 10) / 10
    : null;
  if (!movement || !emotion) return null;
  return { movement, emotion, seconds };
}

const HEX = /^#?([0-9a-f]{6})$/i;

function colour(raw: unknown): StoryboardTreatmentCardColourV1 | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const match = typeof value.hex === "string" ? HEX.exec(value.hex.trim()) : null;
  const role = line(value.role, 100);
  if (!match || !role) return null;
  return { hex: `#${match[1].toLowerCase()}`, role };
}

/**
 * A card, or null when required fields are missing or malformed. Exactly four frames (the first
 * four of more), the arc in the order given, the palette normalised to
 * lower-case six-digit hex so two cards for one treatment compare by value.
 */
export function parseTreatmentCard(
  raw: unknown,
  sourceSha256: string,
  /** The file's length: a movement that starts after the song ends has no time (2026-09-04, transcendence at 190 s on a 172.7 s file). */
  bounds: { readonly targetSeconds?: number | null } = {},
): TreatmentCardDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const end = typeof bounds.targetSeconds === "number" && Number.isFinite(bounds.targetSeconds) && bounds.targetSeconds > 0 ? bounds.targetSeconds : null;
  const logline = line(value.logline, 240);
  const thinking = line(value.thinking, 900);
  const frames = (Array.isArray(value.frames) ? value.frames : []).map(frame)
    .filter((entry): entry is StoryboardTreatmentCardFrameV1 => entry !== null)
    .slice(0, TREATMENT_CARD_FRAME_COUNT);
  const arc = (Array.isArray(value.arc) ? value.arc : []).map(beat)
    .map((entry) => (entry && end !== null && entry.seconds !== null && entry.seconds > end ? { ...entry, seconds: null } : entry))
    .filter((entry): entry is StoryboardTreatmentCardBeatV1 => entry !== null)
    .slice(0, TREATMENT_CARD_MAX_BEATS);
  const seen = new Set<string>();
  const palette = (Array.isArray(value.palette) ? value.palette : []).map(colour)
    .filter((entry): entry is StoryboardTreatmentCardColourV1 => entry !== null)
    .filter((entry) => (seen.has(entry.hex) ? false : (seen.add(entry.hex), true)))
    .slice(0, TREATMENT_CARD_MAX_COLOURS);
  if (!logline) return null;
  if (frames.length < TREATMENT_CARD_FRAME_COUNT) return null;
  if (arc.length < TREATMENT_CARD_MIN_BEATS) return null;
  if (palette.length < TREATMENT_CARD_MIN_COLOURS) return null;
  return { logline, frames, arc, palette, thinking, sourceSha256 };
}

export function treatmentCardSourceSha256(words: string): string {
  return createHash("sha256").update(words.trim(), "utf8").digest("hex");
}

/**
 * One brain call, retried once for missing or malformed required fields.
 * A concise card or a one-colour palette does not require a retry.
 */
export async function designTreatmentCard(input: {
  readonly words: string;
  readonly piece: WorldConceptPiece;
  /** The locked look's world sentence, so the palette is the look's and not a second one. */
  readonly look: string;
  readonly chat: (messages: ReturnType<typeof treatmentCardMessages>) => Promise<string>;
  /** Numbers the attempt for the pass record, when one is kept. */
  readonly attempt?: (n: number) => void;
}): Promise<TreatmentCardDraft | null> {
  const words = input.words.trim();
  if (!words) return null;
  const sourceSha256 = treatmentCardSourceSha256(words);
  const messages = treatmentCardMessages({ words, piece: input.piece, look: input.look });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      input.attempt?.(attempt + 1);
      const reply = await input.chat(messages);
      const card = parseTreatmentCard(extractJson<Record<string, unknown>>(reply), sourceSha256, { targetSeconds: input.piece.targetSeconds ?? null });
      if (card) return card;
    } catch {
      /* a thrown answer is a thin answer: try once more */
    }
  }
  return null;
}

function clock(seconds: number | null): string {
  if (seconds === null) return "";
  const whole = Math.round(seconds);
  return ` (${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")})`;
}

/**
 * The card as both WRITERS read it. Colour and its authored role travel
 * together; the panel writer must not lose the artist's palette.
 */
export function treatmentCardContext(
  card: Pick<StoryboardTreatmentCardV1, "logline" | "frames" | "arc" | "palette">,
  audience: "outline" | "panels",
): string {
  const lines = [
    "THE TREATMENT CARD, which the piece is written from:",
    `Logline: ${card.logline}`,
    "Emotional arc, in order" + (audience === "outline" ? " -- the scenes are these movements:" : ":"),
    ...card.arc.map((entry, index) => `  ${index + 1}. ${entry.movement}${clock(entry.seconds)} -- ${entry.emotion}`),
    "Key frames, each owned by the scene it belongs to:",
    ...card.frames.map((entry, index) => `  ${index + 1}. ${entry.title}: ${entry.picture}`),
  ];
  lines.push("Palette, with what each colour is for:");
  lines.push(...card.palette.map((entry) => `  ${entry.hex} -- ${entry.role}`));
  return lines.join("\n");
}
