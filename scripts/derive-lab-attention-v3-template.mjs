#!/usr/bin/env node
/** Additive v3 research graph. The v2 artifact and deriver remain immutable. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
export const ATTENTION_V3_PARENT_FILE = 'ltx25-lab-prism-attention-t2v-adapter-v2.json';
export const ATTENTION_V3_TEMPLATE_FILE = 'ltx25-lab-prism-attention-t2v-adapter-v3.json';
export const ATTENTION_V3_PARENT_SOURCE_SHA256 = 'cfb7ad47c54cf1f45c707f32abdb28282c68515c117ac96210f61d204fe54d54';
export const ATTENTION_V3_SIDECAR_SHA256 = '9ae9144dcc4f85dd0e7339e7f5a8b923bfbb2f34ba75201441751992763fca11';
export function deriveAttentionV3TemplateText(parentText) {
 if (createHash('sha256').update(parentText).digest('hex') !== ATTENTION_V3_PARENT_SOURCE_SHA256) throw Error('Attention v2 parent bytes differ');
 const graph = JSON.parse(parentText);
 for (const [id, role] of [['1007','Encode'],['1006','Conditioning'],['1022','Guider'],['1110','Guider'],['1230','Manifest']]) {
  if (graph[id].class_type !== `CockpitAttention${role}V2`) throw Error('Attention v2 topology differs');
  graph[id].class_type = `CockpitAttention${role}V3`;
 }
 graph['1230'].inputs.expected_sidecar_sha256 = ATTENTION_V3_SIDECAR_SHA256;
 return JSON.stringify(graph, null, 2) + '\n';
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
 const command=process.argv[2]; if(!['check','write'].includes(command)) throw Error('Use check or write');
 const dir=path.resolve(import.meta.dirname,'../templates');
 const expected=deriveAttentionV3TemplateText(readFileSync(path.join(dir,ATTENTION_V3_PARENT_FILE),'utf8'));
 const target=path.join(dir,ATTENTION_V3_TEMPLATE_FILE);
 if(command==='write')writeFileSync(target,expected);
 else if(readFileSync(target,'utf8')!==expected)throw Error('Attention v3 template differs from pinned derivation');
}
