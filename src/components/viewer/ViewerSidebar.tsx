import { useMemo, useState } from "react";
import { NavSidebar, type NavSidebarGroup } from "@bonobo/ui";
import { CATEGORIES, type Category } from "./manifest";
import type { ComponentBundle } from "./remoteLoader";
import styles from "./viewer.module.css";

interface Props {
  activeSlug: string | null;
  onSelect: (slug: string) => void;
  bundles: ComponentBundle[];
}

export function ViewerSidebar({ activeSlug, onSelect, bundles }: Props) {
  const [filter, setFilter] = useState("");

  const groups = useMemo<NavSidebarGroup[]>(() => {
    const needle = filter.trim().toLowerCase();
    const filtered = needle
      ? bundles.filter((c) => c.name.toLowerCase().includes(needle))
      : bundles;
    const byCategory = new Map<Category, ComponentBundle[]>();
    for (const category of CATEGORIES) byCategory.set(category, []);
    for (const entry of filtered) {
      byCategory.get(entry.category as Category)?.push(entry);
    }
    return CATEGORIES.map((category) => {
      const items = (byCategory.get(category) ?? []).sort((a, b) =>
        a.name.localeCompare(b.name),
      );
      return {
        label: category,
        items: items.map((entry) => ({
          id: entry.slug,
          label: entry.name,
          href: `/components/${entry.slug}`,
          tag: entry.examples.length === 0 ? "todo" : undefined,
          dimmed: entry.examples.length === 0,
        })),
      };
    });
  }, [filter, bundles]);

  return (
    <NavSidebar
      header={
        <div className={styles.sidebarHeader}>
          <span className={styles.sidebarTitle}>@bonobo/ui</span>
          <a className={styles.sidebarBack} href="/">Back</a>
        </div>
      }
      filter={{ value: filter, onChange: setFilter, placeholder: "Filter components..." }}
      groups={groups}
      activeId={activeSlug}
      onSelect={onSelect}
    />
  );
}
