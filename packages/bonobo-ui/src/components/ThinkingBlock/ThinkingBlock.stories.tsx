import { Text } from "@mantine/core";
import { ThinkingBlock } from "./ThinkingBlock";

export const Collapsed = () => (
  <ThinkingBlock>
    <Text size="xs">The model considered multiple approaches before settling on the current implementation.</Text>
  </ThinkingBlock>
);

export const Streaming = () => (
  <ThinkingBlock isStreaming>
    <Text size="xs">Processing the request and analyzing the codebase structure...</Text>
  </ThinkingBlock>
);
