/** Tiny helpers shared across client + server. No external deps. */

/** Join class names, dropping falsy values. */
export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/** URL-safe slug from arbitrary text. */
export function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .trim()
      .replace(/['"]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "untitled"
  );
}

/** A random 31-bit seed (ComfyUI RandomNoise accepts large ints). */
export function randomSeed(): number {
  return Math.floor(Math.random() * 2_147_483_647);
}

/** Format seconds as m:ss for shot timelines. */
export function formatClock(totalSeconds: number): string {
  const m = Math.floor(totalSeconds / 60);
  const s = Math.floor(totalSeconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/**
 * A take's length as a label reads it: at most two decimals, trailing zeros
 * dropped ("8.8s", "5s", "8.25s"). DISPLAY ONLY: the take is rendered at its
 * exact length, which stays in the length field and the bound slot.
 */
export function formatTakeSeconds(seconds: number): string {
  return `${Number(seconds.toFixed(2))}s`;
}

/** A 36-character UUID, anywhere in a string. */
export const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/**
 * A machine name as a label shows it: each UUID cut to its first eight
 * characters ("1f03612f…_00001_.png"), the way a short hash is shown. DISPLAY
 * ONLY: a download, a link and a title keep the whole name.
 */
export function shortenUuids(text: string): string {
  return text.replace(UUID_PATTERN, (uuid) => `${uuid.slice(0, 8)}…`);
}

/** Human-readable byte size (1 decimal from MB up). */
export function formatBytes(bytes: number): string {
  if (!bytes || bytes < 1) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const v = bytes / 1024 ** i;
  return `${i >= 2 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}
