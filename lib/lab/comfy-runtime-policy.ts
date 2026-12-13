/**
 * WHICH MEMORY POLICY THE RUNNING COMFYUI WAS STARTED UNDER, read from its own
 * launch flags.
 *
 * `scripts/spark/start-comfy.sh` starts ComfyUI under one of three policies,
 * chosen by `ZB_COMFY_VRAM_POLICY`, and the policy applies to the WHOLE
 * process: changing it is a ComfyUI restart. On the DGX Spark the guardian
 * makes that restart per job, under the owner's authorization of 2026-09-26:
 * into d0 for a Run whose manifest needs it (a BF16 LTX transformer, or the
 * R&D Lab's dev transformer with the distilled LoRA, unmeasured) and back
 * to studio afterwards (`switchComfyMemoryPolicy`,
 * `lib/lab/comfy-runtime-policy-server.ts`; the decision is
 * `comfyMemoryPolicySwitchFor` below). The flags each policy adds are the only
 * trace it leaves, and ComfyUI reports them back in `/system_stats`
 * (`system.argv`):
 *
 *   studio  `--gpu-only`                               (the studio's default)
 *   d0      `--lowvram --disable-pinned-memory --disable-dynamic-vram --reserve-vram 3`
 *   d1      d0 without `--lowvram`
 *
 * WHY THIS IS A FUNCTION OF THE ARGV AND NOTHING ELSE. The guardian never
 * loads BF16 LTX under `studio` (it OOM-killed ComfyUI at load on 2026-09-14
 * and twice on 2026-09-26, MEASURED_REFERENCE §8c) and admits it under d0
 * (completed three times: 538 s on 2026-09-16, 537 s and 515 s on 2026-09-26)
 * and d1 (never measured). A refusal that guessed the policy
 * from the hardware profile would be a refusal of a machine, not of a memory
 * mode, which is exactly the error §8c records ("BF16 OOMs the Spark" measured
 * a policy, not the hardware).
 *
 * ORDER MATTERS, and the order is the proof: d0 and d1 share
 * `--disable-pinned-memory`, `--disable-dynamic-vram` and `--reserve-vram`, so
 * `--lowvram` is the one flag that tells them apart. Remove that check and
 * every d0 ComfyUI reads as d1 (tests/comfy-runtime-policy.test.mjs holds it).
 *
 * Pure and client-safe: no fetch, no server-only import. The reader that asks
 * ComfyUI lives in `lib/comfy/client.ts` (`readComfyLaunchArgv`).
 */

export type ComfyMemoryPolicyId = "studio" | "d0" | "d1" | "unknown";

export interface ComfyMemoryPolicy {
  readonly id: ComfyMemoryPolicyId;
  /** Launch flags only, from the first `--` token, paths redacted. Null when unreadable. */
  readonly argv: string | null;
  /** How the policy was established. */
  readonly source: "system-stats" | "unreadable";
  /** Why the id is `unknown`, in plain words; null for a recognised policy. */
  readonly detail: string | null;
  readonly observedAt: string;
}

/** Plain words for each policy, as the Engines tab and a refusal say them. */
export const COMFY_MEMORY_POLICY_LABELS: Readonly<Record<ComfyMemoryPolicyId, string>> = Object.freeze({
  studio: "studio (--gpu-only)",
  d0: "d0 (--lowvram, 5090-style offload)",
  d1: "d1 (d0 flags without --lowvram)",
  unknown: "unknown",
});

/**
 * THE DEV (GUIDED) SET'S WEIGHTS, ESTIMATED, under ANY policy: the dev
 * manifest's 45.3 GiB of files (the INT8 dev transformer 20.0 GiB, the
 * distilled LoRA 8.3 GiB, Gemma INT8 14.3 GiB, the upscaler and both VAEs)
 * plus a LoRA-patched INT8 copy of the transformer (20.0 GiB), 65.3 GiB.
 * Unmeasured. tests/comfy-runtime-policy.test.mjs derives it from the manifest.
 *
 * One figure, not one per policy. The files alone (~45 GiB) are what the set
 * would take only if ComfyUI applied the LoRA per layer, and nothing says it
 * will under d0: `--lowvram` does not choose ComfyUI's per-layer LoRA path
 * (LowVramPatch) by itself. That path is taken only for a module that does
 * not fit the partial-load budget, and the budget is computed the same way
 * for LOW_VRAM (d0) and NORMAL_VRAM (d1) (comfy/model_management.py:991-996,
 * v0.34.0; model_patcher.py:1001 `lowvram_fits`). With the planner released
 * and ~100 GB free, the dev transformer probably fits under d0 as well, so it
 * loads completely and the LoRA is baked in with a backup of each original
 * weight (model_patcher.py:904-907 backup, ops.py:1433-1442 requantized
 * Parameter), as under studio. Whether that backup lands in file-backed or
 * anonymous memory under d0 depends on the initial load device
 * (model_management.py:1082-1101) and is not established. ComfyUI's own log
 * line for the stage-2 model settles it: "loaded partially; ... lowvram
 * patches: N" (per layer) or "loaded completely" (a patched copy).
 */
export const DEV_LTX_ESTIMATED_WEIGHTS_GIB = 65;

/** Admission and bounded historical observations; a row never qualifies every package or geometry. */
export interface ComfyMemoryPolicyHolds {
  readonly bf16Ltx: "refused" | "admitted" | "admitted-unmeasured";
  /** The dev transformer + distilled LoRA; bounded d0 i2v evidence is described in the row. */
  readonly devLtx: "refused" | "admitted" | "admitted-unmeasured";
  readonly note: string;
}

export const COMFY_MEMORY_POLICY_HOLDS: Readonly<Record<ComfyMemoryPolicyId, ComfyMemoryPolicyHolds>> = Object.freeze({
  studio: Object.freeze({
    bf16Ltx: "refused",
    devLtx: "refused",
    note: `BF16 LTX OOM-killed ComfyUI at load on 2026-09-14 and 2026-09-26 (MEASURED_REFERENCE §8c). INT8 LTX, klein and Z-Image run here; this is the fast mode (~5.6 min two-stage clip). Dev (guided) is refused here until one dev Run is measured under it (estimated ~${DEV_LTX_ESTIMATED_WEIGHTS_GIB} GiB of weights).`,
  }),
  d0: Object.freeze({
    bf16Ltx: "admitted",
    devLtx: "admitted",
    note: `BF16 two-stage completed three times: 538 s (2026-09-16, 92,584 MiB peak) and 537 s and 515 s (2026-09-26, against ~462 s INT8 under studio; minimum MemAvailable 19.4 GiB with swap nearly exhausted, ComfyUI RSS 94 GB). No visible gain over INT8 on one still and two clip seeds (§8c). Other LTX work runs slower here (a clip took 10m57s against ~5.6 min under these flags), which is why the guardian switches ComfyUI here only for a Run that needs it and back to studio afterwards. Dev (guided) i2v completed on one 1920×1088 opening, 5.04 s, seeds 424242 and 77 at the dev-comfy preset (§8cd; Runs 3ecc922f and 916f3c0f). Those Runs do not qualify t2v, other presets or other shapes. The ~${DEV_LTX_ESTIMATED_WEIGHTS_GIB} GiB weight estimate is not a measured capacity minimum. --lowvram does not by itself make ComfyUI apply the LoRA per layer; its partial-load budget decides that, the same way here as in d1, and with ~100 GB free the transformer probably loads completely with a patched copy. d0 is chosen because it is the only policy that has held a set that size (the BF16 set above).`,
  }),
  d1: Object.freeze({
    bf16Ltx: "admitted-unmeasured",
    devLtx: "admitted-unmeasured",
    note: "Never measured. BF16 and dev (guided) are admitted for one watched cell; nothing here says they fit.",
  }),
  unknown: Object.freeze({
    bf16Ltx: "refused",
    devLtx: "refused",
    note: "The launch flags could not be read or match no policy start-comfy.sh writes, so nothing is known about what fits.",
  }),
});

function hasFlag(flags: readonly string[], flag: string): boolean {
  return flags.some((entry) => entry === flag || entry.startsWith(`${flag}=`));
}

/**
 * Keep flags WITH their values and drop the interpreter and `main.py` ahead of
 * the first flag, redacting absolute paths, the same shape
 * `comfyEngineIdentity().argv` records beside every Run's memory peaks.
 */
export function comfyLaunchFlagsText(argv: readonly string[]): string | null {
  const raw = argv.filter((entry): entry is string => typeof entry === "string");
  const first = raw.findIndex((entry) => entry.startsWith("--"));
  if (first < 0) return null;
  return raw
    .slice(first)
    .map((entry) => (entry.startsWith("/") || /^[A-Za-z]:[\\/]/.test(entry) ? "<path>" : entry))
    .join(" ");
}

/** Map ComfyUI's own launch argv to the policy start-comfy.sh used. Pure. */
export function comfyMemoryPolicyFromArgv(
  argv: readonly string[] | null,
  observedAt: string = new Date().toISOString(),
): ComfyMemoryPolicy {
  if (!argv) {
    return {
      id: "unknown",
      argv: null,
      source: "unreadable",
      detail: "ComfyUI's /system_stats did not answer with its launch flags.",
      observedAt,
    };
  }
  const flags = argv.filter((entry): entry is string => typeof entry === "string");
  const text = comfyLaunchFlagsText(flags);
  const base = { argv: text, source: "system-stats" as const, observedAt };
  const gpuOnly = hasFlag(flags, "--gpu-only");
  const lowVram = hasFlag(flags, "--lowvram");
  const d1Family = hasFlag(flags, "--disable-pinned-memory")
    || hasFlag(flags, "--disable-dynamic-vram")
    || hasFlag(flags, "--reserve-vram");
  if (gpuOnly && lowVram) {
    return { ...base, id: "unknown", detail: "Both --gpu-only and --lowvram are set; start-comfy.sh never writes that." };
  }
  for (const flag of ["--highvram", "--normalvram", "--novram", "--cpu"]) {
    if (hasFlag(flags, flag)) {
      return { ...base, id: "unknown", detail: `${flag} is set; start-comfy.sh never writes it, so no measurement applies.` };
    }
  }
  if (gpuOnly) return { ...base, id: "studio", detail: null };
  if (lowVram) return { ...base, id: "d0", detail: null };
  if (d1Family) return { ...base, id: "d1", detail: null };
  return {
    ...base,
    id: "unknown",
    detail: "None of the flags start-comfy.sh uses to pick a memory policy is present.",
  };
}

/**
 * The BF16 LTX transformer, read from a Run's model manifest: an
 * `ltx-transformer` artifact whose file is the BF16 build. The manifest is the
 * byte-bound evidence of what the graph loads, so this reads the package that
 * is about to run rather than a label someone chose.
 */
export function manifestLoadsBf16LtxTransformer(
  manifest: { readonly artifacts: readonly { readonly role: string; readonly locator: string }[] } | null | undefined,
): boolean {
  if (!manifest || !Array.isArray(manifest.artifacts)) return false;
  return manifest.artifacts.some((artifact) =>
    artifact.role === "ltx-transformer"
    && /(^|[-_/.])bf16([-_.]|$)/i.test(artifact.locator));
}

/**
 * THE GUARDIAN'S BF16 PRECONDITION, as the sentence it refuses with. Null means
 * admitted. `unknown` refuses too: the downside of guessing wrong is ComfyUI
 * OOM-killed under a Run, which leaves a ledger row claiming `running` over an
 * empty ComfyUI (2026-09-26), and there is never a fallback to INT8.
 *
 * `profileId` (2026-11-23): on the DGX Spark the sentence no longer tells a
 * person to restart ComfyUI under d0 or d1 by hand. There the guardian makes
 * that switch itself for a BF16 Run its shot or Lab worker admits, and a hand
 * restart beside it is what the owner forbade; the sentence says so. Every
 * other profile, and a caller that names none, reads the sentence it always
 * did, byte for byte.
 */
export function bf16LtxMemoryPolicyRefusal(policy: ComfyMemoryPolicy, profileId?: string): string | null {
  const holds = COMFY_MEMORY_POLICY_HOLDS[policy.id];
  if (holds.bf16Ltx !== "refused") return null;
  if (policy.id === "studio" && profileId === "dgx-spark") {
    return "BF16 LTX OOM-killed ComfyUI under --gpu-only on 2026-09-14 and 2026-09-26; "
      + "on the DGX Spark the guardian switches ComfyUI to d0 itself before a BF16 Run its shot or Lab worker admits, "
      + "and it did not switch for this load. "
      + `Live flags: ${policy.argv ?? "unreadable"}. Nothing was loaded and nothing falls back to INT8.`;
  }
  if (policy.id === "studio") {
    return "BF16 LTX OOM-killed ComfyUI under --gpu-only on 2026-09-14 and 2026-09-26; "
      + "restart ComfyUI under d0 (measured) or d1 (unmeasured) to run it. "
      + `Live flags: ${policy.argv ?? "unreadable"}. Nothing was loaded and nothing falls back to INT8.`;
  }
  return "BF16 LTX is admitted only under a ComfyUI memory policy known to hold it "
    + "(d0 measured, d1 unmeasured); the live policy is unknown: "
    + `${policy.detail ?? "no detail"} Live flags: ${policy.argv ?? "unreadable"}. `
    + "Nothing was loaded and nothing falls back to INT8.";
}

/**
 * THE DEV TRANSFORMER WITH THE DISTILLED LORA, read from a Run's manifest
 * (2026-09-26, the R&D Lab's dev (guided) packages): an `ltx-transformer`
 * artifact whose file is a DEV build, AND a LoRA under `loras/` that is the
 * distilled LoRA. That pair is what the vendor's dev two-stage graph loads
 * (the LoRA turns the dev model back into a distilled one for stage 2), and
 * it is the pair whose memory under --gpu-only has never been measured.
 */
export function manifestLoadsDevLtxWithDistilledLora(manifest: ManifestLike): boolean {
  if (!manifest || !Array.isArray(manifest.artifacts)) return false;
  const dev = manifest.artifacts.some((artifact) =>
    artifact.role === "ltx-transformer"
    && /(^|[-_/.])dev([-_.]|$)/i.test(artifact.locator));
  const distilledLora = manifest.artifacts.some((artifact) =>
    artifact.locator.startsWith("loras/")
    && /distilled-lora/i.test(artifact.locator));
  return dev && distilledLora;
}

/**
 * THE GUARDIAN'S DEV (GUIDED) PRECONDITION, as the sentence it refuses with.
 * Null under d0 (the switch's target: the only policy that has held a set
 * the size of the estimate, the BF16 set) and d1 (a hand-set mode, admitted
 * for one watched cell as BF16 is; ComfyUI computes its partial-load budget
 * exactly as under d0, so it treats the transformer the same way); refused
 * under studio, where it has never been measured, and under an unknown
 * policy. Neither admitted mode is assumed to apply the LoRA per layer
 * (`DEV_LTX_ESTIMATED_WEIGHTS_GIB`). Never a fallback to the distilled lane:
 * a dev take and a distilled take are different experiments.
 */
export function devLtxMemoryPolicyRefusal(policy: ComfyMemoryPolicy): string | null {
  if (policy.id === "d0" || policy.id === "d1") return null;
  if (policy.id === "studio") {
    return "LTX 2.5 dev (guided) with the distilled LoRA has not been measured under --gpu-only, where ComfyUI would keep "
      + `the INT8 original beside a LoRA-patched INT8 copy (~${DEV_LTX_ESTIMATED_WEIGHTS_GIB} GiB of weights, estimated); it runs only under d0 `
      + "(switched per Run on the Spark) or a hand-set d1. "
      + `Live flags: ${policy.argv ?? "unreadable"}. Nothing was loaded and nothing falls back to the distilled lane.`;
  }
  return "LTX 2.5 dev (guided) with the distilled LoRA is admitted only under d0 (switched per Run on the Spark) or a hand-set d1; "
    + `the live policy is unknown: ${policy.detail ?? "no detail"} Live flags: ${policy.argv ?? "unreadable"}. `
    + "Nothing was loaded and nothing falls back to the distilled lane.";
}

/* ---------------------------------------- switching the policy per job */

/**
 * WHICH COMFYUI MEMORY POLICY A RUN NEEDS, read from its byte-bound model
 * manifest (2026-09-26). The manifest is the evidence of what the graph loads,
 * so a Run declares nothing new: the guardian reads the package that is about
 * to run. Ordered; the first row that applies wins.
 *
 * Two rows. The BF16 row is measured (three OOM kills under --gpu-only,
 * three completions under d0). The dev row is NOT: it forces d0 for the R&D
 * Lab's dev (guided) packages until one dev Run is measured under a hand-set
 * studio, and the row is deleted in the same commit as that measurement.
 * Each row carries its own refusal sentence, and what nothing falls back to.
 */
export type ManifestLike =
  | { readonly artifacts: readonly { readonly role: string; readonly locator: string }[] }
  | null
  | undefined;

/**
 * Why the journal recorded a restart. The first four switch the policy;
 * `node-pack-reload` (2026-09-27) restarts ComfyUI IN PLACE, under the policy
 * and owner its unit already holds, so it loads the node packs the Spark just
 * installed (`restartComfyInPlace`, lib/lab/comfy-runtime-policy-server.ts;
 * `reloadComfyNodePacksWhenIdle`, lib/projects/model-residency.ts). Its entry
 * has `from === to`, and it is written ahead, verified, held and budgeted
 * exactly like a switch, because to everything waiting on ComfyUI it is one.
 * `external-trainer` (2026-09-28, issue #181) is the same restart in place,
 * made for a Training Run so ComfyUI holds no weights while the trainer has
 * the pool (`prepareExternalTrainer`, the `external-trainer` row below). It
 * is REQUIRED like a switch into d0, so it is never budgeted, and a failure
 * hold refuses it. `planner-start` (2026-11-20) is the same restart in place,
 * made with no Run behind it so the planner brain can start into the pool a
 * resident ComfyUI was holding (`PLANNER_START_REQUIREMENT` below,
 * `startPlannerThroughGuardian` in lib/projects/planner-residency.ts). It is
 * OPTIONAL like a node-pack reload, so it is budgeted and held exactly as one.
 * `idle-reclaim` (2026-11-20) is the same restart in place, made by the GPU
 * worker when it goes idle with the pool at the OOM edge
 * (`reclaimIdlePoolAtOomEdge`, lib/projects/model-residency.ts); optional,
 * budgeted and held the same way. `system-page` (2026-11-23) is the same
 * restart in place, asked for by a person with the System page's ComfyUI
 * Restart (`restartComfyFromSystemPage`, lib/projects/model-residency.ts),
 * which used to run a pidfile script outside the heavy slot and the ledger;
 * optional, budgeted and held the same way.
 *
 * Two more since 2026-11-23, the System page's other ComfyUI switches on the
 * Spark, which also ran that pidfile script: on the Spark its Stop found
 * nothing of the zb-comfy unit to stop and said "stopped", and its Start of a
 * ComfyUI that was down failed with a WSL setup instruction.
 * `system-page-start` starts the unit under the policy and owner it holds,
 * when ComfyUI does not answer (stopped, crashed, past systemd's start limit,
 * or alive and hung), from `unknown` to that policy (`startComfyUnit`,
 * lib/lab/comfy-runtime-policy-server.ts). `system-page-stop` stops the unit
 * of an idle studio or d0 ComfyUI, and is the one entry whose `to` is
 * `stopped`: it is never a policy anything loads under (`stopComfyUnit`).
 * Both are optional and budgeted; a failure hold refuses a stop, never the
 * start of a ComfyUI that does not answer.
 */
export type ComfyPolicySwitchReason = "bf16-ltx" | "dev-ltx" | "return-to-studio" | "idle-return" | "node-pack-reload" | "external-trainer" | "planner-start" | "idle-reclaim" | "load-reclaim" | "system-page" | "system-page-start" | "system-page-stop";

/** The reasons a switch INTO d0 is recorded under: one per requirement row. */
export type ComfyMemoryPolicyRequirementReason = Extract<ComfyPolicySwitchReason, "bf16-ltx" | "dev-ltx">;

export interface ComfyMemoryPolicyRequirement {
  readonly id: string;
  readonly needs: "d0";
  /** The reason a switch for this row is recorded under. */
  readonly reason: ComfyMemoryPolicyRequirementReason;
  /** What a refusal calls the Run ("this BF16 LTX Run"). */
  readonly label: string;
  /** What a refusal says nothing falls back to. */
  readonly noFallback: string;
  readonly applies: (engine: string, manifest: ManifestLike) => boolean;
  readonly evidence: string;
  /**
   * Today's refusal under a policy the guardian will not switch (or cannot), or null where the row admits the load.
   * `profileId` lets a row say what the DGX Spark's guardian does instead of asking for a hand restart.
   */
  readonly refusal: (policy: ComfyMemoryPolicy, profileId?: string) => string | null;
}

export const COMFY_MEMORY_POLICY_REQUIREMENTS: readonly ComfyMemoryPolicyRequirement[] = Object.freeze([
  Object.freeze({
    id: "bf16-ltx-transformer",
    needs: "d0" as const,
    reason: "bf16-ltx" as const,
    label: "BF16 LTX",
    noFallback: "INT8",
    applies: (engine: string, manifest: ManifestLike) => engine === "ltx" && manifestLoadsBf16LtxTransformer(manifest),
    evidence: "BF16 LTX OOM-killed ComfyUI under --gpu-only on 2026-09-14 and twice on 2026-09-26, the second time freshly "
      + "restarted with 108.8 GiB free; under d0 it completed every time it was tried (538 s, 537 s, 515 s). MEASURED_REFERENCE §8c.",
    refusal: bf16LtxMemoryPolicyRefusal,
  }),
  Object.freeze({
    id: "dev-ltx-with-distilled-lora",
    needs: "d0" as const,
    reason: "dev-ltx" as const,
    label: "LTX 2.5 dev (guided)",
    noFallback: "the distilled lane",
    applies: (engine: string, manifest: ManifestLike) => engine === "ltx" && manifestLoadsDevLtxWithDistilledLora(manifest),
    evidence: `UNMEASURED anywhere. Estimated ~${DEV_LTX_ESTIMATED_WEIGHTS_GIB} GiB of weights: the dev manifest's files (45.3 GiB, the `
      + "8.3 GiB LoRA among them) plus a LoRA-patched INT8 copy of the transformer beside its original (model_patcher.py:904-907 "
      + "backup, ops.py:1433-1442 set_weight requantize with stochastic rounding, ComfyUI v0.34.0), the size of the BF16 set "
      + "that OOM-killed ComfyUI under --gpu-only. Budget d0 for the same figure: "
      + "ComfyUI applies a LoRA per layer (LowVramPatch) only to a module that does not fit its partial-load budget, which "
      + "is computed identically under d0 and d1 (model_management.py:991-996), so with ~100 GB free the transformer "
      + "probably loads completely there too. d0 because it is the only policy that has held a set that size. ComfyUI's "
      + "\"loaded partially; ... lowvram patches: N\" or \"loaded completely\" line for the stage-2 model says which "
      + "path ran. Until one dev Run is measured under studio.",
    refusal: devLtxMemoryPolicyRefusal,
  }),
]);

export interface ComfyMemoryPolicyNeed {
  readonly policy: "d0";
  readonly requirementId: string;
  readonly reason: ComfyMemoryPolicyRequirementReason;
  /** The row's name for the Run, as its refusals say it. */
  readonly label: string;
}

/** The policy this load needs, or null for any policy. Pure. */
export function comfyMemoryPolicyRequiredBy(engine: string, manifest: ManifestLike): ComfyMemoryPolicyNeed | null {
  const row = COMFY_MEMORY_POLICY_REQUIREMENTS.find((requirement) => requirement.applies(engine, manifest));
  return row ? { policy: row.needs, requirementId: row.id, reason: row.reason, label: row.label } : null;
}

function requirementRow(need: ComfyMemoryPolicyNeed): ComfyMemoryPolicyRequirement | null {
  return COMFY_MEMORY_POLICY_REQUIREMENTS.find((requirement) => requirement.id === need.requirementId) ?? null;
}

/**
 * THE REFUSAL A NEED HEARS UNDER A POLICY, in its own row's words, or null
 * where the row admits the load. A need no row names (a stale id) is refused
 * outright rather than admitted: nothing about it is known.
 */
export function memoryPolicyRequirementRefusal(need: ComfyMemoryPolicyNeed, policy: ComfyMemoryPolicy, profileId?: string): string | null {
  const row = requirementRow(need);
  if (!row) return `This Run needs ComfyUI under ${need.policy}, and no requirement row named ${need.requirementId} says what fits. Nothing was loaded.`;
  return row.refusal(policy, profileId);
}

/**
 * WHO SET THE LIVE POLICY, read from the ComfyUI unit file
 * (`Environment=ZB_COMFY_POLICY_SET_BY=`). `cockpit:<switchId>` is the
 * guardian's own switch; anything else, a missing line, or a missing file is
 * `hand`: a person chose it, and the Cockpit never undoes it. That covers
 * every unit written before the line existed.
 *
 * In the unit rather than cockpit_kv because it must survive a Next restart,
 * a reboot and systemd's own crash restart, and because a person running the
 * restart script by hand rewrites it as `hand`, where a kv marker would keep
 * claiming a d0 the owner had since chosen himself.
 */
export interface ComfyUnitOwnership {
  readonly setBy: "cockpit" | "hand";
  readonly switchId: string | null;
  /** The unit's own policy line; null when absent or not one start-comfy.sh accepts. */
  readonly unitPolicy: "studio" | "d0" | "d1" | null;
}

export const HAND_SET_COMFY_UNIT: ComfyUnitOwnership = Object.freeze({ setBy: "hand", switchId: null, unitPolicy: null });

export function parseComfyUnitOwnership(unitText: string | null | undefined): ComfyUnitOwnership {
  if (typeof unitText !== "string") return HAND_SET_COMFY_UNIT;
  const value = (name: string): string | null => {
    const match = new RegExp(`^Environment=${name}=(.*)$`, "m").exec(unitText);
    return match ? match[1].trim() : null;
  };
  const policy = value("ZB_COMFY_VRAM_POLICY");
  const unitPolicy = policy === "studio" || policy === "d0" || policy === "d1" ? policy : null;
  const setBy = /^cockpit:([A-Za-z0-9._-]+)$/.exec(value("ZB_COMFY_POLICY_SET_BY") ?? "");
  return setBy
    ? { setBy: "cockpit", switchId: setBy[1], unitPolicy }
    : { setBy: "hand", switchId: null, unitPolicy };
}

/**
 * THE SWITCH JOURNAL's entry (cockpit_kv `comfy-memory-policy.switches`).
 * `issued` is written BEFORE the restart runs, so a switch whose process died
 * is still on record: a later decider closes it by observation.
 */
export type ComfyPolicySwitchPhase = "issued" | "verified" | "failed" | "interrupted";

/**
 * Where an entry leaves ComfyUI: a policy it runs under, or `stopped` for the
 * System page's Stop (`system-page-stop`), which no reader may take for a
 * policy: a verified stop leaves nothing answering.
 */
export type ComfyPolicySwitchTarget = "studio" | "d0" | "stopped";

export interface ComfyPolicySwitchEntry {
  readonly id: string;
  readonly from: ComfyMemoryPolicyId;
  readonly to: ComfyPolicySwitchTarget;
  readonly reason: ComfyPolicySwitchReason;
  readonly jobId: string | null;
  readonly phase: ComfyPolicySwitchPhase;
  readonly issuedAt: string;
  readonly closedAt: string | null;
  readonly seconds: number | null;
  readonly detail: string | null;
  readonly rollback: "restored" | "failed" | "none" | null;
}

/** Budget window for switches, and the unit's own StartLimitIntervalSec=900. */
export const SWITCH_WINDOW_MS = 15 * 60_000;
/** A return to studio is skipped once this many switches were issued in the window. */
export const SWITCH_RETURN_BUDGET = 4;
/** After a failed switch, nothing is restarted for this long. */
export const SWITCH_FAILURE_HOLD_MS = 15 * 60_000;
/** An `issued` entry younger than this is a switch in flight (the 240 s exec plus the 60 s verify, with margin). */
export const SWITCH_INFLIGHT_TTL_MS = 5 * 60_000;

function isoMs(iso: string | null): number {
  const value = iso === null ? Number.NaN : Date.parse(iso);
  return Number.isFinite(value) ? value : Number.NaN;
}

/** A switch in progress: `issued` and younger than the in-flight TTL. Older ones are closed by observation. */
export function comfyPolicySwitchInFlight(entry: ComfyPolicySwitchEntry, nowMs: number): boolean {
  return entry.phase === "issued" && nowMs - isoMs(entry.issuedAt) < SWITCH_INFLIGHT_TTL_MS;
}

/** The hold a failed switch leaves: the newest `failed` entry closed less than 15 minutes ago. */
export function comfyPolicySwitchHold(
  entries: readonly ComfyPolicySwitchEntry[],
  nowMs: number,
): { readonly since: string; readonly switchId: string; readonly detail: string | null } | null {
  let hold: ComfyPolicySwitchEntry | null = null;
  for (const entry of entries) {
    if (entry.phase !== "failed" || !entry.closedAt) continue;
    const closed = isoMs(entry.closedAt);
    if (!(nowMs - closed < SWITCH_FAILURE_HOLD_MS)) continue;
    if (!hold || closed > isoMs(hold.closedAt)) hold = entry;
  }
  return hold && hold.closedAt ? { since: hold.closedAt, switchId: hold.id, detail: hold.detail } : null;
}

/**
 * SINCE WHEN COMFYUI HAS HELD NOTHING A RESTART COULD FREE (2026-11-24),
 * read from the guardian's own records and never from ComfyUI: the journal's
 * newest entry is a VERIFIED restart, start or stop (a fresh process, or
 * none), and no GPU ledger row has changed since it closed
 * (`latestGpuWorkUpdateAt`), so nothing has loaded a model into it since.
 *
 * Why: at 23:58 on 2026-11-23 a planner start died at `cudaSetDevice`, and the
 * guardian restarted a ComfyUI that held 170 MiB and nothing else, spending one
 * of the four optional restarts in fifteen minutes on a restart that could free
 * nothing.
 *
 * Null when it is not known: no entry, a newest entry in flight, failed or
 * interrupted, an unreadable time, or GPU work at or after the entry closed.
 * Null is the conservative answer: the caller restarts ComfyUI as before.
 */
export function comfyEmptySince(
  entries: readonly ComfyPolicySwitchEntry[],
  latestGpuWorkAt: string | null,
): { readonly since: string; readonly stopped: boolean } | null {
  let newest: ComfyPolicySwitchEntry | null = null;
  for (const entry of entries) {
    const issued = isoMs(entry.issuedAt);
    if (!Number.isFinite(issued)) return null;
    if (newest === null || issued >= isoMs(newest.issuedAt)) newest = entry;
  }
  if (newest === null || newest.phase !== "verified" || newest.closedAt === null) return null;
  const closed = isoMs(newest.closedAt);
  if (!Number.isFinite(closed)) return null;
  if (latestGpuWorkAt !== null) {
    const work = isoMs(latestGpuWorkAt);
    if (!Number.isFinite(work) || work >= closed) return null;
  }
  return { since: newest.closedAt, stopped: newest.to === "stopped" };
}

/** The switches issued in the last 15 minutes, oldest first. */
export function comfyPolicySwitchesInWindow(
  entries: readonly ComfyPolicySwitchEntry[],
  nowMs: number,
): readonly ComfyPolicySwitchEntry[] {
  return entries
    .filter((entry) => nowMs - isoMs(entry.issuedAt) < SWITCH_WINDOW_MS)
    .sort((a, b) => isoMs(a.issuedAt) - isoMs(b.issuedAt));
}

/**
 * An entry in flight, as a refusal names it: every switch and restart in
 * place as "a ComfyUI memory-mode switch (studio to d0)", as it always read,
 * and the System page's start and stop as what they are.
 */
export function comfyPolicySwitchInFlightWords(entry: Pick<ComfyPolicySwitchEntry, "from" | "to" | "reason">): string {
  if (entry.reason === "system-page-stop" || entry.to === "stopped") return "a ComfyUI stop from the System page";
  if (entry.reason === "system-page-start") return `a ComfyUI start from the System page (to ${entry.to})`;
  return `a ComfyUI memory-mode switch (${entry.from} to ${entry.to})`;
}

/** The hold's refusal, in the needing row's words (the BF16 row's by default, byte for byte as before). */
export function comfyPolicySwitchHoldMessage(
  hold: { readonly since: string; readonly detail: string | null },
  label = "BF16 LTX",
  noFallback = "INT8",
): string {
  return `A ComfyUI memory-mode switch failed at ${hold.since} (${hold.detail ?? "no detail"}). `
    + `For 15 minutes after a failed switch nothing restarts ComfyUI, so this ${label} Run is refused rather than tried again. `
    + `Nothing was loaded and nothing falls back to ${noFallback}.`;
}

export type ComfyMemoryPolicySwitchDecision =
  | { readonly kind: "none" }
  | {
    readonly kind: "switch";
    readonly to: "studio" | "d0";
    readonly reason: Extract<ComfyPolicySwitchReason, "bf16-ltx" | "dev-ltx" | "return-to-studio">;
    /** A required switch serves the Run's manifest; a return is optional and budgeted. */
    readonly required: boolean;
  }
  | { readonly kind: "skip"; readonly why: "hold" | "budget"; readonly since: string }
  | { readonly kind: "refuse"; readonly message: string };

export interface ComfyMemoryPolicySwitchInput {
  readonly profileId: string;
  readonly required: ComfyMemoryPolicyNeed | null;
  readonly live: ComfyMemoryPolicy;
  readonly ownership: ComfyUnitOwnership;
  readonly entries: readonly ComfyPolicySwitchEntry[];
  readonly nowMs: number;
  /**
   * Only the two GPU workers opt in, with their job id; every other caller runs
   * under whatever is live. (A "return-only" opt-in existed for the shot clip
   * lane until 2026-09-26, while it could not settle a prompt a killed ComfyUI
   * had accepted; it settles one as lost now, and is opted in like the Lab.)
   */
  readonly optedIn: boolean;
}

/**
 * THE DECISION, pure. Every profile but the DGX Spark gets `none`, and today's
 * refusal then runs there unchanged. "Today's sentence" is always the needing
 * row's own (`memoryPolicyRequirementRefusal`): the BF16 sentence for BF16,
 * the dev sentence for dev, never one for the other. On the Spark:
 *
 *   needs d0, live studio      opted in, no hold      switch to d0 (required)
 *                              a hold                 refuse, by the hold
 *                              not opted in           refuse, today's sentence
 *   needs d0, live d0 or d1                           none (admitted as before)
 *   needs d0, live unknown                            refuse, today's sentence
 *   needs nothing, live d0 set by the Cockpit
 *                              opted in, no hold, budget left   switch to studio
 *                              opted in, a hold or no budget    skip (runs under d0)
 *   anything else                                     none
 *
 * A hand-set d0, a d1 and an unknown policy are never restarted, and a switch
 * is never a response to memory pressure: nothing here reads a memory gauge.
 * A switch to d0 is never budgeted (the Run needs it); a return is, so the
 * Cockpit restarts ComfyUI at most five times in any fifteen minutes.
 */
export function comfyMemoryPolicySwitchFor(input: ComfyMemoryPolicySwitchInput): ComfyMemoryPolicySwitchDecision {
  if (input.profileId !== "dgx-spark") return { kind: "none" };
  const { live } = input;
  if (input.required) {
    if (live.id === "d0" || live.id === "d1") return { kind: "none" };
    /* Today's sentence is the needing row's own (the BF16 one for BF16, the dev one for dev), in the Spark's words here. */
    const todays = memoryPolicyRequirementRefusal(input.required, live, input.profileId) ?? `This Run needs ComfyUI under ${input.required.policy}.`;
    if (live.id !== "studio" || !input.optedIn) return { kind: "refuse", message: todays };
    const hold = comfyPolicySwitchHold(input.entries, input.nowMs);
    if (hold) {
      const row = requirementRow(input.required);
      return { kind: "refuse", message: comfyPolicySwitchHoldMessage(hold, row?.label, row?.noFallback) };
    }
    return { kind: "switch", to: input.required.policy, reason: input.required.reason, required: true };
  }
  if (live.id !== "d0" || input.ownership.setBy !== "cockpit" || !input.optedIn) return { kind: "none" };
  const hold = comfyPolicySwitchHold(input.entries, input.nowMs);
  if (hold) return { kind: "skip", why: "hold", since: hold.since };
  const recent = comfyPolicySwitchesInWindow(input.entries, input.nowMs);
  if (recent.length >= SWITCH_RETURN_BUDGET) return { kind: "skip", why: "budget", since: recent[0].issuedAt };
  return { kind: "switch", to: "studio", reason: "return-to-studio", required: false };
}

/* ------------------------------ the System page's ComfyUI switches (Spark) */

/**
 * WHAT THE GUARDIAN CHECKS BEFORE IT TOUCHES THE SPARK'S COMFYUI WITH NO RUN
 * BEHIND IT (2026-11-23), as pure functions, so the route that acts and the
 * System page that shows the switches read the same answer: GET /api/system
 * reports these refusals for each switch, and POST /api/system/service makes
 * them before it reserves the heavy slot (lib/projects/model-residency.ts).
 * Each returns null when the guardian would go ahead, or the reason it would
 * not, in the words a refusal quotes.
 *
 * `restart` is the restart in place that the node packs' reload, the planner's
 * start and the System page's Restart share, word for word as before. `start`
 * and `stop` are the System page's (`startComfyUnit`, `stopComfyUnit`).
 */
export type ComfyUnitAction = "start" | "stop" | "restart";

/**
 * How long a ComfyUI its unit has just started may go unanswered before it
 * counts as hung: restart-comfy-user.sh's own ready wait.
 */
export const COMFY_START_GRACE_MS = 180_000;

/** Work the guardian never restarts, starts or stops ComfyUI under. */
export interface ComfyIdleWorkFacts {
  readonly profileId: string;
  /** The first active GPU ledger row or still or clip render, as "<kind> <id>"; null when there is none. */
  readonly ledger: string | null;
  /** The first Lab ladder or chain driving work between Runs; null when none runs. */
  readonly driver: string | null;
}

export function comfyIdleWorkRefusal(action: ComfyUnitAction, facts: ComfyIdleWorkFacts): string | null {
  if (facts.profileId !== "dgx-spark") {
    return `the Cockpit ${action === "start" ? "starts" : action === "stop" ? "stops" : "restarts"} ComfyUI only on the DGX Spark`;
  }
  if (facts.ledger) return `GPU work is on the ledger: ${facts.ledger}`;
  if (facts.driver) return `${facts.driver} is running`;
  return null;
}

/** The unit's own state, from the read-only probe (lib/system/services.ts `probeComfyUnit`). */
export interface ComfyUnitStateFacts {
  readonly activeState: string | null;
  readonly subState?: string | null;
  /** When the unit's main process started, ISO; null or absent when it never has (or the probe did not say). */
  readonly mainStartedAt?: string | null;
}

/**
 * A unit still bringing ComfyUI up (or down) by itself: a start then would
 * only throw its load away. A unit waiting out RestartSec after a crash
 * (`activating`, `auto-restart`) is not refused: starting it now is what it
 * waits to do.
 */
export function comfyUnitStartingRefusal(unit: ComfyUnitStateFacts | null | undefined, nowMs: number): string | null {
  if (!unit) return null;
  if (unit.activeState === "activating" && unit.subState !== "auto-restart") return "its unit is starting ComfyUI now";
  if (unit.activeState === "deactivating") return "its unit is stopping ComfyUI now";
  if (unit.activeState === "active" && unit.mainStartedAt) {
    const age = nowMs - Date.parse(unit.mainStartedAt);
    if (Number.isFinite(age) && age >= 0 && age < COMFY_START_GRACE_MS) {
      return `its unit started ComfyUI ${Math.round(age / 1000)} s ago, and it has ${COMFY_START_GRACE_MS / 1000} s to load before it counts as not answering`;
    }
  }
  return null;
}

/** ComfyUI answered /system_stats at this reading (an `unknown` policy can still be an answer: flags no policy writes). */
export function comfyPolicyAnswered(policy: ComfyMemoryPolicy): boolean {
  return policy.source === "system-stats";
}

export interface ComfyUnitActionFacts {
  /** The policy read from ComfyUI just now. */
  readonly live: ComfyMemoryPolicy;
  /** The unit file's own policy line; a start runs the unit under it. */
  readonly unitPolicy?: "studio" | "d0" | "d1" | null;
  readonly entries: readonly ComfyPolicySwitchEntry[];
  readonly nowMs: number;
  /** ~/.config/zb-studio/mode reads `coding`: SGLang has the GPU, and ComfyUI does not run. */
  readonly codingMode?: boolean;
  /** The unit's state, when it was read. */
  readonly unit?: ComfyUnitStateFacts | null;
}

/**
 * THE CHECKS ON COMFYUI ITSELF AND ON THE JOURNAL, after the work above:
 *
 *   restart  ComfyUI under studio or d0 (a d1 or an unknown policy is a
 *            person's); no switch in flight; no failure hold; budget left.
 *   start    ComfyUI NOT answering; not CODING mode; the unit's own policy
 *            studio or d0; the unit not starting it by itself; no switch in
 *            flight; budget left. A failure hold does NOT refuse it: the
 *            hold stops the guardian retrying by itself, and a person
 *            starting a render engine that is down is not that.
 *   stop     ComfyUI answering under studio or d0 (a hung one cannot be shown
 *            idle; Recover restarts it); not CODING mode; no switch in flight;
 *            no failure hold; budget left.
 *
 * Every switch, restart, start and stop counts against the one budget: four
 * in fifteen minutes, so a person pressing Stop and Start cannot loop ComfyUI
 * faster than the guardian itself may.
 */
export function comfyUnitActionRefusal(action: ComfyUnitAction, facts: ComfyUnitActionFacts): string | null {
  const { live } = facts;
  const answering = comfyPolicyAnswered(live);
  if (action === "start") {
    if (answering) return `ComfyUI is already running${live.id === "unknown" ? "" : ` under ${live.id}`}`;
    if (facts.codingMode) return "the Spark is in CODING mode, and ComfyUI does not run there";
    if (facts.unitPolicy !== "studio" && facts.unitPolicy !== "d0") {
      return `its unit holds ${facts.unitPolicy ?? "no memory policy"}, and the Cockpit starts only a studio or d0 unit`;
    }
    const starting = comfyUnitStartingRefusal(facts.unit, facts.nowMs);
    if (starting) return starting;
  } else {
    if (action === "stop" && !answering) {
      return "ComfyUI is not answering, so nothing can show that it is idle; recover it instead";
    }
    if (live.id !== "studio" && live.id !== "d0") {
      return `ComfyUI runs under ${live.id}, and the Cockpit ${action === "stop" ? "stops" : "restarts"} only a studio or d0 ComfyUI`;
    }
    if (action === "stop" && facts.codingMode) return "the Spark is in CODING mode, where the mode switch owns ComfyUI";
  }
  const inFlight = facts.entries.find((entry) => comfyPolicySwitchInFlight(entry, facts.nowMs));
  if (inFlight) return `${comfyPolicySwitchInFlightWords(inFlight)} is in flight`;
  if (action !== "start") {
    const hold = comfyPolicySwitchHold(facts.entries, facts.nowMs);
    if (hold) {
      return action === "restart"
        ? `a ComfyUI restart failed at ${hold.since}, and nothing restarts ComfyUI for 15 minutes after one`
        : `a ComfyUI restart failed at ${hold.since}, and nothing stops or restarts ComfyUI for 15 minutes after one`;
    }
  }
  const recent = comfyPolicySwitchesInWindow(facts.entries, facts.nowMs);
  if (recent.length >= SWITCH_RETURN_BUDGET) {
    return action === "restart"
      ? `ComfyUI has been restarted ${recent.length} times in 15 minutes, the most an optional restart may add to`
      : `ComfyUI has been started, stopped or restarted ${recent.length} times in 15 minutes, the most the guardian adds to; `
        + `the next is allowed after ${new Date(isoMs(recent[0].issuedAt) + SWITCH_WINDOW_MS).toISOString()}`;
  }
  return null;
}

/* ---------------------------------------- a GPU process that is not ComfyUI */

/**
 * WHAT A GPU PROCESS OUTSIDE COMFYUI NEEDS BEFORE IT STARTS (issue #181,
 * 2026-09-28). One row today: `external-trainer`, a LoRA trainer the Cockpit
 * runs as its own process (lib/training/). It is a sibling of the table
 * above, not a row in it: that table says which ComfyUI memory policy a
 * ComfyUI load needs, and a trainer needs ComfyUI to hold NOTHING.
 *
 * Under the studio's `--gpu-only`, `/free` did not return the INT8 arm's
 * ~42 GiB (docs/RIG_DGX_SPARK.md), so emptying ComfyUI is a restart in place
 * under the policy it already runs (`restartComfyInPlace`, reason
 * `external-trainer`), inside the heavy slot the Training Run holds. The
 * 21 GB planner is released first (`plannerReleaseFor`). Then the pool must
 * have available what G0 measured the trainer taking at the run's largest
 * frame bucket, plus the supervisor's watchdog floor and a margin; the
 * guardian waits a little for it after the restart and REFUSES otherwise. A
 * refusal is a refusal: the Run fails with the row's sentence, and nothing
 * re-admits it or falls back to anything.
 *
 * The numbers are G0's (MemAvailable at start minus its minimum while the
 * trainer ran, 30 steps per bucket, ~/work/zb-studio/trainers/smoke-ladder/
 * results/ladder-20260928-073107/results.json on the Spark), measured with
 * ComfyUI, Next and the planner DOWN. With the studio up and ComfyUI empty,
 * Next, an empty ComfyUI and the small brains still hold a few GiB that G0's
 * start did not: that is inferred, not measured, and it is what the margin is
 * for until a run under the queue measures it.
 */
export interface ExternalGpuProcessRequirement {
  readonly id: "external-trainer";
  readonly label: string;
  /** ComfyUI holds no weights: a restart in place under its own policy. */
  readonly needsComfyEmpty: true;
  readonly releasesPlanner: true;
  /** The journal reason the restart is written ahead under. */
  readonly restartReason: Extract<ComfyPolicySwitchReason, "external-trainer">;
  /** The supervisor kills the trainer's process group when MemAvailable falls below this. */
  readonly watchdogFloorGiB: number;
  /** Added on top of the measured drop and the floor, for what G0 did not have running. */
  readonly marginGiB: number;
  /** G0's pool drop per frame bucket (960x544), GiB. */
  readonly measuredPoolDropGiB: Readonly<Record<string, number>>;
  readonly evidence: string;
}

export const EXTERNAL_TRAINER_REQUIREMENT: ExternalGpuProcessRequirement = Object.freeze({
  id: "external-trainer" as const,
  label: "a LoRA training run",
  needsComfyEmpty: true as const,
  releasesPlanner: true as const,
  restartReason: "external-trainer" as const,
  watchdogFloorGiB: 8,
  marginGiB: 4,
  measuredPoolDropGiB: Object.freeze({ "1": 66.64, "49": 68.86, "121": 73.92 }),
  evidence: "G0, 2026-09-28, on the DGX Spark: ai-toolkit ecee894 on the LTX 2.5 dev INT8 ConvRot transformer, LoRA rank 32 "
    + "on attention and feed-forward, video only, 960x544, 30 steps a bucket, with ComfyUI, Next and the planner stopped "
    + "(MemAvailable 119 GiB at start). Load about 130 s; seconds a step 4.06 at 1 frame, 18.2 at 49, 39.8 at 121; least "
    + "MemAvailable 52.2, 49.9 and 44.3 GiB; pool drop 66.6, 68.9 and 73.9 GiB; no swap used. Under --gpu-only ComfyUI's "
    + "/free did not return the INT8 arm's ~42 GiB (docs/RIG_DGX_SPARK.md), so ComfyUI is restarted empty rather than freed, "
    + "and the 21 GB planner is released as for a clip (D6). With the studio up, Next, an empty ComfyUI and the small brains "
    + "hold a few GiB G0 did not have running: inferred, not measured, and covered by the margin until a queued run measures it.",
});

/**
 * The MemAvailable a training run needs before its trainer starts, for the
 * largest frame bucket it trains, in GiB; null for a bucket G0 did not
 * measure (such a run is refused: nothing says it fits).
 */
export function externalTrainerMinAvailableGiB(frames: number): number | null {
  const drop = EXTERNAL_TRAINER_REQUIREMENT.measuredPoolDropGiB[String(frames)];
  if (typeof drop !== "number") return null;
  return Math.ceil(drop + EXTERNAL_TRAINER_REQUIREMENT.watchdogFloorGiB + EXTERNAL_TRAINER_REQUIREMENT.marginGiB);
}

/* ------------------------------------------------- starting the planner */

/**
 * WHAT THE PLANNER BRAIN NEEDS BEFORE IT STARTS (2026-11-20). The second GPU
 * process outside ComfyUI, after the trainer: the Director's 35B planner
 * (llama-server on :8092, the CUDA build, `-ngl 99`), which the planning
 * runner starts when a pass finds it down and the GPU ledger idle (D6).
 *
 * THE INCIDENT. A Lab LTX 2.5 extend Run finished at 21:34:05 UTC and the
 * planning runner started the planner twelve seconds later. "Ledger idle" was
 * read as "memory free", and after an LTX Run on the Spark it is not: the
 * profile keeps models resident (`keepModelsResident`), and under the studio's
 * `--gpu-only` `/free` does not return the INT8 arm's weights
 * (docs/RIG_DGX_SPARK.md). ComfyUI still held 48,016 MiB of CUDA allocations,
 * and llama-server died at once in `ggml_cuda_init` with "CUDA error: out of
 * memory" at `cudaSetDevice`. The pass failed "not running" and nothing
 * recovered it. A start five minutes later, with ComfyUI still holding the
 * same 48 GB, came up and decoded at ~64 t/s.
 *
 * THE NUMBER IS A STEADY FOOTPRINT, MEASURED ONCE. Read on the Spark at
 * 21:50 UTC the same day from that second start, serving a film-design-style
 * pass at `-c 65536 -np 1 -cram 1024`: 22,275 MiB of CUDA allocations
 * (`nvidia-smi --query-compute-apps`) and a VmRSS of 1.86 GiB, 23.6 GiB in
 * all. Its VmHWM was 19.8 GB: the GGUF's file pages mapped while the weights
 * load, which are page cache and reclaimable, and are NOT in the figure. The
 * margin is a judgment, not a measurement.
 *
 * AND MEMAVAILABLE DOES NOT PREDICT THE CRASH. On the Spark the guardian's
 * headroom reader for renders IS MemAvailable (`comfyVramFree`, the profile's
 * `host-meminfo` source), and at the failed start it read about 34 GB, more
 * than this row asks. So the row decides when the guardian empties ComfyUI
 * BEFORE a start. A start that dies anyway because ComfyUI held the pool (the
 * 21:34 case, 48 GB in ComfyUI) is recovered by the same restart and one more
 * start. One that died for another reason was NOT: at 23:58 on 2026-11-23
 * ComfyUI held 170 MiB, MemFree read 11.4 GiB of 113.1 GiB available four
 * minutes later, and the restart and the second start died exactly like the
 * first. Since 2026-11-24
 * the guarded start records what the kernel had at each launch, and in the
 * planner guard's ACTIVE mode only (the mode constant in planner-residency.ts,
 * the default since 2026-11-24) does not restart a ComfyUI that has run nothing since its last restart
 * (`comfyEmptySince`) and holds the start with those facts. A start
 * the guardian cannot get up is held with the reason, never failed
 * (`startPlannerThroughGuardian`, lib/projects/planner-residency.ts).
 */
export interface PlannerStartRequirement {
  readonly id: "planner-start";
  readonly label: string;
  /** The journal reason a restart made for the planner is written ahead under. */
  readonly restartReason: Extract<ComfyPolicySwitchReason, "planner-start">;
  /** CUDA allocations plus resident host memory of a serving planner, GiB. */
  readonly measuredFootprintGiB: number;
  /** Added on top, for the CUDA context, compute buffers and the prompt cache growing to its 1 GiB cap. */
  readonly marginGiB: number;
  readonly evidence: string;
}

export const PLANNER_START_REQUIREMENT: PlannerStartRequirement = Object.freeze({
  id: "planner-start" as const,
  label: "the planner brain",
  restartReason: "planner-start" as const,
  measuredFootprintGiB: 23.6,
  marginGiB: 4,
  evidence: "DGX Spark, 2026-11-20 21:50 UTC: Qwen3.6-35B-A3B UD-Q4_K_M on llama.cpp b9864 (CUDA, -ngl 99, -c 65536, -np 1, -cram 1024) "
    + "serving a film-design-style pass held 22,275 MiB of CUDA allocations (nvidia-smi --query-compute-apps) and VmRSS 1.86 GiB, "
    + "23.6 GiB in all; VmHWM 19.8 GB is the GGUF's mapped file pages during the load, reclaimable, not counted. The 4 GiB margin "
    + "is not measured. The start at 21:34:17 that died in ggml_cuda_init (CUDA out of memory at cudaSetDevice) had about 34 GB "
    + "available with ComfyUI holding 48,016 MiB, so MemAvailable alone does not decide whether a start lives.",
});

/** The pool a planner start needs available, in GiB (the guardian's headroom reader: MemAvailable on the Spark). */
export function plannerStartMinAvailableGiB(): number {
  return Math.ceil(PLANNER_START_REQUIREMENT.measuredFootprintGiB + PLANNER_START_REQUIREMENT.marginGiB);
}
