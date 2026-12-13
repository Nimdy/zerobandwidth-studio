// Explicit DGX-only CPU inspection. Not part of the ordinary fixture suite.
import assert from 'node:assert/strict';
import { getResearchScene, readResearchSceneAsset } from '@/lib/forensics/research-scene';
const scene = await getResearchScene();
assert.equal(scene.cameras.length, 400);
assert.equal(scene.checkpoint.count, 286285);
assert.equal(scene.checkpoint.shDegree, 3);
for (const camera of ['train:r_0', 'test:r_0']) {
  for (const kind of ['original', 'prediction', 'residual', 'depth', 'alpha']) {
    const image = await readResearchSceneAsset(camera, kind);
    assert.ok(image.bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])));
  }
}
console.log(JSON.stringify({ schema: 'forensic-research-native-archive-check/v1', cpuOnly: true,
  checkpoint: scene.checkpoint, bindingSha256: scene.provenance.bindingSha256,
  cameras: Object.fromEntries(['train', 'validation', 'test'].map(split => [split, scene.cameras.filter(c => c.split === split).length])),
  producerFiles: scene.provenance.producerFiles, evaluationSha256: scene.evaluation.sha256,
  assetDigestVerification: 'all registered archive files', trainAndTestR0DiagnosticReads: 10,
  qualification: scene.qualification, uncertainty: scene.uncertainty, gpuRenderingDemonstrated: false }, null, 2));
