import { Component } from "react";
import type { ReactNode, ErrorInfo } from "react";

export interface ErrorBoundaryProps {
  children: ReactNode;
  /** Custom fallback renderer. If omitted, a default recovery UI is shown. */
  fallback?: (error: Error, reset: () => void) => ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

const fallbackStyle: Record<string, React.CSSProperties> = {
  container: {
    maxWidth: 480,
    margin: "80px auto",
    padding: "0 24px",
    fontFamily: "'JetBrains Mono', monospace",
    color: "#c9d1d9",
    textAlign: "center",
  },
  title: {
    fontSize: 20,
    fontWeight: 600,
    marginBottom: 12,
  },
  message: {
    fontSize: 13,
    color: "#8b949e",
    marginBottom: 24,
    wordBreak: "break-word",
  },
  buttons: {
    display: "flex",
    gap: 12,
    justifyContent: "center",
  },
  button: {
    padding: "8px 20px",
    fontSize: 13,
    fontFamily: "'JetBrains Mono', monospace",
    border: "1px solid #30363d",
    borderRadius: 4,
    cursor: "pointer",
    background: "#21262d",
    color: "#c9d1d9",
  },
};

export class ErrorBoundary extends Component<ErrorBoundaryProps, State> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error("ErrorBoundary caught:", error, errorInfo);
  }

  private reset = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      if (this.props.fallback && this.state.error) {
        return this.props.fallback(this.state.error, this.reset);
      }

      return (
        <div style={fallbackStyle.container}>
          <div style={fallbackStyle.title}>Something went wrong</div>
          <div style={fallbackStyle.message}>
            {this.state.error?.message ?? "An unexpected error occurred."}
          </div>
          <div style={fallbackStyle.buttons}>
            <button style={fallbackStyle.button} onClick={this.reset}>
              Try again
            </button>
            <button
              style={fallbackStyle.button}
              onClick={() => window.location.reload()}
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
