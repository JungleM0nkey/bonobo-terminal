import { describe, it, expect, afterEach, mock } from "bun:test";
import { render, screen, cleanup } from "@testing-library/react";

// Stub the hook before importing the component so module resolution picks up the mock.
mock.module("../../../hooks/onboarding/useBindingSuggestions.js", () => ({
  useBindingSuggestions: () => ({
    fetch: async () => [],
    loading: false,
  }),
}));

import { BindStep } from "../steps/BindStep.js";
import { suggestionKey } from "../machine.js";

afterEach(() => cleanup());

const noop = () => {};

const UNBOUND = {
  capability: "embed",
  hostId: "h-new",
  providerId: "ollama",
  port: 11434,
};

const BOUND = {
  ...UNBOUND,
  currentBinding: { hostId: "h-other", providerId: "ollama", label: "melmbox" },
};

describe("<BindStep>", () => {
  it("renders 'replace?' hint for already-bound capabilities", () => {
    render(
      <BindStep
        state={{
          kind: "bind",
          hostId: "h-new",
          suggestions: [BOUND],
          accepted: new Set(),
          failures: {},
        }}
        mode="first-run"
        dispatch={noop}
        onClose={noop}
      />,
    );
    expect(screen.getByText(/replace\?/i)).toBeDefined();
    expect(screen.getByText(/melmbox/i)).toBeDefined();
  });

  it("pre-checks unbound suggestions", () => {
    render(
      <BindStep
        state={{
          kind: "bind",
          hostId: "h-new",
          suggestions: [UNBOUND],
          accepted: new Set([suggestionKey(UNBOUND)]),
          failures: {},
        }}
        mode="first-run"
        dispatch={noop}
        onClose={noop}
      />,
    );
    const cb = screen.getByLabelText(/embed/i) as HTMLInputElement;
    expect(cb.checked).toBe(true);
  });
});
