"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { confirmDialog } from "@/components/confirm";
import { Badge, Button, Field, Heading, Panel, PANEL_1, PANEL_2, PILL, Spinner, Textarea, TextInput, WELL } from "@/components/ui/primitives";
import { CANVAS_GLASS_CHIP, CanvasLibraryHeader, CanvasSearch } from "@/components/canvas/library-header";
import { Modal } from "@/components/ui/overlay";
import {
  type ItemRenderEntry,
  type ItemRenderStatus,
  chooseItemRenderAsImage,
  deleteItem,
  editItem,
  listItemRenders,
  newItem,
  pollItem,
  renderItem,
  uploadItemImage,
  viewUrl,
} from "@/lib/api-client";
import { DESIGN_ASSET_TYPES, resolveAssetType } from "@/lib/projects/design-board";
import { designSuggestions } from "@/lib/projects/design-suggestions";
import { useMediaRenderPoll } from "@/components/use-media-render-poll";
import { invalidateCastLibraries } from "@/components/cast/use-cast-libraries";
import { SuggestButton } from "@/components/brain-suggest";
import { itemRenderEvidence } from "@/lib/projects/item-render-evidence";
import {
  ITEM_REFERENCE_DEFAULT_HEIGHT,
  ITEM_REFERENCE_DEFAULT_WIDTH,
  ITEM_REFERENCE_MAX_DIMENSION,
  ITEM_REFERENCE_MAX_PIXELS,
  ITEM_REFERENCE_MAX_PROMPT_LENGTH,
  ITEM_REFERENCE_MAX_SEED,
  ITEM_REFERENCE_MIN_DIMENSION,
  ITEM_REFERENCE_RECIPE_ID,
  ITEM_REFERENCE_RECIPE_VERSION,
} from "@/lib/projects/item-reference-recipe";
import type { DesignAsset } from "@/lib/projects/types";
import { cn } from "@/lib/utils";

type ChipTone = "neutral" | "accent" | "warm" | "good" | "danger" | "muted";
type ItemRunProjection = NonNullable<ItemRenderStatus["run"]>;

/** Chip color per SUGGESTED type; custom types read neutral on purpose. */
const TYPE_TONES: Record<string, ChipTone> = {
  style: "accent",
  prop: "warm",
  "location-ref": "good",
  motif: "danger",
  wardrobe: "neutral",
};
function typeTone(type: string): ChipTone {
  return TYPE_TONES[resolveAssetType(type).id] ?? "muted";
}

function formatItemBindingValue(value: unknown): string {
  if (typeof value === "string") return value;
  const encoded = JSON.stringify(value);
  return encoded === undefined ? String(value) : encoded;
}

/**
 * The global item library — reusable props / wardrobe / style / motif cards.
 *
 * WHAT THIS NO LONGER DOES, corrected 2026-08-23. This described items as
 * "cast into any project", with style cards becoming "a project-wide prompt
 * contract when cast" and prop cards weaving "per shot". None of that is true
 * any more. #57 deleted the id-based attachment surface on 2026-08-19: the
 * Items tab is gone from the Caster, `shot.designAssetIds` has no writer, and
 * the `shot-assets` / `project-items` / `legacy-design-assets` blockers were
 * removed from the keyframe policy as STRUCTURALLY UNFIREABLE rather than
 * relaxed. A prop is prompt words now.
 *
 * So this is a reference shelf: a producer keeps the props and wardrobe their
 * videos reuse, and types them into a shot prompt. The store is real and the
 * cards persist; nothing about them reaches a render by id.
 *
 * The stored-value READERS survive on purpose (lib/projects/prompt.ts), so a
 * project that attached items before #57 still composes correctly. Do not
 * delete those while cleaning up here.
 *
 * Whether this tab survives at all is an open question on #57 — it is a
 * decision about the product, not a cleanup. Until it is answered, the copy at
 * least has to describe what actually happens.
 */
export function ItemLibrary({
  initial,
  kleinPlates = false,
  onCount,
}: {
  initial: DesignAsset[];
  /** This machine draws item references with FLUX.2 klein base under the Recipe's -klein twin (the DGX Spark). */
  kleinPlates?: boolean;
  /** Told how many items the library holds, as it adds and deletes (the Canvas tab's count). */
  onCount?: (count: number) => void;
}) {
  const [items, setItems] = useState<DesignAsset[]>(initial);
  useEffect(() => {
    onCount?.(items.length);
  }, [items.length, onCount]);
  const [runsByItemId, setRunsByItemId] = useState<Record<string, ItemRunProjection>>({});
  const [addOpen, setAddOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);

  const upsert = (it: DesignAsset) =>
    setItems((prev) => (prev.some((x) => x.id === it.id) ? prev.map((x) => (x.id === it.id ? it : x)) : [it, ...prev]));
  const drop = (id: string) => {
    setItems((prev) => prev.filter((x) => x.id !== id));
    setRunsByItemId((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  };
  const rememberProjection = (itemId: string, projection: ItemRenderStatus) => {
    if (projection.item) upsert(projection.item);
    const run = projection.run;
    if (!run) return;
    setRunsByItemId((prev) => {
      const current = prev[itemId];
      if (
        current?.id === run.id
        && current.updatedAt === run.updatedAt
        && current.status === run.status
        && current.error === run.error
      ) {
        return prev;
      }
      return { ...prev, [itemId]: run };
    });
  };

  const itemsRef = useRef(items);
  itemsRef.current = items;
  // A reload must retain the same declared settings shown when this Run settled.
  // Read only the projection here; an earlier response must not replace an item
  // the artist edited or uploaded while the receipt was loading.
  useEffect(() => {
    let alive = true;
    void Promise.allSettled(initial.filter((item) => item.lastRenderRunId).map(async (item) => {
      const projection = await pollItem(item.id);
      if (!alive || !projection.run) return;
      const current = itemsRef.current.find((entry) => entry.id === item.id);
      const run = projection.run;
      if (current?.lastRenderRunId !== run.id) return;
      setRunsByItemId((previous) => previous[item.id]?.updatedAt > run.updatedAt
        ? previous
        : { ...previous, [item.id]: run });
    }));
    return () => { alive = false; };
  }, [initial]);
  const { error: pollError, clearError } = useMediaRenderPoll<DesignAsset, DesignAsset>({
    inFlightKey: items.filter((a) => a.promptId).map((a) => a.id).join("|"),
    getInFlight: () => itemsRef.current.filter((a) => a.promptId),
    poll: async (a) => {
      const r = await pollItem(a.id);
      rememberProjection(a.id, r);
      return { phase: r.phase, error: r.error, entity: r.item ?? a };
    },
    onUpdate: upsert,
  });

  const needle = query.trim().toLowerCase();
  const shown = items.filter((item) => !needle
    || item.name.toLowerCase().includes(needle)
    || item.description.toLowerCase().includes(needle)
    || resolveAssetType(item.type).label.toLowerCase().includes(needle));
  const openItem = openId ? items.find((item) => item.id === openId) ?? null : null;

  return (
    <div className="space-y-5">
      <CanvasLibraryHeader
        id="canvas-items-heading"
        title="Items"
        count={items.length}
        blurb="Props, wardrobe, style and motif cards, each with every render it has had. A shelf to name them from in a shot's words."
      >
          <CanvasSearch>
            <TextInput
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search items"
              aria-label="Search items"
              className="h-9 pl-9 text-sm"
            />
          </CanvasSearch>
          <Button variant="primary" onClick={() => setAddOpen(true)}>
            + Add item
          </Button>
      </CanvasLibraryHeader>

      {addOpen && (
        <Modal open onClose={() => setAddOpen(false)} className="max-w-3xl!" labelledBy="item-create-title">
          <div className="flex items-start justify-between gap-3 px-5 pt-4">
            <Heading id="item-create-title" as="h2">New item</Heading>
            <button type="button" onClick={() => setAddOpen(false)} className="focusable rounded px-2 py-1 text-muted hover:text-fg" aria-label="Close">✕</button>
          </div>
          <AddItemForm
            onCreated={(it) => {
              upsert(it);
              setAddOpen(false);
              /* Straight into its studio, where rendering is one click away. */
              setOpenId(it.id);
            }}
          />
        </Modal>
      )}

      {pollError && (
        <div className="flex items-center gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">
          <span className="flex-1">{pollError}</span>
          <button type="button" onClick={clearError} className="hover:text-fg">✕</button>
        </div>
      )}

      {items.length === 0 ? (
        <Panel tone="dashed" className="flex flex-col items-center gap-2 px-6 py-12 text-center">
          <span aria-hidden className="text-4xl opacity-60">🎨</span>
          <p className="max-w-xl text-sm leading-relaxed text-muted">
            No items yet. Pin the props, wardrobe, and style cards your videos reuse,
            then describe them in a shot&rsquo;s prompt. Items are a reference shelf: since a
            prop became prompt words, nothing here attaches to a shot by itself.
          </p>
        </Panel>
      ) : shown.length === 0 ? (
        <Panel tone="dashed" className="p-8 text-center text-sm text-muted">No item matches “{query}”.</Panel>
      ) : (
        <div className="zb-home-rise grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6">
          {shown.map((a) => (
            <ItemTile key={a.id} item={a} onOpen={() => setOpenId(a.id)} />
          ))}
        </div>
      )}

      {openItem && (
        <ItemStudio
          key={openItem.id}
          item={openItem}
          kleinPlates={kleinPlates}
          projectedRun={runsByItemId[openItem.id] ?? null}
          onProjection={(projection) => rememberProjection(openItem.id, projection)}
          onUpdated={upsert}
          onDeleted={(id) => {
            drop(id);
            setOpenId(null);
          }}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}

/** Type chips (suggested types) + a free-text "custom…" input. */
function TypePicker({ value, onChange }: { value: string; onChange: (type: string) => void }) {
  const suggested = DESIGN_ASSET_TYPES.some((t) => t.id === value);
  const [customOpen, setCustomOpen] = useState(!suggested && !!value);
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap gap-1">
        {DESIGN_ASSET_TYPES.map((t) => (
          <Button
            key={t.id}
            variant="chip"
            size="xs"
            selected={value === t.id && !customOpen}
            onClick={() => {
              setCustomOpen(false);
              onChange(t.id);
            }}
          >
            {t.emoji} {t.label}
          </Button>
        ))}
        <Button
          variant="chip"
          size="xs"
          selected={customOpen}
          onClick={() => {
            setCustomOpen(true);
            if (suggested) onChange("");
          }}
        >
          🧩 custom…
        </Button>
      </div>
      {customOpen && (
        <TextInput
          value={suggested ? "" : value}
          onChange={(e) => onChange(e.target.value)}
          placeholder="texture, vehicle, typography… anything you'll need next"
          className="h-8 text-xs"
          maxLength={40}
        />
      )}
    </div>
  );
}

function AddItemForm({ onCreated }: { onCreated: (item: DesignAsset) => void }) {
  // "prop" is only the catalog default. The item-reference@1 preview recipe is
  // type-blind: it submits the stored description without choosing a layout.
  const [type, setType] = useState("prop");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Ideas tray: derived (pure + seeded); no project palette to tune against in
  // the global library, so it runs off type + defaults. 🎲 reshuffles.
  const [ideaSeed, setIdeaSeed] = useState(1);
  const ideas = designSuggestions(type, {}, ideaSeed, 5);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onCreated(await newItem({ type, name, description }));
      invalidateCastLibraries(); // surface the new item in mounted cast pickers
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add item.");
      setBusy(false);
      return;
    }
    setBusy(false);
  }

  return (
    <Panel className="p-4">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Type" hint="Pick a suggested type or invent your own.">
          <TypePicker value={type} onChange={setType} />
        </Field>
        <div className="grid gap-3 sm:grid-cols-[minmax(160px,240px)_1fr]">
          <Field label="Name">
            <TextInput value={name} onChange={(e) => setName(e.target.value)} placeholder="Cracked gold telephone" />
          </Field>
          <Field label="Description" hint="Feeds the exact preview recipe + downstream shot prompts.">
            <TextInput
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="vintage rotary telephone in cracked gold leaf, worn brass dial"
            />
          </Field>
        </div>

        {/* Local brain: field-aware item description drafting. */}
        <div className="flex flex-wrap items-start gap-2">
          <SuggestButton
            kind="item-description"
            getContext={() => ({ name, type, current: description })}
            onApply={(r) => {
              if (r.description) setDescription(r.description);
              if (!name && r.name) setName(r.name);
            }}
          />
        </div>
        <div>
          <div className="mb-1.5 flex items-center gap-2">
            <span className="text-2xs uppercase tracking-wider text-muted">
              ✨ Ideas · {resolveAssetType(type).label.toLowerCase()}
            </span>
            <button
              type="button"
              onClick={() => setIdeaSeed((v) => v + 1)}
              className={cn(PILL, "focusable px-2 py-0.5 text-2xs text-muted hover:border-accent hover:text-fg")}
              title="Shuffle a fresh tray of ideas"
            >
              🎲 more
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ideas.map((idea) => (
              <button
                key={idea.name}
                type="button"
                title={idea.description}
                onClick={() => {
                  setName(idea.name);
                  setDescription(idea.description);
                }}
                className={cn(PILL, "focusable px-2.5 py-1 text-meta text-muted transition-colors hover:border-accent hover:text-fg")}
              >
                {idea.name}
              </button>
            ))}
          </div>
        </div>
        {error && (
          <p className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-danger">{error}</p>
        )}
        <div className="flex justify-end border-t border-line pt-3">
          <Button variant="primary" size="sm" type="submit" disabled={busy || !type.trim() || !name.trim()}>
            {busy ? <Spinner /> : "＋"} Add item
          </Button>
        </div>
      </form>
    </Panel>
  );
}

function ItemEvidence({
  item,
  projectedRun,
}: {
  item: DesignAsset;
  projectedRun: ItemRunProjection | null;
}) {
  const evidence = itemRenderEvidence(item, projectedRun);
  const exactRun = projectedRun?.id === evidence.lastRunId ? projectedRun : null;
  const provenanceTone = evidence.provenance === "generated"
    ? "border-good/40 bg-good/10 text-good"
    : evidence.provenance === "uploaded-or-legacy"
      ? "border-warm/40 bg-warm/10 text-warm"
      : "border-line bg-panel-2 text-muted";

  return (
    <div className={cn(PANEL_2, "space-y-1.5 px-2.5 py-2 text-2xs")}>
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="uppercase tracking-wider text-muted">Image provenance</span>
        <span className={`rounded border px-1.5 py-0.5 font-medium ${provenanceTone}`}>
          {evidence.provenanceLabel}
        </span>
      </div>
      {evidence.imageRunId && evidence.imageRunId !== evidence.lastRunId && (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 text-muted">
          <span>Image Run</span>
          <code className="break-all text-right text-fg" title={evidence.imageRunId}>
            {evidence.imageRunId}
          </code>
        </div>
      )}
      {evidence.lastRunId && evidence.receiptPath && (
        <div className="space-y-1 border-t border-line/70 pt-1.5">
          <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2 text-muted">
            <span>Last Run</span>
            <code className="break-all text-right text-fg" title={evidence.lastRunId}>
              {evidence.lastRunId}
            </code>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-muted">
              {exactRun?.recipeId && exactRun.recipeVersion
                ? `${exactRun.recipeId}@${exactRun.recipeVersion} · ${exactRun.status}`
                : "Receipted Workflow Package Run"}
            </span>
            <Link
              href={evidence.receiptPath}
              prefetch={false}
              className="focusable font-medium text-accent hover:underline"
            >
              Open receipt ↗
            </Link>
          </div>
          {exactRun && (
            <details className={cn(WELL, "px-2 py-1.5")}>
              <summary className="focusable cursor-pointer font-medium text-muted">
                Last Run declared settings · {exactRun.bindings.length}
              </summary>
              <div className="mt-1.5 space-y-1.5">
                {exactRun.bindings.map((binding) => (
                  <div key={binding.slotId} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-2">
                    <code className="text-accent">{binding.slotId}</code>
                    <pre className="whitespace-pre-wrap break-all text-right font-mono text-2xs text-fg">
                      {formatItemBindingValue(binding.value)}
                    </pre>
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      )}
    </div>
  );
}

/** One item in the grid: its picture, its type, its name, and a failed render said out loud. */
function ItemTile({ item, onOpen }: { item: DesignAsset; onOpen: () => void }) {
  const info = resolveAssetType(item.type);
  return (
    <button
      type="button"
      data-item-tile={item.id}
      onClick={onOpen}
      aria-label={`Open ${item.name}`}
      className={cn(PANEL_1, "focusable group/card flex flex-col overflow-hidden text-left transition duration-300 hover:-translate-y-1 hover:border-accent/50 hover:shadow-[0_30px_60px_-36px_var(--color-accent)] motion-reduce:hover:translate-y-0")}
    >
      <div className="relative aspect-square overflow-hidden bg-bg">
        {item.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={viewUrl(item.image, { width: 480 })} alt={item.name} className="h-full w-full object-cover transition-transform duration-700 group-hover/card:scale-[1.05]" />
        ) : (
          <div className="grid h-full place-items-center bg-[radial-gradient(ellipse_at_50%_35%,var(--color-panel-2),var(--color-bg)_75%)]">
            {item.promptId ? (
              <span className="flex items-center gap-1 text-xs text-accent"><Spinner /> rendering…</span>
            ) : (
              <span className="text-5xl opacity-40">{info.emoji}</span>
            )}
          </div>
        )}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-linear-to-t from-bg/80 to-transparent" />
        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
          <span className={CANVAS_GLASS_CHIP}>{info.emoji} {info.label}</span>
          {item.promptId && item.image && <span className={cn(CANVAS_GLASS_CHIP, "text-accent")}><Spinner /> rendering</span>}
          {item.renderError && <span className={cn(CANVAS_GLASS_CHIP, "text-danger")}><span aria-hidden className="size-1.5 rounded-full bg-danger" /> last render failed</span>}
        </div>
      </div>
      <div className="flex-1 space-y-1 px-3 py-2.5">
        <div className="truncate text-sm font-semibold text-fg" title={item.name}>{item.name}</div>
        <p className="line-clamp-2 text-meta leading-snug text-muted">{item.description || "No description yet."}</p>
      </div>
    </button>
  );
}

/**
 * ONE ITEM, OPEN (2026-09-29, the owner: "items should also have multiple
 * renders"). The location studio's dialog, for items: the picture large, every
 * render the item has had beneath it, the exact Recipe settings beside it
 * (prompt, seed, size: the item-reference Recipe declares all four, and the
 * card used to send none), the receipt evidence, upload, edit and delete.
 * Render preview is the one control that admits a Run; Use this render only
 * moves the image between renders that already exist.
 */
function ItemStudio({
  item,
  kleinPlates,
  projectedRun,
  onProjection,
  onUpdated,
  onDeleted,
  onClose,
}: {
  item: DesignAsset;
  kleinPlates: boolean;
  projectedRun: ItemRunProjection | null;
  onProjection: (projection: ItemRenderStatus) => void;
  onUpdated: (item: DesignAsset) => void;
  onDeleted: (id: string) => void;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState<null | "render" | "upload" | "save" | "delete" | "use">(null);
  const [editing, setEditing] = useState(false);
  const [type, setType] = useState(item.type);
  const [name, setName] = useState(item.name);
  const [desc, setDesc] = useState(item.description);
  const [prompt, setPrompt] = useState(item.description);
  /* null lets the server pick, so Render preview again draws a new image. */
  const [seed, setSeed] = useState<number | null>(null);
  const [width, setWidth] = useState(ITEM_REFERENCE_DEFAULT_WIDTH);
  const [height, setHeight] = useState(ITEM_REFERENCE_DEFAULT_HEIGHT);
  const [renders, setRenders] = useState<ItemRenderEntry[] | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const rendering = !!item.promptId;
  const info = resolveAssetType(item.type);

  const dimensionsValid = Number.isSafeInteger(width)
    && Number.isSafeInteger(height)
    && width >= ITEM_REFERENCE_MIN_DIMENSION
    && height >= ITEM_REFERENCE_MIN_DIMENSION
    && width <= ITEM_REFERENCE_MAX_DIMENSION
    && height <= ITEM_REFERENCE_MAX_DIMENSION
    && width % 32 === 0
    && height % 32 === 0
    && width * height <= ITEM_REFERENCE_MAX_PIXELS;
  const seedValid = seed === null || (Number.isSafeInteger(seed) && seed >= 0 && seed <= ITEM_REFERENCE_MAX_SEED);
  const promptValid = prompt.trim().length > 0 && prompt.length <= ITEM_REFERENCE_MAX_PROMPT_LENGTH;
  const settingsValid = promptValid && seedValid && dimensionsValid;

  /* The gallery is re-read whenever the image or the newest Run moves, so a finished render appears in it. */
  useEffect(() => {
    let live = true;
    listItemRenders(item.id)
      .then((entries) => { if (live) setRenders(entries); })
      .catch(() => { if (live) setRenders([]); });
    return () => { live = false; };
  }, [item.id, item.imageRunId, item.lastRenderRunId, item.updatedAt]);

  const selected = renders?.find((entry) => entry.runId === selectedRunId) ?? null;
  const previewSrc = selected ? viewUrl(selected.ref) : item.image ? viewUrl(item.image) : null;

  async function render() {
    setBusy("render");
    setError(null);
    setSelectedRunId(null);
    try {
      onProjection(await renderItem(item.id, {
        prompt,
        ...(seed === null ? {} : { seed }),
        width,
        height,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to start render.");
    } finally {
      setBusy(null);
    }
  }
  async function useRender(entry: ItemRenderEntry) {
    setBusy("use");
    setError(null);
    try {
      onUpdated(await chooseItemRenderAsImage(item.id, entry.runId));
      setSelectedRunId(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not use that render.");
    } finally {
      setBusy(null);
    }
  }
  async function upload(file: File) {
    setBusy("upload");
    setError(null);
    try {
      onUpdated(await uploadItemImage(item.id, file));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to upload image.");
    } finally {
      setBusy(null);
    }
  }
  async function save() {
    setBusy("save");
    setError(null);
    try {
      const saved = await editItem(item.id, { type, name, description: desc });
      onUpdated(saved);
      setPrompt(saved.description);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to save.");
    } finally {
      setBusy(null);
    }
  }
  async function del() {
    if (!(await confirmDialog({ title: `Delete "${item.name}" from the library?`, danger: true }))) return;
    setBusy("delete");
    try {
      await deleteItem(item.id);
      onDeleted(item.id);
      invalidateCastLibraries(); // drop the deleted item from mounted cast pickers
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to delete.");
      setBusy(null);
    }
  }

  return (
    <Modal open onClose={() => { if (!busy) onClose(); }} className="max-w-7xl!" labelledBy="item-studio-title">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <div className="min-w-0">
          <Badge tone={typeTone(item.type)}>{info.emoji} {info.label}</Badge>
          <Heading id="item-studio-title" as="h2" className="mt-1 truncate" title={item.name}>{item.name}</Heading>
        </div>
        <button type="button" onClick={onClose} disabled={!!busy} className="focusable rounded px-2 py-1 text-muted hover:text-fg" aria-label="Close">✕</button>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0 space-y-3">
          <div className="relative h-[min(58vh,620px)] min-h-64 overflow-hidden rounded-lg border border-line bg-black/40">
            {previewSrc ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img data-zoom src={previewSrc} alt={item.name} className="h-full w-full object-contain" />
            ) : (
              <div className="grid h-full place-items-center">
                {rendering ? (
                  <span className="flex items-center gap-1 text-xs text-accent"><Spinner /> rendering…</span>
                ) : (
                  <span className="text-6xl opacity-40">{info.emoji}</span>
                )}
              </div>
            )}
            <div className="absolute left-2 top-2 flex items-center gap-1.5">
              <Badge tone={selected && !selected.current ? "neutral" : "good"}>{selected && !selected.current ? "An earlier render" : "Current image"}</Badge>
              {rendering && <Badge tone="accent"><Spinner /> receipted Run</Badge>}
            </div>
            {selected && !selected.current && (
              <div className="absolute inset-x-2 bottom-2 flex flex-wrap items-center gap-2 rounded-md bg-black/70 px-2 py-1.5 text-2xs text-muted">
                <span className="min-w-0 flex-1 truncate" title={selected.prompt ?? ""}>
                  seed {selected.seed ?? "?"} · {selected.width ?? "?"}×{selected.height ?? "?"}
                  {selected.sameWords ? "" : " · drawn from earlier words"}
                </span>
                <Button size="sm" variant="ghost" onClick={() => setSelectedRunId(null)} disabled={!!busy}>Back to current</Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => void useRender(selected)}
                  disabled={!!busy || rendering || !selected.sameWords}
                  title={selected.sameWords ? undefined : "Drawn from earlier words: put those words back, or render again from these."}
                >
                  {busy === "use" ? <Spinner /> : null} Use this render
                </Button>
              </div>
            )}
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-2 text-2xs uppercase tracking-wider text-muted">
              <span>Renders</span>
              {renders && <span className="normal-case tracking-normal">· {renders.length}</span>}
            </div>
            {renders === null ? (
              <Spinner />
            ) : renders.length === 0 ? (
              <p className="text-2xs text-muted">No renders yet. Render a preview on the right.</p>
            ) : (
              <div className="flex gap-2 overflow-x-auto pb-1">
                {renders.map((entry) => (
                  <button
                    key={entry.runId}
                    type="button"
                    data-item-render={entry.runId}
                    onClick={() => setSelectedRunId(entry.current ? null : entry.runId)}
                    aria-label={entry.current ? "The current image" : `An earlier render, seed ${entry.seed ?? "unknown"}`}
                    className={cn(
                      "focusable relative h-24 w-24 shrink-0 overflow-hidden rounded border bg-black/40",
                      entry.current ? "border-good" : entry.runId === selectedRunId ? "border-accent" : "border-line hover:border-accent/60",
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={viewUrl(entry.ref, { width: 320 })} alt="" className="h-full w-full object-cover" />
                    {entry.current && <span className="absolute bottom-0.5 left-0.5 rounded bg-black/70 px-1 text-3xs text-good">current</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="min-w-0 space-y-3">
          {editing ? (
            <div className="space-y-2">
              <TypePicker value={type} onChange={setType} />
              <label className="text-2xs uppercase tracking-wider text-muted">Name</label>
              <TextInput value={name} onChange={(e) => setName(e.target.value)} className="h-8 text-sm" />
              <label className="text-2xs uppercase tracking-wider text-muted">Description</label>
              <Textarea rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} className="text-xs" />
              <div className="flex gap-2">
                <Button size="sm" variant="primary" onClick={save} disabled={busy === "save" || !type.trim() || !name.trim()}>
                  {busy === "save" ? <Spinner /> : "Save"}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
                <span className="ml-auto self-center text-2xs text-muted">Save, then render again to apply</span>
              </div>
            </div>
          ) : (
            <p className="text-meta leading-snug text-muted">
              {item.description || "No description yet. Add one to render a preview."}
            </p>
          )}

          <div className="space-y-2 rounded-lg border border-accent/25 bg-accent/5 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-meta font-semibold uppercase tracking-wider text-accent">Render</span>
              <Badge tone="accent">{ITEM_REFERENCE_RECIPE_ID}{kleinPlates ? "-klein" : ""}@{ITEM_REFERENCE_RECIPE_VERSION}</Badge>
              {kleinPlates && <span className="text-2xs text-muted">drawn by FLUX.2 klein base on this machine</span>}
            </div>
            <Field
              label="Exact final prompt"
              hint={`Submitted byte-for-byte to the declared prompt slot · ${prompt.length}/${ITEM_REFERENCE_MAX_PROMPT_LENGTH}`}
            >
              <Textarea rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} className="text-xs" />
            </Field>
            <details className={cn(WELL, "px-2 py-1.5")}>
              <summary className="focusable cursor-pointer text-2xs font-medium text-muted">
                Seed and size · {seed ?? "random"} · {width}×{height}
              </summary>
              <div className="mt-2 grid grid-cols-3 gap-2">
                <Field label="Seed" hint="Blank picks a new one each render. Type a number to reproduce an image.">
                  <TextInput
                    type="number"
                    min={0}
                    max={ITEM_REFERENCE_MAX_SEED}
                    step={1}
                    value={seed ?? ""}
                    placeholder="random"
                    onChange={(event) => {
                      const raw = event.target.value.trim();
                      setSeed(raw === "" ? null : Number(raw));
                    }}
                    className="h-8 text-xs"
                  />
                </Field>
                <Field label="Width">
                  <TextInput type="number" min={ITEM_REFERENCE_MIN_DIMENSION} max={ITEM_REFERENCE_MAX_DIMENSION} step={32} value={width} onChange={(e) => setWidth(Number(e.target.value))} className="h-8 text-xs" />
                </Field>
                <Field label="Height">
                  <TextInput type="number" min={ITEM_REFERENCE_MIN_DIMENSION} max={ITEM_REFERENCE_MAX_DIMENSION} step={32} value={height} onChange={(e) => setHeight(Number(e.target.value))} className="h-8 text-xs" />
                </Field>
              </div>
            </details>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="ghost" onClick={() => setPrompt(item.description)} disabled={!!busy || rendering}>
                Reset to the description
              </Button>
              <Button
                size="sm"
                variant="primary"
                className="ml-auto"
                onClick={render}
                disabled={!!busy || rendering || !settingsValid}
              >
                {busy === "render" ? <Spinner /> : item.image ? "↻ Render preview again" : "✨ Render preview"}
              </Button>
            </div>
            {!settingsValid && (
              <p className="text-2xs text-danger">
                Prompt, seed, and dimensions must satisfy the visible Recipe limits; dimensions are multiples of 32 and at most {ITEM_REFERENCE_MAX_PIXELS.toLocaleString()} pixels.
              </p>
            )}
          </div>

          <ItemEvidence item={item} projectedRun={projectedRun} />

          <div className="flex flex-wrap gap-1.5 border-t border-line pt-3">
            <Button size="sm" variant="subtle" onClick={() => fileRef.current?.click()} disabled={!!busy || rendering}>
              {busy === "upload" ? <Spinner /> : "↑ Upload an image"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setType(item.type);
                setName(item.name);
                setDesc(item.description);
                setEditing(true);
              }}
              disabled={!!busy}
            >
              Edit record
            </Button>
            <Button size="sm" variant="ghost" className="ml-auto text-danger" onClick={del} disabled={!!busy || rendering}>
              Delete
            </Button>
          </div>
          {(error || item.renderError) && (
            <p className="rounded-md border border-danger/40 bg-danger/10 px-2 py-1 text-meta text-danger">{error || item.renderError}</p>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) upload(f);
              e.target.value = "";
            }}
          />
        </div>
      </div>
    </Modal>
  );
}
