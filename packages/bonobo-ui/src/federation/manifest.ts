export type { Category, ComponentBundle, ComponentExampleBundle } from "./types";
export { components } from "./manifest.generated";

declare const __BONOBO_UI_VERSION__: string;
export const version: string =
  typeof __BONOBO_UI_VERSION__ !== "undefined" ? __BONOBO_UI_VERSION__ : "unknown";
