/**
 * What a character reference image must BE, as pure arithmetic.
 *
 * Split out of `character-source-quality.ts` so the browser can read it. That
 * module is `server-only` because it decodes bytes with sharp, and the fence was
 * doing its job -- but it also meant the UI could not state the requirement it
 * was about to enforce. A producer found out an image was wrong by uploading it
 * and being refused, and the two descriptions of "wrong" lived in different
 * files with nothing keeping them equal.
 *
 * `lib/projects/storyboard.ts` set the precedent: "Client-safe + pure so it can
 * be unit-reasoned and reused on both sides."
 *
 * Nothing here touches the filesystem, sharp, or a Node built-in. Keep it that
 * way, or the fence comes back and the UI goes silent again.
 */

/** Every Kontext bucket is ~1.05 MP; this is that, rounded down a little. */
export const CHARACTER_SOURCE_PREFERRED_PIXELS = 1_000_000;

/**
 * Below this an upload is refused. Half the bucket means every linear dimension
 * is upscaled ~1.4x or more, which visibly softens a face.
 */
export const CHARACTER_SOURCE_MIN_PIXELS = 500_000;

/** Below this on either edge the image cannot fill any bucket without stretching. */
export const CHARACTER_SOURCE_MIN_EDGE = 640;

/**
 * The resolutions FLUX.1 Kontext was trained at: Black Forest Labs' own
 * `PREFERED_KONTEXT_RESOLUTIONS` (sic), published in its Apache-2.0 reference
 * code, black-forest-labs/flux `src/flux/util.py` at
 * 802fb4713906133fcbd0d8dc5351620ca4773036 (Copyright Black Forest Labs;
 * THIRD_PARTY_NOTICES.md). ComfyUI's `comfy_extras/nodes_flux.py` carries the
 * same 17 pairs as `PREFERRED_KONTEXT_RESOLUTIONS` (read 2026-08-27, when this
 * table was first written); the provenance was corrected to the Apache-2.0
 * original on 2026-12-06, the values unchanged.
 *
 * Restated rather than imported because the ComfyUI checkout is not a dependency
 * of this app -- the two are filesystem-coupled, not linked. If a ComfyUI
 * upgrade changes its list, this copy goes stale silently, so it is asserted
 * against the live file by `tests/character-source-quality.test.mjs` when that
 * checkout is present.
 */
export const KONTEXT_BUCKETS: readonly (readonly [number, number])[] = Object.freeze([
  [672, 1568], [688, 1504], [720, 1456], [752, 1392], [800, 1328], [832, 1248],
  [880, 1184], [944, 1104], [1024, 1024], [1104, 944], [1184, 880], [1248, 832],
  [1328, 800], [1392, 752], [1456, 720], [1504, 688], [1568, 672],
] as const);

/**
 * Warn above this much lost to the centre crop. Two percent of area is roughly
 * 30px off a 1568-tall portrait -- small, but on a headshot the edges are
 * hairline and chin, and framing is the confound that has misread six times on
 * this project. Below it the loss is rounding.
 */
export const CHARACTER_SOURCE_MAX_CROP_LOSS = 0.02;

export interface KontextFit {
  /** The bucket this image will actually be resampled to. */
  readonly width: number;
  readonly height: number;
  /** Pixels the centre crop removes from each axis, in the SOURCE's scale. */
  readonly lostWidth: number;
  readonly lostHeight: number;
  /** Fraction of the source area the crop discards. */
  readonly cropLoss: number;
}

/**
 * Which bucket an image lands in, and what reaching it costs.
 *
 * THE BUCKET IS CHOSEN BY ASPECT ALONE. `FluxKontextImageScale` does
 * `min((abs(aspect_ratio - w / h), w, h) for w, h in PREFERRED_KONTEXT_RESOLUTIONS)`
 * and then `common_upscale(..., "lanczos", "center")`. Resolution never enters
 * the choice, and every bucket is ~1.05 MP, so an image is resampled to about a
 * megapixel whether it arrived at 0.6 MP or 2 MP.
 *
 * That makes ASPECT the lever, not size, and it is the half this module
 * described from the day it was written without ever checking: the comment at
 * the top said "snaps the input to the nearest-aspect entry" while the code
 * looked only at pixels and edges.
 *
 * The crop arithmetic mirrors `comfy/utils.py:common_upscale` exactly -- it
 * narrows SYMMETRICALLY by a rounded half-difference and then resamples -- so
 * the number reported here is the number that happens, not an estimate of it.
 */
export function kontextFit(width: number, height: number): KontextFit {
  const aspect = width / height;
  let best = KONTEXT_BUCKETS[0];
  let bestDelta = Infinity;
  for (const bucket of KONTEXT_BUCKETS) {
    const delta = Math.abs(aspect - bucket[0] / bucket[1]);
    if (delta < bestDelta) {
      bestDelta = delta;
      best = bucket;
    }
  }
  const targetAspect = best[0] / best[1];
  let lostWidth = 0;
  let lostHeight = 0;
  if (aspect > targetAspect) {
    lostWidth = 2 * Math.round((width - width * (targetAspect / aspect)) / 2);
  } else if (aspect < targetAspect) {
    lostHeight = 2 * Math.round((height - height * (aspect / targetAspect)) / 2);
  }
  const kept = (width - lostWidth) * (height - lostHeight);
  return {
    width: best[0],
    height: best[1],
    lostWidth,
    lostHeight,
    cropLoss: 1 - kept / (width * height),
  };
}

/**
 * The requirement in one sentence, for a producer about to choose a file.
 *
 * ONE STRING, used by the upload control's hint AND by the refusal message, so
 * the thing the UI promises and the thing the server enforces cannot drift. They
 * were separate before and the UI simply said nothing.
 *
 * ONE TEMPLATE, NOT TWO JOINED BY `+` (2026-09-27). Written as
 * `${(…).toFixed(1)} MP ` + `with no edge…`, the production minifier (Next's
 * SWC, compress on) folded the pair to "at least 0.5with no edge under 640px":
 * the Canvas page served that, while the source, and the test reading the
 * source, said "0.5 MP with". One template folds correctly;
 * tests/character-source-requirement-minified.test.mjs minifies this module as
 * the build does and reads the string that ships.
 */
export const CHARACTER_SOURCE_REQUIREMENT =
  `PNG, JPEG or WebP · at least ${(CHARACTER_SOURCE_MIN_PIXELS / 1_000_000).toFixed(1)} MP with no edge under ${CHARACTER_SOURCE_MIN_EDGE}px · about 1 MP is what the model actually sees`;

/**
 * The shapes to aim for, in the two orientations a reference is ever shot in.
 *
 * These are Kontext buckets, so an image at one of them (or any whole multiple)
 * is resampled with NOTHING cropped away. Bigger is not better -- every bucket
 * is ~1.05 MP, so a 4 MP upload is resampled down to the same place a 1 MP one
 * is. What is better is more of the frame being the subject.
 */
export const CHARACTER_SOURCE_SUGGESTED_SHAPES = Object.freeze([
  { label: "head and shoulders", width: 880, height: 1184 },
  { label: "full body", width: 720, height: 1456 },
] as const);

export interface CharacterSourceQuality {
  readonly width: number;
  readonly height: number;
  readonly pixels: number;
  /** The bucket this image will be resampled to, and what the crop costs. */
  readonly fit: KontextFit | null;
  /** Set when the upload must be refused. */
  readonly blocker: string | null;
  /** Set when it is accepted but will be upscaled. Never blocks. */
  readonly advisory: string | null;
}

function megapixels(pixels: number): string {
  return `${(pixels / 1_000_000).toFixed(2)} MP`;
}

/**
 * Judge dimensions. The whole rule set, over two numbers.
 *
 * Pure and client-safe on purpose: the browser pre-checks a file before spending
 * an upload on it, and the server re-checks the DECODED bytes because the client
 * is not the guard. Both call this, so the sentence a producer reads before
 * uploading and the sentence that refuses them are the same sentence -- they
 * cannot drift, because there is only one.
 */
export function judgeCharacterSourceDimensions(
  width: number,
  height: number,
): CharacterSourceQuality {
  const pixels = width * height;
  if (!width || !height) {
    return {
      width,
      height,
      pixels,
      fit: null,
      blocker: "That image reports no dimensions. Re-export it and try again.",
      advisory: null,
    };
  }
  const fit = kontextFit(width, height);
  const shortEdge = Math.min(width, height);
  if (pixels < CHARACTER_SOURCE_MIN_PIXELS || shortEdge < CHARACTER_SOURCE_MIN_EDGE) {
    return {
      width,
      height,
      pixels,
      fit,
      /*
       * The message names what was given, what is needed and what it costs --
       * the shape `assertLtxReferenceStartFrameShape` established. A producer
       * who is told only "too small" re-uploads the same file scaled up in an
       * editor, which is the one fix that cannot work.
       */
      blocker:
        `This image is ${width}x${height} (${megapixels(pixels)}), and a character source needs at least `
        + `${megapixels(CHARACTER_SOURCE_MIN_PIXELS)} with no edge under ${CHARACTER_SOURCE_MIN_EDGE}px. `
        + "Every render conditions on these exact pixels, so a soft source makes every keyframe and clip "
        + "of this character soft. Upload a larger original rather than scaling this one up -- enlarging "
        + "it adds no detail for the model to use.",
      advisory: null,
    };
  }

  /*
   * TWO findings, composed into one message, because they are independent and a
   * producer can hit either or both. Resolution is about invention; aspect is
   * about a crop. Reporting only the first would have passed the 1.98 MP upload
   * that loses 90px off its height.
   */
  const notes: string[] = [];
  if (pixels < CHARACTER_SOURCE_PREFERRED_PIXELS) {
    notes.push(
      `This image is ${width}x${height} (${megapixels(pixels)}). The reference lane renders at about `
      + `${megapixels(CHARACTER_SOURCE_PREFERRED_PIXELS)}, so it will be enlarged first and the added `
      + "detail is invented. It will work; a larger original measurably holds this character's face better.",
    );
  }
  if (fit.cropLoss > CHARACTER_SOURCE_MAX_CROP_LOSS) {
    /*
     * Name the EDGE, not just the percentage. "5.7% cropped" is a statistic;
     * "90px off the height, 45 from the top and 45 from the bottom" is something
     * a producer can look at their own headshot and act on -- and on a headshot
     * those edges are hairline and chin.
     */
    const axis = fit.lostHeight > 0
      ? `${fit.lostHeight}px off the height (${fit.lostHeight / 2}px from the top and ${fit.lostHeight / 2}px from the bottom)`
      : `${fit.lostWidth}px off the width (${fit.lostWidth / 2}px from each side)`;
    notes.push(
      `This image is ${width}x${height}, and the reference lane picks its working shape by ASPECT alone: `
      + `it will be centre-cropped to ${fit.width}x${fit.height}'s proportions, losing ${axis}, `
      + `about ${(fit.cropLoss * 100).toFixed(1)}% of the frame. Size is not the fix — every one of those `
      + `shapes is about ${megapixels(1_048_576)} whatever you upload. Export or crop at `
      + `${fit.width}x${fit.height}, or any whole multiple of it, and nothing is thrown away.`,
    );
  }

  return {
    width,
    height,
    pixels,
    fit,
    blocker: null,
    advisory: notes.length > 0 ? notes.join(" ") : null,
  };
}
