import { forensicByteHash, forensicHash } from '@/lib/forensics/canonical';
import { oracleInitAuthorityFixture, id } from './oracle-init-authority.mjs';

// Modeled infrastructure bytes; these never represent a scientific result.
export function reconciliationEvidenceFixture(names) {
  const f = oracleInitAuthorityFixture('train', 'oracle');
  const spec = structuredClone(f.spec);
  spec.inputs.forEach(i => { i.artifact.objectKey = i.artifact.sha256; });
  const { specSha256: _old, ...material } = spec;
  spec.specSha256 = forensicHash(material);
  const bytes = new Map(names.map((name, i) => [name, Buffer.from(i < 6 ? 'shared output' : name)]));
  const outputs = names.map((name, i) => {
    const raw = bytes.get(name), sha256 = forensicByteHash(raw);
    return { id: id(100 + i), sha256, byteLength: raw.length, role: 'other', storage: 'derived', objectKey: sha256 };
  });
  const receiptMaterial = { schema: 'forensic-receipt/v1', id: id(1), caseId: spec.caseId,
    experimentId: spec.id, attemptId: id(1), specSha256: spec.specSha256,
    inputs: spec.inputs.map(i => i.artifact), analyzer: spec.analyzer,
    environmentSha256: spec.analyzer.environmentSha256, execution: { outcome: 'failed', detail: 'Consumer failed' },
    outputs, findings: [], limitations: ['MODELED INFRASTRUCTURE ONLY'], completion: 'failed', sealedAt: '2026-10-04T00:00:03.000Z' };
  const receipt = { ...receiptMaterial, receiptSha256: forensicHash(receiptMaterial) };
  const derivations = names.map((name, i) => ({ schema: 'forensic-derivation/v1', id: id(200 + i),
    caseId: spec.caseId, evidenceId: spec.inputs[0].evidenceId, experimentId: spec.id, attemptId: receipt.attemptId,
    analyzer: spec.analyzer, parametersSha256: spec.parametersSha256, parents: receipt.inputs,
    output: outputs[i], outputName: name, createdAt: '2026-10-04T00:00:02.000Z' }));
  const manifest = { attemptId: receipt.attemptId, specSha256: spec.specSha256, completion: 'complete',
    outputs: names.map((basename, i) => ({ basename, role: outputs[i].role, sha256: outputs[i].sha256, byteLength: outputs[i].byteLength })) };
  const readers = {
    readRaw: async name => bytes.get(name),
    readAdopted: async artifact => bytes.get(names[outputs.findIndex(o => o.id === artifact.id)]),
  };
  return { spec, receipt, derivations, manifest, bytes, readers, registry: f.registry };
}
