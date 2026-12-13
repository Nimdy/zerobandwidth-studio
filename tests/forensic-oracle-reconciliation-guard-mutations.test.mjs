import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyOracleScientificInventory } from '@/lib/forensics/oracle-reconciliation-verifier';
import { verifyOracleReconciliationOutputSet, ORACLE_RECONCILIATION_OUTPUTS } from '@/lib/forensics/oracle-reconciliation-assessment';
import { ORACLE_RECONCILIATION_SCOPE } from '@/lib/forensics/oracle-reconciliation-contracts';
import { reconciliationEvidenceFixture } from './fixtures/oracle-reconciliation-evidence.mjs';

async function withGuardRemoved(name, line, check) {
  const filename = path.resolve('lib/forensics', name), original = await readFile(filename, 'utf8');
  assert.equal(original.split(line).length, 2, 'the mutation must remove exactly the exercised guard');
  const directory = await mkdtemp(path.join(tmpdir(), 'oracle-guard-mutant-'));
  try {
    const code = original.replace(line, '/* Deliberate isolated mutation; production source stays unchanged. */')
      .replace('import "server-only";', `import ${JSON.stringify(import.meta.resolve('server-only'))};`)
      .replace(/from "\.\/([^"]+)"/g, (_, name) => `from "${pathToFileURL(path.resolve('lib/forensics', `${name}.ts`)).href}"`);
    const target = path.join(directory, 'mutant.ts'); await writeFile(target, code, { flag: 'wx' });
    await check(await import(pathToFileURL(target).href));
    assert.equal(await readFile(filename, 'utf8'), original);
  } finally { await rm(directory, { recursive: true, force: true }); }
}

test('removing complete source membership guard makes the missing-runtime-source negative fail', async () => {
  const hash = 'a'.repeat(64), inventory = { implementationSha256: ORACLE_RECONCILIATION_SCOPE.implementationSha256,
    files: { 'science.py': { sha256: hash, byteLength: 10 }, 'service.py': { sha256: 'b'.repeat(64), byteLength: 20 } } };
  const freeze = { sourcePins: { 'science.py': hash } }, incomplete = [
    { path: 'original-runtime/science.py', sha256: hash, byteLength: 10 },
    { path: 'frozen-science/science.py', sha256: hash, byteLength: 10 },
  ];
  assert.throws(() => verifyOracleScientificInventory(freeze, inventory, incomplete));
  await withGuardRemoved('oracle-reconciliation-verifier.ts',
    'need(same([...sources].sort((a, b) => a.path.localeCompare(b.path)), expected.sort((a, b) => a.path.localeCompare(b.path))), "Scientific source inventory membership differs from the full frozen runtime and science pins.");',
    async mutant => assert.doesNotThrow(() => mutant.verifyOracleScientificInventory(freeze, inventory, incomplete)));
});

test('removing full output contract makes the omitted-manifest-member negative fail', async () => {
  const evidence = reconciliationEvidenceFixture(ORACLE_RECONCILIATION_OUTPUTS);
  evidence.manifest.outputs.pop();
  await assert.rejects(verifyOracleReconciliationOutputSet(evidence, evidence.readers));
  await withGuardRemoved('oracle-reconciliation-assessment.ts',
    'requireProof(manifest.outputs.length === 46 && receipt.outputs.length === 46 && same(manifest.outputs.map(o => o.basename).sort(), [...ORACLE_RECONCILIATION_OUTPUTS].sort()), "Expected exactly the frozen 46-output producer closure.");',
    async mutant => assert.equal((await mutant.verifyOracleReconciliationOutputSet(evidence, evidence.readers)).inventory.length, 45));
});
