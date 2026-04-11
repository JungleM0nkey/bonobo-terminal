import { IconMoon, IconSun } from "@tabler/icons-react";
import {
  ActionIcon,
  useComputedColorScheme,
  useMantineColorScheme,
  Tooltip,
} from "@mantine/core";

export function ThemeToggle() {
  const { setColorScheme } = useMantineColorScheme();
  const computedColorScheme = useComputedColorScheme("dark", {
    getInitialValueInEffect: true,
  });

  const isDark = computedColorScheme === "dark";

  return (
    <Tooltip label={isDark ? "Light mode" : "Dark mode"}>
      <ActionIcon
        onClick={() => setColorScheme(isDark ? "light" : "dark")}
        variant="subtle"
        size="lg"
        aria-label="Toggle color scheme"
      >
        {isDark ? <IconSun size={18} stroke={1.5} /> : <IconMoon size={18} stroke={1.5} />}
      </ActionIcon>
    </Tooltip>
  );
}
