#!/usr/bin/env node
/** Additive v2 research graph. The v1 artifact and deriver remain immutable. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
export const ATTENTION_V2_PARENT_FILE = 'ltx25-lab-prism-attention-t2v-adapter-v1.json';
export const ATTENTION_V2_TEMPLATE_FILE = 'ltx25-lab-prism-attention-t2v-adapter-v2.json';
export const ATTENTION_V2_PARENT_SOURCE_SHA256 = 'e96fe7352169fe5769b6eaea296fd91b943dcc8c6ff5f037f26651d769a5d476';
export const ATTENTION_V2_SIDECAR_SHA256 = '1ca154ad4cbc4357359395b79acda99882db9a2425304751eaa91527d6106852';
export function deriveAttentionV2TemplateText(parentText) {
 if (createHash('sha256').update(parentText).digest('hex') !== ATTENTION_V2_PARENT_SOURCE_SHA256) throw Error('Attention v1 parent bytes differ');
 const graph = JSON.parse(parentText);
 for (const [id, role] of [['1007','Encode'],['1006','Conditioning'],['1022','Guider'],['1110','Guider'],['1230','Manifest']]) {
  if (graph[id].class_type !== `CockpitAttention${role}V1`) throw Error('Attention v1 topology differs');
  graph[id].class_type = `CockpitAttention${role}V2`;
 }
 graph['1230'].inputs.expected_sidecar_sha256 = ATTENTION_V2_SIDECAR_SHA256;
 return JSON.stringify(graph, null, 2) + '\n';
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
 const command=process.argv[2]; if(!['check','write'].includes(command)) throw Error('Use check or write');
 const dir=path.resolve(import.meta.dirname,'../templates');
 const expected=deriveAttentionV2TemplateText(readFileSync(path.join(dir,ATTENTION_V2_PARENT_FILE),'utf8'));
 const target=path.join(dir,ATTENTION_V2_TEMPLATE_FILE);
 if(command==='write')writeFileSync(target,expected);
 else if(readFileSync(target,'utf8')!==expected)throw Error('Attention v2 template differs from pinned derivation');
}
