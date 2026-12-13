/** Pinned Spark 2.3.1 integration seam. Its dispose() terminates existing sort
 * workers, but driveSort awaits a GPU readback BEFORE allocating that worker.
 * Refuse that continuation after close and consume cancelled worker promises.
 * No sorting, rendering, model or sandbox semantics are changed. */
export interface ResearchAsyncRenderer {
  autoUpdate: boolean;
  readbackDepth(...arguments_: unknown[]): Promise<unknown>;
  driveSort(): Promise<void>;
  dispose(): void;
}

export function guardResearchRendererLifetime(engine: ResearchAsyncRenderer, onError: (error: unknown) => void): () => void {
  if (typeof engine.readbackDepth !== "function" || typeof engine.driveSort !== "function" || typeof engine.dispose !== "function")
    throw new Error("The pinned browser renderer lifecycle API differs.");
  let closed = false;
  const readback = engine.readbackDepth.bind(engine), sort = engine.driveSort.bind(engine), dispose = engine.dispose.bind(engine);
  engine.readbackDepth = async (...arguments_) => {
    if (closed) throw new DOMException("Viewer closed", "AbortError");
    const result = await readback(...arguments_);
    if (closed) throw new DOMException("Viewer closed", "AbortError");
    return result;
  };
  engine.driveSort = async () => {
    if (closed) return;
    try { await sort(); } catch (error) { if (!closed) onError(error); }
  };
  return () => { if (!closed) { closed = true; engine.autoUpdate = false; dispose(); } };
}
