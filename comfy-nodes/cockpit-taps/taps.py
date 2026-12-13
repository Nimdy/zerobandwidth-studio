"""cockpit-taps: look inside an LTX 2.5 take without changing it.

Three nodes, all inert unless a graph contains them:

  CockpitLatentTap        GUIDER -> GUIDER. Records the sampler's own per-step
                          guess (x0) and state (x) for every frame, video AND
                          audio, plus the final samples.
  CockpitObservingGuider  A CFGGuider. Every step it computes the REAL
                          prediction by the production call, alone, returns
                          that very tensor, and then runs each requested arm
                          one at a time: DEAF, MUTE (image-to-sound), UNPROMPTED,
                          NEGATIVE-AS-PROMPT, PROBE. No arm selected = observer.
  CockpitTapManifest      Output node. Re-hashes every file this prompt wrote
                          and declares them to ComfyUI's history, so adoption
                          can hash them into the Run's receipt.

WHAT IT HOOKS, against ComfyUI v0.45.0 (989d93d0), byte-identical to the
Spark's copies (HOOKED_SOURCES below, checked by the tests and reported in
every manifest):

  comfy/samplers.py:997-1003     KSAMPLER.sample's k_callback hands the callback
                                 each step's `denoised` (x0) and `x`.
  comfy/samplers.py:1290-1296    CFGGuider.sample turns that into the nested
                                 (video, audio) view for a packed AV latent. The
                                 tap wraps the callback passed INTO sample(), so
                                 it receives that view. Modelled on KJNodes'
                                 OuterSampleCallbackWrapper (nodes/ltxv_nodes.py
                                 :891-926): record, then call the original.
  comfy/samplers.py:1217-1218    CFGGuider.predict_noise -> sampling_function:
                                 the real prediction is exactly this call.
  comfy/samplers.py:609-627      sampling_function. At cfg 1 (:610) the negative
                                 is never run; the real pass is one cond, batch 1.
  comfy/samplers.py:265-306      _calc_cond_batch concatenates conds that can be
                                 concatenated into ONE forward. The real pass is
                                 never offered a second cond here, so it cannot
                                 be batched with an arm. The break-test mode
                                 does exactly that on purpose.
  comfy/samplers.py:1220-1239    CFGGuider.inner_sample processes self.conds.
                                 The UNPROMPTED arm's cond is processed APART,
                                 with the same call, because adding a key to
                                 self.conds would change the real pass's memory
                                 estimate (comfy/sampler_helpers.py:165-201) and,
                                 since v0.45.0, the conds handed to
                                 model_patcher.writable_models (:1237).
  comfy/ldm/lightricks/av_model.py:271-272   a2v_cross_attn / v2a_cross_attn
  comfy/ldm/lightricks/av_model.py:938-948   stg_self_attn_blocks (PROBE)
  comfy/ldm/lightricks/model.py:475          the STG value passthrough
  comfy_extras/nodes_lt.py:1133-1136, :1192  core's own extra-pass pattern for
                                             these switches (options copied,
                                             calc_cond_batch on one cond).
  comfy/k_diffusion/sampling.py:240-266      euler_ancestral (RF). Its noise is
                                             drawn from its OWN seeded generator
                                             (:78-88), and on the last step
                                             `x = denoised`: the tap's x0 IS the
                                             output tensor, so nothing here ever
                                             writes into a tensor it was handed.

PORTED FROM v0.34.0 (12d52794) ON 2026-11-11, by function, not by file hash.
Every function above, and every other one this pack overrides, wraps or calls
(CFGGuider and its methods, KSAMPLER, process_conds, calc_cond_batch, cfg_function,
convert_cond, the wrapper executor, unpack_latents, NestedTensor, LTXAV and
BasicAVTransformerBlock), is byte-identical between the two versions, with two
exceptions, neither of which reaches an LTX take:
  - CFGGuider.inner_sample now runs the sampler inside
    model_patcher.writable_models(self.conds, ...). That is a no-op unless the
    model overrides BaseModel.get_writable_model, which LTXAV does not (only Qwen
    Image 2.1's prefix cache does), and ObservingGuider.inner_sample delegates to
    it rather than copying it. A test holds LTXAV to the inherited method.
  - CrossAttention.forward routes attention through AttentionTensorContainer and
    a per-block preferred attention. No arm switch lives there; the STG
    passthrough at model.py:475 is unchanged.
The other changed bytes in HOOKED_SOURCES are outside the hooked functions:
memory prefetch in av_model.py, unrelated models in model_base.py and utils.py,
and the executor, server and node registry outside what this pack touches.

THE RULES THE CODE KEEPS, each with a runtime guard where one is possible:
  - never an in-place op on a tensor the sampler owns; every recording is a
    host copy (`_host_copy`);
  - no random numbers: torch CPU/CUDA, Python and NumPy RNG states are
    snapshotted around the arms and must be identical after them;
  - the real prediction and the sampler state x must be byte-identical after
    the arms to what they were before them;
  - arm options are rebuilt container by container (`clone_options`), so no arm
    switch can survive into the next real pass.
A guard that trips raises: a take whose real pass was disturbed must not be
mistaken for its untapped twin.

Every arm is a ONE-STEP counterfactual on the real trajectory: it sees the real
x at each step and never feeds back. DEAF, MUTE and PROBE are interventions on
the model; UNPROMPTED and NEGATIVE change its input. None of this is called
observational until the parity gate has shown a tapped take decodes to the
same pixels as its untapped twin at the same seed.
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
import os
import random
import re
import shutil
import time
from typing import Any

import torch

import comfy.sampler_helpers
import comfy.samplers
import comfy.utils
import folder_paths
from comfy_execution.utils import get_executing_context
from safetensors.torch import save_file

from .pack_hash import file_sha256, pack_sha256

try:  # NumPy is in every ComfyUI venv; the guard reads its legacy global state when present.
    import numpy as _np
except Exception:  # pragma: no cover
    _np = None

PACK_NAME = "cockpit-taps"
SCHEMA = "cockpit-taps/v1"
PACK_DIR = os.path.dirname(os.path.realpath(__file__))
PACK_SHA256 = pack_sha256(PACK_DIR)

TAPS_SUBFOLDER = "cockpit-taps"
SESSION_MARKER = ".cockpit-taps-session"
DEFAULT_MAX_BYTES = 32 * 1024**3

ARMS = ("deaf", "mute", "unprompted", "negative", "probe")
TEXT_ARMS = ("unprompted", "negative")
ARM_KIND = {
    "real": "real",
    "deaf": "intervention",
    "mute": "intervention",
    "probe": "intervention",
    "unprompted": "counterfactual-input",
    "negative": "counterfactual-input",
}
ARM_MEANING = {
    "real": "the production prediction, computed alone and returned unchanged",
    "deaf": "a2v_cross_attn off: the picture cannot hear the audio stream",
    "mute": "v2a_cross_attn off: the sound cannot see the picture",
    "unprompted": "the empty-text conditioning in place of the prompt",
    "negative": "the bound negative used as the prompt",
    "probe": "STG: the listed blocks' self-attention degraded to a value passthrough",
}
REAL_PASS_ALONE = "alone"
REAL_PASS_BREAK_TEST = "batched-with-first-text-arm (break-test)"

# ComfyUI sources this pack's behaviour depends on, as the Spark runs them
# (ComfyUI v0.45.0, 989d93d0; sha256 read on the Spark 2026-11-11). Any byte
# change refuses, by design: a new ComfyUI is ported by function and re-pinned,
# never accepted by a hash update alone.
HOOKED_SOURCES = {
    "comfy/samplers.py": "2d2dcdee55ff336ad5920a9af9326694ed8e4512390edaf7bbb12590a4ae002a",
    "comfy/ldm/lightricks/av_model.py": "6582ee5c9fe1119b0dfa85a7c5e4f6d94a899f3b551b1886546fd787c3799e7d",
    "comfy/ldm/lightricks/model.py": "61e18e08ea83cc098973d7e957ae9088f95a34e600ae27b2c4b36ab587de6b69",
    "comfy_extras/nodes_custom_sampler.py": "b0ba1521c72475e06fed15db004274ed7c8bb2bf73f1d58849faf6f9f9d264fe",
    "comfy/patcher_extension.py": "1c7b3b855278d0b95d1c1a705fa0b3c91a265f320e2f97bdeb9d15469d6d4ac7",
    "comfy/model_patcher.py": "ba98fedd72e2d2de85561938d155d35eb1a5096d6eedfb60d18ebb911c685c97",
    "comfy/sampler_helpers.py": "53c82235bfea0c4edf3cd5219f080c44c45ac1c9a6c3171f2aae151e18b56b91",
    "comfy/k_diffusion/sampling.py": "cfc4221ed0bc1f84a6f5689d3ec440cad3008c2541ab8f5e2599d1a73fac74ce",
    "comfy/model_base.py": "1dc4f68d978cd65f06f02988e1cca7809322555e3fdb49d7659abdfdce017ad6",
    "comfy/utils.py": "c2df3fbcf76865312d31dffede06de8594a363e2fdf852679312418e91b1d5d4",
    "comfy/nested_tensor.py": "d4d1f56e90bbf1b758de069a0949d6c26c0329cd3894188124a65235aa704aeb",
    "execution.py": "6a8fc239c64f2579c2b75f769b49fbbdcfd90e18919416b1f8e511ea4c797742",
    "comfy_execution/utils.py": "f80e6020f8f60754ebf15f194670c12ba57a46458b0c185694d8198e428f7be4",
    "nodes.py": "bc13c5b30448ab9af58491a07c343b21c5300bb952bb22d2552b1c7c8194ac35",
    "folder_paths.py": "e48ed55f125cd75b5c22d61a6d86917eb2e9154fc7eb57d1f993b4e8e18e3be2",
}

_LABEL_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,39}$")
_SAFE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$")


class TapGuardError(RuntimeError):
    """A runtime guard tripped: the real pass may have been disturbed."""


# ---------------------------------------------------------------- utilities


def comfyui_root() -> str:
    return os.path.dirname(os.path.realpath(folder_paths.__file__))


_SOURCES_REPORT: dict | None = None


def hooked_sources_report() -> dict:
    """Do the ComfyUI sources this process runs match the ones the pack was built against?"""
    global _SOURCES_REPORT
    if _SOURCES_REPORT is None:
        root = comfyui_root()
        mismatched = []
        for rel, expected in sorted(HOOKED_SOURCES.items()):
            path = os.path.join(root, *rel.split("/"))
            actual = file_sha256(path) if os.path.isfile(path) else None
            if actual != expected:
                mismatched.append({"path": rel, "expected": expected, "actual": actual})
        _SOURCES_REPORT = {"match": not mismatched, "mismatched": mismatched, "checked": len(HOOKED_SOURCES)}
    return _SOURCES_REPORT


def clone_options(value: Any, _depth: int = 0) -> Any:
    """Rebuild every dict, list, tuple and set; keep leaves (tensors, modules,
    callables) by reference. An arm edits its own copy, never the real pass's
    options, at any depth. A deepcopy would copy model weights held in a
    wrapper, so leaves are shared on purpose; they are never written here."""
    if _depth > 64:
        raise TapGuardError("model_options nest deeper than 64 levels; refusing to guess what is shared")
    if isinstance(value, dict):
        out = {} if type(value) is dict else copy.copy(value)
        for key, item in value.items():
            out[key] = clone_options(item, _depth + 1)
        return out
    if type(value) is list:
        return [clone_options(item, _depth + 1) for item in value]
    if type(value) is tuple:
        return tuple(clone_options(item, _depth + 1) for item in value)
    if type(value) is set:
        return set(value)
    return value


def _host_copy(tensor: torch.Tensor) -> torch.Tensor:
    """A private CPU copy. Never a view of, and never a write to, the source."""
    return tensor.detach().to(device="cpu", copy=True).contiguous()


def bytes_equal(a: torch.Tensor, b: torch.Tensor) -> bool:
    """Bit-for-bit equality. `torch.equal` calls NaN unequal to itself and -0.0
    equal to +0.0; neither is what "unchanged" means here."""
    if a.shape != b.shape or a.dtype != b.dtype:
        return False
    a = a.detach().to("cpu").contiguous().reshape(-1)
    b = b.detach().to("cpu").contiguous().reshape(-1)
    if a.numel() == 0:
        return True
    return torch.equal(a.view(torch.uint8), b.view(torch.uint8))


def _rng_snapshot(device: torch.device | None) -> dict:
    snap: dict[str, Any] = {"torch_cpu": torch.get_rng_state(), "python": random.getstate()}
    if device is not None and device.type == "cuda":
        snap["torch_cuda"] = torch.cuda.get_rng_state(device)
    if _np is not None:
        snap["numpy"] = _np.random.get_state()
    return snap


def _rng_changed(before: dict, after: dict) -> list[str]:
    changed = []
    for key in before:
        a, b = before[key], after.get(key)
        if key in ("torch_cpu", "torch_cuda"):
            same = b is not None and torch.equal(a, b)
        elif key == "numpy":
            same = b is not None and a[0] == b[0] and bool((a[1] == b[1]).all()) and tuple(a[2:]) == tuple(b[2:])
        else:
            same = a == b
        if not same:
            changed.append(key)
    return changed


def _parts(tensor: torch.Tensor, latent_shapes=None) -> list[tuple[str, torch.Tensor]]:
    """Name the latents: a nested or packed AV latent is (video, audio)."""
    if getattr(tensor, "is_nested", False):
        pieces = list(tensor.unbind())
    elif latent_shapes is not None and len(latent_shapes) > 1:
        pieces = comfy.utils.unpack_latents(tensor, latent_shapes)
    else:
        pieces = [tensor]
    if len(pieces) == 1:
        return [("latent", pieces[0])]
    if len(pieces) == 2:
        return [("video", pieces[0]), ("audio", pieces[1])]
    return [(f"latent{i}", piece) for i, piece in enumerate(pieces)]


def _shapes(parts: list[tuple[str, torch.Tensor]]) -> dict:
    return {name: list(t.shape) for name, t in parts}


def _max_bytes() -> int:
    raw = os.environ.get("COCKPIT_TAPS_MAX_BYTES", "").strip()
    if not raw:
        return DEFAULT_MAX_BYTES
    value = int(raw)
    if value <= 0:
        raise ValueError("COCKPIT_TAPS_MAX_BYTES must be a positive byte count")
    return value


def taps_root() -> str:
    return os.path.join(folder_paths.get_output_directory(), TAPS_SUBFOLDER)


def session_name(prompt_id: str) -> str:
    """A prompt id as a directory name; an unusual id is hashed, never trusted as a path."""
    if _SAFE_ID_RE.match(prompt_id) and prompt_id not in (".", ".."):
        return prompt_id
    return "p-" + hashlib.sha256(prompt_id.encode("utf-8")).hexdigest()[:32]


def current_prompt() -> tuple[str, str]:
    ctx = get_executing_context()
    if ctx is None or not ctx.prompt_id:
        raise RuntimeError("cockpit-taps records only inside a ComfyUI prompt (no executing context)")
    return str(ctx.prompt_id), str(ctx.node_id)


def _dir_bytes(path: str) -> int:
    total = 0
    for dirpath, _dirs, files in os.walk(path):
        for name in files:
            try:
                total += os.lstat(os.path.join(dirpath, name)).st_size
            except FileNotFoundError:
                pass
    return total


def prune_sessions(root: str, keep: str, max_bytes: int) -> list[str]:
    """Delete the oldest tap sessions until the folder fits `max_bytes`.

    Only a direct child of `root` carrying this pack's session marker is ever
    removed, never a symlink, never `keep` (the prompt now running).
    """
    if not os.path.isdir(root):
        return []
    sessions = []
    total = 0
    for name in sorted(os.listdir(root)):
        path = os.path.join(root, name)
        if os.path.islink(path) or not os.path.isdir(path):
            continue
        size = _dir_bytes(path)
        total += size
        if name == keep:
            continue
        marker = os.path.join(path, SESSION_MARKER)
        if not os.path.isfile(marker) or os.path.islink(marker):
            continue
        sessions.append((os.path.getmtime(marker), name, size))
    pruned = []
    for _mtime, name, size in sorted(sessions):
        if total <= max_bytes:
            break
        shutil.rmtree(os.path.join(root, name))
        total -= size
        pruned.append(name)
    return pruned


def open_session(prompt_id: str) -> str:
    """The prompt's folder, created with its marker on first use (and the
    retention rule applied then, so a running prompt is never pruned)."""
    root = taps_root()
    name = session_name(prompt_id)
    path = os.path.join(root, name)
    if not os.path.isdir(path):
        os.makedirs(path, exist_ok=True)
        with open(os.path.join(path, SESSION_MARKER), "w", encoding="utf-8") as handle:
            json.dump({"schema": SCHEMA, "promptId": prompt_id, "createdAt": time.time()}, handle)
        prune_sessions(root, name, _max_bytes())
    return path


def _atomic_json(path: str, payload: dict) -> None:
    tmp = path + ".partial"
    with open(tmp, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=1, sort_keys=True)
    os.replace(tmp, path)


class _Stream:
    """One recorder: `<session>/<label>/<stream>/NAME.safetensors` plus index.json."""

    def __init__(self, session_dir: str, label: str, stream: str, header: dict):
        self.session_dir = session_dir
        self.dir = os.path.join(session_dir, label, stream)
        if os.path.isdir(self.dir) and os.listdir(self.dir):
            raise RuntimeError(
                f"label {label!r} already recorded {stream!r} in this prompt; give every tap and guider its own label"
            )
        os.makedirs(self.dir, exist_ok=True)
        self.label = label
        self.stream = stream
        self.header = dict(header)
        self.files: list[dict] = []
        self.complete = False
        self._write_index()

    def write(self, name: str, tensors: dict[str, torch.Tensor], meta: dict) -> dict:
        path = os.path.join(self.dir, name + ".safetensors")
        tmp = path + ".partial"
        metadata = {"schema": SCHEMA, "pack": PACK_SHA256, "label": self.label, "stream": self.stream}
        for key, value in meta.items():
            metadata[key] = value if isinstance(value, str) else json.dumps(value, sort_keys=True)
        try:
            save_file(tensors, tmp, metadata=metadata)
            os.replace(tmp, path)
        finally:
            if os.path.exists(tmp):
                os.remove(tmp)
        rel = os.path.relpath(path, os.path.dirname(self.session_dir)).replace(os.sep, "/")
        entry = {
            "name": name,
            "path": rel,
            "sha256": file_sha256(path),
            "bytes": os.path.getsize(path),
            "tensors": {key: {"shape": list(t.shape), "dtype": str(t.dtype).replace("torch.", "")} for key, t in tensors.items()},
            **{key: value for key, value in meta.items() if key in ("step", "eval", "sigma", "arm")},
        }
        self.files.append(entry)
        self._write_index()
        return entry

    def finish(self, complete: bool, extra: dict | None = None) -> None:
        self.complete = complete
        if extra:
            self.header.update(extra)
        self._write_index()

    def _write_index(self) -> None:
        _atomic_json(
            os.path.join(self.dir, "index.json"),
            {**self.header, "schema": SCHEMA, "pack": PACK_SHA256, "label": self.label, "stream": self.stream,
             "complete": self.complete, "files": self.files},
        )


def _step_of(timestep: torch.Tensor, model_options: dict) -> int | None:
    sigmas = model_options.get("transformer_options", {}).get("sample_sigmas")
    if sigmas is None:
        return None
    sigma = float(timestep.reshape(-1)[0])
    for index, value in enumerate(sigmas.reshape(-1).tolist()):
        if value == sigma:
            return index
    return None


def _options_summary(model_options: dict) -> dict:
    """What else rides in model_options: a reader decides whether an arm shared
    something stateful with the real pass (a caching wrapper would)."""
    to = model_options.get("transformer_options", {})
    return {
        "modelOptionsKeys": sorted(str(k) for k in model_options.keys()),
        "transformerOptionsKeys": sorted(str(k) for k in to.keys()),
        "wrapperKeys": sorted(str(k) for k in to.get("wrappers", {}).keys()) if isinstance(to.get("wrappers"), dict) else [],
        "postCfgFunctions": len(model_options.get("sampler_post_cfg_function", []) or []),
        "preCfgFunctions": len(model_options.get("sampler_pre_cfg_function", []) or []),
    }


# ---------------------------------------------------------------- LatentTap


class TappedGuider:
    """A GUIDER that records every step through the sampler's own callback.

    It holds the guider it wraps and forwards everything; only `sample()` is
    its own, and all that adds is a callback that copies x0 and x to the host
    before calling the callback it was given with the same objects.
    """

    def __init__(self, inner, label: str):
        self._cockpit_inner = inner
        self._cockpit_label = label

    def __getattr__(self, name):
        if name.startswith("_cockpit_"):
            raise AttributeError(name)
        return getattr(self._cockpit_inner, name)

    def sample(self, noise, latent_image, sampler, sigmas, denoise_mask=None, callback=None, disable_pbar=False, seed=None):
        prompt_id, node_id = current_prompt()
        session = open_session(prompt_id)
        sigma_list = [float(s) for s in sigmas.detach().reshape(-1).cpu().tolist()]
        stream = _Stream(session, self._cockpit_label, "tap", {
            "kind": "tap",
            "promptId": prompt_id,
            "samplerNode": node_id,
            "sigmas": sigma_list,
            "seed": seed,
            "meaning": {
                "x0": "the sampler's denoised guess at the step, after the denoise mask (sampler space)",
                "x": "the sampler state entering the step (sampler space)",
                "final": "the samples the sampler returned (after process_latent_out)",
            },
        })

        def tap_callback(step, x0, x, total_steps):
            tensors = {}
            shapes = {}
            for key, value in (("x0", x0), ("x", x)):
                parts = _parts(value)
                shapes[key] = _shapes(parts)
                for part, tensor in parts:
                    tensors[f"{key}/{part}"] = _host_copy(tensor)
            sigma = sigma_list[step] if 0 <= step < len(sigma_list) else None
            stream.write(f"step-{step:03d}", tensors, {"step": step, "sigma": sigma, "totalSteps": total_steps, "shapes": shapes})
            if callback is not None:
                return callback(step, x0, x, total_steps)
            return None

        ok = False
        try:
            out = self._cockpit_inner.sample(
                noise, latent_image, sampler, sigmas,
                denoise_mask=denoise_mask, callback=tap_callback, disable_pbar=disable_pbar, seed=seed,
            )
            parts = _parts(out)
            stream.write("final", {f"samples/{part}": _host_copy(t) for part, t in parts}, {"shapes": _shapes(parts)})
            ok = True
            return out
        finally:
            stream.finish(ok)


# ---------------------------------------------------------------- ObservingGuider


def parse_blocks(text: str) -> tuple[int, ...]:
    return tuple(sorted({int(b) for b in re.findall(r"\d+", text or "")}))


def _refuse_cond_extras(cond: list, what: str) -> None:
    """An arm's conditioning is processed apart from the real pass's; anything
    that needs loading or hook bookkeeping with the real conds is refused."""
    for entry in cond:
        options = entry[1] if isinstance(entry, (list, tuple)) else entry
        for key in ("control", "gligen", "hooks"):
            if key in options:
                raise ValueError(f"{what} carries {key!r}; an arm conditioning may hold only text (and its frame rate)")


class ObservingGuider(comfy.samplers.CFGGuider):
    """CFGGuider whose predict_noise returns production's prediction, untouched,
    after recording it and each requested arm."""

    def __init__(self, model_patcher):
        super().__init__(model_patcher)
        self.label = "observer"
        self.arms: tuple[str, ...] = ()
        self.probe_blocks: tuple[int, ...] = ()
        self.real_pass = REAL_PASS_ALONE
        self.record_real = True
        self._arm_original_conds: dict = {}
        self._arm_conds: dict = {}
        self._streams = None
        self._eval = 0
        self._batch_sizes: list[list[int]] = []

    def configure(self, *, label: str, arms: tuple[str, ...], probe_blocks: tuple[int, ...],
                  real_pass: str = REAL_PASS_ALONE, record_real: bool = True, unprompted=None) -> None:
        if not _LABEL_RE.match(label or ""):
            raise ValueError("label must be 1-40 letters, digits, '-' or '_', starting with a letter or digit")
        unknown = [arm for arm in arms if arm not in ARMS]
        if unknown:
            raise ValueError(f"unknown arm(s) {unknown}; known: {list(ARMS)}")
        arms = tuple(arm for arm in ARMS if arm in arms)
        if "unprompted" in arms and unprompted is None:
            raise ValueError("the UNPROMPTED arm needs its `unprompted` conditioning wired (empty text through the same LTXVConditioning)")
        if "probe" in arms and not probe_blocks:
            raise ValueError("the PROBE arm needs at least one block index")
        if real_pass not in (REAL_PASS_ALONE, REAL_PASS_BREAK_TEST):
            raise ValueError(f"real_pass must be {REAL_PASS_ALONE!r} or {REAL_PASS_BREAK_TEST!r}")
        if real_pass == REAL_PASS_BREAK_TEST and not any(arm in TEXT_ARMS for arm in arms):
            raise ValueError("the break-test batches the real pass with a TEXT arm; select UNPROMPTED or NEGATIVE")
        self.label = label
        self.arms = arms
        self.probe_blocks = probe_blocks
        self.real_pass = real_pass
        self.record_real = bool(record_real)
        self._arm_original_conds = {}
        if unprompted is not None and "unprompted" in arms:
            _refuse_cond_extras(unprompted, "the unprompted conditioning")
            self._arm_original_conds["unprompted"] = comfy.sampler_helpers.convert_cond(unprompted)
        self._arm_conds = {}
        self._streams = None

    # -- sampling lifecycle ------------------------------------------------

    def _validate_for(self, latent_image) -> None:
        diffusion_model = self.model_patcher.model.diffusion_model
        av_latent = getattr(latent_image, "is_nested", False) and len(latent_image.unbind()) >= 2
        for arm in ("deaf", "mute"):
            if arm in self.arms:
                if not av_latent:
                    raise ValueError(f"the {arm.upper()} arm needs an audio-video latent; this one has no audio stream")
                if type(diffusion_model).__name__ != "LTXAVModel":
                    raise ValueError(f"the {arm.upper()} arm switches LTXAV cross-attention; this model is {type(diffusion_model).__name__}")
        if "probe" in self.arms:
            if type(diffusion_model).__name__ != "LTXAVModel":
                raise ValueError(f"PROBE uses LTXAV's stg_self_attn_blocks; this model is {type(diffusion_model).__name__}")
            count = len(diffusion_model.transformer_blocks)
            bad = [b for b in self.probe_blocks if b >= count]
            if bad:
                raise ValueError(f"PROBE block(s) {bad} do not exist; the model has {count} blocks (0-{count - 1})")

    def sample(self, noise, latent_image, sampler, sigmas, denoise_mask=None, callback=None, disable_pbar=False, seed=None):
        self._validate_for(latent_image)
        prompt_id, node_id = current_prompt()
        session = open_session(prompt_id)
        sigma_list = [float(s) for s in sigmas.detach().reshape(-1).cpu().tolist()]
        header = {
            "kind": "guider",
            "promptId": prompt_id,
            "samplerNode": node_id,
            "sigmas": sigma_list,
            "seed": seed,
            "cfg": float(self.cfg),
            "arms": list(self.arms),
            "probeBlocks": list(self.probe_blocks),
            "realPass": self.real_pass,
            "oneStep": "each arm sees the real trajectory's x and never feeds back",
            "options": _options_summary(self.model_options),
        }
        names = (["real"] if self.record_real else []) + list(self.arms)
        self._streams = {
            name: _Stream(session, self.label, f"arm-{name}", {**header, "arm": name, "armKind": ARM_KIND[name], "armMeaning": ARM_MEANING[name]})
            for name in names
        }
        self._eval = 0
        self._batch_sizes: list[list[int]] = []
        ok = False
        try:
            out = super().sample(noise, latent_image, sampler, sigmas, denoise_mask=denoise_mask, callback=callback, disable_pbar=disable_pbar, seed=seed)
            ok = True
            return out
        finally:
            extra = {"evals": self._eval}
            if self.real_pass == REAL_PASS_BREAK_TEST:
                extra["breakTestForwardBatchSizes"] = self._batch_sizes
            for stream in self._streams.values():
                stream.finish(ok, extra)
            self._streams = None

    def inner_sample(self, noise, latent_image, device, sampler, sigmas, denoise_mask, callback, disable_pbar, seed, latent_shapes=None):
        # The arm conds get the same process_conds call production gives
        # self.conds (samplers.py:1223-1226), on their own dict.
        self._arm_conds = {}
        if self._arm_original_conds:
            processed_latent = latent_image
            if processed_latent is not None and torch.count_nonzero(processed_latent) > 0:
                processed_latent = self.inner_model.process_latent_in(processed_latent)
            conds = {key: [c.copy() for c in value] for key, value in self._arm_original_conds.items()}
            self._arm_conds = comfy.samplers.process_conds(
                self.inner_model, noise, conds, device, processed_latent, denoise_mask, seed, latent_shapes=latent_shapes
            )
        try:
            return super().inner_sample(noise, latent_image, device, sampler, sigmas, denoise_mask, callback, disable_pbar, seed, latent_shapes=latent_shapes)
        finally:
            self._arm_conds = {}

    # -- the prediction ----------------------------------------------------

    def predict_noise(self, x, timestep, model_options={}, seed=None):
        if self._streams is None:
            # Not inside this guider's own sample(): behave exactly like CFGGuider.
            return super().predict_noise(x, timestep, model_options, seed)
        batched = {}
        if self.real_pass == REAL_PASS_BREAK_TEST:
            real, batched = self._batched_real(x, timestep, model_options, seed)
        else:
            real = super().predict_noise(x, timestep, model_options, seed)

        eval_index = self._eval
        self._eval += 1
        real_host = _host_copy(real)
        x_host = _host_copy(x)
        rng_before = _rng_snapshot(x.device)

        self._observe(eval_index, x, timestep, model_options, seed, real, real_host, batched)

        self._assert_untouched(real, real_host, x, x_host, rng_before)
        return real

    def _observe(self, eval_index, x, timestep, model_options, seed, real, real_host, batched) -> None:
        meta = {"eval": eval_index, "step": _step_of(timestep, model_options), "sigma": float(timestep.reshape(-1)[0])}
        shapes = getattr(self.inner_model, "latent_shapes", None)
        if self.record_real:
            self._save("real", real_host, shapes, meta)
        for arm in self.arms:
            if arm in batched:
                pred = batched[arm]
            else:
                pred = self._run_arm(arm, x, timestep, model_options, seed)
            self._save(arm, _host_copy(pred), shapes, meta)
            del pred

    def _save(self, name: str, host_tensor: torch.Tensor, latent_shapes, meta: dict) -> None:
        parts = _parts(host_tensor, latent_shapes)
        tensors = {f"pred/{part}": t.contiguous().clone() for part, t in parts}
        self._streams[name].write(f"eval-{meta['eval']:03d}", tensors, {**meta, "arm": name, "shapes": _shapes(parts)})

    def _run_arm(self, arm, x, timestep, model_options, seed):
        positive = self.conds.get("positive", None)
        negative = self.conds.get("negative", None)
        options = clone_options(model_options)
        transformer_options = options.setdefault("transformer_options", {})
        cond = positive
        if arm == "deaf":
            transformer_options["a2v_cross_attn"] = False
        elif arm == "mute":
            transformer_options["v2a_cross_attn"] = False
        elif arm == "probe":
            transformer_options["stg_self_attn_blocks"] = frozenset(self.probe_blocks)
        elif arm == "unprompted":
            cond = self._arm_conds["unprompted"]
        elif arm == "negative":
            cond = negative
        else:  # pragma: no cover - configure() refuses unknown arms
            raise ValueError(arm)
        return comfy.samplers.sampling_function(self.inner_model, x, timestep, negative, cond, self.cfg, model_options=options, seed=seed)

    def _batched_real(self, x, timestep, model_options, seed):
        """BREAK-TEST ONLY: the real cond and the first text arm in ONE forward.

        This is the mistake the parity gate exists to catch. The forward batch
        sizes are recorded so a harness can tell a break-test that batched from
        one that ComfyUI declined to batch (which proves nothing)."""
        if not math.isclose(self.cfg, 1.0):
            raise ValueError("the break-test mirrors production's cfg-1 path; this guider's cfg is not 1")
        for key in ("sampler_calc_cond_batch_function", "sampler_pre_cfg_function"):
            if model_options.get(key):
                raise ValueError(f"the break-test does not reproduce {key}; refusing rather than guessing")
        arm = next(a for a in self.arms if a in TEXT_ARMS)
        positive = self.conds.get("positive", None)
        arm_cond = self._arm_conds["unprompted"] if arm == "unprompted" else self.conds.get("negative", None)
        sizes: list[int] = []
        options = clone_options(model_options)
        previous = options.get("model_function_wrapper")

        def count_batch(apply_model, args):
            sizes.append(int(args["input"].shape[0]))
            if previous is not None:
                return previous(apply_model, args)
            return apply_model(args["input"], args["timestep"], **args["c"])

        options["model_function_wrapper"] = count_batch
        cond_pred, arm_pred = comfy.samplers.calc_cond_batch(self.inner_model, [positive, arm_cond], x, timestep, options)
        zeros = torch.zeros_like(cond_pred)
        real = comfy.samplers.cfg_function(self.inner_model, cond_pred, zeros, self.cfg, x, timestep, model_options=model_options, cond=positive, uncond=None)
        arm_out = comfy.samplers.cfg_function(self.inner_model, arm_pred, zeros, self.cfg, x, timestep, model_options=model_options, cond=arm_cond, uncond=None)
        self._batch_sizes.append(sizes)
        return real, {arm: arm_out}

    def _assert_untouched(self, real, real_host, x, x_host, rng_before) -> None:
        if not bytes_equal(real_host, real):
            raise TapGuardError("an arm changed the real prediction; this take is not its untapped twin")
        if not bytes_equal(x_host, x):
            raise TapGuardError("an arm changed the sampler state x; this take is not its untapped twin")
        changed = _rng_changed(rng_before, _rng_snapshot(x.device))
        if changed:
            raise TapGuardError(f"an arm consumed random numbers ({', '.join(changed)}); the take could diverge from its twin")


# ---------------------------------------------------------------- manifest


def collect_manifest(prompt_id: str) -> dict:
    """Every file this prompt's taps and guiders wrote, re-hashed from disk."""
    name = session_name(prompt_id)
    root = taps_root()
    session = os.path.join(root, name)
    streams = []
    files = []
    problems = []
    if os.path.isdir(session):
        for label in sorted(os.listdir(session)):
            label_dir = os.path.join(session, label)
            if label.startswith(".") or not os.path.isdir(label_dir) or os.path.islink(label_dir):
                continue
            for stream in sorted(os.listdir(label_dir)):
                index_path = os.path.join(label_dir, stream, "index.json")
                if not os.path.isfile(index_path):
                    continue
                with open(index_path, "r", encoding="utf-8") as handle:
                    index = json.load(handle)
                if not index.get("complete"):
                    problems.append(f"{label}/{stream} did not finish")
                summary = {k: v for k, v in index.items() if k != "files"}
                summary["fileCount"] = len(index.get("files", []))
                streams.append(summary)
                for entry in index.get("files", []):
                    path = os.path.join(root, *entry["path"].split("/"))
                    actual = file_sha256(path) if os.path.isfile(path) else None
                    ok = actual == entry["sha256"] and os.path.getsize(path) == entry["bytes"]
                    if not ok:
                        problems.append(f"{entry['path']} does not match what was written")
                    files.append({**entry, "label": label, "stream": stream, "verified": ok})
    if not streams:
        problems.append("no tap or guider recorded under this prompt (a cached sampler records nothing)")
    return {
        "schema": SCHEMA,
        "pack": {"name": PACK_NAME, "sha256": PACK_SHA256},
        "promptId": prompt_id,
        "session": name,
        "comfyuiSources": hooked_sources_report(),
        "retentionMaxBytes": _max_bytes(),
        "verified": not problems,
        "problems": problems,
        "streams": streams,
        "files": files,
        "totalBytes": sum(f["bytes"] for f in files),
    }


def write_manifest(prompt_id: str) -> tuple[dict, dict]:
    manifest = collect_manifest(prompt_id)
    session = os.path.join(taps_root(), manifest["session"])
    os.makedirs(session, exist_ok=True)
    path = os.path.join(session, "manifest.json")
    _atomic_json(path, manifest)
    return manifest, {"sha256": file_sha256(path), "bytes": os.path.getsize(path)}


def ui_entries(manifest: dict, manifest_file: dict) -> list[dict]:
    """The history declaration: /view-servable names plus the sha to check."""
    out = [{
        "filename": "manifest.json",
        "subfolder": f"{TAPS_SUBFOLDER}/{manifest['session']}",
        "type": "output",
        "kind": "manifest",
        "sha256": manifest_file["sha256"],
        "bytes": manifest_file["bytes"],
        "verified": manifest["verified"],
    }]
    for entry in manifest["files"]:
        folder, _, filename = entry["path"].rpartition("/")
        out.append({
            "filename": filename,
            "subfolder": f"{TAPS_SUBFOLDER}/{folder}",
            "type": "output",
            "kind": "tensor",
            "label": entry["label"],
            "stream": entry["stream"],
            "sha256": entry["sha256"],
            "bytes": entry["bytes"],
            "verified": entry["verified"],
            **{k: entry[k] for k in ("step", "eval", "sigma", "arm") if k in entry},
        })
    return out


# ---------------------------------------------------------------- the nodes

_DESCRIPTION_TAIL = f" (cockpit-taps pack sha256:{PACK_SHA256})"


class CockpitLatentTap:
    DESCRIPTION = ("Records the sampler's per-step guess (x0) and state (x) for every frame, video and audio, "
                   "and the final samples, as declared outputs. Changes no tensor the sampler uses." + _DESCRIPTION_TAIL)
    CATEGORY = "cockpit/taps"
    RETURN_TYPES = ("GUIDER",)
    FUNCTION = "tap"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {
            "guider": ("GUIDER",),
            "label": ("STRING", {"default": "stage1", "tooltip": "Unique per sampler in the graph, e.g. stage1 / stage2."}),
        }}

    def tap(self, guider, label):
        if not _LABEL_RE.match(label or ""):
            raise ValueError("label must be 1-40 letters, digits, '-' or '_', starting with a letter or digit")
        return (TappedGuider(guider, label),)


class CockpitObservingGuider:
    DESCRIPTION = ("A CFG guider that returns production's prediction unchanged and records it, then runs each "
                   "selected arm alone, one at a time, with no random numbers. No arm selected: a pure observer."
                   + _DESCRIPTION_TAIL)
    CATEGORY = "cockpit/taps"
    RETURN_TYPES = ("GUIDER",)
    FUNCTION = "get_guider"

    @classmethod
    def INPUT_TYPES(cls):
        return {
            "required": {
                "model": ("MODEL",),
                "positive": ("CONDITIONING",),
                "negative": ("CONDITIONING",),
                "cfg": ("FLOAT", {"default": 1.0, "min": 0.0, "max": 100.0, "step": 0.1, "round": 0.01}),
                "label": ("STRING", {"default": "stage1"}),
                "arm_deaf": ("BOOLEAN", {"default": False, "tooltip": ARM_MEANING["deaf"]}),
                "arm_mute": ("BOOLEAN", {"default": False, "tooltip": ARM_MEANING["mute"]}),
                "arm_unprompted": ("BOOLEAN", {"default": False, "tooltip": ARM_MEANING["unprompted"]}),
                "arm_negative": ("BOOLEAN", {"default": False, "tooltip": ARM_MEANING["negative"]}),
                "arm_probe": ("BOOLEAN", {"default": False, "tooltip": ARM_MEANING["probe"]}),
                "probe_blocks": ("STRING", {"default": "29", "tooltip": "Transformer block indices for PROBE (the vendor STG default is 29)."}),
                "record_real": ("BOOLEAN", {"default": True}),
                "real_pass": ([REAL_PASS_ALONE, REAL_PASS_BREAK_TEST], {"default": REAL_PASS_ALONE}),
            },
            "optional": {
                "unprompted": ("CONDITIONING", {"tooltip": "Empty text through the same conditioning nodes as the prompt; needed by UNPROMPTED."}),
            },
        }

    def get_guider(self, model, positive, negative, cfg, label, arm_deaf, arm_mute, arm_unprompted, arm_negative,
                   arm_probe, probe_blocks, record_real, real_pass, unprompted=None):
        selected = {"deaf": arm_deaf, "mute": arm_mute, "unprompted": arm_unprompted, "negative": arm_negative, "probe": arm_probe}
        guider = ObservingGuider(model)
        guider.set_conds(positive, negative)
        guider.set_cfg(cfg)
        guider.configure(
            label=label,
            arms=tuple(arm for arm in ARMS if selected[arm]),
            probe_blocks=parse_blocks(probe_blocks),
            real_pass=real_pass,
            record_real=record_real,
            unprompted=unprompted,
        )
        return (guider,)


class CockpitTapManifest:
    DESCRIPTION = ("Re-hashes every file this prompt's taps and guiders wrote and declares them, with the manifest, "
                   "to the prompt's history." + _DESCRIPTION_TAIL)
    CATEGORY = "cockpit/taps"
    RETURN_TYPES = ()
    OUTPUT_NODE = True
    FUNCTION = "declare"

    @classmethod
    def INPUT_TYPES(cls):
        return {"required": {"samples": ("LATENT", {"tooltip": "The last tapped sampler's output: orders this after it."})}}

    @classmethod
    def IS_CHANGED(cls, samples):
        return float("nan")  # always runs: the declaration belongs to THIS prompt

    def declare(self, samples):
        prompt_id, _node_id = current_prompt()
        manifest, manifest_file = write_manifest(prompt_id)
        return {"ui": {"cockpit_taps": ui_entries(manifest, manifest_file)}}


NODE_CLASS_MAPPINGS = {
    "CockpitLatentTap": CockpitLatentTap,
    "CockpitObservingGuider": CockpitObservingGuider,
    "CockpitTapManifest": CockpitTapManifest,
}
NODE_DISPLAY_NAME_MAPPINGS = {
    "CockpitLatentTap": "Cockpit Latent Tap",
    "CockpitObservingGuider": "Cockpit Observing Guider",
    "CockpitTapManifest": "Cockpit Tap Manifest",
}
