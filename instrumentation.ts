/**
 * Resume durable server-side work when a new Next.js server instance starts.
 * Next evaluates this entrypoint for every runtime. Its documented split keeps
 * the Node-only worker dependency graph out of non-Node bundles.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNodeInstrumentation } = await import("./instrumentation-node");
    registerNodeInstrumentation();
  }
}
