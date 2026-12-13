import type { ResearchImage } from "./research-scene-types";

const MAX_RESEARCH_IMAGE_BYTES = 16 * 1024 * 1024;
const assetPath = /^\/api\/forensics\/research-scenes\/lego-30k\/assets\/(train|validation|test)(?::|%3[aA])r_(0|[1-9]\d{0,2})\/(original|prediction|residual|depth|alpha|target|sheet)$/;

/** Closed browser image boundary matching the retained LEGO camera catalog.
 * Test the supplied path before any URL normalization can erase traversal. */
export function researchImageUrl(image: ResearchImage | undefined): string | null {
  if (!image || typeof image.url !== "string" || /[\\\u0000-\u0020]/.test(image.url) || typeof image.sha256 !== "string" || image.sha256.length !== 64 || !/^[a-f0-9]{64}$/.test(image.sha256)
    || !Number.isSafeInteger(image.byteLength) || image.byteLength <= 0 || image.byteLength > MAX_RESEARCH_IMAGE_BYTES) return null;
  const match = assetPath.exec(image.url);
  return match && match[0] === image.url && Number(match[2]) < (match[1] === "test" ? 200 : 100) ? image.url : null;
}
