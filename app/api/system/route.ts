import { NextResponse } from "next/server";
import { readGpuStats } from "@/lib/system/gpu";
import { readHardware, serviceStatuses } from "@/lib/system/services";
import { gpuBusy } from "@/lib/projects/gpu-busy";
import { gpuWorkerStatus } from "@/lib/projects/render-job-server";
import { interpretHardwareSnapshot } from "@/lib/system/hardware/facts";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { collectHardwareSnapshot } from "@/lib/system/hardware/snapshot";
import { plannerComfyReturnPending, plannerStartHoldForPage, plannerStartHoldRefusal, plannerStartRefusal } from "@/lib/projects/planner-residency";
import { comfySystemPageState } from "@/lib/projects/model-residency";

export const dynamic = "force-dynamic";

/**
 * The System page's one-stop snapshot: hardware + every platform service, and on the DGX Spark what its ComfyUI unit
 * and guardian are doing (`comfy`, read-only).
 */
export async function GET() {
  const [gpu, hardware, services, comfyReturnPending, comfy, plannerStartHold] = await Promise.all([
    readGpuStats(),
    readHardware(),
    serviceStatuses(),
    plannerComfyReturnPending(),
    /* A reading that fails is absent, never the whole page's failure. */
    comfySystemPageState().catch(() => null),
    /* The planner's held start, in the guard's active mode only (null in shadow, so the page reads as on main). */
    plannerStartHoldForPage().catch(() => null),
  ]);
  /* Active mode: the held start in the refusal too, which `planner-server.sh --start` run by hand reads (null in shadow). */
  const startHold = await plannerStartHoldRefusal().catch(() => null);
  /*
   * The durable GPU worker's generation and whether it is running (#83). Reading
   * it starts nothing: a status that started the thing it reports on would make
   * observing indistinguishable from acting.
   */
  const facts = interpretHardwareSnapshot(collectHardwareSnapshot());
  const policy = currentRuntimePolicy();
  return NextResponse.json({
    gpu,
    hardware,
    services,
    busy: gpuBusy(),
    workers: { gpu: gpuWorkerStatus() },
    /*
     * Why the planner brain must not be started now, or null (D6). The System
     * page's Start is refused for the same reason; `planner-server.sh --start`
     * run by hand reads this field and refuses too, so a start under a clip
     * that is already rendering cannot OOM-kill it.
     */
    plannerStartRefusal: plannerStartRefusal({}, { comfyReturnPending, startHold }),
    /*
     * THE SPARK'S COMFYUI, BEYOND ONE /system_stats PROBE (2026-11-23): whether it answers and under which memory
     * mode, its unit's own state from one read-only `systemctl --user show`, a switch in flight, a failure hold, the
     * last journal entry, CODING mode, and what the guardian would refuse each switch with right now. Null off the
     * Spark, where the page reads as it always did. The page says it in words (lib/system/system-health.ts
     * `comfyCondition`).
     */
    ...(comfy ? { comfy } : {}),
    /*
     * A HELD PLANNER START (2026-11-24, active guard mode only): the guardian's
     * reason, the hold's end, and whether its one "Check again now" is left.
     * Absent in shadow mode and when nothing is held.
     */
    ...(plannerStartHold ? { plannerStartHold } : {}),
    platform: {
      arch: facts.arch,
      topology: facts.topology,
      memoryModel: facts.memoryModel,
      gpuName: facts.gpus[0]?.name ?? null,
      computeCapability: facts.gpus[0]?.computeCapability ?? null,
      sm: facts.gpus[0]?.sm ?? null,
      physicalCapacityBytes: facts.physicalCapacityBytes,
      profileId: policy.id,
      generationQualified: policy.generationQualified,
    },
  });
}
