import { Children, useMemo, useRef, type ReactNode } from "react";
import { TabBarContext, useTabBarContext } from "./tabBarContext";
import { useTabBarDrag } from "./useTabBarDrag";
import { useCompactMode } from "./useCompactMode";
import classes from "./TabBar.module.css";

export interface TabBarProps {
  /** Active tab id. */
  value: string;
  /** Called when the user activates a tab (click or drag-tap). */
  onChange: (id: string) => void;
  /** Ordered tab ids. Drives drag-reorder math. */
  order: string[];
  /** Called with the new ordered ids after a drag-reorder gesture. */
  onReorder: (ids: string[]) => void;
  children: ReactNode;
}

export interface TabBarListProps {
  /** Right-slot content (action icons for the active tab, etc.). */
  actions?: ReactNode;
  children: ReactNode;
}

export interface TabBarTabProps {
  value: string;
  icon?: ReactNode;
  /** Whether to show the small dot indicator (e.g. new activity). */
  indicator?: boolean;
  children: ReactNode;
}

export interface TabBarPanelProps {
  value: string;
  children: ReactNode;
  /** Skip rendering when not active. Default: keep mounted (matches Radix). */
  unmountOnHide?: boolean;
}

function TabBarRoot({ value, onChange, order, onReorder, children }: TabBarProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const drag = useTabBarDrag({
    ids: order,
    onReorder,
    onActivate: onChange,
    containerRef,
  });

  const ctx = useMemo(
    () => ({
      value,
      onChange,
      draggingId: drag.draggingId,
      dropTargetId: drag.dropTargetId,
      dropSide: drag.dropSide,
      onTabPointerDown: drag.onTabPointerDown,
    }),
    [value, onChange, drag.draggingId, drag.dropTargetId, drag.dropSide, drag.onTabPointerDown],
  );

  // Stash the container ref on context via a side channel: a child List will
  // read it through useTabBarList. We attach via DOM ref forwarding through
  // a wrapper div the List renders. Avoid threading the ref through context
  // — keep context minimal — and instead let the List own its own scroll
  // container ref. The drag hook only needs *any* ancestor; we attach below.
  return (
    <TabBarContext.Provider value={ctx}>
      <div ref={containerRef} className={classes.root}>
        {children}
      </div>
    </TabBarContext.Provider>
  );
}

function TabBarList({ actions, children }: TabBarListProps) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Children is always a flat list of <TabBar.Tab>s (possibly with `null`
  // entries for hidden tabs); React.Children.count handles both shapes.
  const tabCount = Children.count(children);
  const compact = useCompactMode(scrollerRef, tabCount);

  return (
    <div className={classes.bar}>
      <div
        ref={scrollerRef}
        className={`${classes.tabs} bonobo-scrollbar-hidden`}
        data-compact={compact || undefined}
      >
        {children}
      </div>
      {actions && <div className={classes.actions}>{actions}</div>}
    </div>
  );
}

function TabBarTab({ value, icon, indicator, children }: TabBarTabProps) {
  const ctx = useTabBarContext();
  const isActive = ctx.value === value;
  const isDragging = ctx.draggingId === value;
  const dropSide = ctx.dropTargetId === value ? ctx.dropSide : null;

  return (
    <div
      className={classes.tabWrapper}
      data-tab-id={value}
      data-drop-left={dropSide === "left" || undefined}
      data-drop-right={dropSide === "right" || undefined}
      onPointerDown={(e) => ctx.onTabPointerDown(e, value)}
    >
      <button
        type="button"
        className={classes.tab}
        data-active={isActive || undefined}
        data-dragging={isDragging || undefined}
        onClick={() => {
          // The drag hook only fires onActivate via the pointerup safety net
          // when capture was activated. For a normal click without movement,
          // the button's onClick reaches us here.
          if (!ctx.draggingId) ctx.onChange(value);
        }}
        title={typeof children === "string" ? children : undefined}
      >
        {icon && <span className={classes.tabIcon}>{icon}</span>}
        <span className={classes.tabLabel}>{children}</span>
        {indicator && <span className={classes.indicator} aria-hidden="true" />}
      </button>
    </div>
  );
}

function TabBarPanel({ value, children, unmountOnHide }: TabBarPanelProps) {
  const ctx = useTabBarContext();
  const isActive = ctx.value === value;
  if (unmountOnHide && !isActive) return null;
  return (
    <div role="tabpanel" hidden={!isActive} className={classes.panel}>
      {children}
    </div>
  );
}

export const TabBar = Object.assign(TabBarRoot, {
  List: TabBarList,
  Tab: TabBarTab,
  Panel: TabBarPanel,
});
