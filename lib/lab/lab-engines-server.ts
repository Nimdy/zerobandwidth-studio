import "server-only";

import { readFileSync } from "node:fs";
import path from "node:path";
import { listModels } from "@/lib/comfy/client";
import { WORKFLOW_CATALOG_MANIFEST } from "@/lib/comfy/workflow-catalog-manifest";
import type { WorkflowCatalogManifestEntry } from "@/lib/comfy/workflow-catalog-types";
import { readExistingCockpitDb } from "@/lib/server/sqlite-read-only";
import { currentRuntimePolicy, hostLabelForProfileId } from "@/lib/system/hardware/profiles";
import { scopedWorkflowPackages, workflowPackageHosts, workflowPackageRunsOn } from "@/lib/system/hardware/workflow-hosts";
import {
  COMFY_MEMORY_POLICY_HOLDS,
  COMFY_MEMORY_POLICY_LABELS,
  COMFY_MEMORY_POLICY_REQUIREMENTS,
  bf16LtxMemoryPolicyRefusal,
  comfyMemoryPolicyRequiredBy,
  comfyPolicySwitchHold,
  manifestLoadsBf16LtxTransformer,
  type ComfyMemoryPolicy,
  type ComfyMemoryPolicyId,
  type ComfyPolicySwitchEntry,
  type ComfyUnitOwnership,
} from "@/lib/lab/comfy-runtime-policy";
import {
  readComfyMemoryPolicy,
  readComfyPolicySwitches,
  readComfyUnitOwnership,
} from "@/lib/lab/comfy-runtime-policy-server";
import { probeComfyUnit, type ComfyUnitProbe } from "@/lib/system/services";

/**
 * "WHY AREN'T WE USING X", ANSWERED FROM LIVE STATE (the Engines tab).
 *
 * Every row here is read, not typed: the catalog's packages and their
 * byte-pinned model manifests, the workflow-hosts declaration, what ComfyUI
 * says is installed in each model folder right now, the Spark's hash-pinned
 * `scripts/spark/models.tsv`, the running ComfyUI's own launch flags and the
 * ledger's wall times. A doc can go stale; this page cannot say anything the
 * machine does not currently say. The queue is the drawer every Lab tab
 * already shows (`GET /api/queue`), so it is not read a second time here.
 *
 * Read-only: no ComfyUI prompt, no /free, no write.
 */

export interface LabEngineWeight {
  readonly role: string;
  readonly locator: string;
  readonly byteLength: number;
  /** Null when this model folder was not reported; filename presence does not verify file bytes. */
  readonly installed: boolean | null;
}

export interface LabEnginePackage {
  readonly id: string;
  readonly displayName: string;
  readonly family: string;
  readonly precision: string | null;
  readonly operationalStatus: string;
  /** Null means no package-specific host restriction; other admission checks still apply. */
  readonly hosts: readonly string[] | null;
  /** Historical field name: host policy only, never an execution or qualification verdict. */
  readonly offeredHere: boolean;
  readonly hostPolicyReason: string | null;
  readonly offHostReason: string | null;
  /** Bound and verified per Run, never a missing static filename. */
  readonly adapterSlots: readonly { readonly slotId: string; readonly role: string; readonly engineFamily: string }[];
  readonly loadsBf16Ltx: boolean;
  /** The memory-policy requirement row this package's manifest meets ("dev-ltx-with-distilled-lora"), or null. */
  readonly memoryPolicyRequirement: string | null;
  readonly weights: readonly LabEngineWeight[];
  readonly medianWallSeconds: number | null;
  readonly succeededRuns: number;
}

export interface LabEngineModelRow {
  readonly repo: string;
  readonly pathInRepo: string;
  readonly sha256: string;
  readonly folder: string;
  readonly filename: string;
  readonly byteLength: number;
  readonly group: string;
  readonly installed: boolean | null;
}

export interface LabEnginePolicyRow {
  readonly id: ComfyMemoryPolicyId;
  readonly label: string;
  readonly bf16Ltx: string;
  /** Dev (guided) admission under this policy; the note states the bounded historical evidence. */
  readonly devLtx: string;
  readonly note: string;
  readonly current: boolean;
}

/**
 * THE MEMORY-MODE SWITCH, as the machine reports it (DGX Spark). `probe` is
 * the read-only `systemctl --user show` of the ComfyUI unit from inside Next
 * (null off the Spark); `available` is whether a BF16 Run would be switched
 * rather than refused right now: the Spark, the probe answering, the live
 * policy studio or d0, and no failure hold. `recent` is the switch journal,
 * newest first.
 */
export interface LabEngineSwitchReport {
  readonly probe: { readonly ok: boolean; readonly loadState: string | null; readonly activeState: string | null; readonly output: string } | null;
  readonly available: boolean;
  readonly setBy: ComfyUnitOwnership["setBy"];
  readonly hold: { readonly since: string; readonly detail: string | null } | null;
  readonly recent: readonly ComfyPolicySwitchEntry[];
}

/**
 * One row of the guardian's memory-policy requirement table, read against the
 * live policy: whether a load that needs it would be admitted as ComfyUI is
 * now, and if not the row's own refusal (the switch may still make it: see
 * `switch.available`).
 */
export interface LabEngineRequirementRow {
  readonly id: string;
  readonly label: string;
  readonly admitted: boolean;
  readonly reason: string | null;
}

export interface LabEnginesReport {
  readonly observedAt: string;
  readonly host: { readonly profileId: string; readonly label: string };
  readonly memoryPolicy: ComfyMemoryPolicy & { readonly label: string };
  readonly bf16Ltx: { readonly admitted: boolean; readonly reason: string | null };
  /** Every requirement row (BF16 LTX, and the dev (guided) row), against the live policy. */
  readonly requirements: readonly LabEngineRequirementRow[];
  readonly switch: LabEngineSwitchReport;
  readonly policies: readonly LabEnginePolicyRow[];
  /** False when ComfyUI's /models listing answered nothing: `installed` is then unknown everywhere. */
  readonly modelListingReadable: boolean;
  readonly packages: readonly LabEnginePackage[];
  /** ComfyUI-reported folder names, including selected adapters outside static manifests; absent folders remain unknown. */
  readonly modelFolders: Readonly<Record<string, readonly string[]>>;
  readonly modelsTsv: readonly LabEngineModelRow[];
}

export interface LabEnginesDependencies {
  listModels(): Promise<Record<string, string[]>>;
  readMemoryPolicy(): Promise<ComfyMemoryPolicy>;
  probeUnit(): Promise<ComfyUnitProbe>;
  readOwnership(): ComfyUnitOwnership;
  readSwitches(): readonly ComfyPolicySwitchEntry[];
  readModelsTsv(): string | null;
  wallTimes(): readonly { packageId: string; seconds: number }[];
  profileId(): string;
  manifest: readonly WorkflowCatalogManifestEntry[];
  now(): Date;
}

function familyOf(packageId: string): string {
  if (packageId.startsWith("ltx25")) return "LTX 2.5";
  if (packageId.startsWith("flux2-klein")) return "FLUX.2 klein";
  if (packageId.startsWith("z-image")) return "Z-Image";
  if (packageId.startsWith("qwen")) return "Qwen-Image-Edit";
  return "other";
}

function precisionOf(entry: WorkflowCatalogManifestEntry): string | null {
  const transformer = entry.modelManifest?.artifacts.find((artifact) =>
    artifact.role === "ltx-transformer" || artifact.role === "diffusion-model");
  if (!transformer) return null;
  const name = transformer.locator.toLowerCase();
  if (/int8/.test(name)) return "INT8";
  if (/bf16/.test(name)) return "BF16";
  if (/fp8/.test(name)) return "FP8";
  return "default";
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** `repo \t path \t folder \t sha256 \t bytes \t group`, comments skipped. Pure. */
export function parseModelsTsv(text: string): readonly Omit<LabEngineModelRow, "installed">[] {
  return text
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => line.split("\t"))
    .filter((cells) => cells.length >= 6)
    .map(([repo, pathInRepo, folder, sha256, bytes, group]) => ({
      repo,
      pathInRepo,
      sha256,
      folder,
      filename: pathInRepo.split("/").at(-1) ?? pathInRepo,
      byteLength: Number(bytes),
      group: group.trim(),
    }));
}

function readWallTimes(): readonly { packageId: string; seconds: number }[] {
  try {
    const rows = (readExistingCockpitDb((db) => db.prepare(
      `SELECT json_extract(payload_json, '$.package.artifactId') AS package_id, started_at, finished_at
         FROM cockpit_jobs
        WHERE kind = 'workflow-package' AND status = 'succeeded'
          AND started_at IS NOT NULL AND finished_at IS NOT NULL
        ORDER BY finished_at DESC
        LIMIT 4000`,
    ).all()) ?? []) as { package_id: unknown; started_at: string; finished_at: string }[];
    return rows.flatMap((row) => {
      const seconds = (Date.parse(row.finished_at) - Date.parse(row.started_at)) / 1000;
      return typeof row.package_id === "string" && Number.isFinite(seconds) && seconds >= 0
        ? [{ packageId: row.package_id, seconds }]
        : [];
    });
  } catch {
    return [];
  }
}

const DEFAULTS: LabEnginesDependencies = {
  listModels,
  readMemoryPolicy: () => readComfyMemoryPolicy(),
  probeUnit: () => probeComfyUnit(),
  readOwnership: () => readComfyUnitOwnership(),
  readSwitches: () => readComfyPolicySwitches(),
  readModelsTsv: () => {
    try {
      return readFileSync(path.join(process.cwd(), "scripts", "spark", "models.tsv"), "utf8");
    } catch {
      return null;
    }
  },
  wallTimes: readWallTimes,
  profileId: () => currentRuntimePolicy().id,
  manifest: WORKFLOW_CATALOG_MANIFEST,
  now: () => new Date(),
};

export async function readLabEngines(
  overrides: Partial<LabEnginesDependencies> = {},
): Promise<LabEnginesReport> {
  const dependencies = { ...DEFAULTS, ...overrides };
  const profileId = dependencies.profileId();
  const [installed, policy] = await Promise.all([
    dependencies.listModels().catch(() => ({} as Record<string, string[]>)),
    dependencies.readMemoryPolicy(),
  ]);
  const listingReadable = Object.keys(installed).length > 0;
  const isInstalled = (locator: string): boolean | null => {
    if (!listingReadable) return null;
    const slash = locator.indexOf("/");
    const folder = slash < 0 ? "" : locator.slice(0, slash);
    const file = slash < 0 ? locator : locator.slice(slash + 1);
    return Object.hasOwn(installed, folder) ? installed[folder].includes(file) : null;
  };

  const walls = new Map<string, number[]>();
  for (const row of dependencies.wallTimes()) {
    const list = walls.get(row.packageId) ?? [];
    list.push(row.seconds);
    walls.set(row.packageId, list);
  }

  const hostDeclarations = new Map(scopedWorkflowPackages().map((row) => [row.packageId, row]));
  const packages: LabEnginePackage[] = dependencies.manifest
    .filter((entry) => entry.artifactRole === "execution")
    .map((entry) => {
      const seconds = walls.get(entry.id) ?? [];
      return {
        id: entry.id,
        displayName: entry.displayName,
        family: familyOf(entry.id),
        precision: precisionOf(entry),
        operationalStatus: entry.operationalStatus,
        hosts: workflowPackageHosts(entry.id),
        offeredHere: workflowPackageRunsOn(entry.id, profileId),
        hostPolicyReason: hostDeclarations.get(entry.id)?.why ?? null,
        offHostReason: hostDeclarations.get(entry.id)?.offHost ?? null,
        adapterSlots: (entry.adapterSlots ?? []).map((slot) => ({ slotId: slot.locatorSlotId, role: slot.role, engineFamily: slot.engineFamily })),
        loadsBf16Ltx: manifestLoadsBf16LtxTransformer(entry.modelManifest),
        memoryPolicyRequirement: comfyMemoryPolicyRequiredBy("ltx", entry.modelManifest)?.requirementId ?? null,
        weights: (entry.modelManifest?.artifacts ?? []).map((artifact) => ({
          role: artifact.role,
          locator: artifact.locator,
          byteLength: artifact.byteLength,
          installed: isInstalled(artifact.locator),
        })),
        medianWallSeconds: median(seconds),
        succeededRuns: seconds.length,
      };
    });

  const tsv = dependencies.readModelsTsv();
  const modelsTsv = tsv
    ? parseModelsTsv(tsv).map((row) => ({ ...row, installed: isInstalled(`${row.folder}/${row.filename}`) }))
    : [];

  const spark = profileId === "dgx-spark";
  const probe = spark ? await dependencies.probeUnit() : null;
  const entries = spark ? dependencies.readSwitches() : [];
  const hold = comfyPolicySwitchHold(entries, dependencies.now().getTime());
  const switchReport: LabEngineSwitchReport = {
    probe: probe ? { ok: probe.ok, loadState: probe.loadState, activeState: probe.activeState, output: probe.output } : null,
    available: spark && probe?.ok === true && (policy.id === "studio" || policy.id === "d0") && hold === null,
    setBy: spark ? dependencies.readOwnership().setBy : "hand",
    hold: hold ? { since: hold.since, detail: hold.detail } : null,
    recent: [...entries].reverse().slice(0, 8),
  };
  /*
   * ON THE SPARK A REFUSAL SAYS WHY THE GUARDIAN CANNOT SWITCH RIGHT NOW
   * (2026-11-23), never "restart ComfyUI under d0 or d1": the guardian makes
   * that switch itself, and a hand restart beside it is what the owner forbade.
   * Elsewhere the row's sentence is today's, word for word.
   */
  const cannotSwitch = !spark || switchReport.available
    ? ""
    : hold
      ? ` It cannot switch now: a switch failed at ${hold.since}, and none is made for 15 minutes after one.`
      : probe && !probe.ok
        ? ` It cannot switch now: its unit did not answer a read-only probe (${probe.output}).`
        : "";
  const sparkWords = (reason: string | null): string | null => (reason === null ? null : `${reason}${cannotSwitch}`);
  const refusal = sparkWords(bf16LtxMemoryPolicyRefusal(policy, spark ? profileId : undefined));
  return {
    observedAt: dependencies.now().toISOString(),
    host: { profileId, label: hostLabelForProfileId(profileId as Parameters<typeof hostLabelForProfileId>[0]) },
    memoryPolicy: { ...policy, label: COMFY_MEMORY_POLICY_LABELS[policy.id] },
    bf16Ltx: { admitted: refusal === null, reason: refusal },
    requirements: COMFY_MEMORY_POLICY_REQUIREMENTS.map((row) => {
      const reason = sparkWords(row.refusal(policy, spark ? profileId : undefined));
      return { id: row.id, label: row.label, admitted: reason === null, reason };
    }),
    switch: switchReport,
    policies: (Object.keys(COMFY_MEMORY_POLICY_HOLDS) as ComfyMemoryPolicyId[]).map((id) => ({
      id,
      label: COMFY_MEMORY_POLICY_LABELS[id],
      bf16Ltx: COMFY_MEMORY_POLICY_HOLDS[id].bf16Ltx,
      devLtx: COMFY_MEMORY_POLICY_HOLDS[id].devLtx,
      note: COMFY_MEMORY_POLICY_HOLDS[id].note,
      current: id === policy.id,
    })),
    modelListingReadable: listingReadable,
    modelFolders: installed,
    packages,
    modelsTsv,
  };
}
