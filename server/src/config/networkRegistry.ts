export interface NetworkService {
  name: string;
  port: number;
  /** "http" | "mcp-streamable-http" — defaults to "http" */
  protocol?: string;
  /** Path for HTTP health check, e.g. "/health" */
  healthPath?: string;
  /** Path to OpenAPI/Swagger spec (enables ocli profile suggestions). */
  apiSpecPath?: string;
  /** Human-readable API type label, e.g. "Gitea REST API". */
  apiLabel?: string;
}

export interface NetworkHost {
  id: string;
  label: string;
  hostname: string;
  role: string;
  os?: string;
  hardware?: string;
  services: NetworkService[];
}

export const NETWORK_HOSTS: NetworkHost[] = [
  {
    id: "local",
    label: "Local Workstation",
    hostname: "localhost",
    role: "workstation",
    os: "Ubuntu 25.10",
    hardware: "16 threads, 92GB RAM, RTX 5070 Ti 16GB",
    services: [],
  },
  {
    id: "melmbox",
    label: "Melmbox",
    hostname: "192.168.30.50",
    role: "inference-server",
    os: "NixOS 25.05",
    hardware: "AMD Ryzen 7 5700X, 32GB RAM, RTX 4070 Ti SUPER 16GB",
    services: [
      { name: "Ollama", port: 11434, healthPath: "/api/tags" },
      { name: "MindBase", port: 18003, healthPath: "/health" },
      { name: "Meilisearch", port: 7700, healthPath: "/health", apiSpecPath: "/openapi.json", apiLabel: "Meilisearch Search API" },
      { name: "Crawl4AI", port: 11235, healthPath: "/health" },
      { name: "ComfyUI (LTX-Video)", port: 8188, healthPath: "/system_stats" },
    ],
  },
  {
    id: "raidbox",
    label: "Raidbox",
    hostname: "192.168.20.2",
    role: "network-appliance",
    services: [
      { name: "Gitea", port: 3032, healthPath: "/api/v1/version", apiSpecPath: "/swagger.v1.json", apiLabel: "Gitea REST API" },
      { name: "SearXNG MCP", port: 3000, protocol: "mcp-streamable-http", healthPath: "/mcp" },
    ],
  },
];
