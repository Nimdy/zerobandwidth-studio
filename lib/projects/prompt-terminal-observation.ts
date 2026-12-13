import "server-only";
import {
  observePromptForSafeStop,
  type PromptStopObservation,
} from "@/lib/comfy/client";

export interface PromptTerminalObservationDependencies {
  observe(promptId: string): Promise<PromptStopObservation>;
  wait(ms: number): Promise<void>;
}

/** Require stable queue+history absence before treating an accepted prompt as gone. */
export async function observePromptForTerminalSettlement(
  promptId: string,
  dependencyOverrides: Partial<PromptTerminalObservationDependencies> = {},
): Promise<PromptStopObservation> {
  const dependencies: PromptTerminalObservationDependencies = {
    observe: observePromptForSafeStop,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    ...dependencyOverrides,
  };
  const first = await dependencies.observe(promptId);
  if (first.state !== "absent") return first;
  await dependencies.wait(350);
  return dependencies.observe(promptId);
}
