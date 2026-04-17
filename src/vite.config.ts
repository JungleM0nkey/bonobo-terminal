import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { federation } from "@module-federation/vite";
import { resolve } from "node:path";
import { existsSync, lstatSync, realpathSync } from "node:fs";

// Live-source mode: when ~/bonobo-terminal/src/node_modules/@bonobo/ui is a symlink
// to ~/bonobo-ui (set up via `ln -sfn ~/bonobo-ui src/node_modules/@bonobo/ui`),
// import directly from src/index.ts so HMR works through the host's Vite. The
// published exports point to dist/bonobo-ui.js, which is bundled — fine for
// production but kills HMR.
//
// Note: bun's normal install also creates a symlink (to ../../../node_modules/.bun/...)
// so we must distinguish by resolving realpath and checking it's NOT inside a
// node_modules/.bun/ tree.
const linkTarget = resolve(__dirname, "node_modules/@bonobo/ui");
const isSymlink = existsSync(linkTarget) && lstatSync(linkTarget).isSymbolicLink();
const resolvedTarget = isSymlink ? realpathSync(linkTarget) : linkTarget;
const isLinked = isSymlink && !resolvedTarget.includes("/node_modules/.bun/");
// Resolve to the real path (e.g. ~/bonobo-ui) so Vite's file watcher sees the
// alias targets as *outside* node_modules. Without this, Vite's default
// node_modules exclusion prevents it from detecting new .stories.tsx files, so
// manifest.dynamic.ts glob never updates without a full server restart.
const realLinkTarget = isLinked ? resolvedTarget : linkTarget;
// Order matters: the styles.css entry must come BEFORE the bare-package match
// so the prefix shortcut doesn't rewrite "@bonobo/ui/styles.css" to
// "<index.ts>/styles.css".
const liveAlias = isLinked
  ? [
      { find: "@bonobo/ui/styles.css", replacement: resolve(realLinkTarget, "src/theme/variables.css") },
      // Live manifest for the /components viewer — bypasses module federation
      // and the separate :5000 dev server when bonobo-ui is symlinked.
      { find: "@bonobo/ui/federation-manifest", replacement: resolve(realLinkTarget, "src/federation/manifest.dynamic.ts") },
      { find: /^@bonobo\/ui$/, replacement: resolve(realLinkTarget, "src/index.ts") },
    ]
  : [];

export default defineConfig(({ command }) => {
  if (isLinked && command === "build") {
    throw new Error(
      "@bonobo/ui is symlinked (live-source dev mode). Refusing to `vite build` against unpublished code. " +
        "Run `rm src/node_modules/@bonobo/ui && bun install` to restore the published version, then retry.",
    );
  }
  if (isLinked) console.warn("[vite] @bonobo/ui live-source mode (symlinked → ~/bonobo-ui/src)");
  return {
  // When symlinked, force the /components viewer into local mode so it reads
  // the live dynamic manifest instead of fetching a published release tag.
  define: {
    "import.meta.env.VITE_BONOBO_UI_LOCAL": JSON.stringify(isLinked ? "1" : ""),
  },
  plugins: [
    react(),
    federation({
      name: "bonobo_terminal_host",
      remotes: {},
      shared: {
        react: { singleton: true, requiredVersion: "^19.0.0" },
        "react-dom": { singleton: true, requiredVersion: "^19.0.0" },
        "@bonobo/ui": { singleton: true },
        "@tabler/icons-react": { singleton: true },
      },
    }),
  ],
  resolve: { alias: liveAlias },
  publicDir: "public",
  server: {
    port: 5173,
    proxy: {
      "/api": "http://localhost:3000",
      "/ws": {
        target: "ws://localhost:3000",
        ws: true,
      },
    },
  },
  build: {
    outDir: "dist",
    target: "esnext",
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes("mermaid")) return "vendor-mermaid";
          if (id.includes("@xterm/xterm") || id.includes("@xterm/addon-fit") || id.includes("@xterm/addon-web-links")) return "vendor-xterm";
          if (id.includes("streamdown")) return "vendor-streamdown";
          if (id.includes("three") || id.includes("3d-force-graph") || id.includes("react-force-graph")) return "vendor-three";
          if (id.includes("@codemirror") || id.includes("@uiw/react-codemirror") || id.includes("@lezer")) return "vendor-codemirror";
        },
      },
    },
  },
  };
});
