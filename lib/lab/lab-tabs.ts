/**
 * THE R&D LAB'S TABS, in the owner's order (2026-09-26): "an easy text to
 * video, image to video and video to video area where we can just test
 * different [things] ... the upscaler should be its own little tool".
 *
 * One list, read by the tab strip, the `?tab=` deep link and the remembered
 * last tab, so a tab cannot exist in one and not the others. A tab whose build
 * step has not landed says what it WILL do and carries no control: a button
 * that reaches nothing is the Bench's defect (two of its five axes rendered
 * identical arms) and this page is not allowed to repeat it.
 *
 * Client-safe: plain data.
 */

export const LAB_TAB_IDS = [
  "i2v",
  "t2v",
  "train",
  "v2v",
  "image",
  "prompt",
  "upscale",
  "runs",
  "visualize",
  "compare",
  "ladders",
  "words",
  "engines",
  "notebook",
] as const;

export type LabTabId = (typeof LAB_TAB_IDS)[number];

export const LAB_DEFAULT_TAB: LabTabId = "i2v";

/** Where the last chosen tab is remembered, per browser. A convenience, never state. */
export const LAB_LAST_TAB_STORAGE_KEY = "zb.rnd.lab.tab";

export interface LabTabDefinition {
  readonly id: LabTabId;
  readonly label: string;
  /** What this tab is for, in one line: its contextual help (the ⓘ beside its breadcrumb). */
  readonly blurb: string;
  /**
   * `built` renders its tool. `coming` renders only the sentence below and
   * no control at all, until the named build step lands.
   */
  readonly status: "built" | "coming";
  /** For a `coming` tab: what it will do, in the artist's words. */
  readonly willDo?: string;
  /** For a `coming` tab: the plan step that builds it. */
  readonly buildStep?: number;
}

export const LAB_TABS: readonly LabTabDefinition[] = Object.freeze([
  {
    id: "i2v",
    label: "Image → Video",
    blurb: "here is an image, make a video, see what happens: House is production byte for byte, Custom opens every lever",
    status: "built",
  },
  {
    id: "t2v",
    label: "Text → Video",
    blurb: "here is a prompt, make a video: the vendor's own text-to-video switch on the two-stage graph",
    status: "built",
  },
  {
    id: "train",
    label: "Train",
    blurb: "teach LTX who someone is: pick pictures and clips LTX drew of them, train overnight on the Spark, watch them appear at every save point, then type their word in Text → Video; only a labelled button starts, stops or resumes training",
    status: "built",
  },
  {
    id: "v2v",
    label: "Video → Video",
    blurb: "here is a video, make a video",
    status: "built",
  },
  {
    id: "image",
    label: "Image",
    blurb: "text to image, or an edit of one to three pictures",
    status: "built",
  },
  {
    id: "prompt",
    label: "Prompt",
    blurb: "turn a picture or a clip into words, or rewrite your own",
    status: "built",
  },
  {
    id: "upscale",
    label: "Upscale",
    blurb: "here is a video or a shot: make a better copy",
    status: "built",
  },
  {
    id: "runs",
    label: "Runs",
    blurb: "everything the Lab ever made, with the recipe that made it",
    status: "built",
  },
  {
    id: "visualize",
    label: "Visualize",
    blurb: "one take opened up (how LTX made it, from its receipt, its flight record and its own pixels), a whole film on its song, with the sound LTX made for every shot, or the machine's own records of its memory deaths; every layer tagged with where it came from, and it changes nothing",
    status: "built",
  },
  {
    id: "compare",
    label: "Compare",
    blurb: "two to four results played together, side by side, wiped or flickered, at full size with the edges one press away; each badged from its receipt as a reproduction, controlled on one knob, or not controlled, and your verdict saved against both",
    status: "built",
  },
  {
    id: "ladders",
    label: "Ladders",
    blurb: "one setting stepped through values, overnight: every arm at two seeds beside an unchanged control, one Run at a time, stopping by itself on a guardian refusal, a failure or a ComfyUI restart",
    status: "built",
  },
  {
    id: "words",
    label: "Words",
    blurb: "the Word check: a still's or a clip's words with every word the studio's measured checks flag marked in place (the planning prose checks with the board's word rules, the shot list's and the continuity's word rules, the prompt advisories), each with its code, why it is drawn and where that was measured; a read through POST /api/word-check, nothing stored or rendered",
    status: "built",
  },
  {
    id: "engines",
    label: "Engines",
    blurb: "what is installed, what runs here, and what the memory mode can hold",
    status: "built",
  },
  {
    id: "notebook",
    label: "Notebook",
    blurb: "the findings register and the reference cards, kept out of the way",
    status: "built",
  },
] satisfies readonly LabTabDefinition[]);

export function isLabTabId(value: unknown): value is LabTabId {
  return typeof value === "string" && (LAB_TAB_IDS as readonly string[]).includes(value);
}

/**
 * Old names a link or a remembered tab may still carry, and the tab they now
 * open. `training` was the minimal Training tab (issue #181, Phase 2); the
 * Training Studio replaced it as `train`, right after Text → Video
 * (2026-09-28), so a bookmark to the old tab opens the new one.
 */
export const LAB_TAB_ALIASES: Readonly<Record<string, LabTabId>> = Object.freeze({ training: "train" });

/** The tab a `?tab=` value names, or null for anything else (absent, empty, unknown). */
export function labTabFromQuery(value: unknown): LabTabId | null {
  const text = Array.isArray(value) ? value[0] : value;
  if (isLabTabId(text)) return text;
  return typeof text === "string" && Object.hasOwn(LAB_TAB_ALIASES, text) ? LAB_TAB_ALIASES[text] : null;
}

export function labTab(id: LabTabId): LabTabDefinition {
  return LAB_TABS.find((tab) => tab.id === id)!;
}

export function labTabHref(id: LabTabId): string {
  return `/rnd?tab=${id}`;
}

/**
 * THE TOOLS, GROUPED BY WHAT THE ARTIST IS DOING (owner, 2026-11-11: "replace the flat 13-item navigation with
 * groups"). Create makes something new; Runs is everything made; Analyze opens takes up; Research is the longer
 * experiments; Tools finishes a take or reads the machine. A group with one tool (Runs) is that tool, unlabelled.
 *
 * Every tab id is in exactly one group, in this order (tests/lab-shell.test.mjs holds it), so grouping cannot hide a
 * tool. The ids, `?tab=` links, aliases and the remembered tab are unchanged: grouping is presentation only.
 */
export interface LabTabGroup {
  readonly id: "create" | "runs" | "analyze" | "research" | "tools";
  readonly label: string;
  readonly tabs: readonly LabTabId[];
}

export const LAB_TAB_GROUPS: readonly LabTabGroup[] = Object.freeze([
  { id: "create", label: "Create", tabs: ["i2v", "t2v", "v2v", "image", "prompt"] },
  { id: "runs", label: "Runs", tabs: ["runs"] },
  { id: "analyze", label: "Analyze", tabs: ["visualize", "compare"] },
  { id: "research", label: "Research", tabs: ["train", "ladders", "words", "notebook"] },
  { id: "tools", label: "Tools", tabs: ["upscale", "engines"] },
] satisfies readonly LabTabGroup[]);

/** The Lab's one-sentence purpose, shown as contextual help beside its name rather than as a paragraph. */
export const LAB_PAGE_BLURB = "pure experiments: your words and pictures, nothing added, every result with the recipe that made it";
