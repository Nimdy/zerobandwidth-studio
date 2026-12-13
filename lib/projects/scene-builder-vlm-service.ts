import "server-only";
import {
  sceneBuilderVlmHostMemory,
  sceneBuilderVisionAvailable,
} from "@/lib/projects/scene-builder-vision";
import { controlService, SERVICES } from "@/lib/system/services";

export interface SceneBuilderVlmReady {
  ok: true;
  service: {
    id: "vlm";
    running: true;
    port: 8091;
    preparedBy: "already-running" | "system-service-manager";
    hostMemory: ReturnType<typeof sceneBuilderVlmHostMemory>;
  };
}

export interface SceneBuilderVlmBlocked {
  ok: false;
  status: number;
  body: {
    error: string;
    code:
      | "vlm-host-memory-low"
      | "vlm-not-installed"
      | "vlm-start-failed"
      | "vlm-unavailable";
    service: {
      id: "vlm";
      running: boolean;
      port: 8091;
      hostMemory?: ReturnType<typeof sceneBuilderVlmHostMemory>;
      output?: string;
    };
  };
}

export type SceneBuilderVlmPreparation = SceneBuilderVlmReady | SceneBuilderVlmBlocked;

const VLM_SERVICE = SERVICES.find((service) => service.id === "vlm");

/**
 * Scene Builder owns VLM preparation as an explicit user action. Page-load
 * readiness checks stay passive; analysis/planning admission calls this helper
 * so creators never have to run local service scripts by hand.
 */
export async function ensureSceneBuilderVlmReady(reason: string): Promise<SceneBuilderVlmPreparation> {
  const memory = sceneBuilderVlmHostMemory();
  if (!memory.ok) {
    return {
      ok: false,
      status: 503,
      body: {
        error: memory.message ?? "Scene Builder VLM host RAM gate failed before opening analysis.",
        code: "vlm-host-memory-low",
        service: { id: "vlm", running: false, port: 8091, hostMemory: memory },
      },
    };
  }

  /*
   * THE `gpuBusy()` PRECHECK IS GONE (2026-08-25), and nothing replaced it here.
   *
   * It refused with a 409 -- "a protected workload is active" -- inside a job
   * that had ALREADY been queued and claimed, so contention surfaced to the
   * producer as a failed job telling him to try again. Exclusion is now the
   * caller's business and is done by RESERVING the slot and waiting for it:
   * `awaitSceneBuilderHeavySlot` in `scene-builder-heavy-slot.ts`, which both
   * workers hold across their whole VLM span.
   *
   * That is not a relaxation. `gpu-busy.ts` warns that "a predicate followed by
   * work is inherently racy", and this one did not even match these jobs' kinds,
   * so the VLM pass ran holding nothing at all. A held lease is strictly more
   * exclusion than a passed check.
   *
   * This function keeps only what it can actually decide on its own: the host
   * RAM gate above, and starting the service below.
   */
  if (await sceneBuilderVisionAvailable()) {
    return {
      ok: true,
      service: { id: "vlm", running: true, port: 8091, preparedBy: "already-running", hostMemory: memory },
    };
  }

  if (!VLM_SERVICE?.installedCheck()) {
    return {
      ok: false,
      status: 503,
      body: {
        error: "The CPU VLM service is not installed. Finish VLM setup before Scene Builder analysis.",
        code: "vlm-not-installed",
        service: { id: "vlm", running: false, port: 8091, hostMemory: memory },
      },
    };
  }

  const started = await controlService("vlm", "start");
  if (!started.ok) {
    return {
      ok: false,
      status: 503,
      body: {
        error: "The System service manager could not start the CPU VLM for Scene Builder.",
        code: "vlm-start-failed",
        service: { id: "vlm", running: false, port: 8091, hostMemory: memory, output: started.output },
      },
    };
  }

  const ready = await sceneBuilderVisionAvailable();
  const afterStartMemory = sceneBuilderVlmHostMemory();
  if (!ready || !afterStartMemory.ok) {
    return {
      ok: false,
      status: 503,
      body: {
        error: afterStartMemory.message ?? "The CPU VLM did not become ready after the System service manager started it.",
        code: afterStartMemory.ok ? "vlm-unavailable" : "vlm-host-memory-low",
        service: { id: "vlm", running: ready, port: 8091, hostMemory: afterStartMemory, output: started.output },
      },
    };
  }

  return {
    ok: true,
    service: { id: "vlm", running: true, port: 8091, preparedBy: "system-service-manager", hostMemory: afterStartMemory },
  };
}
