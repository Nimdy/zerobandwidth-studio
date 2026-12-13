import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import type { ComfyRef } from "@/lib/projects/types";
import { readLabRun } from "@/lib/lab/lab-store";
import { labPixelFormatIsHighBitDepth, probeLabVideo, writeLabProxy } from "@/lib/lab/lab-media-server";
import { labMediaUrl } from "@/lib/lab/lab-view";
import { refusalText } from "@/lib/server/refusal-text";

/**
 * WHAT THE PAGE PLAYS FOR A LAB CLIP (2026-09-26).
 *
 * A Lab Run saved 10-bit (the quality ladder's R1b rung, `bitDepth` 10) is
 * H.264 High 10, which most browsers will not play inline, so the result
 * pane, Compare and a ladder's grid showed nothing where the owner was asked
 * to judge by eye. The page therefore plays `GET /api/lab/runs/[id]/playable`:
 * an 8-bit clip is played as it is, and a 10-bit one through the master
 * path's own 8-bit proxy (`writeLabProxy`: the same frames, x264 High 4:2:0
 * CRF 12), written once beside it on first view and reused after. The 10-bit
 * file stays the Run's output, its receipt's artifact and the download; the
 * proxy is a derived view of it, like a thumbnail, and is never a record.
 */

export interface LabPlayable {
  readonly ref: ComfyRef;
  /** True when this is the 8-bit proxy of a 10-bit output. */
  readonly proxied: boolean;
}

export interface LabPlayableDependencies {
  readRun: typeof readLabRun;
  probe: typeof probeLabVideo;
  proxy: typeof writeLabProxy;
}

const DEFAULTS: LabPlayableDependencies = { readRun: readLabRun, probe: probeLabVideo, proxy: writeLabProxy };

/** The proxy's name: beside the output, `<stem>.proxy.mp4`. */
export function labProxyRefFor(ref: ComfyRef): ComfyRef {
  const extension = path.extname(ref.filename);
  return { filename: `${path.basename(ref.filename, extension)}.proxy.mp4`, subfolder: ref.subfolder ?? "", type: ref.type ?? "output" };
}

/* By output path and digest: a file's bit depth never changes under the same bytes. */
const formats = new Map<string, string | null>();
/*
 * The proxies being written, by output path and digest, held on globalThis so a permanent delete in any
 * module instance of this process can wait for them (lib/lab/lab-delete-server.ts, like the poster gate).
 */
const WRITING_KEY = Symbol.for("zb.lab.playable.writing");
function writing(): Map<string, Promise<LabPlayable | null>> {
  const holder = globalThis as unknown as Record<symbol, Map<string, Promise<LabPlayable | null>> | undefined>;
  holder[WRITING_KEY] ??= new Map();
  return holder[WRITING_KEY]!;
}
/* Proxies this process has written or checked: played again without re-reading the clip, while the file is there. */
const ready = new Map<string, LabPlayable>();

function playableKey(ref: ComfyRef, sha256: string): string {
  return `${refToPath({ filename: ref.filename, subfolder: ref.subfolder ?? "", type: ref.type ?? "output" })}\0${sha256}`;
}

/**
 * Wait for the proxy of these bytes that is being written in this process, if one is. A permanent delete
 * waits for it after marking the take deleted and before it sweeps, so no proxy lands behind the sweep.
 */
export async function settleLabProxyWrites(ref: ComfyRef, sha256: string): Promise<void> {
  const pending = writing().get(playableKey(ref, sha256));
  if (pending) await pending.catch(() => undefined);
}

/** What to play for a finished Lab clip, or null when the Run has no finished clip. */
export async function labRunPlayable(runId: string, overrides: Partial<LabPlayableDependencies> = {}): Promise<LabPlayable | null> {
  const d = { ...DEFAULTS, ...overrides };
  const run = d.readRun(runId);
  if (!run || run.status !== "succeeded" || !run.output || run.output.mediaKind !== "video") return null;
  const ref: ComfyRef = { filename: run.output.ref.filename, subfolder: run.output.ref.subfolder ?? "", type: run.output.ref.type ?? "output" };
  const source = refToPath(ref);
  const sha256 = run.output.sha256;
  const key = playableKey(ref, sha256);
  let format = formats.get(key);
  if (format === undefined) {
    format = (await d.probe(source)).pixelFormat;
    formats.set(key, format);
  }
  if (!labPixelFormatIsHighBitDepth(format)) return { ref, proxied: false };
  const known = ready.get(key);
  if (known && await fs.access(refToPath(known.ref)).then(() => true, () => false)) return known;
  let pending = writing().get(key);
  if (!pending) {
    const proxyRef = labProxyRefFor(ref);
    pending = d.proxy({ source, output: refToPath(proxyRef) })
      .then(async (): Promise<LabPlayable | null> => {
        /*
         * The take is read again once its proxy is in place: one deleted permanently while ffmpeg ran (its
         * player was open in the Trash) gets no proxy left behind it, whoever swept first.
         */
        const latest = d.readRun(runId);
        if (!latest?.output || latest.output.sha256 !== sha256) {
          await fs.rm(refToPath(proxyRef), { force: true });
          return null;
        }
        const playable: LabPlayable = { ref: proxyRef, proxied: true };
        ready.set(key, playable);
        return playable;
      })
      .finally(() => writing().delete(key));
    writing().set(key, pending);
  }
  return pending;
}

/**
 * What `GET /api/lab/runs/[id]/playable` answers: a redirect the page's player
 * follows to the clip (or its 8-bit proxy), 404 when there is no finished clip,
 * 502 in ffmpeg's words when the proxy cannot be made.
 *
 * THE LOCATION IS RELATIVE ON PURPOSE (2026-09-26). The Cockpit is reached
 * through a tunnel: the viewer's 127.0.0.1:3001 is the Spark's 127.0.0.1:3000.
 * The first build redirected to `new URL(url, request.url)`, the server's own
 * origin, so every Lab clip pointed the viewer's browser at its OWN port 3000
 * and played black while the file itself was fine. A relative reference is
 * resolved by the browser against the page it is actually on.
 */
export async function labPlayableResponse(runId: string, overrides: Partial<LabPlayableDependencies> = {}): Promise<Response> {
  const deleted = (overrides.readRun ?? readLabRun)(runId);
  if (deleted?.purgedAt) return Response.json({ error: `That take was deleted permanently (${deleted.purgedAt}).` }, { status: 410 });
  try {
    const playable = await labRunPlayable(runId, overrides);
    if (!playable) return Response.json({ error: "That Lab Run has no finished clip to play." }, { status: 404 });
    return new Response(null, { status: 307, headers: { Location: labMediaUrl(playable.ref), "Cache-Control": "no-store" } });
  } catch (error) {
    /* A typed refusal keeps its words; an unexpected failure's text goes to the server log (P0 #18). */
    return Response.json({ error: refusalText(error, "The clip could not be made playable.", "Making a Lab take playable failed") }, { status: 502 });
  }
}
