import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { refToPath } from "@/lib/comfy/ffmpeg";
import { publishAudioInputs } from "@/lib/publish/publish-audio";
import { publishTextsFrom } from "@/lib/publish/publish-words";
import { PublishStripRefusal, stripForPublish, type PublishAudioChoice } from "@/lib/publish/strip-metadata-server";
import { readGenerationReceipt } from "@/lib/receipts/read";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ runId: string }> };

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

const CONTENT_TYPES: Readonly<Record<string, string>> = Object.freeze({
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".mkv": "video/x-matroska",
  ".webm": "video/webm",
  ".png": "image/png",
});

/**
 * GET: a Run's output as a file that may leave the Cockpit, or a refusal.
 *
 * The receipt's own output artifact, checked against its recorded sha256,
 * stream-copied without the prompt graph (lib/publish/strip-metadata-server.ts)
 * and then byte-searched for every three-word window of the texts the Run's
 * graph and bindings carry. The download is the stripped copy; the response
 * headers say what was removed, what is left, the packet hashes that prove
 * the pictures are the take's, and how many windows were searched. 409 when
 * the file on disk is not the receipt's, or any window is still in the copy
 * (the count and offsets are named, never the words).
 *
 * The copy carries NO AUDIO by default: on an a2v take the track is the
 * artist's song (§8br), and a word search cannot hear it. `?audio=keep` keeps
 * the source's track byte for byte, and is refused (409, `song-in-track`)
 * whenever the receipt shows anything that could have put a sound the Run was
 * given into it (lib/publish/publish-audio.ts): an a2v package, an audio
 * input, or a graph node that loads audio or a clip. `x-publish-audio` says
 * which it was: dropped, kept, or none. Writes nothing durable:
 * the copy is made in a temporary directory that is removed before this
 * returns. Nothing is posted anywhere; the viewer downloads the file.
 */
export async function GET(request: Request, { params }: Context) {
  const { runId } = await params;
  const asked = new URL(request.url).searchParams.get("audio");
  if (asked !== null && asked !== "drop" && asked !== "keep") {
    return Response.json({ error: "audio is drop (the default) or keep." }, { status: 400 });
  }
  const audio: PublishAudioChoice = asked === "keep" ? "keep" : "drop";
  const receipt = readGenerationReceipt(runId);
  if (receipt.unavailableReason === "run-not-found") return Response.json({ error: "No such Run." }, { status: 404 });
  const output = object(receipt.links?.["output-artifact"]?.latestEvent?.payload);
  const locator = object(output?.locator);
  const sha256 = typeof output?.sha256 === "string" ? output.sha256 : null;
  if (!locator || typeof locator.filename !== "string" || !sha256) {
    return Response.json({ error: "This Run's receipt names no output artifact." }, { status: 404 });
  }
  const file = refToPath({
    filename: locator.filename,
    subfolder: typeof locator.subfolder === "string" ? locator.subfolder : "",
    type: locator.type === "input" ? "input" : "output",
  });
  const extension = path.extname(file).toLowerCase();
  const contentType = CONTENT_TYPES[extension];
  if (!contentType) return Response.json({ error: `A ${extension || "file with no extension"} output is not a kind this can strip.` }, { status: 415 });

  let source: Buffer;
  try {
    source = await readFile(file);
  } catch {
    return Response.json({ error: "The receipt's output file is not on disk." }, { status: 404 });
  }
  if (createHash("sha256").update(source).digest("hex") !== sha256) {
    return Response.json({ error: "The file on disk is not the receipt's output (its sha256 differs); nothing was stripped." }, { status: 409 });
  }

  const graphs = (["executed-graph", "submitted-graph"] as const).map((link) => receipt.links?.[link]?.latestEvent?.payload ?? null);
  const bindings = receipt.links?.["declared-bindings"]?.latestEvent?.payload ?? null;
  if (audio === "keep") {
    const packageId = object(receipt.links?.["workflow-package"]?.latestEvent?.payload)?.packageId;
    const heard = publishAudioInputs({
      packageId: typeof packageId === "string" ? packageId : null,
      graphs,
      inputs: receipt.artifacts?.inputs ?? [],
    });
    if (heard.length > 0) {
      return Response.json({
        error: "This Run's track may be a sound it was given, such as the artist's song, which never leaves the Cockpit. The publishable copy is served without audio; leave out ?audio=keep.",
        code: "song-in-track",
        reasons: heard,
      }, { status: 409 });
    }
  }
  const texts = publishTextsFrom(...graphs, bindings);
  const directory = await mkdtemp(path.join(os.tmpdir(), "zb-publish-"));
  try {
    const name = `${runId.slice(0, 8)}-publishable${extension}`;
    const copy = path.join(directory, `${randomUUID()}${extension}`);
    const stripped = await stripForPublish(file, copy, texts, { audio });
    const bytes = await readFile(copy);
    return new Response(new Uint8Array(bytes), {
      status: 200,
      headers: {
        "content-type": contentType,
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "no-store",
        "x-publish-method": stripped.method,
        "x-publish-removed": stripped.removed.join(",") || "none",
        "x-publish-kept": stripped.kept.join(",") || "none",
        "x-publish-audio": stripped.audio,
        "x-publish-content-hashes": stripped.contentHashes.join(" "),
        "x-publish-windows-searched": String(stripped.search.windowsSearched),
        "x-publish-windows-found": String(stripped.search.windowsFound),
        "x-publish-source-sha256": stripped.inputSha256,
        "x-publish-sha256": stripped.outputSha256,
      },
    });
  } catch (error) {
    if (error instanceof PublishStripRefusal) {
      return Response.json({ error: error.message, code: error.code, windowsFound: error.report?.windowsFound ?? null, offsets: error.report?.offsets ?? null }, { status: error.code === "tool-failed" ? 502 : 409 });
    }
    throw error;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
