"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button, PANEL_2, SectionLabel, Spinner } from "@/components/ui/primitives";
import { fetchProjectBible, readProjectBibleSection } from "@/lib/api-client";
import type { ProjectBibleSectionView, ProjectBibleView } from "@/lib/projects/project-bible";
import type { Project } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

/**
 * WHAT THE DIRECTOR READ (#166). The manifest's sections, each marked read or
 * not, with the index the brain wrote for it in the artist's own words. "Read
 * the manifest" reads one section per request on the local brain, in order,
 * until every section is read or one fails; a failure stops the loop and says
 * which section and why, and nothing unread is shown as read.
 */
export function ProjectBibleRead({ project }: { project: Project }) {
  const [view, setView] = useState<ProjectBibleView | null>(null);
  const [reading, setReading] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  const source = project.treatment ?? project.brief ?? "";

  const load = useCallback(async () => {
    try {
      setView(await fetchProjectBible(project.id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load what the Director read.");
    }
  }, [project.id]);

  useEffect(() => { void load(); }, [load, source]);

  async function readAll() {
    stop.current = false;
    setError(null);
    try {
      let current = view;
      while (!stop.current) {
        const next = current?.sections.find((section) => !section.read);
        if (current && !next) break;
        setReading(next?.index ?? 1);
        const result = await readProjectBibleSection(project.id, next?.index);
        current = result.bible;
        setView(result.bible);
        if (result.readSection === null) break;
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "The Director could not read that section.");
      await load();
    } finally {
      setReading(null);
    }
  }

  if (!view || view.total === 0) return null;
  return (
    <div className={cn(PANEL_2, "space-y-2 px-3 py-2")}>
      <div className="flex items-center gap-2">
        <SectionLabel as="h3">What the Director read</SectionLabel>
        <span className={`text-meta tabular-nums ${view.complete ? "text-good" : "text-warm"}`}>
          {view.read} of {view.total} sections
        </span>
        {reading !== null ? (
          <Button variant="ghost" size="sm" className="ml-auto" onClick={() => { stop.current = true; }}>
            <Spinner /> Reading section {reading} · Stop after it
          </Button>
        ) : !view.complete ? (
          <Button variant="primary" size="sm" className="ml-auto" onClick={() => void readAll()}>
            {view.read === 0 ? "Read the manifest" : "Read the rest"}
          </Button>
        ) : null}
      </div>
      {!view.complete && (
        <p className="text-meta leading-relaxed text-muted">
          The Director reads every section on the local brain, one at a time, and indexes it in your words. A section it has not read is
          marked here; nothing is skipped.
        </p>
      )}
      {error && <p role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>}
      <ol className="space-y-1">
        {view.sections.map((section) => <BibleSection key={section.sha256} section={section} />)}
      </ol>
    </div>
  );
}

function BibleSection({ section }: { section: ProjectBibleSectionView }) {
  const entry = section.entry;
  const d = entry?.digest;
  const items = d ? d.characters.length + d.places.length + d.rules.length + d.look.length + d.timing.length + d.music.length : 0;
  return (
    <li className="text-xs">
      <details>
        <summary className="cursor-pointer">
          <span className={section.read ? "text-good" : "text-muted"}>{section.read ? "✓" : "○"}</span>{" "}
          <span className="text-fg">§{section.index} {section.path.join(" › ")}</span>{" "}
          <span className="text-muted">
            · {section.chars.toLocaleString("en-US")} characters
            {section.tableRows > 0 ? ` · ${section.tableRows} table rows kept verbatim` : ""}
            {section.read ? ` · ${items} items` : " · not read yet"}
          </span>
        </summary>
        {d && (
          <div className="mt-1 space-y-1 border-l border-line pl-3 text-meta leading-relaxed">
            {d.summary && <p className="text-fg">{d.summary}</p>}
            {d.characters.map((c, i) => <p key={`c${i}`}><b>{c.name}</b>{c.form ? ` (${c.form})` : ""}: “{c.quote}”</p>)}
            {d.places.map((p, i) => <p key={`p${i}`}><b>Place {p.name}</b>: “{p.quote}”</p>)}
            {d.rules.map((r, i) => <p key={`r${i}`}><b>Rule</b>: “{r.quote}”</p>)}
            {d.look.map((l, i) => <p key={`l${i}`}><b>Look</b>: “{l.quote}”</p>)}
            {d.timing.map((t, i) => <p key={`t${i}`}><b>{t.label}</b>{t.time ? ` at ${t.time}` : ""}: “{t.quote}”</p>)}
            {d.music.map((m, i) => <p key={`m${i}`}><b>Music</b>: “{m.quote}”</p>)}
            {entry!.dropped.length > 0 && (
              <p className="text-muted">Left out of the index: {entry!.dropped.map((drop) => `${drop.what} (${drop.reason})`).join("; ")}.</p>
            )}
          </div>
        )}
      </details>
    </li>
  );
}
