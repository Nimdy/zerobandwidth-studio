# ComfyUI Setup Todo

Created: 2026-07-02

Context: the cockpit already has a local WSL/RTX 5090 ComfyUI setup path. The
Colab notebook is useful as a reference, but it is not currently aligned with
the app's real Z-Image/WAN render stack or the local Blackwell configuration.

## Recommended Path

- [ ] Keep local WSL ComfyUI as the canonical render backend for now.
- [ ] Treat the Colab notebook as an experimental remote-worker recipe, not the
      source of truth for installation.
- [ ] Add a ComfyUI stack manifest that lists:
  - Required models for Z-Image, WAN motion, WAN lip-sync, and optional SAM3.
  - Required custom nodes.
  - Expected model folders.
  - Recommended PyTorch/CUDA install target for the machine.
  - Launch flags and environment variables.
- [ ] Update `ComfyUI/setup.sh` against current upstream ComfyUI guidance:
  - Manager is now built into ComfyUI for manual installs and enabled with
    `--enable-manager`.
  - Make the PyTorch CUDA index configurable.
  - Install matched `torch`, `torchvision`, and `torchaudio`.
  - Keep RTX 5090/Blackwell CUDA 12.8+ support explicit.
- [ ] Add a post-install validation command that checks:
  - ComfyUI health.
  - Registered node types.
  - Required model files.
  - Stage template contracts.
  - SAM3 capability readiness.
- [ ] Consider a Render Backend / Setup page in the app:
  - Current `COMFY_URL`.
  - Online/offline status.
  - GPU/system stats.
  - Template readiness.
  - Missing model/node report.
  - Copyable setup commands.

## Colab / Remote Backend Notes

- [ ] Refresh the Colab notebook before relying on it:
  - Replace the old CUDA 12.1 PyTorch install.
  - Remove SD1.5 default downloads or move them behind optional examples.
  - Add the actual Z-Image/WAN/SAM3 model checklist.
  - Document tunnel/security limits clearly.
- [ ] Do not expect remote/Colab ComfyUI to work by only changing `COMFY_URL`.
      The cockpit currently writes directly to local ComfyUI input/output paths.
- [ ] Before remote backends are first-class, add a remote IO adapter:
  - Upload generated keyframes/audio slices to remote ComfyUI input.
  - Fetch remote outputs through `/view`.
  - Avoid local `promoteToInput` assumptions for remote runs.

## Performance-Control Template Roadmap

- [ ] Add a dedicated performance-control ComfyUI template instead of stretching
      the current `wan22-s2v` graph beyond its patch points.
- [ ] Template inputs should expose explicit app-controlled slots:
  - Vocal/audio driver.
  - Identity reference image.
  - Pose/OpenPose or equivalent body guide.
  - Depth/edge guide for camera and scene geometry.
  - Optional face/lip refinement pass for close shots.
  - Output prefix, seed, fps, frame count, and resolution.
- [ ] Add a new stage contract in `lib/comfy/pipeline-controls.ts` and
      `lib/comfy/stage-contract.ts` once the graph exists, so template validation
      catches missing control nodes before queueing.
- [ ] Keep short-form S2V as the reliable fallback; use the richer graph for
      longer walking/singing, multi-angle performance, and dialogue staging.

## Current Concern

The app is local-filesystem-aware today. `COMFY_URL` controls API calls, but
audio slices, keyframe promotion, uploads, and output storage still assume local
`~/ComfyUI/input` and `~/ComfyUI/output`. Solve that before making Colab or any
remote host a supported render target.
