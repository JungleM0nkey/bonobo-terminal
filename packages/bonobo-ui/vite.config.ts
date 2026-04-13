import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import dts from "vite-plugin-dts";
import { resolve } from "path";

export default defineConfig({
  plugins: [
    react(),
    dts({ include: ["src"], rollupTypes: true }),
  ],
  build: {
    lib: {
      entry: resolve(__dirname, "src/index.ts"),
      formats: ["es"],
      fileName: "bonobo-ui",
    },
    rollupOptions: {
      external: [
        "react",
        "react-dom",
        "react/jsx-runtime",
        "@mantine/core",
        "@mantine/hooks",
        "@tabler/icons-react",
        "streamdown",
        "streamdown/styles.css",
        "mermaid",
        "shiki",
        "@xyflow/react",
        "@xterm/xterm",
        "@xterm/addon-search",
        "simple-icons",
      ],
    },
    cssCodeSplit: false,
  },
});
