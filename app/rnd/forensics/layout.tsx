import type { ReactNode } from "react";
import { RndWorkspaceRow } from "@/components/rnd/workspace-row";

/* The Forensics Lab's R&D workspace row (Generation Lab | Forensics Lab | Riemann Lab, then any switched-on research page), moved here from app/rnd/layout.tsx when the Generation Lab took the choice into its own breadcrumb (2026-11-11). */
export default function ForensicsLayout({ children }: { children: ReactNode }) {
  return <div className="space-y-3"><RndWorkspaceRow />{children}</div>;
}
