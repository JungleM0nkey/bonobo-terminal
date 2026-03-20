import { useEffect } from "react";
import { Accordion, Drawer, PasswordInput } from "@mantine/core";
import {
  IconCpu,
  IconKey,
  IconPlug,
  IconTerminal2,
  IconCode,
} from "@tabler/icons-react";
import { ModelPanel } from "./ModelPanel";
import { McpServerSettings } from "./McpServerSettings";
import { SshSettings } from "./SshSettings";
import { CliToolSettings } from "./CliToolSettings";
import { useAppStore } from "../../stores/appStore";

export function SettingsDrawer() {
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const toggleSettings = useAppStore((s) => s.toggleSettings);
  const authToken = useAppStore((s) => s.authToken);
  const setAuthToken = useAppStore((s) => s.setAuthToken);

  // Open settings drawer when auth is required (401 from any API call)
  // Guard: only open, never close — prevents toggling closed when
  // child components trigger 401s on mount
  useEffect(() => {
    const handler = () => {
      if (!useAppStore.getState().settingsOpen) {
        toggleSettings();
      }
    };
    window.addEventListener("ta:auth-required", handler);
    return () => window.removeEventListener("ta:auth-required", handler);
  }, [toggleSettings]);

  return (
    <Drawer
      opened={settingsOpen}
      onClose={toggleSettings}
      title="Settings"
      position="right"
      size="md"
    >
      <Accordion
        multiple
        defaultValue={["model"]}
        variant="separated"
        radius="sm"
      >
        <Accordion.Item value="model">
          <Accordion.Control icon={<IconCpu size={18} />}>
            LLM Inference
          </Accordion.Control>
          <Accordion.Panel>
            <ModelPanel />
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="auth">
          <Accordion.Control icon={<IconKey size={18} />}>
            Auth
          </Accordion.Control>
          <Accordion.Panel>
            <PasswordInput
              label="Auth Token"
              description="Bearer token from server console or .auth-token file"
              value={authToken}
              onChange={(e) => setAuthToken(e.currentTarget.value)}
              placeholder="Paste token here"
            />
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="mcp">
          <Accordion.Control icon={<IconPlug size={18} />}>
            MCP Servers
          </Accordion.Control>
          <Accordion.Panel>
            <McpServerSettings />
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="ssh">
          <Accordion.Control icon={<IconTerminal2 size={18} />}>
            SSH
          </Accordion.Control>
          <Accordion.Panel>
            <SshSettings />
          </Accordion.Panel>
        </Accordion.Item>

        <Accordion.Item value="cli-tools">
          <Accordion.Control icon={<IconCode size={18} />}>
            CLI Tools
          </Accordion.Control>
          <Accordion.Panel>
            <CliToolSettings />
          </Accordion.Panel>
        </Accordion.Item>
      </Accordion>
    </Drawer>
  );
}
