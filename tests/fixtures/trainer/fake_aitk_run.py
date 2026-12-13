#!/usr/bin/env python3
"""A stand-in for ai-toolkit's run.py (ecee894) that never touches a GPU.

The Cockpit's tests put this file where ai-toolkit's src/run.py sits, so the
backend launches exactly the argv it launches on the Spark
(`<venv>/bin/python run.py <config.json>`) and the supervisor reads what the
real trainer prints. The formats are ai-toolkit's own, copied from the G0 log
(~/work/zb-studio/trainers/smoke-ladder/results/ladder-20260928-073107 on the
Spark) and from BaseSDTrainProcess.py:
  - load lines ("Loading LTX-2.5 model", "Loading transformer from ...", "Model Loaded");
  - the ToolkitProgressBar bar on stderr, "\\r"-separated, two redraws per step
    (set_postfix_str, then update), "{name}:  10%|█         | 3/30 [00:12<01:48,  4.06s/it, lr: 1.0e-04 loss: 5.140e-01]";
  - "Saving at step N" / "Saved checkpoint to <root>/<name>_<N:09d>.safetensors" /
    "Saved optimizer to <root>/optimizer.pt", at iteration N % save_every == 0 when N is not the start step;
  - the end-of-loop save "<root>/<name>.safetensors";
  - resume: the newest <name>*.safetensors in the save root, its metadata step,
    "Found step N in metadata, starting from there", the bar starting at N;
  - SIGINT: run.py's KeyboardInterrupt branch prints "Job stopped" and exits 0.

  - previews, when the config's train.disable_sampling is false and its sample
    block lists samples (BaseSDTrainProcess.py 2467-2476, 2545-2560, 2701-2730,
    2813-2816; toolkit/config_modules.py GenerateImageConfig; base_model.py 454-790):
    "Skipping first sample due to config setting" when skip_first_sample or
    disable_sampling, else "Generating baseline samples before training" and a
    step-0 sample before the loop (a fresh run only: step_num <= 1); in the loop,
    at a step that is not the start step, the save first and THEN the sample when
    step % sample_every == 0; after the loop the final save and then sample(steps).
    Each sample runs tqdm "Generating Samples: k/n" on stderr, and each still is
    written into samples/.tmp/ and renamed into samples/ as
    "<ms>__<step:09d>_<i>.png" (count unpadded, max_count 0), with its 300x300
    thumb in samples/.thumbs/. The prompt goes through GenerateImageConfig's own
    parse (strip, split on "--" for flags; seed -1 is random) and the parsed
    prompt and seed are written into the PNG's tEXt chunks "fake-prompt" and
    "fake-seed", so a test can read what the sampler would have read.

Knobs, from the JSON in $FAKE_AITK: step_s, load_s, scenario (ok, stubborn,
oom-at, exit-error, leak, hang-load), at (the step a scenario fires at),
meminfo (a file whose MemAvailable this "trainer" lowers for the leak scenario),
optimizer_s (how long after a checkpoint's line its optimizer file lands),
sample_s (how long one preview still takes); ffmpeg (a binary: with it, a sample block
asking for num_frames > 1 is written as an mp4 of that many frames, as ai-toolkit's LTX2
generate_single_image does through encode_video, ltx2.py 629-635 and 91-103).
"""
import json
import os
import random
import signal
import struct
import subprocess
import sys
import time
import zlib

KNOBS = json.loads(os.environ.get("FAKE_AITK") or "{}")
STEP_S = float(KNOBS.get("step_s", 0.05))
LOAD_S = float(KNOBS.get("load_s", 0.2))
# The optimizer is written after the checkpoint line, as in BaseSDTrainProcess.save (G0: 0.8 s later at x1).
OPTIMIZER_S = float(KNOBS.get("optimizer_s", 0.3))
SAMPLE_S = float(KNOBS.get("sample_s", 0.02))
SCENARIO = KNOBS.get("scenario", "ok")
AT = int(KNOBS.get("at", 3))


def out(s):
    sys.stdout.write(s + "\n")
    sys.stdout.flush()


def err(s):
    sys.stderr.write(s)
    sys.stderr.flush()


def lora(path, step):
    hdr, off = {}, 0
    for b in range(2):
        for m in (".attn1.to_q", ".attn1.to_k", ".attn1.to_v", ".attn1.to_out.0", ".attn2.to_q", ".attn2.to_k",
                  ".attn2.to_v", ".attn2.to_out.0", ".ff.net.0.proj", ".ff.net.2"):
            for k, sh in ((f"diffusion_model.transformer_blocks.{b}{m}.lora_A.weight", [32, 64]),
                          (f"diffusion_model.transformer_blocks.{b}{m}.lora_B.weight", [64, 32])):
                hdr[k] = {"dtype": "BF16", "shape": sh, "data_offsets": [off, off + 4096]}
                off += 4096
    hdr["__metadata__"] = {"training_info": json.dumps({"step": step}), "format": "pt"}
    h = json.dumps(hdr).encode()
    h += b" " * ((8 - len(h) % 8) % 8)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".partial"
    with open(tmp, "wb") as f:
        f.write(struct.pack("<Q", len(h)))
        f.write(h)
        f.write(bytes([step % 251]) * off)
    os.replace(tmp, path)


def meta_step(path):
    with open(path, "rb") as f:
        n = struct.unpack("<Q", f.read(8))[0]
        hdr = json.loads(f.read(n))
    return json.loads(hdr["__metadata__"]["training_info"])["step"]


def lower_memavailable(gib):
    path = KNOBS.get("meminfo")
    if not path:
        return
    with open(path, "w") as f:
        f.write(f"MemTotal:       {128 * 1024 * 1024} kB\nMemAvailable:   {int(gib * 1024 * 1024)} kB\nSwapFree:       {16 * 1024 * 1024} kB\n")


def png(path, width, height, rgb, text):
    """A real PNG of one colour, with tEXt chunks (the fake's record of what its sampler read)."""
    def chunk(kind, data):
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    row = b"\x00" + bytes(rgb) * width
    body = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0))
    for key, value in text.items():
        body += chunk(b"tEXt", key.encode("latin-1") + b"\x00" + value.encode("utf-8"))
    body += chunk(b"IDAT", zlib.compress(row * height, 6)) + chunk(b"IEND", b"")
    with open(path, "wb") as f:
        f.write(body)


def parse_prompt(prompt, seed):
    """GenerateImageConfig._process_prompt_string (config_modules.py): strip, then "--" starts a flag."""
    prompt = (prompt or "").strip()
    parts = prompt.split("--")
    parsed = parts[0].strip()
    for split in parts[1:]:
        flag = split.split(" ")[0].strip()
        content = split[len(flag):].strip()
        if flag in ("d", "seed"):
            seed = int(content)
    if seed == -1:
        seed = random.randint(0, 2 ** 32 - 1)
    return parsed, seed


def sample(root, sample_cfg, step):
    """BaseSDTrainProcess.sample(step) -> base_model.generate_images: one still per listed sample."""
    items = sample_cfg.get("samples") or []
    n = len(items)
    folder = os.path.join(root, "samples")
    tmp = os.path.join(folder, ".tmp")
    thumbs = os.path.join(folder, ".thumbs")
    os.makedirs(tmp, exist_ok=True)
    os.makedirs(thumbs, exist_ok=True)
    width = int(sample_cfg.get("width", 512))
    height = int(sample_cfg.get("height", 512))
    width, height = max(64, width - width % 8), max(64, height - height % 8)
    ext = sample_cfg.get("format", "jpg")
    frames = int(sample_cfg.get("num_frames", 1) or 1)
    ffmpeg = KNOBS.get("ffmpeg")
    if frames > 1 and ffmpeg:
        ext = "mp4"
    t0 = time.time()
    err(f"\rGenerating Samples:   0%|          | 0/{n} [00:00<?, ?it/s]")
    for i, item in enumerate(items):
        time.sleep(SAMPLE_S)
        prompt, seed = parse_prompt(item.get("prompt"), item.get("seed", -1) if item.get("seed") is not None else -1)
        name = f"{int(time.time() * 1000)}__{step:09d}_{i}.{ext}"
        rgb = ((step * 7 + i * 53) % 256, (seed or 0) % 256, (i * 91 + 17) % 256)
        if ext == "mp4":
            # A clip of one colour, the prompt and seed in its metadata (what the fake's sampler read).
            subprocess.run([ffmpeg, "-hide_banner", "-nostdin", "-loglevel", "error", "-y",
                            "-f", "lavfi", "-i", "color=c=0x%02x%02x%02x:size=%dx%d:rate=24" % (rgb + (width, height)),
                            "-frames:v", str(frames), "-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "0",
                            "-metadata", "comment=" + json.dumps({"fake-prompt": prompt, "fake-seed": str(seed)}),
                            "-f", "mp4", os.path.join(tmp, name)], check=True)
        else:
            png(os.path.join(tmp, name), width, height, rgb, {"fake-prompt": prompt, "fake-seed": str(seed), "fake-step": str(step)})
        png(os.path.join(tmp, name + ".thumb"), 30, 30, rgb, {})
        os.replace(os.path.join(tmp, name + ".thumb"), os.path.join(thumbs, name + ".jpg"))
        os.replace(os.path.join(tmp, name), os.path.join(folder, name))
        k = i + 1
        filled = "█" * (k * 10 // n)
        elapsed = time.time() - t0
        err(f"\rGenerating Samples: {int(100 * k / n):3d}%|{filled:<10}| {k}/{n} [{fmt(elapsed)}<{fmt(elapsed / k * (n - k))}, {elapsed / k:6.2f}s/it]")
    err("\n")
    out("")


def fmt(seconds):
    seconds = int(seconds)
    return f"{seconds // 60:02d}:{seconds % 60:02d}"


def main():
    config_path = sys.argv[1]
    with open(config_path) as f:
        config = json.load(f)
    name = config["config"]["name"]
    process = config["config"]["process"][0]
    steps = int(process["train"]["steps"])
    save_every = int(process["save"]["save_every"])
    root = os.path.join(process["training_folder"], name)
    train_cfg = process["train"]
    sample_cfg = process.get("sample") or {}
    disable_sampling = bool(train_cfg.get("disable_sampling", False)) or not (sample_cfg.get("samples"))
    skip_first = bool(train_cfg.get("skip_first_sample", False))
    sample_every = int(sample_cfg.get("sample_every", 100))
    for ds in process["datasets"]:
        if not os.path.isdir(ds["folder_path"]):
            out(f"Error running job: dataset folder {ds['folder_path']} does not exist")
            sys.exit(1)

    if SCENARIO == "stubborn":
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        signal.signal(signal.SIGTERM, signal.SIG_IGN)

    if os.environ.get("AITK_JOB_ID") is not None:
        # DiffusionTrainer.__init__ prints this when it would run as ai-toolkit's UI trainer.
        out(f'Job ID: "{os.environ["AITK_JOB_ID"].strip()}"')
    out("Unified memory device detected (NVIDIA GB10): module moves to cpu are disabled")
    out("Running 1 job")
    out("#############################################")
    out(f"# Running job: {name}")
    out("#############################################")
    out("Running  1 process")
    out("Loading LTX-2.5 model")
    out(f"Loading transformer from {os.path.basename(process['model']['name_or_path'])}")
    out("Checkpoint is pre-quantized (convrot8); keeping it")
    time.sleep(LOAD_S / 2)
    if SCENARIO == "hang-load":
        while True:
            time.sleep(0.1)
    out("Loading connectors")
    out("Loading text encoder")
    out("Loading VAEs and other components")
    out("Making pipe")
    out("Preparing Model")
    out("Model Loaded")
    out("create LoRA network. base dim (rank): 32, alpha: 32")
    out("create LoRA for U-Net: 480 modules.")
    time.sleep(LOAD_S / 2)

    start = 0
    if os.path.isdir(root):
        found = [os.path.join(root, n) for n in os.listdir(root) if n.startswith(name) and n.endswith(".safetensors")]
        if found:
            latest = max(found, key=os.path.getctime)
            out(f"#### IMPORTANT RESUMING FROM {latest} ####")
            start = meta_step(latest)
            out(f"Found step {start} in metadata, starting from there")
            out(f"Loading optimizer state from {os.path.join(root, 'optimizer.pt')}")
    items = sum(len([n for n in os.listdir(ds["folder_path"]) if not n.endswith(".txt")]) for ds in process["datasets"])
    err(f"\rCaching latents to disk:   0%|          | 0/{items} [00:00<?, ?it/s]")
    for k in range(1, items + 1):
        err(f"\rCaching latents to disk: {int(100 * k / items):3d}%|{'█' * (k * 10 // items):<10}| {k}/{items} [00:00<00:00,  0.01s/it]")
    err("\n")
    out("Caching text_embeddings for " + ", ".join(ds["folder_path"] for ds in process["datasets"]))
    out("Caching embeddings and unloading text encoder")
    out("")
    out("***** UNLOADING TEXT ENCODER *****")
    out("***********************************")
    if skip_first or disable_sampling:
        out("Skipping first sample due to config setting")
    elif start <= 1:
        out("Generating baseline samples before training")
        try:
            sample(root, sample_cfg, start)
        except KeyboardInterrupt:
            out("Job stopped")
            sys.exit(0)
    t0 = time.time()
    loss = 0.4312

    def bar(n, rate):
        pct = int(100 * n / steps)
        filled = "█" * (n * 10 // steps)
        return (f"\r{name}: {pct:3d}%|{filled:<10}| {n}/{steps} [{fmt(time.time() - t0)}<{fmt((steps - n) * STEP_S)}, "
                f"{rate}, lr: 1.0e-04 loss: {loss:.3e}]")

    err(f"\r{name}: {int(100 * start / steps):3d}%|{'█' * (start * 10 // steps):<10}| {start}/{steps} [00:00<?, ?it/s]")
    try:
        for step in range(start, steps):
            time.sleep(STEP_S)
            if SCENARIO == "oom-at" and step + 1 >= AT:
                out("")
                out("torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 7.03 GiB")
                out("Error running job: CUDA out of memory. Tried to allocate 7.03 GiB")
                sys.exit(1)
            if SCENARIO == "exit-error" and step + 1 >= AT:
                out("Segmentation fault (core dumped)")
                sys.exit(139)
            if SCENARIO == "leak" and step + 1 >= AT:
                lower_memavailable(2.0)
            loss = 0.4312 - step * 0.001
            err(bar(step, f"{STEP_S:5.2f}s/it"))
            if step != start and save_every and step % save_every == 0:
                out("")
                out(f"Saving at step {step}")
                ck = os.path.join(root, f"{name}_{step:09d}.safetensors")
                lora(ck, step)
                out(f"Saved checkpoint to {ck}")
                time.sleep(OPTIMIZER_S)
                with open(os.path.join(root, "optimizer.pt"), "wb") as f:
                    f.write(b"optimizer state at %d" % step)
                out(f"Saved optimizer to {os.path.join(root, 'optimizer.pt')}")
            if step != start and not disable_sampling and sample_every and step % sample_every == 0:
                sample(root, sample_cfg, step)
            err(bar(step + 1, f"{STEP_S:5.2f}s/it"))
        err("\n")
        final = os.path.join(root, f"{name}.safetensors")
        lora(final, steps)
        out(f"Saved checkpoint to {final}")
        with open(os.path.join(root, "optimizer.pt"), "wb") as f:
            f.write(b"optimizer state at end")
        out(f"Saved optimizer to {os.path.join(root, 'optimizer.pt')}")
        if not disable_sampling:
            sample(root, sample_cfg, steps)
        out("")
        out("========================================")
        out("Result:")
        out(" - 1 completed job")
        out("========================================")
    except KeyboardInterrupt:
        out("")
        out("========================================")
        out("Job stopped")
        out("========================================")
        sys.exit(0)


if __name__ == "__main__":
    main()
