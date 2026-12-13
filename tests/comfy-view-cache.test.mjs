/**
 * PICTURES LOAD ONCE (2026-09-15). The view proxy answered `no-store`, so the
 * Look stage fetched twelve 1.7 MB key frames again on every render through the
 * relay and the tunnel to the DGX Spark. It now lets the browser keep a file
 * and revalidate it by ETag, and serves a WebP thumbnail at a fixed set of
 * widths for the cards.
 */
import { register } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";

register(`data:text/javascript,${encodeURIComponent('export function resolve(specifier, context, nextResolve) { return nextResolve(specifier === "next/server" ? "next/server.js" : specifier, context); }')}`, import.meta.url);

const { NextRequest } = await import("next/server.js");
const route = await import("../app/api/comfy/view/route.ts");

const png = await sharp({ create: { width: 1344, height: 768, channels: 3, background: { r: 10, g: 40, b: 90 } } }).png().toBuffer();

function serveComfy(context, { etag = '"abc-123"', type = "image/png", body = png } = {}) {
  const seen = [];
  context.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const u = new URL(String(url));
    assert.equal(u.pathname, "/view");
    seen.push({ range: init.headers?.Range ?? null });
    return new Response(body, { status: 200, headers: { "Content-Type": type, "Content-Length": String(body.length), ETag: etag } });
  });
  return seen;
}

const get = (query, headers = {}) => route.GET(new NextRequest(`http://sandbox/api/comfy/view?${query}`, { headers }));

test("a picture may be kept by the browser and is checked again by its ETag; an unchanged one answers 304 with no body", async (context) => {
  serveComfy(context);
  const first = await get("filename=a.png&subfolder=x&type=output");
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "private, no-cache", "never no-store: the browser keeps it and revalidates");
  assert.equal(first.headers.get("etag"), '"abc-123"');
  assert.equal((await first.arrayBuffer()).byteLength, png.length);
  const again = await get("filename=a.png&subfolder=x&type=output", { "if-none-match": '"abc-123"' });
  assert.equal(again.status, 304);
  assert.equal(await again.text(), "");
  const changed = await get("filename=a.png&subfolder=x&type=output", { "if-none-match": '"old-tag"' });
  assert.equal(changed.status, 200, "a file replaced under the same name has a new ETag and is sent again");
});

test("a thumbnail is a WebP no wider than asked, with an ETag of its own, and only at the allowed widths", async (context) => {
  serveComfy(context);
  const thumb = await get("filename=a.png&subfolder=x&type=output&w=640");
  assert.equal(thumb.status, 200);
  assert.equal(thumb.headers.get("content-type"), "image/webp");
  const bytes = Buffer.from(await thumb.arrayBuffer());
  const meta = await sharp(bytes).metadata();
  assert.deepEqual([meta.format, meta.width, meta.height], ["webp", 640, 366]);
  assert.ok(bytes.length < png.length / 4, `a card picture is small: ${bytes.length} bytes against ${png.length}`);
  const tag = thumb.headers.get("etag");
  assert.equal(tag, '"w640-abc-123"');
  assert.equal((await get("filename=a.png&subfolder=x&type=output&w=640", { "if-none-match": tag })).status, 304);
  assert.equal((await get("filename=a.png&subfolder=x&type=output&w=641")).status, 400, "a width outside the set is refused");
});

test("a clip still streams its byte range, and a width on a clip changes nothing", async (context) => {
  const seen = serveComfy(context, { type: "video/mp4", body: Buffer.from("mp4 bytes"), etag: '"clip-1"' });
  const clip = await get("filename=a.mp4&subfolder=x&type=output", { range: "bytes=0-3" });
  assert.equal(seen.at(-1).range, "bytes=0-3", "the range reaches ComfyUI");
  assert.equal(clip.headers.get("content-type"), "video/mp4");
  const widened = await get("filename=a.mp4&subfolder=x&type=output&w=640");
  assert.equal(widened.headers.get("content-type"), "video/mp4", "only pictures become thumbnails");
});
