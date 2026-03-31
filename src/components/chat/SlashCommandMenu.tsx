import { useEffect, useState, useCallback, useRef, forwardRef, useImperativeHandle } from "react";
import { Box, Text } from "@mantine/core";
import { SLASH_COMMANDS, fetchPresets, getCachedPresets } from "../../services/slashCommands";
import classes from "./SlashCommandMenu.module.css";

export interface SlashCommandMenuHandle {
  handleKeyDown: (e: React.KeyboardEvent) => boolean;
}

interface SlashCommandMenuProps {
  input: string;
  onSelect: (value: string) => void;
  visible: boolean;
}

interface MenuItem {
  value: string;
  label: string;
  description?: string;
}

export const SlashCommandMenu = forwardRef<SlashCommandMenuHandle, SlashCommandMenuProps>(function SlashCommandMenu({ input, onSelect, visible }, ref) {
  const [items, setItems] = useState<MenuItem[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const menuRef = useRef<HTMLDivElement>(null);

  // Build menu items based on current input
  useEffect(() => {
    if (!visible) {
      setItems([]);
      return;
    }

    const trimmed = input.trimStart();
    const spaceIdx = trimmed.indexOf(" ");

    if (spaceIdx === -1) {
      // Typing a command name — filter commands
      const filter = trimmed.toLowerCase();
      const matches = SLASH_COMMANDS.filter((c) => c.name.startsWith(filter));
      setItems(matches.map((c) => ({
        value: c.name,
        label: c.name,
        description: c.description,
      })));
      setSelectedIndex(0);
    } else {
      // Typing args — show options for the command
      const cmdName = trimmed.slice(0, spaceIdx).toLowerCase();
      const argText = trimmed.slice(spaceIdx + 1).toLowerCase();
      const cmd = SLASH_COMMANDS.find((c) => c.name === cmdName);

      if (cmd?.getOptions) {
        // Load options (async)
        let cancelled = false;
        (async () => {
          // Ensure presets are loaded
          if (getCachedPresets().length === 0) await fetchPresets();
          const options = await cmd.getOptions!();
          if (cancelled) return;
          const filtered = argText
            ? options.filter((o) =>
                o.value.toLowerCase().includes(argText) ||
                o.label.toLowerCase().includes(argText)
              )
            : options;
          setItems(filtered.map((o) => ({
            value: `${cmdName} ${o.value}`,
            label: o.value,
            description: o.label + (o.description ? ` — ${o.description}` : ""),
          })));
          setSelectedIndex(0);
        })();
        return () => { cancelled = true; };
      } else {
        setItems([]);
      }
    }
  }, [input, visible]);

  // Scroll selected item into view when navigating with keyboard
  useEffect(() => {
    if (!menuRef.current) return;
    const selected = menuRef.current.querySelector("[data-selected]");
    if (selected) {
      (selected as HTMLElement).scrollIntoView({ block: "nearest" });
    }
  }, [selectedIndex]);

  // Keyboard navigation — exposed via data attribute for parent to call
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (!visible || items.length === 0) return false;

      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIndex((i) => (i > 0 ? i - 1 : items.length - 1));
        return true;
      }
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIndex((i) => (i < items.length - 1 ? i + 1 : 0));
        return true;
      }
      if (e.key === "Tab" || e.key === "Enter") {
        if (items[selectedIndex]) {
          e.preventDefault();
          onSelect(items[selectedIndex].value);
          return true;
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        onSelect(""); // signal close
        return true;
      }
      return false;
    },
    [visible, items, selectedIndex, onSelect],
  );

  // Expose handleKeyDown via imperative handle
  useImperativeHandle(ref, () => ({
    handleKeyDown,
  }), [handleKeyDown]);

  if (!visible || items.length === 0) return null;

  return (
    <Box ref={menuRef} className={classes.menu} data-slash-menu>
      {items.map((item, i) => (
        <Box
          key={item.value}
          className={classes.item}
          data-selected={i === selectedIndex || undefined}
          onMouseEnter={() => setSelectedIndex(i)}
          onMouseDown={(e) => {
            e.preventDefault(); // prevent blur
            onSelect(item.value);
          }}
        >
          <Text size="xs" fw={600} className={classes.itemLabel}>{item.label}</Text>
          {item.description && (
            <Text size="xs" c="dimmed" truncate className={classes.itemDesc}>{item.description}</Text>
          )}
        </Box>
      ))}
    </Box>
  );
});
