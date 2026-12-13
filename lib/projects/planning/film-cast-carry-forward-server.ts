import "server-only";
import { getProjectReadOnly } from "../store";
import { getCharacter } from "../character-store";
import { identifyLocalArtifact } from "../local-artifact-identity";
import { directorAssetBindingCurrent } from "@/lib/director/story-adoption-server";
import { resolveCharacterSource } from "../character-source";
import { currentAcceptedPlanningArtifact, getPlanningArtifact, insertPlanningArtifactInTransaction, listPlanningArtifactVersions, planningTransaction, acceptedPlanningContentShas, PlanningError } from "./artifact-store";
import { currentPlanningInputShas, planningCastLibrary, planningCastableLibrary } from "./sources-server";
import { planningDigestSha, type PlanningCastDigest, PLANNING_SOURCE_REFS } from "./sources";
import { filmPlanningSourceShas } from "./film-sources-server";
import { currentFilmStageContext } from "./film-stage-kit";
import { filmLookStageDefinition } from "./stages/film-look";
import { parseFilmLookV1 } from "./film-look-types";
import { planningJsonValue, planningSha, planningInputsSha, type PlanningArtifact } from "./staleness";
import type { DirectorAssetBinding } from "@/lib/director/asset-development-types";

export interface FilmCastAssetLink {
  readonly cardId: string;
  readonly officialId: string;
  readonly needIndex: number;
  readonly conceptId: string;
  readonly sourceArtifactSha256: string;
  readonly decisionMessageId: string;
  /**
   * A CAST VARIANT's link (2026-11-16): the library character it was drawn from. Its `cardId` is the variant's id and
   * its `conceptId` the picked candidate's Lab Run; absent on every link a casting card made.
   */
  readonly variantOf?: string;
}
export interface FilmCastCarryForwardInput {
  readonly projectId: string;
  readonly phaseId: string;
  readonly binding: DirectorAssetBinding;
  readonly libraryBefore: PlanningCastDigest;
  readonly castableBefore: PlanningCastDigest;
  readonly links: readonly FilmCastAssetLink[];
}

const CAST_REFS = new Set<string>([PLANNING_SOURCE_REFS.cast, PLANNING_SOURCE_REFS.castable]);
const defaults = {
  project: getProjectReadOnly, artifact: getPlanningArtifact, accepted: currentAcceptedPlanningArtifact,
  versions: listPlanningArtifactVersions, library: planningCastLibrary, castable: planningCastableLibrary,
  current: currentPlanningInputShas, character: getCharacter, identify: identifyLocalArtifact,
};

/** A qualified identity-link edit, never a general stale-version escape hatch.
 * Only this phase's new, explicitly picked identities can change. All prose,
 * sources and old library entries stand. The result is ALWAYS an unaccepted
 * draft; the ordinary Film choice gate remains the sole acceptance owner. */
export async function saveFilmCastCarryForward(input: FilmCastCarryForwardInput, overrides: Partial<typeof defaults> = {}): Promise<PlanningArtifact> {
  const deps = { ...defaults, ...overrides };
  const project = await deps.project(input.projectId), base = deps.artifact(input.binding.lookArtifactId);
  /* The phase's story identity (`directorAssetBindingCurrent`): a name or length change since the phase keeps it current. */
  if (!project || !directorAssetBindingCurrent(project, input.binding, base))
    throw new PlanningError("The adopted story changed before linking its new cast.", 409);
  if (!base || base.projectId !== project.id || base.kind !== "film.look" || base.key !== "" || base.status !== "accepted"
    || base.contentSha !== input.binding.lookContentSha || base.inputsSha !== input.binding.lookInputsSha || planningSha(base.content) !== base.contentSha
    || deps.accepted(project.id, "film.look", "")?.id !== base.id)
    throw new PlanningError("The exact accepted direction that developed these assets is required.", 409);
  const old = parseFilmLookV1(base.content);
  if (!old.ok || !old.value.chosen) throw new PlanningError("The asset direction has no accepted choice.", 409);
  const pitch = old.value.pitches.find(row => row.letter === old.value.chosen)!;
  const needs = pitch.cast.flatMap((row, index) => "needs" in row ? [index] : []);
  if (!needs.length || input.links.length !== needs.length || new Set(input.links.map(row => row.needIndex)).size !== needs.length
    || new Set(input.links.map(row => row.officialId)).size !== input.links.length || needs.some(index => !input.links.some(row => row.needIndex === index)))
    throw new PlanningError("Explicitly adopt one distinct new identity for every need of the chosen direction before carrying its cast forward.", 409);
  if (base.inputs[PLANNING_SOURCE_REFS.cast] !== planningDigestSha(input.libraryBefore)
    || base.inputs[PLANNING_SOURCE_REFS.castable] !== planningDigestSha(input.castableBefore))
    throw new PlanningError("The asset phase did not capture this direction's exact original casting sources.", 409);
  const library = await deps.library(), castable = await deps.castable(project), current = await deps.current(project);
  const added = new Set(input.links.map(row => row.officialId));
  if (input.libraryBefore.characters.some(row => added.has(row.id))
    || planningSha(planningJsonValue({ ...library, characters: library.characters.filter(row => !added.has(row.id)) })) !== planningSha(planningJsonValue(input.libraryBefore))
    || planningSha(planningJsonValue({ ...castable, characters: castable.characters.filter(row => !added.has(row.id)) })) !== planningSha(planningJsonValue(input.castableBefore)))
    throw new PlanningError("Other casting sources changed. This identity-link edit cannot rebase unrelated library changes.", 409);
  for (const [ref, sha] of Object.entries(base.inputs)) if (!CAST_REFS.has(ref) && current.get(ref) !== sha)
    throw new PlanningError(`The direction's ${ref} changed; only its reviewed new cast can be carried forward.`, 409);
  const forms = new Map<string, string>();
  for (const link of input.links) {
    const character = await deps.character(link.officialId), source = resolveCharacterSource(character);
    if (link.variantOf !== undefined) {
      /* A CAST VARIANT (2026-11-16) has no casting card: its proof is the picked Lab candidate its record names. */
      const from = character?.derivedFrom;
      if (!link.decisionMessageId || !from || from.characterId !== link.variantOf || from.projectId !== project.id || from.labRunId !== link.conceptId
        || from.artifactSha256 !== link.sourceArtifactSha256 || source.status !== "selected" || source.artifact.artifactSha256 !== link.sourceArtifactSha256
        || !character?.castForm || !castable.characters.some(row => row.id === link.officialId))
        throw new PlanningError("A drawn character no longer matches the candidate that was picked and its Source Artifact.", 409);
    } else {
      const card = project.storyboardBoard?.casting?.find(row => row.id === link.cardId);
      if (!link.decisionMessageId || card?.kind !== "character" || card.officialId !== link.officialId || card.proofConceptId !== link.conceptId
        || card.status === "dropped" || source.status !== "selected" || source.artifact.artifactSha256 !== link.sourceArtifactSha256
        || !character?.castForm || !castable.characters.some(row => row.id === link.officialId))
        throw new PlanningError("A selected identity no longer matches its explicit project proof and Source Artifact.", 409);
    }
    if (source.status !== "selected" || !character?.castForm) throw new PlanningError("A selected identity no longer matches its explicit project proof and Source Artifact.", 409);
    const bytes = await deps.identify(source.artifact.ref);
    if (bytes.sha256 !== link.sourceArtifactSha256 || bytes.byteLength !== source.artifact.byteLength)
      throw new PlanningError("A reviewed identity image changed before the cast-link draft.", 409);
    forms.set(link.officialId, character.castForm.form);
  }
  const content = planningJsonValue({ ...old.value, chosen: null, pitches: old.value.pitches.map(row => row.letter !== pitch.letter ? row : {
    ...row, cast: row.cast.map((member, index) => {
      const link = input.links.find(link => link.needIndex === index);
      return link ? { characterId: link.officialId, form: forms.get(link.officialId)!, why: member.why } : member;
    }),
  }) });
  const parsed = parseFilmLookV1(content);
  if (!parsed.ok) throw new PlanningError(parsed.error, 422);
  // Validate against CURRENT sources with no stale base. This is not exposed by
  // the general edit route; the exact cast-only checks above earned this seam.
  const context = await currentFilmStageContext(project, "", "film-look", filmLookStageDefinition.inputs);
  const material = await filmLookStageDefinition.gather(context);
  const checked = filmLookStageDefinition.check(parsed.value, material);
  const blocks = checked.findings.filter(row => row.severity === "block");
  if (blocks.length) throw new PlanningError(blocks.map(row => row.message).join(" "), 422);
  const inputs = { ...base.inputs, ...context.inputs };
  const fingerprint = planningSha(planningJsonValue({ phaseId: input.phaseId, base: base.id, links: input.links, inputs }));
  const existing = deps.versions(project.id, "film.look", "").find(row => row.metrics.assetCarryForwardSha === fingerprint);
  if (existing) return existing;
  const fresh = await deps.project(project.id);
  if (!fresh || !directorAssetBindingCurrent(fresh, input.binding, base)) throw new PlanningError("The story changed while preparing the cast-link draft.", 409);
  const freshInputs = await deps.current(fresh);
  if (Object.entries(inputs).some(([ref, sha]) => freshInputs.get(ref) !== sha)) throw new PlanningError("The casting sources changed while preparing the draft.", 409);
  return planningTransaction(() => {
    const exact = deps.artifact(base.id), now = new Map(freshInputs);
    for (const ref of now.keys()) if (!ref.startsWith("source.")) now.delete(ref);
    for (const [ref, sha] of acceptedPlanningContentShas(project.id)) now.set(ref, sha);
    for (const [ref, sha] of filmPlanningSourceShas(fresh)) now.set(ref, sha);
    if (!exact || exact.status !== "accepted" || exact.contentSha !== base.contentSha || deps.accepted(project.id, "film.look", "")?.id !== exact.id
      || Object.entries(inputs).some(([ref, sha]) => now.get(ref) !== sha)) throw new PlanningError("The accepted direction or its sources changed before saving the cast-link draft.", 409);
    return insertPlanningArtifactInTransaction({ projectId: project.id, kind: "film.look", key: "", schemaVersion: base.schemaVersion,
      passVersion: "artist-asset-link", origin: "artist-edit", locked: false, inputs, content, findings: checked.findings,
      metrics: { editMode: "draft", editedFrom: base.id, editedFromContentSha: base.contentSha, editedFromVersion: base.version,
        assetPhaseId: input.phaseId, assetCarryForwardSha: fingerprint, castLinks: planningJsonValue(input.links),
        scope: "Only the chosen direction's reviewed new identity links changed. All A/B/C creative words remain unchanged; choose a direction explicitly before continuing." } }, "draft");
  });
}
