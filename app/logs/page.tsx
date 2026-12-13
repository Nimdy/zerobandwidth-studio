import { LogsView } from "@/components/logs-view";

export const dynamic = "force-dynamic";
export const metadata = { title: "Logs · ZeroBandwidth Studio" };

async function initialLogs() {
  // Server-side first paint goes straight to the aggregator logic via fetch to
  // self is not available here; render empty and let the client's live poll
  // fill within a tick — the page is a live console, not a static report.
  return { events: [], jobs: [], comfy: [], writes: [] };
}

export default async function LogsPage() {
  return <LogsView initial={await initialLogs()} />;
}
