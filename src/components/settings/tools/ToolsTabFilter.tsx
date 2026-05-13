import { TextInput, Select } from "@bonobo/ui";
import { IconSearch } from "@tabler/icons-react";
import classes from "./ToolsTabFilter.module.css";

export type ToolsFilterScope = "all" | "builtin" | "external";

interface ToolsTabFilterProps {
  query: string;
  scope: ToolsFilterScope;
  onQueryChange: (next: string) => void;
  onScopeChange: (next: ToolsFilterScope) => void;
}

const SCOPE_OPTIONS = [
  { value: "all", label: "All" },
  { value: "builtin", label: "Built-in" },
  { value: "external", label: "External" },
];

/** Top-of-toolbox search + scope dropdown. State is owned by the parent
 *  (SettingsDrawer) so both BuiltinToolsSection and ExternalSourceSettings
 *  read the same filter without prop-drilling extra plumbing. */
export function ToolsTabFilter({
  query,
  scope,
  onQueryChange,
  onScopeChange,
}: ToolsTabFilterProps) {
  return (
    <div className={classes.wrap}>
      <div className={classes.inputWrap}>
        <TextInput
          variant="terminal"
          leftSection={<IconSearch size={12} />}
          placeholder="search tools…"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
        />
      </div>
      <Select
        size="xs"
        data={SCOPE_OPTIONS}
        value={scope}
        onChange={(v) => v && onScopeChange(v as ToolsFilterScope)}
        allowDeselect={false}
        w={120}
        styles={{
          input: {
            borderRadius: 0,
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: "11px",
            minHeight: "28px",
            height: "28px",
          },
        }}
      />
    </div>
  );
}
