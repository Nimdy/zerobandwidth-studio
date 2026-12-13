/**
 * WHAT LIGHTRICKS' TRAINER DOES TO EACH PICTURE BEFORE IT LEARNS FROM IT (ltx-trainer 1.6.2, LTX-2 f0f2f860,
 * packages/ltx-trainer/src/ltx_trainer/preprocessing/media.py): `_get_resolution_bucket_for_item` assigns the item to
 * the bucket nearest its own shape (log aspect ratio, then the most frames, then the most pixels, among buckets no
 * longer than the item), and `_resize_and_crop` scales it until it covers that bucket and keeps the middle
 * (`reshape_mode: "center"`, the default). docs/dataset-preparation.md says the same in prose.
 *
 * So a bucket that is not the item's shape CROPS the item, and nothing says so. Run 1ff05283 (2026-11-13) trained
 * Bandwidth's 30 portrait stills (1152x1536 and 1216x1664) in one fixed landscape bucket, [960, 544, 1]: each was
 * scaled to 960 wide and only its middle 544 rows were kept (its cached latents are 17x30), so the 22 full-body
 * stills reached the trainer as headless torsos and the 8 close-ups lost their foreheads, under captions that still
 * said "full body". The LoRA learned a white dress; at strength 1 one of its two Judge seeds drew a man.
 *
 * The buckets are therefore FITTED TO THE SET: for each item, the sides (multiples of 32, the VAE's spatial factor)
 * whose ratio is nearest the item's, among those within 15% of 960x544's pixel count. 960x544 is the vendor's
 * documented example bucket, and about what ai-toolkit's resolution 723 gives a frame, so a fitted bucket costs the
 * tokens the fixed one did; only its shape follows the picture. The plan then assigns every item exactly as the
 * vendor will and refuses any item the crop would still take more than LTX_CROP_LIMIT of, or that would land in a
 * bucket of another frame count (a clip trained as a still).
 *
 * Pure: the compile, the Start's preflight and the trainer config all call it, and a page can draw from it.
 */
import type { TrainingManifestItem } from "@/lib/training/training-contract";

export const LTX_BUCKET_STEP = 32;
export const LTX_BUCKET_PIXELS = 960 * 544;
export const LTX_BUCKET_PIXEL_SLACK = 0.15;
/** The most of an item's scaled frame its bucket may crop away. Rounding the sides to 32 costs a few percent at most. */
export const LTX_CROP_LIMIT = 0.05;

/** The vendor's config order: [width, height, frames]. */
export type LtxBucket = readonly [number, number, number];

export interface LtxMediaSize {
  readonly position: number;
  readonly kind: "still" | "clip";
  readonly width: number | null;
  readonly height: number | null;
  /** A still is one frame; a clip, the frames ffprobe read (null when it read none). */
  readonly frames: number | null;
}

export interface LtxBucketItem {
  readonly position: number;
  readonly kind: "still" | "clip";
  readonly size: readonly [number, number];
  readonly bucket: LtxBucket;
  /** The size `_resize_and_crop` scales the item to before it crops. */
  readonly resize: readonly [number, number];
  /** Where the kept window starts in the scaled item: [left, top]. */
  readonly crop: readonly [number, number];
  /** The share of the scaled item the trainer sees, 0..1. */
  readonly kept: number;
}

export interface LtxBucketRefusal {
  readonly code: "training-size" | "training-crop";
  readonly message: string;
}

export interface LtxBucketPlan {
  readonly buckets: readonly LtxBucket[];
  readonly items: readonly LtxBucketItem[];
  readonly refusals: readonly LtxBucketRefusal[];
}

/** One item's size as the set recorded it: a clip with its frames, anything else a one-frame still. */
export function ltxMediaOf(item: TrainingManifestItem): LtxMediaSize {
  const clip = item.kind === "take-clip";
  const frames = clip ? (item.source as { frames?: number | null }).frames ?? null : 1;
  return Object.freeze({ position: item.position, kind: clip ? "clip" : "still", width: item.source.width, height: item.source.height, frames });
}

/** The bucket sides for one picture: ratio nearest its own within the pixel window, then the pixel count nearest 960x544's. */
export function ltxFitSides(width: number, height: number): readonly [number, number] {
  const ratio = Math.log(width / height);
  const low = LTX_BUCKET_PIXELS * (1 - LTX_BUCKET_PIXEL_SLACK);
  const high = LTX_BUCKET_PIXELS * (1 + LTX_BUCKET_PIXEL_SLACK);
  let best: readonly [number, number] | null = null;
  let bestRatio = Infinity;
  let bestArea = Infinity;
  for (let w = LTX_BUCKET_STEP; w * LTX_BUCKET_STEP <= high; w += LTX_BUCKET_STEP) {
    const exact = w * height / width;
    for (const h of new Set([Math.floor(exact / LTX_BUCKET_STEP) * LTX_BUCKET_STEP, Math.ceil(exact / LTX_BUCKET_STEP) * LTX_BUCKET_STEP])) {
      if (h < LTX_BUCKET_STEP || w * h < low || w * h > high) continue;
      const off = Math.abs(Math.log(w / h) - ratio);
      const area = Math.abs(w * h - LTX_BUCKET_PIXELS);
      if (off < bestRatio - 1e-12 || (Math.abs(off - bestRatio) <= 1e-12 && area < bestArea)) {
        best = Object.freeze([w, h] as const);
        bestRatio = off;
        bestArea = area;
      }
    }
  }
  if (!best) throw new Error(`No bucket within ${LTX_BUCKET_PIXEL_SLACK * 100}% of 960x544's pixels fits a ${width}x${height} picture.`);
  return best;
}

/** `_get_resolution_bucket_for_item`: the nearest bucket by log ratio, then more frames, then more pixels; the first wins a tie, as Python's min does. */
export function ltxNearestBucket(width: number, height: number, frames: number, buckets: readonly LtxBucket[]): LtxBucket | null {
  let best: LtxBucket | null = null;
  let key: readonly [number, number, number] | null = null;
  for (const bucket of buckets) {
    if (bucket[2] > frames) continue;
    const next = [Math.abs(Math.log(width / height) - Math.log(bucket[0] / bucket[1])), -bucket[2], -(bucket[0] * bucket[1])] as const;
    if (!key || next[0] < key[0] || (next[0] === key[0] && (next[1] < key[1] || (next[1] === key[1] && next[2] < key[2])))) {
      best = bucket;
      key = next;
    }
  }
  return best;
}

/** `_resize_and_crop`: scale to cover the bucket (Python's int() truncation), then the centre window. */
export function ltxCrop(width: number, height: number, bucket: LtxBucket): Pick<LtxBucketItem, "resize" | "crop" | "kept"> {
  const [bw, bh] = bucket;
  const resize = width / height > bw / bh
    ? [Math.trunc(width * bh / height), bh] as const
    : [bw, Math.trunc(height * bw / width)] as const;
  return Object.freeze({
    resize: Object.freeze(resize),
    crop: Object.freeze([Math.floor((resize[0] - bw) / 2), Math.floor((resize[1] - bh) / 2)] as const),
    kept: (bw * bh) / (resize[0] * resize[1]),
  });
}

/** Assign every item to the given buckets as the vendor will, and refuse what the crop would take too much of. */
export function ltxAssign(media: readonly LtxMediaSize[], buckets: readonly LtxBucket[], frames: { readonly still: number; readonly clip: number | null }): LtxBucketPlan {
  const items: LtxBucketItem[] = [];
  const refusals: LtxBucketRefusal[] = [];
  for (const item of media) {
    if (!item.width || !item.height) {
      refusals.push({ code: "training-size", message: `Item ${item.position} records no picture size, so Lightricks' trainer's bucket cannot be fitted to it. Remove it and add it again.` });
      continue;
    }
    const want = item.kind === "clip" ? frames.clip : frames.still;
    const bucket = ltxNearestBucket(item.width, item.height, item.frames ?? want ?? 1, buckets);
    if (!bucket) {
      refusals.push({ code: "training-size", message: `Item ${item.position} fits none of the run's buckets.` });
      continue;
    }
    const geometry = ltxCrop(item.width, item.height, bucket);
    items.push(Object.freeze({ position: item.position, kind: item.kind, size: Object.freeze([item.width, item.height] as const), bucket, ...geometry }));
    if (bucket[2] !== want) {
      refusals.push({ code: "training-crop", message: `Item ${item.position} would train in a ${bucket[2]}-frame bucket, not the ${want} its kind trains at.` });
    } else if (1 - geometry.kept > LTX_CROP_LIMIT) {
      refusals.push({ code: "training-crop", message: `Lightricks' trainer would crop away ${Math.round((1 - geometry.kept) * 100)}% of item ${item.position} (${item.width}x${item.height} into ${bucket[0]}x${bucket[1]}), so it would learn from part of the picture under a caption that describes all of it.` });
    }
  }
  return Object.freeze({ buckets: Object.freeze([...buckets]), items: Object.freeze(items), refusals: Object.freeze(refusals) });
}

/** The run's buckets, one per shape the set holds, in a fixed order, and every item's assignment and crop. */
export function ltxBucketPlan(media: readonly LtxMediaSize[], frames: { readonly still: number; readonly clip: number | null }): LtxBucketPlan {
  const seen = new Map<string, LtxBucket>();
  for (const item of media) {
    if (!item.width || !item.height) continue;
    const count = item.kind === "clip" ? frames.clip : frames.still;
    if (!count) continue;
    const [w, h] = ltxFitSides(item.width, item.height);
    seen.set(`${w}x${h}x${count}`, Object.freeze([w, h, count] as const));
  }
  const buckets = [...seen.values()].sort((a, b) => a[2] - b[2] || a[0] - b[0] || a[1] - b[1]);
  return ltxAssign(media, buckets, frames);
}
