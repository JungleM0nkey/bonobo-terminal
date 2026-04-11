import type { GlobalProvider } from "@ladle/react";
import { MantineProvider } from "@mantine/core";
import "@mantine/core/styles.css";
import { createBonoboTheme } from "../src/theme";
import "../src/theme/variables.css";

export const Provider: GlobalProvider = ({ children }) => (
  <MantineProvider theme={createBonoboTheme()} defaultColorScheme="dark">
    {children}
  </MantineProvider>
);
