import { lazy, Suspense } from "react";
import { SpikeTerminal } from "./components/spike/SpikeTerminal";
import { PreviewTerminal } from "./components/spike/PreviewTerminal";

const AppLayout = lazy(() =>
  import("./components/layout/AppLayout").then((m) => ({ default: m.AppLayout })),
);
const ComponentsViewer = lazy(() =>
  import("./components/viewer/ComponentsViewer").then((m) => ({ default: m.ComponentsViewer })),
);

export function App() {
  const path = typeof window !== "undefined" ? window.location.pathname : "";
  if (path.startsWith("/preview-terminal")) {
    return <PreviewTerminal />;
  }
  if (path.startsWith("/spike")) {
    return <SpikeTerminal />;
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
