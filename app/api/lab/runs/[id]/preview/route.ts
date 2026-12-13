import { labPrismPreviewResponse } from "@/lib/lab/lab-prism-preview-server";
export const dynamic = "force-dynamic";
/** Passive CPU depiction of this active Run's already-written verified callback. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const query = new URL(request.url).searchParams;
  const tiny = query.get("depiction") === "tiny";
  const allowed = tiny ? ["depiction", "callback", "sha256"] : [];
  if ([...query.keys()].some(key => !allowed.includes(key) || query.getAll(key).length > 1)
    || (tiny && (!/^[12]$/.test(query.get("callback") ?? "") || !/^[a-f0-9]{64}$/.test(query.get("sha256") ?? "")))) return Response.json({ error: "Unsupported preview depiction." }, { status: 400 });
  return labPrismPreviewResponse((await params).id, { depiction: tiny ? "tiny" : "rgb",
    ...(tiny ? { callbackIndex: Number(query.get("callback")) as 1 | 2, expectedSha256: query.get("sha256")! } : {}), signal: request.signal });
}
