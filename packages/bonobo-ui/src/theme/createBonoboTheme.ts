import { createTheme, type MantineThemeOverride } from "@mantine/core";

export interface BonoboThemeOptions {
  /** Override transition duration for all components (default: 80ms) */
  transitionDuration?: number;
}

/**
 * Create a Mantine theme configured with Bonobo UI defaults.
 *
 * Usage:
 * ```tsx
 * import { createBonoboTheme } from "@bonobo/ui";
 * <MantineProvider theme={createBonoboTheme()}>
 * ```
 *
 * You can merge with your own overrides:
 * ```tsx
 * import { createTheme, mergeThemeOverrides } from "@mantine/core";
 * const theme = mergeThemeOverrides(createBonoboTheme(), createTheme({ primaryColor: "violet" }));
 * ```
 */
export function createBonoboTheme(options: BonoboThemeOptions = {}): MantineThemeOverride {
  const duration = options.transitionDuration ?? 80;

  return createTheme({
    components: {
      Modal: {
        defaultProps: {
          transitionProps: { duration },
        },
        styles: {
          content: {
            borderRadius: 0,
            border: "1px solid var(--mantine-color-default-border)",
            boxShadow: "0 4px 12px rgba(0, 0, 0, 0.25)",
          },
          header: {
            borderRadius: 0,
            borderBottom: "1px solid var(--mantine-color-default-border)",
            paddingBottom: "8px",
          },
          title: {
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: "11px",
            fontWeight: 600,
            textTransform: "uppercase" as const,
            letterSpacing: "0.5px",
          },
          overlay: {
            backdropFilter: "none",
          },
        },
      },
      Drawer: {
        defaultProps: {
          transitionProps: { duration },
        },
        styles: {
          content: {
            borderRadius: 0,
          },
          header: {
            borderBottom: "1px solid var(--mantine-color-default-border)",
            paddingBottom: "8px",
          },
          title: {
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: "11px",
            fontWeight: 600,
            textTransform: "uppercase" as const,
            letterSpacing: "0.5px",
          },
        },
      },
      Tooltip: {
        defaultProps: {
          transitionProps: { duration: 0 },
        },
      },
      Accordion: {
        defaultProps: {
          transitionDuration: duration,
        },
      },
      Collapse: {
        defaultProps: {
          transitionDuration: duration,
        },
      },
    },
  });
}
