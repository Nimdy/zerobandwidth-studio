import "server-only";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { servedBuildIdentity } from "@/lib/system/build-identity";
import {
  DIRECTOR_UNSUPPORTED_OPERATION_IDS, directorUnsupportedOperationElsewhere, directorUnsupportedOperationReply,
} from "@/lib/director/operation-catalogue";
import {
  BRAIN_MATURITY_DOCS, buildBrainMaturity, documentNewestDate,
  type BrainMaturity, type BrainMaturityDocKey, type MaturityDocumentMeta, type MaturityServedBuild, type MaturityUnparsed, type MaturityUnsupportedOperation, type Parsed,
} from "@/lib/director/brain-maturity";

/**
 * THE MATURITY VIEW'S READER (Director Brain, 2026-11-30). Reads the four engineering documents from this checkout,
 * their size, modification time and sha256 (the repository revision of the evidence, without asking git at runtime),
 * the build this process serves (`servedBuildIdentity`), and the Director's own list of unsupported operations from
 * the operation catalogue. Everything else is `buildBrainMaturity`'s. Local only: it reads files under the
 * application root and nothing else; it uploads nothing and reads no conversation, trace or telemetry.
 */

/** Larger than any of the three documents will reasonably grow; a file past it is reported, not read. */
const MAX_DOC_BYTES = 8 * 1024 * 1024;

async function readDoc(root: string, key: BrainMaturityDocKey): Promise<{ text: string | null; meta: MaturityDocumentMeta }> {
  const file = BRAIN_MATURITY_DOCS[key];
  const absolute = path.resolve(root, file);
  const none = (error: string, absent = false) => ({ text: null, meta: { key, file, sha256: null, bytes: null, modifiedAt: null, newestDate: null, error, absent } });
  if (!absolute.startsWith(path.resolve(root) + path.sep)) return none("The document resolves outside the application tree.");
  try {
    const stat = await fs.stat(absolute);
    if (!stat.isFile()) return none("Not a file.");
    if (stat.size > MAX_DOC_BYTES) return none(`The file is ${stat.size} bytes, over the ${MAX_DOC_BYTES}-byte read limit.`);
    const bytes = await fs.readFile(absolute);
    const text = bytes.toString("utf8");
    return {
      text,
      meta: {
        key, file, sha256: createHash("sha256").update(bytes).digest("hex"), bytes: bytes.length, modifiedAt: stat.mtime.toISOString(),
        newestDate: documentNewestDate(text), error: null, absent: false,
      },
    };
  } catch (error) {
    /* Not on this installation: the development records are the Studio team's own and are not distributed. Normal on a
       fresh installation, so it is said as absent, never as a failure. */
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return none("Not on this installation.", true);
    return none(error instanceof Error ? error.message : String(error));
  }
}

async function readServedBuild(): Promise<Parsed<MaturityServedBuild>> {
  try {
    const identity = await servedBuildIdentity();
    return { ...identity, source: "lib/system/build-identity.ts (servedBuildIdentity: the slot's BUILD_ID and .zb-next-slot)" };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return { unparsed: true, source: { file: "lib/system/build-identity.ts", heading: "servedBuildIdentity", line: null }, reason } satisfies MaturityUnparsed;
  }
}

function readUnsupported(): Parsed<readonly MaturityUnsupportedOperation[]> {
  try {
    return DIRECTOR_UNSUPPORTED_OPERATION_IDS.map(id => {
      const { label, elsewhere } = directorUnsupportedOperationElsewhere(id);
      return { id, label, elsewhere, reply: directorUnsupportedOperationReply(id) };
    });
  } catch (error) {
    return { unparsed: true, source: { file: "lib/director/operation-catalogue.ts", heading: "DIRECTOR_UNSUPPORTED_OPERATION_IDS", line: null },
      reason: `The catalogue could not be read: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** The Maturity response, read now from `root` (the application tree). Never throws. */
export async function readBrainMaturity(root: string = process.cwd()): Promise<BrainMaturity> {
  const keys = Object.keys(BRAIN_MATURITY_DOCS) as BrainMaturityDocKey[];
  const [docs, servedBuild] = await Promise.all([Promise.all(keys.map(key => readDoc(root, key))), readServedBuild()]);
  const documents = Object.fromEntries(keys.map((key, index) => [key, { text: docs[index].text, error: docs[index].meta.error, absent: docs[index].meta.absent === true }])) as Record<BrainMaturityDocKey, { text: string | null; error: string | null; absent: boolean }>;
  return buildBrainMaturity({ documents, meta: docs.map(doc => doc.meta), servedBuild, unsupported: readUnsupported() });
}
