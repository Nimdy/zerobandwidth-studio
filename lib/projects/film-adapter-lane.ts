import {
  LTX_TWO_STAGE_ADAPTER_PACKAGE_ID,
  LTX_TWO_STAGE_PACKAGE_ID,
  type LtxPackageId,
} from "@/lib/comfy/ltx-package-selection";
import { adapterTriggerProblem, promptCarriesTrigger, type AdapterState } from "@/lib/adapters/adapter-registry";

/**
 * A FILM SHOT RENDERS WITH ITS CAST MEMBER'S TRAINED ADAPTER (2026-11-20, #181 Phase 9).
 *
 * The owner, 2026-11-20: "Bandwidth trained Lora only this is why we are using Lora training her trigger word is
 * bndwdth... its the whole point of Lora training". Until now a trained adapter reached a render only through the
 * Lab's adapter forks, so every Film clip of her rendered without it. Measured on the Lab's distilled i2v fork
 * (MEASURED_REFERENCE §8cp): at strength 1 her adapter held her face through a turn from behind, .59 and .56 against
 * her headshot; at strength 0 a stranger turned round. And the trigger has to be THE SHOT'S SUBJECT in the words
 * (§8co): "bndwdth stands at a tall window…" kept her; words in which she was not the subject drew the room without her.
 *
 * THE RULE, in ONE place (`filmShotAdapterLane`), so it can be turned off in one line (`FILM_ADAPTER_LANE_ENABLED`)
 * if the measurement the owner sees before relying on it says so:
 *
 *   - exactly ONE person in frame, and that person a cast member (presence `cast` or `cast-distant`): two people
 *     (`ensemble`), nobody (`none`) and an uncast figure (`anonymous`) render on the two-stage lane;
 *   - that cast member has exactly ONE registered adapter in state `available` (finalized in Train → Use; the link is
 *     the adapter's training run's subject, `characterFinalizedAdapters`). A `candidate` is a test checkpoint, and
 *     `retired` and `revoked` adapters render no new Runs: none of them is chosen;
 *   - the shot's motion subject line OPENS on that person (their pronoun, "she", or their form, "the woman"), so the
 *     trigger can take its place as the subject: "She walks to the gate." becomes "bndwdth walks to the gate.". A line
 *     that opens on anything else ("Snow drifts past her as she looks up") is not rewritten: the trigger would not be
 *     its subject, which §8co measured drawing the room without her. Such a shot renders on the two-stage lane and the
 *     composer says why;
 *   - at strength 1 (`FILM_ADAPTER_STRENGTH`), the strength §8cp measured.
 *
 * WHERE IT IS ASKED. The Film composer (`composeFilmScene`, film-panel@8) asks it once per shot, with the cast's
 * adapters as the proposal's snapshot recorded them, writes the trigger into the exact motion words the artist
 * previews, and records the adapter beside those words (`FilmDraftInstructionsV1.adapter`). Everything downstream
 * READS that record rather than asking again: the build pins the adapter lane from it (`filmShotAdapterPackageId`),
 * the Motion step shows it, and admission freezes it into the Run's evidence after checking the registry still holds
 * it `available` (a change of adapter or its revocation is drift). Nothing is added to the words at queue time.
 *
 * Client-safe and pure.
 */

/** The switch. False: every Film shot composes and renders exactly as before this lane existed. */
export const FILM_ADAPTER_LANE_ENABLED = true;

/** The strength a Film shot binds: what §8cp measured. Not a per-shot dial. */
export const FILM_ADAPTER_STRENGTH = 1;

/** One registered adapter of one cast member, as the Film proposal's snapshot records it. */
export interface FilmTrainedAdapterV1 {
  readonly characterId: string;
  readonly sha256: string;
  readonly subject: string;
  readonly trigger: string;
  readonly state: AdapterState;
}

/** The adapter a Film shot's words were composed for, recorded beside them; what the clip renders with. */
export interface FilmShotAdapterV1 {
  readonly sha256: string;
  readonly subject: string;
  readonly trigger: string;
  readonly strength: number;
}

export interface FilmShotAdapterLane {
  /** The clip lane: the adapter lane when `adapter` is set, else the two-stage lane. */
  readonly packageId: LtxPackageId;
  readonly adapter: FilmShotAdapterV1 | null;
  /** The motion subject line with the trigger as its subject; null when the shot renders without an adapter. */
  readonly subject: string | null;
  /** Why a shot whose one cast member HAS trained adapters renders without one; null otherwise. */
  readonly reason: string | null;
}

const SHA256 = /^[a-f0-9]{64}$/;
/* Only a singular subject pronoun can be replaced by a singular name: "They walk" would become "bndwdth walk". */
const SINGULAR_SUBJECT_PRONOUNS: readonly string[] = ["she", "he", "it"];

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The subject line with `trigger` in place of the person it opens on, or null when it does not open on them. The
 * opener is the person's singular subject pronoun ("She"), or their form with an article ("The woman", "A woman"),
 * standing as a word of its own before a space; everything after it is kept byte for byte, later pronouns included
 * ("bndwdth turns from the window and she smiles"), as §8cp's words were.
 */
export function filmTriggerAsSubject(
  line: string,
  trigger: string,
  person: { readonly pronoun: string | null; readonly form: string | null } | null,
): string | null {
  if (!person || adapterTriggerProblem(trigger) !== null) return null;
  const openers: string[] = [];
  const pronoun = person.pronoun?.trim().toLowerCase() ?? "";
  if (SINGULAR_SUBJECT_PRONOUNS.includes(pronoun)) openers.push(pronoun);
  const noun = (person.form ?? "").trim().replace(/^(?:a|an|the)\s+/i, "").replace(/[.\s]+$/, "");
  if (noun) openers.push(`the ${noun}`, `a ${noun}`, `an ${noun}`);
  for (const opener of [...openers].sort((a, b) => b.length - a.length)) {
    const match = new RegExp(`^(\\s*)${escapeRegExp(opener)}(?=\\s)`, "iu").exec(line);
    if (match) return `${match[1]}${trigger}${line.slice(match[0].length)}`;
  }
  return null;
}

const NO_ADAPTER = (reason: string | null = null): FilmShotAdapterLane =>
  ({ packageId: LTX_TWO_STAGE_PACKAGE_ID, adapter: null, subject: null, reason });

/**
 * THE RULE: which lane a Film shot's clip renders on, the adapter at what strength, and the subject line that names
 * the person by its trigger. See the module note. `enabled` defaults to `FILM_ADAPTER_LANE_ENABLED`.
 */
export function filmShotAdapterLane(input: {
  readonly presence: { readonly kind: string; readonly characterId?: string };
  readonly person: { readonly pronoun: string | null; readonly form: string | null } | null;
  readonly subjectLine: string | null;
  readonly adapters: readonly FilmTrainedAdapterV1[];
  readonly enabled?: boolean;
}): FilmShotAdapterLane {
  if (!(input.enabled ?? FILM_ADAPTER_LANE_ENABLED)) return NO_ADAPTER();
  const { presence } = input;
  if ((presence.kind !== "cast" && presence.kind !== "cast-distant") || !presence.characterId) return NO_ADAPTER();
  const own = input.adapters.filter((adapter) => adapter.characterId === presence.characterId && SHA256.test(adapter.sha256));
  const available = own.filter((adapter) => adapter.state === "available");
  if (available.length === 0) {
    return NO_ADAPTER(own.length === 0 ? null
      : `${own[0].subject} has trained adapters, but none is finalized (available in Train → Use), so this shot renders without one.`);
  }
  if (available.length > 1) {
    return NO_ADAPTER(`${available[0].subject} has ${available.length} finalized adapters (${available.map((adapter) => adapter.sha256.slice(0, 12)).join(", ")}); with no single one to choose, this shot renders without one. Retire all but one in Train → Use.`);
  }
  const [adapter] = available;
  if (adapterTriggerProblem(adapter.trigger) !== null) {
    return NO_ADAPTER(`${adapter.subject}'s adapter ${adapter.sha256.slice(0, 12)} records no usable trigger, so this shot renders without it.`);
  }
  if (!input.subjectLine) {
    return NO_ADAPTER(`This shot has no motion subject line for “${adapter.trigger}” to be the subject of, so it renders without ${adapter.subject}'s adapter.`);
  }
  const subject = filmTriggerAsSubject(input.subjectLine, adapter.trigger, input.person);
  if (subject === null || !promptCarriesTrigger(subject, adapter.trigger)) {
    return NO_ADAPTER(`Its motion subject line does not open on ${adapter.subject} (“${input.subjectLine.trim().split(/\s+/).slice(0, 4).join(" ")}…”), so “${adapter.trigger}” cannot be its subject, and a trigger that is not the subject draws the place without her (MEASURED_REFERENCE §8co). It renders without ${adapter.subject}'s adapter.`);
  }
  return {
    packageId: LTX_TWO_STAGE_ADAPTER_PACKAGE_ID,
    adapter: { sha256: adapter.sha256, subject: adapter.subject, trigger: adapter.trigger, strength: FILM_ADAPTER_STRENGTH },
    subject,
    reason: null,
  };
}

/** The clip lane a Film shot's recorded draft pins: the adapter lane exactly when its words were composed for one. */
export function filmShotAdapterPackageId(draft: { readonly adapter?: FilmShotAdapterV1 | null } | null | undefined): LtxPackageId {
  return draft?.adapter ? LTX_TWO_STAGE_ADAPTER_PACKAGE_ID : LTX_TWO_STAGE_PACKAGE_ID;
}

/** The adapter a shot's recorded Film words were composed for, or null (every non-Film shot, and every earlier draft). */
export function filmShotRecordedAdapter(shot: { readonly film?: { readonly draftInstructions?: { readonly adapter?: FilmShotAdapterV1 } } | null }): FilmShotAdapterV1 | null {
  return shot.film?.draftInstructions?.adapter ?? null;
}

/** "Bandwidth's trained LoRA · trigger “bndwdth” · d263604efa87", as the Motion step and the composer's note name it. */
export function filmShotAdapterLine(adapter: FilmShotAdapterV1): string {
  return `${adapter.subject}'s trained LoRA · trigger “${adapter.trigger}” · ${adapter.sha256.slice(0, 12)} · strength ${adapter.strength}`;
}

/** The recorded adapter, read strictly (a draft's optional field): null when absent, undefined when malformed. */
export function parseFilmShotAdapter(value: unknown): FilmShotAdapterV1 | null | undefined {
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(",") !== "sha256,strength,subject,trigger") return undefined;
  if (typeof row.sha256 !== "string" || !SHA256.test(row.sha256)) return undefined;
  if (typeof row.subject !== "string" || !row.subject.trim() || row.subject.length > 80) return undefined;
  if (typeof row.trigger !== "string" || adapterTriggerProblem(row.trigger) !== null) return undefined;
  if (typeof row.strength !== "number" || !Number.isFinite(row.strength) || row.strength <= 0 || row.strength > 2) return undefined;
  return { sha256: row.sha256, subject: row.subject, trigger: row.trigger, strength: row.strength };
}
