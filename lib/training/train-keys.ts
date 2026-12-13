import { targetOwnsKey, type VizKeyTarget } from "@/lib/lab/viz/viz-keys";

/**
 * THE TRAIN TAB'S KEYS (Training Studio §9, issue #181). Pure, client-safe.
 *
 * On the Run stop:
 *   Space        the flipbook (or the replay, on a finished run)
 *   ← →          a column (a hard cut, never a blend)     ↑ ↓   a cell
 *   Home End     the Before column / the latest (End returns to Live)
 *   0-9          column N
 *   B (hold)     the untrained model: step 0 in the band you are in
 *   T (hold)     today's route (the Route column)
 *   D            where the adapter paints: |this - step 0|
 *   W            wipe against the previous column          G   grid
 *   P            previews <-> Lab takes                     S   loss smoothing
 *   X            loss x axis: step <-> time                 L   live
 *   F            full screen                                ?   the key sheet
 *
 * On the Set stop (data writes, one PATCH each, only through their buttons'
 * own handlers): k train, h hold out, d drop (asks why), e caption, i insert
 * the trigger at the caption's cursor, n why.
 *
 * NO KEY STARTS, STOPS, RESUMES OR DEVELOPS. Start, Stop after N, Stop now,
 * Resume, Cancel and Develop are buttons only, each saying what it costs, and
 * tests/lab-train-keys.test.mjs enumerates every key on every surface to hold
 * it. A focused control keeps the keys it answers to (Visualize's rule), and
 * anything with Ctrl, Meta or Alt is the browser's.
 */

export type TrainKeySurface = "run" | "set";

export type TrainKeyAction =
  | { readonly kind: "flipbook" }
  | { readonly kind: "column"; readonly direction: 1 | -1 }
  | { readonly kind: "cell"; readonly direction: 1 | -1 }
  | { readonly kind: "edge"; readonly to: "before" | "latest" }
  | { readonly kind: "column-at"; readonly index: number }
  | { readonly kind: "hold-before" }
  | { readonly kind: "hold-route" }
  | { readonly kind: "difference" }
  | { readonly kind: "wipe" }
  | { readonly kind: "grid" }
  | { readonly kind: "band" }
  | { readonly kind: "smoothing" }
  | { readonly kind: "loss-axis" }
  | { readonly kind: "live" }
  | { readonly kind: "fullscreen" }
  | { readonly kind: "help" }
  | { readonly kind: "role"; readonly role: "train" | "held-out" | "dropped" }
  | { readonly kind: "caption" }
  | { readonly kind: "insert-trigger" }
  | { readonly kind: "why" };

export interface TrainKeyEvent {
  readonly key: string;
  readonly shiftKey?: boolean;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly target: VizKeyTarget | null;
}

/** Every action a key can take, by surface: what the key-enumeration test reads. */
export const TRAIN_KEY_ACTIONS: Readonly<Record<TrainKeySurface, readonly TrainKeyAction["kind"][]>> = Object.freeze({
  run: ["flipbook", "column", "cell", "edge", "column-at", "hold-before", "hold-route", "difference", "wipe", "grid", "band", "smoothing", "loss-axis", "live", "fullscreen", "help"],
  set: ["role", "caption", "insert-trigger", "why", "help"],
});

export function trainKeyAction(event: TrainKeyEvent, surface: TrainKeySurface): TrainKeyAction | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  if (targetOwnsKey(event.target, event.key)) return null;
  const key = event.key;
  if (key === "?") return { kind: "help" };
  if (surface === "set") {
    switch (key.toLowerCase()) {
      case "k": return { kind: "role", role: "train" };
      case "h": return { kind: "role", role: "held-out" };
      case "d": return { kind: "role", role: "dropped" };
      case "e": return { kind: "caption" };
      case "i": return { kind: "insert-trigger" };
      case "n": return { kind: "why" };
      default: return null;
    }
  }
  if (key === " " || key === "Spacebar") return { kind: "flipbook" };
  if (key === "ArrowLeft" || key === "ArrowRight") return { kind: "column", direction: key === "ArrowRight" ? 1 : -1 };
  if (key === "ArrowUp" || key === "ArrowDown") return { kind: "cell", direction: key === "ArrowDown" ? 1 : -1 };
  if (key === "Home") return { kind: "edge", to: "before" };
  if (key === "End") return { kind: "edge", to: "latest" };
  if (/^[0-9]$/.test(key)) return { kind: "column-at", index: Number(key) };
  switch (key.toLowerCase()) {
    case "b": return { kind: "hold-before" };
    case "t": return { kind: "hold-route" };
    case "d": return { kind: "difference" };
    case "w": return { kind: "wipe" };
    case "g": return { kind: "grid" };
    case "p": return { kind: "band" };
    case "s": return { kind: "smoothing" };
    case "x": return { kind: "loss-axis" };
    case "l": return { kind: "live" };
    case "f": return { kind: "fullscreen" };
    default: return null;
  }
}

/** The held keys: B and T show their column only while held, and let go on keyup. */
export function isHoldKey(key: string): "hold-before" | "hold-route" | null {
  const lower = key.toLowerCase();
  return lower === "b" ? "hold-before" : lower === "t" ? "hold-route" : null;
}
