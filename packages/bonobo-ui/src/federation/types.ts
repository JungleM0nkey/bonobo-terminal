import type { ReactNode } from "react";

export type Category = "Inputs" | "Display" | "Layout" | "Status" | "Specialized";

export interface ComponentExampleBundle {
  name: string;
  render: () => ReactNode;
  source: string;
}

export interface ComponentBundle {
  slug: string;
  name: string;
  category: Category;
  description: string;
  examples: ComponentExampleBundle[];
}
