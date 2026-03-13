import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider, createTheme } from "@mantine/core";
import "@mantine/core/styles.css";
import { Notifications } from "@mantine/notifications";
import "@mantine/notifications/styles.css";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { App } from "./App";

const theme = createTheme({
  components: {
    Modal: {
      defaultProps: {
        transitionProps: { duration: 80 },
      },
    },
    Drawer: {
      defaultProps: {
        transitionProps: { duration: 80 },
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

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MantineProvider defaultColorScheme="dark" theme={theme}>
      <Notifications position="top-right" />
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </MantineProvider>
  </StrictMode>
);
