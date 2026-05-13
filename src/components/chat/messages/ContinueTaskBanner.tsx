/**
 * ContinueTaskBanner — rendered at the foot of an assistant message whose
 * `max_rounds_hit` SSE payload was attached. Lets the user dispatch a
 * continuation turn with a bumped per-conversation rounds budget.
 *
 * Phase D of docs/roadmaps/2026-05-11-orchestrator-multi-step-finish-rate.md.
 */
import { useState, useCallback } from "react";
import { Alert, Button, Group, Select, Tooltip } from "@bonobo/ui";
import { IconArrowForward, IconX } from "@tabler/icons-react";
import { useConversationStore } from "../../../stores/conversationStore.js";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useServerConfigStore } from "../../../stores/serverConfigStore.js";
import { useChat } from "../../../hooks/chat/useChat.js";

const CONTINUATION_PROMPT =
  "[Continue from where you left off — do not repeat completed work.]";

const BUMP_OPTIONS = [
  { value: "5", label: "+5 rounds" },
  { value: "10", label: "+10 rounds" },
  { value: "20", label: "+20 rounds" },
];

interface ContinueTaskBannerProps {
  conversationId: string;
  payload: {
    roundsUsed: number;
    toolCallsCompleted: number;
    hadPendingToolCalls: boolean;
    contentLength: number;
  };
}

export function ContinueTaskBanner({
  conversationId,
  payload,
}: ContinueTaskBannerProps): React.JSX.Element {
  const [bump, setBump] = useState<string>("10");
  const [dispatching, setDispatching] = useState(false);
  const { sendMessage } = useChat();
  // F4: read the live server ceiling so this clamps to the operator's
  // env config instead of a hard-coded 30. Falls back to the store
  // default (30) until BootstrapEffects' first fetch resolves.
  const maxRoundsCeiling = useServerConfigStore((s) => s.maxRoundsCeiling);

  const handleContinue = useCallback(async () => {
    if (dispatching) return;
    setDispatching(true);
    try {
      const bumpN = parseInt(bump, 10);
      const baseline =
        useConversationStore.getState().conversations.get(conversationId)
          ?.maxRoundsOverride ?? useSettingsStore.getState().defaultMaxRounds;
      const nextCap = Math.min(maxRoundsCeiling, Math.max(1, baseline + bumpN));
      const store = useConversationStore.getState();
      store.setMaxRoundsOverride(conversationId, nextCap);
      try {
        await sendMessage(conversationId, CONTINUATION_PROMPT);
      } finally {
        // The override is a one-shot bump — clear it after the continuation
        // turn dispatches so the next unrelated user message runs at the
        // default budget. Sticky until-cleared was confusing for users who
        // forgot they ever bumped.
        useConversationStore
          .getState()
          .setMaxRoundsOverride(conversationId, null);
      }
    } finally {
      setDispatching(false);
    }
  }, [bump, conversationId, dispatching, maxRoundsCeiling, sendMessage]);

  // F6: dismiss the banner and clear any sticky per-conversation override.
  // The next user message runs at `defaultMaxRounds` again — used when the
  // model still didn't finish at the ceiling and the user gives up.
  const handleDismiss = useCallback(() => {
    if (dispatching) return;
    const store = useConversationStore.getState();
    store.setMaxRoundsOverride(conversationId, null);
    store.updateLastMessageMaxRoundsHit(conversationId, undefined);
  }, [conversationId, dispatching]);

  const titleText = `Hit the ${payload.roundsUsed}-round budget · ${payload.toolCallsCompleted} tool calls completed${
    payload.hadPendingToolCalls ? " (last round still had pending tool calls)" : ""
  }`;

  return (
    <div style={{ marginTop: 8 }}>
    <Alert color="blue" variant="light" title={titleText}>
      <Group gap="xs" align="center" wrap="nowrap">
        <Button
          size="xs"
          radius={0}
          variant="filled"
          loading={dispatching}
          onClick={handleContinue}
          leftSection={<IconArrowForward size={14} />}
        >
          Continue this task
        </Button>
        <Select
          size="xs"
          radius={0}
          w={130}
          data={BUMP_OPTIONS}
          value={bump}
          onChange={(v) => v && setBump(v)}
          allowDeselect={false}
        />
        <Tooltip
          label="Dismiss this prompt and reset the per-conversation rounds budget to the default."
          withArrow
          openDelay={300}
        >
          <Button
            size="xs"
            radius={0}
            variant="subtle"
            color="default"
            onClick={handleDismiss}
            disabled={dispatching}
            leftSection={<IconX size={12} />}
          >
            Cap at default
          </Button>
        </Tooltip>
      </Group>
    </Alert>
    </div>
  );
}
