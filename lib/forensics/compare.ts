import "server-only";
import { canonicalForensicJson } from "./canonical";
import type { ExperimentSpec, ForensicReceipt } from "./contracts";
import type { ForensicComparison, ForensicComparisonRow } from "./view-types";

/** Compare sealed execution evidence, preserving output and operational differences. */
export function compareForensicReceipts(
  a: ForensicReceipt, b: ForensicReceipt, specA: ExperimentSpec, specB: ExperimentSpec,
): ForensicComparison {
  const rows: ForensicComparisonRow[] = [];
  const add = (name: string, left: unknown, right: unknown) => {
    const av = left ?? null; const bv = right ?? null;
    rows.push({ path: name, a: av, b: bv, equal: canonicalForensicJson(av) === canonicalForensicJson(bv) });
  };
  const inputs = (spec: ExperimentSpec) => spec.inputs.map((input) => ({
    ordinal: input.ordinal, role: input.role, sha256: input.artifact.sha256,
    byteLength: input.artifact.byteLength, mediaIdentity: input.artifact.role,
  }));
  add("input bytes, identity and order", inputs(specA), inputs(specB));
  add("analyzer and implementation", a.analyzer, b.analyzer);
  add("environment identity", a.environmentSha256, b.environmentSha256);
  add("parameters and preprocessing", specA.parameters, specB.parameters);
  add("declared resource limits", specA.resources, specB.resources);
  const configurationRows = [...rows];
  // Entire actual record remains visible: no allowlist can conceal a new runtime field.
  add("actual execution, timings and resource observations", a.execution, b.execution);
  add("completion", a.completion, b.completion);
  add("outputs", a.outputs.map(({ sha256, byteLength, role }) => ({ sha256, byteLength, role })),
    b.outputs.map(({ sha256, byteLength, role }) => ({ sha256, byteLength, role })));
  add("findings", a.findings, b.findings);
  add("limitations", a.limitations, b.limitations);
  return {
    a: a.id, b: b.id, sameInputs: configurationRows[0].equal,
    sameSpecification: configurationRows.every((row) => row.equal), rows,
    limitations: [
      "Equal analysis configuration does not establish equal outputs; inspect the output hashes and findings.",
      "Runtime and memory observations apply only to the recorded execution and sampling coverage. Missing observations remain unknown.",
    ],
  };
}
