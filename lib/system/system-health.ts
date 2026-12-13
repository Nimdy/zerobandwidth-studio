/**
 * THE SYSTEM PAGE'S READING OF GET /api/system, in plain words (2026-11-16, owner: "the system page needs a UI UX
 * overhaul"). A first-time user lands on System to learn whether this machine and its services are ready; an expert
 * comes for the numbers. This module turns the route's snapshot into both, and nothing else:
 *
 *  - no fetch, clock, DOM or React, so the summary a page shows is a function of the snapshot it was given;
 *  - a value the route did not report is `null` here and "not reported" on the page, never 0;
 *  - on unified memory (the DGX Spark's GB10) the GPU has no pool of its own: the route fills the GPU's memory from
 *    /proc/meminfo (MemTotal less MemAvailable), so the page shows ONE pool, shared with the CPU, from that one source.
 *
 * The thresholds are the page's own colours (they were the old page's: 60/85 CPU, 75/90 memory, 80/92 disk), not a
 * guardian. Admission, residency and memory refusals stay with the worker and the guardian; nothing here gates work.
 */

export type GpuMemoryKind = "discrete" | "unified";

/** The route's GPU reading (lib/system/gpu.ts `GpuStats`). Optional fields may be missing from an older server. */
export interface SystemGpu {
  readonly available: boolean;
  readonly name?: string;
  readonly utilGpu?: number | null;
  readonly utilMem?: number | null;
  readonly memUsedMB?: number | null;
  readonly memTotalMB?: number | null;
  readonly memUsedPct?: number | null;
  readonly memoryKind?: GpuMemoryKind;
  readonly tempC?: number | null;
  readonly powerW?: number | null;
  readonly powerLimitW?: number | null;
  readonly fanPct?: number | null;
  readonly detail?: string;
}

/** The route's host reading (lib/system/services.ts `HardwareStats`). */
export interface SystemHardware {
  readonly cpu: { readonly cores: number; readonly load1: number; readonly loadPct: number; readonly model: string };
  readonly ram: {
    readonly totalGB: number;
    /** Total less MemFree: counts the page cache as used. */
    readonly usedGB: number;
    readonly usedPct: number;
    readonly availableGB?: number | null;
    readonly swapUsedGB?: number | null;
  };
  readonly disk: { readonly mount: string; readonly totalGB: number; readonly usedGB: number; readonly usedPct: number } | null;
}

export interface SystemService {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly port: number | null;
  readonly installed: boolean;
  readonly running: boolean;
  readonly setupHint: string;
}

export interface SystemWorker {
  readonly generation: number | null;
  readonly running: boolean;
  readonly runningGeneration?: number | null;
  readonly supersedes: number;
  readonly lastSupersedeAt?: string | null;
  readonly lastRetiredAt?: string | null;
  readonly authoritative?: { readonly generation: number; readonly updatedAt: string | null } | null;
}

export interface SystemPlatform {
  readonly arch?: string;
  readonly topology?: string;
  readonly memoryModel?: string;
  readonly gpuName?: string | null;
  readonly computeCapability?: string | null;
  readonly sm?: string | null;
  readonly physicalCapacityBytes?: number | null;
  readonly profileId?: string;
  readonly generationQualified?: boolean;
}

/** A switch journal entry, as GET /api/system reports it (lib/projects/model-residency.ts `ComfySystemPageSwitch`). */
export interface SystemComfySwitch {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly reason: string;
  readonly phase: string;
  readonly issuedAt: string;
  readonly closedAt: string | null;
  readonly detail: string | null;
}

/**
 * THE SPARK'S COMFYUI, BEYOND "DOES /system_stats ANSWER" (2026-11-23): GET /api/system's `comfy` block, on the DGX
 * Spark only (lib/projects/model-residency.ts `comfySystemPageState`). Absent anywhere else, where the page reads as it
 * always did.
 */
export interface SystemComfyState {
  readonly answering: boolean;
  readonly policy: { readonly id: string; readonly argv: string | null; readonly detail: string | null };
  /** The zb-comfy user unit, from one read-only `systemctl --user show`. */
  readonly unit: {
    readonly ok: boolean;
    readonly activeState: string | null;
    readonly subState: string | null;
    readonly result: string | null;
    readonly nRestarts: number | null;
    readonly mainPid: number | null;
    readonly mainStartedAt: string | null;
    readonly inactiveSince: string | null;
    readonly output: string;
  };
  readonly unitPolicy: string | null;
  readonly setBy: "cockpit" | "hand";
  readonly inFlight: SystemComfySwitch | null;
  readonly hold: { readonly since: string; readonly until: string; readonly detail: string | null } | null;
  readonly last: SystemComfySwitch | null;
  readonly codingMode: boolean;
  /** What each switch would be refused with right now, from the same pure checks the route makes; null when it would go ahead. */
  readonly refusals: { readonly start: string | null; readonly stop: string | null; readonly restart: string | null };
  readonly observedAt: string;
}

export interface SystemSnapshot {
  readonly gpu: SystemGpu;
  readonly hardware: SystemHardware;
  readonly services: readonly SystemService[];
  readonly busy: string | null;
  readonly workers?: { readonly gpu: SystemWorker };
  /** Why the planner brain's Start and Restart are refused right now, or null (the route's own sentence). */
  readonly plannerStartRefusal?: string | null;
  /** A held planner start (the guard's active mode only): its reason, its end, and whether "Check again now" is left. */
  readonly plannerStartHold?: { readonly reason: string; readonly until: string; readonly earlyCheck: boolean } | null;
  readonly platform?: SystemPlatform;
  /** The DGX Spark's ComfyUI unit and guardian (2026-11-23); absent on any other machine. */
  readonly comfy?: SystemComfyState | null;
}

/** The success response's minimum shape; anything less is refused and the last good snapshot kept. */
export function isSystemSnapshot(value: unknown): value is SystemSnapshot {
  const next = value as SystemSnapshot | null;
  return Boolean(next) && typeof next?.gpu?.available === "boolean" && Boolean(next?.hardware?.cpu) && Boolean(next?.hardware?.ram)
    && typeof next?.hardware?.cpu?.model === "string" && Array.isArray(next?.services);
}

/* ------------------------------------------------------------------ numbers */

export const NOT_REPORTED = "not reported";

/** A finite number, or null: undefined, null and NaN all read "not reported", never 0. */
export function reported(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function formatNumber(value: number | null | undefined, places = 0): string {
  const n = reported(value);
  return n === null ? NOT_REPORTED : n.toLocaleString("en-US", { maximumFractionDigits: places, minimumFractionDigits: places });
}

/** Meter severity: the fill's colour and the word beside the value. */
export type MeterTone = "normal" | "warn" | "hot";

export function meterTone(pct: number | null, warnAbove: number, hotAbove: number): MeterTone {
  if (pct === null) return "normal";
  return pct > hotAbove ? "hot" : pct > warnAbove ? "warn" : "normal";
}

export const THRESHOLDS = {
  cpu: { warn: 60, hot: 85 },
  memory: { warn: 75, hot: 90 },
  disk: { warn: 80, hot: 92 },
  /* °C. Consumer and datacentre NVIDIA parts begin to slow themselves in the high 80s. */
  temperature: { warn: 84, hot: 91 },
  /* GB of swap in use. The route's own note: a clip whose text encoder swapped took 2.4x as long (2026-08-27). */
  swapGB: 2,
} as const;

/* ------------------------------------------------------------------ memory */

export interface MemoryPool {
  readonly usedGB: number;
  readonly totalGB: number;
  readonly freeGB: number;
  readonly pct: number;
}

export interface MemoryReading {
  readonly kind: GpuMemoryKind;
  /**
   * System memory: on unified memory the one pool the CPU and GPU share (the GPU's own MemTotal-less-MemAvailable
   * reading); on discrete memory the host's RAM, in use counted as total less MemAvailable when the route reports it,
   * so the page cache a model load leaves behind does not read as memory in use.
   */
  readonly system: MemoryPool | null;
  /** The card's own VRAM on discrete memory; null on unified memory, where there is no separate pool. */
  readonly gpu: MemoryPool | null;
  readonly swapUsedGB: number | null;
}

const MIB_PER_GB = 1024;

function pool(usedGB: number, totalGB: number, pct?: number | null): MemoryPool | null {
  if (!(totalGB > 0)) return null;
  return { usedGB, totalGB, freeGB: Math.max(0, totalGB - usedGB), pct: reported(pct) ?? Math.round((usedGB / totalGB) * 100) };
}

/** Swap that matters: past its line while the pool is past its warning line (see the attention item below). The memory tile's badge reads the same rule. */
export function swapUnderPressure(memory: MemoryReading): boolean {
  return memory.swapUsedGB !== null && memory.swapUsedGB >= THRESHOLDS.swapGB && memory.system !== null && memory.system.pct > THRESHOLDS.memory.warn;
}

export function memoryReading(snapshot: SystemSnapshot): MemoryReading {
  const { gpu, hardware } = snapshot;
  const swapUsedGB = reported(hardware.ram.swapUsedGB);
  const gpuUsed = reported(gpu.memUsedMB);
  const gpuTotal = reported(gpu.memTotalMB);
  const gpuPool = gpu.available && gpuUsed !== null && gpuTotal !== null
    ? pool(gpuUsed / MIB_PER_GB, gpuTotal / MIB_PER_GB, gpu.memUsedPct)
    : null;
  if (gpu.available && gpu.memoryKind === "unified" && gpuPool) {
    return { kind: "unified", system: gpuPool, gpu: null, swapUsedGB };
  }
  const total = reported(hardware.ram.totalGB);
  const available = reported(hardware.ram.availableGB);
  const system = total === null ? null
    : available !== null ? pool(Math.max(0, total - available), total)
      : pool(reported(hardware.ram.usedGB) ?? 0, total, hardware.ram.usedPct);
  return { kind: "discrete", system, gpu: gpuPool, swapUsedGB };
}

/* ------------------------------------------------------------------ services */

/**
 * WHICH SERVICES THE STUDIO CANNOT WORK WITHOUT. The README calls ComfyUI the render engine every producer lane needs
 * and the brain, VLM critic, Voice Designer and planner optional; the forensic analyzers serve the Forensics Lab only.
 * A stopped optional service is a fact on the page, not a problem in its summary.
 */
const REQUIRED_SERVICES: ReadonlySet<string> = new Set(["comfyui"]);

export function serviceRequired(id: string): boolean {
  return REQUIRED_SERVICES.has(id);
}

/** Required services first, then the route's own order. */
export function orderedServices(services: readonly SystemService[]): SystemService[] {
  return services.map((service, index) => ({ service, index }))
    .sort((a, b) => Number(serviceRequired(b.service.id)) - Number(serviceRequired(a.service.id)) || a.index - b.index)
    .map(({ service }) => service);
}

/** "Running", "Stopped" or "Not installed": the one word a card and the summary use for a service. */
export type ServiceState = "running" | "stopped" | "missing";

export function serviceState(service: SystemService): ServiceState {
  return !service.installed ? "missing" : service.running ? "running" : "stopped";
}

const PORT_SUFFIX = /\s*\(:\d+\)\s*$/;

/**
 * The registry's description, split into what the service is FOR (its first sentence, the port the card already
 * shows taken off) and the rest (operating notes for an expert, behind the card's details). Nothing is dropped.
 */
export function serviceDescription(description: string): { readonly purpose: string; readonly notes: string } {
  const text = description.trim();
  const end = text.search(/\.(\s|$)/);
  const first = end === -1 ? text : text.slice(0, end);
  const rest = end === -1 ? "" : text.slice(end + 1).trim();
  return { purpose: first.replace(PORT_SUFFIX, "").trim() || text, notes: rest };
}

/* What stopping each service interrupts, in the words of what the producer is doing. Unknown ids read the generic line. */
const INTERRUPTS: Readonly<Record<string, string>> = {
  comfyui: "ComfyUI renders every still and clip. Stopping it ends any render in progress, and nothing renders until it runs again.",
  brain: "The brain answers the Director and writes suggestions and storyboard drafts. A reply it is writing now is lost.",
  vlm: "The VLM critic reviews keyframes and answers the Lab's picture and clip questions. A review in progress is lost.",
  planner: "The planner brain writes the Director's planning passes. A pass it is writing now is interrupted.",
  voice: "The Voice Designer makes and auditions character voices. A voice it is making now is lost.",
  forensics: "The forensic analyzers run the Forensics Lab's analyses. The service refuses to stop or restart while an analysis is active.",
};

export interface ServiceActionConfirmation {
  readonly title: string;
  readonly body: string;
  readonly confirmLabel: string;
  readonly danger: true;
}

/*
 * THE SPARK'S COMFYUI RESTART IS THE GUARDIAN'S (2026-11-23): POST /api/system/service restarts it in place through
 * the orchestrator, and refuses while anything is on the GPU, so it never ends a render and runs no script.
 */
const GUARDED_COMFY_RESTART = "The guardian restarts ComfyUI in place, under the memory mode it runs now, and empties its memory, "
  + "so the next still or clip loads its models again. While anything is rendering or queued it restarts nothing and says why.";
/* And so are its Stop and its Recover (2026-11-23): the unit's own stop job, and the unit's own start of a hung ComfyUI. */
const GUARDED_COMFY_STOP = "The guardian stops ComfyUI's unit once nothing is rendering or queued, and its memory is freed; "
  + "nothing renders until it is started again here. While anything is rendering or queued it stops nothing and says why.";
const GUARDED_COMFY_RECOVER = "ComfyUI's unit is running, but ComfyUI does not answer. The guardian restarts the unit under the memory mode "
  + "it holds, so whatever ComfyUI was doing is lost. While anything is rendering or queued it does nothing and says why.";

/** The System page's switches: Recover is the guardian's start of a Spark ComfyUI that runs and does not answer. */
export type ServiceSwitch = "start" | "stop" | "restart" | "recover";

/**
 * WHAT A STOP OR RESTART INTERRUPTS, said before it runs. Start interrupts nothing and asks nothing, as it always has.
 * `busy` is the route's own sentence for GPU work in flight; it is quoted for ComfyUI, the one service a render runs in.
 * `profileId` is the snapshot's hardware profile: on the DGX Spark a ComfyUI restart, stop or recover is the
 * guardian's, not a script's.
 */
export function serviceActionConfirmation(
  service: SystemService,
  action: ServiceSwitch,
  busy: string | null,
  profileId: string | null = null,
): ServiceActionConfirmation | null {
  if (action === "start") return null;
  const working = service.id === "comfyui" && busy ? ` Working now: ${busy}` : "";
  if (service.id === "comfyui" && profileId === "dgx-spark") {
    const guarded = action === "restart" ? GUARDED_COMFY_RESTART : action === "stop" ? GUARDED_COMFY_STOP : GUARDED_COMFY_RECOVER;
    const verb = action === "restart" ? "Restart" : action === "stop" ? "Stop" : "Recover";
    return { title: `${verb} ${service.name}?`, body: `${guarded}${working}`, confirmLabel: `${verb} ${service.name}`, danger: true };
  }
  if (action === "recover") {
    /* Only the Spark's ComfyUI is ever offered Recover; anything else asks as a restart would. */
    return serviceActionConfirmation(service, "restart", busy, profileId);
  }
  const interrupts = INTERRUPTS[service.id] ?? `${service.name} stops answering, and anything using it now is interrupted.`;
  const after = action === "restart"
    ? " It starts again straight away, through the same script the command line uses."
    : " It stays stopped until you start it again here or from the command line.";
  return {
    title: action === "restart" ? `Restart ${service.name}?` : `Stop ${service.name}?`,
    body: `${interrupts}${working}${after}`,
    confirmLabel: action === "restart" ? `Restart ${service.name}` : `Stop ${service.name}`,
    danger: true,
  };
}

/* ------------------------------------------------------------------ the Spark's ComfyUI, in plain words */

/**
 * WHAT THE SPARK'S COMFYUI IS DOING, AND WHAT A PERSON CAN DO ABOUT IT (2026-11-23). The page used to read one 1.5 s
 * /system_stats probe, so a ComfyUI starting, restarting, hung, crashed, past systemd's start limit, stopped by hand or
 * by the page, or kept down by CODING mode all read "Stopped" beside a Start that ran a script which could not start it.
 * This reads the route's `comfy` block (the unit's own state, the guardian's journal and its refusals) into one
 * condition: the word the card wears, one sentence of what it is and what happens next, the guarded switches it offers,
 * and the guardian's refusal of them right now, in its words. Pure: the same block always reads the same.
 *
 *   restarting / stopping   the guardian is restarting, starting or stopping it (a journal entry in flight), or its
 *                           unit is stopping it; nothing to press
 *   coding                  CODING mode: SGLang has the GPU and ComfyUI does not run; nothing to press here
 *   running                 it answers: Restart and Stop
 *   held                    it answers, and a failed restart holds the guardian's restarts and stops for 15 minutes
 *   starting                its unit is starting it, or started it less than three minutes ago; nothing to press
 *   checking                its unit runs it and it missed one reading; the page reads it again
 *   not-answering           its unit has run it past its load window and two readings in a row went unanswered: Recover
 *   crashed                 it ended on its own (and its unit restarts it by itself, or did not): Start when it did not
 *   start-limit             three crashes in fifteen minutes and systemd stopped restarting it: Start
 *   stopped                 its unit is stopped, by the page or outside the guardian: Start
 *   unknown                 it does not answer and its unit could not be read: Start (refused with the probe's reason)
 */
export type ComfyConditionKind =
  | "running" | "held" | "restarting" | "stopping" | "starting" | "checking"
  | "not-answering" | "crashed" | "start-limit" | "stopped" | "coding" | "unknown";

/** The card's switches for the Spark's ComfyUI. Recover sends the route's start, which restarts a hung unit. */
export type ComfySwitch = "start" | "recover" | "restart" | "stop";

export interface ComfyCondition {
  readonly kind: ComfyConditionKind;
  /** The word the card wears. */
  readonly word: string;
  /** One plain sentence: what it is, and what happens next. */
  readonly detail: string;
  readonly tone: "good" | "warm" | "accent" | "muted";
  readonly actions: readonly ComfySwitch[];
  /** Why the guardian would refuse an offered switch right now, in its own words; null when it would go ahead. */
  readonly heldReason: string | null;
  readonly heldTitle: string | null;
  /** Something is already bringing it up or down: nothing renders yet, and nothing needs a person. */
  readonly transitional: boolean;
}

/** Readings in a row a running unit's ComfyUI may miss before it is said not to answer: one slow reply is not a hang. */
export const COMFY_NOT_ANSWERING_POLLS = 2;
/** A unit that started ComfyUI this recently is loading, not hung (restart-comfy-user.sh's own ready wait). */
export const COMFY_LOAD_WINDOW_MS = 180_000;

const SWITCH_WORDS: Readonly<Record<string, string>> = {
  "bf16-ltx": "for a BF16 Run",
  "dev-ltx": "for a dev (guided) Run",
  "return-to-studio": "back to studio for the next Run",
  "idle-return": "back to studio while idle",
  "node-pack-reload": "to load new node packs",
  "external-trainer": "empty, for a training run",
  "planner-start": "empty, so the planner brain can start",
  "idle-reclaim": "empty: the idle pool was at the out-of-memory edge",
  "load-reclaim": "empty: a Run's load was short of memory ComfyUI still held",
  "system-page": "from the System page",
};

const ENDED: Readonly<Record<string, string>> = {
  "exit-code": "it exited with an error",
  signal: "a signal ended it",
  "core-dump": "it crashed",
  "oom-kill": "the kernel ended it for memory",
  timeout: "it timed out",
  watchdog: "its watchdog ended it",
};

function clock(iso: string | null | undefined): string {
  const ms = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(ms) ? new Date(ms).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" }) : "an unknown time";
}

function policyWords(comfy: SystemComfyState): string {
  const id = comfy.policy.id;
  return id === "studio" ? "studio (--gpu-only)" : id === "d0" ? "d0 (--lowvram)" : id === "d1" ? "d1" : "flags no memory mode writes";
}

export function comfyCondition(comfy: SystemComfyState, options: { readonly unansweredPolls?: number } = {}): ComfyCondition {
  const nowMs = Date.parse(comfy.observedAt);
  const polls = options.unansweredPolls ?? 0;
  const none = { actions: [] as const, heldReason: null, heldTitle: null };
  const start = comfy.refusals.start;
  const offerStart = (kind: ComfyConditionKind, word: string, detail: string): ComfyCondition => ({
    kind, word, detail, tone: "warm", actions: ["start"], heldReason: start, heldTitle: start ? "Start waits" : null, transitional: false,
  });

  // The guardian at work: a journal entry in flight.
  const entry = comfy.inFlight;
  if (entry) {
    if (entry.to === "stopped") {
      return { kind: "stopping", word: "Stopping…", detail: `The guardian is stopping its unit (asked from the System page at ${clock(entry.issuedAt)}).`, tone: "accent", ...none, transitional: true };
    }
    if (entry.reason === "system-page-start") {
      return { kind: "restarting", word: "Starting…", detail: `The guardian is starting its unit under ${entry.to} (asked from the System page at ${clock(entry.issuedAt)}); it answers once its models and node packs load.`, tone: "accent", ...none, transitional: true };
    }
    const why = SWITCH_WORDS[entry.reason] ?? entry.reason;
    const mode = entry.from === entry.to ? `under ${entry.to}` : `from ${entry.from} to ${entry.to}`;
    return { kind: "restarting", word: "Restarting…", detail: `The guardian is restarting it ${mode}, ${why}, since ${clock(entry.issuedAt)}; a restart takes up to four minutes.`, tone: "accent", ...none, transitional: true };
  }
  if (comfy.codingMode && !comfy.answering) {
    return { kind: "coding", word: "CODING mode", detail: "The Spark is in CODING mode: SGLang has the GPU, and ComfyUI does not run until the studio is brought up again (npm run studio:dgx).", tone: "muted", ...none, transitional: false };
  }
  if (comfy.answering) {
    /* Restart and Stop are both offered: say each refusal, once when they agree. */
    const { restart, stop } = comfy.refusals;
    const refusal = restart && stop && restart !== stop ? `Restart: ${restart}. Stop: ${stop}.` : restart ?? stop;
    const hold = comfy.hold;
    if (hold) {
      return {
        kind: "held",
        word: "Held",
        detail: `ComfyUI answers under ${policyWords(comfy)}, but a restart failed at ${clock(hold.since)}${hold.detail ? ` (${hold.detail})` : ""}, so the guardian restarts and stops nothing until ${clock(hold.until)}.`,
        tone: "warm",
        actions: ["restart", "stop"],
        heldReason: refusal,
        heldTitle: refusal ? "Restart and Stop wait" : null,
        transitional: false,
      };
    }
    return {
      kind: "running",
      word: "Running",
      detail: `ComfyUI answers under ${policyWords(comfy)}${comfy.setBy === "cockpit" ? ", the memory mode the guardian last set" : ""}.`,
      tone: "good",
      actions: ["restart", "stop"],
      heldReason: refusal,
      heldTitle: refusal ? "Restart and Stop wait" : null,
      transitional: false,
    };
  }

  // It does not answer: the unit says why.
  const { unit } = comfy;
  if (!unit.ok) return offerStart("unknown", "Not answering", `ComfyUI does not answer, and its unit could not be read (${unit.output}).`);
  const ended = unit.result && unit.result !== "success" ? ENDED[unit.result] ?? `it ended: ${unit.result}` : null;
  if (unit.activeState === "deactivating") {
    return { kind: "stopping", word: "Stopping…", detail: "Its unit is stopping ComfyUI.", tone: "accent", ...none, transitional: true };
  }
  if (unit.activeState === "activating" && unit.subState === "auto-restart") {
    return {
      kind: "crashed",
      word: "Crashed",
      detail: `ComfyUI stopped unexpectedly${ended ? ` (${ended})` : ""}, and its unit starts it again by itself within 20 seconds${unit.nRestarts ? ` (automatic restart ${unit.nRestarts})` : ""}.`,
      tone: "warm",
      ...none,
      transitional: true,
    };
  }
  if (unit.activeState === "activating") {
    return { kind: "starting", word: "Starting…", detail: "Its unit is starting ComfyUI; it answers once its models and node packs load.", tone: "accent", ...none, transitional: true };
  }
  if (unit.activeState === "active" || unit.activeState === "reloading") {
    const age = unit.mainStartedAt ? nowMs - Date.parse(unit.mainStartedAt) : Number.NaN;
    if (Number.isFinite(age) && age >= 0 && age < COMFY_LOAD_WINDOW_MS) {
      return { kind: "starting", word: "Starting…", detail: `Its unit started ComfyUI ${Math.round(age / 1000)} s ago; it answers once its models and node packs load, within ${COMFY_LOAD_WINDOW_MS / 60_000} minutes.`, tone: "accent", ...none, transitional: true };
    }
    if (polls < COMFY_NOT_ANSWERING_POLLS) {
      return { kind: "checking", word: "Checking…", detail: "Its unit is running ComfyUI, but ComfyUI did not answer the last reading. The page asks again in five seconds.", tone: "accent", ...none, transitional: true };
    }
    return {
      kind: "not-answering",
      word: "Not answering",
      detail: `Its unit has run ComfyUI since ${clock(unit.mainStartedAt)}, but ComfyUI has not answered ${polls} readings in a row. Recover restarts the unit through the guardian; whatever ComfyUI was doing is lost.`,
      tone: "warm",
      actions: ["recover"],
      heldReason: start,
      heldTitle: start ? "Recover waits" : null,
      transitional: false,
    };
  }
  if (unit.activeState === "failed") {
    if (unit.result === "start-limit-hit") {
      return offerStart("start-limit", "Crash limit", "ComfyUI crashed three times in fifteen minutes, so its unit stopped restarting it (systemd's start limit). Start clears the limit and starts it once.");
    }
    return offerStart("crashed", "Crashed", `ComfyUI stopped unexpectedly${ended ? ` (${ended})` : ""}, and its unit did not start it again.`);
  }
  const last = comfy.last;
  const byPage = last !== null && last.to === "stopped" && last.phase === "verified";
  return offerStart(
    "stopped",
    "Stopped",
    byPage
      ? `Stopped from the System page at ${clock(last.closedAt ?? last.issuedAt)}. Nothing renders until it is started again.`
      : `Its unit is stopped${unit.inactiveSince ? ` (since ${clock(unit.inactiveSince)})` : ""}, not by the guardian: by hand, or by the studio going down. Nothing renders until it is started.`,
  );
}

/** The summary's item for the Spark's ComfyUI, or null while it runs or something is already bringing it back. */
function comfyAttention(condition: ComfyCondition, service: SystemService): HealthItem | null {
  if (condition.kind === "running" || condition.transitional) return null;
  const titles: Partial<Record<ComfyConditionKind, string>> = {
    held: `A ${service.name} restart failed`,
    coding: "The Spark is in CODING mode",
    "not-answering": `${service.name} is not answering`,
    crashed: `${service.name} crashed`,
    "start-limit": `${service.name} reached its crash limit`,
    stopped: `${service.name} is stopped`,
    unknown: `${service.name} is not answering`,
  };
  const hint = condition.actions.includes("recover") ? " Recover it under Services below."
    : condition.actions.includes("start") ? " Start it under Services below." : "";
  return {
    id: `service-${service.id}-${condition.kind}`,
    serviceId: service.id,
    title: titles[condition.kind] ?? `${service.name}: ${condition.word}`,
    detail: `${condition.detail}${hint}`,
  };
}

/* ------------------------------------------------------------------ the summary */

export type HealthTone = "good" | "attention" | "problem" | "unknown";

export interface HealthItem {
  /** Stable, for keys and tests. */
  readonly id: string;
  readonly title: string;
  readonly detail: string;
  /** The service card it concerns, when there is one. */
  readonly serviceId?: string;
}

export interface SystemHealth {
  readonly tone: HealthTone;
  readonly headline: string;
  /** Things worth acting on, most important first. Each is counted in the headline. */
  readonly attention: readonly HealthItem[];
  readonly services: { readonly running: number; readonly installed: number; readonly missing: number; readonly total: number };
  /** The Spark's ComfyUI, read from the route's `comfy` block; absent on any other machine. */
  readonly comfy?: ComfyCondition | null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * IS THIS MACHINE READY, in plain words. Attention is reserved for what stops or slows the studio: no GPU reading,
 * the render engine stopped or missing, memory nearly full or spilling to swap, a hot GPU, a nearly full disk.
 * Optional services that are stopped or not installed are counted, never alarmed; a full GPU memory on a discrete
 * card is what a render does, so it colours its meter and stays out of the summary.
 */
export function systemHealth(
  snapshot: SystemSnapshot | null,
  error: string | null,
  /** Readings in a row the Spark's ComfyUI went unanswered while its unit ran (the page counts them). */
  options: { readonly comfyUnansweredPolls?: number } = {},
): SystemHealth {
  if (!snapshot) {
    return {
      tone: error ? "problem" : "unknown",
      headline: error ? "This machine's status could not be read" : "Reading this machine…",
      attention: [],
      services: { running: 0, installed: 0, missing: 0, total: 0 },
    };
  }
  const attention: HealthItem[] = [];
  const { gpu, hardware, services } = snapshot;
  const comfy = snapshot.comfy ? comfyCondition(snapshot.comfy, { unansweredPolls: options.comfyUnansweredPolls }) : null;

  for (const service of orderedServices(services)) {
    if (!serviceRequired(service.id)) continue;
    const state = serviceState(service);
    if (state === "missing") {
      attention.push({ id: `service-${service.id}-missing`, serviceId: service.id, title: `${service.name} is not installed`, detail: `Nothing can render until it is set up. From the studio folder, run ${service.setupHint}` });
    } else if (service.id === "comfyui" && comfy) {
      /* The Spark: the unit and the guardian say why it does not answer, and which switch brings it back. */
      const item = comfyAttention(comfy, service);
      if (item) attention.push(item);
    } else if (state === "stopped") {
      attention.push({ id: `service-${service.id}-stopped`, serviceId: service.id, title: `${service.name} is stopped`, detail: "Nothing renders until it runs. Start it under Services below." });
    }
  }

  if (!gpu.available) {
    attention.push({ id: "gpu-silent", title: "The GPU gave no reading", detail: `nvidia-smi did not answer${gpu.detail ? ` (${gpu.detail})` : ""}. Renders need a working NVIDIA GPU and driver.` });
  }

  const memory = memoryReading(snapshot);
  if (memory.system && memory.system.pct > THRESHOLDS.memory.hot) {
    attention.push({
      id: "memory-full",
      title: `Memory is ${memory.system.pct}% in use`,
      detail: `${formatNumber(memory.system.freeGB, 1)} GB left${memory.kind === "unified" ? " in the pool the CPU and GPU share" : ""}. A large model load now may be refused or slow the machine down.`,
    });
  }
  /*
   * SWAP COUNTS ONLY WHILE MEMORY IS TIGHT (owner's DGX, 2026-11-17: the redesigned page said "DGX Spark needs you."
   * in display type over 16 GB parked in swap with 68 GB of the pool free and nothing slowing down). Pages swapped out
   * long ago and never read again cost nothing; the 2.4x slowdown above was swapping DURING a model load, which happens
   * when the pool is short. So a swap figure is something to act on only beside a pool past its warning line.
   */
  if (swapUnderPressure(memory)) {
    attention.push({ id: "memory-swap", title: `${formatNumber(memory.swapUsedGB)} GB of memory is in swap`, detail: "Work slows down sharply while the machine swaps to disk." });
  }

  const temp = gpu.available ? reported(gpu.tempC) : null;
  if (temp !== null && temp > THRESHOLDS.temperature.warn) {
    attention.push({ id: "gpu-hot", title: `The GPU is running hot (${formatNumber(temp)} °C)`, detail: "It slows itself down to cool off. Check the airflow around the machine." });
  }

  if (hardware.disk && hardware.disk.usedPct > THRESHOLDS.disk.hot) {
    attention.push({ id: "disk-full", title: `The disk is ${hardware.disk.usedPct}% full`, detail: `${formatNumber(hardware.disk.totalGB - hardware.disk.usedGB)} GB left on ${hardware.disk.mount}. Renders, models and caches need room.` });
  }

  const counts = {
    running: services.filter((s) => serviceState(s) === "running").length,
    installed: services.filter((s) => s.installed).length,
    missing: services.filter((s) => !s.installed).length,
    total: services.length,
  };
  return {
    tone: attention.length ? "attention" : "good",
    headline: attention.length ? `${plural(attention.length, "thing needs", "things need")} attention` : "This machine is healthy",
    attention,
    services: counts,
    ...(comfy ? { comfy } : {}),
  };
}

/* ------------------------------------------------------------------ the machine, named (presentation only) */

/**
 * THE NAME THE PAGE CALLS THIS MACHINE BY (System overhaul, 2026-11-17). The two first-party profiles are named as the
 * header names them (lib/system/hardware/profiles.ts `hostLabelForProfileId`, which reads the server's hardware and so
 * is not imported by a client page; tests/system-page.test.mjs holds the two tables equal). Any other machine is named
 * by the GPU the route reported, and a machine that reported neither is "This machine".
 */
export const MACHINE_PROFILE_NAMES: Readonly<Record<string, string>> = Object.freeze({ rtx5090: "RTX 5090", "dgx-spark": "DGX Spark" });

export function machineName(snapshot: SystemSnapshot | null): string {
  const profile = snapshot?.platform?.profileId;
  if (profile && Object.hasOwn(MACHINE_PROFILE_NAMES, profile)) return MACHINE_PROFILE_NAMES[profile];
  const gpu = snapshot?.gpu.available ? snapshot.gpu.name?.trim() : "";
  return gpu || snapshot?.platform?.gpuName?.trim() || "This machine";
}

/**
 * GPU utilisation at or above which the page says the GPU is working although the route's `busy` is null. `busy`
 * names only the heavy-job ledger (renders, Workflow Package Runs, stem separation, forensics, training); on
 * 2026-11-17 the live Spark read 93-96% for two minutes with `busy` null and the worker loop idle, so the GPU's own
 * reading is said beside it rather than "free".
 */
export const GPU_WORKING_PCT = 50;

/** The GPU's utilisation when it answered and reads at least GPU_WORKING_PCT; otherwise null. */
export function gpuWorkingPct(snapshot: SystemSnapshot): number | null {
  const util = snapshot.gpu.available ? reported(snapshot.gpu.utilGpu) : null;
  return util !== null && util >= GPU_WORKING_PCT ? util : null;
}

/**
 * THE ONE ANSWER, as the page's hero says it after the machine's name: ready, working (heavy GPU work is queued or
 * running, in the route's own `busy` sentence, or the GPU reads busy), or needs you (the summary has something to act
 * on). Before a first reading it is being read; with no reading at all it could not be read. A function of the summary
 * and the snapshot only: nothing here gates work.
 */
export type MachineVerdict = "reading" | "unread" | "ready" | "working" | "attention";

export function machineVerdict(health: SystemHealth, snapshot: SystemSnapshot | null): MachineVerdict {
  if (health.tone === "unknown" || !snapshot) return health.tone === "problem" ? "unread" : "reading";
  if (health.tone === "problem") return "unread";
  if (health.tone === "attention") return "attention";
  /* The Spark's ComfyUI being restarted, started or stopped is work in hand, never "ready" (2026-11-23). */
  return snapshot.busy || gpuWorkingPct(snapshot) !== null || health.comfy?.transitional ? "working" : "ready";
}

export const MACHINE_VERDICT_WORDS: Readonly<Record<MachineVerdict, string>> = Object.freeze({
  reading: "is being read",
  unread: "could not be read",
  ready: "is ready",
  working: "is working",
  attention: "needs you",
});

const ARCH_WORDS: Readonly<Record<string, string>> = { aarch64: "Arm", arm64: "Arm", x86_64: "x86-64", x64: "x86-64" };
const HOST_WORDS: Readonly<Record<string, string>> = { wsl2: "WSL 2", "native-linux": "Linux" };

/**
 * The machine in a few plain facts for the hero, each from a reading the route returned and none when it did not: the
 * GPU, the memory it works from, the processor family and its cores, the host, and whether this profile is qualified
 * to render.
 */
export function machineFacts(snapshot: SystemSnapshot): string[] {
  const facts: string[] = [];
  const { gpu, platform } = snapshot;
  const gpuName = (gpu.available ? gpu.name?.trim() : "") || platform?.gpuName?.trim();
  if (gpuName) facts.push(gpuName);
  const memory = memoryReading(snapshot);
  if (memory.kind === "unified" && memory.system) facts.push(`${formatNumber(memory.system.totalGB, 1)} GB unified memory`);
  else if (memory.gpu) facts.push(`${formatNumber(memory.gpu.totalGB, 1)} GB on the card`);
  const arch = platform?.arch ? ARCH_WORDS[platform.arch] ?? platform.arch : null;
  const cores = reported(snapshot.hardware.cpu.cores);
  if (arch) facts.push(cores === null ? `${arch} CPU` : `${arch} CPU, ${formatNumber(cores)} cores`);
  const host = platform?.topology ? HOST_WORDS[platform.topology] ?? null : null;
  if (host) facts.push(host);
  if (platform?.generationQualified === true) facts.push("qualified to render");
  else if (platform?.generationQualified === false) facts.push("not qualified to render yet");
  return facts;
}
