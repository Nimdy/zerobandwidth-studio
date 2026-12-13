import type { JsonValue } from "@/lib/receipts/types";
import type { Project } from "@/lib/projects/types";
import type { PlanningArtifact, PlanningArtifactOrigin } from "@/lib/projects/planning/staleness";

/**
 * THE PASS REGISTRY: which Director planning stages exist and what each one
 * reads, writes and runs (design §3.3-3.4).
 *
 * The runtime knows nothing about any particular stage. A stage registers its
 * `kind`, a `passVersion`, the accepted inputs it reads, and `run`; the runner,
 * the routes and the stage table are the same code for every stage. The
 * Director's passes register through `stage-kit.ts`, which adds the brain
 * call, the retakes and the checks every pass shares; `stages.ts` loads them.
 */

export interface PlanningPassContext {
  readonly jobId: string;
  /** Observation only: the durable runner attempt, separate from model retakes. */
  readonly jobAttempt?: number;
  readonly stage: string;
  readonly projectId: string;
  readonly project: Project;
  readonly key: string;
  /** Exactly the accepted inputs this run was admitted with, `kind:key -> content_sha`. */
  readonly inputs: Readonly<Record<string, string>>;
  /** Frozen request guidance, separate from accepted story/design; absent on historical contexts. */
  readonly note?: string | null;
  /**
   * The recorded version this pass revises (a correction's base), read by the runner from the job's frozen id and
   * recorded in `inputs` under `ref` (`planningBaseInput`). Absent or null: the pass revises nothing, as before.
   */
  readonly base?: PlanningRevisionBase | null;
  /** The accepted artifact behind one of `inputs`. Reads by the recorded sha, so a pass never reads a newer version than it recorded. */
  readonly readInput: (ref: string) => PlanningArtifact | null;
  /** Aborted when the job is cancelled from the queue. A pass that ignores it just has its result discarded. */
  readonly signal: AbortSignal;
  /**
   * Called once before the pass's first planner call (D6, enforced
   * 2026-09-25). On the Spark it starts a planner that is down, but only when
   * nothing is on the GPU ledger; otherwise it throws and the runner puts the
   * job back in the queue, unattempted, until the renders are done. Elsewhere
   * it does nothing.
   */
  readonly ensurePlanner: () => Promise<void>;
}

/** The exact recorded version a pass revises: the input it is recorded as, and the artifact behind it. */
export interface PlanningRevisionBase {
  /** `source.planning-base:<artifact id>`. */
  readonly ref: string;
  /** The artifact's content sha, as recorded in the pass's inputs. */
  readonly sha: string;
  readonly artifact: PlanningArtifact;
}

export interface PlanningPassResult {
  readonly content: unknown;
  readonly findings?: readonly unknown[];
  readonly metrics?: Readonly<Record<string, unknown>>;
  /** The model that answered (the room pass records the same), when a brain did. */
  readonly model?: string | null;
  readonly roomPassId?: string | null;
}

/** Hook context when an accepted artifact is projected onto the project record. */
/** What a projection wrote (wave 2 PT5): one plain sentence per write, said in the Director's accept reply. */
export interface PlanningProjectionWrites { readonly writes: readonly string[] }
export interface PlanningProjectionContext {
  readonly stage: string;
  readonly projectId: string;
  readonly artifact: PlanningArtifact;
  /**
   * What the artist confirmed with the accept, by id: board panels a person
   * wrote or edited that a projected section may replace (R7). Empty unless
   * the accept named them; a projection that would overwrite a person's work
   * without it refuses and says which.
   */
  readonly confirm: readonly string[];
}

export interface PlanningPassDefinition {
  /** An existing job operation, not an artist planning stage or generic acceptance route. */
  readonly internal?: boolean;
  /** Bumped when the pass would write something different from the same inputs. Part of the no-duplicate identity. */
  readonly passVersion: string;
  /**
   * The passVersion a run that REVISES a recorded version records (`baseArtifactId` on the run): its prompt binds
   * that version, so it is a different pass from the same inputs. Absent: the pass cannot bind a version to revise,
   * and a request naming one is refused rather than run without it.
   */
  readonly revisionPassVersion?: string;
  /**
   * The artifact kind this stage writes. Several stages may write versions of
   * one kind -- design §3.4's shot writer, text revision and revision loop all
   * write ShotSpec versions of `plan.shots:<s>` -- but not under one
   * passVersion, which is the reuse identity.
   */
  readonly kind: string;
  /** New-run offering only. Historical reads/decisions and durable jobs keep their original stage identity. */
  readonly appliesTo?: (project: Project) => boolean;
  /** Schema version of the content this pass writes. Defaults to 1. */
  readonly schemaVersion?: number;
  /** Who wrote the content. Defaults to "brain". */
  readonly origin?: Exclude<PlanningArtifactOrigin, "artist-edit" | "import">;
  /**
   * The accepted inputs this stage reads for `key`, as `kind:key -> content_sha`,
   * with `null` for an upstream that has no accepted artifact yet. A null
   * refuses the run: a plan is never written from a missing upstream.
   * `lib/projects/planning/artifact-store` `acceptedPlanningInputShas` builds this map.
   *
   * `base` is the version a run revises, when it revises one (the run admission
   * and the runner pass it; a stage table or a decision does not): a stage
   * whose inputs follow what that version binds reads it (the Film place's
   * listing of the library picture a Fix keeps, film-design-place@7). Every
   * other stage ignores it.
   */
  readonly inputs: (
    project: Project,
    key: string,
    base?: PlanningArtifact | null,
  ) => Readonly<Record<string, string | null>> | Promise<Readonly<Record<string, string | null>>>;
  readonly run: (context: PlanningPassContext) => Promise<PlanningPassResult>;
  /**
   * Schema hook: an error sentence, or null when `content` is valid. Applied to
   * what the pass returns AND to an artist edit, so both reach the store
   * through one door.
   */
  readonly validate?: (content: JsonValue) => string | null;
  /**
   * Projection hook: writes an accepted artifact onto the project record
   * (design §3.1's projection table). Later slices supply these per stage;
   * without one, accepting records the decision and projects nothing. It may say what it wrote (wave 2 PT5), one plain
   * sentence per write, which the Director's accept reply then says; a hook that says nothing reads as before.
   */
  readonly project?: (context: PlanningProjectionContext) => Promise<void | PlanningProjectionWrites>;
  /**
   * Where the stage sits in the Director's order (design §3.3), for the stage
   * table and the planning card. Stages without one follow, by name.
   */
  readonly order?: number;
  /**
   * A KEYED STAGE's keys: the ones its upstream says exist now -- one place
   * pass per place the accepted look names, one shot pass per planned
   * section. With this hook the stage table lists each (and not the empty
   * key), and a run for a key not in it is refused, so a pass is never
   * queued for a place nobody designed.
   */
  readonly keys?: (project: Project) => readonly string[] | Promise<readonly string[]>;
  /** The keys are listed in the order `keys` names them: a film's places, in its story's order. */
  readonly keysInOrder?: true;
  /** Read-only current-key presentation; never used as source or timing authority. */
  readonly describeKey?: (project: Project, key: string) => { readonly label: string; readonly sceneNumber?: number } | null;
  /**
   * A stage whose one artifact holds OPTIONS the artist chooses among (the
   * look's three pitches, design §4.8): accepting names the choice, and the
   * accepted version is the content with that choice made. See
   * `acceptPlanningChoice`.
   */
  readonly choose?: PlanningChoiceHook;
  /**
   * THE OWNER'S RULES AT THE GATE: an error sentence, or null, for content
   * about to become the accepted version -- a draft accepted, an option
   * chosen, an artist's edit. A pass's own check already raised the same rule
   * as a finding; this holds it where no retake can (cast follows the look:
   * a photographic reference is never bound into a hand-made film, whoever
   * wrote the version).
   */
  readonly guard?: (context: PlanningGuardContext) => Promise<string | null>;
  /**
   * AN ARTIST'S EDIT SQUARED WITH WHAT CODE OWNS, before it is recorded: the
   * content to record, or an error sentence refusing it. What code derives
   * from the artist's words (a set piece's landing from its opening's event,
   * the composed words the card shows) is derived again from the edit rather
   * than kept as the copy the editor started from (review of ae0fb4d7).
   */
  readonly artistEdit?: (context: PlanningArtistEditContext) => Promise<{ readonly content: JsonValue; readonly inputs?: Readonly<Record<string,string>> } | { readonly error: string }>;
}

export interface PlanningGuardContext {
  /** Exact version being decided, or the edit base; optional for historical stage hooks. */
  readonly artifact?: PlanningArtifact | null;
  readonly key?: string;
  readonly projectId: string;
  readonly project: Project;
  readonly content: JsonValue;
}

export interface PlanningArtistEditContext extends PlanningGuardContext {
  readonly key: string;
}

export interface PlanningChoiceHook {
  /** The options a person may choose among in this content ("A", "B", "C"). */
  readonly options: (content: JsonValue) => readonly string[];
  /** The content with the choice made; the stage's own `validate` must accept it. */
  readonly apply: (content: JsonValue, choice: string) => JsonValue;
  /** The choice a content records, or null while none is made. */
  readonly chosen: (content: JsonValue) => string | null;
}

export interface RegisteredPlanningPass extends PlanningPassDefinition {
  readonly stage: string;
  readonly schemaVersion: number;
  readonly origin: Exclude<PlanningArtifactOrigin, "artist-edit" | "import">;
}

const STAGE_NAME = /^[a-z][a-z0-9.-]{0,63}$/;
const REGISTRY_KEY = "__zerobandwidthPlanningPassRegistryV1";
const LISTENERS_KEY = "__zerobandwidthPlanningPassRegistryListenersV1";

function listeners(): Set<() => void> {
  const host = globalThis as typeof globalThis & { [LISTENERS_KEY]?: Set<() => void> };
  host[LISTENERS_KEY] ??= new Set();
  return host[LISTENERS_KEY];
}

/**
 * Hear every registration. The runner leaves a job whose stage has not
 * registered yet in the queue -- a pass resumed after a restart can be
 * claimable before a lazily loaded stage module has run -- and this is what
 * wakes it when the stage arrives. Returns the unsubscribe.
 */
export function onPlanningPassRegistered(listener: () => void): () => void {
  listeners().add(listener);
  return () => {
    listeners().delete(listener);
  };
}

/*
 * On globalThis, like the runner's state: Next's hot reload re-evaluates this
 * module while the runner keeps running, and a runner holding the OLD map
 * would stop seeing a stage the moment its module reloaded. A re-registration
 * replaces the previous definition, which is also what a reload does.
 */
function registry(): Map<string, RegisteredPlanningPass> {
  const host = globalThis as typeof globalThis & { [REGISTRY_KEY]?: Map<string, RegisteredPlanningPass> };
  host[REGISTRY_KEY] ??= new Map();
  return host[REGISTRY_KEY];
}

/** Register a stage. Returns the function that removes exactly this registration. */
export function registerPlanningPass(stage: string, definition: PlanningPassDefinition): () => void {
  if (!STAGE_NAME.test(stage)) throw new Error(`Planning stage name ${JSON.stringify(stage)} is not a lower-case identifier.`);
  if (!definition.kind || definition.kind.includes(":")) {
    throw new Error(`Planning stage ${stage} needs a kind without ":".`);
  }
  if (!definition.passVersion?.trim()) throw new Error(`Planning stage ${stage} needs a passVersion.`);
  if (definition.appliesTo !== undefined && typeof definition.appliesTo !== "function") throw new Error(`Planning stage ${stage} has invalid applicability.`);
  const schemaVersion = definition.schemaVersion ?? 1;
  if (!Number.isSafeInteger(schemaVersion) || schemaVersion < 1) {
    throw new Error(`Planning stage ${stage} has an invalid schemaVersion.`);
  }
  /*
   * The runner links an existing artifact of the same (kind, key, inputs_sha,
   * pass_version) instead of running. Two stages writing one kind under one
   * passVersion would link EACH OTHER'S results, so that pair is refused.
   */
  if (definition.revisionPassVersion !== undefined && (!definition.revisionPassVersion.trim() || definition.revisionPassVersion === definition.passVersion)) {
    throw new Error(`Planning stage ${stage} needs a revisionPassVersion of its own.`);
  }
  const versions = (pass: Pick<PlanningPassDefinition, "passVersion" | "revisionPassVersion">) => [pass.passVersion, ...(pass.revisionPassVersion ? [pass.revisionPassVersion] : [])];
  for (const [other, registered] of registry()) {
    const shared = other !== stage && registered.kind === definition.kind ? versions(definition).find((version) => versions(registered).includes(version)) : undefined;
    if (shared !== undefined) {
      throw new Error(
        `Planning stage ${other} already writes ${definition.kind} as passVersion ${shared}; give ${stage} its own passVersion.`,
      );
    }
  }
  const entry: RegisteredPlanningPass = {
    ...definition,
    stage,
    schemaVersion,
    origin: definition.origin ?? "brain",
  };
  registry().set(stage, entry);
  for (const listener of [...listeners()]) {
    try {
      listener();
    } catch {
      /* a listener never breaks a registration */
    }
  }
  return () => {
    if (registry().get(stage) === entry) registry().delete(stage);
  };
}

export function planningPass(stage: string): RegisteredPlanningPass | null {
  return registry().get(stage) ?? null;
}

/** In the Director's order (`order`), then by name. */
export function registeredPlanningPasses(): RegisteredPlanningPass[] {
  const rank = (pass: RegisteredPlanningPass) => pass.order ?? Number.MAX_SAFE_INTEGER;
  return [...registry().values()].sort((a, b) => rank(a) - rank(b) || a.stage.localeCompare(b.stage));
}

/** A UI/admission projection only: the runner deliberately never substitutes or migrates a durable job with it. */
export function planningPassApplies(pass: Pick<PlanningPassDefinition, "appliesTo">, project: Project): boolean {
  return pass.appliesTo ? pass.appliesTo(project) === true : true;
}
