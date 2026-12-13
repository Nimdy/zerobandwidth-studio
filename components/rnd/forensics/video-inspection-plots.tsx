import type { ExactVideoRational, VideoInspectionReport } from "@/lib/forensics/video-inspection-types";
import styles from "./video-inspection-workbench.module.css";

export const inspectionRational = (value: ExactVideoRational | null) => value === null ? "Unavailable" : `${value.numerator}/${value.denominator}`;
/** Conversion is for SVG coordinates only. Exact classifications, equality and
 * summaries remain the native report's validated rational observations. */
const drawingSeconds = (value: ExactVideoRational) => Number(value.numerator) / Number(value.denominator);
const tickLabel = (value: number) => value === 0 ? "0" : value.toPrecision(4);

export function VideoInspectionPlots({ report, label = "Selected sequence" }: { report: VideoInspectionReport; label?: string }) {
  const frames = report.frames, intervals = report.adjacentIntervals;
  const groups = new Map(report.duplicateGroups.flatMap((g, index) => g.ordinals.map(ordinal => [ordinal, index + 1] as const)));
  const left = 46, right = 520, top = 26, bottom = 164;
  const availableTimes = frames.flatMap(f => f.sourceRelativeTime ? [f.sourceRelativeTime] : []);
  const compare = (a: ExactVideoRational, b: ExactVideoRational) => {
    const d = BigInt(a.numerator) * BigInt(b.denominator) - BigInt(b.numerator) * BigInt(a.denominator); return d < BigInt(0) ? -1 : d > BigInt(0) ? 1 : 0;
  };
  const firstTime = availableTimes.reduce<ExactVideoRational | null>((m, t) => !m || compare(t, m) < 0 ? t : m, null);
  const lastTime = availableTimes.reduce<ExactVideoRational | null>((m, t) => !m || compare(t, m) > 0 ? t : m, null);
  const difference = (a: ExactVideoRational, b: ExactVideoRational) => Number(BigInt(a.numerator) * BigInt(b.denominator) - BigInt(b.numerator) * BigInt(a.denominator)) / Number(BigInt(a.denominator) * BigInt(b.denominator));
  const hasMissing = frames.some(f => f.sourceRelativeTime === null);
  const ordinalX = (index: number) => left + index / Math.max(1, frames.length - 1) * (right - left);
  const frameX = (index: number) => {
    const t = frames[index].sourceRelativeTime;
    return !t || !firstTime || !lastTime ? ordinalX(index) : compare(firstTime, lastTime) === 0 ? (left + right) / 2 : left + difference(t, firstTime) / difference(lastTime, firstTime) * (right - left);
  };
  const intervalX = (index: number) => left + index / Math.max(1, intervals.length - 1) * (right - left);
  const values = intervals.flatMap(i => i.deltaSeconds ? [drawingSeconds(i.deltaSeconds)] : []);
  const minimum = Math.min(0, ...values), maximum = Math.max(0, ...values);
  const upper = maximum === minimum ? minimum + 1 : maximum;
  const y = (value: number) => bottom - (value - minimum) / (upper - minimum) * (bottom - top);
  return <div className={styles.plots} aria-label={`${label} recorded timing plots`}>
    <figure className={styles.plot}>
      <figcaption><h3>Source-relative frame timeline</h3><span>{label} · verified output ordinals · selected interval only</span></figcaption>
      <svg viewBox="0 0 560 206" role="img" aria-label={`${label} native frame timeline`} data-video-inspection-plot="frames">
        <title>Frame order is preserved. Filled points use observed raw PTS minus source-first raw PTS, times the declared time base. Hollow points use a separate ordinal lane with no assigned time. This is a zoom of selected coverage, not a whole-video inspection.</title>
        {firstTime && lastTime ? <><line x1={left} x2={right} y1="70" y2="70" className={styles.gridLine} />{compare(firstTime, lastTime) === 0 ? <text x="283" y="105" textAnchor="middle" className={styles.svgNumber}>Available source-relative times coincide: {inspectionRational(firstTime)} s</text> : <><text x={left} y="105" textAnchor="start" className={styles.svgNumber}>{inspectionRational(firstTime)} s</text><text x={right} y="105" textAnchor="end" className={styles.svgNumber}>{inspectionRational(lastTime)} s</text></>}</> : <text x="283" y="65" textAnchor="middle" className={styles.svgLabel}>Source-relative timestamps unavailable</text>}
        {hasMissing && <line x1={left} x2={right} y1="143" y2="143" className={styles.gridLine} />}
        {frames.map((frame, index) => <g key={frame.outputOrdinal}>
          {groups.has(frame.outputOrdinal) && <circle cx={frameX(index)} cy={frame.sourceRelativeTime ? 70 : 143} r="7" className={styles.duplicateRing} />}
          <circle cx={frameX(index)} cy={frame.sourceRelativeTime ? 70 : 143} r="3.5" className={frame.sourceRelativeTime ? styles.frameKnown : styles.frameUnknown} data-frame-ordinal={frame.outputOrdinal} data-pts-status={frame.timestampStatus} data-raw-pts={frame.rawPts ?? undefined} data-source-relative-numerator={frame.sourceRelativeTime?.numerator} data-source-relative-denominator={frame.sourceRelativeTime?.denominator} data-native-sha256={frame.outputSha256} data-duplicate-group={groups.get(frame.outputOrdinal)}><title>{`Verified output ${frame.outputOrdinal}; raw frame.pts ${frame.rawPts ?? "UNKNOWN"}; source-relative seconds ${inspectionRational(frame.sourceRelativeTime)}; native SHA-256 ${frame.outputSha256}${groups.has(frame.outputOrdinal) ? `; repeated-content group ${groups.get(frame.outputOrdinal)}` : ""}`}</title></circle>
          <text x={frameX(index)} y={frame.sourceRelativeTime ? 48 : 166} textAnchor="middle" className={styles.svgNumber}>{frame.outputOrdinal}</text>
        </g>)}
        {availableTimes.length > 0 && <text x="283" y="124" textAnchor="middle" className={styles.svgLabel}>Origin: observed source-first raw PTS · seconds</text>}
        {hasMissing && <text x="283" y="190" textAnchor="middle" className={styles.svgLabel}>Unavailable PTS lane · output ordinal only, no time assigned</text>}
      </svg>
      <p className={styles.note}>Labels are verified output ordinals; coincident timestamps can overlap. Filled: source-relative time available · hollow: unavailable origin or frame PTS · ring: repeated native bytes. Equal images and equal timestamps are separate observations.</p>
    </figure>
    <figure className={styles.plot}>
      <figcaption><h3>Adjacent presentation intervals</h3><span>{label} · raw frame.pts × declared time base</span></figcaption>
      <svg viewBox="0 0 560 206" role="img" aria-label={`${label} adjacent exact presentation intervals`} data-video-inspection-plot="intervals">
        <title>Reported adjacent presentation intervals. Drawing uses formatted seconds; exact rational values and signs are retained in the tables. Unknown pairs have no plotted interval and are never bridged.</title>
        {values.length ? <>
          {[minimum, ...(minimum < 0 && upper > 0 ? [0] : []), upper].map(value => <g key={value}><line x1={left} x2={right} y1={y(value)} y2={y(value)} className={value === 0 ? styles.zeroLine : styles.gridLine} /><text x="37" y={y(value) + 4} textAnchor="end" className={styles.svgNumber}>{tickLabel(value)}</text></g>)}
          {intervals.map((interval, index) => {
            const next = intervals[index + 1];
            return <g key={interval.fromOrdinal}>{interval.deltaSeconds && next?.deltaSeconds && <line x1={intervalX(index)} x2={intervalX(index + 1)} y1={y(drawingSeconds(interval.deltaSeconds))} y2={y(drawingSeconds(next.deltaSeconds))} className={styles.intervalLine} />}{interval.deltaSeconds ? <circle cx={intervalX(index)} cy={y(drawingSeconds(interval.deltaSeconds))} r="3.5" className={styles.intervalPoint} data-interval-from={interval.fromOrdinal} data-interval-to={interval.toOrdinal} data-classification={interval.classification} data-delta-numerator={interval.deltaSeconds.numerator} data-delta-denominator={interval.deltaSeconds.denominator}><title>{`${interval.fromOrdinal}→${interval.toOrdinal}: ${inspectionRational(interval.deltaSeconds)} seconds; ${interval.classification}`}</title></circle> : <text x={intervalX(index)} y="186" textAnchor="middle" className={styles.svgLabel} data-interval-unavailable={`${interval.fromOrdinal}:${interval.toOrdinal}`}>?</text>}</g>;
          })}
          {intervals.map((interval, index) => (intervals.length <= 8 || index === 0 || index === intervals.length - 1 || index % 4 === 0) && <text key={interval.fromOrdinal} x={intervalX(index)} y="200" textAnchor="middle" className={styles.svgNumber}>{interval.fromOrdinal}→{interval.toOrdinal}</text>)}
        </> : <text x="280" y="96" textAnchor="middle" className={styles.svgLabel}>No eligible raw-PTS interval measurements</text>}
      </svg>
      <p className={styles.note}>Y: seconds; X: adjacent output pair. {report.cadenceSummary.unavailablePairs} unavailable pair(s), never zero-filled. Irregular intervals do not establish deleted frames.</p>
    </figure>
  </div>;
}
