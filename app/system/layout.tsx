import type { ReactNode } from "react";

/* The System page is a client component, so its tab title is set here (every other Tools page names itself). */
export const metadata = { title: "System · ZeroBandwidth Studio" };

export default function SystemLayout({ children }: { children: ReactNode }) {
  return children;
}
