import { NextResponse, type NextRequest } from "next/server";
import { BrainError, brainChat } from "@/lib/brain/client";
import { extractJson, storyboardDraftMessages } from "@/lib/brain/prompts";
import { getProject } from "@/lib/projects/store";
import { logActivity } from "@/lib/projects/activity";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ projectId: string }> };

const fmt = (sec: number) => {
  const s = Math.round(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

interface DraftJson {
  concept?: string;
  visualStyle?: string;
  motifs?: string[];
  colorArc?: { phase?: string; text?: string }[];
  scenes?: { title?: string; camera?: string; mood?: string; prompt?: string }[];
}

/**
 * Brain-drafted storyboard from body `{ concept }`: the server fixes the scene
 * grid (the project's target length sliced into beats, with an
 * open–build–peak–resolve energy arc), the
 * brain fills the creative content, and the result renders into the exact
 * markdown parseStoryboard reads — so it lands in the import textarea,
 * previews, and builds like any hand-written board.
 */
export async function POST(request: NextRequest, { params }: Ctx) {
  const { projectId } = await params;
  const body = (await request.json().catch(() => null)) as { concept?: string } | null;
  const concept = body?.concept?.trim();
  if (!concept) {
    return NextResponse.json({ error: "Describe the concept first." }, { status: 400 });
  }
  const project = await getProject(projectId);
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });

  // ── The fixed scene grid ────────────────────────────────────────────────
  /*
   * One grid, derived from the project's own target length.
   *
   * There was a first arm that used the analysed track's SECTIONS as the blocks.
   * The project song lane was deleted on 2026-08-18, so there is no analysis; the
   * synthetic grid below was always the complete fallback and is now the only
   * path. Its energy arc — open low, build, peak around 70%, resolve — is
   * editorial and unrelated to any track.
   */
  let blocks: { start: number; end: number; energy: string }[];
  {
    const target = project.targetDurationSeconds ?? 60;
    const beat = Math.min(10, Math.max(4, project.defaultDurationSeconds ?? 8));
    const n = Math.max(3, Math.min(24, Math.round(target / beat)));
    const len = target / n;
    // Energy arc: open low, build, peak around 70%, resolve.
    blocks = Array.from({ length: n }, (_, i) => {
      const pos = i / Math.max(1, n - 1);
      const energy = pos < 0.2 ? "low" : pos < 0.55 ? "medium" : pos < 0.85 ? "peak" : "low";
      return { start: i * len, end: (i + 1) * len, energy };
    });
  }

  // `songInfo` (duration / BPM / section count) went with the analysis.
  const songInfo = undefined;

  try {
    const raw = await brainChat(
      storyboardDraftMessages({
        concept,
        kind: project.kind === "visual" ? "visual" : "music-video",
        genre: project.genre,
        mood: project.mood,
        colorWorld: project.colorWorld,
        visualRule: project.visualRule,
        character: Object.values(project.castDescriptors ?? {})
          .map((descriptor) => descriptor.description?.trim())
          .filter(Boolean)
          .join("; ") || undefined,
        songInfo,
        targetSeconds: Math.round(blocks[blocks.length - 1].end),
        blocks: blocks.map((b) => ({ start: fmt(b.start), end: fmt(b.end), energy: b.energy })),
      }),
      { json: true, maxTokens: 2200, temperature: 0.75, timeoutMs: 300_000 },
    );
    const d = extractJson<DraftJson>(raw);
    const scenes = Array.isArray(d.scenes) ? d.scenes : [];
    if (scenes.length === 0) {
      return NextResponse.json({ error: "The brain returned no scenes. Try again." }, { status: 502 });
    }

    // ── Render the parser's markdown dialect ──────────────────────────────
    const total = blocks[blocks.length - 1].end;
    const phaseSpans: Record<string, [number, number]> = {
      open: [0, 0.2],
      build: [0.2, 0.55],
      peak: [0.55, 0.85],
      resolve: [0.85, 1],
    };
    const lines: string[] = [];
    lines.push(`# Core Concept`, d.concept?.trim() || concept, "");
    if (d.visualStyle?.trim()) lines.push(`## Visual Style`, d.visualStyle.trim(), "");
    const arc = (d.colorArc ?? []).filter((c) => c?.text && c.phase && phaseSpans[c.phase]);
    if (arc.length) {
      lines.push(`## Color Arc`);
      for (const c of arc) {
        const [a, b] = phaseSpans[c.phase!];
        lines.push(`**${fmt(total * a)}–${fmt(total * b)}:** ${c.text!.trim()}`);
      }
      lines.push("");
    }
    const motifs = (d.motifs ?? []).filter((m) => typeof m === "string" && m.trim()).slice(0, 6);
    if (motifs.length) {
      lines.push(`# Recurring Motifs`, ...motifs.map((m) => `- ${m.trim()}`), "");
    }
    blocks.forEach((b, i) => {
      const sc = scenes[Math.min(i, scenes.length - 1)];
      lines.push(`## ${fmt(b.start)}-${fmt(b.end)} - ${sc.title?.trim() || `Scene ${i + 1}`}`);
      if (sc.camera?.trim()) lines.push(`Camera: ${sc.camera.trim()}`);
      if (sc.mood?.trim()) lines.push(`Mood: ${sc.mood.trim()}`);
      if (sc.prompt?.trim()) lines.push(sc.prompt.trim());
      lines.push("");
    });

    await logActivity(projectId, "scene", `Brain drafted a ${blocks.length}-scene storyboard.`);
    return NextResponse.json({ draft: lines.join("\n").trim(), scenes: blocks.length });
  } catch (error) {
    if (error instanceof BrainError) return NextResponse.json({ error: error.message }, { status: error.status });
    /* An unexpected failure's text can name host paths; it goes to the server log, not the answer. */
    console.error("Drafting a storyboard failed", error);
    return NextResponse.json({ error: "Storyboard draft failed." }, { status: 502 });
  }
}
