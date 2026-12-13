"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { FlowView } from "@/components/flow-view";
import { Icon, type IconName } from "@/components/ui/icon";
import {
  Badge,
  Button,
  CONTROL_SURFACE,
  Heading,
  PAGE_TITLE,
  PANEL_2,
  PILL,
  Panel,
  SECTION_LABEL,
  STICKY_MEDIA,
  Spinner,
  TextInput,
  WELL,
  chipClass,
  optionTone,
  panelSurface,
} from "@/components/ui/primitives";
import {
  getWorkflowPublications,
  getWorkflowCatalogArtifact,
  publishWorkflowRevision,
  workflowCatalogSourceUrl,
} from "@/lib/api-client";
import { CATEGORY_LABEL, type FlowGraph, type NodeCategory } from "@/lib/comfy/graph";
import type {
  WorkflowArtifactFormat,
  WorkflowCatalogArtifact,
  WorkflowCatalogDetailResponse,
  WorkflowCatalogListResponse,
  WorkflowOperationalStatus,
  WorkflowPublicationSnapshot,
  WorkflowPublicationStatus,
} from "@/lib/comfy/workflow-catalog-types";
import { CLIP_EFFECTS } from "@/lib/projects/clip-effects";
import {
  WORKFLOW_HOST_LABELS,
  scopedWorkflowPackages,
  workflowPackageHosts,
  workflowPackagesHostRefusal,
  type WorkflowHostProfile,
} from "@/lib/system/hardware/workflow-hosts";
import { cn } from "@/lib/utils";

/*
 * THE TEMPLATES PAGE, BY WHAT EACH WORKFLOW MAKES (owner, 2026-11-17: "while its good its really needs a overhaul
 * too"). The catalog was a 340px list of engineering groups beside one artifact's hashes. It now reads as the steps of
 * a film: stills, motion, clip effects and the R&D Lab, each a row of cards with a plain name, one line of what it
 * does, its engine, a calm status and a picture of its graph, and the open template as a hero beside them.
 *
 * Nothing about the catalog changed. Every artifact the catalog lists has a card (a template this machine cannot run,
 * and a retired one, fold under a disclosure that names how many); the step, the plain name and the line are read from
 * each artifact's own declarations and id, and the machine from lib/system/hardware/workflow-hosts.json, the one
 * declaration every gate and picker reads. "Ready" is that declaration and the catalog's own operational status
 * together: a verified package on a machine that runs it. Hashes, slots, provenance, the derived topology and the exact
 * source are all still here, under the hero's Advanced.
 */

type DetailTab = "overview" | "topology" | "models" | "source";
type FormatFilter = "all" | WorkflowArtifactFormat;
const SOURCE_PREVIEW_LIMIT = 300_000;

/** The machine this studio runs on, from the server (the hardware profile every gate reads). */
export interface TemplateMachine {
  readonly profile: WorkflowHostProfile;
  /** How the header names it ("DGX Spark"). */
  readonly label: string;
}

const GROUP_ORDER = [
  "Verified packages",
  "Forks",
  "Canonical execution artifacts",
  "Preserved visual workflows",
  "Quarantined references",
  "Training wrappers",
  "Supporting evidence",
] as const;

// ── What each template makes ──────────────────────────────────────────────────

type StepId = "stills" | "motion" | "effects" | "lab" | "other";
type StepFilter = "all" | StepId;
type StepTone = "accent" | "violet" | "magenta" | "warm" | "muted";

interface TemplateStep {
  readonly id: StepId;
  readonly mark: string;
  readonly name: string;
  readonly line: string;
  readonly icon: IconName;
  readonly tone: StepTone;
}

/* In the order a film is made. The Lab sits beside the path, and "other" appears only when the catalog holds a file no step claims. */
const STEPS: readonly TemplateStep[] = [
  { id: "stills", mark: "01", name: "Stills", line: "Every picture: a shot's opening frame, a sketch, a cast view.", icon: "layers", tone: "accent" },
  { id: "motion", mark: "02", name: "Motion", line: "A still comes alive as a take, with its sound.", icon: "film", tone: "violet" },
  { id: "effects", mark: "03", name: "Clip effects", line: "Rework a take: sharpen, clean, colour, relight, add water or upscale.", icon: "refresh", tone: "magenta" },
  { id: "lab", mark: "Lab", name: "R&D Lab", line: "Experiments: words to video, adapters, Prism and attention research.", icon: "activity", tone: "warm" },
  { id: "other", mark: "··", name: "Other files", line: "Found in the templates folder; no step claims them.", icon: "box", tone: "muted" },
];
const STEP_BY_ID = new Map(STEPS.map((step) => [step.id, step]));

/* Static strings so Tailwind sees every class. */
const TONE: Record<StepTone, { readonly text: string; readonly fill: string; readonly stroke: string; readonly halo: string; readonly glow: string; readonly wash: string; readonly bar: string; readonly run: string }> = {
  accent: { text: "text-accent", fill: "fill-accent", stroke: "stroke-accent/35", halo: "fill-accent/15", glow: "from-accent/25", wash: "via-accent/40", bar: "bg-accent/25", run: "via-accent" },
  violet: { text: "text-brand-violet", fill: "fill-brand-violet", stroke: "stroke-brand-violet/40", halo: "fill-brand-violet/20", glow: "from-brand-violet/30", wash: "via-brand-violet/40", bar: "bg-brand-violet/30", run: "via-brand-violet" },
  magenta: { text: "text-brand-magenta", fill: "fill-brand-magenta", stroke: "stroke-brand-magenta/40", halo: "fill-brand-magenta/20", glow: "from-brand-magenta/25", wash: "via-brand-magenta/40", bar: "bg-brand-magenta/30", run: "via-brand-magenta" },
  warm: { text: "text-warm", fill: "fill-warm", stroke: "stroke-warm/35", halo: "fill-warm/15", glow: "from-warm/20", wash: "via-warm/40", bar: "bg-warm/25", run: "via-warm" },
  muted: { text: "text-muted", fill: "fill-muted", stroke: "stroke-muted/30", halo: "fill-muted/10", glow: "from-muted/10", wash: "via-muted/30", bar: "bg-line-strong/50", run: "via-muted" },
};

type CatalogEngine = "FLUX.2 klein" | "Qwen Image Edit" | "Z-Image" | "LTX 2.5";
const ENGINES: readonly CatalogEngine[] = ["FLUX.2 klein", "Qwen Image Edit", "Z-Image", "LTX 2.5"];

/*
 * TWO IMAGE ENGINES, ONE PER MACHINE (2026-09-28). This said Qwen was "One
 * image-editing engine" on every machine, including the DGX Spark, which is
 * scoped off every Qwen package and draws its stills, sketches and managed
 * character views with klein; klein was grouped as leftovers.
 */
const ENGINE_SUMMARY: Readonly<Record<CatalogEngine, string>> = {
  "Qwen Image Edit": "The RTX 5090's image-editing engine. Stills, reference views and look changes choose the graph for their declared inputs and canvas.",
  "FLUX.2 klein": "The DGX Spark's image engine: shot stills, sketches and Canvas reference views. Words-only, one-, two- and three-image graphs; the shared resolver selects the graph for the inputs.",
  /* lib/comfy/words-still-package.ts and workflow-hosts.json: Turbo is the RTX 5090's words model; Base is the Spark's comparison arm. */
  "Z-Image": "Words-only stills. Turbo draws the RTX 5090's words-only stills; Base is a comparison arm on the DGX Spark.",
  "LTX 2.5": "One video engine. Choose the motion method, output size and temporal smoothing in your project; the shared resolver selects its graph.",
};

function engineFor(artifact: WorkflowCatalogArtifact): CatalogEngine | null {
  if (artifact.id.startsWith("qwen-image-edit")) return "Qwen Image Edit";
  if (artifact.id.startsWith("flux2-klein")) return "FLUX.2 klein";
  if (artifact.id.startsWith("z-image")) return "Z-Image";
  if (artifact.id.startsWith("ltx25-")) return "LTX 2.5";
  return null;
}

/** Presentation of existing consumers; this never selects an execution package. Null when no lane is named for it. */
function knownConsumer(id: string): string | null {
  if (id === "qwen-image-edit-2511-project-keyframe") return "Current: one-reference stills, Canvas reference views, reference sketches and style proofs. Explicit output canvas.";
  if (id === "qwen-image-edit-2511-project-keyframe-two-reference") return "Current: two-reference stills and reference sketches. Two ordered inputs and an explicit output canvas.";
  if (id === "qwen-image-edit-2511-official-full-two-reference") return "Current: character look changes, using identity and wardrobe references. Also retained for historical managed views.";
  if (id === "qwen-image-edit-2511-official-full-three-reference") return "Historical managed views with identity, rear-view and wardrobe references. No current artist still action selects this graph.";
  if (id === "qwen-image-edit-2511-official-full") return "Historical managed views before their explicit canvas recipes. Current Canvas recipes select the one-reference canvas graph.";
  if (id === "flux2-klein-base-4b") return "Current on the DGX Spark: words-only stills and sketches, and the default a shot and a board are born with there.";
  if (id === "flux2-klein-base-4b-edit") return "Current on the DGX Spark: one-reference stills and every Canvas reference view (Side, Back, Full Body, Headshot). Explicit output canvas.";
  if (id === "ltx25-ingredients") return "Advanced experiment: the first selected cast member's frozen reference views form one composite sheet. Native output only; no temporal 2× graph.";
  if (id === "ltx25-msr-i2v") return "Experimental two-subject references at Native output. Uses two separate frozen cast images.";
  if (id === "ltx25-msr-two-stage") return "Experimental two-subject references at Upscaled 2× output. Same two cast inputs, with spatial refinement.";
  if (id === "ltx25-i2v-two-stage-temporal") return "Animate opening image at Upscaled 2× output with Temporal 2× enabled.";
  if (id === "ltx25-i2v-two-stage") return "Default: animate the opening image at Upscaled 2× output.";
  if (id === "ltx25-i2v") return "Animate the opening image at Native output.";
  return null;
}

/** Presentation of existing consumers; this never selects an execution package. */
function graphConsumer(id: string): string {
  const known = knownConsumer(id);
  if (known) return known;
  if (id.startsWith("qwen-image-edit")) return "Preserved reference artifact. Inspect its verification status; catalog presence does not make it a render option.";
  if (id.startsWith("flux2-klein")) return "A FLUX.2 klein graph for the DGX Spark; the still model and image count select it.";
  return "Technical LTX artifact; inspect its declared inputs and recorded verification before use.";
}

/* The motion methods, in the order an artist meets them: the default first. A -crf12 master sits after its parent. */
const MOTION_FAMILY: readonly (readonly [string, string, string])[] = [
  ["ltx25-i2v-two-stage", "Animate a still", "The opening still becomes a take with its sound, in two passes: a draft, then upscaled and refined."],
  ["ltx25-i2v", "Animate a still, one pass", "The opening still becomes a take with its sound, in a single pass at 960×544."],
  ["ltx25-i2v-two-stage-temporal", "Animate a still, twice the frames", "The two-pass take, then its frames doubled for smoother motion."],
  ["ltx25-i2v-two-stage-bf16", "Animate a still, BF16 weights", "The two-pass take on the official BF16 transformer and Gemma."],
  ["ltx25-i2v-bridge", "Bridge two frames", "A take that starts on one picture and ends on the one you give it."],
  ["ltx25-i2v-cinemagraph", "Cinemagraph", "A still animated as a cinemagraph, in a single pass."],
  ["ltx25-i2v-speed", "Slow motion", "A still animated at a motion speed you set."],
  ["ltx25-a2v", "Cut to the song", "A still animated against a slice of your song, so the take moves with it."],
  ["ltx25-ingredients", "From a reference sheet", "A still animated while one composite sheet holds who is in it."],
  ["ltx25-ingredients-reference-only", "Reference sheet only", "A take guided by a reference sheet alone, with no opening still."],
  ["ltx25-msr-i2v", "Two people, two references", "A still animated while two cast members each keep their own picture."],
  ["ltx25-msr-two-stage", "Two people, two references, upscaled", "The two-reference take in two passes, with spatial refinement."],
];
const MOTION_BY_ID = new Map(MOTION_FAMILY.map(([id, name, line], index) => [id, { name, line, index }]));

const COUNT_WORD = ["no", "one", "two", "three", "four", "five"];
const countWord = (n: number) => COUNT_WORD[n] ?? String(n);

type TemplateState = "ready" | "verified" | "elsewhere" | "unverified" | "quarantined" | "retired";
type HostFit = "here" | "elsewhere" | "unknown";
type Fold = "main" | "elsewhere" | "retired";

/** What the Templates page reads for one artifact; the Models page reads the same, so a workflow has one name. */
export interface TemplateFacts {
  readonly step: StepId;
  readonly engine: CatalogEngine | null;
  /** A plain name, read from what the template declares. */
  readonly name: string;
  /** One line of what it does. */
  readonly line: string;
  /** The studio lane that uses it now, when one is named. */
  readonly consumer: string | null;
  readonly tags: readonly string[];
  /** The machines workflow-hosts.json names for it, or null for every machine. */
  readonly hosts: readonly WorkflowHostProfile[] | null;
  readonly fit: HostFit;
  readonly state: TemplateState;
  readonly fold: Fold;
  readonly rank: number;
}

const mediaKinds = (artifact: WorkflowCatalogArtifact, direction: "input" | "output") =>
  artifact.declaredArtifacts.filter((declared) => declared.direction === direction).map((declared) => declared.mediaKind);

function stepFor(artifact: WorkflowCatalogArtifact, engine: CatalogEngine | null): StepId {
  if (artifact.id.startsWith("ltx25-lab-")) return "lab";
  const inputs = mediaKinds(artifact, "input");
  const outputs = mediaKinds(artifact, "output");
  if (outputs.includes("video")) return inputs.includes("video") ? "effects" : "motion";
  if (outputs.includes("image")) return "stills";
  if (engine === "LTX 2.5") return "motion";
  if (engine) return "stills";
  return "other";
}

function stateFor(status: WorkflowOperationalStatus, fit: HostFit): TemplateState {
  if (status === "retired") return "retired";
  if (status === "quarantined") return "quarantined";
  if (fit === "elsewhere") return "elsewhere";
  if (status === "unverified") return "unverified";
  return fit === "here" ? "ready" : "verified";
}

const STATE_WORD: Record<TemplateState, string> = {
  ready: "Ready",
  verified: "Verified",
  elsewhere: "Not on this machine",
  unverified: "Not verified yet",
  quarantined: "Quarantined",
  retired: "Retired",
};
const STATE_DOT: Record<TemplateState, string> = {
  ready: "bg-good shadow-[0_0_8px_var(--color-good)]",
  verified: "bg-good",
  elsewhere: "bg-muted/60",
  unverified: "bg-warm",
  quarantined: "bg-danger shadow-[0_0_8px_var(--color-danger)]",
  retired: "bg-line-strong",
};
const STATE_TEXT: Record<TemplateState, string> = {
  ready: "text-good",
  verified: "text-good",
  elsewhere: "text-muted",
  unverified: "text-warm",
  quarantined: "text-danger",
  retired: "text-muted",
};

function baseId(id: string): string {
  return id.endsWith("-crf12") ? id.slice(0, -"-crf12".length) : id;
}

export function templateFacts(artifact: WorkflowCatalogArtifact, machine: TemplateMachine | null): TemplateFacts {
  const engine = engineFor(artifact);
  const step = stepFor(artifact, engine);
  const hosts = workflowPackageHosts(artifact.id);
  const fit: HostFit = !machine ? "unknown" : hosts === null || hosts.includes(machine.profile) ? "here" : "elsewhere";
  const state = stateFor(artifact.operationalStatus, fit);
  const fold: Fold = state === "retired" ? "retired" : fit === "elsewhere" ? "elsewhere" : "main";
  const inputs = mediaKinds(artifact, "input");
  const id = artifact.id;
  const tags: string[] = [];
  const master = id.endsWith("-crf12");
  let name = artifact.displayName;
  let line = `${formatLabel(artifact.format)} file · ${roleLabel(artifact.artifactRole)}.`;
  let rank = 0;

  if (step === "stills") {
    const pictures = inputs.filter((kind) => kind === "image").length;
    const character = artifact.declaredArtifacts.some((declared) => declared.direction === "output" && /character reference/i.test(declared.description));
    if (artifact.declaredArtifacts.length === 0) {
      name = engine === "Qwen Image Edit" ? "Picture edit" : "Picture";
      line = "This graph declares no inputs or outputs.";
    } else if (pictures === 0) {
      name = "Still from words";
      line = "Draws a picture from your words alone.";
    } else {
      name = `${character ? "Character view" : "Still"} from ${countWord(pictures)} picture${pictures === 1 ? "" : "s"}`;
      line = `Draws a ${character ? "character reference" : "picture"} from your words and ${pictures === 1 ? "one reference picture" : `${countWord(pictures)} ordered reference pictures`}.`;
    }
    let variant = 0;
    if (id.startsWith("flux2-klein-base")) { tags.push("Base"); variant = id.includes("-card") ? 1 : 0; }
    else if (id.startsWith("flux2-klein")) { tags.push("Distilled"); variant = 2; }
    if (id.includes("-card")) tags.push("Model-card settings");
    if (id === "z-image-turbo") tags.push("Turbo");
    if (id === "z-image-base") { tags.push("Base"); variant = 1; }
    if (id.includes("project-keyframe")) tags.push("Project keyframe");
    if (id.includes("official-full")) { tags.push("Official full graph"); variant = 1; }
    if (id === "qwen-image-edit") { tags.push("Original graph"); variant = 2; }
    rank = (engine ? ENGINES.indexOf(engine) : 9) * 100 + variant * 10 + pictures;
  } else if (step === "motion") {
    const family = MOTION_BY_ID.get(baseId(id));
    if (family) {
      name = family.name;
      line = family.line;
      rank = family.index * 2 + (master ? 1 : 0);
    } else {
      const pictures = inputs.filter((kind) => kind === "image").length;
      name = pictures > 0 ? "Animate a still" : "Take from words";
      line = pictures > 0 ? "A still animated into a take." : "A take drawn from words.";
      rank = 900;
    }
  } else if (step === "effects") {
    const effectIndex = CLIP_EFFECTS.findIndex((effect) => effect.packageId === baseId(id));
    const effect = CLIP_EFFECTS[effectIndex];
    if (effect) {
      name = effect.label;
      line = firstSentence(effect.hint);
      rank = effectIndex * 2 + (master ? 1 : 0);
    } else {
      name = artifact.displayName.replace(/^LTX 2\.5 IC-LoRA /, "").replace(/\s*\(.*\)$/, "");
      line = "Reworks a take with the take itself as its guide.";
      rank = 900;
    }
  } else if (step === "lab") {
    const mode = id.includes("pixel-upscaler") ? 3 : id.includes("-a2v") ? 2 : id.includes("-t2v") ? 1 : 0;
    name = ["Image to video", "Text to video", "Audio to video", "Upscale x2"][mode];
    line = [
      "A still animated into a take, in the R&D Lab.",
      "A take drawn from words alone, in the R&D Lab.",
      "A still animated against a slice of a song, in the R&D Lab.",
      "A take re-rendered at twice its size in 10-bit, in the R&D Lab.",
    ][mode];
    /* Twenty-eight Lab graphs share four modes, so the name carries the one thing that sets a graph apart (its
       instrument, or the guided dev pass) and the tags carry the rest. */
    const attention = /-attention-.*?-v(\d)/.exec(id);
    const prism = id.includes("-prism-") && !attention;
    const dev = id.includes("-dev-");
    if (attention) name = `${name}, sparse attention v${attention[1]}`;
    else if (prism) name = `${name}, Prism`;
    else if (dev) name = `${name}, guided dev`;
    if (id.includes("-bf16")) tags.push("BF16");
    if (id.includes("-adapter")) tags.push("With an adapter");
    if (id.includes("-comfy-v045")) tags.push("ComfyUI v0.45");
    if (id.includes("-breaktest")) tags.push("Break-test");
    if (prism) line = `${line.replace(/, in the R&D Lab\.$/, "")}, observed by the Prism instruments.`;
    if (attention) line = `${line.replace(/, in the R&D Lab\.$/, "")}, for sparse attention research.`;
    rank = mode * 1000
      + (attention ? 400 + Number(attention[1]) * 10 + (id.includes("-comfy-v045") ? 1 : 0) : 0)
      + (id.includes("-prism-") && !attention ? 200 : 0)
      + (id.includes("-dev-") ? 60 : 0)
      + (id.includes("-bf16") ? 20 : 0)
      + (id.includes("-adapter") ? 5 : 0)
      + (id.includes("-breaktest") ? 1 : 0);
  } else {
    rank = GROUP_ORDER.indexOf(groupFor(artifact)) * 10;
  }
  if (master) tags.push("CRF 12 master");
  /* graphConsumer speaks for the three engines it was written for; Z-Image has no consumer line of its own. */
  const consumer = engine && engine !== "Z-Image" ? graphConsumer(id) : null;
  return { step, engine, name, line, consumer, tags, hosts, fit, state, fold, rank };
}

function firstSentence(text: string): string {
  const match = /^(.+?[.!?])(\s|$)/.exec(text.trim());
  return match ? match[1] : text.trim();
}

const STEP_ORDER: readonly StepId[] = STEPS.map((step) => step.id);
const FOLD_ORDER: readonly Fold[] = ["main", "elsewhere", "retired"];

function displayOrder(facts: ReadonlyMap<string, TemplateFacts>) {
  return (left: WorkflowCatalogArtifact, right: WorkflowCatalogArtifact) => {
    const a = facts.get(left.id)!;
    const b = facts.get(right.id)!;
    return STEP_ORDER.indexOf(a.step) - STEP_ORDER.indexOf(b.step)
      || FOLD_ORDER.indexOf(a.fold) - FOLD_ORDER.indexOf(b.fold)
      || a.rank - b.rank
      || left.displayName.localeCompare(right.displayName)
      || left.id.localeCompare(right.id);
  };
}

const runnable = (facts: TemplateFacts) => facts.state === "ready";

// ── The page ──────────────────────────────────────────────────────────────────

export function WorkflowCatalogBrowser({
  initialCatalog,
  machine = null,
}: {
  initialCatalog: WorkflowCatalogListResponse;
  /** This machine's hardware profile; without it no card claims what runs here. */
  machine?: TemplateMachine | null;
}) {
  const [catalog, setCatalog] = useState(initialCatalog);
  const facts = useMemo(
    () => new Map(catalog.artifacts.map((artifact) => [artifact.id, templateFacts(artifact, machine)])),
    [catalog.artifacts, machine],
  );
  const ordered = useMemo(() => [...catalog.artifacts].sort(displayOrder(facts)), [catalog.artifacts, facts]);
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    ordered.find((artifact) => facts.get(artifact.id)!.fold === "main" && artifact.operationalStatus === "sovereign")?.id ??
    ordered[0]?.id ??
    null,
  );
  const [detail, setDetail] = useState<WorkflowCatalogDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<DetailTab>("overview");
  const [query, setQuery] = useState("");
  const [formatFilter, setFormatFilter] = useState<FormatFilter>("all");
  const [step, setStep] = useState<StepFilter>("all");
  const [engine, setEngine] = useState<CatalogEngine | "all">("all");
  const [hereOnly, setHereOnly] = useState(false);
  const [sourceText, setSourceText] = useState<string | null>(null);
  const [sourceLoading, setSourceLoading] = useState(false);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const [publishingId, setPublishingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const detailPaneRef = useRef<HTMLDivElement>(null);
  const publicationsRef = useRef(initialCatalog.publications);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetail(null);
    setTab("overview");
    setSourceText(null);
    setSourceError(null);
    setSourceLoading(false);

    async function loadDetail() {
      try {
        const next = await getWorkflowCatalogArtifact(selectedId!);
        if (!cancelled) {
          const currentPublication = publicationsRef.current.items.find(
            (candidate) => candidate.artifactId === next.artifact.id,
          );
          const publication = newestPublication(currentPublication ?? null, next.publication);
          if (next.publication && publication === next.publication) {
            applyPublicationStatus(next.publication);
          }
          setDetail({ ...next, publication });
        }
      } catch (cause) {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : "Could not read workflow artifact.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadDetail();
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  useEffect(() => {
    if (tab !== "source" || !selectedId || !detail?.sourceAvailable || sourceText != null) return;
    let cancelled = false;
    const controller = new AbortController();
    setSourceLoading(true);
    setSourceError(null);

    async function loadSource() {
      try {
        const response = await fetch(workflowCatalogSourceUrl(selectedId!), {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as { error?: string } | null;
          throw new Error(body?.error ?? `Exact source request failed (${response.status}).`);
        }
        const text = await response.text();
        if (!cancelled) setSourceText(text);
      } catch (cause) {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        if (!cancelled) {
          setSourceError(cause instanceof Error ? cause.message : "Could not read exact source.");
        }
      } finally {
        if (!cancelled) setSourceLoading(false);
      }
    }

    void loadSource();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [detail?.sourceAvailable, selectedId, sourceText, tab]);

  /* Search and the file format filter keep their behaviour exactly; the step, the engine and "ready here" narrow beside them. */
  const matchesExceptStep = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (artifact: WorkflowCatalogArtifact) => {
      const own = facts.get(artifact.id)!;
      if (formatFilter !== "all" && artifact.format !== formatFilter) return false;
      if (engine !== "all" && own.engine !== engine) return false;
      if (hereOnly && !runnable(own)) return false;
      if (!needle) return true;
      return [artifact.displayName, artifact.id, artifact.relativePath]
        .join(" ")
        .toLowerCase()
        .includes(needle);
    };
  }, [engine, facts, formatFilter, hereOnly, query]);

  const visibleArtifacts = useMemo(
    () => ordered.filter((artifact) => matchesExceptStep(artifact) && (step === "all" || facts.get(artifact.id)!.step === step)),
    [facts, matchesExceptStep, ordered, step],
  );

  const publicationByArtifact = useMemo(
    () =>
      new Map(
        catalog.publications.items.map((publication) => [publication.artifactId, publication]),
      ),
    [catalog.publications.items],
  );

  const stepCounts = useMemo(() => {
    const counts = new Map<StepId, { total: number; ready: number }>();
    for (const artifact of ordered) {
      if (!matchesExceptStep(artifact)) continue;
      const own = facts.get(artifact.id)!;
      const entry = counts.get(own.step) ?? { total: 0, ready: 0 };
      entry.total += 1;
      if (runnable(own)) entry.ready += 1;
      counts.set(own.step, entry);
    }
    return counts;
  }, [facts, matchesExceptStep, ordered]);

  const sections = useMemo(() => {
    const byStep = new Map<StepId, WorkflowCatalogArtifact[]>();
    for (const artifact of visibleArtifacts) {
      const own = facts.get(artifact.id)!;
      const entries = byStep.get(own.step) ?? [];
      entries.push(artifact);
      byStep.set(own.step, entries);
    }
    return STEPS.filter((candidate) => byStep.has(candidate.id)).map((candidate) => ({ step: candidate, artifacts: byStep.get(candidate.id)! }));
  }, [facts, visibleArtifacts]);

  useEffect(() => {
    if (selectedId && visibleArtifacts.some((artifact) => artifact.id === selectedId)) return;
    setSelectedId(visibleArtifacts[0]?.id ?? null);
  }, [selectedId, visibleArtifacts]);

  const verifiedRevisions = catalog.artifacts.filter(
    (artifact) => artifact.revisionVerified,
  ).length;
  const readyHere = ordered.filter((artifact) => runnable(facts.get(artifact.id)!)).length;
  const engineCounts = new Map(ENGINES.map((name) => [name, catalog.artifacts.filter((artifact) => facts.get(artifact.id)!.engine === name).length]));
  const filtered = query.trim() !== "" || formatFilter !== "all" || step !== "all" || engine !== "all" || hereOnly;
  const selectedArtifact = catalog.artifacts.find((artifact) => artifact.id === selectedId) ?? null;
  const selectedDetail = detail && detail.artifact.id === selectedId ? detail : null;

  function applyPublications(publications: WorkflowPublicationSnapshot) {
    if (publications.checkedAt < publicationsRef.current.checkedAt) return;
    publicationsRef.current = publications;
    setCatalog((current) => ({ ...current, publications }));
    setDetail((current) =>
      current
        ? {
            ...current,
            publication:
              publications.items.find(
                (candidate) => candidate.artifactId === current.artifact.id,
              ) ?? null,
          }
        : current,
    );
  }

  function applyPublicationStatus(publication: WorkflowPublicationStatus) {
    applyPublications(withPublicationStatus(publicationsRef.current, publication));
  }

  async function publishOne(detailToPublish: WorkflowCatalogDetailResponse) {
    const revisionId = detailToPublish.artifact.revisionId;
    if (!revisionId) return;
    setPublishingId(detailToPublish.artifact.id);
    setError(null);
    setNotice(null);
    try {
      const result = await publishWorkflowRevision(detailToPublish.artifact.id, revisionId);
      applyPublicationStatus(result.publication);
      setNotice(
        result.outcome === "published"
          ? `Published ${detailToPublish.artifact.displayName} as exact source bytes.`
          : `${detailToPublish.artifact.displayName} was already byte-exact in ComfyUI.`,
      );
      try {
        applyPublications(await getWorkflowPublications());
      } catch {
        // The command receipt is authoritative; status refresh is best-effort.
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not publish Visual Workflow.");
      try {
        applyPublications(await getWorkflowPublications());
      } catch {
        // Preserve the command error; a page refresh can retry the read.
      }
    } finally {
      setPublishingId(null);
    }
  }

  async function copyHash(hash: string) {
    try {
      await navigator.clipboard.writeText(hash);
      setCopiedHash(hash);
      window.setTimeout(() => setCopiedHash((current) => (current === hash ? null : current)), 1400);
    } catch {
      setError("Clipboard access was denied. The full hash remains visible below.");
    }
  }

  function selectArtifact(id: string) {
    setSelectedId(id);
    if (window.matchMedia("(max-width: 1279px)").matches) {
      window.setTimeout(
        () => detailPaneRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
        0,
      );
    } else {
      /* Beside the cards the hero scrolls on its own; a new template opens at its top. */
      detailPaneRef.current?.scrollTo?.({ top: 0 });
    }
  }

  function clearFilters() {
    setQuery("");
    setFormatFilter("all");
    setStep("all");
    setEngine("all");
    setHereOnly(false);
  }

  /* A library that cannot be read is no longer green: 0 of 0 published there said "good" while nothing could be checked. */
  const libraryTone =
    catalog.publications.byState.drifted > 0 ||
    catalog.publications.byState["unsafe-target"] > 0 ||
    catalog.publications.byState["source-invalid"] > 0 ||
    catalog.publications.byState["library-unavailable"] > 0
      ? "danger"
      : !catalog.publications.libraryAvailable
        ? "neutral"
        : catalog.publications.byState.exact === catalog.publications.items.length
          ? "good"
          : "neutral";

  return (
    <div data-templates className="space-y-6 max-sm:-mx-1">
      {/*
        THE PAGE'S HEADER, in the studio's language (Canvas Studio's): the crumb as an eyebrow, the title with its
        gradient word, one plain sentence, and the catalog's five facts on the header's glass where Canvas keeps its
        libraries. The facts are the same five numbers the summary cards carried, in plain words.
      */}
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="min-w-0 flex-[1_1_24rem]">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-semibold uppercase tracking-[0.3em]">
            <Link href="/projects" className="focusable text-accent hover:underline">Projects</Link>
            <span aria-hidden className="text-muted/60">›</span>
            <span className="text-fg/70">Templates</span>
          </p>
          <h1 className={cn(PAGE_TITLE, "mt-2")}>
            Every <span className="bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent">template</span>, by what it makes
          </h1>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
            The ComfyUI workflows behind each step of a film.{" "}
            {machine ? (
              <span className="text-fg">{readyHere} of {catalog.summary.total} are ready on this {machine.label}.</span>
            ) : (
              <span className="text-fg">{catalog.summary.total} in the catalog.</span>
            )}
          </p>
        </div>
        <dl aria-label="The catalog" className="grid w-full min-w-0 grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          <HealthStat label="Templates" value={catalog.summary.total} note="every JSON found" />
          <HealthStat
            label="API / Visual"
            value={`${catalog.summary.byFormat.api} / ${catalog.summary.byFormat.ui}`}
            note="kept as distinct formats"
          />
          <HealthStat
            label="Pinned bytes"
            value={`${verifiedRevisions}/${catalog.summary.total}`}
            note="exact raw bytes match"
            tone={verifiedRevisions === catalog.summary.total ? "good" : "danger"}
          />
          <HealthStat
            label="Catalog problems"
            value={catalog.issues.length}
            note={catalog.issues.length === 0 ? "no source drift" : "inspect before use"}
            tone={catalog.issues.length === 0 ? "good" : "danger"}
          />
          <HealthStat
            label="In ComfyUI"
            value={`${catalog.publications.byState.exact}/${catalog.publications.items.length}`}
            note={publicationSummaryNote(catalog.publications)}
            tone={libraryTone}
          />
        </dl>
      </header>

      {notice && (
        <div role="status">
          <Panel tone="good" className="p-3 text-xs text-good">
            {notice} Reload ComfyUI&apos;s workflow browser to see the exact published revision.
          </Panel>
        </div>
      )}

      {error && (
        <div role="alert">
          <Panel tone="danger" className="p-3 text-xs text-danger">{error}</Panel>
        </div>
      )}

      {catalog.issues.length > 0 && (
        <Panel tone="danger" className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-medium text-danger">
              {catalog.issues.length === 1 ? "One catalog problem" : `${catalog.issues.length} catalog problems`}: look before using the templates they name
            </p>
            <Badge tone="danger">{catalog.issues.length} require inspection</Badge>
          </div>
          <div className="mt-3 max-h-56 space-y-2 overflow-y-auto">
            {catalog.issues.map((issue, index) => (
              <div key={`${issue.code}-${issue.relativePath}-${index}`} className="text-xs">
                <div className="font-mono text-2xs text-danger">{issue.code}</div>
                <div className="break-all text-danger/90">{issue.message}</div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {/*
        THE STEPS OF A FILM, AND THE ONE ROW OF FILTERS. Each step is a tile that filters the cards to it, with how many
        it holds and how many are ready here; the bars along their tops read as one path, and the chosen step's carries a
        running light. Edit closes the path and holds no template: the timeline cuts and exports in the studio. Under
        them, search, the engine, "ready here" and the file format, each the same filter it was.
      */}
      <section aria-label="Filter templates" className="zb-about-glass space-y-3 rounded-2xl p-2 sm:p-3">
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-[minmax(0,0.85fr)_repeat(3,minmax(0,1fr))_minmax(0,0.8fr)_minmax(0,1fr)]">
          {(["all", "stills", "motion", "effects", "edit", "lab", ...(stepCounts.has("other") ? ["other"] as const : [])] as const).map((option) => {
            if (option === "edit") {
              return (
                <div key="edit" className={cn(panelSurface(1, "dashed"), "relative hidden min-w-0 flex-col gap-2 p-3 pt-4 lg:flex")}>
                  <span aria-hidden className={cn("absolute inset-x-3 top-0 h-0.5 rounded-full", TONE.muted.bar)} />
                  <span className="flex items-center gap-2 font-mono text-meta text-muted"><Icon name="clapperboard" size={14} /> 04</span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-fg/80">Edit</span>
                    <span className="mt-0.5 block text-meta leading-snug text-muted">Cut and exported on the timeline, with no template.</span>
                  </span>
                </div>
              );
            }
            const meta = option === "all" ? null : STEP_BY_ID.get(option)!;
            const counts = option === "all"
              ? { total: [...stepCounts.values()].reduce((sum, entry) => sum + entry.total, 0), ready: [...stepCounts.values()].reduce((sum, entry) => sum + entry.ready, 0) }
              : stepCounts.get(option) ?? { total: 0, ready: 0 };
            const on = step === option;
            const tone = TONE[meta ? meta.tone : "accent"];
            return (
              <button
                key={option}
                type="button"
                data-step-filter={option}
                onClick={() => setStep(option)}
                aria-pressed={on}
                className={cn(
                  "focusable relative flex min-w-0 flex-col gap-2 rounded-xl p-3 pt-4 text-left transition-colors",
                  optionTone(on),
                  on ? "ring-1 ring-accent/50 shadow-[0_0_28px_-10px_var(--color-accent)]" : "ring-1 ring-line/70 hover:ring-line-strong",
                  option === "lab" && "max-lg:col-span-2",
                )}
              >
                <span aria-hidden className={cn("absolute inset-x-3 top-0 h-0.5 overflow-hidden rounded-full", meta ? tone.bar : "bg-linear-to-r from-accent/40 via-brand-violet/40 to-brand-magenta/40")}>
                  {on && <span className={cn("zb-templates-run block h-full w-full bg-linear-to-r from-transparent to-transparent", tone.run)} />}
                </span>
                <span className="flex items-center justify-between gap-2">
                  <span className={cn("flex items-center gap-2 font-mono text-meta", tone.text)}>
                    <Icon name={meta ? meta.icon : "grid"} size={14} /> {meta ? meta.mark : "All"}
                  </span>
                  <span className={cn("font-mono text-sm font-semibold tabular-nums", on ? "text-accent" : "text-fg")}>{counts.total}</span>
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-fg">{meta ? meta.name : "Everything"}</span>
                  <span className="mt-0.5 line-clamp-2 block text-meta leading-snug text-muted">
                    {meta ? meta.line : "Every workflow in the catalog, in the order a film is made."}
                  </span>
                </span>
                {machine && (
                  <span className={cn("mt-auto flex items-center gap-1.5 text-2xs font-medium", counts.ready > 0 ? "text-good" : "text-muted")}>
                    <span aria-hidden className={cn("size-1.5 rounded-full", counts.ready > 0 ? "bg-good" : "bg-muted/50")} />
                    {counts.ready} ready here
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-line/60 px-1 pt-3">
          <div className="relative min-w-0 flex-[1_1_16rem]">
            <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"><Icon name="search" size={14} /></span>
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search workflows…"
              aria-label="Search workflows"
              className="pl-9"
            />
          </div>
          <div role="group" aria-label="Engine" className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className={cn(SECTION_LABEL, "mr-0.5")}>Engine</span>
            {(["all", ...ENGINES] as const).map((option) => (
              <button
                key={option}
                type="button"
                data-engine-filter={option}
                onClick={() => setEngine(option)}
                aria-pressed={engine === option}
                title={option === "all" ? undefined : ENGINE_SUMMARY[option]}
                className={chipClass(engine === option, "xs")}
              >
                {option === "all" ? "Any" : option}
                {option !== "all" && <span className="font-mono text-3xs opacity-70">{engineCounts.get(option)}</span>}
              </button>
            ))}
          </div>
          {machine && (
            <button
              type="button"
              data-ready-filter
              onClick={() => setHereOnly((current) => !current)}
              aria-pressed={hereOnly}
              className={chipClass(hereOnly, "xs")}
            >
              <span aria-hidden className={cn("size-1.5 rounded-full", hereOnly ? "bg-accent" : "bg-good")} />
              Ready on this {machine.label}
              <span className="font-mono text-3xs opacity-70">{readyHere}</span>
            </button>
          )}
          <div role="group" aria-label="File format" className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className={cn(SECTION_LABEL, "mr-0.5")}>File</span>
            {(["all", "api", "ui", "wrapper", "invalid"] as FormatFilter[]).map((format) => (
              <button
                key={format}
                type="button"
                onClick={() => setFormatFilter(format)}
                aria-pressed={formatFilter === format}
                className={chipClass(formatFilter === format, "xs", "uppercase tracking-wide")}
              >
                {format === "all" ? `All ${catalog.summary.total}` : formatLabel(format)}
              </button>
            ))}
          </div>
          <p className="ml-auto flex items-center gap-2 text-meta text-muted" aria-live="polite">
            Showing <span className="font-mono text-fg">{visibleArtifacts.length}</span> of {catalog.summary.total}
            {filtered && (
              <Button variant="ghost" size="xs" onClick={clearFilters}>Clear</Button>
            )}
          </p>
        </div>
        {engine !== "all" && (
          <p className="px-1 pb-1 text-meta leading-relaxed text-muted"><span className="font-semibold text-fg">{engine}.</span> {ENGINE_SUMMARY[engine]}</p>
        )}
        <details className="group/how px-1 pb-1">
          <summary className="focusable inline-flex cursor-pointer list-none items-center gap-1.5 text-meta text-muted hover:text-fg [&::-webkit-details-marker]:hidden"><span aria-hidden className="transition-transform group-open/how:rotate-90">›</span> What “verified” means here</summary>
          <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-4xl space-y-1">
              <p className="text-sm font-medium text-fg">Engine capabilities and exact package evidence</p>
              <p className="text-xs leading-relaxed text-muted">
                Verified package means its recorded bytes and declared controls match; it is not a visual-quality rating.
                Canonical and reference revisions are read-only. Visual workflows retain their full
                ComfyUI canvas bytes and are never converted here. Fork creation is not enabled in
                this baseline; every future edit must create a new content-addressed revision.
              </p>
            </div>
            <Badge tone="accent">read-only source baseline</Badge>
          </div>
        </details>
      </section>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,38%)]">
        {/* The open template. Beside the cards from 1280px, held in view while they scroll; above them on a narrower screen. */}
        <div ref={detailPaneRef} className={cn("min-w-0 scroll-mt-[calc(var(--header-h)+1rem)] xl:col-start-2 xl:row-start-1 xl:[scrollbar-gutter:stable]", STICKY_MEDIA)}>
          {selectedArtifact ? (
            <TemplateHero
              artifact={selectedArtifact}
              facts={facts.get(selectedArtifact.id)!}
              machine={machine}
              detail={selectedDetail}
              loading={loading}
              tab={tab}
              tabBar={
                selectedDetail && (
                  <div className={cn(WELL, "flex flex-wrap gap-1 p-1")} role="tablist" aria-label="Workflow artifact details">
                    {detailTabs(selectedDetail).map((candidate) => (
                      <button
                        key={candidate}
                        type="button"
                        role="tab"
                        aria-selected={tab === candidate}
                        onClick={() => setTab(candidate)}
                        className={cn(
                          "focusable rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition-colors",
                          optionTone(tab === candidate),
                        )}
                      >
                        {candidate === "topology" ? "Derived API topology" : candidate}
                      </button>
                    ))}
                  </div>
                )
              }
              overview={
                selectedDetail && (
                  <ArtifactOverview
                    detail={selectedDetail}
                    facts={facts.get(selectedArtifact.id)!}
                    copiedHash={copiedHash}
                    onCopyHash={copyHash}
                  />
                )
              }
              topology={
                selectedDetail?.graph && (
                  <div className="space-y-2">
                    <p className="text-meta leading-relaxed text-muted">
                      This is a derived view of API node connections, not a ComfyUI Visual Workflow
                      canvas and not evidence of output quality.
                    </p>
                    <FlowView graph={selectedDetail.graph} />
                  </div>
                )
              }
              models={
                selectedDetail && (
                  <Panel level={2} className="divide-y divide-line">
                    {selectedDetail.models.length === 0 && (
                      <p className="p-4 text-sm text-muted">No model file references were detected.</p>
                    )}
                    {selectedDetail.models.map((model, index) => (
                      <div key={`${model.nodeId}-${model.key}-${index}`} className="px-4 py-3">
                        <div className="break-all font-mono text-xs text-fg">{model.value}</div>
                        <div className="mt-1 text-2xs text-muted">
                          {model.classType} · {model.key} · node #{model.nodeId}
                        </div>
                      </div>
                    ))}
                  </Panel>
                )
              }
              source={
                selectedDetail && (
                  <Panel level={2} className="overflow-hidden">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
                      <div>
                        <p className="text-xs font-medium text-fg">Exact source bytes</p>
                        <p className="text-2xs text-muted">
                          Read-only; no parse-and-reserialize step.
                        </p>
                      </div>
                      {selectedDetail.sourceAvailable && (
                        <a
                          href={workflowCatalogSourceUrl(selectedDetail.artifact.id)}
                          download
                          className={cn(CONTROL_SURFACE, "focusable inline-flex h-8 items-center px-3 text-xs font-medium text-fg hover:border-line-strong")}
                        >
                          Download exact artifact
                        </a>
                      )}
                    </div>
                    {sourceLoading && (
                      <div className="grid h-48 place-items-center" role="status">
                        <span className="inline-flex items-center gap-2 text-xs text-muted">
                          <Spinner /> Loading exact source…
                        </span>
                      </div>
                    )}
                    {sourceError && <p className="p-4 text-xs text-danger">{sourceError}</p>}
                    {!selectedDetail.sourceAvailable && (
                      <p className="p-4 text-xs text-warm">
                        Exact export is unavailable because this revision is missing, unregistered,
                        or no longer matches its catalog identity.
                      </p>
                    )}
                    {sourceText != null && (
                      <>
                        {sourceText.length > SOURCE_PREVIEW_LIMIT && (
                          <p className="border-b border-line bg-warm/10 px-4 py-2 text-2xs text-warm">
                            Preview capped at {SOURCE_PREVIEW_LIMIT.toLocaleString()} characters. The
                            exact download remains complete.
                          </p>
                        )}
                        <pre className="max-h-[620px] overflow-auto whitespace-pre p-4 font-mono text-2xs leading-relaxed text-fg/85">
                          {sourceText.slice(0, SOURCE_PREVIEW_LIMIT)}
                        </pre>
                      </>
                    )}
                  </Panel>
                )
              }
              publication={
                selectedDetail?.publication ? (
                  <PublicationCard
                    publication={selectedDetail.publication}
                    operationalStatus={selectedDetail.artifact.operationalStatus}
                    publishing={publishingId === selectedDetail.artifact.id}
                    publishDisabled={publishingId !== null}
                    onPublish={() => void publishOne(selectedDetail)}
                  />
                ) : null
              }
            />
          ) : (
            <Panel tone="dashed" className="grid min-h-72 place-items-center p-12 text-center text-sm text-muted">
              {catalog.artifacts.length === 0 ? "The catalog holds no templates." : "No template matches these filters."}
            </Panel>
          )}
        </div>

        <div key={step} className="min-w-0 space-y-10 xl:col-start-1 xl:row-start-1">
          {sections.map(({ step: section, artifacts }) => {
            const main = artifacts.filter((artifact) => facts.get(artifact.id)!.fold === "main");
            const elsewhere = artifacts.filter((artifact) => facts.get(artifact.id)!.fold === "elsewhere");
            const retired = artifacts.filter((artifact) => facts.get(artifact.id)!.fold === "retired");
            const engines = ENGINES.filter((name) => artifacts.some((artifact) => facts.get(artifact.id)!.engine === name));
            const counts = stepCounts.get(section.id) ?? { total: artifacts.length, ready: 0 };
            const card = (artifact: WorkflowCatalogArtifact, index: number) => (
              <TemplateCard
                key={artifact.id}
                artifact={artifact}
                facts={facts.get(artifact.id)!}
                publication={publicationByArtifact.get(artifact.id) ?? null}
                selected={artifact.id === selectedId}
                index={index}
                onSelect={() => selectArtifact(artifact.id)}
              />
            );
            return (
              <section key={section.id} aria-label={section.name} data-step={section.id} className="min-w-0">
                <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
                  <div className="flex min-w-0 items-end gap-4">
                    <span aria-hidden className={cn("font-mono text-4xl font-semibold leading-none tracking-tighter opacity-80", TONE[section.tone].text)}>{section.mark}</span>
                    <div className="min-w-0">
                      <Heading as="h2">{section.name}</Heading>
                      <p className="mt-0.5 text-sm text-muted">{section.line}</p>
                    </div>
                  </div>
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
                    {machine && <span className="text-good">{counts.ready} ready here</span>}
                    <span>{artifacts.length} shown</span>
                    {engines.length > 0 && <span className="text-fg/70">{engines.join(" · ")}</span>}
                  </p>
                </div>
                {main.length > 0 && (
                  <div className={CARD_GRID}>{main.map(card)}</div>
                )}
                {elsewhere.length > 0 && (
                  <TemplateFold kind="elsewhere" count={elsewhere.length} hint={machine ? hostsSentence(elsewhere.map((artifact) => facts.get(artifact.id)!.hosts)) : null}>
                    {elsewhere.map(card)}
                  </TemplateFold>
                )}
                {retired.length > 0 && (
                  <TemplateFold kind="retired" count={retired.length} hint="Kept so old runs and receipts still read; a retired template refuses new runs.">
                    {retired.map(card)}
                  </TemplateFold>
                )}
              </section>
            );
          })}
          {visibleArtifacts.length === 0 && (
            <Panel tone="dashed" className="p-10 text-center text-sm text-muted">
              <p>No workflow matches this filter.</p>
              {filtered && <Button variant="subtle" size="sm" className="mt-3" onClick={clearFilters}>Show every template</Button>}
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}

const CARD_GRID = "grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))]";

/** Which machines run the folded cards, in a sentence. */
function hostsSentence(hosts: readonly (readonly WorkflowHostProfile[] | null)[]): string {
  const names = new Set<string>();
  for (const list of hosts) for (const profile of list ?? []) names.add(WORKFLOW_HOST_LABELS[profile]);
  return names.size > 0 ? `They run on ${[...names].join(" or ")}. Open one to read it.` : "Open one to read it.";
}

function HealthStat({
  label,
  value,
  note,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  note: string;
  tone?: "neutral" | "good" | "danger";
}) {
  return (
    <div className="zb-hdr-chip min-w-0 rounded-xl px-3 py-2 sm:min-w-[7.5rem]">
      <dt className="text-2xs font-semibold uppercase tracking-wider text-muted">{label}</dt>
      <dd className={cn("mt-0.5 font-mono text-lg font-semibold tabular-nums", tone === "good" ? "text-good" : tone === "danger" ? "text-danger" : "text-fg")}>
        {value}
      </dd>
      <dd className="truncate text-2xs text-muted" title={note}>{note}</dd>
    </div>
  );
}

/** Templates a step holds that this machine cannot run, or that are retired: folded, counted, and every one still a card. */
function TemplateFold({ kind, count, hint, children }: { kind: "elsewhere" | "retired"; count: number; hint: string | null; children: React.ReactNode }) {
  return (
    <details data-fold={kind} className="group/fold mt-4">
      <summary className="focusable flex cursor-pointer list-none items-center gap-3 rounded-lg py-1.5 text-sm text-muted hover:text-fg [&::-webkit-details-marker]:hidden"><span aria-hidden className="grid size-5 place-items-center rounded-full ring-1 ring-line-strong transition-transform group-open/fold:rotate-90">›</span><span className="font-medium text-fg/85">{kind === "elsewhere" ? "Not on this machine" : "Retired"}</span><span className="font-mono text-meta">{count}</span>{hint && <span className="hidden min-w-0 truncate text-meta sm:inline">{hint}</span>}</summary>
      <div className={cn(CARD_GRID, "mt-3")}>{children}</div>
    </details>
  );
}

function TemplateCard({
  artifact,
  facts,
  publication,
  selected,
  index,
  onSelect,
}: {
  artifact: WorkflowCatalogArtifact;
  facts: TemplateFacts;
  publication: WorkflowPublicationStatus | null;
  selected: boolean;
  index: number;
  onSelect: () => void;
}) {
  const tone = facts.fold === "main" ? STEP_BY_ID.get(facts.step)!.tone : "muted";
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected ? "true" : undefined}
      data-template={artifact.id}
      style={index < 16 ? { animationDelay: `${index * 35}ms` } : undefined}
      className={cn(
        panelSurface(1, selected ? "selected" : "default"),
        "zb-home-rise focusable group/card flex min-w-0 overflow-hidden text-left transition duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0 sm:flex-col",
        selected ? "shadow-[0_0_32px_-12px_var(--color-accent)]" : "hover:border-line-strong",
        facts.fold !== "main" && !selected && "opacity-80 hover:opacity-100",
      )}
    >
      <span className="relative w-24 shrink-0 self-stretch overflow-hidden bg-bg sm:h-28 sm:w-full">
        <span aria-hidden className={cn("absolute inset-0 bg-radial-[at_30%_20%] to-transparent to-70%", TONE[tone].glow)} />
        <GraphGlyph seed={artifact.id} count={artifact.nodeCount ?? 0} tone={tone} live={selected} />
        <span className="absolute bottom-1.5 left-2 hidden font-mono text-3xs uppercase tracking-wider text-muted sm:block">{artifact.nodeCount ?? "?"} nodes</span>
        {facts.engine && (
          <span className={cn(GLASS_CHIP, "absolute right-1.5 top-1.5 hidden sm:inline-flex")}>{facts.engine}</span>
        )}
        {/* The calm status on the picture where the card stands tall; on a phone's row card it closes the card instead. */}
        <span className={cn(GLASS_CHIP, "absolute left-1.5 top-1.5 hidden sm:inline-flex", STATE_TEXT[facts.state])}>
          <span aria-hidden className={cn("size-1.5 rounded-full", STATE_DOT[facts.state])} />
          {STATE_WORD[facts.state]}
        </span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 p-3">
        <span className="flex items-start justify-between gap-2">
          <span className="min-w-0 text-sm font-semibold leading-snug text-fg">{facts.name}</span>
          <span className={cn("flex shrink-0 items-center gap-1.5 pt-0.5 text-2xs font-medium sm:hidden", STATE_TEXT[facts.state])}>
            <span aria-hidden className={cn("size-1.5 rounded-full", STATE_DOT[facts.state])} />
            {STATE_WORD[facts.state]}
          </span>
        </span>
        <span className="line-clamp-2 text-meta leading-snug text-muted">{knownConsumer(artifact.id) ?? facts.line}</span>
        {facts.tags.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {facts.tags.map((tag) => (
              <span key={tag} className={cn(PILL, "px-1.5 py-px text-3xs font-medium text-fg/75")}>{tag}</span>
            ))}
          </span>
        )}
        <span className="mt-auto block truncate pt-1 font-mono text-3xs text-muted/80" title={artifact.displayName}>{artifact.displayName}</span>
        <span className="flex items-center gap-1.5 text-2xs text-muted">
          {facts.engine && <span className="sm:hidden">{facts.engine} ·</span>}
          <span className="sm:hidden">{artifact.nodeCount ?? "?"} nodes ·</span>
          <span className={statusTextClass(artifact.operationalStatus)}>{statusLabel(artifact.operationalStatus)}</span>
        </span>
        {publication && (
          <span className={cn("text-2xs", publicationTextClass(publication.state))}>
            ComfyUI: {publicationStateLabel(publication.state)}
          </span>
        )}
      </span>
    </button>
  );
}

const GLASS_CHIP = "items-center gap-1.5 rounded-full bg-bg/70 px-2 py-0.5 text-3xs font-semibold text-fg/90 ring-1 ring-inset ring-white/10 backdrop-blur-md";

// ── Graph pictures ────────────────────────────────────────────────────────────

/** A small deterministic generator, so a template's picture is the same on every visit. */
function seeded(text: string): () => number {
  let state = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    state ^= text.charCodeAt(index);
    state = Math.imul(state, 16777619);
  }
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

interface GlyphPoint { readonly x: number; readonly y: number; readonly col: number }

/**
 * A GRAPH DRAWN FROM ITS NODE COUNT (no sample render is referenced by the catalog): as many dots as the template has
 * nodes, in columns from what loads to what comes out, each joined to the next column. A picture of the template's
 * size and shape, not its wiring; the open template's hero draws its real wiring.
 */
function glyphLayout(seed: string, count: number) {
  const random = seeded(seed);
  const total = Math.max(3, Math.min(count || 3, 64));
  const columns = Math.max(3, Math.min(8, Math.round(Math.sqrt(total) * 1.15)));
  const per = new Array<number>(columns).fill(1);
  for (let left = total - columns; left > 0; left -= 1) per[Math.floor(random() * (columns - 1))] += 1;
  const width = 320;
  const height = 150;
  const nodes: GlyphPoint[][] = per.map((size, col) =>
    Array.from({ length: size }, (_, row) => ({
      col,
      x: 22 + (col * (width - 44)) / (columns - 1) + (col > 0 && col < columns - 1 ? (random() - 0.5) * 10 : 0),
      y: size === 1 ? height / 2 + (random() - 0.5) * 30 : 18 + ((row + 0.5) * (height - 36)) / size + (random() - 0.5) * 6,
    })),
  );
  const edges: [GlyphPoint, GlyphPoint][] = [];
  for (let col = 0; col < columns - 1; col += 1) {
    const next = nodes[col + 1];
    const fed = new Set<number>();
    for (const from of nodes[col]) {
      const target = Math.floor(random() * next.length);
      edges.push([from, next[target]]);
      fed.add(target);
      if (random() < 0.3 && next.length > 1) {
        const second = Math.floor(random() * next.length);
        edges.push([from, next[second]]);
        fed.add(second);
      }
    }
    next.forEach((point, index) => {
      if (!fed.has(index)) edges.push([nodes[col][Math.floor(random() * nodes[col].length)], point]);
    });
  }
  return { nodes: nodes.flat(), edges, columns, width, height };
}

const curve = (from: { x: number; y: number }, to: { x: number; y: number }) => {
  const mid = (from.x + to.x) / 2;
  return `M${from.x.toFixed(1)} ${from.y.toFixed(1)}C${mid.toFixed(1)} ${from.y.toFixed(1)} ${mid.toFixed(1)} ${to.y.toFixed(1)} ${to.x.toFixed(1)} ${to.y.toFixed(1)}`;
};

function GraphGlyph({ seed, count, tone, live = false, className }: { seed: string; count: number; tone: StepTone; live?: boolean; className?: string }) {
  const layout = glyphLayout(seed, count);
  const last = layout.columns - 1;
  return (
    <svg aria-hidden viewBox={`0 0 ${layout.width} ${layout.height}`} preserveAspectRatio="xMidYMid meet" className={cn("absolute inset-0 h-full w-full", className)}>
      <g className={cn("fill-none transition-opacity duration-500 group-hover/card:opacity-100", TONE[tone].stroke, live ? "opacity-100" : "opacity-70")}>
        {layout.edges.map(([from, to], index) => (
          <path key={index} d={curve(from, to)} strokeWidth={1} vectorEffect="non-scaling-stroke" />
        ))}
      </g>
      {layout.nodes.map((point, index) => (
        point.col === last ? (
          <g key={index}>
            <circle cx={point.x} cy={point.y} r={11} className={cn(TONE[tone].halo, live && "zb-templates-twinkle")} />
            <circle cx={point.x} cy={point.y} r={4.5} className={TONE[tone].fill} />
          </g>
        ) : (
          <circle key={index} cx={point.x} cy={point.y} r={point.col === 0 ? 2.6 : 2.1} className={point.col === 0 ? "fill-warm/80" : cn(TONE[tone].fill, "opacity-85")} />
        )
      ))}
    </svg>
  );
}

const CATEGORY_FILL: Record<NodeCategory, string> = {
  load: "fill-warm",
  cond: "fill-accent",
  sample: "fill-brand-violet",
  latent: "fill-good",
  decode: "fill-accent-soft",
  output: "fill-brand-magenta",
  param: "fill-muted",
  image: "fill-fg",
  audio: "fill-danger",
  other: "fill-muted",
};
const CATEGORY_DOT: Record<NodeCategory, string> = {
  load: "bg-warm",
  cond: "bg-accent",
  sample: "bg-brand-violet",
  latent: "bg-good",
  decode: "bg-accent-soft",
  output: "bg-brand-magenta",
  param: "bg-muted",
  image: "bg-fg",
  audio: "bg-danger",
  other: "bg-muted",
};

/** The open template's REAL wiring, from its derived topology: every node in its column, every link between them. */
function TopologyPicture({ graph }: { graph: FlowGraph }) {
  const width = 640;
  const height = 230;
  const columns = Math.max(1, graph.layerCount);
  const rows = new Map<number, number>();
  for (const node of graph.nodes) rows.set(node.layer, Math.max(rows.get(node.layer) ?? 0, node.row + 1));
  const place = new Map(graph.nodes.map((node) => {
    const count = rows.get(node.layer) ?? 1;
    return [node.id, {
      x: columns === 1 ? width / 2 : 26 + (node.layer * (width - 52)) / (columns - 1),
      y: count === 1 ? height / 2 : 20 + ((node.row + 0.5) * (height - 40)) / count,
    }];
  }));
  return (
    <svg aria-hidden viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet" className="absolute inset-0 h-full w-full">
      <g className="fill-none stroke-line-strong/70">
        {graph.edges.map((edge, index) => {
          const from = place.get(edge.from);
          const to = place.get(edge.to);
          return from && to ? <path key={index} d={curve(from, to)} strokeWidth={1} vectorEffect="non-scaling-stroke" /> : null;
        })}
      </g>
      {graph.nodes.map((node, index) => {
        const at = place.get(node.id)!;
        return node.category === "output" ? (
          <g key={node.id}>
            <circle cx={at.x} cy={at.y} r={13} className="zb-templates-twinkle fill-brand-magenta/20" style={{ animationDelay: `${-index * 0.4}s` }} />
            <circle cx={at.x} cy={at.y} r={5.5} className={CATEGORY_FILL[node.category]} />
          </g>
        ) : (
          <circle key={node.id} cx={at.x} cy={at.y} r={3.6} className={CATEGORY_FILL[node.category]} />
        );
      })}
    </svg>
  );
}

// ── The open template ─────────────────────────────────────────────────────────

const ROLE_WORDS: Readonly<Record<string, string>> = {
  "diffusion-model": "Image model",
  "ltx-transformer": "Video model",
  "text-encoder": "Reads the words",
  vae: "Image decoder",
  "video-vae": "Video decoder",
  "audio-vae": "Sound decoder",
  "latent-spatial-upscaler": "Upscaler",
  "latent-upscaler": "Upscaler",
  "latent-temporal-upscaler": "Frame doubler",
  "ic-lora": "Effect adapter",
  lora: "Adapter",
  "distilled-lora": "Distilled adapter",
};

function formatGigabytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** What goes in, in the slot's own words: the words, then each declared input. */
function inputsOf(artifact: WorkflowCatalogArtifact) {
  const slotLabel = new Map(artifact.declaredSlots.map((slot) => [slot.id, slot.label]));
  const words = artifact.declaredSlots.find((slot) => slot.id === "prompt");
  const declared = artifact.declaredArtifacts
    .filter((entry) => entry.direction === "input")
    .map((entry) => ({ key: entry.id, kind: entry.mediaKind, label: (entry.slotId && slotLabel.get(entry.slotId)) || humanize(entry.id), description: entry.description }));
  return [...(words ? [{ key: "words", kind: "words", label: words.label, description: words.description }] : []), ...declared];
}

function humanize(id: string): string {
  const text = id.replace(/[-_]+/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const KIND_ICON: Readonly<Record<string, string>> = { words: "Aa", image: "▣", video: "▶", audio: "♪" };

/** Where it runs, from workflow-hosts.json, and, when its catalog status says no run can use it, that first. */
function whereItRuns(facts: TemplateFacts, artifact: WorkflowCatalogArtifact, machine: TemplateMachine | null): string {
  /* lib/comfy/workflow-package-server.ts: only a sovereign (verified) revision compiles for execution. */
  const status = artifact.operationalStatus === "retired"
    ? "Retired: only a verified package runs, and the runs and receipts that name it still read. "
    : artifact.operationalStatus === "quarantined"
      ? "Quarantined: kept for inspection; only a verified package runs. "
      : artifact.operationalStatus === "unverified"
        ? "Not verified yet; only a verified package runs. "
        : "";
  if (facts.hosts === null) {
    if (status) return `${status}No machine is named for it.`;
    return machine ? `Runs on every machine, this ${machine.label} included.` : "Runs on every machine.";
  }
  const named = facts.hosts.map((profile) => WORKFLOW_HOST_LABELS[profile]).join(" or ");
  if (!machine) return `${status}Runs only on ${named}.`;
  if (facts.fit === "here") return status ? `${status}It is scoped to ${named}: this machine.` : `Runs only on ${named}: this machine.`;
  return `${status}${workflowPackagesHostRefusal(facts.name, [artifact.id], machine.profile) ?? `Runs only on ${named}.`}`;
}

function TemplateHero({
  artifact,
  facts,
  machine,
  detail,
  loading,
  tab,
  tabBar,
  overview,
  topology,
  models,
  source,
  publication,
}: {
  artifact: WorkflowCatalogArtifact;
  facts: TemplateFacts;
  machine: TemplateMachine | null;
  detail: WorkflowCatalogDetailResponse | null;
  loading: boolean;
  tab: DetailTab;
  tabBar: React.ReactNode;
  overview: React.ReactNode;
  topology: React.ReactNode;
  models: React.ReactNode;
  source: React.ReactNode;
  publication: React.ReactNode;
}) {
  const meta = STEP_BY_ID.get(facts.step)!;
  const tone = facts.fold === "main" ? meta.tone : "muted";
  const inputs = inputsOf(artifact);
  const outputs = artifact.declaredArtifacts.filter((entry) => entry.direction === "output");
  const manifest = artifact.modelManifest?.artifacts ?? [];
  const categories = detail?.graph ? [...new Set(detail.graph.nodes.map((node) => node.category))] : [];
  return (
    <article aria-label={`${facts.name}: the open template`} className="zb-about-glass overflow-hidden rounded-2xl">
      <div key={artifact.id} className="zb-about-swap">
        <div className="relative h-56 overflow-hidden bg-bg sm:h-64">
          <span aria-hidden className={cn("absolute inset-0 bg-radial-[at_25%_15%] to-transparent to-75%", TONE[tone].glow)} />
          <span aria-hidden className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:28px_28px] opacity-20 [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_75%)]" />
          <span className="absolute inset-x-4 bottom-10 top-12">
            {detail?.graph ? <TopologyPicture graph={detail.graph} /> : <GraphGlyph seed={artifact.id} count={artifact.nodeCount ?? 0} tone={tone} live />}
          </span>
          <span aria-hidden className={cn("zb-templates-sweep pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-linear-to-r from-transparent to-transparent opacity-60", TONE[tone].wash)} />
          {/* One wrapping row, so on a phone the status drops under the step and engine rather than over them. */}
          <span className="absolute inset-x-3 top-3 flex flex-wrap items-center gap-1.5">
            <span className={cn(GLASS_CHIP, "inline-flex uppercase tracking-[0.2em]", TONE[meta.tone].text)}>{meta.mark === "Lab" ? "R&D Lab" : `${meta.mark} · ${meta.name}`}</span>
            {facts.engine && <span className={cn(GLASS_CHIP, "inline-flex")}>{facts.engine}</span>}
            <span className={cn(GLASS_CHIP, "ml-auto inline-flex text-2xs", STATE_TEXT[facts.state])}>
              <span aria-hidden className={cn("size-1.5 rounded-full", STATE_DOT[facts.state])} />
              {STATE_WORD[facts.state]}
            </span>
          </span>
          <span className="absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2">
            <span className={cn(GLASS_CHIP, "inline-flex font-mono font-medium")}>
              {artifact.nodeCount ?? "?"} nodes · {artifact.declaredSlots.length} controls · {manifest.length} models
            </span>
            {loading && !detail ? (
              <span role="status" className={cn(GLASS_CHIP, "inline-flex text-muted")}><Spinner className="size-3" /> Reading its graph…</span>
            ) : categories.length > 0 ? (
              <span aria-label="Node kinds" className="hidden flex-wrap items-center gap-2 sm:flex">
                {categories.map((category) => (
                  <span key={category} className="flex items-center gap-1 text-3xs font-medium text-fg/75">
                    <span aria-hidden className={cn("size-1.5 rounded-full", CATEGORY_DOT[category])} />
                    {CATEGORY_LABEL[category]}
                  </span>
                ))}
              </span>
            ) : null}
          </span>
        </div>

        <div className="space-y-2 px-4 pt-5 sm:px-6 sm:pt-6">
          <Heading as="h2" className="min-w-0">
            <span className="block text-2xl font-semibold leading-tight tracking-tight text-fg sm:text-3xl">{facts.name}</span>
            <span className="mt-1.5 block break-words font-mono text-2xs font-normal tracking-normal text-muted">{artifact.displayName}</span>
          </Heading>
          <p className="max-w-2xl text-sm leading-relaxed text-fg/85">{facts.line}</p>
          {facts.consumer && (
            <p className="max-w-2xl text-meta leading-relaxed text-muted">
              {knownConsumer(artifact.id) && <span className="font-semibold text-fg/80">In the studio: </span>}
              {facts.consumer}
            </p>
          )}
          {facts.tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {facts.tags.map((tag) => <Badge key={tag} tone="muted">{tag}</Badge>)}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-6 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-y border-line/60 py-3">
          <p className={cn("flex min-w-0 flex-[1_1_16rem] items-start gap-2 text-meta leading-relaxed", facts.fit === "elsewhere" ? "text-warm" : "text-fg/85")}>
            <span aria-hidden className={cn("mt-1 size-1.5 shrink-0 rounded-full", STATE_DOT[facts.state])} />
            {whereItRuns(facts, artifact, machine)}
          </p>
          {detail?.sourceAvailable && (
            <a
              href={workflowCatalogSourceUrl(artifact.id)}
              download
              className={cn(CONTROL_SURFACE, "focusable inline-flex h-8 items-center px-3 text-xs font-medium text-fg hover:border-line-strong")}
            >
              Download exact JSON
            </a>
          )}
        </div>

        {facts.engine && (
          <p className="text-meta leading-relaxed text-muted"><span className="font-semibold text-fg/80">{facts.engine}: </span>{ENGINE_SUMMARY[facts.engine]}</p>
        )}

        {/* What goes in and what comes out, as the About page's steps say it. */}
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1.3fr)_auto_minmax(0,1fr)] sm:items-start">
          <div className="min-w-0 space-y-2">
            <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-muted">Goes in</p>
            {inputs.length === 0 ? (
              <p className="text-sm text-muted">Nothing declared.</p>
            ) : (
              <ul className="space-y-2">
                {inputs.map((input) => (
                  <li key={input.key} className="flex min-w-0 items-start gap-2.5">
                    <span aria-hidden className={cn(WELL, "grid size-7 shrink-0 place-items-center font-mono text-meta text-accent")}>{KIND_ICON[input.kind] ?? "·"}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-fg">{input.label}</span>
                      <span className="block text-meta leading-snug text-muted">{input.description}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <span aria-hidden className="hidden h-px w-10 overflow-hidden bg-line-strong/60 sm:mt-10 sm:block">
            <span className="zb-templates-run block h-px w-full bg-linear-to-r from-transparent via-accent to-transparent" />
          </span>
          <div className="min-w-0 space-y-2">
            <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-muted">Comes out</p>
            {outputs.length === 0 ? (
              <p className="text-sm text-muted">Nothing declared.</p>
            ) : (
              <ul className="space-y-2">
                {outputs.map((output) => (
                  <li key={output.id} className="flex min-w-0 items-start gap-2.5">
                    <span aria-hidden className={cn(WELL, "grid size-7 shrink-0 place-items-center font-mono text-meta", TONE[tone].text)}>{KIND_ICON[output.mediaKind] ?? "·"}</span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium capitalize text-fg">{output.mediaKind === "video" ? "A take" : output.mediaKind === "image" ? "A picture" : output.mediaKind}</span>
                      <span className="block text-meta leading-snug text-muted">{output.description}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-muted">Models it loads</p>
          {manifest.length === 0 ? (
            <p className="text-meta text-muted">{detail && detail.models.length > 0 ? `${detail.models.length} model file reference${detail.models.length === 1 ? "" : "s"} in its graph, with no byte-bound model list; see Advanced.` : "No byte-bound model list."}</p>
          ) : (
            <ul className="grid gap-1.5 sm:grid-cols-2">
              {manifest.map((model) => (
                <li key={`${model.role}-${model.locator}`} className={cn(PANEL_2, "min-w-0 px-3 py-2")}>
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-meta font-semibold text-fg">{ROLE_WORDS[model.role] ?? humanize(model.role)}</span>
                    <span className="shrink-0 font-mono text-3xs text-muted">{formatGigabytes(model.byteLength)}</span>
                  </span>
                  <span className="block truncate font-mono text-3xs text-muted" title={model.locator}>{model.locator.split("/").at(-1)}</span>
                </li>
              ))}
            </ul>
          )}
          {artifact.adapterSlots && artifact.adapterSlots.length > 0 && (
            <p className="text-meta text-muted">Also loads one registered {artifact.adapterSlots.map((slot) => slot.engineFamily).join(" or ")} adapter, chosen per run.</p>
          )}
        </div>

        {detail && detail.issues.length > 0 && (
          <Panel tone="danger" className="p-4">
            <p className="mb-2 text-xs font-medium text-danger">Catalog problems with this template</p>
            <div className="space-y-1">
              {detail.issues.map((issue) => (
                <p key={`${issue.code}-${issue.relativePath}`} className="text-xs text-danger/90">
                  {issue.code}: {issue.message}
                </p>
              ))}
            </div>
          </Panel>
        )}

        {publication}

        {/* THE ENGINEERING, NEVER DELETED: the badges, hashes, ids, provenance, declared controls, the derived topology,
            the raw model references and the exact source bytes, as the page always had them. */}
        <details className="group/advanced">
          <summary className={cn(WELL, "focusable flex cursor-pointer list-none items-center gap-3 px-4 py-3 text-sm font-semibold text-fg hover:border-line-strong [&::-webkit-details-marker]:hidden")}><span aria-hidden className="text-accent transition-transform group-open/advanced:rotate-90">›</span>Advanced<span className="min-w-0 truncate text-meta font-normal text-muted">hashes, controls, provenance, graph and source</span></summary>
          <div className="mt-4 space-y-4">
            {!detail ? (
              <p className="flex items-center gap-2 text-xs text-muted" role={loading ? "status" : undefined}>{loading ? <><Spinner /> Loading workflow…</> : "The exact graph is not loaded."}</p>
            ) : (
              <>
                {tabBar}
                {tab === "overview" && <div role="tabpanel">{overview}</div>}
                {tab === "topology" && topology && <div role="tabpanel">{topology}</div>}
                {tab === "models" && <div role="tabpanel">{models}</div>}
                {tab === "source" && <div role="tabpanel">{source}</div>}
              </>
            )}
          </div>
        </details>
      </div>
    </article>
  );
}

function ArtifactHeader({ detail }: { detail: WorkflowCatalogDetailResponse }) {
  const { artifact } = detail;
  return (
    <div className="space-y-2">
      <p className="break-all font-mono text-2xs text-muted">{artifact.relativePath}</p>
      <div className="flex flex-wrap gap-2">
        <Badge tone={artifact.format === "api" ? "accent" : artifact.format === "ui" ? "warm" : "muted"}>
          {formatLabel(artifact.format)} format
        </Badge>
        <Badge tone="neutral">{provenanceLabel(artifact.provenanceClass)}</Badge>
        <Badge tone={statusTone(artifact.operationalStatus)}>{statusLabel(artifact.operationalStatus)}</Badge>
        <Badge tone="muted">{roleLabel(artifact.artifactRole)}</Badge>
        <Badge tone={artifact.revisionVerified ? "good" : "danger"}>
          {revisionStateLabel(artifact)}
        </Badge>
      </div>
    </div>
  );
}

function ArtifactOverview({
  detail,
  facts,
  copiedHash,
  onCopyHash,
}: {
  detail: WorkflowCatalogDetailResponse;
  facts: TemplateFacts;
  copiedHash: string | null;
  onCopyHash: (hash: string) => Promise<void>;
}) {
  const { artifact } = detail;
  const scope = scopedWorkflowPackages().find((entry) => entry.packageId === artifact.id) ?? null;
  return (
    <div className="space-y-4">
      <ArtifactHeader detail={detail} />

      <Panel level={2} className="p-4">
        <p className="text-sm leading-relaxed text-fg">{artifactExplanation(artifact)}</p>
        <p className="mt-2 text-xs leading-relaxed text-muted">{formatExplanation(artifact)}</p>
      </Panel>

      <div className="grid gap-3 2xl:grid-cols-2">
        <HashCard
          label="Exact raw-byte SHA-256"
          hash={artifact.rawSha256}
          copied={copiedHash === artifact.rawSha256}
          onCopy={onCopyHash}
        />
        <HashCard
          label="Structural JSON SHA-256"
          hash={artifact.structuralSha256}
          copied={copiedHash === artifact.structuralSha256}
          onCopy={onCopyHash}
        />
        <FactCard label="Catalog / lineage ID" value={artifact.id} mono />
        <FactCard label="Content-addressed revision ID" value={artifact.revisionId ?? "unavailable"} mono />
        <FactCard
          label="Size / nodes"
          value={`${formatBytes(artifact.byteLength)} · ${artifact.nodeCount ?? "unknown"} nodes`}
        />
        <FactCard
          label="Machine scope"
          value={scope ? `${scope.profiles.map((profile) => WORKFLOW_HOST_LABELS[profile]).join(" or ")}: ${scope.why}` : "Not scoped: every machine runs it."}
        />
      </div>

      <Panel level={2} className="space-y-2 p-4">
        <p className="text-2xs font-medium uppercase tracking-wider text-muted">Source provenance</p>
        <p className="text-xs text-fg">{artifact.sourceProvenance.label}</p>
        <p className="font-mono text-2xs text-muted">
          {artifact.sourceProvenance.verification}
          {artifact.sourceProvenance.upstreamRevision
            ? ` · ${artifact.sourceProvenance.upstreamRevision}`
            : ""}
        </p>
        {artifact.sourceProvenance.upstreamUrl && (
          <a
            href={artifact.sourceProvenance.upstreamUrl}
            target="_blank"
            rel="noreferrer"
            className="focusable inline-flex text-xs text-accent hover:underline"
          >
            {/* "Pinned" only when a revision was recorded: an upstream file named on its default branch, or a model
                card, is where the graph came from, not the exact bytes it came from. */}
            {artifact.sourceProvenance.upstreamRevision ? "Inspect pinned upstream source ↗" : "Inspect upstream source ↗"}
          </a>
        )}
      </Panel>

      {artifact.declaredArtifacts.length > 0 && (
        <Panel level={2} className="space-y-2 p-4">
          <p className="text-2xs font-medium uppercase tracking-wider text-muted">Declared artifacts</p>
          <div className="divide-y divide-line">
            {artifact.declaredArtifacts.map((entry) => (
              <div key={`${entry.direction}-${entry.id}`} className="grid gap-1 py-2 md:grid-cols-[150px_minmax(0,1fr)]">
                <div className="font-mono text-2xs text-fg">{entry.direction} · {entry.id}</div>
                <div className="text-2xs text-muted">
                  {entry.mediaKind} · {entry.cardinality}{entry.slotId ? ` · slot ${entry.slotId}` : ""}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {artifact.modelManifest && (
        <Panel level={2} className="space-y-2 p-4">
          <p className="text-2xs font-medium uppercase tracking-wider text-muted">Model manifest</p>
          <p className="break-all font-mono text-2xs text-muted">v{artifact.modelManifest.version} · {artifact.modelManifest.manifestSha256}</p>
          <div className="divide-y divide-line">
            {artifact.modelManifest.artifacts.map((model) => (
              <div key={`${model.role}-${model.locator}`} className="space-y-0.5 py-2">
                <div className="break-all font-mono text-2xs text-fg">{model.role} · {model.locator}</div>
                <div className="break-all font-mono text-3xs text-muted">{model.sha256} · {model.byteLength.toLocaleString()} bytes</div>
                <div className="text-3xs text-muted">{model.uses.map((use) => `node #${use.nodeId} ${use.classType}.${use.input}`).join(" · ")}</div>
              </div>
            ))}
          </div>
          {artifact.adapterSlots?.map((slot) => (
            <p key={slot.nodeId} className="font-mono text-2xs text-muted">adapter slot · node #{slot.nodeId} {slot.classType}.{slot.input} · {slot.engineFamily} · {slot.locatorSlotId} / {slot.strengthSlotId}</p>
          ))}
        </Panel>
      )}

      {artifact.declaredSlots.length > 0 && (
        <Panel level={2} tone="good" className="space-y-3 p-4">
          <div>
            <p className="text-sm font-medium text-fg">Declared runtime controls</p>
            <p className="mt-1 text-meta leading-relaxed text-muted">
              These exact paths are the entire mutation allowance for this API revision. Neighboring
              values remain workflow-owned and the queue boundary verifies the graph again.
            </p>
          </div>
          <div className="divide-y divide-line">
            {artifact.declaredSlots.map((slot) => (
              <div key={slot.id} className="grid gap-2 py-3 md:grid-cols-[150px_minmax(0,1fr)]">
                <div>
                  <div className="text-xs font-medium text-fg">{slot.label}</div>
                  <div className="text-2xs text-muted">{slot.valueKind}</div>
                </div>
                <div>
                  <div className="break-all font-mono text-2xs text-accent">
                    {JSON.stringify(slot.path)}
                  </div>
                  <p className="mt-1 text-meta leading-relaxed text-muted">{slot.description}</p>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      )}

      {!detail.publication && (
        <Panel level={2} className="space-y-2 p-4">
          <p className="text-sm font-medium text-fg">ComfyUI publication</p>
          <p className="text-xs leading-relaxed text-muted">
            This artifact has no registered Visual Workflow publication target. API and Visual
            equivalence is never inferred from its name or model family.
          </p>
        </Panel>
      )}

      <Panel level={2} className="space-y-2 p-4">
        <p className="text-xs font-medium uppercase tracking-wider text-muted">Not claimed</p>
        <ul className="space-y-1 text-xs leading-relaxed text-muted">
          <li>• No API/Visual equivalence is inferred from a filename or model family.</li>
          <li>• Node and model presence is not proof of output quality or workflow parity.</li>
          <li>• Publishing a Visual Workflow does not prove equivalence to any API Workflow.</li>
          <li>• The plain name, step and line above are read from {facts.step === "other" ? "this file's format and role" : "this template's declared inputs, outputs and id"}; they select nothing.</li>
        </ul>
      </Panel>
    </div>
  );
}

function PublicationCard({
  publication,
  operationalStatus,
  publishing,
  publishDisabled,
  onPublish,
}: {
  publication: WorkflowPublicationStatus;
  operationalStatus: WorkflowOperationalStatus;
  publishing: boolean;
  publishDisabled: boolean;
  onPublish: () => void;
}) {
  const canPublish = publication.state === "missing" && publication.revisionId !== null;
  return (
    <Panel
      tone={publication.state === "exact" ? "good" : publication.state === "drifted" || publication.state === "unsafe-target" ? "danger" : "default"}
      className="space-y-3 p-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-fg">ComfyUI publication</p>
          <p className="mt-1 text-xs leading-relaxed text-muted">{publication.message}</p>
        </div>
        <Badge tone={publicationTone(publication.state)}>
          {publicationStateLabel(publication.state)}
        </Badge>
      </div>

      <div>
        <p className="text-2xs font-medium uppercase tracking-wider text-muted">
          Library target
        </p>
        <p className="mt-1 break-all font-mono text-2xs text-fg">
          Workflows → {publication.targetRelativePath}
        </p>
      </div>

      {publication.state === "drifted" && (
        <div className="grid gap-2 md:grid-cols-2">
          <HashLine label="Catalog bytes" hash={publication.expectedRawSha256} />
          <HashLine label="Library bytes" hash={publication.observedRawSha256} />
        </div>
      )}

      {operationalStatus === "quarantined" && (
        <p className="text-meta leading-relaxed text-warm">
          This revision is published only as visibly quarantined reference evidence. Publication is
          not authorization to execute it or evidence that it matches a studio API lane.
        </p>
      )}

      {publication.state === "exact" && (
        <p className="text-meta leading-relaxed text-good">
          Exact bytes verified. Reload ComfyUI&apos;s workflow browser, then open the target above.
        </p>
      )}

      {canPublish && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
          <p className="max-w-xl text-meta leading-relaxed text-muted">
            This copies the pinned source bytes without conversion. An existing different file will
            be preserved and reported as drift.
          </p>
          <Button variant="primary" size="sm" disabled={publishDisabled} onClick={onPublish}>
            {publishing ? <><Spinner /> Publishing…</> : "Publish exact revision"}
          </Button>
        </div>
      )}
    </Panel>
  );
}

function HashLine({ label, hash }: { label: string; hash: string | null }) {
  return (
    <div className={cn(PANEL_2, "p-2")}>
      <p className="text-3xs font-medium uppercase tracking-wider text-muted">{label}</p>
      <p className="mt-1 break-all font-mono text-3xs text-fg">{hash ?? "unavailable"}</p>
    </div>
  );
}

function HashCard({
  label,
  hash,
  copied,
  onCopy,
}: {
  label: string;
  hash: string | null;
  copied: boolean;
  onCopy: (hash: string) => Promise<void>;
}) {
  return (
    <Panel level={2} className="space-y-2 p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-2xs font-medium uppercase tracking-wider text-muted">{label}</span>
        {hash && (
          <Button variant="ghost" size="sm" onClick={() => void onCopy(hash)}>
            {copied ? "Copied" : "Copy"}
          </Button>
        )}
      </div>
      <p className="break-all font-mono text-2xs leading-relaxed text-fg">{hash ?? "unavailable"}</p>
    </Panel>
  );
}

function FactCard({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <Panel level={2} className="space-y-2 p-4">
      <p className="text-2xs font-medium uppercase tracking-wider text-muted">{label}</p>
      <p className={cn("text-xs text-fg", mono ? "break-all font-mono text-2xs" : "break-words")}>{value}</p>
    </Panel>
  );
}

function detailTabs(detail: WorkflowCatalogDetailResponse): DetailTab[] {
  const tabs: DetailTab[] = ["overview"];
  if (detail.graph) tabs.push("topology", "models");
  tabs.push("source");
  return tabs;
}

function groupFor(artifact: WorkflowCatalogArtifact): (typeof GROUP_ORDER)[number] {
  if (artifact.operationalStatus === "sovereign") return "Verified packages";
  if (artifact.provenanceClass === "fork") return "Forks";
  if (artifact.artifactRole === "training-wrapper") return "Training wrappers";
  if (artifact.operationalStatus === "quarantined") return "Quarantined references";
  if (artifact.artifactRole === "execution") return "Canonical execution artifacts";
  if (artifact.artifactRole === "visual-editor") return "Preserved visual workflows";
  return "Supporting evidence";
}

function artifactExplanation(artifact: WorkflowCatalogArtifact): string {
  if (artifact.operationalStatus === "sovereign") {
    return "This exact API revision matches its recorded bytes and declared controls. Only its listed Declared Slots may change during a run; source, submitted, and executed graphs are checked independently. This is package verification, not a visual-quality verdict.";
  }
  if (artifact.operationalStatus === "quarantined") {
    return "This artifact is preserved for inspection but is recovery-quarantined. Its presence is evidence, not authorization to execute or train from it.";
  }
  if (artifact.artifactRole === "visual-editor") {
    return "This is a preserved ComfyUI editor artifact. It is available for visual inspection and future exact publication, but it is not a studio execution contract.";
  }
  if (artifact.artifactRole === "training-wrapper") {
    return "This file wraps a training workflow and is not itself a queueable API graph. Training remains recovery-held until its evidence contract is rebuilt.";
  }
  if (artifact.artifactRole === "execution" && artifact.provenanceClass === "canonical") {
    return "This canonical execution artifact is visible and hash-pinned, but it has not earned the current sovereign baseline status. Unverified does not mean broken; it means current parity evidence is missing.";
  }
  return "This artifact remains visible as supporting evidence. Its catalog presence does not establish execution authority, upstream provenance, or output quality.";
}

function formatExplanation(artifact: WorkflowCatalogArtifact): string {
  if (artifact.format === "ui") {
    return "ComfyUI layout, groups, links, widgets, and editor state remain in the exact source bytes. No UI→API conversion was performed.";
  }
  if (artifact.format === "api") {
    return "ComfyUI API graph shape. Execution authority is separate: only a sovereign Recipe may submit it. The optional topology tab is a derived read-only projection.";
  }
  if (artifact.format === "wrapper") {
    return "Wrapper document containing workflow-related data. It is deliberately classified separately from API and Visual workflows.";
  }
  return "The file is visible because the catalog never hides unknown artifacts, but its workflow format could not be verified.";
}

function formatLabel(format: WorkflowArtifactFormat | "all"): string {
  if (format === "ui") return "Visual";
  if (format === "api") return "API";
  if (format === "wrapper") return "Wrapper";
  if (format === "invalid") return "Invalid";
  return "All";
}

function provenanceLabel(value: WorkflowCatalogArtifact["provenanceClass"]): string {
  return value === "canonical" ? "Canonical" : value === "reference" ? "Reference" : "Fork";
}

function roleLabel(value: WorkflowCatalogArtifact["artifactRole"]): string {
  if (value === "visual-editor") return "visual editor artifact";
  if (value === "training-wrapper") return "training wrapper";
  if (value === "supporting-evidence") return "supporting evidence";
  return "execution artifact";
}

function statusLabel(status: WorkflowOperationalStatus): string {
  if (status === "sovereign") return "Verified package";
  if (status === "quarantined") return "quarantined";
  if (status === "retired") return "retired";
  return "unverified";
}

function statusTone(status: WorkflowOperationalStatus): "good" | "warm" | "danger" | "muted" {
  if (status === "sovereign") return "good";
  if (status === "quarantined") return "danger";
  if (status === "unverified") return "warm";
  return "muted";
}

function statusTextClass(status: WorkflowOperationalStatus): string {
  if (status === "sovereign") return "text-good";
  if (status === "quarantined") return "text-danger";
  if (status === "unverified") return "text-warm";
  return "text-muted";
}

function publicationStateLabel(state: WorkflowPublicationStatus["state"]): string {
  if (state === "exact") return "exact revision";
  if (state === "drifted") return "drift preserved";
  if (state === "missing") return "not published";
  if (state === "source-invalid") return "source invalid";
  if (state === "unsafe-target") return "unsafe target blocked";
  return "library unavailable";
}

function publicationTone(
  state: WorkflowPublicationStatus["state"],
): "good" | "warm" | "danger" | "muted" {
  if (state === "exact") return "good";
  if (state === "missing") return "warm";
  if (state === "drifted" || state === "unsafe-target" || state === "source-invalid") {
    return "danger";
  }
  return "muted";
}

function publicationTextClass(state: WorkflowPublicationStatus["state"]): string {
  if (state === "exact") return "text-good";
  if (state === "missing") return "text-warm";
  if (state === "drifted" || state === "unsafe-target" || state === "source-invalid") {
    return "text-danger";
  }
  return "text-muted";
}

function publicationSummaryNote(publications: WorkflowPublicationSnapshot): string {
  if (!publications.libraryAvailable) return "workflow library unavailable";
  if (publications.byState["source-invalid"] > 0) {
    return `${publications.byState["source-invalid"]} source revision${publications.byState["source-invalid"] === 1 ? "" : "s"} invalid`;
  }
  if (publications.byState.drifted > 0) {
    return `${publications.byState.drifted} drifted file${publications.byState.drifted === 1 ? "" : "s"} preserved`;
  }
  if (publications.byState["unsafe-target"] > 0) {
    return `${publications.byState["unsafe-target"]} unsafe target${publications.byState["unsafe-target"] === 1 ? "" : "s"} blocked`;
  }
  if (publications.byState.missing > 0) {
    return `${publications.byState.missing} exact revision${publications.byState.missing === 1 ? "" : "s"} missing`;
  }
  return "all registered Visual revisions exact";
}

function newestPublication(
  left: WorkflowPublicationStatus | null,
  right: WorkflowPublicationStatus | null,
): WorkflowPublicationStatus | null {
  if (!left) return right;
  if (!right) return left;
  return right.checkedAt >= left.checkedAt ? right : left;
}

function withPublicationStatus(
  snapshot: WorkflowPublicationSnapshot,
  incoming: WorkflowPublicationStatus,
): WorkflowPublicationSnapshot {
  const current = snapshot.items.find((item) => item.artifactId === incoming.artifactId) ?? null;
  const publication = newestPublication(current, incoming);
  if (publication === current) return snapshot;

  const items = snapshot.items.some((item) => item.artifactId === incoming.artifactId)
    ? snapshot.items.map((item) =>
        item.artifactId === incoming.artifactId ? publication! : item,
      )
    : [...snapshot.items, publication!];
  const byState: Record<WorkflowPublicationStatus["state"], number> = {
    exact: 0,
    drifted: 0,
    missing: 0,
    "source-invalid": 0,
    "library-unavailable": 0,
    "unsafe-target": 0,
  };
  for (const item of items) byState[item.state] += 1;
  return {
    ...snapshot,
    checkedAt: incoming.checkedAt > snapshot.checkedAt ? incoming.checkedAt : snapshot.checkedAt,
    items,
    byState,
  };
}

function formatBytes(bytes: number | null): string {
  if (bytes == null) return "unknown size";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function revisionStateLabel(artifact: WorkflowCatalogArtifact): string {
  if (artifact.revisionVerified) return "revision hash exact";
  if (!artifact.registered) return "unregistered artifact";
  if (artifact.rawSha256 == null) return "registered revision missing";
  if (artifact.expectedRawSha256 !== artifact.rawSha256) return "raw-byte hash drift";
  return "revision contract invalid";
}
