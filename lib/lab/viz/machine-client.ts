import type { MachineView } from "@/lib/system/machine-view";

/**
 * MACHINE MODE'S ONLY WIRE: one GET (client-safe), written out where it is
 * sent so the UI/route scanner matches it to its route, and so
 * tests/lab-visualize-tab.test.mjs finds no other method under lib/lab/viz.
 * The records it reads are imported on their own routes (POST
 * /api/system/host-logs/{journal,memwatch}); Machine mode imports nothing.
 */
export async function fetchMachineView(signal?: AbortSignal): Promise<MachineView> {
  const response = await fetch("/api/system/host-logs/deaths", { method: "GET", cache: "no-store", signal });
  const body = (await response.json().catch(() => null)) as (MachineView & { error?: unknown }) | null;
  if (!response.ok || body === null) {
    throw new Error(typeof body?.error === "string" ? body.error : `The machine's records answered ${response.status}.`);
  }
  return body;
}
