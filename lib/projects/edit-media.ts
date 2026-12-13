/**
 * THE EDIT SURFACE'S DERIVED MEDIA (P6, spec §4.7): what the server makes from a frozen source's exact bytes so the
 * timeline and the monitor stay quick, and the shapes both sides agree on. Pure and client-safe; the making is in
 * `edit-media-server.ts`.
 *
 *  - PEAKS: the loudest sample in every hundredth of a second of the source's own sound, all channels, as 0–255.
 *  - SPRITE: a grid of small pictures of chosen native frames, for filmstrips and skimming.
 *  - PROXY: the picture alone, re-encoded small with a keyframe every second and no reordered frames, one proxy frame per
 *    native frame at the same times, so the monitor can seek and decode around the playhead cheaply. Never the master.
 *
 * Derived media is a view, like a thumbnail: never a record, never in a receipt, cached by the source's SHA-256.
 */

export type EditMediaKind = "peaks" | "sprite" | "proxy";
export const EDIT_MEDIA_KINDS: readonly EditMediaKind[] = ["peaks", "sprite", "proxy"];
/** Bumped when a recipe changes, so a cached file made by an older recipe is never served for the new one. */
export const EDIT_MEDIA_VERSION = "m1";

/**
 * The URL the editor reads a source's derived media from. The server answers for a source this project's cut froze; and,
 * for peaks only, for a take of `shotId` no cut has frozen yet, when the digest is the one its clip Run recorded.
 */
export function editMediaUrl(projectId: string, sha256: string, kind: EditMediaKind, shotId?: string | null): string {
  return `/api/projects/${encodeURIComponent(projectId)}/edit-sequence/media?sha256=${sha256}&kind=${kind}${shotId ? `&shotId=${encodeURIComponent(shotId)}` : ""}`;
}

// ── peaks ────────────────────────────────────────────────────────────────────

export const EDIT_PEAKS_PER_SECOND = 100;
export interface EditPeaks {
  readonly version: string;
  readonly sha256: string;
  /** The decoded sample rate the bins were counted in. */
  readonly sampleRate: number;
  readonly samples: number;
  readonly perSecond: number;
  /** Base64 of one byte per bin: round(255 × the largest |sample| of any channel in it), clipped at full scale. */
  readonly peaks: string;
}
/** Bin b holds samples [floor(b·rate/perSecond), floor((b+1)·rate/perSecond)). */
export function editPeakBinStart(bin: number, sampleRate: number, perSecond = EDIT_PEAKS_PER_SECOND): number {
  return Math.floor((bin * sampleRate) / perSecond);
}
export function editPeakBinCount(samples: number, sampleRate: number, perSecond = EDIT_PEAKS_PER_SECOND): number {
  return samples <= 0 ? 0 : Math.ceil((samples * perSecond) / sampleRate);
}
export function editPeakByte(magnitude: number): number {
  return Math.max(0, Math.min(255, Math.round(Math.min(1, Math.abs(magnitude)) * 255)));
}
export function decodeEditPeaks(peaks: Pick<EditPeaks, "peaks">): Uint8Array {
  if (typeof atob === "function") return Uint8Array.from(atob(peaks.peaks), char => char.charCodeAt(0));
  return new Uint8Array(Buffer.from(peaks.peaks, "base64"));
}
/** The loudest bin between two source times, 0–1: what one column of a drawn waveform shows. */
export function editPeakBetween(bins: Uint8Array, fromSeconds: number, toSeconds: number, perSecond = EDIT_PEAKS_PER_SECOND): number {
  const first = Math.max(0, Math.floor(fromSeconds * perSecond)), last = Math.min(bins.length, Math.max(first + 1, Math.ceil(toSeconds * perSecond)));
  let peak = 0;
  for (let bin = first; bin < last; bin++) peak = Math.max(peak, bins[bin]);
  return peak / 255;
}

// ── sprite ───────────────────────────────────────────────────────────────────

export const EDIT_SPRITE_MAX_CELLS = 64;
export const EDIT_SPRITE_COLUMNS = 8;
export const EDIT_SPRITE_CELL = Object.freeze({ width: 160, height: 90 });
export interface EditSpriteLayout {
  /** Every `step`-th native frame has a cell, from frame 0. */
  readonly step: number;
  readonly cells: number;
  readonly columns: number;
  readonly rows: number;
  readonly cellWidth: number;
  readonly cellHeight: number;
}
export function editSpriteLayout(frameCount: number): EditSpriteLayout {
  const count = Math.max(1, Math.floor(frameCount)), step = Math.max(1, Math.ceil(count / EDIT_SPRITE_MAX_CELLS)), cells = Math.ceil(count / step);
  return { step, cells, columns: Math.min(EDIT_SPRITE_COLUMNS, cells), rows: Math.ceil(cells / EDIT_SPRITE_COLUMNS), cellWidth: EDIT_SPRITE_CELL.width, cellHeight: EDIT_SPRITE_CELL.height };
}
/** The native frames the sprite holds, in cell order. */
export function editSpriteFrames(layout: EditSpriteLayout): number[] {
  return Array.from({ length: layout.cells }, (_, cell) => cell * layout.step);
}
/** The cell that shows a native frame: the nearest held frame at or before it. */
export function editSpriteCell(layout: EditSpriteLayout, nativeFrame: number): { readonly cell: number; readonly frame: number; readonly x: number; readonly y: number } {
  const cell = Math.max(0, Math.min(layout.cells - 1, Math.floor(Math.max(0, nativeFrame) / layout.step)));
  return { cell, frame: cell * layout.step, x: (cell % layout.columns) * layout.cellWidth, y: Math.floor(cell / layout.columns) * layout.cellHeight };
}

// ── the trim loop ─────────────────────────────────────────────────────────────

/** The trim monitor's loop (spec §4.2): one second either side of the edit, round and round. */
export const EDIT_TRIM_LOOP_SECONDS = 1;
/**
 * Where each side of the two-up is at a moment of the loop's two-second cycle (phase −1 s to +1 s, the edit at 0): the
 * left side runs up to its frame and holds it; the right side waits on its frame, then runs on from it. A native frame of
 * that side's source, never before its first or past its last, and whether it is moving.
 */
export function editTrimLoopFrame(side: "left" | "right", at: { readonly frame: number; readonly source: { readonly fpsNumerator: number; readonly fpsDenominator: number; readonly frameCount: number } }, phaseSeconds: number): { frame: number; playing: boolean } {
  const rate = at.source.fpsNumerator / at.source.fpsDenominator, reach = Math.round(rate * EDIT_TRIM_LOOP_SECONDS);
  if (side === "left") return phaseSeconds < 0 ? { frame: Math.max(0, at.frame + Math.floor(phaseSeconds * rate)), playing: true } : { frame: at.frame, playing: false };
  return phaseSeconds < 0 ? { frame: at.frame, playing: false } : { frame: Math.min(at.source.frameCount - 1, at.frame + Math.min(reach, Math.floor(phaseSeconds * rate))), playing: true };
}

// ── proxy ────────────────────────────────────────────────────────────────────

export const EDIT_PROXY_HEIGHT = 540;
export interface EditProxySample { readonly offset: number; readonly size: number; readonly key: boolean }
export interface EditProxyTrack {
  /** WebCodecs codec string, e.g. avc1.4d401f. */
  readonly codec: string;
  /** The avcC record, the decoder's description. */
  readonly description: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly timescale: number;
  /** One per native frame, in decode order (the proxy has no reordered frames, so it is also presentation order). */
  readonly samples: readonly EditProxySample[];
}

/**
 * READ A PROXY'S ONE PICTURE TRACK from the MP4 bytes the server made: its codec, its avcC, and where every frame's bytes
 * are. Just enough ISO BMFF for the files `edit-media-server.ts` writes (one H.264 track, `moov` first); anything else is
 * refused with null and the monitor falls back to the browser's own decoder.
 */
export function readEditProxy(bytes: Uint8Array): EditProxyTrack | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const text = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  function boxes(start: number, end: number): { type: string; start: number; end: number; body: number }[] {
    const out: { type: string; start: number; end: number; body: number }[] = [];
    let at = start;
    while (at + 8 <= end) {
      let size = view.getUint32(at), body = at + 8;
      if (size === 1) { if (at + 16 > end) return out; size = Number(view.getBigUint64(at + 8)); body = at + 16; }
      else if (size === 0) size = end - at;
      if (size < 8 || at + size > end) return out;
      out.push({ type: text(at + 4), start: at, end: at + size, body });
      at += size;
    }
    return out;
  }
  const child = (parent: { body: number; end: number }, type: string) => boxes(parent.body, parent.end).find(box => box.type === type);
  try {
    const moov = boxes(0, bytes.byteLength).find(box => box.type === "moov");
    if (!moov) return null;
    for (const trak of boxes(moov.body, moov.end).filter(box => box.type === "trak")) {
      const mdia = child(trak, "mdia"), hdlr = mdia && child(mdia, "hdlr"), mdhd = mdia && child(mdia, "mdhd");
      if (!mdia || !hdlr || !mdhd || text(hdlr.body + 8) !== "vide") continue;
      const timescale = view.getUint8(mdhd.body) === 1 ? view.getUint32(mdhd.body + 20) : view.getUint32(mdhd.body + 12);
      const stbl = child(child(mdia, "minf") ?? { body: 0, end: 0 }, "stbl");
      if (!stbl) return null;
      const stsd = child(stbl, "stsd"), stsz = child(stbl, "stsz"), stsc = child(stbl, "stsc"), stco = child(stbl, "stco") ?? child(stbl, "co64"), stss = child(stbl, "stss");
      if (!stsd || !stsz || !stsc || !stco) return null;
      const entry = boxes(stsd.body + 8, stsd.end)[0];
      if (!entry || (entry.type !== "avc1" && entry.type !== "avc3")) return null;
      const width = view.getUint16(entry.body + 24), height = view.getUint16(entry.body + 26);
      const avcC = boxes(entry.body + 78, entry.end).find(box => box.type === "avcC");
      if (!avcC) return null;
      const description = bytes.slice(avcC.body, avcC.end);
      const codec = `avc1.${[1, 2, 3].map(at => description[at].toString(16).padStart(2, "0")).join("")}`;
      const uniform = view.getUint32(stsz.body + 4), count = view.getUint32(stsz.body + 8);
      const sizes = Array.from({ length: count }, (_, n) => uniform || view.getUint32(stsz.body + 12 + n * 4));
      const wide = stco.type === "co64", chunks = view.getUint32(stco.body + 4);
      const chunkOffset = (n: number) => wide ? Number(view.getBigUint64(stco.body + 8 + n * 8)) : view.getUint32(stco.body + 8 + n * 4);
      const runs = Array.from({ length: view.getUint32(stsc.body + 4) }, (_, n) => ({ first: view.getUint32(stsc.body + 8 + n * 12) - 1, per: view.getUint32(stsc.body + 12 + n * 12) }));
      const keys = stss ? new Set(Array.from({ length: view.getUint32(stss.body + 4) }, (_, n) => view.getUint32(stss.body + 8 + n * 4) - 1)) : null;
      const samples: EditProxySample[] = [];
      for (let chunk = 0, sample = 0; chunk < chunks && sample < count; chunk++) {
        const run = [...runs].reverse().find(row => row.first <= chunk);
        if (!run) return null;
        let offset = chunkOffset(chunk);
        for (let n = 0; n < run.per && sample < count; n++, sample++) {
          if (offset + sizes[sample] > bytes.byteLength) return null;
          samples.push({ offset, size: sizes[sample], key: keys ? keys.has(sample) : true });
          offset += sizes[sample];
        }
      }
      return samples.length === count && samples[0]?.key ? { codec, description, width, height, timescale, samples } : null;
    }
  } catch { return null; }
  return null;
}
/** The frames to decode to show native frame `frame`: from the keyframe at or before it, in order. */
export function editProxyDecodeRun(track: Pick<EditProxyTrack, "samples">, frame: number): { readonly from: number; readonly to: number } | null {
  if (frame < 0 || frame >= track.samples.length) return null;
  let from = frame;
  while (from > 0 && !track.samples[from].key) from--;
  return { from, to: frame };
}
