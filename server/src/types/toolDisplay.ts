import type { Availability } from "../config/toolDisplay.js";
import type { ToolAnnotations } from "./index.js";

export type { Availability };

export interface EnrichedTool {
  name: string;
  title?: string;
  description: string;
  riskTier: "read" | "write" | "execute" | "destructive";
  category: string;
  categoryLabel: string;
  triggerKeywords: string[];       // empty for always-on / discoverable
  availability: Availability;
  inputSchema: Record<string, unknown>;   // JSON Schema (tool.parameters verbatim)
  estimatedTokens: number;
  enabled: boolean;
  toggleable: boolean;
  deprecated?: boolean;
  annotations?: ToolAnnotations;
}

export interface ToolCategoryMeta {
  id: string;
  label: string;
  order: number;
}

export interface ToolCatalogResponse {
  tools: EnrichedTool[];
  categories: ToolCategoryMeta[];
  disabledTools: string[];
}
