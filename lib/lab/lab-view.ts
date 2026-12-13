/**
 * Small, pure helpers the Lab's tabs share. Client-safe.
 */

export interface LabRef {
  readonly filename: string;
  readonly subfolder?: string;
  readonly type?: string;
}

/** A picture's or clip's URL through the existing, traversal-checked view route. */
export function labMediaUrl(ref: LabRef, width?: 320 | 480 | 640 | 960 | 1280): string {
  const params = new URLSearchParams({
    filename: ref.filename,
    subfolder: ref.subfolder ?? "",
    type: ref.type ?? "output",
    ...(width ? { w: String(width) } : {}),
  });
  return `/api/comfy/view?${params.toString()}`;
}

/**
 * What a page PLAYS for a finished Lab clip: the clip itself when it is
 * 8-bit, its 8-bit proxy when it was saved 10-bit (which most browsers will
 * not play inline). Downloads and "open the file" keep `labMediaUrl` on the
 * Run's own output.
 */
export function labRunPlayableUrl(runId: string): string {
  return `/api/lab/runs/${encodeURIComponent(runId)}/playable`;
}

/**
 * A finished take's poster (lib/lab/lab-poster-server.ts): read from disk, never through ComfyUI, so a Lab
 * still shows while ComfyUI is stopped (review, 2026-09-28: the picture well's stills and the inspector's went
 * through /api/comfy/view and were broken images during a training window). 1280 is a still's only.
 */
export function labRunPosterUrl(runId: string, width: 320 | 640 | 1280): string {
  return `/api/lab/runs/${encodeURIComponent(runId)}/poster?w=${width}`;
}

/** The prompt's size as the model's tokenizer receives it: UTF-8 bytes, not characters. */
export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** SHA-256 of the exact prompt bytes, as the receipt records it. Null where the browser has no subtle crypto. */
export async function sha256HexOfText(text: string): Promise<string | null> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return null;
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const LAB_TERMINAL_STATUSES = Object.freeze(["succeeded", "failed", "stopped"]);

export function isLabTerminal(status: string | null | undefined): boolean {
  return typeof status === "string" && LAB_TERMINAL_STATUSES.includes(status);
}

/** A seed the dice can roll: the same bound the server accepts. */
export function randomLabSeed(random: () => number = Math.random): number {
  return Math.floor(random() * 2_147_483_647);
}
