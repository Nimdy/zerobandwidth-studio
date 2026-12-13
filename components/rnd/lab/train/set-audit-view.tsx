"use client";

import { summarizeTrainingSetAudit, trainingAuditPoseHistogram, type TrainingSetAudit, type TrainingSetAuditItem } from "@/lib/training/training-set-audit";

/** Hash-bound trainer pixels, served by the audit reader rather than ComfyUI. */
export function trainingAuditImageUrl(setId: string, auditSha256: string, itemId: string): string {
  return `/api/training/sets/${setId}/audit/${auditSha256}/items/${itemId}`;
}

export function AuditSummary({ audit, current }: { audit: TrainingSetAudit; current: boolean }) {
  const summary = summarizeTrainingSetAudit(audit.items);
  const widths = summary.faceWidthsPx;
  const poses = trainingAuditPoseHistogram(audit.items);
  return (
    <div className="space-y-1 text-meta" data-set-audit={current ? "current" : "stale"}>
      <p className={current ? "text-fg" : "text-warm"}>{current ? "Inspection matches this set" : "Earlier inspection · the set or recipe has changed"}</p>
      <p className="text-muted">{`${summary.trainItems} train items · ${summary.measuredItems} measured · ${summary.noFaceItems} with no face detected · ${summary.multipleFaceItems} with several faces · ${summary.unmeasuredItems} unmeasured`}</p>
      {widths && <p className="text-fg">{`Face width at trainer size: median ${widths.median.toFixed(1)} px, range ${widths.min.toFixed(1)}–${widths.max.toFixed(1)} px (${widths.count} train items with one detected face).`}</p>}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-2xs" aria-label="Estimated angles of train items">
          <caption className="pb-1 text-left text-muted">Absolute pose estimates · one detected face per train item</caption>
          <thead><tr><th scope="col">Angle</th><th scope="col">0–15°</th><th scope="col">&gt;15–45°</th><th scope="col">&gt;45–75°</th><th scope="col">&gt;75–90°</th><th scope="col">Unknown</th></tr></thead>
          <tbody>{poses.axes.map(row => <tr key={row.axis} data-audit-angle={row.axis}>
            <th scope="row" className="capitalize">{row.axis}</th>
            {row.bins.map(bin => <td key={bin.upperAbsDegrees}>{bin.count}</td>)}<td>{row.unknown}</td>
          </tr>)}</tbody>
        </table>
      </div>
      <p className="text-muted">These measurements do not establish a minimum face size for learning. Angle bins are display ranges, not front/back labels or training targets. Pose values can be unreliable near profile; unknown includes missing, multiple-face and out-of-range estimates. No detection does not mean a back view. Clips and outfit groups are not measured here.</p>
    </div>
  );
}

export function AuditItemFacts({ item, detailed = false }: { item: TrainingSetAuditItem; detailed?: boolean }) {
  return (
    <div className="space-y-0.5 text-2xs text-muted" data-audit-item-status={item.status}>
      {item.bucket && <p>{`Trainer view ${item.bucket[0]}×${item.bucket[1]} px`}</p>}
      {item.status === "no-face" && <p>No face detected · angle unknown</p>}
      {item.reason && <p>{item.reason}</p>}
      {item.faces.map((face, index) => (
        <div key={index}>
          <p>{`${item.faces.length > 1 ? `Face ${index + 1} · ` : "Face "}${face.widthPx.toFixed(1)}×${face.heightPx.toFixed(1)} px${item.faces.length > 1 ? " · subject not identified" : ""}`}</p>
          {detailed && <p>{face.poseDeg ? `Pose estimate: yaw ${face.poseDeg.yaw.toFixed(1)}°, pitch ${face.poseDeg.pitch.toFixed(1)}°, roll ${face.poseDeg.roll.toFixed(1)}°` : "Pose estimate unavailable"}</p>}
        </div>
      ))}
    </div>
  );
}
