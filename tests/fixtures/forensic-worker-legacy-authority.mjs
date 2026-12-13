// Modeled legacy authority ledger for actual-worker dispatch regressions.
import { randomUUID, createHash } from 'node:crypto';
import * as pure from '@/lib/forensics/spatial-repeatability';
import { INDEX_CANONICAL_VERSION } from '@/lib/forensics/index-canonical';
const sha=value=>createHash('sha256').update(value).digest('hex');
const H=pure.spatialQualificationHash,copy=structuredClone;
export function legacyQualificationFixture() {
  const caseId = randomUUID(), evidenceId = randomUUID(), datasetId = randomUUID(), campaignId = randomUUID();
  const frameIds = Array.from({ length: 12 }, (_, i) => `${randomUUID()}:${i}`);
  const split = { version: 'spatial-dataset-policy/v1', trainFrameIds: frameIds.slice(0, 7), validationFrameIds: frameIds.slice(7, 8), heldOutFrameIds: frameIds.slice(8), masks: [], seed: 7 };
  const camera = { model: 'PINHOLE', params: [430, 430, 256, 192], worldToCameraR: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], worldToCameraT: [0, 0, 0], center: [0, 0, 0] };
  const dataset = { policy: split, sourceGeometrySha256: sha('geometry'), frames: frameIds.map(frameId => ({ frameId, camera: copy(camera), sourceIdentity: { sourceEvidenceId: evidenceId, id: frameId, nativeSha256: sha(frameId + 'native'), displaySha256: sha(frameId + 'display') } })) };
  const artifact = name => ({ id: randomUUID(), sha256: sha(name), byteLength: 20, role: 'analysis-report', storage: 'derived', objectKey: sha(name) });
  const datasetArtifact = artifact('dataset'), trainingArtifact = artifact('training');
  const revisions = pure.QUALIFIED_SPATIAL_ANALYZERS.map(id => ({ id, version: '1', implementationSha256: sha(id), environmentSha256: sha(id + 'env') }));
  const scientificSources = Object.fromEntries(pure.FROZEN_SPATIAL_SOURCE_PATHS.map(p => [p, sha(p)]));
  const campaign = { schema: 'forensic-spatial-campaign/v1', id: campaignId, caseId, policySha256: H(pure.SPATIAL_REPEATABILITY_POLICY), canonicalizationVersion: INDEX_CANONICAL_VERSION, repeatCount: 3,
    dataset: { receiptId: datasetId, receiptSha256: sha('dataset-receipt'), datasetSha256: datasetArtifact.sha256, trainingSha256: trainingArtifact.sha256, geometrySha256: dataset.sourceGeometrySha256, splitSha256: H(split), cameraSha256: H(dataset.frames.map(({ frameId, camera }) => ({ frameId, camera }))), frameIdentitiesSha256: H(dataset.frames.map(({ frameId, sourceIdentity }) => ({ frameId, sourceIdentity }))), sourceEvidence: [{ id: evidenceId, sha256: sha('F1') }] },
    scientificSources, trainingPolicy: { version: 'gaussian-train-policy/v1', seed: 7, iterations: 1000, initialGaussians: 4096, maxGaussians: 4096, checkpointEvery: 500, learningRate: 0.005, shDegree: 0, densification: 'disabled-v1' },
    renderPolicies: [{ version: 'spatial-render-policy/v1', mode: 'held-out', frameIds: split.heldOutFrameIds, camera: null, background: [0, 0, 0] }],
    evaluationPolicy: { version: 'spatial-evaluation-policy/v1', metrics: 'rgb-unit-range-v1', regionGrid: 4 }, consistencyPolicy: { version: 'scene-consistency-policy/v1', thresholds: 'descriptive-v1' }, analyzers: revisions };
  const note = (value, at) => ({ id: randomUUID(), caseId, kind: 'human-note', actor: 'local-analyst', at, subjectId: caseId, details: { note: JSON.stringify(value), supersedes: null } });
  const policyNote = note({ schema: 'forensic-spatial-policy-freeze/v1', policy: copy(pure.SPATIAL_REPEATABILITY_POLICY), policySha256: H(pure.SPATIAL_REPEATABILITY_POLICY) }, '2026-10-02T15:00:00.000Z');
  const campaignNote = note({ schema: 'forensic-spatial-campaign-freeze/v1', campaign, planSha256: H(campaign) }, '2026-10-02T15:01:00.000Z');
  const binding = { schema: 'forensic-spatial-qualification-binding/v1', policyId: pure.SPATIAL_REPEATABILITY_ID, policySha256: campaign.policySha256, freezeEventId: policyNote.id, planSha256: H(campaign), planEventId: campaignNote.id, campaignId, repeatIndex: 0, repeatCount: 3, canonicalizationVersion: INDEX_CANONICAL_VERSION };
  const datasetReceipt = { id: datasetId, caseId, analyzer: revisions[0], completion: 'complete', receiptSha256: campaign.dataset.receiptSha256 };
  const records = { notes: [policyNote, campaignNote], specs: [], attempts: [], receipts: [datasetReceipt], evidence: { id: evidenceId, caseId, original: { sha256: sha('F1') } } };
  const context = { receipt: datasetReceipt, dataset, training: {}, datasetArtifact, trainingArtifact };
  const input = { caseId, analyzerId: 'gaussian-train', qualification: binding, parameters: { policy: copy(campaign.trainingPolicy), datasetSha256: datasetArtifact.sha256, trainingSha256: trainingArtifact.sha256 }, analyzer: revisions[1], sourceReceiptIds: [datasetId], createdAt: '2026-10-02T15:02:00.000Z' };
  const deps = { audit: () => records.notes, experiments: () => records.specs, attempts: () => records.attempts, receipts: () => records.receipts, evidence: () => records.evidence, spec: id => records.specs.find(s => s.id === id), dataset: async () => context, ancestor: receipt => receipt, sourceBytes: async p => Buffer.from(p) };
  return { ...records, records, context, campaign, binding, policyNote, campaignNote, input, deps };
}
