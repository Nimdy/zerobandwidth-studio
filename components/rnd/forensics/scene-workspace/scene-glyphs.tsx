const PATHS = {
  back: "M15 18l-6-6 6-6",
  scene: "m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10",
  camera: "M4 7h4l2-3h4l2 3h4v13H4zM8 13a4 4 0 1 0 8 0 4 4 0 0 0-8 0",
  compare: "M3 4h8v16H3zM13 4h8v16h-8z",
  hypothesis: "M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z",
  inspector: "M3 4h18v16H3zM15 4v16",
  fullscreen: "M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5",
  reset: "M4 7V3m0 0h4M4 3l3.2 3.2A7 7 0 1 1 5 12",
  fit: "M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M8 8h8v8H8z",
  plus: "M12 5v14M5 12h14",
  minus: "M5 12h14",
  prev: "M15 18l-6-6 6-6",
  next: "M9 6l6 6-6 6",
  layers: "m12 3 9 5-9 5-9-5zM3 13l9 5 9-5",
  lock: "M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4",
  close: "m6 6 12 12M18 6 6 18",
  photo: "M3 5h18v14H3zM3 16l5-5 4 4 3-3 6 6M15 9.5a1.5 1.5 0 1 0 0-.01",
  chain: "M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1",
  external: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
  pulse: "M3 12h4l3-8 4 16 3-8h4",
} as const;
export type SceneGlyphName = keyof typeof PATHS;

export function SceneGlyph({ name, size = 16 }: { name: SceneGlyphName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={PATHS[name]} /></svg>;
}
