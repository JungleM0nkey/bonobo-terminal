import { Component, type ErrorInfo, type ReactNode } from "react";
import { Stack, Text } from "@mantine/core";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class ChatErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("ChatErrorBoundary caught:", error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <Stack align="center" justify="center" h="100%" p="xl">
          <Text c="red" fw={500}>Something went wrong rendering messages.</Text>
          <Text c="dimmed" size="sm">Try switching to a different conversation or refreshing the page.</Text>
        </Stack>
      );
    }
    return this.props.children;
  }
}
