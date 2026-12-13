"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import {
  GENERATION_RECEIPT_LINKS,
  type GenerationReceiptArtifactBindingProjection,
  type GenerationReceiptEvent,
  type GenerationReceiptLink,
  type GenerationReceiptProjection,
  type GenerationReceiptState,
  type JsonValue,
} from "@/lib/receipts/types";
import { generationReceiptArtifactMedia } from "@/lib/receipts/media";
import { characterManagedReferenceReceiptWords } from "@/lib/projects/character-managed-reference-words";
import { Heading } from "@/components/ui/primitives";

const LABELS: Record<GenerationReceiptLink, { title: string; question: string }> = {
  intent: { title: "Intent", question: "What did the user ask this Run to make?" },
  "workflow-package": {
    title: "Workflow Package",
    question: "Which content-addressed workflow revision owned execution?",
  },
  "declared-bindings": {
    title: "Declared Bindings",
    question: "Which exact values were allowed to change?",
  },
  "submitted-graph": {
    title: "Submitted Graph",
    question: "What exact graph crossed the queue boundary?",
  },
  "executed-graph": {
    title: "Executed Graph",
    question: "What graph did ComfyUI report executing?",
  },
  "input-artifact": {
    title: "Input Artifact",
    question: "Which exact input bytes seeded the Run?",
  },
  "output-artifact": {
    title: "Output Artifact",
    question: "Which exact output bytes did this Run produce?",
  },
  measurements: {
    title: "Measurements",
    question: "What instruments measured this execution or its output bytes?",
  },
  "human-verdict": {
    title: "Human Verdict",
    question: "What did a person explicitly decide about this output?",
  },
};

const STATE_STYLE: Record<GenerationReceiptState, string> = {
  present: "border-good/50 bg-good/10 text-good",
  failed: "border-danger/60 bg-danger/10 text-danger",
  missing: "border-warm/60 bg-warm/10 text-warm",
  "not-run": "border-line bg-panel-2/60 text-muted",
  "not-applicable": "border-line bg-panel-2/35 text-muted",
};

function stamp(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleString() : value;
}

function JsonEvidence({ value }: { value: JsonValue }) {
  return (
    <pre className="max-h-[460px] overflow-auto whitespace-pre-wrap break-all rounded-md border border-line/70 bg-[#080b10] p-3 font-mono text-meta leading-relaxed text-muted">
      {JSON.stringify(value, null, 2)}
    </pre>
  );
}

/** What the Lab says about the take this Run made: in its Trash, or deleted permanently (null for any other Run). */
export interface GenerationReceiptLabTake {
  readonly trashedAt: string | null;
  readonly purgedAt: string | null;
}

function day(value: string): string {
  return value.slice(0, 10);
}

function ArtifactPreview({
  artifact,
  deletedAt = null,
}: {
  artifact: GenerationReceiptArtifactBindingProjection;
  /** The artist deleted this Run's take permanently: its output file is gone on purpose, and only its identity is shown. */
  deletedAt?: string | null;
}) {
  const media = generationReceiptArtifactMedia(artifact);
  /*
   * The file at its recorded location could not be shown: asked once (a GET of its first byte, the body dropped) whether it
   * is there at all. "gone": nothing is at that location on this machine (a fresh install, a cleared folder), so the
   * receipt shows the identity it recorded and no broken preview. "unreadable": something is there that this browser
   * could not show. "unreachable": the file server (ComfyUI) did not answer, so nobody can say. Nothing here re-hashes
   * the file either way (UI review, 2026-12-12).
   */
  const [absence, setAbsence] = useState<null | "checking" | "gone" | "unreachable" | "unreadable">(null);
  const failedToShow = () => {
    if (!media || absence !== null) return;
    setAbsence("checking");
    const controller = new AbortController();
    /* media.src is always /api/comfy/view?<locator> (generationReceiptArtifactMedia); the route is named here so it is checked. */
    fetch(`/api/comfy/view?${media.src.slice(media.src.indexOf("?") + 1)}`, { cache: "no-store", headers: { Range: "bytes=0-0" }, signal: controller.signal })
      .then((response) => { setAbsence(response.status === 404 ? "gone" : response.status === 502 ? "unreachable" : "unreadable"); controller.abort(); })
      .catch(() => setAbsence("unreachable"));
  };
  if (!media) return null;

  const ordinal = artifact.ordinal === null ? "" : ` #${artifact.ordinal + 1}`;
  const label = `${artifact.role ?? `${artifact.direction} artifact`}${ordinal}`;
  if (deletedAt && artifact.direction === "output") {
    return (
      <figure data-receipt-output-deleted className="mt-3 overflow-hidden rounded-md border border-line/70 bg-panel-2/40">
        <div className="border-b border-line/60 px-3 py-2 text-2xs font-semibold uppercase tracking-wider text-muted">{label}</div>
        <figcaption className="px-3 py-2 font-mono text-2xs text-muted">
          <div className="truncate" title={media.filename}>{media.filename}</div>
          <p className="mt-1 font-sans text-xs text-fg/85">{`Deleted permanently by the artist on ${day(deletedAt)}; this receipt keeps its SHA-256.`}</p>
          <div className="mt-1 flex gap-3 text-muted/70">
            <span>{`${artifact.identity?.byteLength ?? 0} bytes`}</span>
            <span className="break-all" title={artifact.identity?.sha256}>{`sha256:${artifact.identity?.sha256 ?? ""}`}</span>
          </div>
        </figcaption>
      </figure>
    );
  }
  if (absence === "gone") {
    return (
      <figure data-receipt-artifact-missing className="mt-3 overflow-hidden rounded-md border border-line/70 bg-panel-2/40">
        <div className="border-b border-line/60 px-3 py-2 text-2xs font-semibold uppercase tracking-wider text-muted">{label}</div>
        <figcaption className="px-3 py-2 font-mono text-2xs text-muted">
          <div className="truncate" title={media.filename}>{media.filename}</div>
          <p className="mt-1 font-sans text-xs text-fg/85">Not on this machine: no file is at its recorded location. This receipt keeps the identity it recorded; nothing here re-read the file.</p>
          <div className="mt-1 flex gap-3 text-muted/70">
            <span>{`${artifact.identity?.byteLength ?? 0} bytes (recorded)`}</span>
            <span className="break-all" title={artifact.identity?.sha256}>{`recorded sha256:${artifact.identity?.sha256 ?? ""}`}</span>
          </div>
        </figcaption>
      </figure>
    );
  }
  return (
    <figure className="mt-3 overflow-hidden rounded-md border border-line/70 bg-[#080b10]">
      <div className="flex items-center justify-between gap-3 border-b border-line/60 px-3 py-2 text-2xs">
        <span className="truncate font-semibold uppercase tracking-wider text-muted" title={label}>
          {label}
        </span>
        <a
          href={media.src}
          target="_blank"
          rel="noreferrer"
          className="focusable shrink-0 text-accent hover:underline"
        >
          Open media
        </a>
      </div>
      {media.kind === "video" && (
        <video
          src={media.src}
          onError={failedToShow}
          controls
          playsInline
          preload="metadata"
          className="max-h-[420px] w-full bg-black object-contain"
        />
      )}
      {media.kind === "audio" && (
        <div className="p-3">
          <audio src={media.src} onError={failedToShow} controls preload="metadata" className="w-full" />
        </div>
      )}
      {media.kind === "image" && (
        <img
          src={media.src}
          onError={failedToShow}
          alt={`${label}: ${media.filename}`}
          loading="lazy"
          className="max-h-[420px] w-full bg-black object-contain"
        />
      )}
      {media.kind === "file" && (
        <div className="p-3 text-xs text-muted">
          Preview unavailable for media kind {media.mediaKind}. Use Open media to inspect the artifact.
        </div>
      )}
      <figcaption className="border-t border-line/60 px-3 py-2 font-mono text-2xs text-muted">
        <div className="truncate" title={media.filename}>{media.filename}</div>
        <div className="mt-1">Recorded identity</div>
        <div className="mt-1 flex gap-3 text-muted/70">
          <span>{artifact.identity?.byteLength ?? 0} bytes</span>
          <span className="truncate" title={artifact.identity?.sha256}>
            sha256:{artifact.identity?.sha256.slice(0, 12)}…
          </span>
        </div>
        <p className="mt-2 font-sans leading-relaxed">
          Preview uses the current file at this location; its bytes are not reverified against this receipt.
        </p>
        {absence === "unreadable" && (
          <p data-receipt-artifact-unreadable className="mt-1 font-sans leading-relaxed text-warm">This browser could not show the file at this location; Open media to look at it.</p>
        )}
        {absence === "unreachable" && (
          <p data-receipt-artifact-unreachable className="mt-1 font-sans leading-relaxed text-warm">The file could not be read now: the file server (ComfyUI) did not answer, so whether it is on this machine is not known.</p>
        )}
      </figcaption>
    </figure>
  );
}

function EvidenceCard({
  link,
  state,
  explicit,
  event,
  artifacts,
  deletedAt = null,
}: {
  link: GenerationReceiptLink;
  state: GenerationReceiptState;
  explicit: boolean;
  event: GenerationReceiptEvent | null;
  artifacts: GenerationReceiptArtifactBindingProjection[];
  deletedAt?: string | null;
}) {
  const agentReview = link === "human-verdict" && event?.payload !== null
    && typeof event?.payload === "object" && !Array.isArray(event.payload) && event.payload.actor === "agent";
  const text = agentReview
    ? { title: "Agent Review", question: "What did the simulated filmmaker decide? The owner's personal review is separate." }
    : LABELS[link];
  return (
    <article className="min-w-0 rounded-lg border border-line bg-panel/80 p-3 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-fg">{text.title}</h2>
          <p className="mt-0.5 text-xs text-muted">{text.question}</p>
        </div>
        <span
          className={`shrink-0 rounded border px-2 py-1 text-2xs font-semibold uppercase tracking-wider ${STATE_STYLE[state]}`}
        >
          {state.replace("-", " ")}
        </span>
      </div>
      {!explicit && (
        <p className="mt-3 rounded border border-warm/40 bg-warm/5 px-2 py-1.5 text-xs text-warm">
          No explicit receipt event exists. This is unknown, not a pass.
        </p>
      )}
      {artifacts.map((artifact) => (
        <ArtifactPreview key={artifact.bindingId} artifact={artifact} deletedAt={deletedAt} />
      ))}
      {event && (
        <details className="mt-3" open={state === "failed"}>
          <summary className="focusable cursor-pointer text-xs font-semibold text-accent">
            Inspect exact evidence · event #{event.sequence}
          </summary>
          <div className="mt-2 space-y-2">
            <div className="grid grid-cols-1 gap-2 text-2xs text-muted sm:grid-cols-3">
              <span className="truncate" title={event.eventId}>event {event.eventId}</span>
              <span className="truncate" title={event.payloadSha256}>payload {event.payloadSha256}</span>
              <span className="text-right">{stamp(event.recordedAt)}</span>
            </div>
            <JsonEvidence value={event.payload} />
          </div>
        </details>
      )}
    </article>
  );
}

export function GenerationReceiptView({ runId, labTake = null }: { runId: string; labTake?: GenerationReceiptLabTake | null }) {
  const [receipt, setReceipt] = useState<GenerationReceiptProjection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  useEffect(() => {
    setReceipt(null);
    setError(null);
    setCopied(false);
    setCopyError(null);
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/receipts/${encodeURIComponent(runId)}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const body = (await response.json()) as GenerationReceiptProjection;
        if (controller.signal.aborted) return;
        setReceipt(body);
        setError(response.ok ? null : (body.message ?? `Receipt read failed (HTTP ${response.status}).`));
      } catch (cause) {
        if (!controller.signal.aborted) {
          setReceipt(null);
          setError(cause instanceof Error ? cause.message : "Receipt read failed.");
        }
      }
    }
    void load();
    return () => controller.abort();
  }, [runId]);

  if (!receipt) {
    return (
      <div className="rounded-lg border border-line bg-panel p-6 text-sm text-muted">
        {error ?? "Loading immutable receipt evidence…"}
      </div>
    );
  }

  const projections = GENERATION_RECEIPT_LINKS.map((link) => receipt.links[link]);
  // A managed character view on a lane that takes the artist's words (2026-09-28): whose words this Run bound.
  const words = characterManagedReferenceReceiptWords(receipt.links["workflow-package"]?.latestEvent?.payload ?? null);
  const present = projections.filter((item) => item.state === "present").length;
  const failed = projections.filter((item) => item.state === "failed").length;
  const unknown = projections.filter((item) => item.state === "missing").length;
  const notRun = projections.filter((item) => item.state === "not-run").length;
  const notApplicable = projections.filter((item) => item.state === "not-applicable").length;
  const copy = async () => {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(JSON.stringify(receipt, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
      setCopyError("Could not copy receipt. Check clipboard permission and try again.");
    }
  };

  return (
    <div className="min-w-0 space-y-3">
      <div className="rounded-lg border border-line bg-panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading as="h2" className="break-all">Run {runId}</Heading>
              <span className="rounded border border-accent/50 bg-accent/10 px-2 py-0.5 text-2xs uppercase tracking-wider text-accent">
                {receipt.status.replaceAll("-", " ")}
              </span>
            </div>
            <p className="mt-1 text-xs text-muted">
              Evidence Epoch {receipt.evidenceEpoch ?? "not recorded"}. {present} present
              {notApplicable ? ` · ${notApplicable} N/A` : ""}
              {notRun ? ` · ${notRun} not run` : ""}
              {failed ? ` · ${failed} failed` : ""}{unknown ? ` · ${unknown} unknown` : ""}.
              This is evidence completeness, not a quality score.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/telemetry" className="focusable rounded border border-line px-3 py-1.5 text-xs text-muted hover:text-fg">
              Telemetry
            </Link>
            {receipt.run?.projectId && (
              <Link
                href={`/projects/${receipt.run.projectId}`}
                className="focusable rounded border border-line px-3 py-1.5 text-xs text-muted hover:text-fg"
              >
                Workspace
              </Link>
            )}
            <button
              type="button"
              onClick={() => void copy()}
              className="focusable rounded border border-line px-3 py-1.5 text-xs text-muted hover:text-fg"
            >
              {copied ? "Copied" : "Copy receipt JSON"}
            </button>
          </div>
        </div>

        {copyError && <p role="alert" className="mt-3 text-xs text-warm">{copyError}</p>}
        {words && (
          <p data-receipt-words className="mt-3 rounded border border-line bg-panel-2/45 px-3 py-2 text-xs text-fg/90">
            {words.promptOrigin === "artist-edited"
              ? `Words bound: the artist's own (sha256:${words.exactPromptSha256}), not the Recipe default (sha256:${words.recipeDefaultPromptSha256 ?? "not recorded"}).`
              : `Words bound: the Recipe default (sha256:${words.exactPromptSha256}).`}
            {" "}The exact text is in the Workflow Package and Declared Bindings evidence below.
          </p>
        )}
        {receipt.run && (
          <>
            <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 xl:grid-cols-6">
              {[
                ["Status", receipt.run.status],
                ["Kind", receipt.run.kind],
                ["Stage", receipt.run.stage ?? "—"],
                ["Created", stamp(receipt.run.createdAt)],
                ["Started", stamp(receipt.run.startedAt)],
                ["Finished", stamp(receipt.run.finishedAt)],
              ].map(([label, value]) => (
                <div key={label} className="rounded border border-line/70 bg-panel-2/45 px-2 py-1.5">
                  <div className="text-3xs uppercase tracking-wider text-muted">{label}</div>
                  <div className="mt-0.5 truncate text-fg" title={value}>{value}</div>
                </div>
              ))}
            </div>
            {receipt.run.lastError && (
              <div className="mt-2 rounded border border-danger/50 bg-danger/10 px-3 py-2 text-xs text-danger">
                <span className="font-semibold">Run failure context:</span> {receipt.run.lastError}
              </div>
            )}
          </>
        )}
        {(receipt.message || error) && (
          <p className="mt-3 rounded border border-warm/50 bg-warm/10 px-3 py-2 text-xs text-warm">
            {error ?? receipt.message}
          </p>
        )}
        {labTake?.purgedAt ? (
          <p data-receipt-deleted className="mt-3 rounded border border-line bg-panel-2/60 px-3 py-2 text-xs text-fg/90">
            {`This Lab take was deleted permanently by the artist on ${day(labTake.purgedAt)}: its files, flight record and telemetry are gone. This receipt is kept, with the SHA-256 of every file it names.`}
          </p>
        ) : labTake?.trashedAt ? (
          <p data-receipt-trashed className="mt-3 rounded border border-warm/40 bg-warm/10 px-3 py-2 text-xs text-warm">
            {`This Lab take is in the Lab's Trash (since ${day(labTake.trashedAt)}); nothing of it is removed until the Trash is emptied.`}
          </p>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {GENERATION_RECEIPT_LINKS.map((link) => {
          const item = receipt.links[link];
          const artifacts =
            link === "input-artifact"
              ? receipt.artifacts.inputs
              : link === "output-artifact"
                ? receipt.artifacts.outputs
                : [];
          return (
            <EvidenceCard
              key={link}
              link={link}
              state={item.state}
              explicit={item.explicit}
              event={item.latestEvent}
              artifacts={artifacts}
              deletedAt={labTake?.purgedAt ?? null}
            />
          );
        })}
      </div>

      <details className="rounded-lg border border-line bg-panel p-3">
        <summary className="focusable cursor-pointer text-xs font-semibold text-accent">
          Immutable event history ({receipt.history.length})
        </summary>
        <div className="mt-3 space-y-2">
          {receipt.history.map((event) => (
            <div key={event.eventId} className="grid grid-cols-[40px_minmax(0,1fr)] gap-2 border-b border-line/60 pb-2 text-meta last:border-0 sm:grid-cols-[60px_180px_110px_minmax(0,1fr)]">
              <span className="text-muted">#{event.sequence}</span>
              <span className="text-fg">{LABELS[event.link].title}</span>
              <span className={event.state === "failed" ? "text-danger" : "text-muted"}>{event.state}</span>
              <span className="truncate font-mono text-muted" title={event.eventId}>{event.eventId}</span>
            </div>
          ))}
          {!receipt.history.length && <p className="text-xs text-muted">No receipt events were recorded.</p>}
        </div>
      </details>
    </div>
  );
}
