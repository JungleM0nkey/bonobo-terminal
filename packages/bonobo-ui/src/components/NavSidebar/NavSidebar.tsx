import type { ReactNode } from "react";
import { TextInput } from "@mantine/core";
import { IconSearch } from "@tabler/icons-react";
import classes from "./NavSidebar.module.css";

export interface NavSidebarItem {
  id: string;
  label: ReactNode;
  href?: string;
  tag?: ReactNode;
  dimmed?: boolean;
}

export interface NavSidebarGroup {
  label: ReactNode;
  items: NavSidebarItem[];
}

export interface NavSidebarFilter {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
}

export interface NavSidebarProps {
  header?: ReactNode;
  filter?: NavSidebarFilter;
  groups: NavSidebarGroup[];
  activeId?: string | null;
  onSelect?: (id: string) => void;
}

export function NavSidebar({ header, filter, groups, activeId, onSelect }: NavSidebarProps) {
  return (
    <nav className={classes.root}>
      {header && <div className={classes.header}>{header}</div>}
      {filter && (
        <div className={classes.filter}>
          <TextInput
            size="xs"
            value={filter.value}
            onChange={(e) => filter.onChange(e.currentTarget.value)}
            placeholder={filter.placeholder ?? "Filter..."}
            leftSection={<IconSearch size={12} />}
          />
        </div>
      )}
      <div className={classes.scroll}>
        {groups.map((group, gi) => (
          <div key={gi} className={classes.group}>
            <div className={classes.groupLabel}>{group.label}</div>
            <ul className={classes.list}>
              {group.items.map((item) => {
                const isActive = item.id === activeId;
                const className = [
                  classes.item,
                  isActive ? classes.itemActive : "",
                  item.dimmed ? classes.itemDimmed : "",
                ]
                  .filter(Boolean)
                  .join(" ");
                const content = (
                  <>
                    <span className={classes.itemLabel}>{item.label}</span>
                    {item.tag && <span className={classes.itemTag}>{item.tag}</span>}
                  </>
                );
                return (
                  <li key={item.id}>
                    {item.href ? (
                      <a
                        className={className}
                        href={item.href}
                        onClick={(e) => {
                          if (onSelect) {
                            e.preventDefault();
                            onSelect(item.id);
                          }
                        }}
                      >
                        {content}
                      </a>
                    ) : (
                      <button
                        type="button"
                        className={className}
                        onClick={() => onSelect?.(item.id)}
                      >
                        {content}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
