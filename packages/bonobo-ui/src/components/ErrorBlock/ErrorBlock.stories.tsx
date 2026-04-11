import { ErrorBlock } from "./ErrorBlock";

export const Default = () => (
  <ErrorBlock message="Connection refused: ECONNREFUSED 127.0.0.1:11434" />
);

export const WithDebugDump = () => (
  <ErrorBlock
    message="Model crashed with exit code 134 (SIGABRT)"
    conversationId="conv-abc123"
    onDebugDump={async () => {
      await new Promise((r) => setTimeout(r, 1000));
    }}
  />
);

export const WithTimestamp = () => (
  <ErrorBlock
    message="Rate limit exceeded"
    timestamp={new Date(Date.now() - 60000)}
    conversationId="conv-xyz789"
  />
);
