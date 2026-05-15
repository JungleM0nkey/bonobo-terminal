import { describe, it, expect, afterEach, mock } from "bun:test";
import { render, screen, cleanup } from "@testing-library/react";

// Mock hooks before importing the component so module resolution picks up the mock.
mock.module("../../../hooks/hosts/useHosts.js", () => ({
  useHosts: () => ({
    hosts: [],
    loading: false,
    refresh: async () => {},
    createDraft: async () => ({ id: "host-1", label: "h", hostname: "h", createdAt: "", services: [] }),
    update: async () => {},
    remove: async () => {},
  }),
}));

mock.module("../../../hooks/onboarding/useProbeAll.js", () => ({
  useProbeAll: () => ({
    probe: async () => [],
    running: false,
  }),
}));

import { DiscoverStep } from "../steps/DiscoverStep.js";
import { serviceKey } from "../machine.js";

afterEach(() => cleanup());

const noop = () => {};

describe("<DiscoverStep>", () => {
  it("shows reachable services pre-checked", () => {
    render(
      <DiscoverStep
        state={{
          kind: "discover",
          hostname: "h",
          probing: false,
          requestId: "rq",
          results: [
            { providerId: "ollama", port: 11434, result: { ok: true, latencyMs: 5 }, latencyMs: 5 },
          ],
          enabledKeys: new Set([serviceKey("ollama", 11434)]),
        }}
        mode="first-run"
        dispatch={noop}
        onClose={noop}
      />,
    );
    const cb = screen.getByLabelText(/ollama/i) as HTMLInputElement;
    expect(cb.checked).toBe(true);
  });

  it("collapses unreachable services behind a toggle", () => {
    render(
      <DiscoverStep
        state={{
          kind: "discover",
          hostname: "h",
          probing: false,
          requestId: "rq",
          results: [
            { providerId: "ollama", port: 11434, result: { ok: true, latencyMs: 5 }, latencyMs: 5 },
            { providerId: "qdrant", port: 6333, result: null, error: "timeout", latencyMs: 5000 },
          ],
          enabledKeys: new Set([serviceKey("ollama", 11434)]),
        }}
        mode="first-run"
        dispatch={noop}
        onClose={noop}
      />,
    );
    // qdrant should be hidden until user clicks "Show N unreachable"
    expect(screen.queryByText(/qdrant/i)).toBeNull();
    expect(screen.getByText(/show 1 unreachable/i)).toBeDefined();
  });
});
