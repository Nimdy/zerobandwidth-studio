import "server-only";
import { getProjectReadOnly } from "../store";
import { listCharacters } from "../character-store";
import { listLocations } from "../location-store";
import type { Project } from "@/lib/projects/types";
import type { JsonValue } from "@/lib/receipts/types";
import { currentAcceptedPlanningArtifact, getPlanningArtifact, insertPlanningArtifactInTransaction, listPlanningArtifactVersions, planningArtifactByContent,
  planningTransaction, PlanningError } from "./artifact-store";
import { currentPlanningInputShas, filmCastableLibrary } from "./sources-server";
import { currentFilmStageContext } from "./film-stage-kit";
import { filmLookStageDefinition } from "./stages/film-look";
import { filmPresenceStage } from "./stages/film-design";
import { parseFilmLookV1, type FilmPitchV1 } from "./film-look-types";
import { filmPresenceFindings, parseFilmPresenceV1 } from "./film-design";
import { filmLibraryOverrides } from "./film-library";
import { currentFilmAdoptedDesigns } from "./film-adopted-design-source-server";
import { carryFilmLookForward, carryFilmPresenceForward, type FilmLibraryRebinding, type FilmLibraryRecordFacts } from "./film-library-carry-forward";
import { isLibraryOverrideRef, parseLibraryOverrideRef, planningLookPartsKey } from "./library-scope";
import { planningArtifactStaleness, planningJsonValue, planningSha, type PlanningArtifact, type PlanningStaleReason } from "./staleness";

/**
 * "UPDATE · KEEPS YOUR CHOICES" (owner, 2026-11-16). The server half of the
 * library carry-forward (film-library-carry-forward.ts): after the artist swaps
 * or removes a record in Your world, the look, then the cast design, are
 * written again by COPYING the accepted version with only the changed binding
 * replaced, never by a new planner pass. The result is ALWAYS an unaccepted
 * draft the artist accepts with one press (the look's own choice gate, with
 * its letter offered; the cast design's ordinary accept). A locked version is
 * never carried: the lock means nothing replaces it.
 *
 * Only an accepted version that is out of date for library reasons alone can
 * be carried forward; anything else it was made from that moved needs the
 * Director (the ordinary Update runs a pass).
 */

export const FILM_LIBRARY_CARRY_FORWARD_STAGES = Object.freeze(["film-look", "film-design-presence"] as const);
export type FilmLibraryCarryForwardStage = (typeof FILM_LIBRARY_CARRY_FORWARD_STAGES)[number];

/**
 * WHETHER AN ACCEPTED VERSION IS OUT OF DATE FOR LIBRARY REASONS ONLY: every
 * stale reason is a swap or removal it binds, or (for the cast design) a look
 * that differs from the one it read only in its cast bindings. The stage
 * table offers "Update · keeps your choices" exactly when this is true.
 */
export function filmLibraryOnlyStaleness(stage: string, reasons: readonly PlanningStaleReason[], current: ReadonlyMap<string, string>): boolean {
  if (!(FILM_LIBRARY_CARRY_FORWARD_STAGES as readonly string[]).includes(stage)) return false;
  return filmLibraryCausedStaleness(reasons, current) && reasons.every((reason) => isLibraryOverrideRef(reason.input) || (stage === "film-design-presence" && reason.input === "film.look:"));
}

/**
 * Whether every stale reason comes from Your world: a swap or removal the
 * version binds, or a look or cast design that differs from the one it read
 * only in which library records it binds (its binding-free part is equal). A
 * re-chosen letter, an edited palette or a moved treatment is never this.
 */
export function filmLibraryCausedStaleness(reasons: readonly PlanningStaleReason[], current: ReadonlyMap<string, string>): boolean {
  return reasons.length > 0 && reasons.every((reason) => isLibraryOverrideRef(reason.input)
    || ((reason.input === "film.look:" || reason.input === "film.design.presence:") && reason.reason === "changed" && freePartsEqual(reason.input, reason.recorded, reason.current, current)));
}

function freePartsEqual(input: string, recorded: string, current: string | null, map: ReadonlyMap<string, string>): boolean {
  if (!current) return false;
  const read = (sha: string) => { try { return JSON.parse(map.get(planningLookPartsKey(input, sha)) ?? "null") as { free?: string } | null; } catch { return null; } };
  const before = read(recorded), after = read(current);
  return !!before?.free && before.free === after?.free;
}

export async function recordFacts(project: Project): Promise<FilmLibraryRecordFacts> {
  const [characters, locations] = await Promise.all([listCharacters(), listLocations()]);
  const roles = new Map<string, string>();
  try {
    const designs = await currentFilmAdoptedDesigns(project);
    for (const row of designs?.characters ?? []) if (row.libraryId) roles.set(row.libraryId, row.name);
  } catch { /* a role reads by its record's name when the story cannot be read */ }
  return {
    characters: new Map(characters.map((row) => [row.id, { name: row.name, castForm: row.castForm ?? null }])),
    locations: new Map(locations.map((row) => [row.id, { name: row.name }])),
    roles,
  };
}

function exactAccepted(project: Project, kind: string, label: string): PlanningArtifact {
  const base = currentAcceptedPlanningArtifact(project.id, kind, "");
  if (!base || base.status !== "accepted" || planningSha(base.content) !== base.contentSha) throw new PlanningError(`There is no accepted ${label} to carry forward.`, 409);
  if (base.locked) throw new PlanningError(`Your ${label} (version ${base.version}) is locked, so nothing replaces it. Unlock it to carry the change forward; it stays as you accepted it until then.`, 409);
  return base;
}

/**
 * The bindings to replace in a look: each swap or removal it binds that it
 * never recorded (made after it) maps the changed record to its replacement;
 * one it recorded that was undone maps the replacement it binds back to the
 * record the film uses now. A removal undone cannot be carried (the part has
 * no record to return to) and asks for a pass.
 */
export function lookRebindings(project: Pick<Project, "filmLibrary">, reasons: readonly PlanningStaleReason[]): FilmLibraryRebinding[] {
  const overrides = filmLibraryOverrides(project), out: FilmLibraryRebinding[] = [];
  for (const reason of reasons) {
    const parsed = parseLibraryOverrideRef(reason.input);
    if (!parsed) throw new PlanningError("The look is out of date for a reason other than Your world. Update it with the Director.", 409);
    if (reason.current !== null) { out.push({ kind: parsed.kind, from: parsed.id, to: parsed.to }); continue; }
    if (parsed.to === null) throw new PlanningError("Putting a removed record back needs the Director to write it into the look again. Update the look with a new pass.", 409);
    const now = (parsed.kind === "character" ? overrides.characters : overrides.locations)[parsed.id];
    out.push({ kind: parsed.kind, from: parsed.to, to: now === undefined ? parsed.id : now });
  }
  return out.filter((row, at) => out.findIndex((other) => other.kind === row.kind && other.from === row.from) === at);
}

export async function saveFilmLibraryCarryForward(projectId: string, stage: string): Promise<{ readonly artifact: PlanningArtifact; readonly diff: readonly string[]; readonly choice: string | null }> {
  if (!(FILM_LIBRARY_CARRY_FORWARD_STAGES as readonly string[]).includes(stage)) throw new PlanningError(`${stage} is not carried forward; update it with the Director.`, 400);
  const project = await getProjectReadOnly(projectId);
  if (!project) throw new PlanningError("Project not found.", 404);
  return stage === "film-look" ? carryLook(project) : carryPresence(project);
}

async function carryLook(project: Project) {
  const base = exactAccepted(project, "film.look", "look");
  const parsed = parseFilmLookV1(base.content);
  if (!parsed.ok || !parsed.value.chosen) throw new PlanningError("The accepted look has no chosen direction to carry forward.", 409);
  const current = await currentPlanningInputShas(project), staleness = planningArtifactStaleness(base, current);
  if (!staleness.stale) throw new PlanningError("Your look is current. Nothing to update.", 409);
  if (!filmLibraryOnlyStaleness("film-look", staleness.reasons, current)) {
    throw new PlanningError(`Your look is out of date for more than Your world (${staleness.reasons.filter((row) => !isLibraryOverrideRef(row.input)).map((row) => row.input).join(", ")}). Update it with the Director.`, 409);
  }
  const facts = await recordFacts(project);
  const carried = carryFilmLookForward(parsed.value, lookRebindings(project, staleness.reasons), facts);
  if (!carried.ok) throw new PlanningError(carried.error, 409);
  const content = planningJsonValue(carried.value);
  const check = parseFilmLookV1(content);
  if (!check.ok) throw new PlanningError(check.error, 422);
  const context = await currentFilmStageContext(project, "", "film-look", filmLookStageDefinition.inputs);
  const material = await filmLookStageDefinition.gather(context);
  const checked = filmLookStageDefinition.check(check.value, material);
  const chosenIndex = check.value.pitches.findIndex((pitch) => pitch.letter === parsed.value.chosen);
  const blocks = checked.findings.filter((row) => row.severity === "block" && (!/^pitches\[(\d+)\]/.test(row.path ?? "") || row.path!.startsWith(`pitches[${chosenIndex}]`)));
  if (blocks.length) throw new PlanningError(blocks.map((row) => row.message).join(" "), 422);
  const guard = await filmLookStageDefinition.guard?.({ projectId: project.id, project, key: "", content: planningJsonValue({ ...carried.value, chosen: parsed.value.chosen }), artifact: null });
  if (guard) throw new PlanningError(guard, 409);
  return { ...save(project, base, "film.look", context.inputs, content, checked.findings, carried.diff, { carriedChoice: parsed.value.chosen }), choice: parsed.value.chosen };
}

async function carryPresence(project: Project) {
  const base = exactAccepted(project, "film.design.presence", "cast design");
  const presence = parseFilmPresenceV1(base.content);
  if (!presence.ok) throw new PlanningError(presence.error, 422);
  const current = await currentPlanningInputShas(project), staleness = planningArtifactStaleness(base, current);
  if (!staleness.stale) throw new PlanningError("Your cast design is current. Nothing to update.", 409);
  if (!filmLibraryOnlyStaleness("film-design-presence", staleness.reasons, current)) {
    throw new PlanningError("Your cast design is out of date for more than who plays each part. Update the look first, or update the cast design with the Director.", 409);
  }
  const look = currentAcceptedPlanningArtifact(project.id, "film.look", "");
  if (!look || planningArtifactStaleness(look, current).stale) throw new PlanningError("Update your look first: the cast design follows the look's cast.", 409);
  const before = pitchOf(planningArtifactByContent(project.id, "film.look:", base.inputs["film.look:"] ?? "")), after = pitchOf(look);
  if (!before || !after) throw new PlanningError("The look this cast design was made from can no longer be read. Update the cast design with the Director.", 409);
  const carried = carryFilmPresenceForward(presence.value, before, after, await recordFacts(project));
  if (!carried.ok) throw new PlanningError(carried.error, 409);
  const checked = filmPresenceFindings(carried.value, after, await filmCastableLibrary(project));
  const blocks = checked.findings.filter((row) => row.severity === "block");
  if (blocks.length) throw new PlanningError(blocks.map((row) => row.message).join(" "), 422);
  const content = planningJsonValue(checked.value);
  const context = await currentFilmStageContext(project, "", "film-design-presence", filmPresenceStage.inputs);
  return { ...save(project, base, "film.design.presence", context.inputs, content, checked.findings, carried.diff, {}), choice: null };
}

function pitchOf(artifact: PlanningArtifact | null): FilmPitchV1 | null {
  const parsed = artifact ? parseFilmLookV1(artifact.content) : null;
  return parsed?.ok && parsed.value.chosen ? parsed.value.pitches.find((pitch) => pitch.letter === parsed.value.chosen) ?? null : null;
}

/**
 * The draft: the accepted version's own recorded inputs (its accepted guidance
 * notes included) with every current input it reads now, and none of the
 * swaps it read that no longer exist. Idempotent: the same base, inputs and
 * content return the draft already saved.
 */
function save(project: Project, base: PlanningArtifact, kind: string, now: Readonly<Record<string, string>>, content: JsonValue, findings: readonly unknown[],
  diff: readonly string[], extra: Readonly<Record<string, JsonValue>>): { readonly artifact: PlanningArtifact; readonly diff: readonly string[] } {
  const inputs: Record<string, string> = Object.fromEntries(Object.entries(base.inputs).filter(([ref]) => !isLibraryOverrideRef(ref)));
  Object.assign(inputs, now);
  const fingerprint = planningSha(planningJsonValue({ base: base.id, inputs, content }));
  const existing = listPlanningArtifactVersions(project.id, kind, "").find((row) => row.metrics.libraryCarryForwardSha === fingerprint && row.status === "draft");
  if (existing) return { artifact: existing, diff };
  const artifact = planningTransaction(() => {
    const exact = getPlanningArtifact(base.id);
    if (!exact || exact.status !== "accepted" || exact.locked || exact.contentSha !== base.contentSha || currentAcceptedPlanningArtifact(project.id, kind, "")?.id !== exact.id) {
      throw new PlanningError("The accepted version changed while preparing the update. Nothing was saved.", 409);
    }
    return insertPlanningArtifactInTransaction({ projectId: project.id, kind, key: "", schemaVersion: base.schemaVersion, passVersion: "library-carry-forward", origin: "code",
      locked: false, inputs, content, findings, metrics: { editMode: "draft", editedFrom: base.id, editedFromContentSha: base.contentSha, editedFromVersion: base.version,
        libraryCarryForward: planningJsonValue({ fromId: base.id, fromVersion: base.version, fromContentSha: base.contentSha, diff }), libraryCarryForwardSha: fingerprint, ...extra,
        scope: "Only the bindings to the records you swapped or removed in Your world changed. Everything else is the accepted version, word for word; accept it to continue." } }, "draft");
  });
  return { artifact, diff };
}
