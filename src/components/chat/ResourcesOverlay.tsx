import { ResourcesOverlay as BaseResourcesOverlay } from "@bonobo/ui";
import type { ResourcesPayload } from "@bonobo/ui";
import { useUIStore } from "../../stores/uiStore.js";
import { apiFetch } from "../../services/api";
import "./ResourcesOverlay.module.css";

async function fetchMetrics(): Promise<ResourcesPayload> {
  const res = await apiFetch("/api/system/resources");
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return await res.json();
}

export function ResourcesOverlay() {
  const open = useUIStore((s) => s.resourcesOpen);
  const toggle = useUIStore((s) => s.toggleResources);

  return (
    <BaseResourcesOverlay
      open={open}
      onClose={toggle}
      fetchMetrics={fetchMetrics}
    />
  );
}
