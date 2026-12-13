import { NextResponse } from "next/server";
import { listProjects } from "@/lib/projects/store";
import { diskUsage, projectStorage } from "@/lib/comfy/storage";

export const dynamic = "force-dynamic";

/** Disk space + per-project render footprint, so old projects can be pruned. */
export async function GET() {
  const projects = await listProjects();
  const disk = await diskUsage();
  const sized = await Promise.all(
    projects.map(async (p) => {
      const { bytes, files } = await projectStorage(p.slug, p.shots, p.id);
      return {
        id: p.id,
        name: p.name,
        slug: p.slug,
        shots: p.shots.length,
        bytes,
        files,
        updatedAt: p.updatedAt,
      };
    }),
  );
  sized.sort((a, b) => b.bytes - a.bytes);
  const projectBytes = sized.reduce((sum, p) => sum + p.bytes, 0);
  return NextResponse.json({ disk, projectBytes, projects: sized });
}
