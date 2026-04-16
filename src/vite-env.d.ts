/// <reference types="vite/client" />

declare module "*.module.css" {
  const classes: Record<string, string>;
  export default classes;
}

// Resolved at dev time by a Vite alias to `~/bonobo-ui/src/federation/manifest.dynamic.ts`.
// Not a runtime export of the published `@bonobo/ui` package.
declare module "@bonobo/ui/federation-manifest" {
  export const components: Array<{
    slug: string;
    name: string;
    category: "Inputs" | "Display" | "Layout" | "Status" | "Specialized";
    description: string;
    examples: Array<{ name: string; source: string; render: () => unknown }>;
  }>;
  export const version: string;
}
