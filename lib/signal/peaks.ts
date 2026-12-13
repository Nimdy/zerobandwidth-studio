/**
 * Frequency-colored waveform data — the DJ-deck display (Rekordbox-style):
 * per-column min/max peaks PLUS a 3-band energy split (low <200Hz / mid /
 * high >2.2kHz) so the waveform can be painted blue-for-bass through
 * white-for-air. Two resolutions from one pass: a 1600-column overview and
 * a 40-columns-per-second detail strip for the scrolling beat-grid view.
 * Pure and isomorphic — the render route (server) and the preview worker
 * (browser) both use it. Values quantized to small ints for JSON compactness.
 */

export interface WaveDetail {
  /** Columns per second. */
  cps: number;
  /** Per column: min/max peak ×100 (-100..100). */
  lo: number[];
  hi: number[];
  /** Per column: high-band share 0..100 (whiteness). */
  bands: number[];
  /** Per column: low-band share 0..100 (blueness). */
  bandsLow: number[];
}

export interface WaveData {
  /** Overview min/max pairs ×100, 1600 columns. */
  peaks: number[];
  /** Overview high-band share 0..100 per column. */
  bands: number[];
  /** Overview low-band share 0..100 per column. */
  bandsLow: number[];
  detail: WaveDetail;
}

const OVERVIEW_COLS = 1600;
const DETAIL_CPS = 40;

export function computeWaveData(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number,
): WaveData {
  const n = left.length;
  const detailCols = Math.max(1, Math.ceil((n / sampleRate) * DETAIL_CPS));
  const colLen = n / detailCols;

  // One-pole band splitters on the mono sum (cheap, single pass).
  const lpCoef = 1 - Math.exp((-2 * Math.PI * 200) / sampleRate);
  const hpCoef = 1 - Math.exp((-2 * Math.PI * 2200) / sampleRate);
  let lpState = 0;
  let hpTrack = 0;

  const dLo = new Array<number>(detailCols).fill(0);
  const dHi = new Array<number>(detailCols).fill(0);
  const eLow = new Array<number>(detailCols).fill(0);
  const eMid = new Array<number>(detailCols).fill(0);
  const eHigh = new Array<number>(detailCols).fill(0);

  for (let i = 0; i < n; i += 1) {
    const mono = (left[i] + right[i]) * 0.5;
    lpState += lpCoef * (mono - lpState); // low band
    hpTrack += hpCoef * (mono - hpTrack);
    const high = mono - hpTrack; // high band
    const mid = mono - lpState - high;
    const c = Math.min(detailCols - 1, Math.floor(i / colLen));
    if (mono < dLo[c]) dLo[c] = mono;
    if (mono > dHi[c]) dHi[c] = mono;
    eLow[c] += lpState * lpState;
    eMid[c] += mid * mid;
    eHigh[c] += high * high;
  }

  const q = (v: number) => Math.max(-100, Math.min(100, Math.round(v * 100)));
  const detail: WaveDetail = {
    cps: DETAIL_CPS,
    lo: dLo.map(q),
    hi: dHi.map(q),
    bands: new Array(detailCols),
    bandsLow: new Array(detailCols),
  };
  for (let c = 0; c < detailCols; c += 1) {
    const total = eLow[c] + eMid[c] + eHigh[c] + 1e-9;
    detail.bands[c] = Math.round((eHigh[c] / total) * 100);
    detail.bandsLow[c] = Math.round((eLow[c] / total) * 100);
  }

  // Overview aggregates the detail columns.
  const peaks = new Array<number>(OVERVIEW_COLS * 2).fill(0);
  const bands = new Array<number>(OVERVIEW_COLS).fill(0);
  const bandsLow = new Array<number>(OVERVIEW_COLS).fill(0);
  for (let o = 0; o < OVERVIEW_COLS; o += 1) {
    const c0 = Math.floor((o / OVERVIEW_COLS) * detailCols);
    const c1 = Math.max(c0 + 1, Math.floor(((o + 1) / OVERVIEW_COLS) * detailCols));
    let lo = 0;
    let hi = 0;
    let b = 0;
    let bl = 0;
    let cnt = 0;
    for (let c = c0; c < Math.min(c1, detailCols); c += 1) {
      if (detail.lo[c] < lo) lo = detail.lo[c];
      if (detail.hi[c] > hi) hi = detail.hi[c];
      b += detail.bands[c];
      bl += detail.bandsLow[c];
      cnt += 1;
    }
    peaks[o * 2] = lo;
    peaks[o * 2 + 1] = hi;
    bands[o] = cnt ? Math.round(b / cnt) : 0;
    bandsLow[o] = cnt ? Math.round(bl / cnt) : 0;
  }
  return { peaks, bands, bandsLow, detail };
}

/** Blend the band shares into a display color (blue bass → violet → white air). */
export function bandColor(highShare: number, lowShare: number, alpha: number): string {
  const t = Math.min(1, highShare / 60); // whiteness
  const l = Math.min(1, lowShare / 80); // deep-blue pull
  const r = Math.round(60 + 180 * t + 30 * (1 - l));
  const g = Math.round(120 + 130 * t - 40 * l);
  const b = Math.round(255 - 15 * t);
  return `rgba(${r},${g},${b},${alpha})`;
}
