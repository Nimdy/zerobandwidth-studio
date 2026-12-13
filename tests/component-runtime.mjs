/**
 * Execute client JSX and its event closures in Node, without a browser or a
 * development server. TypeScript compiles the WHOLE module; no handler is
 * extracted or rewritten. Hooks retain state between explicit renders, while
 * effects are not mounted by default (no polling, timers or DOM lifecycle).
 * Tests may opt into explicit effect commits and cleanup with mountEffects.
 *
 * This harness proves rendered controls and click dispatch, not browser layout,
 * React scheduling or browser lifecycle. The optional effect runner executes
 * actual closures with dependency comparisons; tests own HTTP and timers.
 * Unrelated component leaves are opaque;
 * the tested components, their buttons and render controller execute unchanged.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const CLIENT_MODULES = new Set([
  "@/components/guided/guided-face",
  "@/components/guided/guided-conversation",
  "@/components/guided/guided-table",
  "@/components/guided/use-guided-setup-recovery",
  "@/components/director/use-planning-actions",
  "@/components/director/use-planning-table",
  "@/components/director/use-director-conversation",
  "@/components/shot-card",
  "@/components/project-keyframe-conditioned-workbench",
  "@/components/timeline-view",
  "@/components/timeline-shot-review",
  "@/components/project-dashboard",
  // The studio home's hero and cards: the dashboard's own markup, split out (2026-11-16), never a leaf.
  "@/components/projects/home-cards",
  "@/components/project-workspace",
  "@/components/artist-workspace",
  // The workspace shell's own parts (2026-11-16): the hero, the reel and the stage canvas hold the header, the stage
  // tabs and each planning stage, so they render where the workspace renders, never as leaves.
  "@/components/workspace/workspace-hero",
  "@/components/workspace/stage-path",
  "@/components/workspace/stage-canvas",
  // The folded header (2026-11-22): the bar and the hook that holds the artist's choice render where the hero does.
  "@/components/workspace/workspace-bar",
  "@/components/workspace/use-workspace-head",
  // The film's library (read and picks saved) and the look pass in flight: hooks the workspace and Look call, never leaves.
  "@/components/workspace/use-film-library",
  "@/components/workspace/use-look-live",
  "@/components/nav-links",
  "@/components/export-panel",
  "@/components/final-cut-card",
  // The production room's shared parts (Still, Motion, Edit): the filmstrip and the screen, steps and chips it is made of.
  "@/components/production/production-kit",
  "@/components/production/production-filmstrip",
  "@/components/director-chat",
  // The Director thinking out loud (its header, steps, thoughts and forming answer, and the remembered open/closed
  // choice): the live panel and the chat's activity are made of it, so it renders where they render, never as a leaf.
  "@/components/director/director-thinking",
  // The Director at work (2026-12-06): the live block the panel, the step card and the Now strip are made of, so never a
  // leaf. Its avatar stays a leaf here: a canvas, drawn only in a browser.
  "@/components/director/director-at-work",
  "@/components/director/reorder-proposal-card",
  // What a correction changed, word by word (wave 2 corr-3): the card and the panel render it, so never a leaf.
  "@/components/director/revision-diff",
  // The Film panel's one Now strip, and everything behind it (2026-12-04): the conversation is made of it, so never a leaf.
  "@/components/director/director-now-strip",
  // The film timeline's plan draft (P2): a hook the timeline calls, with its tray and plan tools, so never a leaf.
  "@/components/timeline/film-plan-draft",
  // The Shot order proposal (P3): a hook the timelines call, with its card, tools and the bin, so never a leaf.
  "@/components/timeline/shot-order",
  "@/app/projects/page",
  "@/components/ltx-shot-configuration",
  "@/components/ui/primitives",
  "@/components/ui/workbench",
  "@/components/ui/detail-overlay",
  "@/components/cast-form-row",
  "@/components/use-render-verbs",
  "@/components/use-render-polling",
  "@/components/storyboard/use-storyboard-sketch-pass",
  // The animatic's clock (play, seek, the audio as master): a hook the animatic and the Board's film timeline call, never a leaf.
  "@/components/storyboard/use-animatic-playback",
  // The Lab's one transport: a hook its parents call (Compare, the chain wipe), never a leaf.
  "@/components/rnd/lab/lab-transport",
  // A Lab form's starting seed, read as null until hydration: a hook, never a leaf.
  "@/components/rnd/lab/use-rolled-seed",
  // The Run card's, the Runs inspector's and the tray's one set of actions: a hook, never a leaf.
  "@/components/rnd/lab/use-lab-run-actions",
  // The Lab video workbench (2026-12-10): the layout Image → Video, Text → Video and Video → Video's panes are made of,
  // with its rail and the rail's remembered tab, so it renders where they render, never as a leaf.
  "@/components/rnd/lab/lab-workbench",
  // A tool's source as a value (its key, the Lab take and Run forms, the clip the Video → Video panes share): helpers
  // and a hook the bin, the panes and the stage call, never a leaf.
  "@/components/rnd/lab/use-lab-source",
  // Which Upscale or Video → Video job is open: a hook the shelf and the workbench call, never a leaf.
  "@/components/rnd/lab/use-lab-chain-selection",
  // The Lab viewer (2026-12-10): the picture, zoom, compare and keys the take and the wipe are shown in, so it renders
  // where they render; and the workbench's remembered room (folded columns, widths, tile size), a store its parts read.
  "@/components/rnd/lab/lab-viewer",
  "@/components/rnd/lab/lab-details",
  "@/components/rnd/lab/use-lab-layout",
  // The Runs browser's hooks (posters held as blob URLs, the paged library, the facets): hooks, never leaves.
  "@/components/rnd/lab/take-browser/use-lab-poster",
  "@/components/rnd/lab/take-browser/use-take-library",
  "@/components/rnd/lab/take-browser/use-take-facets",
  // Delete, Restore and Empty Trash: the manifest read, then the one action. A hook, never a leaf.
  "@/components/rnd/lab/take-browser/use-take-delete",
  // The Prism's tensors for one selection, and the take's one loader: a hook and a factory, never leaves.
  "@/components/rnd/lab/viz/use-prism-data",
  // The Telemetry page's header and headline, its charts, and the parts its case files are made of (2026-11-17): the
  // dashboard is built from them, so they render where it renders, never as leaves.
  "@/components/telemetry/telemetry-overview",
  "@/components/telemetry/telemetry-charts",
  "@/components/telemetry/telemetry-kit",
  // The cut's waveforms, read as the server's peaks of the exact bytes (P6): a hook the timeline calls, never a leaf.
  "@/components/editor/use-edit-media",
  // The one waveform drawing the Edit lens's clips and the Film editor's A1 · Clip sound share: its math and its shape
  // are called where they draw, never a leaf.
  "@/components/editor/waveform",
]);

const fragment = Symbol("fragment");
const element = (type, props, key) => ({ type, props: props ?? {}, key });

export async function componentRuntime({ mountEffects = false, memoizeHooks = false, pathname = "/", searchParams = "", clientModules = [], hydrating = false } = {}) {
  const clientModuleSet = new Set([...CLIENT_MODULES, ...clientModules]);
  /*
   * `hydrating` renders as React does on the server and in the pass that
   * hydrates that HTML: an external store reads its SERVER snapshot. React
   * throws there when a store has none, so this does too. finishHydration()
   * is the render React does next, reading the browser's snapshot.
   */
  let serverSnapshots = hydrating;
  const params = new URLSearchParams(searchParams);
  const modules = new Map();
  const instances = new Map();
  const pendingEffects = new Set();
  const navigation = [];
  const router = Object.fromEntries(["push", "replace", "refresh", "back", "forward", "prefetch"]
    .map((method) => [method, (...args) => { navigation.push({ method, args }); }]));
  let rendering = null;
  let visited = null;

  function cell(initial) {
    assert.ok(rendering, "a hook must execute inside a rendered component");
    const index = rendering.cursor++;
    const slots = rendering.slots;
    if (!(index in slots)) slots[index] = typeof initial === "function" ? initial() : initial;
    return [slots[index], (value) => { slots[index] = typeof value === "function" ? value(slots[index]) : value; }];
  }
  function effect(create, dependencies) {
    if (!mountEffects) return;
    const [state] = cell(() => ({ dependencies: undefined, cleanup: null }));
    rendering.effects.add(state);
    if (!dependencies || !state.dependencies
      || dependencies.length !== state.dependencies.length
      || dependencies.some((value, index) => !Object.is(value, state.dependencies[index]))) {
      state.dependencies = dependencies;
      state.create = create;
      pendingEffects.add(state);
    }
  }
  function cleanup(instance) {
    for (const state of instance.effects) {
      pendingEffects.delete(state);
      state.cleanup?.();
    }
  }
  function memo(compute, dependencies) {
    if (!memoizeHooks) return compute();
    const [state] = cell(() => ({ dependencies: undefined, value: undefined }));
    if (!dependencies || !state.dependencies
      || dependencies.length !== state.dependencies.length
      || dependencies.some((value, index) => !Object.is(value, state.dependencies[index]))) {
      state.dependencies = dependencies;
      state.value = compute();
    }
    return state.value;
  }
  const react = {
    useState: cell,
    useRef: (value) => cell(() => ({ current: value }))[0],
    useMemo: memo,
    useCallback: (callback, dependencies) => memo(() => callback, dependencies),
    useEffect: effect,
    useLayoutEffect: effect,
    forwardRef: (render) => (props) => render(props, props.ref),
    /* React.memo only skips re-renders; this harness renders on demand, so the component itself is enough. */
    memo: (component) => component,
    /* An external store is read at render, as React reads it; tests re-render after changing it. */
    useSyncExternalStore: (_subscribe, getSnapshot, getServerSnapshot) => {
      if (!serverSnapshots) return getSnapshot();
      assert.equal(typeof getServerSnapshot, "function", "React throws in a server render when useSyncExternalStore has no getServerSnapshot");
      return getServerSnapshot();
    },
  };

  async function load(specifier) {
    if (modules.has(specifier)) return modules.get(specifier);
    if (specifier === "react") return react;
    if (specifier === "react/jsx-runtime") return { jsx: element, jsxs: element, Fragment: fragment };
    if (specifier === "next/link") return { __esModule: true, default: (props) => element("a", props) };
    if (specifier === "next/navigation") return { useRouter: () => router, usePathname: () => pathname, useSearchParams: () => params };
    if (specifier.startsWith("@/components/") && !clientModuleSet.has(specifier)) {
      // Pure component helpers have no JSX/hooks and use the regular test loader.
      if (specifier.endsWith("render-verbs-watch") || specifier.endsWith("storyboard-sketch-run") || specifier.endsWith("/image-viewer-geometry") || specifier.endsWith("/lab-viewer-geometry") || specifier.endsWith("/investigator-media-selection")) {
        return import(specifier);
      }
      return new Proxy({}, {
        get: (_target, name) => name === "then" ? undefined : name === "__esModule" ? true
          : (props) => element("opaque-component", { ...props, component: `${specifier}:${String(name)}` }),
      });
    }
    if (!clientModuleSet.has(specifier)) return import(specifier);

    const filename = path.join(process.cwd(), `${specifier.slice(2)}${specifier.includes("/use-") ? ".ts" : ".tsx"}`);
    const source = await readFile(filename, "utf8");
    const { outputText } = ts.transpileModule(source, {
      fileName: filename,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        esModuleInterop: true,
      },
    });
    const dependencies = new Map();
    const ast = ts.createSourceFile(filename, outputText, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
    const imports = new Set();
    function visit(node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require"
        && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) imports.add(node.arguments[0].text);
      ts.forEachChild(node, visit);
    }
    visit(ast);
    for (const dependency of imports) {
      const resolved = dependency.startsWith(".")
        ? `@/${path.relative(process.cwd(), path.resolve(path.dirname(filename), dependency)).replace(/\.tsx?$/, "")}`
        : dependency;
      dependencies.set(dependency, await load(resolved));
    }
    const module = { exports: {} };
    const require = (dependency) => {
      assert.ok(dependencies.has(dependency), `unresolved client dependency: ${dependency}`);
      return dependencies.get(dependency);
    };
    new Function("require", "module", "exports", `${outputText}\n//# sourceURL=${pathToFileURL(filename)}`)(require, module, module.exports);
    modules.set(specifier, module.exports);
    return module.exports;
  }

  function expand(node, address) {
    if (node == null || typeof node === "boolean") return null;
    if (Array.isArray(node)) return node.map((child, index) => expand(child, `${address}.${child?.key ?? index}`));
    if (typeof node !== "object") return node;
    // React resets a keyed subtree even when its element type stays the same.
    if (node.key != null) address = `${address}.key:${node.key}`;
    if (typeof node.type === "function") {
      let instance = instances.get(address);
      if (!instance || instance.type !== node.type) {
        if (instance) cleanup(instance);
        instance = { type: node.type, slots: [], cursor: 0, effects: new Set() };
        instances.set(address, instance);
      }
      visited.add(address);
      instance.cursor = 0;
      const previous = rendering;
      rendering = instance;
      let output;
      try { output = node.type(node.props); } finally { rendering = previous; }
      return expand(output, `${address}.rendered`);
    }
    return { ...node, props: { ...node.props, children: expand(node.props.children, `${address}.children`) } };
  }

  return {
    load,
    navigation,
    searchParams: params,
    render: (Component, props) => {
      visited = new Set();
      const tree = expand(element(Component, props), "root");
      for (const [address, instance] of instances) {
        if (!visited.has(address)) {
          cleanup(instance);
          instances.delete(address);
        }
      }
      return tree;
    },
    finishHydration() {
      serverSnapshots = false;
    },
    async flushEffects() {
      const pending = [...pendingEffects];
      pendingEffects.clear();
      for (const state of pending) {
        state.cleanup?.();
        state.cleanup = state.create() ?? null;
      }
      for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
    },
    dispose() {
      for (const instance of instances.values()) cleanup(instance);
      instances.clear();
    },
  };
}

export function renderedNodes(tree, predicate) {
  const result = [];
  function walk(node) {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    if (predicate(node)) result.push(node);
    walk(node.props.children);
  }
  walk(tree);
  return result;
}

export function renderedText(node) {
  if (Array.isArray(node)) return node.map(renderedText).join(" ");
  if (node == null || typeof node === "boolean") return "";
  if (typeof node !== "object") return String(node);
  return renderedText(node.props.children);
}

export function renderedButton(tree, label) {
  const matches = renderedNodes(tree, (node) => node.type === "button"
    && renderedText(node).replace(/\s+/g, " ").trim() === label);
  assert.equal(matches.length, 1, `expected one rendered button ${JSON.stringify(label)}, saw ${matches.length}`);
  return matches[0];
}

export async function clickRendered(button) {
  assert.notEqual(button.props.disabled, true, "the clicked button must be enabled");
  assert.equal(typeof button.props.onClick, "function", "the rendered control must carry its real event callback");
  await button.props.onClick({ preventDefault() {}, stopPropagation() {} });
  // Several production handlers intentionally return void. Drain their awaited
  // fake HTTP responses before inspecting admissions; no clock or GPU wait.
  for (let tick = 0; tick < 8; tick += 1) await new Promise((resolve) => setImmediate(resolve));
}
