import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MantineProvider } from "@mantine/core";
import "@mantine/core/styles.css";
import { Notifications } from "@mantine/notifications";
import "@mantine/notifications/styles.css";
import { ErrorBoundary, createBonoboTheme } from "@bonobo/ui";
import "@bonobo/ui/styles.css";
import { App } from "./App";

const theme = createBonoboTheme();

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
