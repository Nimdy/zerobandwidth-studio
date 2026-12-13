import { NextResponse } from "next/server";
import { readGpuStats } from "@/lib/system/gpu";

export const dynamic = "force-dynamic";

/** Live GPU stats via nvidia-smi (WSL sees the host GPU). */
export async function GET() {
  return NextResponse.json(await readGpuStats());
}
