#!/usr/bin/env node
/**
 * ComfyUI v0.45.0 runtime revisions of the four sparse attention research graphs (2026-11-11).
 *
 * Each is derived from its FROZEN v0.34.0-era graph bytes and changes exactly two literals:
 * manifest node 1230's expected cockpit-attention-v<N> pack identity and expected parent
 * cockpit-taps pack identity, which are now the ComfyUI v0.45.0 ports. Topology, node classes,
 * slots and every other literal are the frozen bytes'. The v1-v4 graphs, their derivers and
 * their declarations are never rewritten: historical Runs keep folding against them, and a
 * ComfyUI v0.34.0 rollback keeps a graph whose expectations match the packs it would load.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const ATTENTION_COMFY_V045_PARENT_PACK_SHA256 = 'd51515ad8f74fb7407c5f89720e864954189d376f460bcdf8d9561291d9e6fb1';
export const ATTENTION_COMFY_V045_REVISIONS = Object.freeze([
  Object.freeze({ version: 1, parentFile: 'ltx25-lab-prism-attention-t2v-adapter-v1.json', parentSourceSha256: 'e96fe7352169fe5769b6eaea296fd91b943dcc8c6ff5f037f26651d769a5d476', parentSidecarSha256: 'd73cba4290d7e2a968ae4823737d8c466188c09dc34a36f0a33a35c62f08b5dd', templateFile: 'ltx25-lab-prism-attention-t2v-adapter-v1-comfy-v045.json', sidecarSha256: '0efc64d34839b36babd7e798ecf994e31a5e72d6dfb9f8beea045a43b9a7247b' }),
  Object.freeze({ version: 2, parentFile: 'ltx25-lab-prism-attention-t2v-adapter-v2.json', parentSourceSha256: 'cfb7ad47c54cf1f45c707f32abdb28282c68515c117ac96210f61d204fe54d54', parentSidecarSha256: '1ca154ad4cbc4357359395b79acda99882db9a2425304751eaa91527d6106852', templateFile: 'ltx25-lab-prism-attention-t2v-adapter-v2-comfy-v045.json', sidecarSha256: 'd3a9efaf9984194e00384cc37a91554c122ff27b5f481ec0feeb35918b03d220' }),
  Object.freeze({ version: 3, parentFile: 'ltx25-lab-prism-attention-t2v-adapter-v3.json', parentSourceSha256: '4f053085c71d8122c8453bf1779cabcb8e5127dad4aef8283b8d06addc4de0aa', parentSidecarSha256: '9ae9144dcc4f85dd0e7339e7f5a8b923bfbb2f34ba75201441751992763fca11', templateFile: 'ltx25-lab-prism-attention-t2v-adapter-v3-comfy-v045.json', sidecarSha256: 'a6fbff68a72780d44906414385fc0869e87804f81f8eee21367f73a88723ac38' }),
  Object.freeze({ version: 4, parentFile: 'ltx25-lab-prism-attention-t2v-adapter-v4.json', parentSourceSha256: 'ddb8f9b2b7b8561e2d410960da3a08ae05aee3809ab6369b5b46184444767ec6', parentSidecarSha256: '668482c37a059e7d68d7e86e3792d9b9201c12b76632b5b771377bd10c8e0642', templateFile: 'ltx25-lab-prism-attention-t2v-adapter-v4-comfy-v045.json', sidecarSha256: 'e803161b207136346e6cbfd4b1724dfe4b639939224a7108508648f3daee6afb' }),
]);
const V034_PARENT_PACK_SHA256 = '3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8';

export function deriveAttentionComfyV045TemplateText(version, parentText) {
  const revision = ATTENTION_COMFY_V045_REVISIONS.find(entry => entry.version === version);
  if (!revision) throw Error(`No ComfyUI v0.45.0 attention revision v${version}`);
  if (createHash('sha256').update(parentText).digest('hex') !== revision.parentSourceSha256) throw Error(`Attention v${version} parent bytes differ`);
  const graph = JSON.parse(parentText);
  const manifest = graph['1230'];
  if (manifest?.class_type !== `CockpitAttentionManifestV${version}`
    || manifest.inputs.expected_sidecar_sha256 !== revision.parentSidecarSha256
    || manifest.inputs.expected_parent_sha256 !== V034_PARENT_PACK_SHA256) throw Error(`Attention v${version} manifest differs`);
  manifest.inputs.expected_sidecar_sha256 = revision.sidecarSha256;
  manifest.inputs.expected_parent_sha256 = ATTENTION_COMFY_V045_PARENT_PACK_SHA256;
  return JSON.stringify(graph, null, 2) + '\n';
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const command = process.argv[2]; if (!['check', 'write'].includes(command)) throw Error('Use check or write');
  const dir = path.resolve(import.meta.dirname, '../templates');
  for (const revision of ATTENTION_COMFY_V045_REVISIONS) {
    const expected = deriveAttentionComfyV045TemplateText(revision.version, readFileSync(path.join(dir, revision.parentFile), 'utf8'));
    const target = path.join(dir, revision.templateFile);
    if (command === 'write') writeFileSync(target, expected);
    else if (readFileSync(target, 'utf8') !== expected) throw Error(`Attention v${revision.version} ComfyUI v0.45.0 template differs from pinned derivation`);
  }
}
