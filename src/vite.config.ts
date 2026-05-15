import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { federation } from "@module-federation/vite";
import { join, resolve } from "node:path";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";

// Optional HTTPS for the dev origin. When BONOBO_HTTPS=1, we read the
// self-signed cert provisioned by `scripts/ensure-tls.ts` and pass it to
// vite's `server.https`. Required for getDisplayMedia / clipboard / etc.
// when serving from a LAN IP (browsers gate those APIs on secure context).
// Backend stays HTTP on loopback — the proxy below targets localhost:3000
// regardless, since loopback is implicitly a secure context for vite's
// http-proxy-middleware (no cert-verification needed).
const tlsCertPath = join(homedir(), ".bonobo-terminal", "tls", "cert.pem");
const tlsKeyPath = join(homedir(), ".bonobo-terminal", "tls", "key.pem");
const wantHttps = process.env.BONOBO_HTTPS === "1";
const httpsConfig =
  wantHttps && existsSync(tlsCertPath) && existsSync(tlsKeyPath)
    ? { cert: readFileSync(tlsCertPath), key: readFileSync(tlsKeyPath) }
    : undefined;
if (wantHttps && !httpsConfig) {
  console.warn(
    `[vite] BONOBO_HTTPS=1 but cert files missing at ${tlsCertPath}. Run 'bun run scripts/ensure-tls.ts'. Falling back to HTTP.`,
  );
}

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
const liveStylesPath = isLinked ? resolve(realLinkTarget, "src/theme/tokens.css") : "";
const liveAlias = isLinked
  ? [
      { find: "@bonobo/ui/styles.css", replacement: liveStylesPath },
      // Live manifest for the /components viewer — bypasses module federation
      // and the separate :5000 dev server when bonobo-ui is symlinked.
      { find: "@bonobo/ui/federation-manifest", replacement: resolve(realLinkTarget, "src/federation/manifest.dynamic.ts") },
      { find: /^@bonobo\/ui$/, replacement: resolve(realLinkTarget, "src/index.ts") },
    ]
  : [];

// @xterm/headless@6.0.0 ships a broken `module` field that points to
// lib/xterm.mjs (does not exist). Pin the resolution to the real ESM file
// so Vite's dep-scanner stops failing.
const xtermHeadlessAlias = [
  {
    find: /^@xterm\/headless$/,
    replacement: resolve(__dirname, "node_modules/@xterm/headless/lib-headless/xterm-headless.mjs"),
  },
];

// Dev-only assertion: in live-source mode, confirm the aliased styles file has
// the `html, body` base rules. Without them, body background is transparent and
// dark mode renders against the browser default (white), not the theme color.
// See docs/dark-mode-regression-0.7.0.md (Wave 2.A writes these rules).
if (isLinked) {
  const stylesSrc = readFileSync(liveStylesPath, "utf8");
  if (!/html\s*,\s*body/.test(stylesSrc)) {
    throw new Error(
      `[bonobo-terminal] Live-source @bonobo/ui/styles.css (${liveStylesPath}) is missing the \`html, body\` base rule — ` +
        `dark mode will render body as transparent. ` +
        `Pull the latest bonobo-ui or switch back to published @bonobo/ui via \`rm src/node_modules/@bonobo/ui && bun install\`.`,
    );
  }
}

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
      // Disable the entire dts subsystem (fork-dev-worker + :16322 broker +
      // dynamic-remote-type-hints client). With `remotes: {}` static-empty
      // and dynamic remotes loaded at runtime via remoteLoader.ts, there are
      // no types for the plugin to fetch anyway. Leaving it on caused the
      // browser to spam `WebSocket connection to 'ws://127.0.0.1:16322/'
      // failed` + `[ dynamic-remote-type-hints-plugin ] err: [object Event]`
      // on every reconnect attempt — each allocates a WebSocket + console
      // entry, contributing to the cumulative tab freeze.
      dts: false,
    }),
  ],
  resolve: { alias: [...liveAlias, ...xtermHeadlessAlias] },
  // @module-federation/vite emits __mf__virtual modules using top-level await.
  // build.target=esnext only covers prod rollup; dev's dep-optimizer + transform
  // pipeline have their own esbuild targets that must also allow TLA.
  esbuild: { target: "esnext" },
  optimizeDeps: { esbuildOptions: { target: "esnext" } },
  publicDir: "public",
  server: {
    host: "192.168.100.200",
    port: 5173,
    strictPort: true,
    ...(httpsConfig ? { https: httpsConfig } : {}),
    proxy: {
      // Backend matches the vite scheme when BONOBO_HTTPS=1 (server/src/index.ts
      // reads the same cert files and serves TLS on :3000). `secure: false`
      // tells http-proxy-middleware to skip cert verification on the loopback
      // hop — required because our self-signed cert isn't in node's CA store.
      "/api": {
        target: httpsConfig ? "https://localhost:3000" : "http://localhost:3000",
        secure: false,
        changeOrigin: true,
      },
      "/ws": {
        target: httpsConfig ? "wss://localhost:3000" : "ws://localhost:3000",
        ws: true,
        secure: false,
        changeOrigin: true,
      },
      "/branding": {
        target: httpsConfig ? "https://localhost:3000" : "http://localhost:3000",
        secure: false,
        changeOrigin: true,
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
