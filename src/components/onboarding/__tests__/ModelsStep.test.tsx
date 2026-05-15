import { describe, it, expect, afterEach, mock } from "bun:test";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";

// Stub hooks before importing the component so module resolution picks up the mock.
mock.module("../../../hooks/onboarding/useModelGaps.js", () => ({
  useModelGaps: () => ({
    fetch: async () => [],
    loading: false,
  }),
}));

mock.module("../../../hooks/modelPortal/useInstallRun.js", () => ({
  useInstallRun: () => ({
    run: null,
    error: null,
    bytesDone: null,
    bytesTotal: null,
  }),
}));

import { ModelsStep } from "../steps/ModelsStep.js";
import { gapKey } from "../machine.js";

afterEach(() => cleanup());

const noop = () => {};
const GAP = {
  capability: "embed",
  hostId: "h",
  providerId: "ollama",
  status: "missing-model" as const,
  recommended: { repoId: "ollama:pplx-embed", rationale: "default" },
};

describe("<ModelsStep>", () => {
  it("renders gap row with Install + Skip this", () => {
    render(
      <ModelsStep
        state={{
          kind: "models",
          hostId: "h",
          gaps: [GAP],
          installRunIds: {},
          hiddenGapKeys: new Set(),
        }}
        mode="first-run"
        dispatch={noop}
        onClose={noop}
      />,
    );
    expect(screen.getAllByText(/embed/i).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /install/i })).toBeDefined();
    expect(screen.getByRole("button", { name: /skip this/i })).toBeDefined();
  });

  it("Skip-this hides the row", () => {
    let dispatched: any = null;
    render(
      <ModelsStep
        state={{
          kind: "models",
          hostId: "h",
          gaps: [GAP],
          installRunIds: {},
          hiddenGapKeys: new Set(),
        }}
        mode="first-run"
        dispatch={(a) => {
          dispatched = a;
        }}
        onClose={noop}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /skip this/i }));
    expect(dispatched).toEqual({ type: "HIDE_GAP", gapKey: gapKey(GAP) });
  });
});
