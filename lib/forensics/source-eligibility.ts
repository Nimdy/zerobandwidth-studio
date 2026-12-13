/**
 * Bounded source facts read from the byte-verified head of an acquired original, used only to refuse a
 * request before any experiment or job exists. They never admit anything the native instrument would
 * refuse, and a header this module does not recognize establishes nothing: the instrument then decides.
 * Filenames and declared MIME types are never consulted.
 */
import { ForensicError } from "./contracts";
import { PIXEL_DOMAIN_LIMITS } from "./pixel-types";
import { C2PA_READER_FORMATS, NO_ANALYSIS_STARTED } from "./source-eligibility-types";

/** Enough for a JPEG whose SOF follows several full 64 KiB APPn segments. */
export const SOURCE_HEAD_BYTES = 1024 * 1024;

export type SourceSignature = "jpeg" | "png" | "webp" | "gif" | "bmp" | "tiff" | "mp4" | "quicktime" | "matroska" | "wav" | "flac" | "mp3" | "ogg" | "pdf";
const LABEL: Record<SourceSignature, string> = {
  jpeg: "a JPEG image", png: "a PNG image", webp: "a WebP image", gif: "a GIF image", bmp: "a BMP image", tiff: "a TIFF image",
  mp4: "an MP4 video", quicktime: "a QuickTime video", matroska: "a Matroska or WebM video", wav: "WAV audio", flac: "FLAC audio",
  mp3: "MP3 audio", ogg: "an Ogg stream", pdf: "a PDF document",
};

const ascii = (b: Uint8Array, at: number, text: string) => b.length >= at + text.length && [...text].every((c, i) => b[at + i] === c.charCodeAt(0));
const be16 = (b: Uint8Array, at: number) => b[at] << 8 | b[at + 1];
const le16 = (b: Uint8Array, at: number) => b[at] | b[at + 1] << 8;
const le24 = (b: Uint8Array, at: number) => b[at] | b[at + 1] << 8 | b[at + 2] << 16;
const be32 = (b: Uint8Array, at: number) => (b[at] << 24 >>> 0) + (b[at + 1] << 16 | b[at + 2] << 8 | b[at + 3]);
const le32 = (b: Uint8Array, at: number) => (b[at] | b[at + 1] << 8 | b[at + 2] << 16) + (b[at + 3] << 24 >>> 0);

/** The container signature at the start of the bytes, or null when it is not one of these. */
export function sourceSignature(b: Uint8Array): SourceSignature | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (ascii(b, 0, "\x89PNG\r\n\x1a\n")) return "png";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "webp";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return "wav";
  if (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) return "gif";
  if (ascii(b, 0, "II*\0") || ascii(b, 0, "MM\0*")) return "tiff";
  if (ascii(b, 4, "ftyp")) return ascii(b, 8, "qt  ") ? "quicktime" : "mp4";
  if (b.length >= 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return "matroska";
  if (ascii(b, 0, "fLaC")) return "flac";
  if (ascii(b, 0, "OggS")) return "ogg";
  if (ascii(b, 0, "%PDF-")) return "pdf";
  if (ascii(b, 0, "ID3")) return "mp3";
  if (ascii(b, 0, "BM") && b.length >= 18 && [12, 40, 52, 56, 108, 124].includes(le32(b, 14))) return "bmp";
  return null;
}

/** Mirrors the pinned forensics-server/c2pa_reader.py: the only signatures that reader opens. */
export function c2paReaderOpens(b: Uint8Array): boolean {
  const brand = b.length >= 12 ? String.fromCharCode(...b.subarray(8, 12)) : "";
  return sourceSignature(b) === "jpeg" || ascii(b, 0, "\x89PNG\r\n\x1a\n") || (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP"))
    || (ascii(b, 4, "ftyp") && ["isom", "iso2", "mp41", "mp42", "qt  ", "M4V "].includes(brand));
}

export interface StillImageDimensions { readonly format: "jpeg" | "png" | "gif" | "bmp" | "webp"; readonly width: number; readonly height: number }

function jpegDimensions(b: Uint8Array): { width: number; height: number } | null {
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) return null;
    let marker = b[at + 1];
    while (marker === 0xff && at + 2 < b.length) marker = b[++at + 1];
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { at += 2; continue; }
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = be16(b, at + 2);
    if (length < 2 || at + 2 + length > b.length) return null;
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return length >= 7 ? { height: be16(b, at + 5), width: be16(b, at + 7) } : null;
    at += 2 + length;
  }
  return null;
}

/** Stored dimensions from a recognized still-image header inside the bytes, or null. */
export function stillImageDimensions(b: Uint8Array): StillImageDimensions | null {
  const signature = sourceSignature(b);
  let found: Omit<StillImageDimensions, "format"> | null = null;
  if (signature === "jpeg") found = jpegDimensions(b);
  else if (signature === "png" && ascii(b, 12, "IHDR") && b.length >= 24) found = { width: be32(b, 16), height: be32(b, 20) };
  else if (signature === "gif" && b.length >= 10) found = { width: le16(b, 6), height: le16(b, 8) };
  else if (signature === "bmp") {
    const header = le32(b, 14);
    if (header === 12 && b.length >= 22) found = { width: le16(b, 18), height: le16(b, 20) };
    else if (header >= 40 && b.length >= 26) found = { width: Math.abs(le32(b, 18) | 0), height: Math.abs(le32(b, 22) | 0) };
  } else if (signature === "webp") {
    if (ascii(b, 12, "VP8 ") && b.length >= 30) found = { width: le16(b, 26) & 0x3fff, height: le16(b, 28) & 0x3fff };
    else if (ascii(b, 12, "VP8L") && b.length >= 25) found = { width: 1 + (((b[22] & 0x3f) << 8) | b[21]), height: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    else if (ascii(b, 12, "VP8X") && b.length >= 30) found = { width: 1 + le24(b, 24), height: 1 + le24(b, 27) };
  }
  return found && found.width > 0 && found.height > 0 ? { format: signature as StillImageDimensions["format"], ...found } : null;
}

const HEIF_BRANDS = ["heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs", "mif1", "msf1", "avif", "avis"];
const brandAt = (b: Uint8Array, at: number) => b.length >= at + 4 ? String.fromCharCode(...b.subarray(at, at + 4)) : "";
/** An ISO-BMFF file whose major or an early compatible brand is HEIF/AVIF (photo_normalization.py HEIF_BRANDS). */
export function isHeif(b: Uint8Array): boolean {
  if (!ascii(b, 4, "ftyp")) return false;
  if (HEIF_BRANDS.includes(brandAt(b, 8))) return true;
  for (let at = 16; at < Math.min(b.length, 64); at += 4) if (HEIF_BRANDS.includes(brandAt(b, at))) return true;
  return false;
}
const describe = (b: Uint8Array) => { const s = sourceSignature(b); return s ? LABEL[s] : "in a format these checks do not recognize"; };
const grouped = (n: number) => n.toLocaleString("en-US");

/**
 * The refusal for a direct-evidence request, from the verified head and the original's byte length,
 * or null when nothing here establishes ineligibility. The incompatibility of a non-JPEG is reported
 * ahead of the JPEG byte bound, which still refuses an oversized actual JPEG.
 */
export function sourceEligibilityRefusal(analyzerId: string, head: Uint8Array, byteLength: number, maxInputBytes: number): ForensicError | null {
  if (analyzerId === "jpeg-structure" && byteLength > maxInputBytes && sourceSignature(head) !== "jpeg") {
    return new ForensicError(`JPEG Structure requires JPEG-encoded evidence. This source is ${describe(head)}, not JPEG: it does not begin with the JPEG start-of-image marker. ${NO_ANALYSIS_STARTED}`, 415, "source-not-jpeg");
  }
  if (byteLength > maxInputBytes) return new ForensicError("Evidence exceeds the analyzer's qualified byte bound.", 413);
  if (analyzerId === "c2pa" && !c2paReaderOpens(head)) {
    const kind = sourceSignature(head) === "mp4" ? `an MP4-family file whose brand "${String.fromCharCode(...head.subarray(8, 12))}" the reader does not list` : describe(head);
    return new ForensicError(`The installed Content Credentials (C2PA) reader cannot open this file format: it reads ${C2PA_READER_FORMATS}, and this source is ${kind}. This is a reader limitation: it does not mean the file has no Content Credentials, or invalid ones. ${NO_ANALYSIS_STARTED}`, 415, "c2pa-format-unsupported");
  }
  if (analyzerId === "photo-normalization") {
    // Mirrors forensics-server/photo_normalization.py source_format: JPEG or PNG only; HEIF brands get the capture instruction.
    const signature = sourceSignature(head);
    if (signature !== "jpeg" && signature !== "png") {
      if (isHeif(head)) return new ForensicError(`HEIC/HEIF photographs are not decoded: the pinned FFmpeg 6.1.1 cannot assemble HEIF grid images, so its output would not be the photograph. Capture or export the photograph as JPEG (on iPhone: Settings > Camera > Formats > Most Compatible) and acquire that file. ${NO_ANALYSIS_STARTED}`, 415, "photo-format-heic");
      return new ForensicError(`Photo normalization accepts JPEG or PNG stills only; this source is ${describe(head)}. Acquire the photograph as JPEG. ${NO_ANALYSIS_STARTED}`, 415, "photo-format");
    }
  }
  if (analyzerId === "pixel-domain") {
    const d = stillImageDimensions(head), L = PIXEL_DOMAIN_LIMITS;
    if (d && (d.width * d.height > L.maxPixels || d.width > L.maxDimension || d.height > L.maxDimension)) {
      return new ForensicError(`Image exceeds the Pixel Structure instrument's supported pixel limit (${d.width} × ${d.height} = ${grouped(d.width * d.height)} pixels; the limit is ${grouped(L.maxPixels)} pixels and ${grouped(L.maxDimension)} per side). This is the frozen bound of the Pixel Structure v1 method, not a defect in the image: no part of the image was measured, and no tile, resized copy or display image is measured in its place. JPEG Structure, Metadata and Container inspection still apply. ${NO_ANALYSIS_STARTED}`, 413, "pixel-limit");
    }
    if (d && (d.width < L.minDimension || d.height < L.minDimension)) {
      return new ForensicError(`Image is smaller than the Pixel Structure instrument's minimum of ${L.minDimension} pixels per side (${d.width} × ${d.height}). ${NO_ANALYSIS_STARTED}`, 422, "pixel-minimum");
    }
  }
  return null;
}
