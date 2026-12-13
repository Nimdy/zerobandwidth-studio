/**
 * HOW THE MAGIC WORKS, STEP BY STEP, FOR THE ABOUT PAGE (owner, 2026-11-16: "help others learn about AI generative
 * models and how they work ... showing how the magic works without black boxes").
 *
 * The eight steps a piece walks: the idea, then the workspace's seven (FILM_PATH: Story, Look, Cast and places, Shot
 * list, Stills, Motion, Edit). Each names what really does the work and what goes in and comes out, checked against the
 * source on 2026-11-16: the planner and chat brains in lib/system/services.ts, the look proofs and board sketches on
 * the concept lane (lib/projects/storyboard-board-types.ts, storyboard-panel-workflow-package-contract.ts), the cast
 * views (character-managed-reference-recipe.ts: Qwen-Image-Edit, klein on the DGX Spark), the default still packages
 * (lib/projects/still-engine.ts), the two-stage LTX-2.5 graph a clip's receipt records (Gemma text encoder, the 22B
 * transformer, the audio VAE and the x2 latent upscaler) and the beat measure (lib/projects/beat-measure-server.ts).
 * No model is named here that the studio does not run. Client-safe.
 */

export type AboutStepId = "idea" | "story" | "look" | "cast" | "shots" | "stills" | "motion" | "edit";

export interface AboutStep {
  readonly id: AboutStepId;
  /** The step's name, as the workspace's path names it. */
  readonly step: string;
  /** One line under the name. */
  readonly line: string;
  /** What really happens, in plain words. */
  readonly what: string;
  /** Who or what does the work. */
  readonly model: string;
  /** What goes in. */
  readonly takes: string;
  /** What comes out. */
  readonly makes: string;
}

export const ABOUT_STEPS: readonly AboutStep[] = Object.freeze([
  {
    id: "idea",
    step: "Idea",
    line: "Every piece starts somewhere.",
    what: "An idea, a song, a drawing or a photograph. You say what the piece is about, how long it runs and what it sounds like, and the studio opens a project around it.",
    model: "You",
    takes: "A sentence, a song, a drawing or a photograph",
    makes: "A project: your brief, its length and its sound",
  },
  {
    id: "story",
    step: "Story",
    line: "The Director reads it with you.",
    what: "The Director breaks your story into scenes, spoken lines and timing, and shows you how it read it before anything is drawn. You check it matches what you meant.",
    model: "The Director: Qwen3 on llama.cpp. Planning passes run Qwen3.6-35B-A3B on the DGX Spark; chat runs Qwen3-4B",
    takes: "Your story, song or brief",
    makes: "A reading: scenes, spoken lines and timing",
  },
  {
    id: "look",
    step: "Look",
    line: "Three ways the film could look.",
    what: "The Director pitches three looks. The one you choose becomes the rules every picture follows: medium, palette and light. Each look can draw preview frames so you choose with your eyes.",
    model: "Qwen3 writes the looks · Z-Image Turbo or FLUX.2 [klein] draws the previews",
    takes: "The story's reading",
    makes: "Three looks, then one visual style",
  },
  {
    id: "cast",
    step: "Cast and places",
    line: "Who is in it, and where.",
    what: "Each person is a set of pictures: a headshot, a profile, three-quarter, full-body and back views. A person's pictures are bound by their exact bytes, so every still starts from the same face. Each place and prop has pictures of its own.",
    model: "Qwen-Image-Edit, or FLUX.2 [klein] on the DGX Spark, draws the views",
    takes: "Your photographs or drawings of each person and place",
    makes: "Reference pictures; a person's bound by SHA-256",
  },
  {
    id: "shots",
    step: "Shot list",
    line: "Every shot, before any render.",
    what: "The Director times each scene and writes every shot: what we see, the camera and how long it holds. The board sketches each panel, so you see the film before a still or a take is made.",
    model: "Qwen3 writes the shots · Z-Image Turbo sketches the board",
    takes: "The story, the look and the cast",
    makes: "A shot list and a board of sketches",
  },
  {
    id: "stills",
    step: "Stills",
    line: "Each shot's opening frame.",
    what: "The instruction you accepted and your cast's pictures, in order, go to the image model exactly as you read them. Nothing is added when it is queued, and the run keeps a receipt.",
    model: "Qwen-Image-Edit 2511 · Z-Image Turbo · FLUX.2 [klein]",
    takes: "Your accepted instruction and the cast's pictures",
    makes: "One still per shot, with its receipt",
  },
  {
    id: "motion",
    step: "Motion",
    line: "The frame comes alive.",
    what: "Gemma reads your motion words, LTX-2.5's video transformer renders the take from the still with its sound, and a latent upscaler doubles it to full size in a second pass. All of it is one ComfyUI graph.",
    model: "LTX-2.5 in ComfyUI · Gemma text encoder · x2 latent upscaler",
    takes: "The still and your motion words",
    makes: "A take: picture and sound, with its receipt",
  },
  {
    id: "edit",
    step: "Edit",
    line: "One finished film.",
    what: "Cut the takes together on the timeline, on the beat for a music video, and export one film. A song's beat times are measured off the file itself; Demucs can split it into stems first.",
    model: "FFmpeg · Demucs",
    takes: "Your takes and your song",
    makes: "One finished video",
  },
].map((step) => Object.freeze(step)) as AboutStep[]);
