import { NextResponse, type NextRequest } from "next/server";
import { controlService, SERVICES } from "@/lib/system/services";
import {
  checkHeldPlannerStart,
  plannerComfyReturnPending,
  plannerGuardActive,
  plannerStartHoldRefusal,
  plannerStartRefusal,
  startPlannerFromSystemPage,
  stopPlannerFromSystemPage,
} from "@/lib/projects/planner-residency";
import { restartComfyFromSystemPage, startComfyFromSystemPage, stopComfyFromSystemPage } from "@/lib/projects/model-residency";
import { currentRuntimePolicy } from "@/lib/system/hardware/profiles";
import { emitTrace } from "@/lib/trace/runtime";

export const dynamic = "force-dynamic";

/**
 * Start/stop/restart a platform service from the UI — the CLI's own scripts, except the planner's start and the
 * Spark's ComfyUI start, stop and restart, which the guardian makes. With the planner guard in its active mode the
 * planner also takes `check`: "Check again now" on a held start, which the guardian may allow once on a change it can
 * verify (409 with the reason and the hold's end otherwise).
 */
export async function POST(request: NextRequest) {
  const body = (await request.json().catch(() => null)) as { id?: string; action?: string } | null;
  const action = body?.action;
  if (!body?.id || !SERVICES.some((s) => s.id === body.id)) {
    return NextResponse.json({ error: "Unknown service." }, { status: 400 });
  }
  /*
   * "CHECK AGAIN NOW" (2026-11-24): the planner's one early path past a held
   * start, in the guard's active mode only. The guardian re-runs every
   * admission check and allows one early guarded start only on a change it can
   * verify (`checkHeldPlannerStart`); otherwise 409 with the reason and the
   * hold's end. In shadow mode the request is unknown, as on main.
   */
  if (body.id === "planner" && action === "check" && plannerGuardActive()) {
    const result = await checkHeldPlannerStart();
    return NextResponse.json(
      result.ok ? { ok: true, output: result.output } : { ok: false, error: result.output, output: result.output },
      { status: result.ok ? 200 : 409 },
    );
  }
  if (action !== "start" && action !== "stop" && action !== "restart") {
    return NextResponse.json({ error: "action must be start|stop|restart" }, { status: 400 });
  }
  /*
   * THE PLANNER STARTS ONLY WITH THE GPU LEDGER EMPTY (D6). The guardian
   * stops it before the next still or clip loads, but a clip already
   * rendering is past that point: the planner's 21 GB would land on its peak
   * and can OOM-kill ComfyUI, the 2026-09-25 incident. Stop is always allowed.
   *
   * AND IT STARTS THROUGH THE GUARDIAN (2026-11-20). An empty ledger is not
   * an empty pool: after an LTX Run the resident ComfyUI still held 48 GB and
   * a start died in ggml_cuda_init. The page's start makes the pass's guarded
   * start (`startPlannerFromSystemPage`), which empties ComfyUI in place
   * inside the heavy slot when it must, and answers 409 with the guardian's
   * reason when it still cannot.
   */
  /*
   * THE PLANNER'S STOP ENDS ITS CLIENTS FIRST (review, 2026-11-24): a stream still reading its prompt would hold a
   * SIGTERMed llama.cpp until its client disconnected (`stopPlannerFromSystemPage`). Still always allowed.
   */
  if (body.id === "planner" && action === "stop") {
    const result = await stopPlannerFromSystemPage();
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  }
  if (body.id === "planner" && action !== "stop") {
    const refusal = plannerStartRefusal({}, { comfyReturnPending: await plannerComfyReturnPending(), startHold: await plannerStartHoldRefusal() });
    if (refusal) {
      emitTrace({ source: "model", kind: "planner.start-refused", level: "warn", message: refusal, path: ["system-service", "planner"], meta: { action } });
      return NextResponse.json({ ok: false, error: refusal, output: refusal }, { status: 409 });
    }
    const result = await startPlannerFromSystemPage(action);
    if (result.held) return NextResponse.json({ ok: false, error: result.output, output: result.output }, { status: 409 });
    return NextResponse.json({ ok: result.ok, output: result.output }, { status: result.ok ? 200 : 500 });
  }
  /*
   * THE SPARK'S COMFYUI IS RESTARTED BY THE ORCHESTRATOR, NEVER BESIDE IT
   * (owner, 2026-11-20; 2026-11-23). The Restart ran comfyui-server.sh, a
   * pidfile script with no ledger check and outside the heavy slot, which on
   * the Spark found nothing to stop and said "restarted". It is now the
   * guardian's restart in place (`restartComfyFromSystemPage`): refused (409)
   * with the guardian's reason while anything is on the GPU ledger, a Lab
   * ladder or chain runs, a switch is in flight or held, or the budget is
   * spent, and nothing is restarted then. Anywhere else, where no orchestrator
   * exists (the frozen 5090 lane, generic NVIDIA), the script runs as before.
   *
   * AND SO ARE ITS START AND STOP (2026-11-23). The script's Stop found no
   * pidfile and no `<dir>/main.py` to kill on the Spark and answered
   * "stopped" over a running ComfyUI; its Start of a ComfyUI that was down
   * failed with a WSL setup instruction. Start is now the unit's own start
   * (`startComfyFromSystemPage`), which also recovers a ComfyUI that runs and
   * does not answer, and Restart takes that path for one; Stop is the unit's
   * own stop job (`stopComfyFromSystemPage`). Each answers 409 with the
   * guardian's reason when it ran nothing, 500 when it was written ahead and
   * did not verify, 200 when it did.
   */
  if (body.id === "comfyui" && currentRuntimePolicy().id === "dgx-spark") {
    const result = action === "restart"
      ? await restartComfyFromSystemPage()
      : action === "start" ? await startComfyFromSystemPage() : await stopComfyFromSystemPage();
    if (result.held) return NextResponse.json({ ok: false, error: result.output, output: result.output }, { status: 409 });
    if (!result.ok) return NextResponse.json({ ok: false, error: result.output, output: result.output }, { status: 500 });
    return NextResponse.json({ ok: true, output: result.output });
  }
  const result = await controlService(body.id, action);
  return NextResponse.json(result, { status: result.ok ? 200 : 500 });
}
