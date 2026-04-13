import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { federation } from "@module-federation/vite";

export default defineConfig({
  plugins: [
    react(),
    federation({
      name: "bonobo_terminal_host",
      remotes: {},
      shared: {
        react: { singleton: true, requiredVersion: "^19.0.0" },
        "react-dom": { singleton: true, requiredVersion: "^19.0.0" },
        "@mantine/core": { singleton: true },
        "@mantine/hooks": { singleton: true },
        "@tabler/icons-react": { singleton: true },
      },
    }),
  ],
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
        manualChunks(id) {
          if (id.includes("mermaid")) return "vendor-mermaid";
          if (id.includes("@mantine/core") || id.includes("@mantine/hooks")) return "vendor-mantine";
          if (id.includes("@xterm/xterm") || id.includes("@xterm/addon-fit") || id.includes("@xterm/addon-web-links")) return "vendor-xterm";
          if (id.includes("streamdown")) return "vendor-streamdown";
          if (id.includes("three") || id.includes("3d-force-graph") || id.includes("react-force-graph")) return "vendor-three";
          if (id.includes("@codemirror") || id.includes("@uiw/react-codemirror") || id.includes("@lezer")) return "vendor-codemirror";
        },
      },
    },
  },
});
