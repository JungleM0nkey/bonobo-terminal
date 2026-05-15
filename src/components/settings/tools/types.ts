/**
 * Shared types for the toolbox settings tab. Lives in its own file so the
 * legacy `ToolRow.tsx` can be deleted without breaking BuiltinToolRow's type
 * imports.
 */

export type Availability = "always" | "triggered" | "conditional" | "discoverable";

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
  [key: string]: unknown;
}

export interface EnrichedTool {
  name: string;
  title?: string;
  description: string;
  riskTier: "read" | "write" | "execute" | "destructive";
  category: string;
  categoryLabel: string;
  triggerKeywords: string[];
  availability: Availability;
  inputSchema: Record<string, unknown>;
  estimatedTokens: number;
  enabled: boolean;
  toggleable: boolean;
  deprecated?: boolean;
  annotations?: ToolAnnotations;
}
