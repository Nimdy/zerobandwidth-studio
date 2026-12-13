import "server-only";
import { servedBuildIdentity } from "@/lib/system/build-identity";
import { serviceStatuses } from "@/lib/system/services";
import { currentRuntimePolicy, directorPlannerRoutingAllowed } from "@/lib/system/hardware/profiles";
import { DIRECTOR_MODEL_ROUTING, DIRECTOR_MODEL_ROUTING_LANES } from "./model-routing-mode";
import { renderQueueSnapshot } from "@/lib/projects/queue-admin";
import { DIRECTOR_OPERATION_KINDS, DIRECTOR_UNSUPPORTED_OPERATION_IDS } from "./operation-catalogue";
import { DIRECTOR_STUDIO_KINDS } from "./semantic-shot-intent";
import { DIRECTOR_TYPED_BOUND } from "./typed-authority";
import { BRAIN_ARCH_GROUPS, BRAIN_ARCH_NODES } from "./brain-architecture";
import { directorTraceStorage, listDirectorTurnTraces } from "./turn-trace-server";

/**
 * THE DIRECTOR BRAIN'S OVERVIEW (2026-11-30): the system as it is NOW, read at request time, never copied from a report.
 * RUNTIME HEALTH only: what serves, what is switched on, which models answer, what is running, how recent turns ended and
 * whether capture is healthy. It says nothing about qualification; that is the Maturity view's, from the versioned
 * evidence. Read-only: services are probed with their own health checks, nothing is started, stopped or written.
 */

export interface DirectorBrainOverview {
  readonly schema: "director-brain-overview-v1";
  readonly readAt: string;
  readonly build: { readonly slot: string | null; readonly buildId: string | null; readonly servedRevision: string | null };
  readonly config: {
    readonly semantic: "on" | "off";
    readonly semanticPlanning: "on" | "off";
    readonly hardwareProfile: string;
    readonly typedWordsAsCards: boolean;
  };
  readonly models: readonly { readonly id: string; readonly name: string; readonly installed: boolean; readonly running: boolean; readonly role: string }[];
  readonly semanticAvailable: { readonly now: boolean; readonly why: string };
  readonly activity: { readonly queueReadable: boolean; readonly comfyReadable: boolean; readonly queueItems: number; readonly kinds: Readonly<Record<string, number>>; readonly runningTurns: number };
  readonly recent: {
    readonly turns: number;
    readonly since: string | null;
    readonly byState: Readonly<Record<string, number>>;
    readonly byBranch: Readonly<Record<string, number>>;
    readonly byOrigin: Readonly<Record<string, number>>;
    readonly modelInvoked: number;
    readonly withheld: number;
    readonly sentencesRemoved: number;
    readonly notDelivered: number;
  };
  readonly capture: { readonly enabled: boolean; readonly rows: number; readonly bytes: number; readonly retentionDays: number; readonly retentionRows: number; readonly maxEvents: number;
    readonly recentLive: number; readonly recentRecordedOnly: number; readonly recentDropped: number; readonly recentOverheadMs: number | null };
  readonly coverage: { readonly operations: number; readonly semanticReachable: number; readonly unsupported: number; readonly typedExceptions: number;
    readonly subsystems: number; readonly groups: number; readonly instrumented: number };
}

/* Which service is which model, as `lib/system/services.ts` names them (ids are the System page's). The planner's and the
   4B's conversation roles follow the model-routing switch (`model-routing-mode.ts`) and this host's profile, read here, never
   restated from a report. */
function modelRoles(profile: ReturnType<typeof currentRuntimePolicy>["id"]): Readonly<Record<string, string>> {
  const routed = DIRECTOR_MODEL_ROUTING === "on" && directorPlannerRoutingAllowed(profile);
  const lanes = DIRECTOR_MODEL_ROUTING_LANES.join(", ");
  return {
    planner: routed
      ? `the 35B planner: the semantic reading, planning passes and story work; also answers the ${lanes} conversation lanes when it is loaded and idle`
      : "the 35B planner: the semantic reading, planning passes and story work (model routing is off or not allowed on this host, so it answers no conversation lane)",
    brain: routed
      ? `the 4B chat model: the ${lanes} conversation lanes when the planner is not loaded and idle, and every other conversation lane`
      : "the 4B chat model: every conversation answer",
    vlm: "the vision model: picture reading for checks",
  };
}
const tally = (values: readonly string[]) => values.reduce<Record<string, number>>((acc, key) => { acc[key] = (acc[key] ?? 0) + 1; return acc; }, {});

export async function directorBrainOverview(): Promise<DirectorBrainOverview> {
  const [build, services, queue] = await Promise.all([
    servedBuildIdentity().catch(() => ({ slot: null, buildId: null, servedRevision: null })),
    serviceStatuses().catch(() => []),
    renderQueueSnapshot().catch(() => null),
  ]);
  const semantic = process.env.ZB_DIRECTOR_SEMANTIC === "on" ? "on" : "off";
  const planning = semantic === "on" && process.env.ZB_DIRECTOR_SEMANTIC_PLANNING !== "off" ? "on" : "off";
  const roles = modelRoles(currentRuntimePolicy().id);
  const models = services.filter(row => row.id in roles).map(row => ({ id: row.id, name: row.name, installed: row.installed, running: row.running, role: roles[row.id] }));
  const planner = models.find(row => row.id === "planner");
  const semanticAvailable = semantic === "off" ? { now: false, why: "The semantic switch (ZB_DIRECTOR_SEMANTIC) is off on this server." }
    : !planner ? { now: false, why: "No planner service is registered on this machine." }
    : planner.running ? { now: true, why: "The switch is on and the planner model answers its health check." }
    : { now: false, why: "The switch is on but the planner model is not answering now (it is released while stills and clips render). A turn waits for it, then on a Film with Shots says the message could not be read and changed nothing; on a Film with no Shots its first conversation answers." };
  const recentRows = listDirectorTurnTraces({ scope: "all", origin: "any", limit: 100 }).rows;
  const storage = directorTraceStorage();
  const overheads = recentRows.map(row => row.capture.overheadMs).filter((value): value is number => typeof value === "number");
  return {
    schema: "director-brain-overview-v1",
    readAt: new Date().toISOString(),
    build: { slot: build.slot ?? null, buildId: build.buildId ?? null, servedRevision: build.servedRevision ?? null },
    config: { semantic, semanticPlanning: planning, hardwareProfile: currentRuntimePolicy().id, typedWordsAsCards: semantic === "on" },
    models, semanticAvailable,
    activity: {
      queueReadable: !!queue, comfyReadable: queue?.comfyReachable ?? false, queueItems: queue?.items.length ?? 0,
      kinds: tally((queue?.items ?? []).map(item => String((item as { kind?: unknown }).kind ?? "work"))),
      runningTurns: recentRows.filter(row => row.state === "running").length,
    },
    recent: {
      turns: recentRows.length, since: recentRows.at(-1)?.startedAt ?? null,
      byState: tally(recentRows.map(row => row.state)), byBranch: tally(recentRows.map(row => row.summary.branch)), byOrigin: tally(recentRows.map(row => row.origin)),
      modelInvoked: recentRows.filter(row => row.summary.modelInvoked).length,
      withheld: recentRows.filter(row => row.summary.withheldBy.length > 0).length,
      sentencesRemoved: recentRows.reduce((sum, row) => sum + (row.summary.removed ?? 0), 0),
      notDelivered: recentRows.filter(row => row.summary.delivered === false).length,
    },
    capture: { ...storage,
      recentLive: recentRows.filter(row => row.capture.source === "live").length, recentRecordedOnly: recentRows.filter(row => row.capture.source !== "live").length,
      recentDropped: recentRows.reduce((sum, row) => sum + row.capture.dropped, 0),
      recentOverheadMs: overheads.length ? Math.round(overheads.reduce((a, b) => a + b, 0) / overheads.length * 10) / 10 : null },
    coverage: {
      operations: DIRECTOR_OPERATION_KINDS.length, semanticReachable: DIRECTOR_STUDIO_KINDS.length, unsupported: DIRECTOR_UNSUPPORTED_OPERATION_IDS.length,
      typedExceptions: DIRECTOR_TYPED_BOUND.length, subsystems: BRAIN_ARCH_NODES.length, groups: BRAIN_ARCH_GROUPS.length,
      instrumented: BRAIN_ARCH_NODES.filter(node => node.events.length).length,
    },
  };
}
