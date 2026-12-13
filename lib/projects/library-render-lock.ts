import { releaseLtxSlot, renewLtxSlot } from "@/lib/comfy/ltx-lock";
import { reserveDirectHeavyGpu } from "@/lib/projects/gpu-busy";

/**
 * GPU serialization for HEAVY library renders (Qwen-Image-Edit grounding, ~29GB).
 *
 * The character render/looks/shots routes load Qwen when grounding — and used to do it
 * with NO cross-job guard, so a Qwen render could stack on an in-flight LTX render
 * (24GB), a training run, or a second Qwen render → 29+24 on a 32GB card → the WSL/WDDM
 * freeze that forces a reboot. (The VRAM guardian can't catch it: Qwen rides the
 * `z-image` "light engine" marker, so prepareEngine warns-and-proceeds on tight VRAM
 * instead of refusing the way it does for `ltx`.)
 *
 * We reuse the LTX slot as the single "one heavy GPU job at a time" lock: a heavy
 * library render CLAIMS it (so LTX routes + a 2nd library render both 409 against it via
 * ltxInFlight) and RELEASES it on terminal. The slot self-expires (fail-open, 20min) so
 * a POST that's never GET-polled can't wedge the GPU forever.
 */

const slotKey = (kind: string, id: string) => `library:${kind}:${id}`;

export type HeavyLibraryClaim =
  | { claimed: true }
  | { claimed: false; reason: string };

/** Atomically claim against the slot, queued shot jobs, and training. */
export function claimHeavyLibrary(kind: string, id: string, label: string): HeavyLibraryClaim {
  const reservation = reserveDirectHeavyGpu(slotKey(kind, id), label);
  return reservation.admitted
    ? { claimed: true }
    : { claimed: false, reason: reservation.reason };
}

export function renewHeavyLibrary(kind: string, id: string): boolean {
  return renewLtxSlot(slotKey(kind, id), Date.now());
}

/** Release the slot on terminal (idempotent). */
export function releaseHeavyLibrary(kind: string, id: string): void {
  releaseLtxSlot(slotKey(kind, id));
}
