"use client";

import type { ReactNode } from "react";
import { guardianRefusalRecord, kibText, mibText, type MachineDeathView, type MachineRunView, type MachineView } from "@/lib/system/machine-view";
import { machineClock, machineDuration, machineTime, machineUtcTime, machineWhen, type MachineClock } from "@/lib/lab/viz/machine-format";
import { ProvenanceTag } from "@/components/rnd/lab/viz/provenance-tag";
import { MachineAutopsyTimeline } from "@/components/rnd/lab/viz/machine/machine-autopsy-timeline";

/**
 * ONE DEATH, OPENED. The kernel's own numbers for the victim (its resident
 * set in the kernel's three counters, its address space, its page tables),
 * the task whose allocation invoked the killer and the reaper's result; what
 * systemd recorded for the ComfyUI life it ended; the lines around it,
 * verbatim; what the ledger says was running (by time overlap) and what those
 * Runs' rows and telemetry say about their admission; the memwatch samples of
 * the minutes before, joined by pid where the sampler's pid is the victim's;
 * and a list of what is NOT in the record, so an absence is never read as a
 * fact. Every value that could not be read prints so.
 */

function Card({ title, tags, children }: { title: string; tags: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-1.5 rounded-md border border-line/70 bg-bg/40 p-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-2xs font-semibold uppercase tracking-[0.14em] text-muted">{title}</h4>
        <span className="flex flex-wrap items-center gap-1">{tags}</span>
      </div>
      {children}
    </div>
  );
}

function Row({ label, value, mono = true }: { label: string; value: ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 text-2xs">
      <dt className="text-muted">{label}</dt>
      <dd className={mono ? "text-right font-mono text-fg/90" : "text-right text-fg/90"}>{value}</dd>
    </div>
  );
}

function RssBar({ death }: { death: MachineDeathView }) {
  const victim = death.victim;
  if (!victim || victim.rssKb === null || victim.rssKb === 0) return null;
  const parts = [
    { label: "anon", kb: victim.anonRssKb ?? 0, token: "--color-warm" },
    { label: "file", kb: victim.fileRssKb ?? 0, token: "--color-accent" },
    { label: "shmem", kb: victim.shmemRssKb ?? 0, token: "--color-brand-violet" },
  ];
  return (
    <div role="img" aria-label={`Resident set: ${parts.map((part) => `${part.label} ${kibText(part.kb)}`).join(", ")}`} className="flex h-2.5 w-full overflow-hidden rounded-sm border border-line">
      {parts.map((part) => (
        <span key={part.label} title={`${part.label}-rss ${kibText(part.kb)}`} style={{ width: `${(part.kb / victim.rssKb!) * 100}%`, background: `var(${part.token})` }} />
      ))}
    </div>
  );
}

function admissionText(run: MachineRunView, clock: MachineClock): string {
  if (run.admission.state === "guardian-refused") {
    return run.admission.phrase !== null
      ? `Refused by the guardian: the Run's last_error holds the guardian's refusal sentence "${run.admission.phrase.trim()}", found by exact phrase (${run.kind} writes no terminal kind; it fails a refused Run with that sentence).`
      : `Refused by the guardian: the Run's terminal kind is guardian-refused (${run.admission.field}).`;
  }
  if (run.admission.state === "submitted") {
    return `Admitted: the Run's row records its submission to ComfyUI${run.admission.at ? ` at ${machineWhen(run.admission.at, clock)}` : ""} (${run.admission.field}). The guardian's check comes before every submission; ${guardianRefusalRecord(run.kind)}.`;
  }
  return "Neither a submission nor a guardian refusal is recorded on the Run's row.";
}

function RunCard({ run, death, view, clock }: { run: MachineRunView; death: MachineDeathView; view: MachineView; clock: MachineClock }) {
  const killMs = Date.parse(death.at);
  const started = run.startedAt ? Date.parse(run.startedAt) : null;
  const submitted = run.admission.at ? Date.parse(run.admission.at) : null;
  const pre = run.telemetry?.preSubmitMemAvailableMb ?? null;
  const floor = run.loadFloor;
  const above = pre === null ? null : pre / 1024 >= view.floors.hostGib && (floor === null || pre / 1024 >= floor.gib);
  return (
    <li className="space-y-1 rounded border border-line/60 bg-panel/40 p-2 text-2xs leading-snug text-fg/85">
      <p className="flex flex-wrap items-center gap-1.5">
        <span className="font-mono font-semibold text-fg">{run.runId.slice(0, 8)}</span>
        <span>{run.kind}{run.stage ? ` · ${run.stage}` : ""}{run.jobClass === "cpu" ? " · a batch (no GPU of its own)" : ""} · {run.status}</span>
        {run.packageId && <span className="font-mono text-muted">{run.packageId}</span>}
        <ProvenanceTag kind="ledger" detail="the Run's row in cockpit_jobs, matched to the kill because its [started, finished] covers the kill's moment; no Run records ComfyUI's pid" />
      </p>
      <p className="text-muted">
        Matched by time overlap: it started {machineWhen(run.startedAt, clock)}{started !== null ? ` (${machineDuration((killMs - started) / 1000)} before the kill)` : ""} and {run.endBasis === "finished" ? "finished" : "was last updated"} {machineWhen(run.endedAt, clock)}.
      </p>
      {run.jobClass === "gpu" && (
        <>
          <p>{admissionText(run, clock)}{submitted !== null ? ` The kill came ${machineDuration((killMs - submitted) / 1000)} after the submission.` : ""}</p>
          <p className="flex items-start gap-1.5">
            <span className="min-w-0 flex-1">
              {pre !== null
                ? <>MemAvailable just before submission: <strong className="font-mono">{mibText(pre)}</strong>. </>
                : <>MemAvailable at submission: <em>not recorded</em> (on this ledger Runs carry it from {machineWhen(view.ledger.firstTelemetryReadingAt, clock)}). </>}
              {run.telemetry?.minMemAvailableMb != null && <>Lowest a status poll saw while it ran: <strong className="font-mono">{mibText(run.telemetry.minMemAvailableMb)}</strong>{run.telemetry.minSwapFreeMb != null ? <>, SwapFree lowest <span className="font-mono">{mibText(run.telemetry.minSwapFreeMb)}</span></> : null} (polls every 1.5 s: a floor on how low it went). </>}
              {pre !== null && <span className="text-muted">This reading is taken after the guardian&apos;s check; the guardian&apos;s own reading is not recorded.</span>}
            </span>
            <ProvenanceTag kind="telemetry" detail="context_json.gpu on the Run's telemetry row (lib/comfy/host-memory-watch.ts writes it on the Spark)" />
          </p>
          <p className="flex items-start gap-1.5">
            <span className="min-w-0 flex-1">
              Floors for this load, as this build computes them for the Spark: load {floor ? <span className="font-mono">{floor.gib} GiB</span> : "not computable (engine not recorded)"}{floor ? ` (${floor.rule})` : ""}, host <span className="font-mono">{view.floors.hostGib} GiB</span> (waits, never refuses).
              {above !== null && <> The reading at submission was {above ? "above both" : "below one of them"}.</>}
            </span>
            <ProvenanceTag kind="code" detail={view.floors.note} />
          </p>
          <p className="flex items-start gap-1.5">
            <span className="min-w-0 flex-1">
              Memory mode: {run.memoryPolicy ? <><strong>{run.memoryPolicy.id}</strong> {run.memoryPolicy.source === "result" ? "(recorded by the guardian on the Run's result)" : "(this build's reading of the launch flags the Run's telemetry recorded)"}</> : "not recorded"}
              {run.launchFlags && <span className="block break-all font-mono text-3xs text-muted">{run.launchFlags}</span>}
            </span>
            <ProvenanceTag kind={run.memoryPolicy?.source === "result" ? "ledger" : "telemetry"} detail="ComfyUI's launch flags as recorded for this Run" />
          </p>
        </>
      )}
    </li>
  );
}

export function MachineAutopsy({ view, death, onOpenPool }: { view: MachineView; death: MachineDeathView; onOpenPool?: (windowId: string) => void }) {
  const clock = machineClock(view.offsetMinutes);
  const victim = death.victim;
  const summary = death.summary;
  const life = death.life === null ? null : view.lives.find((entry) => entry.index === death.life) ?? null;
  const killMs = Date.parse(death.at);
  const memwatch = death.memwatch;
  const reading = memwatch.lastReading;
  const peak = life?.consumed?.memoryPeakText ?? null;
  const absent: string[] = [
    "The kernel's memory report for this kill (its Mem-Info and per-task table) was not imported: the import keeps four OOM line kinds, so what else held memory at that instant is not in the record.",
    "The kernel's RSS counts pages in the victim's own page tables; memory the GPU driver holds in the unified pool outside them is not in it.",
  ];
  if (death.runs.length === 0) {
    absent.push(view.ledger.firstRunAt && killMs < Date.parse(view.ledger.firstRunAt)
      ? `No Run: the cockpit's Run ledger on this database begins ${machineWhen(view.ledger.firstRunAt, clock)}, after this kill.`
      : "No Run on the ledger covers the kill.");
  }
  if (death.flights.length === 0) absent.push(view.ledger.firstFlightAt ? `No Lab flight record covers it (the first begins ${machineWhen(view.ledger.firstFlightAt, clock)}).` : "No Lab flight record exists in this database.");
  if (death.planning.length === 0) absent.push("No planning pass covers it.");
  if (memwatch.points.length === 0) absent.push("No memwatch log covers the twelve minutes before it.");
  /* The Pool can lay these minutes out when a GPU Run covers the kill and a memory series was kept beside it (a memwatch log or a flight record). */
  const poolRun = memwatch.points.length > 0 || death.flights.length > 0 ? death.runs.find((run) => run.jobClass === "gpu") ?? null : null;

  return (
    <section aria-label={`Kill ${death.index}, opened`} className="space-y-2 rounded-lg border border-danger/40 bg-panel/60 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold text-fg">
          <span className="text-danger">Kill {death.index}</span> of {view.deaths.length}
          <span className="ml-2 font-mono text-xs font-normal text-fg/85">{machineWhen(death.at, clock)}.{death.stamp.slice(20, 26)}</span>
          <span className="ml-2 font-mono text-2xs font-normal text-muted">{clock.label.split(",")[0]} · {machineUtcTime(death.at)}</span>
        </h3>
        <span className="flex flex-wrap items-center gap-2">
          {poolRun && onOpenPool && (
            <button
              type="button"
              onClick={() => onOpenPool(`run:${poolRun.runId}`)}
              title={`The Pool: the unified memory by owner, second by second, over Run ${poolRun.runId.slice(0, 8)}'s span (the Run whose span covers the kill, by time)`}
              className="focusable rounded border border-line px-2 py-0.5 text-2xs font-semibold text-fg hover:border-line-strong"
            >
              Open these minutes in the pool
            </button>
          )}
          <ProvenanceTag kind="journal" detail={`the kernel's lines, kept by the journal import; the reader passed its own self-test (${view.selftest.checks.filter((check) => check.ok).length}/${view.selftest.checks.length})`} />
        </span>
      </div>
      <div className="grid gap-2 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-2">
          <Card title="The victim" tags={<ProvenanceTag kind="journal" detail="the kernel's 'Out of memory: Killed process' line" />}>
            <p className="text-xs text-fg">
              <span className="font-mono font-semibold">{victim?.comm ?? "?"}</span> pid <span className="font-mono">{victim?.pid ?? summary?.pid ?? "?"}</span>
              {" "}in <span className="font-mono">{death.unit ?? "a cgroup not in the record"}</span>
            </p>
            {view.selftest.ok ? (
              <>
                <RssBar death={death} />
                <dl className="space-y-0.5">
                  <Row label="resident (anon + file + shmem)" value={kibText(victim?.rssKb ?? null)} />
                  <Row label="anon-rss" value={kibText(victim?.anonRssKb ?? null)} />
                  <Row label="file-rss" value={kibText(victim?.fileRssKb ?? null)} />
                  <Row label="shmem-rss" value={kibText(victim?.shmemRssKb ?? null)} />
                  <Row label="total-vm (address space)" value={kibText(victim?.totalVmKb ?? null)} />
                  <Row label="page tables" value={kibText(victim?.pgtablesKb ?? null)} />
                  <Row label="oom_score_adj" value={victim?.oomScoreAdj ?? "not in the record"} />
                </dl>
              </>
            ) : (
              <p className="text-2xs font-semibold leading-snug text-danger">
                The kernel-record reader failed its own self-test, so its numbers are withheld here; the kernel&apos;s line itself is under &quot;The lines around it&quot;.
              </p>
            )}
            {reading && (
              <p className="text-2xs leading-snug text-muted">
                The memwatch sampler read this process&apos;s VmRSS as <span className="font-mono text-fg/85">{mibText(reading.comfyRssMb)}</span> at {machineTime(reading.tMs, clock)}, {machineDuration((killMs - reading.tMs) / 1000)} before the kill{reading.comfySwapMb !== null ? <>, with <span className="font-mono text-fg/85">{mibText(reading.comfySwapMb)}</span> swapped</> : null} (joined by pid: exact).
              </p>
            )}
          </Card>
          <Card title="What asked for memory" tags={<ProvenanceTag kind="journal" detail="the kernel's 'invoked oom-killer' line, paired by order: the last one before this kill's summary" />}>
            {death.invocation ? (
              <p className="text-2xs leading-snug text-fg/85">
                <span className="font-mono font-semibold text-fg">{death.invocation.invoker ?? "?"}</span> invoked the killer {death.invocationAt ? <>at {machineTime(Date.parse(death.invocationAt), clock)}</> : null}: an allocation of order <span className="font-mono">{death.invocation.order ?? "?"}</span>{" "}
                (gfp_mask <span className="font-mono">{death.invocation.gfpMask ?? "?"}</span>{death.invocation.gfpFlags ? <> <span className="break-all font-mono text-muted">{death.invocation.gfpFlags}</span></> : null}) that could not be met.
                {summary?.cpuset ? <> Its cpuset: <span className="font-mono">{summary.cpuset}</span>.</> : null} The task that asked is not necessarily the one the kernel chose to kill: the kill line names the victim.
              </p>
            ) : <p className="text-2xs italic text-muted">No &quot;invoked oom-killer&quot; line precedes this kill in the kept lines.</p>}
            <dl className="space-y-0.5">
              <Row label="constraint" value={summary?.constraint ?? "not in the record"} />
              <Row label="scope" value={summary?.scope ?? "not in the record"} />
            </dl>
          </Card>
          <Card title="After" tags={<><ProvenanceTag kind="journal" detail="the reaper's line, and systemd's lines for the life it ended" /></>}>
            <p className="text-2xs leading-snug text-fg/85">
              {death.reap
                ? death.reap.outcome === "reaped"
                  ? <>The reaper freed its memory {death.reapAt ? <>{machineDuration((Date.parse(death.reapAt) - killMs) / 1000)} later</> : null}: now anon <span className="font-mono">{kibText(death.reap.anonRssKb)}</span>, file <span className="font-mono">{kibText(death.reap.fileRssKb)}</span>, shmem <span className="font-mono">{kibText(death.reap.shmemRssKb)}</span>.</>
                  : <>The reaper was <strong>unable to reap</strong> it.</>
                : "No reaper line for this pid is in the record."}
            </p>
            {death.comfy && life ? (
              <p className="text-2xs leading-snug text-fg/85">
                It ended ComfyUI life {life.index + 1} (<strong>{life.label ?? "no label"}</strong>), started {machineWhen(life.startedAt, clock)}, {life.startedAt ? machineDuration((killMs - Date.parse(life.startedAt)) / 1000) : "?"} earlier.
                {" "}Matched by time: the kill falls inside that life, and systemd&apos;s exit line follows {death.exitAfterSeconds === null ? "(no exit line)" : `${death.exitAfterSeconds.toFixed(1)} s later`}.
                {" "}systemd: <span className="font-mono">{life.exit ? `code=${life.exit.code ?? "?"}, status=${life.exit.status ?? "?"}` : "no exit line"}</span>, result <span className="font-mono">&apos;{life.result ?? "none"}&apos;</span>
                {life.result && life.result !== "oom-kill" ? <> (the kernel&apos;s record says OOM kill; systemd&apos;s says {life.result}: both are kept as written)</> : null};
                {" "}{life.consumed?.cpuText ?? "?"} of CPU, memory peak <span className="font-mono">{peak ?? "not printed"}</span>, swap peak <span className="font-mono">{life.consumed?.swapPeakText ?? "not printed"}</span>.
                {" "}<span className="text-muted">systemd&apos;s peak is the unit cgroup&apos;s charged memory, a different accounting from the kernel&apos;s per-process RSS above; they are shown side by side, not reconciled.</span>
                {life.restartCounter !== null ? <> systemd scheduled a restart (counter {life.restartCounter}).</> : null}
              </p>
            ) : death.comfy ? <p className="text-2xs italic text-muted">No ComfyUI life in the record contains this moment.</p> : <p className="text-2xs leading-snug text-fg/85">Not a ComfyUI process: its cgroup is <span className="font-mono">{death.unit ?? "?"}</span>, whose lives the import does not keep.</p>}
          </Card>
        </div>
        <div className="min-w-0 space-y-2">
          <Card
            title="The minutes before"
            tags={<><ProvenanceTag kind="memwatch" detail={memwatch.sources.length > 0 ? `samples from ${memwatch.sources.join(", ")}` : "no memwatch log covers these minutes"} /><ProvenanceTag kind="ledger" detail="the Runs, matched by time overlap" /><ProvenanceTag kind="journal" detail="the kept lines as ticks" /></>}
          >
            <MachineAutopsyTimeline death={death} clock={clock} />
            <p className="text-2xs leading-snug text-muted">
              <span style={{ color: "var(--color-accent)" }}>MemAvailable</span>, the ComfyUI process&apos;s <span style={{ color: "var(--color-warm)" }}>VmRSS</span> and <span style={{ color: "var(--color-brand-violet)" }}>SwapFree</span> every 2 s.
              {memwatch.pidMatch === true && <> The sampler&apos;s ComfyUI pid is the kernel&apos;s victim pid ({victim?.pid ?? summary?.pid}): joined by pid, exact.</>}
              {memwatch.pidMatch === false && <> No sample&apos;s pid is the victim&apos;s ({victim?.pid ?? summary?.pid}); the RSS drawn dashed is another ComfyUI process.</>}
              {memwatch.pidMatch === null && <> No memwatch log covers these minutes: the imported logs cover {view.imports.filter((entry) => entry.kind === "memwatch").sort((a, b) => (a.firstAt ?? "").localeCompare(b.firstAt ?? "")).map((entry) => `${machineWhen(entry.firstAt, clock)}–${machineWhen(entry.lastAt, clock).slice(11)}`).join(", ") || "nothing"}.</>}
              {" "}A dot is a Run&apos;s MemAvailable just before its submission; a dashed level the lowest a poll saw while it ran (when is not recorded).
            </p>
          </Card>
          <Card title="Running then" tags={<ProvenanceTag kind="ledger" detail="rows whose spans cover the kill: by time overlap, never by pid" />}>
            {death.runs.length > 0 ? (
              <ul className="space-y-1.5">{death.runs.map((run) => <RunCard key={run.runId} run={run} death={death} view={view} clock={clock} />)}</ul>
            ) : <p className="text-2xs italic text-muted">{absent.find((line) => line.startsWith("No Run")) ?? "No Run on the ledger covers the kill."}</p>}
            {death.planning.length > 0 && (
              <ul className="space-y-0.5 text-2xs text-fg/85">
                {death.planning.map((pass) => <li key={pass.id}>Planning pass <span className="font-mono">{pass.id.slice(0, 8)}</span> ({pass.stage}, {pass.status}): queued {machineWhen(pass.createdAt, clock)}, last updated {machineWhen(pass.updatedAt, clock)} (matched by time).</li>)}
              </ul>
            )}
            {death.flights.length > 0 && (
              <ul className="space-y-0.5 text-2xs text-fg/85">
                {death.flights.map((flight) => <li key={flight.runId}>Lab flight record <span className="font-mono">{flight.runId.slice(0, 8)}</span>: {machineWhen(flight.startAt, clock)} to {machineWhen(flight.endAt, clock)} (matched by time).</li>)}
              </ul>
            )}
          </Card>
          <Card title="The lines around it" tags={<ProvenanceTag kind="journal" detail="every kept line within two minutes either side, as written" />}>
            <ol className="space-y-0.5 font-mono text-3xs leading-snug">
              {death.lines.map((line, index) => {
                const own = line.identifier === "kernel" && (line.pid === (victim?.pid ?? summary?.pid) || (line.kind === "oom-invoked" && line.at === death.invocationAt));
                return (
                  <li key={`${line.stamp}-${index}`} className={own ? "text-fg" : "text-muted"}>
                    <span className={line.identifier === "kernel" ? "text-danger" : ""}>{line.stamp.slice(11, 23)}</span> {line.identifier}: <span className="break-all">{line.message}</span>
                  </li>
                );
              })}
            </ol>
          </Card>
          <Card title="Not in the record" tags={<ProvenanceTag kind="code" detail="what this view looked for and did not find" />}>
            <ul className="list-disc space-y-0.5 pl-4 text-2xs leading-snug text-muted">
              {absent.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </Card>
        </div>
      </div>
    </section>
  );
}
