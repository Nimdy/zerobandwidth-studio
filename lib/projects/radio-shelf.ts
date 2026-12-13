import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { RADIO_TRACK_EXTENSIONS, safeRadioTrackFilename } from "./project-song";

/**
 * ZB RADIO, the shelf: the owner's own catalogue, served straight from
 * `public/ZeroBandwidth_Radio`. Tracks are static files; dropping an mp3 in
 * the folder adds it to the station and to the song picker alike.
 *
 * ONE LISTER. The radio route used to hold this inline; the song lane needs
 * the same list plus a resolver, and a second copy of the extension filter is
 * how the picker and the player drift apart.
 */
export const RADIO_DIR = path.join(process.cwd(), "public", "ZeroBandwidth_Radio");

const TRACK_PATTERN = new RegExp(`\\.(${RADIO_TRACK_EXTENSIONS.join("|")})$`, "i");

export interface RadioTrack {
  /** File name on the shelf; what the song route accepts as `{ radio }`. */
  file: string;
  /** The file name without its extension. */
  title: string;
  /** Where the browser streams it from. */
  url: string;
}

export function radioTrackTitle(file: string): string {
  return file.replace(/\.[^.]+$/, "");
}

export async function listRadioTracks(dir: string = RADIO_DIR): Promise<RadioTrack[]> {
  let entries: import("node:fs").Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  /* Regular files only: a directory named like a track would list and then 404 in the player. */
  return entries
    .filter((entry) => entry.isFile() && TRACK_PATTERN.test(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b))
    .map((file) => ({
      file,
      title: radioTrackTitle(file),
      url: `/ZeroBandwidth_Radio/${encodeURIComponent(file)}`,
    }));
}

/**
 * One shelf file by name, or null. Two gates: the pure filename rule, then the
 * resolved path must still be inside the shelf and be a regular file.
 */
export async function resolveRadioTrack(
  requested: unknown,
  dir: string = RADIO_DIR,
): Promise<{ path: string; file: string; title: string } | null> {
  const file = safeRadioTrackFilename(requested);
  if (!file) return null;
  const root = path.resolve(dir);
  const candidate = path.resolve(root, file);
  const relative = path.relative(root, candidate);
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative) || relative.includes(path.sep)) {
    return null;
  }
  const stat = await fs.stat(candidate).catch(() => null);
  if (!stat?.isFile()) return null;
  return { path: candidate, file, title: radioTrackTitle(file) };
}
