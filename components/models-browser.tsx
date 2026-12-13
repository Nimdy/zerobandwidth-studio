"use client";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { Icon } from "@/components/ui/icon";
import {
  Badge,
  Button,
  CONTROL_SURFACE,
  Heading,
  PAGE_TITLE,
  PILL,
  Panel,
  SECTION_LABEL,
  STICKY_MEDIA,
  Spinner,
  TextInput,
  WELL,
  chipClass,
  panelSurface,
} from "@/components/ui/primitives";
import { templateFacts, type TemplateFacts, type TemplateMachine } from "@/components/workflow-catalog-browser";
import type { WorkflowCatalogArtifact } from "@/lib/comfy/workflow-catalog-types";
import {
  adapterRuns,
  formatBytes,
  inventoryAnswer,
  listWords,
  modelEngines,
  modelInventory,
  modelLine,
  modelRoles,
  modelTags,
  modelTitle,
  usedBySentence,
  usersElsewhere,
  usersHere,
  workflowNames,
  type AdapterRun,
  type InventoryAdapter,
  type InventoryWorkflow,
  type ModelEntry,
  type ModelJob,
  type ModelStatus,
  type ModelUser,
  type NodePack,
  type WorkflowStep,
} from "@/lib/models/model-inventory";
import { WORKFLOW_HOST_LABELS } from "@/lib/system/hardware/workflow-hosts";
import { cn } from "@/lib/utils";

/*
 * THE MODELS PAGE, BY WHAT EACH MODEL DOES IN A FILM (owner, 2026-11-17: "put a agent on the models page and give it a
 * overhaul as well"). It was ComfyUI's folders dumped in monospace: sixty LoRAs named by a hash, 312 source files of
 * node packs, and nothing saying what a model does, how big it is, or whether this machine's workflows need it.
 *
 * It now opens on one answer (is everything this machine's workflows load installed?), where the space goes, and how
 * to add a model; then each model as a card in the section of the film it serves, with its size, its engine, the
 * workflows that load it and a calm status; the trained adapters by the training run they came from; and the node
 * packs once each. The open model is a hero beside the cards. Every path, folder, hash and file is still here, under
 * the hero's Advanced, a pack's file list and "Other files ComfyUI can see".
 *
 * Nothing about the data changed. The names are ComfyUI's (GET /api/models, as Refresh has always read them); what
 * loads each model is the catalog's own model manifests, read through the Templates page's reading of each package
 * (templateFacts), and the machine is workflow-hosts.json; the adapters are the adapter registry's rows; the sizes are
 * a read-only stat on the server (lib/models/model-sizes-server.ts). lib/models/model-inventory.ts reads them together.
 */

type Tone = "accent" | "violet" | "magenta" | "soft" | "good" | "chrome" | "warm" | "rose" | "muted";

interface JobMeta {
  readonly id: ModelJob;
  readonly mark: string;
  readonly name: string;
  readonly line: string;
  readonly tone: Tone;
}

/* In the order a film is made, then what serves every step, then the Lab and the studio's own adapters. */
const JOBS: readonly JobMeta[] = [
  { id: "stills", mark: "01", name: "Stills", line: "The image models that draw every picture: a shot's opening frame, a sketch, a cast view.", tone: "accent" },
  { id: "motion", mark: "02", name: "Motion", line: "The video model that turns a still into a take with its sound, and the adapters that change how it moves.", tone: "violet" },
  { id: "effects", mark: "03", name: "Clip effects", line: "Adapters that rework a take: sharpen, clean, colour, relight, add water or upscale.", tone: "magenta" },
  { id: "words", mark: "Aa", name: "Reading the words", line: "Text encoders: they turn your words into what an engine understands.", tone: "soft" },
  { id: "decoders", mark: "◐", name: "Decoders", line: "They turn an engine's work into pixels, frames and sound.", tone: "good" },
  { id: "upscalers", mark: "×2", name: "Upscalers", line: "They double a take's size between its two passes, or double its frames.", tone: "chrome" },
  { id: "lab", mark: "Lab", name: "R&D Lab only", line: "Loaded only by Lab experiments, never by a project's render.", tone: "warm" },
  { id: "adapters", mark: "◆", name: "Trained adapters", line: "Adapters the studio trained to hold a cast member's look, by the training run each came from.", tone: "rose" },
  { id: "other", mark: "··", name: "Other models", line: "Model files ComfyUI lists that no step claims.", tone: "muted" },
];
const JOB_BY_ID = new Map(JOBS.map((job) => [job.id, job]));

/* Static strings so Tailwind sees every class. */
const TONE: Record<Tone, { readonly text: string; readonly bar: string; readonly glow: string }> = {
  accent: { text: "text-accent", bar: "bg-accent", glow: "from-accent/25" },
  violet: { text: "text-brand-violet", bar: "bg-brand-violet", glow: "from-brand-violet/30" },
  magenta: { text: "text-brand-magenta", bar: "bg-brand-magenta", glow: "from-brand-magenta/25" },
  soft: { text: "text-accent-soft", bar: "bg-accent-soft", glow: "from-accent-soft/30" },
  good: { text: "text-good", bar: "bg-good", glow: "from-good/20" },
  chrome: { text: "text-brand-chrome", bar: "bg-brand-chrome/80", glow: "from-brand-chrome/15" },
  warm: { text: "text-warm", bar: "bg-warm", glow: "from-warm/20" },
  rose: { text: "text-brand-magenta", bar: "bg-linear-to-r from-brand-magenta to-danger", glow: "from-brand-magenta/25" },
  muted: { text: "text-muted", bar: "bg-muted/60", glow: "from-muted/10" },
};

/* The Templates page's steps, as a "used by" list groups them. */
const STEP_WORDS: Readonly<Record<WorkflowStep, { readonly mark: string; readonly name: string; readonly tone: Tone }>> = {
  stills: { mark: "01", name: "Stills", tone: "accent" },
  motion: { mark: "02", name: "Motion", tone: "violet" },
  effects: { mark: "03", name: "Clip effects", tone: "magenta" },
  lab: { mark: "Lab", name: "R&D Lab", tone: "warm" },
  other: { mark: "··", name: "Other templates", tone: "muted" },
};
const STEP_ORDER: readonly WorkflowStep[] = ["stills", "motion", "effects", "lab", "other"];

type StatusFilter = "all" | Exclude<ModelStatus, "unknown">;
const STATUS_FILTERS: readonly { readonly id: StatusFilter; readonly label: string }[] = [
  { id: "all", label: "Any status" },
  { id: "used", label: "Used by workflows" },
  { id: "elsewhere", label: "Another machine" },
  { id: "unused", label: "Not used" },
  { id: "missing", label: "Missing" },
];

const STATUS_DOT: Record<ModelStatus, string> = {
  used: "bg-good shadow-[0_0_8px_var(--color-good)]",
  elsewhere: "bg-muted/60",
  unused: "bg-line-strong",
  missing: "bg-warm shadow-[0_0_8px_var(--color-warm)]",
  unknown: "bg-muted/50",
};
const STATUS_TEXT: Record<ModelStatus, string> = {
  used: "text-good",
  elsewhere: "text-muted",
  unused: "text-muted",
  missing: "text-warm",
  unknown: "text-muted",
};

const ADAPTER_STATE_WORD: Readonly<Record<InventoryAdapter["state"], string>> = {
  available: "Kept",
  candidate: "Candidate",
  retired: "Retired",
  revoked: "Revoked",
};
const ADAPTER_STATE_DOT: Readonly<Record<InventoryAdapter["state"], string>> = {
  available: "bg-good shadow-[0_0_8px_var(--color-good)]",
  candidate: "bg-accent",
  retired: "bg-line-strong",
  revoked: "bg-danger",
};

/** The calm status, in the page's words. */
function statusWords(entry: ModelEntry): string {
  if (entry.kind === "trained-adapter") return entry.adapter ? ADAPTER_STATE_WORD[entry.adapter.state] : "Not registered";
  switch (entry.status) {
    case "used":
      return "Used by your workflows";
    case "missing":
      return "Needed but missing";
    case "unused":
      return "Installed, not used by any workflow";
    case "elsewhere":
      /* The card's line above names the machines; the status stays calm and short. */
      return "Used on another machine";
    default:
      return "Use not known";
  }
}

function statusDot(entry: ModelEntry): string {
  if (entry.kind === "trained-adapter") return entry.adapter ? ADAPTER_STATE_DOT[entry.adapter.state] : "bg-line-strong";
  return STATUS_DOT[entry.status];
}

function statusText(entry: ModelEntry): string {
  if (entry.kind === "trained-adapter") return entry.adapter?.state === "available" ? "text-good" : entry.adapter?.state === "candidate" ? "text-accent" : "text-muted";
  return STATUS_TEXT[entry.status];
}

const day = (iso: string) => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? iso : at.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
};
const steps = (n: number) => n.toLocaleString("en-US");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The catalog's packages as this page reads them: each one's Templates name, step, machine and manifest, in the order
 * the Templates page shows them (by step, the default first), so a "used by" list reads in that order too.
 */
function inventoryWorkflows(catalog: readonly WorkflowCatalogArtifact[], machine: TemplateMachine | null): readonly InventoryWorkflow[] {
  return catalog
    .map((artifact) => ({ artifact, facts: templateFacts(artifact, machine) }))
    .sort((a, b) => STEP_ORDER.indexOf(a.facts.step) - STEP_ORDER.indexOf(b.facts.step) || a.facts.rank - b.facts.rank || a.artifact.id.localeCompare(b.artifact.id))
    .map(({ artifact, facts }) => inventoryWorkflow(artifact, facts));
}

function inventoryWorkflow(artifact: WorkflowCatalogArtifact, facts: TemplateFacts): InventoryWorkflow {
  return {
    id: artifact.id,
    name: facts.name,
    step: facts.step,
    engine: facts.engine,
    here: facts.fit !== "elsewhere",
    status: artifact.operationalStatus,
    hostLabels: (facts.hosts ?? []).map((profile) => WORKFLOW_HOST_LABELS[profile]),
    models: artifact.modelManifest?.artifacts ?? [],
    loadsAdapters: (artifact.adapterSlots?.length ?? 0) > 0,
  };
}

// ── The page ──────────────────────────────────────────────────────────────────

export function ModelsBrowser({
  initialModels,
  online: initialOnline,
  comfyUrl,
  catalog = null,
  adapters = null,
  sizes = {},
  machine = null,
}: {
  initialModels: Record<string, string[]>;
  online: boolean;
  comfyUrl: string;
  /** The workflow catalog's packages; null when it could not be read (no workflow's use is then claimed). */
  catalog?: readonly WorkflowCatalogArtifact[] | null;
  /** The adapter registry's rows; null when it could not be read. */
  adapters?: readonly InventoryAdapter[] | null;
  /** Bytes on disk by locator, read on the server when the page loaded. */
  sizes?: Readonly<Record<string, number>>;
  /** This machine's hardware profile, as every gate reads it. */
  machine?: TemplateMachine | null;
}) {
  const [models, setModels] = useState(initialModels);
  const [online, setOnline] = useState(initialOnline);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [job, setJob] = useState<ModelJob | "all">("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [selectedLocator, setSelectedLocator] = useState<string | null>(null);
  const heroRef = useRef<HTMLDivElement>(null);

  async function refresh() {
    setRefreshing(true);
    try {
      const r = await fetch("/api/models", { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const d = (await r.json()) as { online: boolean; models: Record<string, string[]> };
      if (!d || typeof d.online !== "boolean" || !d.models || Array.isArray(d.models)
        || typeof d.models !== "object" || !Object.values(d.models).every((files) => Array.isArray(files) && files.every((file) => typeof file === "string"))) {
        throw new Error("Invalid model inventory response.");
      }
      setModels(d.models);
      setOnline(d.online);
      setError(null);
    } catch (cause) {
      setError(`Model inventory could not refresh. Showing the last inventory. ${cause instanceof Error ? cause.message : "Connection failed."}`);
    } finally {
      setRefreshing(false);
    }
  }

  const workflows = useMemo(() => (catalog ? inventoryWorkflows(catalog, machine) : null), [catalog, machine]);
  const inventory = useMemo(() => modelInventory({ installed: models, online, workflows, adapters, sizes }), [models, online, workflows, adapters, sizes]);
  const answer = inventoryAnswer(inventory, { online, machine: machine?.label ?? null });
  const installed = inventory.entries.filter((entry) => entry.installed);
  const modelFiles = installed.filter((entry) => entry.kind !== "trained-adapter");
  const trained = installed.filter((entry) => entry.kind === "trained-adapter");
  const runs = adapterRuns(inventory.entries);
  const largest = Math.max(1, ...inventory.entries.map((entry) => entry.bytes ?? 0));
  const onDisk = installed.reduce((sum, entry) => sum + (entry.bytes ?? 0), 0);
  const unsized = installed.filter((entry) => entry.bytes === null).length;
  const nodeFiles = inventory.packs.reduce((sum, pack) => sum + pack.files.length, 0) + inventory.looseNodeFiles.length;

  /* Search and the status narrow beside the "does" filter; its chips count what the others leave. */
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (entry: ModelEntry) => {
      if (status !== "all" && entry.status !== status) return false;
      if (!needle) return true;
      return [
        modelTitle(entry), entry.locator, modelLine(entry), ...modelEngines(entry), ...modelTags(entry),
        ...entry.users.map((user) => `${user.workflow.name} ${user.workflow.id}`),
        entry.adapter ? `${entry.adapter.subject} ${entry.adapter.trigger} ${entry.adapter.sha256} ${entry.adapter.trainingRunId ?? ""}` : "",
      ].join(" ").toLowerCase().includes(needle);
    };
  }, [query, status]);
  const visible = inventory.entries.filter((entry) => matches(entry) && (job === "all" || entry.job === job));
  const jobCounts = new Map<ModelJob, number>();
  for (const entry of inventory.entries) if (matches(entry)) jobCounts.set(entry.job, (jobCounts.get(entry.job) ?? 0) + 1);
  const statusCounts = new Map<ModelStatus, number>();
  for (const entry of inventory.entries) statusCounts.set(entry.status, (statusCounts.get(entry.status) ?? 0) + 1);
  const filtered = query.trim() !== "" || job !== "all" || status !== "all";
  const firstMissing = inventory.entries.find((entry) => entry.status === "missing");
  const selected = visible.find((entry) => entry.locator === selectedLocator) ?? (firstMissing && visible.includes(firstMissing) ? firstMissing : visible[0]) ?? null;

  function select(locator: string) {
    setSelectedLocator(locator);
    if (typeof window === "undefined") return;
    if (window.matchMedia?.("(max-width: 1279px)").matches) {
      window.setTimeout(() => heroRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
    } else {
      heroRef.current?.scrollTo?.({ top: 0 });
    }
  }

  function clearFilters() {
    setQuery("");
    setJob("all");
    setStatus("all");
  }

  return (
    <div data-models className="space-y-6 max-sm:-mx-1">
      {/*
        THE PAGE'S HEADER, in the studio's language (the Templates page's): the crumb as an eyebrow, the title with its
        gradient word, one plain sentence, and what is installed on the header's glass.
      */}
      <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="min-w-0 flex-[1_1_24rem]">
          <p className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta font-semibold uppercase tracking-[0.3em]">
            <Link href="/projects" className="focusable text-accent hover:underline">Projects</Link>
            <span aria-hidden className="text-muted/60">›</span>
            <span className="text-fg/70">Models</span>
          </p>
          <h1 className={cn(PAGE_TITLE, "mt-2")}>
            Every <span className="bg-linear-to-r from-accent via-brand-violet to-brand-magenta bg-clip-text text-transparent">model</span>, by what it does in a film
          </h1>
          <p className="mt-1 max-w-3xl text-sm leading-relaxed text-muted">
            The weights ComfyUI loads at each step of a film, the adapters the studio trained, and the node packs that run them.
          </p>
        </div>
        <dl aria-label="What is installed" className="grid w-full min-w-0 grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap">
          {/* ComfyUI's list is where every number here comes from: with it not answering, none is claimed. */}
          <InventoryStat label="Models" value={online ? modelFiles.length : "—"} note={online ? "files the engines load" : "not read"} />
          <InventoryStat label="Trained adapters" value={online ? trained.length : "—"} note={online ? plural(runs.filter((run) => run.runId).length, "training run") : "not read"} />
          <InventoryStat label="On disk" value={onDisk > 0 ? formatBytes(onDisk) : "—"} note={!online ? "not read" : unsized > 0 ? `${unsized} sizes not read` : "models and adapters"} />
          <InventoryStat label="Node packs" value={online ? inventory.packs.length : "—"} note={online ? plural(nodeFiles, "file") : "not read"} />
        </dl>
      </header>

      {error && <p role="alert" className="text-sm text-warm">{error}</p>}

      {/*
        THE ANSWER: is everything this machine's ready workflows load installed? Display type, as the System page says
        whether the machine is ready; what is missing, each a card that opens it; where the space goes; and how to add a
        model (ComfyUI-Manager, then Refresh).
      */}
      <section
        aria-labelledby="models-answer"
        data-models-answer={answer.tone}
        data-tone={answer.tone === "warm" ? "warm" : answer.tone === "danger" ? "danger" : undefined}
        className="zb-sys-glass relative isolate min-w-0 overflow-hidden rounded-3xl"
      >
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          <div className={cn("zb-home-drift absolute -left-1/4 -top-1/2 h-[170%] w-[65%] rounded-full bg-radial to-transparent blur-3xl", ANSWER_LIGHT[answer.tone][0])} />
          <div className={cn("zb-home-drift absolute -bottom-1/2 -right-1/4 h-[170%] w-[60%] rounded-full bg-radial to-transparent blur-3xl [animation-delay:-9s]", ANSWER_LIGHT[answer.tone][1])} />
          <div className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:48px_48px] opacity-20 [mask-image:radial-gradient(ellipse_at_30%_40%,black_5%,transparent_70%)]" />
        </div>
        <div className="grid min-w-0 gap-8 p-5 sm:p-8 xl:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] xl:gap-12 2xl:px-10 2xl:py-9">
          <div className="min-w-0">
            <p className="flex items-center gap-2.5 text-meta font-semibold uppercase tracking-[0.3em] text-accent">
              <span aria-hidden className="relative flex size-2.5 shrink-0">
                <span className={cn("zb-hdr-halo absolute inset-0 rounded-full", ANSWER_DOT[answer.tone])} />
                <span className={cn("relative size-2.5 rounded-full", ANSWER_DOT[answer.tone])} />
              </span>
              {machine ? `This ${machine.label}` : "This machine"}
            </p>
            <div role="status">
              <Heading as="h2" id="models-answer" className="mt-3 min-w-0">
                <span className="block text-balance break-words text-4xl font-semibold leading-[1.04] tracking-tighter text-fg sm:text-5xl 2xl:text-6xl">
                  {answer.lead}{" "}
                  <span className={cn("bg-linear-to-r bg-clip-text pb-[0.06em] text-transparent", ANSWER_INK[answer.tone])}>{answer.emphasis}</span>.
                </span>
              </Heading>
              <p className="mt-3 max-w-3xl text-sm leading-relaxed text-fg/85 sm:text-base">{answer.detail}</p>
            </div>
            {online && inventory.catalogKnown && (
              <ul aria-label="How the models are used" className="mt-5 flex min-w-0 flex-wrap gap-1.5">
                {(["used", "elsewhere", "unused", "missing"] as const).filter((key) => (statusCounts.get(key) ?? 0) > 0).map((key) => (
                  <li key={key} className={cn(PILL, "flex items-center gap-2 px-3 py-1 text-meta text-fg/85")}>
                    <span aria-hidden className={cn("size-1.5 rounded-full", STATUS_DOT[key])} />
                    <span className="font-mono font-semibold tabular-nums text-fg">{statusCounts.get(key)}</span>
                    {STATUS_PILL[key]}
                  </li>
                ))}
              </ul>
            )}
            {firstMissing && (
              <div className="mt-6 min-w-0" data-models-missing="">
                <p className="text-2xs font-semibold uppercase tracking-wider text-warm">What needs you</p>
                <ul className="mt-2.5 grid min-w-0 gap-3 md:grid-cols-2">
                  {inventory.entries.filter((entry) => entry.status === "missing").map((entry) => (
                    <li key={entry.locator} className="min-w-0">
                      <button type="button" data-missing-model={entry.locator} onClick={() => { setJob("all"); setStatus("all"); setQuery(""); select(entry.locator); }} className={cn(panelSurface(2, "warm"), "focusable flex w-full min-w-0 gap-3 p-3.5 text-left hover:border-warm/60")}>
                        <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-warm/15 text-sm text-warm">⚠</span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-fg">{modelTitle(entry)}{entry.bytes ? <span className="font-normal text-muted"> · {formatBytes(entry.bytes)}</span> : null}</span>
                          <span className="mt-0.5 block break-words text-meta leading-snug text-muted">{usedBySentence(entry)}</span>
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <div className="min-w-0 space-y-6">
            {installed.length > 0 && <StorageMap entries={installed} total={onDisk} />}
            {/* ADD A MODEL: the same guidance, link and Refresh the page always had, calmer. No download happens here. */}
            <div className={cn(WELL, "space-y-3 p-4")} data-models-add="">
              <div className="flex min-w-0 items-start gap-3">
                <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/10 font-mono text-base text-accent ring-1 ring-accent/30">+</span>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-fg">Add a model</p>
                  <p className="mt-0.5 text-meta leading-relaxed text-muted">
                    Use <span className="text-fg">ComfyUI-Manager</span> in the ComfyUI web UI to download checkpoints, LoRAs, VAEs, etc. They appear here on refresh.
                    For the pipeline models, see COMFYUI_SETUP.md.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 pl-11">
                <a
                  href={comfyUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(CONTROL_SURFACE, "focusable inline-flex h-8 shrink-0 items-center gap-1.5 px-3 text-xs font-medium text-accent hover:border-line-strong")}
                >
                  Open ComfyUI ↗
                </a>
                <Button variant="subtle" size="sm" onClick={refresh} disabled={refreshing}>
                  {refreshing ? <Spinner /> : "↻"} Refresh
                </Button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/*
        WHAT IT DOES, AND ONE ROW OF FILTERS: search, the section of the film each model serves (with how many each
        holds), and its status. All three narrow the cards already read; nothing is requested. With ComfyUI not
        answering there is nothing to filter, and the answer above already says so.
      */}
      {online && (
      <>
      <section aria-label="Filter models" className="zb-about-glass space-y-3 rounded-2xl p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <div className="relative min-w-0 flex-[1_1_16rem]">
            <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"><Icon name="search" size={14} /></span>
            <TextInput
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search models, workflows, cast…"
              aria-label="Search models"
              className="pl-9"
            />
          </div>
          <div role="group" aria-label="Status" className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span className={cn(SECTION_LABEL, "mr-0.5")}>Status</span>
            {STATUS_FILTERS.filter((option) => option.id === "all" || option.id === status || (statusCounts.get(option.id) ?? 0) > 0).map((option) => (
              <button key={option.id} type="button" data-status-filter={option.id} onClick={() => setStatus(option.id)} aria-pressed={status === option.id} className={chipClass(status === option.id, "xs")}>
                {option.id !== "all" && <span aria-hidden className={cn("size-1.5 rounded-full", STATUS_DOT[option.id])} />}
                {option.label}
                {option.id !== "all" && <span className="font-mono text-3xs opacity-70">{statusCounts.get(option.id) ?? 0}</span>}
              </button>
            ))}
          </div>
          <p className="ml-auto flex items-center gap-2 text-meta text-muted" aria-live="polite">
            Showing <span className="font-mono text-fg">{visible.length}</span> of {inventory.entries.length}
            {filtered && <Button variant="ghost" size="xs" onClick={clearFilters}>Clear</Button>}
          </p>
        </div>
        <div role="group" aria-label="What it does" className="flex min-w-0 flex-wrap items-center gap-1.5 border-t border-line/60 pt-3">
          <span className={cn(SECTION_LABEL, "mr-0.5")}>Does</span>
          {(["all", ...JOBS.map((meta) => meta.id)] as const).filter((option) => option === "all" || option === job || jobCounts.has(option)).map((option) => {
            const meta = option === "all" ? null : JOB_BY_ID.get(option)!;
            return (
              <button key={option} type="button" data-job-filter={option} onClick={() => setJob(option)} aria-pressed={job === option} className={chipClass(job === option, "xs")}>
                {meta && <span aria-hidden className={cn("font-mono text-3xs font-semibold", TONE[meta.tone].text)}>{meta.mark}</span>}
                {meta ? meta.name : "Everything"}
                <span className="font-mono text-3xs opacity-70">{option === "all" ? [...jobCounts.values()].reduce((sum, count) => sum + count, 0) : jobCounts.get(option) ?? 0}</span>
              </button>
            );
          })}
        </div>
      </section>

        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,36%)]">
          {/* The open model. Beside the cards from 1280px, held in view while they scroll; above them on a narrower screen. */}
          <div ref={heroRef} className={cn("min-w-0 scroll-mt-[calc(var(--header-h)+1rem)] xl:col-start-2 xl:row-start-1 xl:[scrollbar-gutter:stable]", STICKY_MEDIA)}>
            {selected ? (
              <ModelHero entry={selected} machine={machine} onDisk={onDisk} largest={largest} catalogKnown={inventory.catalogKnown} />
            ) : (
              <Panel tone="dashed" className="grid min-h-72 place-items-center p-12 text-center text-sm text-muted">
                {inventory.entries.length === 0 ? "ComfyUI lists no model." : "No model matches these filters."}
              </Panel>
            )}
          </div>

          <div key={`${job}-${status}`} className="min-w-0 space-y-12 xl:col-start-1 xl:row-start-1">
            {JOBS.map((meta) => {
              const entries = visible.filter((entry) => entry.job === meta.id);
              if (entries.length === 0) return null;
              const bytes = entries.reduce((sum, entry) => sum + (entry.installed ? entry.bytes ?? 0 : 0), 0);
              const engines = [...new Set(entries.flatMap((entry) => modelEngines(entry)))];
              return (
                <section key={meta.id} aria-label={meta.name} data-job={meta.id} className="min-w-0">
                  <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
                    <div className="flex min-w-0 items-end gap-4">
                      <span aria-hidden className={cn("font-mono text-4xl font-semibold leading-none tracking-tighter opacity-80", TONE[meta.tone].text)}>{meta.mark}</span>
                      <div className="min-w-0">
                        <Heading as="h2">{meta.name}</Heading>
                        <p className="mt-0.5 text-sm text-muted">{meta.line}</p>
                      </div>
                    </div>
                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-muted">
                      <span>{meta.id === "adapters" ? plural(entries.length, "adapter") : plural(entries.length, "model")}</span>
                      {bytes > 0 && <span className="font-mono text-fg/80">{formatBytes(bytes)}</span>}
                      {engines.length > 0 && <span className="text-fg/70">{engines.join(" · ")}</span>}
                    </p>
                  </div>
                  {meta.id === "adapters" ? (
                    <div className="grid gap-3 2xl:grid-cols-2">
                      {adapterRuns(entries).map((run, index) => (
                        <AdapterRunCard key={run.key} run={run} index={index} selected={selected?.locator ?? null} onSelect={select} />
                      ))}
                    </div>
                  ) : (
                    <div className={CARD_GRID}>
                      {entries.map((entry, index) => (
                        <ModelCard key={entry.locator} entry={entry} tone={meta.tone} index={index} largest={largest} selected={entry.locator === selected?.locator} onSelect={select} />
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
            {visible.length === 0 && (
              <Panel tone="dashed" className="p-10 text-center text-sm text-muted">
                <p>{inventory.entries.length === 0 ? "ComfyUI lists no model." : "No model matches this filter."}</p>
                {filtered && <Button variant="subtle" size="sm" className="mt-3" onClick={clearFilters}>Show every model</Button>}
              </Panel>
            )}
          </div>
        </div>
      </>
      )}

      {(inventory.packs.length > 0 || inventory.looseNodeFiles.length > 0) && (
        <NodePacks packs={inventory.packs} loose={inventory.looseNodeFiles} />
      )}

      {inventory.otherFiles.length > 0 && (
        <details data-models-other="" className="group/other zb-about-glass rounded-2xl">
          <summary className="focusable flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl px-4 py-3.5 text-sm hover:text-fg [&::-webkit-details-marker]:hidden"><span aria-hidden className="grid size-5 place-items-center rounded-full text-muted ring-1 ring-line-strong transition-transform group-open/other:rotate-90">›</span><span className="font-semibold text-fg">Other files ComfyUI can see</span><span className="font-mono text-meta text-muted">{plural(inventory.otherFiles.reduce((sum, group) => sum + group.files.length, 0), "file")}</span><span className="text-meta text-muted">Not model weights: configuration files and fonts.</span></summary>
          <div className="grid gap-4 border-t border-line/60 p-4 sm:grid-cols-2 xl:grid-cols-3">
            {inventory.otherFiles.map((group) => (
              <div key={group.folder} className="min-w-0">
                <p className="flex items-baseline justify-between gap-2"><span className="break-all font-mono text-xs font-semibold text-fg">{group.folder}</span><span className="shrink-0 text-2xs text-muted">{plural(group.files.length, "file")}</span></p>
                <ul className="mt-2 space-y-0.5">
                  {group.files.map((file) => <li key={file} className="break-all font-mono text-2xs leading-relaxed text-fg/75">{file}</li>)}
                </ul>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

const CARD_GRID = "grid gap-3 sm:grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]";
const GLASS_CHIP = "items-center gap-1.5 rounded-full bg-bg/70 px-2 py-0.5 text-3xs font-semibold text-fg/90 ring-1 ring-inset ring-white/10 backdrop-blur-md";

const ANSWER_INK: Record<ReturnType<typeof inventoryAnswer>["tone"], string> = {
  good: "from-good via-accent to-accent",
  warm: "from-warm via-warm to-brand-magenta",
  danger: "from-danger to-brand-magenta",
  neutral: "from-accent via-brand-violet to-brand-magenta",
};
const ANSWER_LIGHT: Record<ReturnType<typeof inventoryAnswer>["tone"], readonly [string, string]> = {
  good: ["from-good/20", "from-accent/20"],
  warm: ["from-warm/25", "from-brand-magenta/20"],
  danger: ["from-danger/25", "from-brand-magenta/20"],
  neutral: ["from-accent/15", "from-brand-violet/15"],
};
const ANSWER_DOT: Record<ReturnType<typeof inventoryAnswer>["tone"], string> = {
  good: "bg-good",
  warm: "bg-warm",
  danger: "bg-danger",
  neutral: "bg-accent",
};
const STATUS_PILL: Record<"used" | "elsewhere" | "unused" | "missing", string> = {
  used: "used by your workflows",
  elsewhere: "for another machine",
  unused: "installed, not used",
  missing: "needed but missing",
};

/** A number on the header's glass, with a line under it that wraps rather than cuts. */
function InventoryStat({ label, value, note }: { label: string; value: string | number; note: string }) {
  return (
    <div className="zb-hdr-chip min-w-0 rounded-xl px-3 py-2 sm:min-w-[8rem]">
      <dt className="text-2xs font-semibold uppercase tracking-wider text-muted">{label}</dt>
      <dd className="mt-0.5 font-mono text-lg font-semibold tabular-nums text-fg">{value}</dd>
      <dd className="text-2xs leading-snug text-muted">{note}</dd>
    </div>
  );
}

/**
 * WHERE THE SPACE GOES: every installed file's bytes by the section of the film it serves, as one lit bar and a legend.
 * Sizes are what the server read from disk, else what a manifest or the registry pins.
 */
function StorageMap({ entries, total }: { entries: readonly ModelEntry[]; total: number }) {
  const parts = JOBS.map((meta) => ({
    meta,
    bytes: entries.filter((entry) => entry.job === meta.id).reduce((sum, entry) => sum + (entry.bytes ?? 0), 0),
    count: entries.filter((entry) => entry.job === meta.id).length,
  })).filter((part) => part.count > 0);
  return (
    <div className="min-w-0" data-models-storage="">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-muted">Where the space goes</p>
        <p className="font-mono text-sm font-semibold tabular-nums text-fg">{total > 0 ? formatBytes(total) : "—"}</p>
      </div>
      <div aria-hidden className="relative mt-3 flex h-3 overflow-hidden rounded-full bg-line/40">
        {total > 0 && parts.map((part, index) => (
          <span
            key={part.meta.id}
            className={cn("zb-models-grow h-full border-r border-bg/70 last:border-r-0", TONE[part.meta.tone].bar)}
            style={{ width: `${(part.bytes / total) * 100}%`, animationDelay: `${index * 70}ms` }}
          />
        ))}
        <span className="zb-models-shine pointer-events-none absolute inset-y-0 left-0 w-1/5 bg-linear-to-r from-transparent via-white/25 to-transparent" />
      </div>
      <ul className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 min-[420px]:grid-cols-2">
        {parts.map((part) => (
          <li key={part.meta.id} className="flex min-w-0 items-center gap-2 text-meta">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-sm", TONE[part.meta.tone].bar)} />
            <span className="min-w-0 flex-1 text-fg/85">{part.meta.name}</span>
            <span className="shrink-0 font-mono tabular-nums text-muted">{part.bytes > 0 ? formatBytes(part.bytes) : "—"}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** One model, as a card: its weight, its plain name and job, who loads it, and a calm status. */
function ModelCard({ entry, tone, index, largest, selected, onSelect }: {
  entry: ModelEntry;
  tone: Tone;
  index: number;
  largest: number;
  selected: boolean;
  onSelect: (locator: string) => void;
}) {
  const engines = modelEngines(entry);
  const tags = modelTags(entry);
  /* A square-root scale, so a 200 MB adapter still shows beside a 42 GB transformer. */
  const weight = entry.bytes ? Math.max(3, Math.round(Math.sqrt(entry.bytes / largest) * 100)) : 0;
  return (
    <button
      type="button"
      onClick={() => onSelect(entry.locator)}
      aria-current={selected ? "true" : undefined}
      data-model={entry.locator}
      data-status={entry.status}
      style={index < 16 ? { animationDelay: `${index * 35}ms` } : undefined}
      className={cn(
        panelSurface(1, selected ? "selected" : entry.status === "missing" ? "warm" : "default"),
        "zb-home-rise focusable group/card flex min-w-0 flex-col overflow-hidden text-left transition duration-300 hover:-translate-y-0.5 motion-reduce:transition-none motion-reduce:hover:translate-y-0",
        selected ? "shadow-[0_0_32px_-12px_var(--color-accent)]" : "hover:border-line-strong",
        entry.status === "unused" && !selected && "opacity-85 hover:opacity-100",
      )}
    >
      <span className="relative block overflow-hidden px-3 pb-3 pt-3">
        <span aria-hidden className={cn("absolute inset-0 bg-radial-[at_15%_0%] to-transparent to-70% opacity-80 transition-opacity duration-500 group-hover/card:opacity-100", TONE[tone].glow)} />
        <span className="relative flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
          <span className={cn("font-mono text-xl font-semibold tabular-nums tracking-tight", entry.installed ? "text-fg" : "text-warm")}>
            {entry.bytes ? formatBytes(entry.bytes) : "Size not read"}
          </span>
          {engines.length > 0 && <span className={cn("text-right text-2xs font-semibold uppercase tracking-wider", TONE[tone].text)}>{engines.join(" · ")}</span>}
        </span>
        <span aria-hidden className="relative mt-2.5 block h-1.5 overflow-hidden rounded-full bg-line/50">
          {weight > 0 && <span className={cn("zb-sys-segments zb-models-grow block h-full", entry.installed ? TONE[tone].bar : "bg-warm/70")} style={{ width: `${weight}%`, animationDelay: `${Math.min(index, 16) * 35 + 150}ms` }} />}
        </span>
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 border-t border-line/60 p-3">
        <span className="text-sm font-semibold leading-snug text-fg">{modelTitle(entry)}</span>
        <span className="text-meta leading-snug text-muted">{modelLine(entry)}</span>
        <span className="text-meta leading-snug text-fg/80">{usedBySentence(entry)}</span>
        {tags.length > 0 && (
          <span className="flex flex-wrap gap-1">
            {tags.map((tag) => <span key={tag} className={cn(PILL, "px-1.5 py-px text-3xs font-medium text-fg/75")}>{tag}</span>)}
          </span>
        )}
        <span className="mt-auto block break-all pt-1 font-mono text-3xs leading-relaxed text-muted/80">{entry.file}</span>
        <span className={cn("flex items-start gap-1.5 text-2xs font-medium", statusText(entry))}>
          <span aria-hidden className={cn("mt-1 size-1.5 shrink-0 rounded-full", statusDot(entry))} />
          {statusWords(entry)}
        </span>
      </span>
    </button>
  );
}

/** One training run's adapters: who it was for, how many checkpoints, and each checkpoint as a chip that opens it. */
function AdapterRunCard({ run, index, selected, onSelect }: { run: AdapterRun; index: number; selected: string | null; onSelect: (locator: string) => void }) {
  const stepsSeen = run.entries.map((entry) => entry.adapter?.checkpointStep).filter((step): step is number => typeof step === "number");
  const states = new Map<string, number>();
  for (const entry of run.entries) {
    const word = entry.adapter ? ADAPTER_STATE_WORD[entry.adapter.state].toLowerCase() : "not registered";
    states.set(word, (states.get(word) ?? 0) + 1);
  }
  const title = run.key === "unregistered" ? "Not in the adapter registry" : run.subject ? `${run.subject} adapter` : "Trained adapter";
  const facts = [
    run.runId ? `Training run ${run.runId.slice(0, 8)}` : run.key === "none" ? "No training run recorded" : null,
    plural(run.entries.length, "checkpoint"),
    stepsSeen.length > 1 ? `steps ${steps(Math.min(...stepsSeen))} to ${steps(Math.max(...stepsSeen))}` : stepsSeen.length === 1 ? `step ${steps(stepsSeen[0])}` : null,
    run.triggers.length > 0 ? `answers to ${run.triggers.map((trigger) => `"${trigger}"`).join(" and ")}` : null,
  ].filter(Boolean);
  return (
    <article
      data-adapter-run={run.key}
      style={index < 8 ? { animationDelay: `${index * 50}ms` } : undefined}
      className={cn(panelSurface(1, run.entries.some((entry) => entry.locator === selected) ? "selected" : "default"), "zb-home-rise min-w-0 overflow-hidden")}
    >
      <div className="relative overflow-hidden px-4 pb-3 pt-4">
        <span aria-hidden className={cn("absolute inset-0 bg-radial-[at_10%_0%] to-transparent to-70%", TONE.rose.glow)} />
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-[1_1_14rem]">
            <p className="text-base font-semibold leading-snug text-fg">{title}</p>
            <p className="mt-1 text-meta leading-relaxed text-muted">{facts.join(" · ")}</p>
          </div>
          <div className="shrink-0 sm:text-right">
            <p className="font-mono text-lg font-semibold tabular-nums text-fg">{formatBytes(run.bytes)}</p>
            {run.latest && <p className="text-2xs text-muted">added {day(run.latest)}</p>}
          </div>
        </div>
      </div>
      <div className="border-t border-line/60 px-4 pb-4 pt-3">
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <span className={SECTION_LABEL}>{run.key === "unregistered" ? "Files" : "Checkpoints"}</span>
          <span className="text-2xs text-muted">{[...states.entries()].map(([word, count]) => `${count} ${word}`).join(" · ")}</span>
        </p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {run.entries.map((entry) => (
            <button key={entry.locator} type="button" data-adapter={entry.adapterSha ?? entry.locator} onClick={() => onSelect(entry.locator)} aria-current={entry.locator === selected ? "true" : undefined} className={chipClass(entry.locator === selected, "xs", "font-mono")}>
              <span aria-hidden className={cn("size-1.5 rounded-full", statusDot(entry))} />
              {typeof entry.adapter?.checkpointStep === "number" ? steps(entry.adapter.checkpointStep) : (entry.adapterSha ?? entry.file).slice(0, 8)}
              {entry.adapter?.state === "available" && <span className="font-sans text-3xs font-semibold text-good">kept</span>}
            </button>
          ))}
        </div>
      </div>
    </article>
  );
}

/** The node packs, each named once with what it is for; its files under a disclosure. */
function NodePacks({ packs, loose }: { packs: readonly NodePack[]; loose: readonly string[] }) {
  const cards = [...packs, ...(loose.length > 0 ? [{ name: "Loose files", files: loose, own: false }] : [])];
  return (
    <section aria-label="Node packs" data-models-packs="" className="min-w-0">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 items-end gap-4">
          <span aria-hidden className="font-mono text-4xl font-semibold leading-none tracking-tighter text-accent-soft opacity-80">{"{}"}</span>
          <div className="min-w-0">
            <Heading as="h2">Node packs</Heading>
            <p className="mt-0.5 text-sm text-muted">The ComfyUI extensions that add the nodes these workflows run. Each pack once; its files are under it.</p>
          </div>
        </div>
        <p className="text-meta text-muted">{plural(packs.length, "pack")} · {plural(cards.reduce((sum, card) => sum + card.files.length, 0), "file")}</p>
      </div>
      {/* Each card its own height, so opening one pack's files never stretches the cards beside it. */}
      <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map((pack) => (
          <Panel key={pack.name} level={1} data-node-pack={pack.name} className="flex min-w-0 flex-col p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="min-w-0 break-words text-sm font-semibold text-fg">{pack.name}</p>
              {pack.name !== "Loose files" && <Badge tone={pack.own ? "accent" : "muted"}>{pack.own ? "The studio's own" : "Third-party"}</Badge>}
            </div>
            <p className="mt-1 text-meta leading-relaxed text-muted">{packLine(pack)}</p>
            <details className="group/pack mt-auto pt-3">
              <summary className="focusable inline-flex cursor-pointer list-none items-center gap-1.5 text-meta text-muted hover:text-fg [&::-webkit-details-marker]:hidden"><span aria-hidden className="transition-transform group-open/pack:rotate-90">›</span>{plural(pack.files.length, "file")}</summary>
              <ul className={cn(WELL, "mt-2 max-h-72 space-y-0.5 overflow-y-auto p-2.5")}>
                {pack.files.map((file) => <li key={file} className="break-all font-mono text-3xs leading-relaxed text-fg/75">{file}</li>)}
              </ul>
            </details>
          </Panel>
        ))}
      </div>
    </section>
  );
}

/* What each known pack is for, from its own source and THIRD_PARTY_NOTICES.md; an unknown pack is named, never guessed. */
function packLine(pack: NodePack): string {
  if (pack.name === "Loose files") return "Files directly in custom_nodes, and Python's caches; they belong to no pack.";
  const attention = /^cockpit-attention-v(\d+)$/.exec(pack.name);
  if (attention) return `The studio's own sparse-attention research nodes, version ${attention[1]}. Only R&D Lab attention experiments use them.`;
  switch (pack.name) {
    case "cockpit-taps":
      return "The studio's own nodes for looking inside a take, for the Prism instruments. They act only in a graph that holds one.";
    case "ComfyUI-LTXVideo":
      return "Lightricks' own nodes for the LTX video engine: its guides, latents and passes.";
    case "ComfyUI-KJNodes":
      return "General-purpose helper nodes by kijai.";
    case "ComfyUI-LTX2.5-MSR":
      return "Two-subject references for LTX 2.5: the two-people workflows load its reference guide and adapter loader.";
    default:
      return "A node pack ComfyUI loads at start.";
  }
}

// ── The open model ────────────────────────────────────────────────────────────

/** Where it runs, in one sentence. */
function whereSentence(entry: ModelEntry, machine: TemplateMachine | null): string {
  const here = machine ? `this ${machine.label}` : "this machine";
  if (entry.kind === "trained-adapter") {
    if (!entry.adapter) return "This file sits in the adapters' folder and the adapter registry holds no record of it, so no run can name it.";
    const reason = entry.adapter.stateReason ? ` (${entry.adapter.stateReason})` : "";
    switch (entry.adapter.state) {
      case "available":
        return `Kept${reason}: a Lab run with an adapter slot can name it.`;
      case "candidate":
        return `A candidate${reason}: a Lab run with an adapter slot can name it, to judge it.`;
      case "retired":
        return `Retired${reason}: no new run can name it, and old runs that did still read.`;
      default:
        return `Revoked${reason}: it never renders again.`;
    }
  }
  switch (entry.status) {
    case "used":
      return `Loaded by ${plural(workflowNames(usersHere(entry)).length, "ready workflow")} on ${here}.`;
    case "missing":
      return `A ready workflow on ${here} loads it, and ComfyUI does not list it. Add it with ComfyUI-Manager, then refresh.`;
    case "elsewhere": {
      const where = [...new Set(usersElsewhere(entry).flatMap((user) => user.workflow.hostLabels))];
      return `Installed here, but its workflows run only on ${where.length > 0 ? listWords(where, "or") : "another machine"}.`;
    }
    case "unused": {
      /* The adapter registry names the transformer each adapter was trained on: a file no workflow loads can still be that. */
      const base = entry.trainedOn > 0 ? ` The adapter registry says ${plural(entry.trainedOn, "trained adapter")} ${entry.trainedOn === 1 ? "was" : "were"} trained on it.` : "";
      return entry.users.length > 0
        ? `Installed. Only retired or unverified templates name it, so no run loads it.${base}`
        : `Installed, and no workflow in the catalog loads it.${base}`;
    }
    default:
      return "The workflow catalog could not be read, so which workflows load it is not known.";
  }
}

function ModelHero({ entry, machine, onDisk, largest, catalogKnown }: {
  entry: ModelEntry;
  machine: TemplateMachine | null;
  onDisk: number;
  largest: number;
  catalogKnown: boolean;
}) {
  const meta = JOB_BY_ID.get(entry.job)!;
  const tone = TONE[meta.tone];
  const engines = modelEngines(entry);
  const tags = modelTags(entry);
  const title = modelTitle(entry);
  const share = entry.bytes && onDisk > 0 && entry.installed ? entry.bytes / onDisk : null;
  const here = usersHere(entry);
  const byStep = STEP_ORDER.map((step) => ({ step, names: workflowNames(here.filter((user) => user.workflow.step === step)) })).filter((group) => group.names.length > 0);
  return (
    <article aria-label={`${title}: the open model`} data-model-hero={entry.locator} className="zb-about-glass overflow-hidden rounded-2xl">
      <div key={entry.locator} className="zb-about-swap">
        <div className="relative overflow-hidden bg-bg px-4 pb-5 pt-4 sm:px-6">
          <span aria-hidden className={cn("absolute inset-0 bg-radial-[at_20%_10%] to-transparent to-75%", tone.glow)} />
          <span aria-hidden className="absolute inset-0 bg-[linear-gradient(to_right,var(--color-line)_1px,transparent_1px),linear-gradient(to_bottom,var(--color-line)_1px,transparent_1px)] [background-size:28px_28px] opacity-20 [mask-image:radial-gradient(ellipse_at_center,black_20%,transparent_75%)]" />
          <span aria-hidden className="zb-templates-sweep pointer-events-none absolute inset-y-0 left-0 w-1/4 bg-linear-to-r from-transparent via-accent/25 to-transparent opacity-60" />
          {/* One wrapping row, so on a phone the status drops under the job and engine rather than over them. */}
          <div className="relative flex flex-wrap items-center gap-1.5">
            <span className={cn(GLASS_CHIP, "inline-flex uppercase tracking-[0.2em]", tone.text)}>{meta.id === "lab" ? meta.name : `${meta.mark} · ${meta.name}`}</span>
            {engines.map((engine) => <span key={engine} className={cn(GLASS_CHIP, "inline-flex")}>{engine}</span>)}
            <span className={cn(GLASS_CHIP, "ml-auto inline-flex text-2xs", statusText(entry))}>
              <span aria-hidden className={cn("size-1.5 rounded-full", statusDot(entry))} />
              {statusWords(entry)}
            </span>
          </div>
          <div className="relative mt-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <p className="min-w-0">
              <span className={cn("block font-mono text-5xl font-semibold tabular-nums leading-none tracking-tighter", entry.installed ? "text-fg" : "text-warm")}>
                {entry.bytes ? formatBytes(entry.bytes) : "—"}
              </span>
              <span className="mt-2 block text-meta text-muted">
                {!entry.installed ? "it would take on disk" : share !== null ? `${share >= 0.01 ? Math.round(share * 100) : "<1"}% of everything installed` : "size not read"}
              </span>
            </p>
            {byStep.length > 0 && (
              <ul aria-label="The steps that load it" className="flex min-w-0 flex-wrap items-center gap-1.5">
                {byStep.map((group) => (
                  <li key={group.step} className={cn(GLASS_CHIP, "inline-flex px-2.5 py-1 text-2xs")}>
                    <span className={cn("font-mono", TONE[STEP_WORDS[group.step].tone].text)}>{STEP_WORDS[group.step].mark}</span>
                    {STEP_WORDS[group.step].name}
                    <span className="font-mono text-muted">{group.names.length}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <span aria-hidden className="relative mt-4 block h-2 overflow-hidden rounded-full bg-line/50">
            {entry.bytes ? <span className={cn("zb-sys-segments zb-models-grow block h-full", entry.installed ? tone.bar : "bg-warm/70")} style={{ width: `${Math.max(2, Math.round(Math.sqrt(entry.bytes / largest) * 100))}%` }} /> : null}
          </span>
        </div>

        <div className="space-y-2 px-4 pt-5 sm:px-6 sm:pt-6">
          <Heading as="h2" className="min-w-0">
            <span className="block text-2xl font-semibold leading-tight tracking-tight text-fg sm:text-3xl">{title}</span>
            <span className="mt-1.5 block break-all font-mono text-2xs font-normal tracking-normal text-muted">{entry.file}</span>
          </Heading>
          <p className="max-w-2xl text-sm leading-relaxed text-fg/85">{modelLine(entry)}</p>
          {tags.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-1">
              {tags.map((tag) => <Badge key={tag} tone="muted">{tag}</Badge>)}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-6 p-4 sm:p-6">
        <p className={cn("flex min-w-0 items-start gap-2 border-y border-line/60 py-3 text-meta leading-relaxed", entry.status === "missing" ? "text-warm" : "text-fg/85")}>
          <span aria-hidden className={cn("mt-1 size-1.5 shrink-0 rounded-full", statusDot(entry))} />
          {whereSentence(entry, machine)}
        </p>

        {entry.adapter ? (
          <AdapterFacts adapter={entry.adapter} />
        ) : entry.kind !== "trained-adapter" && catalogKnown ? (
          <UsedBy entry={entry} byStep={byStep} />
        ) : null}

        {/* THE ENGINEERING, NEVER DELETED: the folder, the file, its exact size, the hashes the catalog pins and where
            each workflow's graph loads it. */}
        <details className="group/advanced">
          <summary className={cn(WELL, "focusable flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm font-semibold text-fg hover:border-line-strong [&::-webkit-details-marker]:hidden")}><span aria-hidden className="text-accent transition-transform group-open/advanced:rotate-90">›</span>Advanced<span className="min-w-0 text-meta font-normal text-muted">folder, file, exact size, hashes and where each graph loads it</span></summary>
          <div className="mt-4 space-y-4">
            <dl className="grid gap-x-4 gap-y-2.5 text-meta sm:grid-cols-[9rem_minmax(0,1fr)]">
              <Fact term="Folder" mono>{entry.folder}</Fact>
              <Fact term="File" mono>{entry.file}</Fact>
              <Fact term="Under ComfyUI's models folder" mono>{entry.locator}</Fact>
              <Fact term="Exact size">
                {entry.bytes === null ? "Not read." : `${entry.bytes.toLocaleString("en-US")} bytes, ${entry.bytesMeasured ? "read from disk when the page loaded" : entry.users.length > 0 ? "as the catalog pins it" : "as the adapter registry records it"}.`}
              </Fact>
              {[...new Set(entry.users.map((user) => user.sha256))].map((sha) => (
                <Fact key={sha} term="SHA-256 the catalog pins" mono>{sha}</Fact>
              ))}
              {entry.adapterSha && <Fact term="SHA-256 (its name)" mono>{entry.adapterSha}</Fact>}
              {entry.users.length > 0 && <Fact term="Manifest roles" mono>{modelRoles(entry).join(", ")}</Fact>}
              {entry.adapter && (
                <>
                  <Fact term="Training run" mono>{entry.adapter.trainingRunId ?? "none recorded"}</Fact>
                  <Fact term="Read from" mono>{entry.adapter.sourcePath}</Fact>
                  <Fact term="Registered" mono>{entry.adapter.importedAt}</Fact>
                  {entry.adapter.baseLocator && <Fact term="Trained on" mono>{entry.adapter.baseLocator}</Fact>}
                  <Fact term="Licence">{entry.adapter.licence}</Fact>
                </>
              )}
            </dl>
            {entry.users.length > 0 && (
              <div className="space-y-2">
                <p className={SECTION_LABEL}>Where each package loads it</p>
                <ul className="space-y-1.5">
                  {entry.users.map((user) => (
                    <li key={user.workflow.id} className="min-w-0 text-meta leading-relaxed">
                      <span className="break-all font-mono text-fg/90">{user.workflow.id}</span>
                      <span className="text-muted"> · {packageState(user)} · </span>
                      <span className="break-all font-mono text-muted">{user.uses.map((use) => `node #${use.nodeId} ${use.classType}.${use.input}`).join(", ")}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </details>
      </div>
    </article>
  );
}

function packageState(user: ModelUser): string {
  const { workflow } = user;
  if (workflow.status === "retired") return "retired";
  if (workflow.status === "quarantined") return "quarantined";
  if (workflow.status === "unverified") return "not verified";
  return workflow.here ? `ready here (${user.role})` : `runs on ${listWords([...workflow.hostLabels], "or")} (${user.role})`;
}

function Fact({ term, mono = false, children }: { term: string; mono?: boolean; children: React.ReactNode }) {
  return (
    <>
      <dt className="text-muted">{term}</dt>
      <dd className={cn("min-w-0 text-fg/90", mono && "break-all font-mono")}>{children}</dd>
    </>
  );
}

/** Who loads it, by the step of the film: every ready workflow here, then any on another machine and any retired. */
function UsedBy({ entry, byStep }: { entry: ModelEntry; byStep: readonly { readonly step: WorkflowStep; readonly names: readonly string[] }[] }) {
  const elsewhere = usersElsewhere(entry);
  const elsewhereNames = workflowNames(elsewhere);
  const where = [...new Set(elsewhere.flatMap((user) => user.workflow.hostLabels))];
  const resting = workflowNames(entry.users.filter((user) => user.workflow.status !== "sovereign"));
  if (byStep.length === 0 && elsewhereNames.length === 0 && resting.length === 0) return null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-muted">{entry.status === "missing" ? "Needed by" : "Used by"}</p>
        <Link href="/templates" className="focusable text-meta font-semibold text-accent hover:underline">See them on Templates →</Link>
      </div>
      {byStep.map((group) => (
        <div key={group.step} className="min-w-0">
          <p className="flex items-center gap-2 text-meta font-semibold text-fg">
            <span className={cn("font-mono", TONE[STEP_WORDS[group.step].tone].text)}>{STEP_WORDS[group.step].mark}</span>
            {STEP_WORDS[group.step].name}
            <span className="font-mono font-normal text-muted">{group.names.length}</span>
          </p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {group.names.map((name) => <li key={name} className={cn(PILL, "px-2.5 py-1 text-meta text-fg/85")}>{name}</li>)}
          </ul>
        </div>
      ))}
      {elsewhereNames.length > 0 && (
        <p className="text-meta leading-relaxed text-muted">
          <span className="font-semibold text-fg/80">On {where.length > 0 ? listWords(where, "or") : "another machine"}: </span>{listWords(elsewhereNames)}.
        </p>
      )}
      {resting.length > 0 && (
        <p className="text-meta leading-relaxed text-muted">
          <span className="font-semibold text-fg/80">Retired or not verified, so no run loads it through them: </span>{listWords(resting)}.
        </p>
      )}
    </div>
  );
}

/** What the registry says about a trained adapter, in plain words. */
function AdapterFacts({ adapter }: { adapter: InventoryAdapter }) {
  const facts: readonly (readonly [string, string])[] = [
    ["Cast member", adapter.subject],
    ["Answers to", `"${adapter.trigger}"`],
    ["Checkpoint", typeof adapter.checkpointStep === "number" ? `step ${steps(adapter.checkpointStep)}` : "not recorded"],
    ["Training run", adapter.trainingRunId ? adapter.trainingRunId.slice(0, 8) : "none recorded"],
    ["Added", day(adapter.importedAt)],
    ["State", ADAPTER_STATE_WORD[adapter.state]],
  ];
  return (
    <div className="space-y-3">
      <p className="text-2xs font-semibold uppercase tracking-[0.3em] text-muted">What it was trained for</p>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {facts.map(([term, value]) => (
          <div key={term} className={cn(WELL, "min-w-0 px-3 py-2")}>
            <dt className="text-2xs font-semibold uppercase tracking-wider text-muted">{term}</dt>
            <dd className="mt-0.5 break-words text-sm font-medium text-fg">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-meta leading-relaxed text-muted">
        A Lab run binds it to its adapter slot and the run&apos;s words must carry its trigger; the Lab never adds it.{" "}
        <Link href="/rnd" className="focusable font-semibold text-accent hover:underline">Open the R&amp;D Lab →</Link>
      </p>
    </div>
  );
}
