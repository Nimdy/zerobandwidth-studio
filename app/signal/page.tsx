import type { Metadata } from "next";
import { SignalRooms } from "@/components/signal/signal-rooms";
import { PageCrumb } from "@/components/ui/page-crumb";

export const metadata: Metadata = { title: "Signal Lab · ZeroBandwidth Studio" };

export default function SignalPage() {
  return (
    <div className="space-y-4">
      <PageCrumb page="Signal Lab" blurb="local generative music: prompt → arrangement → WAV, rendered on this machine from one seed" />
      <SignalRooms />
    </div>
  );
}
