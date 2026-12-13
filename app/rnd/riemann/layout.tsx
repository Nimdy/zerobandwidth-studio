import type { ReactNode } from "react";
import { RndWorkspaceRow } from "@/components/rnd/workspace-row";

/* The Riemann Lab's R&D workspace row (Generation Lab | Forensics Lab | Riemann Lab, then any switched-on research page), drawn from the one shared list as the Forensics Lab's is (2026-12-01). */
export default function RiemannLayout({ children }: { children: ReactNode }) {
  return <div className="space-y-3"><RndWorkspaceRow />{children}</div>;
}
