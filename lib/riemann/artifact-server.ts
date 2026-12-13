import "server-only";
import { createHash } from "node:crypto";
import { constants, promises as fs } from "node:fs";

import { RIEMANN_API_VERSION, RiemannContractError, toRiemannError } from "./contracts";
import { getArtifact } from "./store-server";
import { getProfileArtifact } from "./profiles-server";
import { ADAPTIVE_PCM_PROFILE } from "./profiles/adaptive-pcm";
import { studioDownloadExtension } from "./integrations/studio-server";
import { resolveLocator } from "./storage-server";

/**
 * Serve one PUBLISHED artifact (a riemann_artifacts row exists only after durable verified publication; staging,
 * attempt directories and upload parts have no record and so no URL). The object is re-checked before serving:
 * a regular file, not a symlink, one link, the recorded size. A full download is hashed as it streams and the stream
 * is ERRORED, not completed, if the bytes differ from the record. A single byte range is served with 206; an
 * unsatisfiable or multi-range request is 416.
 */

type Range = { start: bigint; end: bigint } | null;

function parseRange(header: string | null, size: bigint): Range | "invalid" {
  if (header === null) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return "invalid";
  if (size === BigInt(0)) return "invalid";
  if (match[1] === "") {
    const suffix = BigInt(match[2]);
    if (suffix === BigInt(0)) return "invalid";
    return { start: suffix >= size ? BigInt(0) : size - suffix, end: size - BigInt(1) };
  }
  const start = BigInt(match[1]);
  const end = match[2] === "" ? size - BigInt(1) : BigInt(match[2]);
  if (start >= size || end < start) return "invalid";
  return { start, end: end >= size ? size - BigInt(1) : end };
}

function errorJson(status: number, error: RiemannContractError, headers: Record<string, string> = {}): Response {
  return Response.json({ apiVersion: RIEMANN_API_VERSION, requestId: crypto.randomUUID(), error: toRiemannError(error) }, {
    status, headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", ...headers },
  });
}

export async function artifactDownload(artifactId: string, rangeHeader: string | null): Promise<Response> {
  const artifact = getArtifact(artifactId);
  if (!artifact) return errorJson(404, new RiemannContractError("NOT_FOUND", "No published Riemann artifact has that ID."));
  const size = BigInt(artifact.byteLength);
  const file = resolveLocator(artifact.locator);
  const stat = await fs.lstat(file, { bigint: true }).catch(() => null);
  if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.nlink !== BigInt(1) || stat.size !== size) {
    return errorJson(409, new RiemannContractError("SOURCE_CHANGED", "The published object no longer matches its record."));
  }
  const range = parseRange(rangeHeader, size);
  if (range === "invalid") {
    return errorJson(416, new RiemannContractError("SPEC_INVALID", "The requested byte range cannot be served; send one range within the object."), { "content-range": `bytes */${size}` });
  }
  const start = range ? range.start : BigInt(0);
  const end = range ? range.end : size - BigInt(1);
  const length = size === BigInt(0) ? BigInt(0) : end - start + BigInt(1);
  const handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  const opened = await handle.stat({ bigint: true });
  if (opened.ino !== stat.ino || opened.dev !== stat.dev) {
    await handle.close();
    return errorJson(409, new RiemannContractError("SOURCE_CHANGED", "The published object changed while it was opened."));
  }
  const hash = range ? null : createHash("sha256");
  let position = start;
  let remaining = length;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        if (remaining === BigInt(0)) {
          await handle.close();
          if (hash && hash.digest("hex") !== artifact.sha256) {
            controller.error(new Error("The published object's bytes differ from its record."));
            return;
          }
          controller.close();
          return;
        }
        const want = Number(remaining < BigInt(1048576) ? remaining : BigInt(1048576));
        const buffer = new Uint8Array(want);
        const { bytesRead } = await handle.read(buffer, 0, want, Number(position));
        if (bytesRead === 0) { await handle.close(); controller.error(new Error("The published object ended early.")); return; }
        const chunk = buffer.subarray(0, bytesRead);
        hash?.update(chunk);
        position += BigInt(bytesRead);
        remaining -= BigInt(bytesRead);
        controller.enqueue(chunk);
      } catch (error) {
        await handle.close().catch(() => undefined);
        controller.error(error);
      }
    },
    async cancel() { await handle.close().catch(() => undefined); },
  });
  // A profile container is not a v1 .zre (a v1 reader refuses it by magic): it downloads as .zrap (docs/riemann/11).
  // A Studio copy, or a file restored to exactly its bytes, downloads under the original's extension (P11-T02).
  const extension = artifact.kind === "zre"
    ? (getProfileArtifact(artifact.artifactId) ? ADAPTIVE_PCM_PROFILE.fileExtension : "zre")
    : studioDownloadExtension(artifact) ?? "bin";
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": `attachment; filename="${artifact.artifactId}.${extension}"`,
      "content-length": length.toString(10),
      "accept-ranges": "bytes",
      etag: `"${artifact.sha256}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...(range ? { "content-range": `bytes ${start}-${end}/${size}` } : {}),
    },
  });
}
