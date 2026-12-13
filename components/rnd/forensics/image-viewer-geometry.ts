/** Display geometry for governed still images. Pure arithmetic: no decoding,
 * no measurement. Coordinates are continuous native-pixel units. */

export type Orientation = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export const ORIENTATION_LABELS: Record<Orientation, string> = {
  1: "as stored", 2: "mirrored horizontally", 3: "rotated 180°", 4: "mirrored vertically",
  5: "mirrored horizontally, rotated 270° clockwise", 6: "rotated 90° clockwise",
  7: "mirrored horizontally, rotated 90° clockwise", 8: "rotated 270° clockwise",
};

export function isOrientation(value: unknown): value is Orientation {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 8;
}

/** Displayed width/height of a raw width × height raster under an EXIF orientation. */
export function orientedSize(width: number, height: number, orientation: Orientation): { width: number; height: number } {
  return orientation >= 5 ? { width: height, height: width } : { width, height };
}

/** CSS matrix(a, b, c, d, e, f) placing the raw raster (origin top-left) into its
 * oriented box: x' = a·x + c·y + e, y' = b·x + d·y + f. */
export function orientationMatrix(width: number, height: number, orientation: Orientation): [number, number, number, number, number, number] {
  const W = width, H = height;
  switch (orientation) {
    case 1: return [1, 0, 0, 1, 0, 0];
    case 2: return [-1, 0, 0, 1, W, 0];
    case 3: return [-1, 0, 0, -1, W, H];
    case 4: return [1, 0, 0, -1, 0, H];
    case 5: return [0, 1, 1, 0, 0, 0];
    case 6: return [0, 1, -1, 0, H, 0];
    case 7: return [0, -1, -1, 0, H, W];
    case 8: return [0, -1, 1, 0, 0, W];
  }
}

/** Inverse of orientationMatrix: an oriented display point back to raw raster coordinates. */
export function rawPoint(x: number, y: number, width: number, height: number, orientation: Orientation): { x: number; y: number } {
  const W = width, H = height;
  switch (orientation) {
    case 1: return { x, y };
    case 2: return { x: W - x, y };
    case 3: return { x: W - x, y: H - y };
    case 4: return { x, y: H - y };
    case 5: return { x: y, y: x };
    case 6: return { x: y, y: H - x };
    case 7: return { x: W - y, y: H - x };
    case 8: return { x: W - y, y: x };
  }
}

/** The native pixel containing a continuous raw point, or null outside the raster. */
export function pixelAt(x: number, y: number, width: number, height: number): { x: number; y: number } | null {
  if (!(x >= 0 && y >= 0 && x < width && y < height)) return null;
  return { x: Math.floor(x), y: Math.floor(y) };
}

export interface View { scale: number; x: number; y: number }
/** Integer pixel-edge bounds in the stored raster. Right/bottom are exclusive. */
export interface NativeImageRegion { left: number; top: number; right: number; bottom: number }
export function validNativeRegion(r: NativeImageRegion, width: number, height: number): boolean {
  return [r.left, r.top, r.right, r.bottom].every(Number.isSafeInteger) && r.left >= 0 && r.top >= 0 && r.left < r.right && r.top < r.bottom && r.right <= width && r.bottom <= height;
}
/** A drag covers every touched pixel; clipping/snap happens once on selection. */
export function nativeRegionBetween(a: { x: number; y: number }, b: { x: number; y: number }, width: number, height: number): NativeImageRegion | null {
  if (![a.x, a.y, b.x, b.y, width, height].every(Number.isFinite)) return null;
  const r = { left: Math.max(0, Math.floor(Math.min(a.x, b.x))), top: Math.max(0, Math.floor(Math.min(a.y, b.y))), right: Math.min(width, Math.ceil(Math.max(a.x, b.x))), bottom: Math.min(height, Math.ceil(Math.max(a.y, b.y))) };
  return validNativeRegion(r, width, height) ? r : null;
}
export function nativePointInView(x: number, y: number, view: View, width: number, height: number, orientation: Orientation): { x: number; y: number } {
  return rawPoint((x - view.x) / view.scale, (y - view.y) / view.scale, width, height, orientation);
}
/** Focus changes only the display transform, never the saved raster bounds. */
export function focusNativeRegion(r: NativeImageRegion, width: number, height: number, orientation: Orientation, viewportWidth: number, viewportHeight: number): View {
  const [a,b,c,d,e,f] = orientationMatrix(width,height,orientation);
  const points = [[r.left,r.top],[r.right,r.top],[r.left,r.bottom],[r.right,r.bottom]].map(([x,y]) => ({ x:a*x+c*y+e, y:b*x+d*y+f }));
  const left=Math.min(...points.map(p=>p.x)),right=Math.max(...points.map(p=>p.x)),top=Math.min(...points.map(p=>p.y)),bottom=Math.max(...points.map(p=>p.y));
  const scale=clampScale(Math.min(viewportWidth/Math.max(1,right-left)/1.3,viewportHeight/Math.max(1,bottom-top)/1.3,4));
  return { scale,x:viewportWidth/2-(left+right)/2*scale,y:viewportHeight/2-(top+bottom)/2*scale };
}
export const MIN_SCALE = 1 / 64, MAX_SCALE = 32;
const clampScale = (s: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));

/** Fit a box into a viewport, centred, never enlarging beyond 1:1. */
export function fitView(boxWidth: number, boxHeight: number, viewportWidth: number, viewportHeight: number): View {
  if (boxWidth <= 0 || boxHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) return { scale: 1, x: 0, y: 0 };
  const scale = clampScale(Math.min(1, viewportWidth / boxWidth, viewportHeight / boxHeight));
  return { scale, x: (viewportWidth - boxWidth * scale) / 2, y: (viewportHeight - boxHeight * scale) / 2 };
}

/** Change scale while the content point under (px, py) stays under it. */
export function zoomAbout(view: View, nextScale: number, px: number, py: number): View {
  const scale = clampScale(nextScale), ratio = scale / view.scale;
  return { scale, x: px - (px - view.x) * ratio, y: py - (py - view.y) * ratio };
}

/** Centre a box at 1:1 actual size. */
export function actualSizeView(boxWidth: number, boxHeight: number, viewportWidth: number, viewportHeight: number): View {
  return { scale: 1, x: (viewportWidth - boxWidth) / 2, y: (viewportHeight - boxHeight) / 2 };
}
