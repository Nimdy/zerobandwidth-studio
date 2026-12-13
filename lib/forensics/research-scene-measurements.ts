/** Whitelist actual retained per-view observations; never distribute an aggregate. */
import type { ResearchCameraMeasurement, ResearchCameraPose } from "./research-scene-types";

type Camera = ResearchCameraPose & { id: string };
function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Historical measurement object is invalid.");
  return value as Record<string, unknown>;
}
export function researchPerCameraMeasurements(value: unknown, cameras: readonly Camera[], evaluationSha256: string): Record<string, ResearchCameraMeasurement> {
  const evaluation = object(value), result: Record<string, ResearchCameraMeasurement> = {};
  if (evaluation.iteration !== 30000 || !/^[a-f0-9]{64}$/.test(evaluationSha256)) throw new Error("Historical measurement binding differs.");
  const catalogue = new Map(cameras.map(camera => [camera.id, camera]));
  for (const [key, split, count] of [["train", "train", 8], ["val", "validation", 8], ["heldOut", "test", 200]] as const) {
    const group = object(evaluation[key]);
    if (group.n !== count || !Array.isArray(group.perView) || group.perView.length !== count) throw new Error("Historical per-camera measurement count differs.");
    for (const entry of group.perView) {
      const row = object(entry), sourceSplit = key === "heldOut" ? "test" : key;
      const match = typeof row.name === "string" ? /^(train|val|test):([0-9]+):(r_[0-9]+)\.png$/.exec(row.name) : null;
      if (!match || match[1] !== sourceSplit || row.split !== sourceSplit) throw new Error("Historical measurement camera name differs.");
      const id = `${split}:${match[3]}`, camera = catalogue.get(id);
      if (!camera || result[id] || row.pixelCount !== camera.width * camera.height
          || [row.ssim, row.psnrDb, row.nMAE].some(number => typeof number !== "number" || !Number.isFinite(number))
          || (row.ssim as number) < -1 || (row.ssim as number) > 1 || (row.nMAE as number) < 0)
        throw new Error("Historical per-camera observation is missing, duplicated or invalid.");
      result[id] = { ssim: row.ssim as number, psnrDb: row.psnrDb as number, nMAE: row.nMAE as number,
        pixelCount: row.pixelCount as number, iteration: 30000, evaluationSha256, name: row.name as string,
        scope: "historical-per-camera" };
    }
  }
  return result;
}
