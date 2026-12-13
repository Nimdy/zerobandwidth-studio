import type { ComfyRef } from "./types";
import { validatePromptText } from "./prompt-text";
import { isStillLocationViewId, type StillLocationViewId } from "./still-location-view";

/** Artist decisions are proposals until the exact instruction and inputs are accepted. */
export type StillReferenceView = "source" | "body" | "side" | "back";
export type StillInputOrigin =
  | { readonly kind: "drawing"; readonly panelId: string; readonly runId: string }
  | { readonly kind: "character"; readonly characterId: string; readonly view: StillReferenceView }
  | { readonly kind: "plate"; readonly shotId: string; readonly runId: string | null }
  /**
   * A board place's picture. No `view` is its wide, as every direction stored
   * before angles bound it; `view` names one of its kept angles, frozen on the
   * project's descriptor (`locationDescriptors[id].views`), by its slot
   * (2026-11-17). A direction that names a view binds that view's bytes, is
   * stale when they change, and never falls back to the wide. Since
   * 2026-11-18 `view` may also be a COVERAGE view's id (the Lab Run that drew
   * it, frozen on `locationDescriptors[id].coverage`), bound the same way; a
   * direction that names a slot or no view reads exactly as before.
   */
  | { readonly kind: "location"; readonly locationId: string; readonly view?: StillLocationViewId }
  /**
   * A LANDING'S COMPOSITION (MEASURED_REFERENCE §8bw): the accepted still of
   * the shot BEFORE this one in its scene, by that shot and the Run that drew
   * it, hash-bound to its bytes like every input. Unlike a plate, which is
   * this shot's own still and frozen at acceptance, it stays bound to the
   * opening it was taken from: when the opening's still is redrawn the
   * direction is stale (`stillDirectionInputConflict`). Added 2026-09-25;
   * every direction stored before it parses exactly as it did.
   */
  | { readonly kind: "landing"; readonly shotId: string; readonly runId: string };
export interface StillDirectionInput {
  readonly role: "composition" | "identity";
  readonly origin: StillInputOrigin;
  readonly ref: ComfyRef;
  readonly sha256: string;
  readonly byteLength: number;
}
export type StillTreatment =
  | { readonly mode: "reference"; readonly referenceInputIndex: 0 | 1; readonly text: string }
  | { readonly mode: "custom"; readonly text: string };
export interface StillDirectionDraft {
  readonly version: 1;
  /**
   * `locationId` names which board place a location composition uses. Optional
   * so earlier drafts (one place per board) still parse; a draft is never a
   * stored snapshot, and the accepted input records the place either way.
   */
  readonly composition: { readonly source: "words" | "drawing" | "plate" | "accepted-plate" | "location" | "landing"; readonly text: string; readonly locationId?: string;
    /** A location composition's kept angle (a slot, or a coverage view's id), named with its place; absent is the wide (2026-11-17). */
    readonly view?: StillLocationViewId };
  readonly identities: readonly { readonly characterId: string; readonly view: StillReferenceView }[];
  readonly subjectText: string;
  readonly treatment: StillTreatment;
  readonly exactInstruction: string;
}
export interface StillDirection {
  readonly version: 1;
  readonly exactInstruction: string;
  readonly inputs: readonly StillDirectionInput[];
  readonly treatment: StillTreatment;
  readonly compositionText: string;
  readonly subjectText: string;
  readonly revision: string;
  readonly acceptedAt: string;
}
export type StillDirectionContent = Omit<StillDirection, "revision" | "acceptedAt">;
const SHA = /^[a-f0-9]{64}$/;
const VIEWS = new Set(["source", "body", "side", "back"]);
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function keys(value: unknown, expected: readonly string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}
function id(value: unknown): value is string { return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_-]{0,199}$/.test(value); }
function text(value: unknown): value is string { return validatePromptText(value) === null; }
function ref(value: unknown): value is ComfyRef {
  return keys(value, ["filename", "subfolder", "type"])
    && typeof value.filename === "string" && /^[^/\\\x00-\x1f]+\.(png|jpe?g|webp)$/i.test(value.filename)
    && !value.filename.includes("..") && typeof value.subfolder === "string"
    && !value.subfolder.startsWith("/") && !value.subfolder.includes("\\")
    && !value.subfolder.split("/").includes("..") && !/[\x00-\x1f]/.test(value.subfolder)
    && ["input", "output"].includes(value.type as string);
}
function treatment(value: unknown, inputCount: number): value is StillTreatment {
  if (!record(value) || !text(value.text)) return false;
  return value.mode === "custom" ? keys(value, ["mode", "text"])
    : value.mode === "reference" && keys(value, ["mode", "referenceInputIndex", "text"])
      && (value.referenceInputIndex === 0 || value.referenceInputIndex === 1) && value.referenceInputIndex < inputCount;
}
function origin(value: unknown, role: unknown): value is StillInputOrigin {
  if (!record(value)) return false;
  if (value.kind === "character") return role === "identity" && keys(value, ["kind", "characterId", "view"])
    && id(value.characterId) && VIEWS.has(value.view as string);
  if (value.kind === "drawing") return role === "composition" && keys(value, ["kind", "panelId", "runId"])
    && id(value.panelId) && id(value.runId);
  if (value.kind === "location") {
    const view = value.view;
    return role === "composition"
      && (keys(value, ["kind", "locationId"]) || (keys(value, ["kind", "locationId", "view"]) && isStillLocationViewId(view)))
      && id(value.locationId);
  }
  if (value.kind === "landing") return role === "composition" && keys(value, ["kind", "shotId", "runId"])
    && id(value.shotId) && id(value.runId);
  return role === "composition" && value.kind === "plate" && keys(value, ["kind", "shotId", "runId"])
    && id(value.shotId) && (value.runId === null || id(value.runId));
}
/**
 * THREE reference images, raised from two on 2026-09-19.
 *
 * The two-image ceiling was OURS, not the model's, and it cost the product its
 * most ordinary shot: two characters in a place. At two, a two-hander got the
 * location OR the second character, never both -- the shipped `03-two-shot`
 * bound two identities and NO location, so its room came from words alone.
 *
 * Raised on measured evidence, not on principle. A raw-ComfyUI run of the
 * vendor klein graph extended by exactly the five nodes the vendor uses per
 * reference carried a location plate and both characters, and beat the
 * two-reference pipeline on both faces (.804/.772 against .699/.598), in
 * 150-260s with 31 GB free on the Spark (MEASURED_REFERENCE 8o).
 *
 * The identity ceiling stays at TWO on purpose: three characters in one still
 * has never been measured here, and Image 1 is the place whenever a composition
 * reference is bound. Raising it is a separate decision with its own evidence.
 */
export const MAX_STILL_DIRECTION_INPUTS = 3;
export const MAX_STILL_DIRECTION_IDENTITIES = 2;

export function parseStillDirection(value: unknown): StillDirection | null {
  if (!keys(value, ["version", "exactInstruction", "inputs", "treatment", "compositionText", "subjectText", "revision", "acceptedAt"])
    || value.version !== 1 || validatePromptText(value.exactInstruction, "executable") !== null
    || !text(value.compositionText) || !text(value.subjectText)
    || typeof value.revision !== "string" || !SHA.test(value.revision)
    || typeof value.acceptedAt !== "string" || !Number.isFinite(Date.parse(value.acceptedAt))
    || !Array.isArray(value.inputs) || value.inputs.length > MAX_STILL_DIRECTION_INPUTS || !treatment(value.treatment, value.inputs.length)) return null;
  const identities = new Set<string>();
  for (const [index, input] of value.inputs.entries()) {
    if (!keys(input, ["role", "origin", "ref", "sha256", "byteLength"])
      || !origin(input.origin, input.role) || !ref(input.ref)
      || typeof input.sha256 !== "string" || !SHA.test(input.sha256)
      || !Number.isSafeInteger(input.byteLength) || (input.byteLength as number) <= 0) return null;
    if (input.role === "composition" && index !== 0) return null;
    if (input.origin.kind === "character") {
      if (identities.has(input.origin.characterId)) return null;
      identities.add(input.origin.characterId);
    }
  }
  return value as unknown as StillDirection;
}
export function parseStillDirectionDraft(value: unknown): StillDirectionDraft | null {
  if (!keys(value, ["version", "composition", "identities", "subjectText", "treatment", "exactInstruction"])
    || value.version !== 1
    || !(keys(value.composition, ["source", "text"])
      || (keys(value.composition, ["source", "text", "locationId"]) && value.composition.source === "location" && id(value.composition.locationId))
      || (keys(value.composition, ["source", "text", "locationId", "view"]) && value.composition.source === "location" && id(value.composition.locationId)
        && isStillLocationViewId(value.composition.view)))
    || !["words", "drawing", "plate", "accepted-plate", "location", "landing"].includes(value.composition.source as string)
    || !text(value.composition.text) || !text(value.subjectText) || !text(value.exactInstruction)
    || !Array.isArray(value.identities) || value.identities.length > MAX_STILL_DIRECTION_IDENTITIES) return null;
  const ids = new Set<string>();
  for (const identity of value.identities) {
    if (!keys(identity, ["characterId", "view"]) || !id(identity.characterId) || !VIEWS.has(identity.view as string) || ids.has(identity.characterId)) return null;
    ids.add(identity.characterId);
  }
  const inputCount = value.identities.length + (value.composition.source === "words" ? 0 : 1);
  if (inputCount > MAX_STILL_DIRECTION_INPUTS || !treatment(value.treatment, inputCount)) return null;
  return value as unknown as StillDirectionDraft;
}

/**
 * WHAT IMAGE 1 IS, when a composition reference is bound.
 *
 * Shared so the artist's Draft button and the default draft cannot drift into two
 * different sentences for the same role. MEASURED 2026-09-19: a location-bound
 * close-up whose instruction named NEITHER image rendered the subject as a
 * cut-out pasted on the room -- his studio lighting, the room's light nowhere on
 * him. Adding this one line put the lamp's light and the table's shadow into the
 * frame and lit him by the room. "keep its layout, light, and surfaces" is doing
 * the work; the light half is the half that shows.
 */
export function stillCompositionLine(source: StillDirectionDraft["composition"]["source"]): string | null {
  /*
   * A LANDING SAYS NOTHING ABOUT ITS IMAGE. It is an edit of the opening's
   * still, and the measured edit (§8bw) bound only the change and what stays
   * (`composeLandingInstruction`); §8k measured picture-talk drawing pictures.
   */
  if (source === "words" || source === "landing") return null;
  return source === "location"
    ? "Use Image 1 for the place: keep its layout, light, and surfaces."
    : "Use Image 1 for the composition, viewpoint, placement and pose.";
}

/**
 * The lines THIS MODULE writes into a composed instruction, as a matcher.
 *
 * Needed because the prompt advisories (`lib/projects/prompt-advisories`) read
 * the COMPOSED text — they have to, since a leak like the wardrobe modifier is
 * invisible until composition — and would otherwise flag this module's own
 * prefix on every shot in the product. `stillCompositionLine` emits "Use Image 1
 * for the place…", which trips the `reference-talk` rule, so the advisory would
 * appear on literally every still direction ever previewed. **An advisory that
 * always fires is one an artist learns to dismiss within a day**, which would
 * cost the rules that DO matter.
 *
 * The artist did not write these lines and cannot edit them from the panel, so
 * warning about them is both useless and harmful. Their own risk is a separate,
 * measured question (§8k found the IDENTITY lines doubled the defect rate; the
 * PLACE line has never been isolated) and belongs in a render, not a lint.
 */
const SYSTEM_COMPOSED_LINE =
  /^(?:Use Image \d+ for (?:the place: keep its layout, light, and surfaces\.|the composition, viewpoint, placement and pose\.|(?:subject \d+'s|the subject's) identity and characteristic construction\.)|Retain the rendering treatment and appearance of Image \d+\.)$/;

/** One paragraph of an instruction, exactly as written, and whether this module's composer wrote it. */
export interface InstructionParagraph {
  readonly text: string;
  readonly system: boolean;
}

/**
 * Every paragraph of an instruction, in order and byte for byte: joined with
 * "\n\n" they are the instruction again. `system` marks the lines this module
 * writes (`SYSTEM_COMPOSED_LINE`), so a view that shows the words a press
 * accepts can mark them instead of dropping them (Completion Matrix P0 gap 5,
 * 2026-11-23: the Film still step showed `artistAuthoredInstruction`, so the
 * artist accepted a place line they were never shown).
 */
export function instructionParagraphs(instruction: string): readonly InstructionParagraph[] {
  return (instruction ?? "").split("\n\n").map((text) => ({ text, system: SYSTEM_COMPOSED_LINE.test(text.trim()) }));
}

/**
 * The artist's own words from a composed instruction, with this module's
 * generated lines removed. Lint THIS, never the raw composition. Never SHOW it
 * as the words a press accepts: those are `instructionParagraphs`, all of them.
 */
export function artistAuthoredInstruction(instruction: string): string {
  return instructionParagraphs(instruction)
    .filter((paragraph) => !paragraph.system)
    .map((paragraph) => paragraph.text)
    .join("\n\n");
}

/**
 * The artist's Draft button calls this, and it is the ONLY thing that may.
 *
 * It emits the identity-naming lines — "Use Image 2 for subject 1's identity and
 * characteristic construction." — which §8k measured across five arms of one
 * five-shot scene as DOUBLING the defect rate: one bad shot in five without
 * them, two with them, reproducibly, in all four arms that carried them. The
 * wide lost a character every time and a close-up grew an object displaying text
 * every time.
 *
 * It stays available to the artist because the artist READS the result: it lands
 * in an editable field they must preview and accept before anything renders, and
 * what they do with their own instruction is their authority.
 *
 * NOTHING UNATTENDED MAY CALL IT. Use `composeUnattendedStillInstruction`, which
 * is the same composition minus those lines — see its note for what went wrong.
 */
export function composeStillDirectionDraftInstruction(draft: StillDirectionDraft): string {
  return composeStillInstruction(draft, { nameIdentityImages: true });
}

/**
 * THE UNATTENDED COMPOSITION: everything the artist's Draft button writes EXCEPT
 * the identity-naming lines.
 *
 * Added 2026-09-21 because `still-direction-bulk-server` was calling the Draft
 * composer on the server, for EVERY shot in a project, and previewing and
 * ACCEPTING in the same call — so §8k's measured-harmful lines were bound into
 * renders with no artist ever seeing them, from a route with no UI
 * (`POST /api/projects/[id]/still-directions`) and from `experiment-server`,
 * which meant controlled experiments were carrying them too.
 *
 * The comment on the function above used to read "Only the artist's Draft button
 * calls this." It had stopped being true, and nothing checked.
 *
 * Both of those callers were RETIRED on 2026-11-23: the bulk route and the
 * experiment lane answer 410, and their writers are deleted, because accepting
 * a direction nobody read is the defect whatever the words. No production lane
 * calls this today. It stays as the composition an unattended lane must use if
 * one is ever argued for; the Director's still binder composes its own words
 * (`composeDirectorStillText`) and calls neither composer.
 *
 * What is KEPT is deliberate:
 *  - the Image 1 place line (`stillCompositionLine`) — §8k measured this one as
 *    the fix for a subject pasted on the room, not as a cost;
 *  - `subjectText` — a blank subject invents anatomy (feet on a legless wisp),
 *    which is why the bulk lane seeds it from the character description;
 *  - the treatment line, which §8k's arm E isolated and cleared.
 */
export function composeUnattendedStillInstruction(draft: StillDirectionDraft): string {
  return composeStillInstruction(draft, { nameIdentityImages: false });
}

function composeStillInstruction(
  draft: StillDirectionDraft,
  { nameIdentityImages }: { readonly nameIdentityImages: boolean },
): string {
  const lines: string[] = [];
  const hasComposition = draft.composition.source !== "words";
  const compositionLine = stillCompositionLine(draft.composition.source);
  if (compositionLine) lines.push(compositionLine);
  if (nameIdentityImages) {
    draft.identities.forEach((_identity, index) => {
      const number = index + (hasComposition ? 2 : 1);
      lines.push(`Use Image ${number} for ${draft.identities.length > 1 ? `subject ${index + 1}'s` : "the subject's"} identity and characteristic construction.`);
    });
  }
  if (draft.subjectText.trim()) lines.push(draft.subjectText);
  if (draft.composition.text.trim()) lines.push(draft.composition.text);
  if (draft.treatment.mode === "reference") lines.push(`Retain the rendering treatment and appearance of Image ${draft.treatment.referenceInputIndex + 1}.`);
  if (draft.treatment.text.trim()) lines.push(draft.treatment.text);
  return lines.join("\n\n");
}
