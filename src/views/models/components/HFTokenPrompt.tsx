import { useState } from "react";
import {
  Alert,
  Anchor,
  Button,
  Modal,
  PasswordInput,
  Stack,
  Text,
  notify,
} from "@bonobo/ui";
import { useModelsStore } from "../../../stores/modelsStore.js";
import { apiSetToken } from "../../../services/modelPortalApi.js";

interface SetTokenResponseData {
  username?: string;
  tier?: string;
}

export function HFTokenPrompt() {
  const open = useModelsStore((s) => s.tokenPromptOpen);
  const reason = useModelsStore((s) => s.tokenPromptReason);
  const close = useModelsStore((s) => s.closeTokenPrompt);

  const [token, setToken] = useState("");
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    if (!token.trim()) return;
    setSaving(true);
    try {
      const { data } = await apiSetToken(token.trim());
      const d = data as SetTokenResponseData;
      const identity =
        d?.username
          ? `Signed in as ${d.username}${d.tier ? ` (${d.tier})` : ""}`
          : "Token saved successfully";
      notify({ title: "HF token saved", message: identity, color: "green" });
      setToken("");
      close();
    } catch (err) {
      notify({ title: "Token invalid", message: String(err), color: "red" });
    } finally {
      setSaving(false);
    }
  }

  const context =
    reason === "gated"
      ? "This model requires accepting a license on Hugging Face. Provide an access token so the app can confirm your acceptance on your behalf."
      : reason === "needs-token"
        ? "This Hugging Face endpoint requires a token. Paste one below to continue."
        : "You've hit the anonymous rate limit. A free HF token raises the ceiling 5x.";

  return (
    <Modal opened={open} onClose={close} title="Hugging Face token" size="md">
      <Stack gap="sm">
        <Alert color="yellow" variant="light">
          {context}
        </Alert>
        <Text size="sm">
          Generate a token at{" "}
          <Anchor
            href="https://huggingface.co/settings/tokens"
            target="_blank"
            rel="noreferrer"
          >
            huggingface.co/settings/tokens
          </Anchor>
          . A read-only token is sufficient.
        </Text>
        <Stack gap={4}>
          <Text size="sm" fw={500}>
            Access token
          </Text>
          <PasswordInput
            placeholder="hf_..."
            value={token}
            onChange={(e) => setToken(e.currentTarget.value)}
          />
        </Stack>
      </Stack>
      <Modal.Footer>
        <Button variant="subtle" onClick={close}>
          Cancel
        </Button>
        <Button onClick={() => void handleSave()} loading={saving} disabled={!token.trim()}>
          Save
        </Button>
      </Modal.Footer>
    </Modal>
  );
}
