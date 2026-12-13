#!/usr/bin/env node
/** Additive v4 research graph. The v3 artifact and deriver remain immutable. */
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
export const ATTENTION_V4_PARENT_FILE = 'ltx25-lab-prism-attention-t2v-adapter-v3.json';
export const ATTENTION_V4_TEMPLATE_FILE = 'ltx25-lab-prism-attention-t2v-adapter-v4.json';
export const ATTENTION_V4_PARENT_SOURCE_SHA256 = '4f053085c71d8122c8453bf1779cabcb8e5127dad4aef8283b8d06addc4de0aa';
export const ATTENTION_V4_SIDECAR_SHA256 = '668482c37a059e7d68d7e86e3792d9b9201c12b76632b5b771377bd10c8e0642';
export function deriveAttentionV4TemplateText(parentText) {
 if (createHash('sha256').update(parentText).digest('hex') !== ATTENTION_V4_PARENT_SOURCE_SHA256) throw Error('Attention v3 parent bytes differ');
 const graph = JSON.parse(parentText);
 for (const [id, role] of [['1007','Encode'],['1006','Conditioning'],['1022','Guider'],['1110','Guider'],['1230','Manifest']]) {
  if (graph[id].class_type !== `CockpitAttention${role}V3`) throw Error('Attention v3 topology differs');
  graph[id].class_type = `CockpitAttention${role}V4`;
 }
 graph['1230'].inputs.expected_sidecar_sha256 = ATTENTION_V4_SIDECAR_SHA256;
 return JSON.stringify(graph, null, 2) + '\n';
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
 const command=process.argv[2]; if(!['check','write'].includes(command)) throw Error('Use check or write');
 const dir=path.resolve(import.meta.dirname,'../templates');
 const expected=deriveAttentionV4TemplateText(readFileSync(path.join(dir,ATTENTION_V4_PARENT_FILE),'utf8'));
 const target=path.join(dir,ATTENTION_V4_TEMPLATE_FILE);
 if(command==='write')writeFileSync(target,expected);
 else if(readFileSync(target,'utf8')!==expected)throw Error('Attention v4 template differs from pinned derivation');
}
