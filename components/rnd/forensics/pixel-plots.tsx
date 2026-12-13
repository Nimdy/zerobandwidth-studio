import type { PixelDomainReport } from "@/lib/forensics/pixel-types";
import styles from "./pixel-workbench.module.css";

type Metrics = NonNullable<PixelDomainReport["metrics"]>;
export interface PixelPlotSeries { label: string; metrics: Metrics }
const colors = ["#68c7d7", "#c2a0ed"];
const directions = ["horizontal", "vertical"] as const;
const short = (value: number) => value === 0 ? "0" : value.toPrecision(4);
export const pixelValue = (value: number | null) => value === null ? "Unavailable" : String(value);

/** SVG geometry only. All scientific values and abstentions come from the
 * source-bound native report; plots calculate no additional measurements. */
export function PixelMeasurementPlots({ series }: { series: readonly PixelPlotSeries[] }) {
  const maximum = Math.max(0, ...series.flatMap(s => directions.map(d => s.metrics.energy[d].normalizedMeanSquaredDifference)));
  const displayMaximum = maximum || 1;
  const left = 56, right = 396, top = 22, bottom = 166;
  const x = (lag: number) => left + (lag - 1) / 7 * (right - left);
  const y = (value: number) => top + (1 - value) / 2 * (bottom - top);
  const energyRows = series.flatMap((s, index) => directions.map(direction => ({ ...s, index, direction, value: s.metrics.energy[direction].normalizedMeanSquaredDifference })));
  return <div className={styles.plots}>
    <figure className={styles.plot}>
      <figcaption><h3>Forward-difference energy</h3><span>Normalized squared code-value differences</span></figcaption>
      <svg viewBox={`0 0 420 ${44 + energyRows.length * 40}`} role="img" aria-label="Recorded horizontal and vertical forward-difference energy" data-pixel-plot="energy">
        <title>Recorded normalized forward-difference energy; display range zero to {pixelValue(displayMaximum)}</title>
        {energyRows.map((row, index) => <g key={`${row.index}:${row.direction}`}>
          <text x="8" y={28 + index * 40} className={styles.svgLabel}>{row.direction === "horizontal" ? "H" : "V"}{series.length > 1 ? ` · ${row.index === 0 ? "A" : "B"}` : ""}</text>
          <rect x="56" y={13 + index * 40} width="340" height="21" rx="2" className={styles.barTrack} />
          <rect x="56" y={13 + index * 40} width={340 * row.value / displayMaximum} height="21" rx="2" fill={colors[row.index]} data-direction={row.direction} data-series={row.index} data-value={row.value} />
          <text x="396" y={48 + index * 40} textAnchor="end" className={styles.svgNumber}>{short(row.value)}</text>
        </g>)}
      </svg>
      <p className={styles.note}>Shared display range 0–{pixelValue(displayMaximum)}. H: neighboring columns; V: neighboring rows. No interpretation threshold.</p>
    </figure>
    <figure className={styles.plot}>
      <figcaption><h3>Directional autocorrelation</h3><span>Fixed pixel lags · global mean / full-plane denominator</span></figcaption>
      <svg viewBox="0 0 420 206" role="img" aria-label="Recorded directional autocorrelation at pixel lags 1, 2, 4 and 8" data-pixel-plot="autocorrelation">
        <title>Recorded autocorrelation, fixed vertical axis minus one to one. Solid horizontal direction, dashed vertical direction. Unavailable values have no plotted point.</title>
        {[-1, 0, 1].map(value => <g key={value}><line x1={left} x2={right} y1={y(value)} y2={y(value)} className={value === 0 ? styles.zeroLine : styles.gridLine} /><text x="44" y={y(value) + 4} textAnchor="end" className={styles.svgNumber}>{value}</text></g>)}
        {[1, 2, 4, 8].map(lag => <g key={lag}><line x1={x(lag)} x2={x(lag)} y1={top} y2={bottom} className={styles.gridLine} /><text x={x(lag)} y="188" textAnchor="middle" className={styles.svgNumber}>{lag}</text></g>)}
        {series.flatMap((s, index) => directions.map(direction => {
          const points = s.metrics.autocorrelation.lags.map(lag => ({ lag: lag.lag, value: lag[direction].value }));
          return <g key={`${index}:${direction}`} stroke={colors[index]} fill={colors[index]}>
            {points.every(p => p.value !== null) && <polyline fill="none" strokeWidth="2" strokeDasharray={direction === "vertical" ? "6 4" : undefined} points={points.map(p => `${x(p.lag)},${y(p.value!)}`).join(" ")} />}
            {points.filter(p => p.value !== null).map(p => <circle key={p.lag} cx={x(p.lag)} cy={y(p.value!)} r="3" data-direction={direction} data-series={index} data-lag={p.lag} data-value={p.value!} />)}
          </g>;
        }))}
      </svg>
      <p className={styles.note}>Solid: horizontal · dashed: vertical. Finite borders attenuate these values. No peak selection or confidence band.</p>
      {series.filter(s => s.metrics.autocorrelation.status === "NOT_APPLICABLE").map(s => <p key={s.label} className={styles.warning}>{s.label}: autocorrelation NOT_APPLICABLE. {s.metrics.autocorrelation.reason} Null values are unavailable, never zero.</p>)}
    </figure>
    <div className={styles.plotLegend} aria-label="Pixel plot source legend">{series.map((s, index) => <span key={index}><i style={{ backgroundColor: colors[index] }} />{series.length > 1 ? `${index === 0 ? "A" : "B"} · ` : ""}{s.label}</span>)}</div>
  </div>;
}

export function PixelRecordedValues({ series }: { series: readonly PixelPlotSeries[] }) {
  return <div className={styles.valuesGrid}>
    <div className={styles.tableScroll}><table className={styles.table} aria-label="Recorded forward-difference energy values"><thead><tr><th>Source / direction</th><th>Pairs</th><th>Normalized energy</th></tr></thead><tbody>{series.flatMap((s, index) => directions.map(direction => <tr key={`${index}:${direction}`}><th scope="row">{series.length > 1 ? `${index === 0 ? "A" : "B"} · ` : ""}{direction}</th><td>{s.metrics.energy[direction].pairCount.toLocaleString()}</td><td data-pixel-energy={`${index}:${direction}`}>{pixelValue(s.metrics.energy[direction].normalizedMeanSquaredDifference)}</td></tr>))}</tbody></table></div>
    <div className={styles.tableScroll}><table className={styles.table} aria-label="Recorded directional autocorrelation values"><thead><tr><th>Source / lag</th><th>Horizontal</th><th>Vertical</th></tr></thead><tbody>{series.flatMap((s, index) => s.metrics.autocorrelation.lags.map(lag => <tr key={`${index}:${lag.lag}`}><th scope="row">{series.length > 1 ? `${index === 0 ? "A" : "B"} · ` : ""}{lag.lag} px</th><td data-pixel-acf={`${index}:${lag.lag}:horizontal`}>{pixelValue(lag.horizontal.value)}</td><td data-pixel-acf={`${index}:${lag.lag}:vertical`}>{pixelValue(lag.vertical.value)}</td></tr>))}</tbody></table></div>
  </div>;
}
