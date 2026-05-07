import { lazy, Suspense } from "react";
import { SpikeTerminal } from "./components/spike/SpikeTerminal";

const AppLayout = lazy(() =>
  import("./components/layout/AppLayout").then((m) => ({ default: m.AppLayout })),
);
const ComponentsViewer = lazy(() =>
  import("./components/viewer/ComponentsViewer").then((m) => ({ default: m.ComponentsViewer })),
);

export function App() {
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/spike")) {
    return <SpikeTerminal />;
  }
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/components")) {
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
