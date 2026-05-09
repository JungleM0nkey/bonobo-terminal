import { McpServerPicker as BaseMcpServerPicker } from "@bonobo/ui";
import type { McpServerCardData } from "@bonobo/ui";
import { apiFetch } from "../../../services/api";
import { toMcp2cliTransport } from "../../../services/slashCommands";

export function McpServerPicker({ servers }: { servers: McpServerCardData[] }) {
  const handleRegister = async (server: McpServerCardData) => {
    const res = await apiFetch("/api/system/cli-tools/sources", {
      method: "POST",
      body: JSON.stringify({
        name: server.name,
        url: server.url,
        transport: toMcp2cliTransport(server.transport),
      }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
      throw new Error(data.error ?? `HTTP ${res.status}`);
    }
  };

  return <BaseMcpServerPicker servers={servers} onRegister={handleRegister} />;
}
