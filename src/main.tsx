import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider, createTheme } from "@mantine/core";
import "@mantine/core/styles.css";
import { Notifications } from "@mantine/notifications";
import "@mantine/notifications/styles.css";
import "./styles/variables.css";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { App } from "./App";

const theme = createTheme({
  components: {
    Modal: {
      defaultProps: {
        transitionProps: { duration: 80 },
      },
      styles: {
        content: {
          borderRadius: 0,
          border: "1px solid var(--mantine-color-default-border)",
          boxShadow: "0 4px 12px rgba(0, 0, 0, 0.25)",
        },
        header: {
          borderRadius: 0,
          borderBottom: "1px solid var(--mantine-color-default-border)",
          paddingBottom: "8px",
        },
        title: {
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: "11px",
          fontWeight: 600,
          textTransform: "uppercase" as const,
          letterSpacing: "0.5px",
        },
        overlay: {
          backdropFilter: "none",
        },
      },
    },
    Drawer: {
      defaultProps: {
        transitionProps: { duration: 80 },
      },
      styles: {
        content: {
          borderRadius: 0,
        },
        header: {
          borderBottom: "1px solid var(--mantine-color-default-border)",
          paddingBottom: "8px",
        },
        title: {
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: "11px",
          fontWeight: 600,
          textTransform: "uppercase" as const,
          letterSpacing: "0.5px",
        },
      },
    },
    Tooltip: {
      defaultProps: {
        transitionProps: { duration: 0 },
      },
    },
    Accordion: {
      defaultProps: {
        transitionDuration: 80,
      },
    },
    Collapse: {
      defaultProps: {
        transitionDuration: 80,
      },
    },
  },
});

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <MantineProvider defaultColorScheme="dark" theme={theme}>
        <Notifications position="top-right" />
        <App />
      </MantineProvider>
    </ErrorBoundary>
  </StrictMode>
);
