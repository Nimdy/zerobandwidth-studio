/**
 * THE CASTING ROOM (#130): the Director proposes the PEOPLE the piece names
 * and the PLACES it needs, under the locked look, as cards the artist reads
 * before anything is drawn or created. Proofs and official records come
 * later and only on the artist's word.
 *
 * The owner, 2026-09-03: "oh you want a char added here is a concept... you
 * like this char... cool create it officially so it can be locked into the
 * sketches and designs and the same with locations" -- and "get all the
 * styling locked and colors and design and everything else solid" first.
 *
 * Bounded by the cast policy: a nobody piece proposes no person at all, a
 * single piece one, an ensemble two. Names the library already holds are not
 * proposed again; the piece casts them. Pure apart from the injected brain
 * call. Nothing here writes.
 */
import { castingCritiqueMessages, castingProposalMessages, extractJson } from "@/lib/brain/prompts";
import type { CastPolicy } from "./cast-policy";
import { CAST_POLICY_LIMIT } from "./cast-policy";
import type { WorldConceptPiece } from "./world-concepts";

export const CASTING_MAX_PLACES = 4;
// A concise explicit design is still a design. Nonempty fields and the size
// caps validate the record; word counts cannot judge the artist's intention.
export const CASTING_MIN_DESCRIPTION_WORDS = 1;
export const CASTING_MIN_PICTURE_WORDS = 1;

export type CastingConceptKind = "character" | "place";

/**
 * WHO IS CALLING THE BRAIN. The route budgets the answer by role: the first
 * critic's read on Current Between Us was right in every sentence and lost,
 * because its answer (the critique plus five cards written back) ran past
 * the designer's 1,800-token budget and the JSON broke at the cut. The
 * critic needs room for the whole proposal and its reasoning.
 */
export type CastingRoomRole = "designer" | "critic";
/** Answer budgets by role, in tokens; the route applies them. */
export const CASTING_ROOM_ANSWER_TOKENS: Readonly<Record<CastingRoomRole, number>> = { designer: 2_400, critic: 3_600 };

export interface CastingConcept {
  readonly kind: CastingConceptKind;
  readonly name: string;
  /** What they are in the piece, one sentence. */
  readonly role: string;
  /** Physical, in the vendor's terms for a person; materials, scale and light for a place. */
  readonly description: string;
  /** The proof's picture prompt, under the locked look; no camera words, no text in frame. */
  readonly picture: string;
  /** What the picture is of, without the name (#169); present when the Director wrote one. */
  readonly subject?: string;
}

function line(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, max) : "";
}

const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

function concept(raw: unknown, kind: CastingConceptKind): CastingConcept | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const name = line(value.name, 60);
  const role = line(value.role, 200);
  const description = line(value.description, 1_200);
  const picture = line(value.picture, 700);
  if (!name || !role) return null;
  if (words(description) < CASTING_MIN_DESCRIPTION_WORDS) return null;
  if (words(picture) < CASTING_MIN_PICTURE_WORDS) return null;
  const subject = line(value.subject, 160);
  return { kind, name, role, description, picture, ...(subject ? { subject } : {}) };
}

/**
 * The answer against the policy and the library. People past the cast limit
 * are dropped from the end; a name the library holds, or a duplicate, is
 * dropped; places are capped. Missing or malformed required fields refuse;
 * a short description or picture remains available for artist review.
 */
export interface CastingDrop {
  readonly what: string;
  readonly reason: string;
}

/** A name the brain gave that the library already holds: the piece casts that record, not a new card. */
export interface CastingLibraryName {
  readonly kind: CastingConceptKind;
  readonly name: string;
}

export function parseCastingProposal(
  raw: unknown,
  bounds: { readonly castLimit: number; readonly existingNames?: readonly string[] },
): { readonly people: readonly CastingConcept[]; readonly places: readonly CastingConcept[]; readonly library: readonly CastingLibraryName[]; readonly thinking: string; readonly dropped: readonly CastingDrop[] } {
  const dropped: CastingDrop[] = [];
  const empty = { people: [], places: [], library: [], thinking: "", dropped: [{ what: "the answer", reason: "not an object" }] };
  if (!raw || typeof raw !== "object") return empty;
  const value = raw as Record<string, unknown>;
  const existing = new Set((bounds.existingNames ?? []).map((name) => name.trim().toLowerCase()).filter(Boolean));
  const taken = new Set(existing);
  const library: CastingLibraryName[] = [];
  const keep = (list: unknown, kind: CastingConceptKind, max: number): CastingConcept[] => {
    const out: CastingConcept[] = [];
    for (const entry of Array.isArray(list) ? list : []) {
      const named = entry && typeof entry === "object" ? line((entry as Record<string, unknown>).name, 60) || "(unnamed)" : "(unnamed)";
      /* The cap is checked BEFORE a card is kept, so a limit of zero keeps nobody. EVERY drop says why: that is the record. */
      if (out.length >= max) { dropped.push({ what: `${kind} ${named}`, reason: max === 0 ? "nobody appears in this piece" : `past the limit of ${max}` }); continue; }
      /*
       * A LIBRARY NAME IS CAST, NOT DROPPED (2026-09-14). The designer is told
       * "the piece casts them", but a named library record was only dropped,
       * so CODING REALITY's Bandwidth fell off the board with nothing saying
       * the piece still needs her. The name is kept for the route to place the
       * library record itself; no new card is designed for it.
       */
      const namedKey = named.toLowerCase();
      if (existing.has(namedKey)) {
        if (!library.some((hit) => hit.name.toLowerCase() === namedKey)) library.push({ kind, name: named });
        dropped.push({ what: `${kind} ${named}`, reason: "already in the library; the piece casts the library record" });
        continue;
      }
      const parsed = concept(entry, kind);
      if (!parsed) { dropped.push({ what: `${kind} ${named}`, reason: "invalid card: name, role, description and picture must be nonempty text" }); continue; }
      const key = parsed.name.toLowerCase();
      if (taken.has(key)) { dropped.push({ what: `${kind} ${parsed.name}`, reason: "proposed twice" }); continue; }
      taken.add(key);
      out.push(parsed);
    }
    return out;
  };
  return {
    people: keep(value.people, "character", Math.max(0, bounds.castLimit)),
    places: keep(value.places, "place", CASTING_MAX_PLACES),
    library,
    thinking: line(value.thinking, 900),
    dropped,
  };
}

export async function designCastingConcepts(input: {
  readonly words: string;
  /** The treatment card as the panel writer reads it, or empty. */
  readonly card: string;
  readonly piece: WorldConceptPiece;
  readonly castPolicy: CastPolicy;
  /** The locked look's world and film look, so every card is designed inside it. */
  readonly look: string;
  readonly existingCharacters: readonly string[];
  readonly existingLocations: readonly string[];
  /** The brain, told which role is calling: the critic writes the whole proposal back with its critique and needs the larger answer. */
  readonly chat: (messages: ReturnType<typeof castingProposalMessages>, role: CastingRoomRole) => Promise<string>;
  /** Numbers the attempt for the pass record, when one is kept. */
  readonly attempt?: (n: number) => void;
  /** The chosen direction's world, palette and cast forms (#169); `words` is then the Bible's brief. */
  readonly direction?: string;
  /** The critic's second read (#128 step 4); on by default, off only for a test of the draft alone. */
  readonly critic?: boolean;
}): Promise<ReturnType<typeof parseCastingProposal>> {
  const text = input.words.trim();
  const castLimit = CAST_POLICY_LIMIT[input.castPolicy];
  if (!text) return { people: [], places: [], library: [], thinking: "", dropped: [] };
  const messages = castingProposalMessages({
    words: text,
    card: input.card,
    piece: input.piece,
    castLimit,
    look: input.look,
    existingCharacters: input.existingCharacters,
    existingLocations: input.existingLocations,
    ...(input.direction ? { direction: input.direction } : {}),
  });
  let last: ReturnType<typeof parseCastingProposal> = { people: [], places: [], library: [], thinking: "", dropped: [] };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      input.attempt?.(attempt + 1);
      const reply = await input.chat(messages, "designer");
      last = parseCastingProposal(extractJson<Record<string, unknown>>(reply), {
        castLimit,
        existingNames: [...input.existingCharacters, ...input.existingLocations],
      });
      if (last.places.length > 0 || last.people.length > 0 || last.library.length > 0) {
        return input.critic === false ? last : critiqueCastingProposal(last, { ...input, castLimit, text });
      }
    } catch (cause) {
      /* a thrown answer is a thin answer: once more, and the reason is kept */
      last = { ...last, dropped: [...last.dropped, { what: `attempt ${attempt + 1}`, reason: cause instanceof Error ? cause.message : String(cause) }] };
    }
  }
  return last;
}

/**
 * THE CRITIC'S READ (#128 step 4, 2026-09-03). The draft goes back to the
 * brain in a second role that reads every card as the picture model will and
 * returns the proposal revised, its critique first. The revision stands when
 * it keeps at least the draft's people and one place; a thin or thrown
 * revision leaves the draft standing and says so in the drops, so a bad
 * second read can never cost the artist the first. Both calls are on the
 * pass record with their answers; the board shows the critic's thinking.
 */
async function critiqueCastingProposal(
  draft: ReturnType<typeof parseCastingProposal>,
  input: {
    readonly castLimit: number;
    readonly text: string;
    readonly card: string;
    readonly look: string;
    readonly existingCharacters: readonly string[];
    readonly existingLocations: readonly string[];
    readonly direction?: string;
    readonly chat: (messages: ReturnType<typeof castingProposalMessages>, role: CastingRoomRole) => Promise<string>;
  },
): Promise<ReturnType<typeof parseCastingProposal>> {
  try {
    const reply = await input.chat(castingCritiqueMessages({
      proposal: { people: draft.people, places: draft.places, thinking: draft.thinking },
      castLimit: input.castLimit,
      look: input.look,
      card: input.card,
      words: input.text,
      ...(input.direction ? { direction: input.direction } : {}),
    }), "critic");
    const revised = parseCastingProposal(extractJson<Record<string, unknown>>(reply), {
      castLimit: input.castLimit,
      existingNames: [...input.existingCharacters, ...input.existingLocations],
    });
    const holds = revised.people.length >= draft.people.length && revised.places.length >= Math.min(1, draft.places.length);
    if (!holds) {
      return { ...draft, dropped: [...draft.dropped, { what: "the critic's revision", reason: `thin (${revised.people.length} people, ${revised.places.length} places against the draft's ${draft.people.length} and ${draft.places.length}); the draft stands` }] };
    }
    const library = [...draft.library];
    for (const hit of revised.library) if (!library.some((kept) => kept.name.toLowerCase() === hit.name.toLowerCase())) library.push(hit);
    return {
      people: revised.people,
      places: revised.places,
      library,
      thinking: revised.thinking ? `CRITIC: ${revised.thinking}`.slice(0, 900) : draft.thinking,
      dropped: [...draft.dropped, ...revised.dropped],
    };
  } catch (cause) {
    return { ...draft, dropped: [...draft.dropped, { what: "the critic's revision", reason: `${cause instanceof Error ? cause.message : String(cause)}; the draft stands` }] };
  }
}
