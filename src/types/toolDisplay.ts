export type Availability = "always" | "triggered" | "conditional" | "discoverable";

export interface EnrichedTool {
  name: string;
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
}
