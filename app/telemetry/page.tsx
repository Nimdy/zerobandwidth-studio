import { TelemetryDashboard } from "@/components/telemetry/telemetry-dashboard";

export const metadata = {
  title: "Telemetry · ZeroBandwidth Studio",
  description: "Operational telemetry, live: render times, quality checks, case files and anomaly signals.",
};

/* The page's header (the crumb, the title, the live chip) is the dashboard's own, so it can say whether the machine is
   rendering right now; the server sends the frame and the dashboard reads GET /api/telemetry. */
export default function TelemetryPage() {
  return (
    <section className="min-h-[900px] w-full min-w-0">
      <TelemetryDashboard />
    </section>
  );
}
