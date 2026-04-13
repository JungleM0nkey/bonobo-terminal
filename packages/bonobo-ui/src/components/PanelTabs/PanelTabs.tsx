import type { ReactNode } from "react";
import { Tabs } from "@mantine/core";
import classes from "./PanelTabs.module.css";

export interface PanelTabsProps {
  value: string;
  onChange: (next: string | null) => void;
  children: ReactNode;
}

export interface PanelTabsListProps {
  actions?: ReactNode;
  children: ReactNode;
}

export interface PanelTabsTabProps {
  value: string;
  icon?: ReactNode;
  indicator?: boolean;
  children: ReactNode;
}

export interface PanelTabsPanelProps {
  value: string;
  children: ReactNode;
}

export interface PanelTabsActionsProps {
  divider?: boolean;
  children: ReactNode;
}

function PanelTabsRoot({ value, onChange, children }: PanelTabsProps) {
  return (
    <Tabs value={value} onChange={onChange} classNames={{ root: classes.root }} keepMounted={false}>
      {children}
    </Tabs>
  );
}

function PanelTabsList({ actions, children }: PanelTabsListProps) {
  return (
    <Tabs.List className={classes.list}>
      <div className={classes.tabs}>{children}</div>
      {actions && <div className={classes.actionsGroup}>{actions}</div>}
    </Tabs.List>
  );
}

function PanelTabsTab({ value, icon, indicator, children }: PanelTabsTabProps) {
  return (
    <Tabs.Tab
      value={value}
      leftSection={icon}
      className={classes.tab}
      data-indicator={indicator || undefined}
    >
      {children}
    </Tabs.Tab>
  );
}

function PanelTabsPanel({ value, children }: PanelTabsPanelProps) {
  return (
    <Tabs.Panel value={value} className={classes.panel}>
      {children}
    </Tabs.Panel>
  );
}

function PanelTabsActions({ divider, children }: PanelTabsActionsProps) {
  return (
    <div className={[classes.actions, divider ? classes.actionsDivider : ""].filter(Boolean).join(" ")}>
      {children}
    </div>
  );
}

export const PanelTabs = Object.assign(PanelTabsRoot, {
  List: PanelTabsList,
  Tab: PanelTabsTab,
  Panel: PanelTabsPanel,
  Actions: PanelTabsActions,
});
