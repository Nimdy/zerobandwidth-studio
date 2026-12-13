import { attentionTemplateGraph } from "./ltx25-lab-attention-template-file";
import { LTX25_LAB_ATTENTION_V4_PACKAGES, LTX25_LAB_ATTENTION_V4_PACKAGE_ID } from "./ltx25-lab-attention-v4-package";
const entry = LTX25_LAB_ATTENTION_V4_PACKAGES.find(value => value.packageId === LTX25_LAB_ATTENTION_V4_PACKAGE_ID)!;
/** V4 execution pins; original V1/V2/V3 declarations and recorded evidence stay unchanged. */
export const LTX25_LAB_ATTENTION_V4_DECLARATION = {
 version: 1 as const, packageId: entry.packageId,
 revisionId: `${entry.packageId}@sha256:${entry.sourceSha256}`,
 rawSourceSha256: entry.sourceSha256,
 /** Read from templates/ at run time, never compiled in (lib/comfy/ltx25-lab-attention-template-file.ts). */
 get sourceGraph() { return attentionTemplateGraph("ltx25-lab-prism-attention-t2v-adapter-v4.json", entry.sourceSha256); },
 slotPaths: entry.declaredSlots.map(slot => ({name:slot.id,path:[...slot.path]})),
 outputRole: entry.declaredArtifacts.find(artifact => artifact.direction === "output")!.id,
 runtime: {
  "name": "cockpit-attention-v4",
  "sha256": "668482c37a059e7d68d7e86e3792d9b9201c12b76632b5b771377bd10c8e0642",
  "parentPackSha256": "3cb2c28aad1e49fe244ec140b288a4fd7f2d89d10df0add96712184feb0b34c8",
  "files": {
    "__init__.py": "8418cd16758e488d84633e77c96131473f0e46ac97fc55088023a569eb1ccafd",
    "bootstrap.py": "42f4f7ddec8520c4f774b52da99db1b4f17d1d8878324c17e438f8bece38d788",
    "bridge.py": "f657f60ab8b9831c39075a1e8f9d633793d7626acee73022c82dc00ce51561e3",
    "conditioning.py": "351f83c490018ef48accb9d2609cc54bb9ba26f971e7c87175c99e9a58110663",
    "observer.py": "cbfb0a3f642814c2c5410005c49998117469e9a5d4239b63571e181932b57f14",
    "pack_hash.py": "a236f9a632822772bcce032385eb375690833397012e23adef11754564f8ecf0"
  },
  "conditioningSources": {
    "comfy_extras/nodes_lt.py": "542cadcc408ec54194c9bdad2f3afc3e1c3eead6b0c6400f6aef78b779d74e7d",
    "node_helpers.py": "22317a033cce556331bfedc5f4ab6c2833184fd2bbdf9496c9182a4973a7098a",
    "comfy_api/latest/_io.py": "495aefa059aad4eed4181aa7fbb415679d3f269651e9fc6f542bdac1b99dd40f",
    "comfy_api/internal/__init__.py": "50786f7e2ebc910ed9becddf066e92d7924b7f6080189651067bbcd839e8a410"
  }
} as const,
};
