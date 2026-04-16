import { AppLayout } from "./components/layout/AppLayout";
import { ComponentsViewer } from "./components/viewer/ComponentsViewer";

export function App() {
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/components")) {
    return <ComponentsViewer />;
  }
  return <AppLayout />;
}
