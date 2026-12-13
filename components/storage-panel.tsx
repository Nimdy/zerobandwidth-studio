"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Badge, Button, Panel, PANEL_2, PanelTitle, Spinner } from "@/components/ui/primitives";
import { Icon } from "@/components/ui/icon";
import { DeleteProjectModal } from "@/components/project-dashboard";
import { ApiError, deleteProject, getStorage, type StorageInfo } from "@/lib/api-client";
import { cn, formatBytes } from "@/lib/utils";

export function StoragePanel() {
  const router = useRouter();
  const [info, setInfo] = useState<StorageInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState<{
    id: string;
    name: string;
    bytes: number;
  } | null>(null);

  const load = useCallback(async () => {
    try {
      setInfo(await getStorage());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read storage.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function purge(id: string) {
    setBusyId(id);
    setError(null);
    try {
      await deleteProject(id);
      await load();
      router.refresh(); // update the project grid (server-rendered)
    } catch (e) {
      if (e instanceof ApiError && (e.details.activeJobs?.length ?? 0) > 0) {
        const jobs = e.details.activeJobs!;
        const summary = jobs.slice(0, 3).map((job) => `${job.kind} ${job.status}`).join(", ");
        const more = jobs.length > 3 ? `, +${jobs.length - 3} more` : "";
        setError(`${e.message} Blocking job${jobs.length === 1 ? "" : "s"}: ${summary}${more}. Clear/cancel queued work, then delete again.`);
      } else {
        setError(e instanceof Error ? e.message : "Delete failed.");
      }
    } finally {
      setBusyId(null);
    }
  }

  const disk = info?.disk ?? null;
  const usedPct = disk && disk.totalBytes ? (disk.usedBytes / disk.totalBytes) * 100 : 0;
  const low = disk ? disk.freeBytes < 20 * 1024 ** 3 : false; // < 20GB free

  return (
    <Panel as="section" aria-label="Storage" className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-3">
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-full bg-accent/10 text-accent ring-1 ring-inset ring-accent/30">
            <Icon name="box" size={15} />
          </span>
          <div className="min-w-0">
            <PanelTitle as="h2">Storage</PanelTitle>
            <p className="text-meta text-muted">Every render lives on this machine. Nothing is uploaded.</p>
          </div>
          {loading && <Spinner />}
        </div>
        {disk && (
          <span className={`font-mono text-xs tabular-nums ${low ? "text-danger" : "text-muted"}`}>
            <span className={low ? "text-danger" : "text-fg"}>{formatBytes(disk.freeBytes)}</span> free of {formatBytes(disk.totalBytes)}
            {low && " · low space"}
          </span>
        )}
      </div>

      {/* Disk usage bar (whole volume) with the project footprint highlighted. */}
      {disk && (
        <div className="mt-4">
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-line/60">
            <div
              className={low ? "bg-danger" : "rounded-full bg-linear-to-r from-accent via-brand-violet to-brand-magenta"}
              style={{ width: `${Math.min(100, usedPct)}%` }}
              title={`Used ${formatBytes(disk.usedBytes)}`}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-meta text-muted">
            <span>
              This app’s projects use{" "}
              <span className="text-fg">{formatBytes(info?.projectBytes ?? 0)}</span>
            </span>
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="focusable font-semibold text-accent hover:underline"
            >
              {open ? "Hide breakdown" : "Manage space"}
            </button>
          </div>
        </div>
      )}

      {error && (
        <p className="mt-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          {error}
        </p>
      )}

      {open && info && (
        <div className="mt-3 space-y-1.5">
          {info.projects.length === 0 && (
            <p className="text-xs text-muted">No projects on disk yet.</p>
          )}
          {info.projects.map((p) => (
            <div
              key={p.id}
              className={cn(PANEL_2, "flex items-center gap-3 px-3 py-2")}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium">{p.name}</p>
                <p className="text-2xs text-muted">
                  {p.shots} shots · {p.files} files
                </p>
              </div>
              <Badge tone={p.bytes > 2 * 1024 ** 3 ? "warm" : "neutral"}>
                {formatBytes(p.bytes)}
              </Badge>
              <Button
                variant="danger"
                size="sm"
                onClick={() => setDeleting({ id: p.id, name: p.name, bytes: p.bytes })}
                disabled={busyId === p.id}
              >
                {busyId === p.id ? <Spinner /> : "Delete"}
              </Button>
            </div>
          ))}
        </div>
      )}

      {deleting && (
        <DeleteProjectModal
          name={deleting.name}
          detail={`Reclaims ${formatBytes(deleting.bytes)}.`}
          onConfirm={() => {
            const { id } = deleting;
            setDeleting(null);
            void purge(id);
          }}
          onCancel={() => setDeleting(null)}
        />
      )}
    </Panel>
  );
}
