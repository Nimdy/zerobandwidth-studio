#!/usr/bin/env node
/** New research graph only. Never rewrites historical Prism templates. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
export const ATTENTION_PARENT_FILE = 'ltx25-lab-prism-t2v-two-stage-adapter.json';
export const ATTENTION_TEMPLATE_FILE = 'ltx25-lab-prism-attention-t2v-adapter-v1.json';
export const ATTENTION_PARENT_SOURCE_SHA256 = '9a1c7815f0ab6fe291e48850f2dd4e1dbc0ce6f84cee00457f11e217c3e7887e';
export const ATTENTION_SIDECAR_SHA256 = 'd73cba4290d7e2a968ae4823737d8c466188c09dc34a36f0a33a35c62f08b5dd';
export const ATTENTION_PARENT_PACK_SHA256 = '3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8';
export function deriveAttentionTemplateText(parentText) {
  if (createHash('sha256').update(parentText).digest('hex') !== ATTENTION_PARENT_SOURCE_SHA256) throw Error('Attention parent bytes differ');
  const graph = JSON.parse(parentText);
  const need = (ok) => { if (!ok) throw Error('Attention parent topology differs'); };
  need(graph['1007'].class_type === 'CLIPTextEncode' && graph['1006'].class_type === 'LTXVConditioning' && graph['1230'].class_type === 'CockpitTapManifest');
  graph['1007'].class_type = 'CockpitAttentionEncodeV1'; graph['1007'].inputs.spans_json = '[]';
  graph['1006'].class_type = 'CockpitAttentionConditioningV1'; graph['1006'].inputs.ticket = ['1007', 1];
  for (const id of ['1022', '1110']) {
    need(graph[id].class_type === 'CockpitObservingGuider' && graph[id].inputs.cfg === 1 && graph[id].inputs.real_pass === 'alone');
    graph[id].class_type = 'CockpitAttentionGuiderV1';
    // Invalid placeholders: admission requires every selection explicitly. Nothing chooses row/block0.
    Object.assign(graph[id].inputs, { ticket: ['1007', 1], block_index: -1, callback_index: -1, query_rows_json: '[]' });
  }
  graph['1230'].class_type = 'CockpitAttentionManifestV1';
  Object.assign(graph['1230'].inputs, { expected_sidecar_sha256: ATTENTION_SIDECAR_SHA256, expected_parent_sha256: ATTENTION_PARENT_PACK_SHA256 });
  return JSON.stringify(graph, null, 2) + '\n';
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const command = process.argv[2]; if (!['check', 'write'].includes(command)) throw Error('Use check or write');
  const dir = path.resolve(import.meta.dirname, '../templates');
  const expected = deriveAttentionTemplateText(readFileSync(path.join(dir, ATTENTION_PARENT_FILE), 'utf8'));
  const target = path.join(dir, ATTENTION_TEMPLATE_FILE);
  if (command === 'write') writeFileSync(target, expected);
  else if (readFileSync(target, 'utf8') !== expected) throw Error('Attention template differs from pinned derivation');
}
