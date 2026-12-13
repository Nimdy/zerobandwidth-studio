import type { ExactVideoRational, VideoTimingReport } from "@/lib/forensics/video-timing-types";
import styles from "./video-timing-workbench.module.css";

export const timingRational = (value: ExactVideoRational | null) => value === null ? "Unavailable" : `${value.numerator}/${value.denominator}`;
/** Conversion is for SVG coordinates only. Exact classifications, equality and
 * summaries remain the native report's validated rational observations. */
const drawingSeconds = (value: ExactVideoRational) => Number(value.numerator) / Number(value.denominator);
const tickLabel = (value: number) => value === 0 ? "0" : value.toPrecision(4);

export function VideoTimingPlots({ report, label = "Selected sequence" }: { report: VideoTimingReport; label?: string }) {
  const frames = report.frames, intervals = report.adjacentIntervals;
  const groups = new Map(report.duplicateGroups.flatMap((g, index) => g.ordinals.map(ordinal => [ordinal, index + 1] as const)));
  const left = 46, right = 520, top = 26, bottom = 164;
  const origin = frames.find(f => f.presentationTime !== null)?.presentationTime;
  const relativeTimes = frames.map(f => {
    if (!f.presentationTime || !origin) return null;
    const t = f.presentationTime;
    return Number(BigInt(t.numerator) * BigInt(origin.denominator) - BigInt(origin.numerator) * BigInt(t.denominator)) / Number(BigInt(t.denominator) * BigInt(origin.denominator));
  });
  const availableTimes = relativeTimes.filter((t): t is number => t !== null), firstTime = Math.min(0, ...availableTimes), lastTime = Math.max(0, ...availableTimes);
  const hasMissing = relativeTimes.some(t => t === null);
  const ordinalX = (index: number) => left + index / Math.max(1, frames.length - 1) * (right - left);
  const frameX = (index: number) => relativeTimes[index] === null ? ordinalX(index) : firstTime === lastTime ? (left + right) / 2 : left + (relativeTimes[index]! - firstTime) / (lastTime - firstTime) * (right - left);
  const intervalX = (index: number) => left + index / Math.max(1, intervals.length - 1) * (right - left);
  const values = intervals.flatMap(i => i.deltaSeconds ? [drawingSeconds(i.deltaSeconds)] : []);
  const minimum = Math.min(0, ...values), maximum = Math.max(0, ...values);
  const upper = maximum === minimum ? minimum + 1 : maximum;
  const y = (value: number) => bottom - (value - minimum) / (upper - minimum) * (bottom - top);
  return <div className={styles.plots} aria-label={`${label} recorded timing plots`}>
    <figure className={styles.plot}>
      <figcaption><h3>Observed frame sequence</h3><span>{label} · output-ordinal labels · own relative-primary-PTS axis</span></figcaption>
      <svg viewBox="0 0 560 206" role="img" aria-label={`${label} native frame timeline`} data-video-timing-plot="frames">
        <title>Frame labels retain observed output ordinals. Filled points use seconds relative to the first available raw presentation timestamp; hollow points use a separate ordinal lane with no assigned time. Violet rings indicate byte-identical native content within this selected window.</title>
        {availableTimes.length ? <><line x1={left} x2={right} y1="70" y2="70" className={styles.gridLine} />{firstTime === lastTime ? <text x="283" y="105" textAnchor="middle" className={styles.svgNumber}>All available primary PTS coincide · relative 0 s</text> : <><text x={left} y="105" textAnchor="start" className={styles.svgNumber}>{tickLabel(firstTime)} s</text><text x={right} y="105" textAnchor="end" className={styles.svgNumber}>{tickLabel(lastTime)} s</text></>}</> : <text x="283" y="65" textAnchor="middle" className={styles.svgLabel}>No available primary presentation timestamps</text>}
        {hasMissing && <line x1={left} x2={right} y1="143" y2="143" className={styles.gridLine} />}
        {frames.map((frame, index) => <g key={frame.outputOrdinal}>
          {groups.has(frame.outputOrdinal) && <circle cx={frameX(index)} cy={frame.presentationTime ? 70 : 143} r="7" className={styles.duplicateRing} />}
          <circle cx={frameX(index)} cy={frame.presentationTime ? 70 : 143} r="3.5" className={frame.timestampStatus === "AVAILABLE" ? styles.frameKnown : styles.frameUnknown} data-frame-ordinal={frame.outputOrdinal} data-pts-status={frame.timestampStatus} data-raw-pts={frame.rawPts ?? undefined} data-native-sha256={frame.outputSha256} data-duplicate-group={groups.get(frame.outputOrdinal)}><title>{`Output ${frame.outputOrdinal}; raw frame.pts ${frame.rawPts ?? "UNKNOWN"}; presentation seconds ${timingRational(frame.presentationTime)}; native SHA-256 ${frame.outputSha256}${groups.has(frame.outputOrdinal) ? `; repeated-content group ${groups.get(frame.outputOrdinal)}` : ""}`}</title></circle>
          {(frames.length <= 16 || index === 0 || index === frames.length - 1 || index % 4 === 0) && <text x={frameX(index)} y={frame.presentationTime ? 48 : 166} textAnchor="middle" className={styles.svgNumber}>{frame.outputOrdinal}</text>}
        </g>)}
        {availableTimes.length > 0 && <text x="283" y="124" textAnchor="middle" className={styles.svgLabel}>Own origin: first available primary PTS · seconds</text>}
        {hasMissing && <text x="283" y="190" textAnchor="middle" className={styles.svgLabel}>Unavailable PTS lane · output ordinal only, no time assigned</text>}
      </svg>
      <p className={styles.note}>Labels are output ordinals; coincident timestamps can overlap. Filled: raw PTS available · hollow: unavailable · ring: repeated native bytes. Equal images and equal timestamps are separate observations.</p>
    </figure>
    <figure className={styles.plot}>
      <figcaption><h3>Adjacent presentation intervals</h3><span>{label} · raw frame.pts × declared time base</span></figcaption>
      <svg viewBox="0 0 560 206" role="img" aria-label={`${label} adjacent exact presentation intervals`} data-video-timing-plot="intervals">
        <title>Reported adjacent presentation intervals. Drawing uses formatted seconds; exact rational values and signs are retained in the tables. Unknown pairs have no plotted interval and are never bridged.</title>
        {values.length ? <>
          {[minimum, ...(minimum < 0 && upper > 0 ? [0] : []), upper].map(value => <g key={value}><line x1={left} x2={right} y1={y(value)} y2={y(value)} className={value === 0 ? styles.zeroLine : styles.gridLine} /><text x="37" y={y(value) + 4} textAnchor="end" className={styles.svgNumber}>{tickLabel(value)}</text></g>)}
          {intervals.map((interval, index) => {
            const next = intervals[index + 1];
            return <g key={interval.fromOrdinal}>{interval.deltaSeconds && next?.deltaSeconds && <line x1={intervalX(index)} x2={intervalX(index + 1)} y1={y(drawingSeconds(interval.deltaSeconds))} y2={y(drawingSeconds(next.deltaSeconds))} className={styles.intervalLine} />}{interval.deltaSeconds ? <circle cx={intervalX(index)} cy={y(drawingSeconds(interval.deltaSeconds))} r="3.5" className={styles.intervalPoint} data-interval-from={interval.fromOrdinal} data-interval-to={interval.toOrdinal} data-classification={interval.classification} data-delta-numerator={interval.deltaSeconds.numerator} data-delta-denominator={interval.deltaSeconds.denominator}><title>{`${interval.fromOrdinal}→${interval.toOrdinal}: ${timingRational(interval.deltaSeconds)} seconds; ${interval.classification}`}</title></circle> : <text x={intervalX(index)} y="186" textAnchor="middle" className={styles.svgLabel} data-interval-unavailable={`${interval.fromOrdinal}:${interval.toOrdinal}`}>?</text>}</g>;
          })}
          {intervals.map((interval, index) => (intervals.length <= 8 || index === 0 || index === intervals.length - 1 || index % 4 === 0) && <text key={interval.fromOrdinal} x={intervalX(index)} y="200" textAnchor="middle" className={styles.svgNumber}>{interval.fromOrdinal}→{interval.toOrdinal}</text>)}
        </> : <text x="280" y="96" textAnchor="middle" className={styles.svgLabel}>No eligible raw-PTS interval measurements</text>}
      </svg>
      <p className={styles.note}>Y: seconds; X: adjacent output pair. {report.cadenceSummary.unavailablePairs} unavailable pair(s), never zero-filled. Irregular intervals do not establish deleted frames.</p>
    </figure>
  </div>;
}
