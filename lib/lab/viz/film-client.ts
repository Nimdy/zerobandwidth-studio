import type { FilmShotOnsets, FilmSoundtrackView } from "@/lib/film/soundtrack-model";
import type { FilmArrivalFilmView, FilmArrivalShotView } from "@/lib/film/arrival-model";
import type { FilmThreadView } from "@/lib/film/thread-model";
import type { UnmadeView } from "@/lib/film/unmade-model";

/**
 * FILM MODE'S ONLY WIRE: GETs (client-safe), like the take view's.
 *
 * Every request is a GET written out where it is sent, so the UI/route
 * scanner matches each to its route and tests/lab-visualize-tab.test.mjs
 * finds no other method under lib/lab/viz. Asking the runner for a pass is a
 * POST on the soundtrack route (the same pass measures the bridges' arrival
 * maps), and it is not sent from here: Film mode shows who asked for what, it
 * asks for nothing.
 */

async function readJson<T>(response: Response, what: string): Promise<T> {
  const body = (await response.json().catch(() => null)) as (T & { error?: unknown }) | null;
  if (!response.ok || body === null) {
    throw new Error(typeof body?.error === "string" ? body.error : `${what} answered ${response.status}.`);
  }
  return body;
}

export async function fetchFilmView(projectId: string, signal?: AbortSignal): Promise<FilmSoundtrackView> {
  return readJson<FilmSoundtrackView>(
    await fetch(`/api/projects/${encodeURIComponent(projectId)}/film/soundtrack?kind=sync`, { method: "GET", cache: "no-store", signal }),
    "The film",
  );
}

export async function fetchFilmShotOnsets(projectId: string, shotId: string, signal?: AbortSignal): Promise<FilmShotOnsets> {
  return readJson<FilmShotOnsets>(
    await fetch(`/api/projects/${encodeURIComponent(projectId)}/film/soundtrack?kind=onsets&shot=${encodeURIComponent(shotId)}`, { method: "GET", cache: "no-store", signal }),
    "The shot's onsets",
  );
}

/** A clip's spectrogram (an <img> reads it with GET). */
export function filmClipSpectrogramUrl(projectId: string, shotId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/film/soundtrack?kind=spectrogram&shot=${encodeURIComponent(shotId)}`;
}

export function filmSongSpectrogramUrl(projectId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/film/soundtrack?kind=spectrogram&of=song`;
}

/** A clip's own AAC track, stream-copied out of the clip, for the audio engine to decode. "404" when it has none. */
export async function fetchFilmTrackBytes(projectId: string, shotId: string): Promise<ArrayBuffer> {
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/film/soundtrack?kind=track&shot=${encodeURIComponent(shotId)}`, { method: "GET" });
  if (!response.ok) throw new Error(String(response.status));
  return response.arrayBuffer();
}

/** The song's own file, through the traversal-checked view route. */
export async function fetchFilmSongBytes(ref: { readonly filename: string; readonly subfolder: string; readonly type: string }): Promise<ArrayBuffer> {
  const params = new URLSearchParams({ filename: ref.filename, subfolder: ref.subfolder, type: ref.type });
  const response = await fetch(`/api/comfy/view?${params.toString()}`, { method: "GET" });
  if (!response.ok) throw new Error(String(response.status));
  return response.arrayBuffer();
}

export interface FilmChoice {
  readonly id: string;
  readonly name: string;
  readonly clips: number;
  readonly shots: number;
  readonly exported: boolean;
  readonly song: boolean;
  readonly updatedAt: string;
}

/** Projects with at least one rendered clip, newest first: the films Film mode can open. */
export async function fetchFilmChoices(signal?: AbortSignal): Promise<FilmChoice[]> {
  const body = await readJson<{ projects: { id: string; name: string; updatedAt?: string; song?: unknown; finalCut?: unknown; shots?: { clip?: unknown }[] }[] }>(
    await fetch("/api/projects", { method: "GET", cache: "no-store", signal }),
    "The projects",
  );
  return body.projects
    .map((project) => ({
      id: project.id,
      name: project.name,
      clips: (project.shots ?? []).filter((shot) => Boolean(shot.clip)).length,
      shots: (project.shots ?? []).length,
      exported: Boolean(project.finalCut),
      song: Boolean(project.song),
      updatedAt: project.updatedAt ?? "",
    }))
    .filter((choice) => choice.clips > 0)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

/* ------------------------------------------------ the Arrival Map (GETs) -- */

export async function fetchFilmArrival(projectId: string, signal?: AbortSignal): Promise<FilmArrivalFilmView> {
  return readJson<FilmArrivalFilmView>(
    await fetch(`/api/projects/${encodeURIComponent(projectId)}/film/arrival`, { method: "GET", cache: "no-store", signal }),
    "The set pieces",
  );
}

export async function fetchFilmArrivalShot(projectId: string, shotId: string, signal?: AbortSignal): Promise<FilmArrivalShotView> {
  return readJson<FilmArrivalShotView>(
    await fetch(`/api/projects/${encodeURIComponent(projectId)}/film/arrival?shot=${encodeURIComponent(shotId)}`, { method: "GET", cache: "no-store", signal }),
    "The set piece",
  );
}

export interface FilmArrivalSamples {
  readonly samples: Uint16Array;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly sha256: string;
}

/** A map's exact samples (uint16 little-endian from the route, which read the 16-bit PNG its receipt names). */
export async function fetchFilmArrivalMap(projectId: string, shotId: string, kind: "ends" | "stills", tile: boolean, signal?: AbortSignal): Promise<FilmArrivalSamples> {
  const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/film/arrival?shot=${encodeURIComponent(shotId)}&map=${kind}${tile ? "&tile=1" : ""}`, { method: "GET", signal });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
    throw new Error(typeof body?.error === "string" ? body.error : `The map answered ${response.status}.`);
  }
  const width = Number(response.headers.get("x-arrival-width"));
  const height = Number(response.headers.get("x-arrival-height"));
  const bytes = new Uint8Array(await response.arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const samples = new Uint16Array(bytes.byteLength / 2);
  for (let index = 0; index < samples.length; index += 1) samples[index] = view.getUint16(index * 2, true);
  if (!(width > 0) || !(height > 0) || samples.length !== width * height) throw new Error("The map's size does not match its samples.");
  return { samples, width, height, frames: Number(response.headers.get("x-arrival-frames")) || 0, sha256: response.headers.get("x-arrival-sha256") ?? "" };
}

/** |landing - opening| at 480 lines as an 8-bit PNG (an <img> reads it with GET). */
export function filmArrivalEditUrl(projectId: string, shotId: string): string {
  return `/api/projects/${encodeURIComponent(projectId)}/film/arrival?shot=${encodeURIComponent(shotId)}&map=edit`;
}

/* ------------------------------------------------------ the Thread (GET) -- */

/** One shot followed backwards by hash, from the frame at film second `t` (row 5). */
export async function fetchFilmThread(projectId: string, shotId: string, t: number | null, signal?: AbortSignal): Promise<FilmThreadView> {
  return readJson<FilmThreadView>(
    await fetch(`/api/projects/${encodeURIComponent(projectId)}/film/thread?shot=${encodeURIComponent(shotId)}&t=${t === null ? "" : t.toFixed(3)}`, { method: "GET", cache: "no-store", signal }),
    "The thread",
  );
}

/* ------------------------------------------------------ the Unmade (GET) -- */

/** Everything the Director wrote for this film and did not make, rooted on what it made (row 4). The reasoning's words are not in it. */
export async function fetchFilmUnmade(projectId: string, signal?: AbortSignal): Promise<UnmadeView> {
  return readJson<UnmadeView>(
    await fetch(`/api/projects/${encodeURIComponent(projectId)}/film/unmade`, { method: "GET", cache: "no-store", signal }),
    "The unmade",
  );
}

export interface FilmUnmadeCallWords {
  readonly callId: string;
  readonly passId: string;
  readonly pass: string;
  readonly callIndex: number;
  readonly part: "reasoning" | "answer";
  readonly text: string | null;
  readonly chars: number;
  readonly bytes: number;
  readonly tokens: number | null;
}

/** One call's recorded reasoning or answer, read only when a person expands it. */
export async function fetchFilmUnmadeCall(projectId: string, callId: string, part: "reasoning" | "answer", signal?: AbortSignal): Promise<FilmUnmadeCallWords> {
  return readJson<FilmUnmadeCallWords>(
    await fetch(`/api/projects/${encodeURIComponent(projectId)}/film/unmade?call=${encodeURIComponent(callId)}&part=${part}`, { method: "GET", cache: "no-store", signal }),
    "The call's words",
  );
}
