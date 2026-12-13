const { createHash } = require("node:crypto");
const path = require("node:path");

const NAME = "GpuWorkerRevisionPlugin";
const MARKER = "__ZB_GPU_WORKER_COMPILED_REVISION__";

/**
 * Next dev loads the same worker through instrumentation and cold route bundles.
 * Fingerprint its compiled dependency closure, not those routes or mutable disk.
 * The timestamp orders real compilations so a late old bundle cannot take back
 * ownership. A new compile of reverted source receives a new timestamp too.
 */
class GpuWorkerRevisionPlugin {
  constructor(workerResource = path.resolve("lib/projects/render-job-server.ts")) {
    this.workerResource = workerResource;
    this.roots = new Map();
    this.clock = 0;
  }

  apply(compiler) {
    const { JavascriptModulesPlugin } = compiler.webpack.javascript;
    const { ReplaceSource } = compiler.webpack.sources;
    compiler.hooks.thisCompilation.tap(NAME, compilation => {
      const revisions = new Map();
      const hooks = JavascriptModulesPlugin.getCompilationHooks(compilation);
      const moduleKey = module => module.resource
        ? path.relative(compiler.context, module.resource).replaceAll(path.sep, "/")
        : module.identifier();
      compilation.hooks.finishModules.tap(NAME, modules => {
        for (const worker of modules) {
          if (worker.resource?.split("?")[0] !== this.workerResource) continue;
          const visited = new Set(), records = new Set();
          const walk = module => {
            if (visited.has(module)) return;
            visited.add(module);
            const dependencies = [...compilation.moduleGraph.getOutgoingConnections(module)]
              .filter(connection => connection.module)
              .map(connection => connection.module);
            const source = module.originalSource()?.source() ?? "";
            records.add(JSON.stringify([moduleKey(module), String(source),
              [...new Set(dependencies.map(moduleKey))].sort()]));
            for (const dependency of dependencies) walk(dependency);
          };
          walk(worker);
          const digest = createHash("sha256").update(JSON.stringify([...records].sort())).digest("hex");
          const previous = this.roots.get(worker.identifier());
          const token = previous?.digest === digest ? previous.token
            : `v1:${this.clock = Math.max(Date.now(), this.clock + 1)}:${digest}`;
          this.roots.set(worker.identifier(), { digest, token });
          revisions.set(worker, token);
        }
      });
      // A dependency edit need not rebuild the worker module. Its containing
      // chunk must still be rendered again with the updated closure identity.
      hooks.chunkHash.tap(NAME, (chunk, hash) => {
        for (const module of compilation.chunkGraph.getChunkModulesIterable(chunk)) {
          const revision = revisions.get(module);
          if (revision) hash.update(revision);
        }
      });
      hooks.renderModuleContent.tap(NAME, (source, module) => {
        const revision = revisions.get(module);
        if (!revision) return source;
        const text = String(source.source());
        const result = new ReplaceSource(source);
        for (let at = text.indexOf(MARKER); at !== -1; at = text.indexOf(MARKER, at + MARKER.length)) {
          result.replace(at, at + MARKER.length - 1, revision);
        }
        return result;
      });
    });
  }
}

module.exports = GpuWorkerRevisionPlugin;
