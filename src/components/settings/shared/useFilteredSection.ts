import { useMemo, useState } from "react";

/**
 * Shared collapsed-state + filter coordination for tree-style settings sections.
 *
 * Each section in the toolbox tab (and other settings tabs that participate in
 * the global filter) repeats the same pattern: own a local `collapsed`
 * boolean that the user toggles via the chevron, but force the section open
 * whenever a filter query produces matches so the matches stay visible
 * without manual interaction. Once the filter clears, the user's last manual
 * collapsed state restores.
 *
 * Usage:
 *   const { filtered, forceOpen, collapsed, toggle } = useFilteredSection(
 *     items, filterQuery, (item, q) => item.name.toLowerCase().includes(q),
 *   );
 *   <ConfigSection
 *     collapsed={collapsed}
 *     onToggleCollapse={toggle}
 *     ... />
 *
 * The hook returns `collapsed` already reconciled with `forceOpen` — callers
 * pass it directly to `<ConfigSection>` without the `forceOpen ? false : ...`
 * conditional that was repeated across every section component.
 */
export function useFilteredSection<T>(
  items: T[],
  filterQuery: string,
  matchFn: (item: T, q: string) => boolean,
  initialCollapsed = false,
): {
  filtered: T[];
  forceOpen: boolean;
  /** Already reconciled with `forceOpen` — pass directly to ConfigSection. */
  collapsed: boolean;
  toggle: () => void;
} {
  const [userCollapsed, setUserCollapsed] = useState(initialCollapsed);

  const q = filterQuery.trim().toLowerCase();
  const filtered = useMemo(
    () => (q ? items.filter((item) => matchFn(item, q)) : items),
    // matchFn is intentionally NOT in deps — callers pass an inline arrow
    // and we'd churn every render. Treat it as referentially stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, q],
  );
  const forceOpen = q !== "" && filtered.length > 0;

  return {
    filtered,
    forceOpen,
    collapsed: forceOpen ? false : userCollapsed,
    toggle: () => setUserCollapsed((v) => !v),
  };
}
