"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { PackageMemoryTable } from "@/components/rnd/lab/package-memory-table";
import type { LabEnginePackage, LabEnginesReport } from "@/lib/lab/lab-engines-server";
import { LAB_MODES, LAB_MODE_IDS, labEngineForPackage } from "@/lib/lab/lab-modes";
import { SECTION_LABEL } from "@/components/ui/primitives";

/**
 * ENGINES: "why aren't we using X", answered from what the machine says now.
 *
 * The memory policy is the running ComfyUI's own launch flags, so the BF16
 * line cannot disagree with the guardian that enforces it: both read the same
 * parser (`lib/lab/comfy-runtime-policy.ts`). Installed/missing is what
 * ComfyUI's model folders list at this moment, joined to the catalog's
 * byte-pinned manifests and to the Spark's `models.tsv`.
 *
 * PLAIN WORDS FIRST (2026-11-15, for a first visit). The engines come first,
 * grouped by what they make, each family with one sentence on what it is good
 * at and each engine with the Lab tools that offer it (read from LAB_MODES, the
 * same list the tools read, so it cannot name a tool that does not offer it).
 * The package id, host policy, weights and wall times are kept on every row in
 * a smaller, muted line. The memory mode and the hash-pinned downloads are
 * closed sections whose one-line summaries keep their state in view; opened,
 * they show exactly what was shown before.
 */

/** What each engine family makes and is good at, in plain words; the family names are `familyOf` in lab-engines-server. */
const FAMILY_WORDS: readonly { readonly family: string; readonly title: string; readonly good: string }[] = Object.freeze([
  { family: "LTX 2.5", title: "Video · LTX 2.5", good: "Makes video clips: from a start picture, from words alone, or from a clip you already have." },
  { family: "FLUX.2 klein", title: "Pictures · FLUX.2 klein", good: "Makes a picture from words, or edits one to three pictures you give it." },
  { family: "Z-Image", title: "Pictures from words · Z-Image", good: "Makes a picture from words alone. Turbo is quick; Base takes more steps." },
  { family: "Qwen-Image-Edit", title: "Picture edits · Qwen-Image-Edit", good: "Edits a picture from reference pictures; projects use it for shot stills." },
]);
const OTHER_FAMILY = { family: "other", title: "Other engines", good: "" };

/** The Lab tools that offer a package, by their own names (LAB_MODES), in LAB_MODE_IDS' order. */
function labToolsOffering(packageId: string): readonly string[] {
  return LAB_MODE_IDS.filter((mode) => labEngineForPackage(mode, packageId) !== null).map((mode) => LAB_MODES[mode].label);
}

const GB = 1024 ** 3;

function size(bytes: number): string {
  return bytes >= GB ? `${(bytes / GB).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

function wall(seconds: number | null): string {
  if (seconds == null) return "no runs yet";
  return seconds >= 90 ? `${(seconds / 60).toFixed(1)} min median` : `${Math.round(seconds)} s median`;
}

function installedText(value: boolean | null): { text: string; tone: string } {
  if (value === null) return { text: "unknown", tone: "text-muted" };
  return value ? { text: "installed", tone: "text-good" } : { text: "missing", tone: "text-danger" };
}

export function LabEnginesTab() {
  const [report, setReport] = useState<LabEnginesReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [scope, setScope] = useState<"here" | "all">("here");

  const load = async () => {
    setLoading(true);
    try {
      const response = await fetch("/api/lab/engines", { cache: "no-store" });
      if (!response.ok) throw new Error(`the engines report answered ${response.status}`);
      setReport((await response.json()) as LabEnginesReport);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "the engines report could not be read");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const packages = (report?.packages ?? []).filter((entry) => scope === "all" || entry.offeredHere);
  /* Grouped by what they make, in FAMILY_WORDS' order; a family not named there is drawn last, never dropped. */
  const named = new Set(FAMILY_WORDS.map((entry) => entry.family));
  const families = [...FAMILY_WORDS, OTHER_FAMILY]
    .map((words) => ({ ...words, packages: packages.filter((entry) => (words === OTHER_FAMILY ? !named.has(entry.family) : entry.family === words.family)) }))
    .filter((family) => family.packages.length > 0);
  const missingDownloads = report ? report.modelsTsv.filter((row) => row.installed === false).length : 0;
  const bf16Lit = report ? report.bf16Ltx.admitted || Boolean(report.switch?.available) : false;
  const bf16Short = report ? (report.bf16Ltx.admitted ? "admitted" : report.switch?.available ? "switched to d0 for its Run" : "refused") : "";

  return (
    <div className="space-y-3">
      <p className="max-w-4xl text-meta leading-relaxed text-fg/90">
        Engines are the models the Lab draws with. Each one says what it is good at and which tool offers it; its id, files and timings are in the small line under it.
        <span className="text-muted"> The memory mode and the downloads at the end matter when a render is refused, or when you want to know exactly what is installed. Nothing on this page renders, installs or restarts anything.</span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => void load()} disabled={loading} className="focusable rounded-md border border-line bg-panel-2 px-3 py-1.5 text-xs font-semibold text-fg hover:border-line-strong disabled:opacity-50">
          {loading ? "Reading…" : "Read again"}
        </button>
        {report && (
          <span className="text-meta text-muted">
            read {new Date(report.observedAt).toLocaleTimeString()} on {report.host.label}
          </span>
        )}
        {error && <span className="text-meta text-danger">{error}</span>}
      </div>

      {report && (
        <>
          <section className="rounded-lg border border-line bg-panel/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className={SECTION_LABEL}>
                Engines · {packages.length} {scope === "here" ? "permitted by host policy" : "in the catalog"}
              </h3>
              <div className="flex gap-1">
                <button type="button" onClick={() => setScope("here")} className={cn("focusable rounded-md border px-2 py-1 text-meta", scope === "here" ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg")}>
                  this machine
                </button>
                <button type="button" onClick={() => setScope("all")} className={cn("focusable rounded-md border px-2 py-1 text-meta", scope === "all" ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-muted hover:text-fg")}>
                  whole catalog
                </button>
              </div>
            </div>
            <p className="mt-1 text-2xs leading-relaxed text-muted">Host policy, catalog status and listed model files are separate checks. Filename listings do not verify hashes. Admission still checks the selected inputs and current resources; historical wall times do not qualify a machine.</p>
            {!report.modelListingReadable && (
              <p className="mt-1 text-meta text-warm">ComfyUI&apos;s model folders did not answer, so file availability is unknown below.</p>
            )}
            {families.length === 0 && (
              <p className="mt-2 text-meta text-muted">{scope === "here" ? "Host policy permits no engine on this machine. The whole catalog shows every engine, each with the reason it is excluded." : "The catalog lists no engine."}</p>
            )}
            {families.map((family) => (
              <div key={family.family} data-engine-family={family.family} className="mt-3">
                <h4 className="text-xs font-semibold text-fg">{family.title} <span className="font-normal text-muted">· {family.packages.length}</span></h4>
                {family.good && <p className="text-meta text-fg/80">{family.good}</p>}
                <ul className="mt-1 divide-y divide-line/60">
                  {family.packages.map((entry) => (
                    <PackageRow key={entry.id} entry={entry} />
                  ))}
                </ul>
              </div>
            ))}
          </section>

          <details className="rounded-lg border border-line bg-panel/60">
            <summary className="cursor-pointer px-3 py-2 text-meta text-muted hover:text-fg">
              <span className={SECTION_LABEL}>Memory mode</span>{" "}
              <span className="text-fg">{report.memoryPolicy.label}</span>
              <span className={bf16Lit ? "text-good" : "text-warm"}>{` · BF16 LTX ${bf16Short}`}</span>
              <span>{" · what ComfyUI can hold at once, and why a big render may be refused"}</span>
            </summary>
            <div className="border-t border-line/60 px-3 pb-3 pt-2">
              <p className={SECTION_LABEL}>ComfyUI memory policy, from its own launch flags</p>
              <p className="mt-1 text-sm text-fg">{report.memoryPolicy.label}</p>
              <p className="mt-0.5 break-all font-mono text-2xs text-muted">{report.memoryPolicy.argv ?? "launch flags unreadable"}</p>
              {report.memoryPolicy.detail && <p className="mt-1 text-meta text-warm">{report.memoryPolicy.detail}</p>}
              <p className={cn("mt-2 text-xs", bf16Lit ? "text-good" : "text-warm")}>
                BF16 LTX: {report.bf16Ltx.admitted
                  ? "the guardian admits it under this policy."
                  : report.switch?.available
                    ? "the guardian restarts ComfyUI into d0 for a BF16 Run and back to studio afterwards; nothing falls back to INT8."
                    : report.bf16Ltx.reason}
              </p>
              {(report.requirements ?? []).filter((row) => row.id !== "bf16-ltx-transformer").map((row) => (
                <p key={row.id} className={cn("mt-1 text-xs", row.admitted || report.switch?.available ? "text-good" : "text-warm")}>
                  {`${row.label}: ${row.admitted
                    ? "the guardian admits it under this policy. Measurements are recorded per Run."
                    : report.switch?.available
                      ? "the guardian restarts ComfyUI into d0 for a dev Run and back to studio afterwards; measurements belong to the recorded Run."
                      : row.reason ?? "refused."}`}
                </p>
              ))}
              {report.switch?.hold && (
                <p className="mt-1 text-meta text-warm">
                  A memory-mode switch failed at {new Date(report.switch.hold.since).toLocaleTimeString()} ({report.switch.hold.detail ?? "no detail"}); nothing restarts ComfyUI for 15 minutes after a failure.
                </p>
              )}
              {report.switch?.probe && (
                <p className={cn("mt-1 font-mono text-2xs", report.switch.probe.ok ? "text-muted" : "text-warm")}>
                  {`zb-comfy unit, read from inside the studio: LoadState=${report.switch.probe.loadState ?? "?"} ActiveState=${report.switch.probe.activeState ?? "?"}`}
                  {!report.switch.probe.ok && ` (${report.switch.probe.output})`} · policy set by {report.switch.setBy}
                </p>
              )}
              {report.switch && report.switch.recent.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-2xs text-muted">
                  {report.switch.recent.map((entry) => (
                    <li key={entry.id}>
                      {new Date(entry.issuedAt).toLocaleTimeString()} · {entry.from} → {entry.to} · {entry.reason} · {entry.phase}
                      {entry.seconds !== null && ` · ${entry.seconds} s`}
                      {entry.rollback && entry.rollback !== "none" && ` · rollback ${entry.rollback}`}
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-3 grid gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-2 xl:grid-cols-4">
                {report.policies.map((policy) => (
                  <div key={policy.id} className={cn("bg-panel/90 p-2", policy.current && "bg-accent/10")}>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={cn("text-meta font-semibold", policy.current ? "text-accent" : "text-fg")}>{policy.label}</span>
                      {policy.current && <span className="text-3xs uppercase tracking-wider text-accent">live</span>}
                    </div>
                    <p className="mt-0.5 text-2xs uppercase tracking-wider text-muted">BF16 LTX: {policy.bf16Ltx}{policy.devLtx ? ` · dev (guided): ${policy.devLtx}` : ""}</p>
                    <p className="mt-1 text-meta leading-relaxed text-fg/80">{policy.note}</p>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-2xs text-muted">
                Changing the policy is a ComfyUI restart under ZB_COMFY_VRAM_POLICY. On the DGX Spark the guardian makes it per Run: into d0 for a BF16 or dev (guided) Run, back to studio afterwards, and only ever undoing a policy it set itself. Nothing on this page restarts anything.
              </p>
            </div>
          </details>

          <details className="rounded-lg border border-line bg-panel/60">
            <summary className="cursor-pointer px-3 py-2 text-meta text-muted hover:text-fg">
              <span className={SECTION_LABEL}>Model downloads</span>{" "}
              {report.modelsTsv.length === 0
                ? <span className="text-warm">models.tsv could not be read</span>
                : <span className={missingDownloads > 0 ? "text-warm" : "text-fg"}>{`${report.modelsTsv.length} hash-pinned file${report.modelsTsv.length === 1 ? "" : "s"}${missingDownloads > 0 ? `, ${missingDownloads} missing` : ""}`}</span>}
              <span>{" · the model files the Spark's setup downloads"}</span>
            </summary>
            <div className="border-t border-line/60 px-3 pb-3 pt-2">
              <p className={SECTION_LABEL}>The Spark&apos;s hash-pinned downloads (scripts/spark/models.tsv)</p>
              {report.modelsTsv.length === 0 ? (
                <p className="mt-1 text-meta text-muted">models.tsv could not be read.</p>
              ) : (
                <ul className="mt-2 space-y-1">
                  {report.modelsTsv.map((row) => {
                    const state = installedText(row.installed);
                    return (
                      <li key={`${row.folder}/${row.filename}`} className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-meta">
                        <span className={cn("w-16 shrink-0 uppercase tracking-wider", state.tone)}>{state.text}</span>
                        <span className="min-w-0 break-all font-mono text-2xs text-fg/90">{row.folder}/{row.filename}</span>
                        <span className="text-muted">{size(row.byteLength)} · {row.group} · {row.repo}</span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </details>
        </>
      )}
    </div>
  );
}

function PackageRow({ entry }: { entry: LabEnginePackage }) {
  const present = entry.weights.filter((weight) => weight.installed === true).length;
  const known = entry.weights.every((weight) => weight.installed !== null);
  const tools = labToolsOffering(entry.id);
  return (
    <li className="py-2">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-xs font-semibold text-fg">{entry.displayName}</span>
        {entry.precision && <span className="rounded border border-line px-1 text-2xs text-fg/80">{entry.precision}</span>}
        {entry.loadsBf16Ltx && <span className="rounded border border-warm/40 px-1 text-2xs text-warm">BF16 LTX</span>}
        {entry.memoryPolicyRequirement === "dev-ltx-with-distilled-lora" && (
          <span title="Dev transformer with the distilled LoRA: the guardian requires d0 for this package" className="rounded border border-warm/40 px-1 text-2xs text-warm">needs d0 (dev)</span>
        )}
        {entry.operationalStatus !== "sovereign" && <span className="text-2xs text-warm">{entry.operationalStatus}</span>}
      </div>
      <p data-engine-tools={entry.id} className="mt-0.5 text-meta text-fg/85">
        {tools.length > 0
          ? <>In the Lab: <span className="font-semibold text-fg">{tools.join(", ")}</span></>
          : <span className="text-muted">No Lab tool offers it.</span>}
      </p>
      <p className="mt-0.5 text-2xs leading-relaxed text-muted">
        <span className="font-mono">{entry.id}</span>
        {" · "}
        {entry.family} · {entry.hosts ? `declared for ${entry.hosts.join(", ")}` : "no package-specific host restriction"}
        {" · "}
        <span className={entry.offeredHere ? "text-good" : "text-muted"}>{entry.offeredHere ? "host policy permits" : "host policy excludes this machine"}</span>
        {" · "}
        {entry.weights.length === 0 ? "no static weight entries" : known ? `weights ${present}/${entry.weights.length} listed` : `weights ${present}/${entry.weights.length} listed; some folders unreported`}
        {" · "}
        {wall(entry.medianWallSeconds)}{entry.succeededRuns > 0 ? ` over ${entry.succeededRuns} historical package Runs (rigs, revisions and inputs may differ)` : ""}
      </p>
      <PackageMemoryTable packageId={entry.id} />
      {(entry.hostPolicyReason || (!entry.offeredHere && entry.offHostReason)) && <p className="mt-1 text-meta text-muted">{!entry.offeredHere && entry.offHostReason ? entry.offHostReason : entry.hostPolicyReason}</p>}
      {(entry.adapterSlots ?? []).map((slot) => <p key={slot.slotId} className="mt-1 text-meta text-muted">{slot.slotId}: a registered {slot.engineFamily} adapter is selected and verified per Run.</p>)}
      {entry.weights.some((weight) => weight.installed === false) && (
        <ul className="mt-1 space-y-0.5">
          {entry.weights.filter((weight) => weight.installed === false).map((weight) => (
            <li key={weight.locator} className="break-all font-mono text-2xs text-danger">
              not listed {weight.locator} ({size(weight.byteLength)})
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}
