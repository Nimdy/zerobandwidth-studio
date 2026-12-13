import { type NextRequest } from "next/server";
import sharp from "sharp";
import { ComfyError, fetchView } from "@/lib/comfy/client";
import { hasTraversal } from "@/lib/projects/validate";

export const dynamic = "force-dynamic";

/** The widths a thumbnail may be asked at: a small set, so a width is not a way to make the server resize at will. */
const VIEW_THUMBNAIL_WIDTHS = [320, 480, 640, 960, 1280] as const;

/*
 * CACHED, BUT CHECKED EVERY TIME (2026-09-15). This answered `no-store`, so a
 * page of twelve 1.7 MB key frames fetched all twelve again on every render,
 * through the Windows to WSL relay and the tunnel to the DGX Spark: the owner
 * watched them load for seconds. The browser may now keep a picture and asks
 * again with its ETag; an unchanged file answers 304 with no body, and a file
 * replaced under the same name has a new ETag, so it is never shown stale.
 */
const CACHE_CONTROL = "private, no-cache";

function etagMatches(ifNoneMatch: string | null, etag: string | null): boolean {
  if (!ifNoneMatch || !etag) return false;
  const bare = (tag: string) => tag.trim().replace(/^W\//, "");
  return ifNoneMatch.split(",").some((candidate) => candidate.trim() === "*" || bare(candidate) === bare(etag));
}

/** A thumbnail's ETag names its width and the original's ETag, so either changing makes it new. */
function thumbnailEtag(width: number, etag: string): string {
  return `"w${width}-${etag.replace(/^W\//, "").replace(/"/g, "")}"`;
}

/**
 * Proxy a rendered clip or picture out of ComfyUI's /view endpoint so the
 * browser can show it without ComfyUI ever being exposed directly.
 * Query: ?filename=&subfolder=&type=, and for a picture &w= (one of
 * VIEW_THUMBNAIL_WIDTHS) for a WebP thumbnail no wider than that.
 */
export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const filename = sp.get("filename");
  const subfolder = sp.get("subfolder") ?? "";
  const type = sp.get("type") ?? "output";
  if (!filename) {
    return new Response("filename is required", { status: 400 });
  }
  // Never proxy an escaping path to ComfyUI, and only allow its real io dirs.
  if (hasTraversal(filename) || hasTraversal(subfolder)) {
    return new Response("Invalid path.", { status: 400 });
  }
  if (!["output", "input", "temp"].includes(type)) {
    return new Response("Invalid type.", { status: 400 });
  }
  const widthParam = sp.get("w");
  const width = widthParam === null ? null : Number(widthParam);
  if (width !== null && !(VIEW_THUMBNAIL_WIDTHS as readonly number[]).includes(width)) {
    return new Response(`w must be one of ${VIEW_THUMBNAIL_WIDTHS.join(", ")}.`, { status: 400 });
  }

  try {
    const ifNoneMatch = request.headers.get("if-none-match");
    // Forward byte ranges so <video> can seek — ComfyUI answers 206 with
    // Content-Range, and swallowing that made big masters unseekable.
    const range = width === null ? request.headers.get("range") : null;
    const upstream = await fetchView({ filename, subfolder, type }, { range });

    if (upstream.status === 416) {
      return new Response("Requested range not satisfiable.", { status: 416 });
    }
    if (!upstream.ok || !upstream.body) {
      return new Response("Clip not found in ComfyUI output.", {
        status: upstream.status === 404 ? 404 : 502,
      });
    }

    const upstreamEtag = upstream.headers.get("ETag");
    const contentType = upstream.headers.get("Content-Type") ?? "application/octet-stream";
    const thumbnail = width !== null && contentType.startsWith("image/") && upstreamEtag !== null;
    const etag = thumbnail ? thumbnailEtag(width!, upstreamEtag!) : upstreamEtag;
    if (!range && etagMatches(ifNoneMatch, etag)) {
      await upstream.body.cancel();
      return new Response(null, { status: 304, headers: { ETag: etag!, "Cache-Control": CACHE_CONTROL } });
    }

    if (thumbnail) {
      const original = Buffer.from(await upstream.arrayBuffer());
      const small = await sharp(original).resize({ width: width!, withoutEnlargement: true }).webp({ quality: 82 }).toBuffer();
      return new Response(new Uint8Array(small), {
        status: 200,
        headers: { "Content-Type": "image/webp", "Content-Length": String(small.length), ETag: etag!, "Cache-Control": CACHE_CONTROL },
      });
    }

    const headers = new Headers();
    headers.set("Content-Type", contentType);
    for (const h of ["Content-Length", "Content-Range", "ETag", "Last-Modified"]) {
      const v = upstream.headers.get(h);
      if (v) headers.set(h, v);
    }
    headers.set("Accept-Ranges", upstream.headers.get("Accept-Ranges") ?? "bytes");
    headers.set("Cache-Control", CACHE_CONTROL);

    return new Response(upstream.body, { status: upstream.status, headers });
  } catch (error) {
    if (error instanceof ComfyError) return new Response(error.message, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Proxying a ComfyUI file failed", error);
    return new Response("Failed to load clip.", { status: 500 });
  }
}
