import { lazy, Suspense } from "react";
import { PreviewTerminal } from "./components/preview/PreviewTerminal";

const AppLayout = lazy(() =>
  import("./components/layout/AppLayout").then((m) => ({ default: m.AppLayout })),
);
const ComponentsViewer = lazy(() =>
  import("./components/viewer/ComponentsViewer").then((m) => ({ default: m.ComponentsViewer })),
);

export function App() {
  const path = typeof window !== "undefined" ? window.location.pathname : "";
  // /preview-terminal — debug surface that mounts the production TerminalView
  // outside AppLayout. Hits the real /ws/terminal/ route via the Vite proxy.
  if (path.startsWith("/preview-terminal")) {
    return <PreviewTerminal />;
  }
  if (path.startsWith("/components")) {
    return (
      <Suspense fallback={null}>
        <ComponentsViewer />
      </Suspense>
    );
  }
  return (
    <Suspense fallback={null}>
      <AppLayout />
    </Suspense>
  );
}
