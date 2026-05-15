import { TextInput } from "@bonobo/ui";
import { IconSearch } from "@tabler/icons-react";
import classes from "./ToolsTabFilter.module.css";

/** Scope of toolbox content. Owned by the parent (SettingsDrawer) and now
 *  driven by the panel's sub-tab bar; the type is still re-exported because
 *  `<BuiltinToolsSection>` and `<ExternalSourceSettings>` filter on it. */
export type ToolsFilterScope = "all" | "builtin" | "external";

interface ToolsTabFilterProps {
  query: string;
  onQueryChange: (next: string) => void;
}

/** Top-of-toolbox search field. The scope picker that lived here previously
 *  was promoted to a `<Tabs.List>` at the panel header (matching the Network
 *  tab pattern), leaving this component as a pure search bar. */
export function ToolsTabFilter({ query, onQueryChange }: ToolsTabFilterProps) {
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
    </div>
  );
}
