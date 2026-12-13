/**
 * The console's depth layer: a concave "dish" vignette — a soft lift at the
 * focal center falling into deep corners, so the screen reads as curving away
 * from you. (A debossed logo watermark + etched rings lived here briefly; the
 * director cut them — the vertical grid in body::before carries the texture.)
 */
export function ConsoleBackdrop() {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-0"
      style={{
        zIndex: -1,
        background:
          "radial-gradient(120% 95% at 50% 42%, rgba(56,189,248,0.04) 0%, rgba(2,6,23,0) 36%, rgba(0,0,0,0.35) 100%)",
      }}
    />
  );
}
