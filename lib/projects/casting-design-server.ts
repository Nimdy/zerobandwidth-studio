import "server-only";
import { brainChat, type BrainChatOptions, type ChatMsg } from "@/lib/brain/client";
import { castingCardTalkMessages, castingFitMessages, extractJson } from "@/lib/brain/prompts";
import { startRoomPass } from "@/lib/brain/room-pass";
import {
  CASTING_TALK_MAX_CHARS,
  parseCastingCardRevision,
  parseCastingFitNote,
  type CastingDesignDrop,
} from "@/lib/projects/casting-design";
import { DIRECTION_REQUIRED_MESSAGE, storyboardChosenDirection } from "@/lib/projects/directions";
import { activeWorkflowPackageJobForResource } from "@/lib/projects/gpu-job-store";
import {
  ensureStoryboardCastingCandidates,
  getProject,
  pickStoryboardCastingCandidate,
  redesignStoryboardCastingCard,
  reviseStoryboardCastingCard,
  setStoryboardCastingFitNote,
} from "@/lib/projects/store";
import { STORYBOARD_CONCEPT_RESOURCE_TYPE } from "@/lib/projects/storyboard-concept-workflow-package-contract";
import {
  storyboardBoardStyleContract,
  storyboardConceptEngineDefault,
  storyboardConceptEngineHardwareRefusal,
  type StoryboardBoardV1,
  type StoryboardCastingCardV1,
  type StoryboardConceptEngine,
} from "@/lib/projects/storyboard-board-types";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";

/*
 * A CHARACTER OR PLACE, DESIGNED IN CONVERSATION, ON THE SERVER (#169). The
 * artist speaks to one card and the Director rewrites its words; three
 * candidates are prepared for the concept lane's own admission; the artist's
 * pick is recorded. Nothing here draws, and nothing here makes a record
 * official: drawing is the lane's admission, official is the artist's word.
 */

export class CastingDesignError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export interface CastingDesignDependencies {
  readonly brain: (messages: ChatMsg[], options?: BrainChatOptions) => Promise<string>;
  readonly admitted: (conceptId: string) => boolean;
  readonly hardwareProfileId: () => string;
}

const DEFAULTS: CastingDesignDependencies = {
  brain: brainChat,
  admitted: (conceptId) => activeWorkflowPackageJobForResource(STORYBOARD_CONCEPT_RESOURCE_TYPE, conceptId) !== null,
  hardwareProfileId: () => currentRuntimePolicy().id,
};

export const CASTING_TALK_ANSWER_TOKENS = 1_400;
export const CASTING_FIT_ANSWER_TOKENS = 300;

/** The locked look, as one line the casting prompts read. */
export function castingLookLine(board: Pick<StoryboardBoardV1, "styleContract">): string {
  const contract = storyboardBoardStyleContract(board);
  return contract ? [contract.world, contract.staging, contract.filmLook].filter((part) => part.trim().length > 0).join(" ") : "";
}

/** The chosen direction as the casting prompts read it: world, palette with roles, and the cast in its forms. Empty for a look locked by hand. */
export function castingDirectionContext(board: Pick<StoryboardBoardV1, "directions">): string {
  const option = storyboardChosenDirection(board);
  if (!option) return "";
  return [
    `THE CHOSEN DIRECTION: ${option.letter} · ${option.title}. ${option.logline}`,
    `World: ${[option.world.world, option.world.staging, option.world.light].filter(Boolean).join(" ")}`,
    `Film look: ${option.world.filmLook}`,
    option.palette.length > 0 ? `Palette: ${option.palette.map((colour) => `${colour.hex} ${colour.role}`).join("; ")}` : "",
    option.cast.length > 0 ? `Cast in this direction: ${option.cast.map((member) => (member.form ? `${member.name} (${member.form})` : member.name)).join("; ")}` : "",
  ].filter(Boolean).join("\n");
}

async function readCard(projectId: string, cardId: string): Promise<{ readonly board: StoryboardBoardV1; readonly card: StoryboardCastingCardV1 }> {
  const project = await getProject(projectId);
  const board = project?.storyboardBoard;
  if (!project || !board) throw new CastingDesignError("This project has no storyboard board.", 404);
  if (!storyboardBoardStyleContract(board)) throw new CastingDesignError(DIRECTION_REQUIRED_MESSAGE, 409);
  const card = (board.casting ?? []).find((entry) => entry.id === cardId);
  if (!card) throw new CastingDesignError("That card is not on the board.", 404);
  return { board, card };
}

/**
 * The artist speaks to one card; the Director rewrites its words and answers.
 * Refused for an official card (its words are a record's) and when the card
 * changed while the Director was writing (the artist's own edit stands).
 */
export async function talkToCastingCard(
  projectId: string,
  cardId: string,
  message: string,
  overrides: Partial<CastingDesignDependencies> = {},
): Promise<{ readonly board: StoryboardBoardV1; readonly card: StoryboardCastingCardV1; readonly reply: string; readonly dropped: readonly CastingDesignDrop[] }> {
  const deps = { ...DEFAULTS, ...overrides };
  const words = message.trim();
  if (!words) throw new CastingDesignError("Say what it should be.", 400);
  if (words.length > CASTING_TALK_MAX_CHARS) throw new CastingDesignError(`That is ${words.length} characters; the limit is ${CASTING_TALK_MAX_CHARS}.`, 400);
  const { board, card } = await readCard(projectId, cardId);
  if (card.officialId !== null) throw new CastingDesignError(`${card.name} is official: the record's words are the library's now. Design a new one instead to change it.`, 409);
  if (card.status === "dropped") throw new CastingDesignError("That card was dropped.", 409);
  const messages = castingCardTalkMessages({
    card: { kind: card.kind, name: card.name, role: card.role, form: card.form ?? null, subject: card.subject ?? "", description: card.description, picture: card.picture, bibleQuote: card.bibleQuote ?? null },
    look: castingLookLine(board),
    direction: castingDirectionContext(board),
    conversation: card.conversation ?? [],
    message: words,
  });
  const pass = startRoomPass({ pass: "casting-design", projectId }, { brain: deps.brain });
  const dropped: CastingDesignDrop[] = [];
  let parsed: ReturnType<typeof parseCastingCardRevision> = null;
  for (let attempt = 1; attempt <= 2 && !parsed; attempt += 1) {
    pass.attempt(attempt);
    try {
      parsed = parseCastingCardRevision(extractJson<Record<string, unknown>>(await pass.chat(messages, { json: true, temperature: 0.7, maxTokens: CASTING_TALK_ANSWER_TOKENS, timeoutMs: 600_000 })), card);
      if (!parsed) dropped.push({ what: `attempt ${attempt}`, reason: "no reply, or the card lost its description or picture" });
    } catch (error) {
      dropped.push({ what: `attempt ${attempt}`, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  if (!parsed) {
    pass.finish({ status: "thin", summary: `${card.name}: no revision`, dropped });
    throw new CastingDesignError("The Director could not rewrite that card just now. Nothing changed; say it again.", 502);
  }
  dropped.push(...parsed.dropped);
  const at = new Date().toISOString();
  const { reply, ...fields } = parsed.revision;
  /*
   * SAID, NOT DONE (measured on the Spark, 2026-09-15): the 4B brain replied
   * "Updated Zero to match the manifest" and returned the card's words exactly
   * as they were. The reply is kept verbatim; the artist is also told plainly
   * that nothing on the card changed.
   */
  if (fields.role === card.role && fields.subject === (card.subject ?? "") && fields.description === card.description && fields.picture === card.picture) {
    dropped.push({ what: "the card's words", reason: "the Director's answer left them exactly as they were; say what should change, or edit the words" });
  }
  const revised = await reviseStoryboardCastingCard(projectId, cardId, fields, {
    turns: [{ from: "artist", text: words, at }, { from: "director", text: reply, at }],
    expectedUpdatedAt: card.updatedAt,
  });
  if (revised.outcome !== "revised") {
    pass.finish({ status: "thin", summary: `${card.name}: not saved (${revised.outcome})`, result: { reply }, dropped });
    throw new CastingDesignError(revised.outcome === "stale"
      ? "The card changed while the Director was writing, so your edit stands. Say it again to have the Director read the new words."
      : revised.outcome === "official" ? `${card.name} became official meanwhile.` : "That card is no longer on the board.", revised.outcome === "missing" ? 404 : 409);
  }
  pass.finish({ status: "ok", summary: `${card.name}: ${reply}`.slice(0, 300), result: { reply, subject: fields.subject }, dropped });
  return { board: revised.board, card: revised.card, reply, dropped };
}

/** The artist's own words on a card, no brain. */
export async function editCastingCardWords(
  projectId: string,
  cardId: string,
  words: { readonly role?: string; readonly subject?: string; readonly description?: string; readonly picture?: string },
): Promise<{ readonly board: StoryboardBoardV1; readonly card: StoryboardCastingCardV1 }> {
  await readCard(projectId, cardId);
  if (words.description !== undefined && !words.description.trim()) throw new CastingDesignError("The description cannot be empty.", 400);
  if (words.picture !== undefined && !words.picture.trim()) throw new CastingDesignError("The picture words cannot be empty.", 400);
  const revised = await reviseStoryboardCastingCard(projectId, cardId, words);
  if (revised.outcome === "revised") return { board: revised.board, card: revised.card };
  throw new CastingDesignError(revised.outcome === "official" ? "That card is official; its words are the record's now." : revised.outcome === "dropped" ? "That card was dropped." : "That card is not on the board.", revised.outcome === "missing" ? 404 : 409);
}

/**
 * A card's three candidates, prepared for the concept lane with the engine
 * named or this machine's default; one whose weights are not here is refused
 * by name. Returns the candidates in order and the ones that need a Run.
 */
export async function castingCandidateConcepts(
  projectId: string,
  cardId: string,
  request: { readonly engine?: StoryboardConceptEngine; readonly redraw?: boolean; readonly index?: number },
  overrides: Partial<CastingDesignDependencies> = {},
): Promise<{ readonly board: StoryboardBoardV1; readonly conceptIds: readonly string[]; readonly toDraw: readonly string[]; readonly engine: StoryboardConceptEngine }> {
  const deps = { ...DEFAULTS, ...overrides };
  const { board } = await readCard(projectId, cardId);
  const profile = deps.hardwareProfileId();
  const engine = request.engine ?? storyboardConceptEngineDefault(profile);
  const refusal = storyboardConceptEngineHardwareRefusal(engine, profile);
  if (refusal) throw new CastingDesignError(refusal, 409);
  const contract = storyboardBoardStyleContract(board)!;
  const ensured = await ensureStoryboardCastingCandidates(projectId, cardId, { filmLook: contract.filmLook, tags: contract.tags }, {
    engine,
    redraw: request.redraw === true,
    ...(request.index !== undefined ? { index: request.index } : {}),
    admitted: deps.admitted,
  });
  if (ensured.outcome === "ready") return { board: ensured.board, conceptIds: ensured.conceptIds, toDraw: ensured.toDraw, engine };
  throw new CastingDesignError(ensured.outcome === "official" ? "That card is official already." : ensured.outcome === "dropped" ? "That card was dropped." : "That card is not on the board.", ensured.outcome === "missing" ? 404 : 409);
}

export async function pickCastingCandidate(projectId: string, cardId: string, conceptId: string): Promise<{ readonly board: StoryboardBoardV1 }> {
  await readCard(projectId, cardId);
  const picked = await pickStoryboardCastingCandidate(projectId, cardId, conceptId);
  if (picked.outcome === "picked") return { board: picked.board };
  const message: Record<Exclude<typeof picked.outcome, "picked">, string> = {
    missing: "That card is not on the board.",
    official: "That card is official already.",
    "not-a-candidate": "That picture is not one of this card's candidates.",
    "not-drawn": "That candidate is not drawn yet, or is being drawn again.",
  };
  throw new CastingDesignError(message[picked.outcome], picked.outcome === "missing" ? 404 : 409);
}

export async function redesignCastingCard(projectId: string, cardId: string): Promise<{ readonly board: StoryboardBoardV1 }> {
  await readCard(projectId, cardId);
  const result = await redesignStoryboardCastingCard(projectId, cardId);
  if (result.outcome === "redesigning") return { board: result.board };
  throw new CastingDesignError(result.outcome === "missing" ? "That card is not on the board." : "Only a card placed from the library is designed anew this way.", result.outcome === "missing" ? 404 : 409);
}

/**
 * The Director's fit note for each library card on the board that has none:
 * one short call each, in order. A failed call leaves that card without a
 * note and says why; it never stops the others.
 */
export async function writeCastingFitNotes(
  projectId: string,
  records: readonly { readonly cardId: string; readonly kind: "character" | "place"; readonly name: string; readonly description: string }[],
  overrides: Partial<CastingDesignDependencies> = {},
): Promise<{ readonly written: number; readonly dropped: readonly CastingDesignDrop[] }> {
  const deps = { ...DEFAULTS, ...overrides };
  if (records.length === 0) return { written: 0, dropped: [] };
  const project = await getProject(projectId);
  const board = project?.storyboardBoard;
  if (!board) return { written: 0, dropped: [] };
  const pass = startRoomPass({ pass: "casting-design", projectId }, { brain: deps.brain });
  const dropped: CastingDesignDrop[] = [];
  let written = 0;
  for (const record of records) {
    const card = (board.casting ?? []).find((entry) => entry.id === record.cardId);
    try {
      const fit = parseCastingFitNote(extractJson<Record<string, unknown>>(await pass.chat(castingFitMessages({
        record: { kind: record.kind, name: record.name, description: record.description },
        bibleQuote: card?.bibleQuote ?? null,
        look: castingLookLine(board),
        direction: castingDirectionContext(board),
      }), { json: true, temperature: 0.5, maxTokens: CASTING_FIT_ANSWER_TOKENS, timeoutMs: 300_000 })));
      if (!fit) { dropped.push({ what: `${record.name}'s fit note`, reason: "empty answer" }); continue; }
      if (await setStoryboardCastingFitNote(projectId, record.cardId, fit)) written += 1;
    } catch (error) {
      dropped.push({ what: `${record.name}'s fit note`, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  pass.finish({ status: written > 0 ? "ok" : "thin", summary: `fit notes: ${written} of ${records.length}`, dropped });
  return { written, dropped };
}
