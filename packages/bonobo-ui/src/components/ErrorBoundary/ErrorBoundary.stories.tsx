import { useState } from "react";
import { Button, Stack, Text } from "@mantine/core";
import { ErrorBoundary } from "./ErrorBoundary";

function BrokenComponent(): React.ReactNode {
  throw new Error("This component intentionally crashed for demo purposes");
}

export const Default = () => {
  const [crash, setCrash] = useState(false);
  return (
    <Stack>
      <Text size="sm">Click the button to trigger an error. The ErrorBoundary will catch it.</Text>
      <ErrorBoundary>
        {crash ? <BrokenComponent /> : (
          <Button size="xs" color="red" onClick={() => setCrash(true)}>
            Trigger Error
          </Button>
        )}
      </ErrorBoundary>
    </Stack>
  );
};

export const CustomFallback = () => {
  const [crash, setCrash] = useState(false);
  return (
    <ErrorBoundary
      fallback={(error, reset) => (
        <Stack gap="xs" p="md" style={{ border: "1px solid red", borderRadius: 4 }}>
          <Text size="sm" c="red" fw={600}>Custom fallback UI</Text>
          <Text size="xs" c="dimmed">{error.message}</Text>
          <Button size="xs" onClick={reset}>Reset</Button>
        </Stack>
      )}
    >
      {crash ? <BrokenComponent /> : (
        <Button size="xs" color="red" onClick={() => setCrash(true)}>
          Trigger Error
        </Button>
      )}
    </ErrorBoundary>
  );
};
