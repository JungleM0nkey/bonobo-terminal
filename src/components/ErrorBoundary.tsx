import { Component } from "react";
import type { ReactNode, ErrorInfo } from "react";
import { Button, Container, Group, Text, Title, Stack } from "@mantine/core";

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <Container size="sm" py="xl">
          <Stack align="center" gap="md">
            <Title order={2}>Something went wrong</Title>
            <Text c="dimmed" ta="center">
              {this.state.error?.message ?? "An unexpected error occurred."}
            </Text>
            <Group>
              <Button
                onClick={() => {
                  this.setState({ hasError: false, error: null });
                }}
              >
                Try again
              </Button>
              <Button
                variant="light"
                onClick={() => window.location.reload()}
              >
                Reload page
              </Button>
            </Group>
          </Stack>
        </Container>
      );
    }

    return this.props.children;
  }
}
