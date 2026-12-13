import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, symlink, rm, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import binding from '../lib/forensics/research-scenes/lego-30k.json' with { type: 'json' };
import { verifyResearchAsset, researchScenesEnabled, LEGO_CHECKPOINT_SHA256 } from '@/lib/forensics/research-scene';

test('research registration binds all 400 images, splits and retained visualizations without legacy receipt coercion', () => {
  assert.equal(binding.checkpoint.sha256, LEGO_CHECKPOINT_SHA256);
  assert.equal(binding.checkpoint.byteLength, 67567109);
  assert.equal(binding.configurationValue.config.sh_degree, 3);
  assert.equal(binding.configurationValue.config.max_steps, 30000);
  assert.equal(binding.cameras.length, 400);
  assert.equal(new Set(binding.cameras.map(c => c.id)).size, 400);
  for (const [split, n] of [['train', 100], ['validation', 100], ['test', 200]]) {
    const cameras = binding.cameras.filter(c => c.split === split);
    assert.equal(cameras.length, n);
    assert.equal(cameras.filter(c => Object.keys(c.retained ?? {}).length === 6).length, 4);
    for (const camera of cameras) {
      assert.equal(camera.metadataSha256, binding.cameraMetadata[split].sha256);
      assert.equal(camera.source.role, 'SYNTHETIC_SOURCE');
      assert.equal(camera.w2c.length, 16); assert.equal(camera.K.length, 9);
      assert.deepEqual(camera.w2c.slice(12), [0, 0, 0, 1]);
    }
  }
  assert.equal(binding.evaluationSummary.test.n, 200);
  assert.equal(binding.evaluationSummary.train.n, 8);
  assert.equal(binding.producerFiles['gaussian_model.py'].sha256, '08d4196cd860586d9505c4a603051f7f90e1e3cc02f3752c8ed51bcb66926801');
});

test('file reader hashes exact opened bytes and refuses changed identity, traversal and symlink grants', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'lego-archive-'));
  const bytes = Buffer.from('bounded synthetic archive fixture');
  const asset = { path: 'images/source.png', byteLength: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), role: 'SYNTHETIC_SOURCE' };
  try {
    await mkdir(path.join(root, 'images')); await writeFile(path.join(root, asset.path), bytes);
    assert.deepEqual(await verifyResearchAsset(root, asset, true), bytes);
    for (const change of [{ sha256: '0'.repeat(64) }, { byteLength: bytes.length + 1 }, { path: '../source.png' }, { path: '/etc/passwd' }, { byteLength: 129 * 1024 ** 2 }])
      await assert.rejects(verifyResearchAsset(root, { ...asset, ...change }, true));
    await symlink(path.join(root, 'images'), path.join(root, 'alias'));
    await assert.rejects(verifyResearchAsset(root, { ...asset, path: 'alias/source.png' }, true));
    await writeFile(path.join(root, asset.path), Buffer.alloc(bytes.length));
    await assert.rejects(verifyResearchAsset(root, asset, true));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('research rendering requires the exact explicit version opt-in', () => {
  const before = process.env.FORENSICS_RESEARCH_SCENES;
  try {
    for (const value of ['', 'true', '1', 'lego-30k', 'lego-30k/v2']) {
      process.env.FORENSICS_RESEARCH_SCENES = value; assert.equal(researchScenesEnabled(), false);
    }
    process.env.FORENSICS_RESEARCH_SCENES = 'lego-30k/v1'; assert.equal(researchScenesEnabled(), true);
  } finally {
    if (before === undefined) delete process.env.FORENSICS_RESEARCH_SCENES; else process.env.FORENSICS_RESEARCH_SCENES = before;
  }
});
