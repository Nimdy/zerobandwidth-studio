import type { LtxModelWeights } from "@/lib/comfy/ltx-package-selection";

/**
 * WHICH WEIGHTS RENDERED A TAKE (owner, 2026-12-09: "is this int8 or bf16"), read from the Run's own receipt
 * (`GET /api/receipts/<runId>`): the model manifest its workflow package froze, never the project's setting today, so
 * a take rendered before the setting changed still says what it was rendered with. The transformer and the text
 * encoder are each read from their file; they always match on a shipped package, and a take whose two disagree says
 * "mixed" rather than choosing one.
 */
export interface TakeModelWeights {
  readonly weights: LtxModelWeights | "mixed";
  /** The two files, as the manifest names them, for the take's title. */
  readonly transformer: string;
  readonly textEncoder: string | null;
}

function fileWeights(locator: string): LtxModelWeights | null {
  const name = locator.toLowerCase();
  if (/(^|[-_.])int8([-_.]|$)/.test(name)) return "int8";
  if (/(^|[-_.])bf16([-_.]|$)/.test(name)) return "bf16";
  return null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Null when the receipt names no LTX transformer, or one whose precision its file name does not say. */
export function takeModelWeightsFromReceipt(receipt: unknown): TakeModelWeights | null {
  const links = record(record(receipt)?.links);
  const payload = record(record(record(links?.["workflow-package"])?.latestEvent)?.payload);
  const artifacts = record(payload?.modelManifest)?.artifacts;
  if (!Array.isArray(artifacts)) return null;
  const locatorFor = (role: string) => {
    const row = artifacts.map(record).find((artifact) => artifact?.role === role);
    return typeof row?.locator === "string" ? row.locator : null;
  };
  const transformer = locatorFor("ltx-transformer");
  if (!transformer) return null;
  const weights = fileWeights(transformer);
  if (!weights) return null;
  const textEncoder = locatorFor("text-encoder");
  const encoderWeights = textEncoder ? fileWeights(textEncoder) : null;
  return {
    weights: encoderWeights && encoderWeights !== weights ? "mixed" : weights,
    transformer: transformer.split("/").pop()!,
    textEncoder: textEncoder ? textEncoder.split("/").pop()! : null,
  };
}
