import type { ReactNode } from "react";

/*
 * The R&D section. The Generation Lab (app/rnd/page.tsx) draws its own header, whose breadcrumb carries the choice
 * between it and its sibling, the Forensics Lab (2026-11-11). The Forensics Lab keeps the R&D workspace row it had
 * (app/rnd/forensics/layout.tsx), so its page is drawn exactly as before.
 */
export default function RndLayout({ children }: { children: ReactNode }) {
  return <div className="space-y-3">{children}</div>;
}
