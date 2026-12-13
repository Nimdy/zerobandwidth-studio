#!/usr/bin/env python3
"""Regenerate templates/ltx-i2v.json from Lightricks' official LTX-2.3 I2V
single-stage workflow (UI format) — keep the DISTILLED branch only, convert to
API format, and patch to the local fp8 model set.

Provenance: github.com/Lightricks/ComfyUI-LTXVideo example_workflows/2.3/
LTX-2.3_T2V_I2V_Single_Stage_Distilled_Full.json. The file holds two recipes;
output_D (distilled, 8-step ManualSigmas) runs on stock ComfyUI-LTXVideo, while
output_F needs RES4LYF — we keep D. Needs ComfyUI running (reads /object_info).

Run:  python3 ComfyUI/generate-ltx-template.py
"""
import json, urllib.request
from pathlib import Path

COMFY = "http://127.0.0.1:8188"
SRC = (
    "https://raw.githubusercontent.com/Lightricks/ComfyUI-LTXVideo/master/"
    "example_workflows/2.3/LTX-2.3_T2V_I2V_Single_Stage_Distilled_Full.json"
)
OUT = Path(__file__).resolve().parent.parent / "templates" / "ltx-i2v.json"
KEEP_SAVE = 4852  # output_D = the distilled branch's SaveVideo
DYN_LORA = "ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors"

w = json.load(urllib.request.urlopen(SRC, timeout=60))
nodes = {n["id"]: n for n in w["nodes"]}
links = {l[0]: l for l in w["links"]}
info = json.load(urllib.request.urlopen(f"{COMFY}/object_info", timeout=60))

by_dst = {}
for l in w["links"]:
    by_dst.setdefault(l[3], []).append(l)

def deps(nid, seen):
    for l in by_dst.get(nid, []):
        if l[1] not in seen:
            seen.add(l[1]); deps(l[1], seen)
    return seen

keep = {i for i in deps(KEEP_SAVE, {KEEP_SAVE}) if nodes[i].get("mode", 0) == 0}

def to_api(node):
    cls = info[node["type"]]
    ordered = []
    for grp in ("required", "optional"):
        for name, sp in cls["input"].get(grp, {}).items():
            ordered.append((name, sp))
    linked = {i["name"]: i.get("link") for i in node.get("inputs", []) if i.get("link") is not None}
    wv = list(node.get("widgets_values") or [])
    inputs = {}
    for name, sp in ordered:
        t = sp[0]
        opts = sp[1] if len(sp) > 1 and isinstance(sp[1], dict) else {}
        is_widget = isinstance(t, list) or t == "COMBO" or t in ("INT", "FLOAT", "STRING", "BOOLEAN")
        link = links[linked[name]] if name in linked else None
        if link is not None and link[1] in keep:
            inputs[name] = [str(link[1]), link[2]]
            # converted-to-input widgets keep a stale widgets_values slot — discard
            if is_widget and wv:
                wv.pop(0)
                if opts.get("control_after_generate") and wv:
                    wv.pop(0)
            continue
        if not is_widget:
            continue
        if wv:
            inputs[name] = wv.pop(0)
            if opts.get("control_after_generate") and wv:
                wv.pop(0)
    return {"class_type": node["type"], "inputs": inputs}

api = {str(i): to_api(nodes[i]) for i in keep}

for nid, n in api.items():
    ct = n["class_type"]
    if ct == "CheckpointLoaderSimple":
        n["inputs"]["ckpt_name"] = "ltx-2.3-22b-dev-fp8.safetensors"
    elif ct == "LTXAVTextEncoderLoader":
        n["inputs"]["text_encoder"] = "gemma_3_12B_it_fp4_mixed.safetensors"
        n["inputs"]["ckpt_name"] = "ltx-2.3-22b-dev-fp8.safetensors"
    elif ct == "LTXVAudioVAELoader":
        n["inputs"]["ckpt_name"] = "ltx-2.3-22b-dev-fp8.safetensors"
    elif ct == "LoraLoaderModelOnly":
        n["inputs"]["lora_name"] = DYN_LORA
    elif ct == "PrimitiveBoolean" and nodes[int(nid)].get("title") == "bypass_i2v":
        n["inputs"]["value"] = False  # this template is the I2V recipe
    elif ct == "ResizeImageMaskNode":
        # V3 dynamic combo — sub-inputs use dotted keys in API format
        n["inputs"]["resize_type"] = "scale longer dimension"
        n["inputs"]["resize_type.longer_size"] = 1536
        n["inputs"]["scale_method"] = "lanczos"
    elif ct == "CreateVideo":
        n["inputs"]["bit_depth"] = 8
    elif ct == "LoadImage":
        n["inputs"]["image"] = "example.png"  # cockpit patches per shot
    elif ct == "SaveVideo":
        n["inputs"]["filename_prefix"] = "video/ltx"  # cockpit patches per shot

# generic version-drift repair: bad enum values → default, out-of-range → default
for nid, n in api.items():
    cls = info[n["class_type"]]["input"]
    for grp in ("required", "optional"):
        for name, sp in cls.get(grp, {}).items():
            if name not in n["inputs"] or isinstance(n["inputs"][name], list):
                continue
            v = n["inputs"][name]
            t = sp[0]
            opts = sp[1] if len(sp) > 1 and isinstance(sp[1], dict) else {}
            allowed = opts.get("options") if t == "COMBO" else (t if isinstance(t, list) else None)
            if allowed is not None:
                vals = [a["key"] if isinstance(a, dict) else a for a in allowed]
                if v not in vals:
                    n["inputs"][name] = opts.get("default", vals[0] if vals else v)
            elif t in ("INT", "FLOAT") and isinstance(v, (int, float)):
                lo, hi = opts.get("min"), opts.get("max")
                if (lo is not None and v < lo) or (hi is not None and v > hi):
                    n["inputs"][name] = opts.get("default", lo if (lo is not None and v < lo) else hi)

OUT.write_text(json.dumps(api, indent=1))
print(f"wrote {OUT} ({len(api)} nodes)")

# print the control map for pipeline-controls.ts
cond = next(n for n in api.values() if n["class_type"] == "LTXVConditioning")
def trace_clip(nid):
    n = api[nid]
    while n["class_type"] != "CLIPTextEncode":
        nid = n["inputs"].get("conditioning", [None])[0]
        if nid is None: return "?"
        n = api[nid]
    return nid
by_type = {}
for nid, n in api.items():
    by_type.setdefault(n["class_type"], []).append(nid)
print("CONTROL MAP:")
print("  prompt (positive CLIPTextEncode):", trace_clip(cond["inputs"]["positive"][0]))
print("  negative CLIPTextEncode:", trace_clip(cond["inputs"]["negative"][0]))
print("  fps (LTXVConditioning frame_rate?):", json.dumps(cond["inputs"])[:120])
for t in ("RandomNoise", "PrimitiveInt", "PrimitiveFloat", "EmptyLTXVLatentVideo", "LoadImage", "SaveVideo", "LTXVImgToVideoConditionOnly"):
    for nid in by_type.get(t, []):
        print(f"  {t} {nid}: {json.dumps(api[nid]['inputs'])[:160]}")
