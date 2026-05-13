import "./utils/cryptoPolyfill";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BonoboProvider, ErrorBoundary, NotificationsHost } from "@bonobo/ui";
import "@bonobo/ui/styles.css";
import "./index.css";
import "./styles/treeBranchVars.module.css";
import { App } from "./App";

const root = document.getElementById("root");
if (!root) throw new Error("Root element not found");

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <BonoboProvider colorScheme="dark">
        <NotificationsHost position="top-right" />
        <App />
      </BonoboProvider>
    </ErrorBoundary>
  </StrictMode>
);
