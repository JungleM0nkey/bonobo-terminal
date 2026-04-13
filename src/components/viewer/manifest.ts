import type { ComponentBundle } from "./remoteLoader";

export type Category = "Inputs" | "Display" | "Layout" | "Status" | "Specialized";
export const CATEGORIES: Category[] = ["Inputs", "Display", "Layout", "Status", "Specialized"];

export function findComponent(
  bundles: ComponentBundle[],
  slug: string,
): ComponentBundle | undefined {
  return bundles.find((c) => c.slug === slug);
}
