import { attentionTemplateGraph } from "./ltx25-lab-attention-template-file";
import {
  LTX25_LAB_ATTENTION_COMFY_V045_PACKAGES, LTX25_LAB_ATTENTION_COMFY_V045_PARENT_PACK_SHA256,
  LTX25_LAB_ATTENTION_V1_COMFY_V045_SIDECAR_SHA256, LTX25_LAB_ATTENTION_V2_COMFY_V045_SIDECAR_SHA256,
  LTX25_LAB_ATTENTION_V3_COMFY_V045_SIDECAR_SHA256, LTX25_LAB_ATTENTION_V4_COMFY_V045_SIDECAR_SHA256,
} from "./ltx25-lab-attention-comfy-v045-packages";

/**
 * Exact ComfyUI v0.45.0 execution pins for the four attention instruments (2026-11-11).
 * Additive: the v1-v4 declarations, which pin the v0.34.0-era packs, are never replaced.
 * tests/lab-attention-comfy-v045-package.test.mjs recomputes every pin below from the
 * repository's comfy-nodes bytes with each pack's own hasher.
 */
const CONDITIONING_SOURCES = {
  "comfy_extras/nodes_lt.py": "09ddb30d42244d64ae72e9c64261d1a6b4c512afe0570372222c43dbebd64243",
  "node_helpers.py": "22317a033cce556331bfedc5f4ab6c2833184fd2bbdf9496c9182a4973a7098a",
  "comfy_api/latest/_io.py": "c2a5aded4895a1adf1acb2df6c011fdfb74e15b0d4fd331ec00ea7562d91d91d",
  "comfy_api/internal/__init__.py": "50786f7e2ebc910ed9becddf066e92d7924b7f6080189651067bbcd839e8a410",
} as const;
const SHARED_FILES = {
  "__init__.py": "8418cd16758e488d84633e77c96131473f0e46ac97fc55088023a569eb1ccafd",
  "observer.py": "d4d8d5d59cbfc31db432f6afa7ef8831c0d18bd5da9ace479953e05447d1adc6",
  "pack_hash.py": "a236f9a632822772bcce032385eb375690833397012e23adef11754564f8ecf0",
} as const;

function declaration<const R>(version: 1 | 2 | 3 | 4, runtime: R) {
  const entry = LTX25_LAB_ATTENTION_COMFY_V045_PACKAGES[version - 1];
  return {
    version: 1 as const, packageId: entry.packageId,
    revisionId: `${entry.packageId}@sha256:${entry.sourceSha256}`,
    rawSourceSha256: entry.sourceSha256,
    /** Read from templates/ at run time, never compiled in (lib/comfy/ltx25-lab-attention-template-file.ts). */
    get sourceGraph() { return attentionTemplateGraph(`ltx25-lab-prism-attention-t2v-adapter-v${version}-comfy-v045.json`, entry.sourceSha256); },
    slotPaths: entry.declaredSlots.map(slot => ({ name: slot.id, path: [...slot.path] })),
    outputRole: entry.declaredArtifacts.find(artifact => artifact.direction === "output")!.id,
    runtime,
  };
}

export const LTX25_LAB_ATTENTION_V1_COMFY_V045_DECLARATION = declaration(1, {
  name: "cockpit-attention-v1",
  sha256: LTX25_LAB_ATTENTION_V1_COMFY_V045_SIDECAR_SHA256,
  parentPackSha256: LTX25_LAB_ATTENTION_COMFY_V045_PARENT_PACK_SHA256,
  files: {
    "__init__.py": SHARED_FILES["__init__.py"],
    "bootstrap.py": "d4d32f4869e2e44c073c9e63a66038d81b56f5c4cb962a4c2280aedd3eab41e9",
    "bridge.py": "8c8542d29677cc0fe274b0ac59ce8d1c441aa6613ee167f013cedbba728263ab",
    "conditioning.py": "64ebdf74d1176bad44c8a29895e93c2e3fd2e9230e085749f57cd76dc0392b8f",
    "observer.py": SHARED_FILES["observer.py"],
    "pack_hash.py": SHARED_FILES["pack_hash.py"],
  },
  conditioningSources: CONDITIONING_SOURCES,
} as const);

export const LTX25_LAB_ATTENTION_V2_COMFY_V045_DECLARATION = declaration(2, {
  name: "cockpit-attention-v2",
  sha256: LTX25_LAB_ATTENTION_V2_COMFY_V045_SIDECAR_SHA256,
  parentPackSha256: LTX25_LAB_ATTENTION_COMFY_V045_PARENT_PACK_SHA256,
  files: {
    "__init__.py": SHARED_FILES["__init__.py"],
    "bootstrap.py": "ef8073a22100e40931c121379870b49c3cd6af74da20cf89d87f4acfb0d7d386",
    "bridge.py": "8c8542d29677cc0fe274b0ac59ce8d1c441aa6613ee167f013cedbba728263ab",
    "conditioning.py": "bb4569457b839183327e88533227d4ec52a07e7507ebd938ae0d39553c1cb91a",
    "observer.py": SHARED_FILES["observer.py"],
    "pack_hash.py": SHARED_FILES["pack_hash.py"],
  },
  conditioningSources: CONDITIONING_SOURCES,
} as const);

export const LTX25_LAB_ATTENTION_V3_COMFY_V045_DECLARATION = declaration(3, {
  name: "cockpit-attention-v3",
  sha256: LTX25_LAB_ATTENTION_V3_COMFY_V045_SIDECAR_SHA256,
  parentPackSha256: LTX25_LAB_ATTENTION_COMFY_V045_PARENT_PACK_SHA256,
  files: {
    "__init__.py": SHARED_FILES["__init__.py"],
    "bootstrap.py": "58c0ff0fb4d4419bbb0b086dabed698648fe85fba53703f7bec7eeeb87bffcd1",
    "bridge.py": "8c8542d29677cc0fe274b0ac59ce8d1c441aa6613ee167f013cedbba728263ab",
    "conditioning.py": "d4969e904102289ac82c83eee0dfb6334bdedb9f8bc8ad0d098f35b076fa1be5",
    "observer.py": SHARED_FILES["observer.py"],
    "pack_hash.py": SHARED_FILES["pack_hash.py"],
  },
  conditioningSources: CONDITIONING_SOURCES,
} as const);

export const LTX25_LAB_ATTENTION_V4_COMFY_V045_DECLARATION = declaration(4, {
  name: "cockpit-attention-v4",
  sha256: LTX25_LAB_ATTENTION_V4_COMFY_V045_SIDECAR_SHA256,
  parentPackSha256: LTX25_LAB_ATTENTION_COMFY_V045_PARENT_PACK_SHA256,
  files: {
    "__init__.py": SHARED_FILES["__init__.py"],
    "bootstrap.py": "7a3f0f2611000a45e797bb2d206a7d619039bbeeefbbfaeb1e5adf1a3cc1b567",
    "bridge.py": "288681310e39a42ddbf4842a9b8a922a5f529ae4075e8c0075a7bf78212d6fe8",
    "conditioning.py": "35b7402dca929baeb7daecda81c3f7964c21e61cfc6e20e59c87360f082b6a66",
    "observer.py": SHARED_FILES["observer.py"],
    "pack_hash.py": SHARED_FILES["pack_hash.py"],
  },
  conditioningSources: CONDITIONING_SOURCES,
} as const);

export const LTX25_LAB_ATTENTION_COMFY_V045_DECLARATIONS = Object.freeze([
  LTX25_LAB_ATTENTION_V1_COMFY_V045_DECLARATION, LTX25_LAB_ATTENTION_V2_COMFY_V045_DECLARATION,
  LTX25_LAB_ATTENTION_V3_COMFY_V045_DECLARATION, LTX25_LAB_ATTENTION_V4_COMFY_V045_DECLARATION,
]);
