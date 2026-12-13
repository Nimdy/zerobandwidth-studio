/**
 * WHO THE STUDIO STANDS ON, FOR THE ABOUT PAGE (owner, 2026-11-16: "shout out to LTX 2.5 ... and ComfyUI ... and
 * anyone else we should give credit too as much respect we can").
 *
 * Every entry is something this codebase actually runs, imports or adapts, checked against the source on
 * 2026-11-16 (the LTX lanes and trainer, the ComfyUI graphs and node packs, the image and language models named in
 * lib/, the Python imports in lib/qa, scripts and forensics-server, and package.json). Every link was opened that
 * day. Licences are not restated here: THIRD_PARTY_NOTICES.md and each project's own terms govern. Client-safe.
 */

export interface AboutCredit {
  readonly name: string;
  readonly by: string;
  /** What it does in this studio, in one plain line. */
  readonly role: string;
  readonly url: string;
}

export interface AboutCreditGroup {
  readonly id: string;
  readonly title: string;
  readonly blurb: string;
  readonly credits: readonly AboutCredit[];
}

export const ABOUT_LINKS = Object.freeze({
  site: "https://zerobandwidth.com",
  github: "https://github.com/Nimdy",
});

/** The two the studio could not exist without, shown first and largest. */
export const ABOUT_FEATURED: readonly AboutCredit[] = Object.freeze([
  {
    name: "LTX-2.5",
    by: "Lightricks",
    role: "The video model at the heart of every clip: image to video, text to video, first and last frame, the upscalers, the IC-LoRAs and the trainer that teaches it your characters.",
    url: "https://ltx.io/model/ltx-2-5",
  },
  {
    name: "ComfyUI",
    by: "Comfy Org",
    role: "The node engine every render runs through. Each picture and clip is a ComfyUI graph you can open, read and run yourself, and that graph is what its receipt records.",
    url: "https://github.com/Comfy-Org/ComfyUI",
  },
].map((credit) => Object.freeze(credit)));

export const ABOUT_CREDIT_GROUPS: readonly AboutCreditGroup[] = Object.freeze([
  {
    id: "models",
    title: "The models",
    blurb: "Open weights that draw, plan, look, speak and listen, all running on your own machine.",
    credits: [
      { name: "Qwen-Image-Edit, Qwen3, Qwen3-VL", by: "Qwen team, Alibaba", role: "Stills and edits of your characters, the Director's planning and writing, and the vision model that checks a picture before it is used.", url: "https://github.com/QwenLM" },
      { name: "Z-Image", by: "Tongyi-MAI", role: "Fast, faithful stills from words.", url: "https://github.com/Tongyi-MAI/Z-Image" },
      { name: "FLUX.2 [klein]", by: "Black Forest Labs", role: "Stills and edits from words and reference pictures.", url: "https://github.com/black-forest-labs/flux2" },
      { name: "Gemma", by: "Google DeepMind", role: "The text encoder that reads your words for LTX-2.5.", url: "https://ai.google.dev/gemma" },
      { name: "Kokoro", by: "hexgrad", role: "The voices on the voice shelf.", url: "https://github.com/hexgrad/kokoro" },
      { name: "Demucs", by: "Meta AI Research", role: "Pulls a song apart into stems so the studio can find its beats.", url: "https://github.com/facebookresearch/demucs" },
      { name: "faster-whisper", by: "SYSTRAN", role: "Listens back to audio for the quality checks.", url: "https://github.com/SYSTRAN/faster-whisper" },
    ],
  },
  {
    id: "engine",
    title: "The engine room",
    blurb: "What turns a graph into pixels and a plan into words.",
    credits: [
      { name: "ComfyUI-LTXVideo", by: "Lightricks", role: "The official LTX nodes and the workflows the video lanes are built from.", url: "https://github.com/Lightricks/ComfyUI-LTXVideo" },
      { name: "Workflow templates", by: "Comfy Org", role: "The reference graphs several lanes started from.", url: "https://github.com/Comfy-Org/workflow_templates" },
      { name: "ComfyUI-KJNodes", by: "kijai", role: "The Lab's observation taps are modelled on its code.", url: "https://github.com/kijai/ComfyUI-KJNodes" },
      { name: "llama.cpp", by: "ggml-org", role: "Runs the language models locally for the Director and the Lab's writers.", url: "https://github.com/ggml-org/llama.cpp" },
      { name: "PyTorch", by: "The PyTorch Foundation", role: "Underneath every model above.", url: "https://pytorch.org" },
      { name: "FFmpeg", by: "The FFmpeg developers", role: "Every cut, encode, master and frame you see.", url: "https://ffmpeg.org" },
    ],
  },
  {
    id: "training",
    title: "Training",
    blurb: "How the studio learns a character.",
    credits: [
      { name: "LTX-2 trainer", by: "Lightricks", role: "The official trainer behind Train's Official recipes.", url: "https://github.com/Lightricks/LTX-2" },
      { name: "ai-toolkit", by: "Ostris", role: "Train's other trainer, and the bucket arithmetic the set check borrows.", url: "https://github.com/ostris/ai-toolkit" },
      { name: "TAEHV", by: "Ollin Boer Bohan", role: "The tiny decoder behind the live previews while a take renders.", url: "https://github.com/madebyollin/taehv" },
    ],
  },
  {
    id: "forensics",
    title: "Forensics Lab and 3D",
    blurb: "Measuring what a picture really holds, and rebuilding the scene it came from.",
    credits: [
      { name: "COLMAP", by: "Johannes Schönberger and contributors", role: "Recovers cameras and structure from photos.", url: "https://colmap.github.io" },
      { name: "gsplat", by: "nerfstudio", role: "Gaussian splatting for scene reconstruction.", url: "https://github.com/nerfstudio-project/gsplat" },
      { name: "Spark", by: "sparkjs", role: "Draws the reconstructed splats in the browser.", url: "https://github.com/sparkjsdev/spark" },
      { name: "three.js", by: "three.js authors", role: "The 3D scene viewer.", url: "https://threejs.org" },
      { name: "OpenCV", by: "OpenCV team", role: "Image geometry and measurement.", url: "https://github.com/opencv/opencv" },
      { name: "C2PA", by: "Content Authenticity Initiative", role: "The content-credentials reference the Forensics Lab reads against.", url: "https://github.com/contentauth/c2pa-rs" },
      { name: "NumPy and SciPy", by: "Their communities", role: "The numbers under every measurement.", url: "https://numpy.org" },
    ],
  },
  {
    id: "app",
    title: "The app itself",
    blurb: "The studio you are looking at.",
    credits: [
      { name: "Next.js", by: "Vercel", role: "The app framework.", url: "https://nextjs.org" },
      { name: "React", by: "Meta and contributors", role: "Every screen.", url: "https://react.dev" },
      { name: "Tailwind CSS", by: "Tailwind Labs", role: "The look.", url: "https://tailwindcss.com" },
      { name: "TypeScript", by: "Microsoft", role: "The language most of it is written in.", url: "https://www.typescriptlang.org" },
      { name: "Node.js", by: "OpenJS Foundation", role: "The server.", url: "https://nodejs.org" },
      { name: "sharp", by: "Lovell Fuller", role: "Fast image handling.", url: "https://sharp.pixelplumbing.com" },
    ],
  },
].map((group) => Object.freeze({ ...group, credits: Object.freeze(group.credits.map((credit) => Object.freeze(credit))) })));

/** Where the studio shows its work instead of hiding it. Each link is a page in this app. */
export const ABOUT_GLASS_BOX: readonly { readonly title: string; readonly words: string; readonly href: string; readonly link: string }[] = Object.freeze([
  { title: "Every render has a receipt", words: "The exact graph, model files, seeds and settings behind each picture and clip, read back from what actually ran.", href: "/runs", link: "Open the receipts" },
  { title: "Run the models yourself", words: "The R&D Lab runs each model directly. Change one thing, render again and compare the takes side by side.", href: "/rnd", link: "Open the R&D Lab" },
  { title: "Teach it your characters", words: "Train a LoRA on your own character, watch it learn save point by save point, and judge which one looks right.", href: "/rnd?tab=train", link: "Open Train" },
  { title: "Measure what is in a picture", words: "The Forensics Lab reads a file's metadata, provenance and geometry, and says what it can and cannot tell.", href: "/rnd/forensics", link: "Open the Forensics Lab" },
].map((entry) => Object.freeze(entry)));
