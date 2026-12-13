"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { viewUrl } from "@/lib/api-client";
import { aboutBytes, aboutDuration, aboutReceiptExcerpt, aboutShortHash, type AboutReceiptExcerpt } from "@/lib/about/about-receipt";
import { aboutClock, type AboutTake } from "@/lib/about/about-studio-data";
import { cn } from "@/lib/utils";
import { useAboutReducedMotion } from "@/components/about/use-about-motion";

/**
 * ONE REAL RECEIPT (owner, 2026-11-16: "showing how the magic works without black boxes"). The take the studio finished
 * most recently, beside a few lines of its receipt read from the existing Glass Box route (GET /api/receipts/<runId>,
 * a pure read): the graph's size, the seeds, the model files, the words, the time and the bytes. The full receipt is
 * one link away. With no finished take, or a receipt that cannot be read, it says what a receipt will hold and links
 * the receipts page; it never shows a made-up line.
 */

type Reading =
  | { readonly state: "none" }
  | { readonly state: "reading" }
  | { readonly state: "read"; readonly excerpt: AboutReceiptExcerpt }
  | { readonly state: "unreadable" };

function useReceipt(runId: string | null): Reading {
  const [reading, setReading] = useState<Reading>(runId ? { state: "reading" } : { state: "none" });
  useEffect(() => {
    if (!runId) return;
    const controller = new AbortController();
    fetch(`/api/receipts/${encodeURIComponent(runId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const excerpt = response.ok ? aboutReceiptExcerpt(await response.json()) : null;
        setReading(excerpt ? { state: "read", excerpt } : { state: "unreadable" });
      })
      .catch(() => { if (!controller.signal.aborted) setReading({ state: "unreadable" }); });
    return () => controller.abort();
  }, [runId]);
  return reading;
}

function Line({ label, children, tone = "fg" }: { label: string; children: ReactNode; tone?: "fg" | "accent" | "violet" | "muted" }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-4 py-1 sm:grid-cols-[7rem_minmax(0,1fr)]">
      <dt className="text-muted">{label}</dt>
      <dd className={cn("min-w-0 break-words", tone === "accent" ? "text-accent" : tone === "violet" ? "text-brand-magenta" : tone === "muted" ? "text-muted" : "text-fg")}>{children}</dd>
    </div>
  );
}

function Terminal({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="zb-about-terminal min-w-0 overflow-hidden rounded-2xl">
      <div className="flex items-center gap-2 border-b border-white/5 px-4 py-3">
        <span aria-hidden="true" className="size-2.5 rounded-full bg-danger/80" />
        <span aria-hidden="true" className="size-2.5 rounded-full bg-warm/80" />
        <span aria-hidden="true" className="size-2.5 rounded-full bg-good/80" />
        <span className="ml-3 truncate font-mono text-meta text-muted">{title}</span>
      </div>
      <div className="p-5 font-mono text-xs leading-relaxed sm:p-7 sm:text-sm">{children}</div>
    </div>
  );
}

const MODELS_SHOWN = 4;

export function AboutReceipt({ take }: { take: AboutTake | null }) {
  const reading = useReceipt(take?.runId ?? null);
  const reduced = useAboutReducedMotion();
  const poster = take?.still ? viewUrl(take.still, { width: 1280 }) : null;
  const excerpt = reading.state === "read" ? reading.excerpt : null;
  return (
    <div data-about-receipt={reading.state} className="grid items-start gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] xl:gap-12">
      <figure className="zb-about-glass min-w-0 rounded-[1.75rem] p-2.5 sm:p-3">
        <div className="relative aspect-video overflow-hidden rounded-[1.25rem] bg-black ring-1 ring-white/10">
          {take && !reduced ? (
            <video src={viewUrl(take.clip)} poster={poster ?? undefined} muted loop playsInline autoPlay preload="metadata" aria-hidden="true"
              ref={(element) => { if (element) element.muted = true; }}
              className="absolute inset-0 h-full w-full object-cover" />
          ) : poster ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={poster} alt="" className="absolute inset-0 h-full w-full object-cover" />
          ) : (
            <div aria-hidden="true" className="absolute inset-0 bg-radial from-brand-violet/30 via-accent/10 to-transparent" />
          )}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-linear-to-t from-black/70 via-transparent to-transparent" />
          {take && <span className="absolute bottom-3 left-3 rounded-full bg-black/55 px-2.5 py-1 font-mono text-2xs tabular-nums text-fg/90 ring-1 ring-inset ring-white/10 backdrop-blur-md sm:bottom-4 sm:left-4">{aboutClock(take.seconds)}</span>}
        </div>
        <figcaption className="px-2 pb-1 pt-3 sm:px-3">
          {take ? (
            <>
              <span className="block truncate text-base font-semibold tracking-tight text-fg">{take.projectName}</span>
              <span className="block truncate text-meta text-muted">{take.shotLabel} · the take this receipt is for</span>
            </>
          ) : (
            <span className="text-sm text-muted">Your first finished take, and its receipt, appear here.</span>
          )}
        </figcaption>
      </figure>

      <div className="min-w-0 space-y-5">
        {excerpt ? (
          <Terminal title={`receipt ${excerpt.runId.slice(0, 8)} · ${[excerpt.stage, excerpt.status].filter(Boolean).join(" · ")}`}>
            <dl>
              {excerpt.packageId && <Line label="package">{excerpt.packageId}</Line>}
              <Line label="graph">
                {excerpt.nodes} nodes · {excerpt.kinds} node types{excerpt.graphSha256 && <span className="text-muted"> · sha256 {aboutShortHash(excerpt.graphSha256)}</span>}
              </Line>
              {excerpt.seeds.length > 0 && <Line label={excerpt.seeds.length === 1 ? "seed" : "seeds"} tone="accent">{excerpt.seeds.join(" · ")}</Line>}
              {excerpt.models.length > 0 && (
                <Line label="models" tone="violet">
                  {excerpt.models.slice(0, MODELS_SHOWN).map((model) => <span key={model} className="block">{model}</span>)}
                  {excerpt.models.length > MODELS_SHOWN && <span className="block text-muted">and {excerpt.models.length - MODELS_SHOWN} more</span>}
                </Line>
              )}
              {excerpt.words && <Line label="words">&ldquo;{excerpt.words.length > 220 ? `${excerpt.words.slice(0, 220).trimEnd()}…` : excerpt.words}&rdquo;</Line>}
              {excerpt.seconds !== null && <Line label="took">{aboutDuration(excerpt.seconds)}</Line>}
              {excerpt.input && <Line label="in" tone="muted">{excerpt.input.mediaKind} · sha256 {aboutShortHash(excerpt.input.sha256)}</Line>}
              {excerpt.output && <Line label="out" tone="muted">{excerpt.output.mediaKind}{excerpt.output.bytes !== null && ` · ${aboutBytes(excerpt.output.bytes)}`} · sha256 {aboutShortHash(excerpt.output.sha256)}</Line>}
            </dl>
            <p aria-hidden="true" className="mt-4 text-muted">$ <span className="zb-about-caret inline-block h-4 w-2 translate-y-0.5 bg-accent" /></p>
          </Terminal>
        ) : (
          <Terminal title={reading.state === "reading" ? "receipt · reading" : "receipt"}>
            <p className="text-muted">
              {reading.state === "reading"
                ? "Reading the receipt…"
                : reading.state === "unreadable"
                  ? "This take's receipt could not be read just now. The receipts page has every one the studio kept."
                  : "A receipt holds the exact graph that ran, its seeds, its model files, the words it was given, and the bytes that went in and came out. Your first finished take's appears here."}
            </p>
            <p aria-hidden="true" className="mt-4 text-muted">$ <span className="zb-about-caret inline-block h-4 w-2 translate-y-0.5 bg-accent" /></p>
          </Terminal>
        )}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {take?.runId && reading.state === "read" ? (
            <Link href={`/runs/${encodeURIComponent(take.runId)}`} className="focusable inline-flex items-center gap-2 text-sm font-semibold text-accent hover:underline">
              Open the full receipt <span aria-hidden="true">→</span>
            </Link>
          ) : (
            <Link href="/runs" className="focusable inline-flex items-center gap-2 text-sm font-semibold text-accent hover:underline">
              Open the receipts <span aria-hidden="true">→</span>
            </Link>
          )}
          {take && (
            <Link href={`/projects/${take.projectId}`} className="focusable inline-flex items-center gap-2 text-sm font-semibold text-fg/80 hover:text-accent">
              Open {take.projectName} <span aria-hidden="true">→</span>
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
