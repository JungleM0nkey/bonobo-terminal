/**
 * Verifies the auto-navigation behavior added to onInstallProgress:
 * the FIRST install_progress event whose phase is "downloading" should
 * call `useUIStore.focusModelsInstalledTab()` (which switches activeRightTab
 * to "models" and bumps modelsInstalledFocusSeq). Subsequent downloading
 * progress ticks must not re-fire the navigation.
 */

import { describe, it, expect, beforeEach, mock } from "bun:test";

mock.module("../../services/storageService", () => ({
  storageService: { saveMessage: () => {} },
}));

mock.module("../../services/api", () => ({
  apiFetch: async () => ({ ok: false }),
  getAuthToken: () => "",
  setAuthToken: () => {},
  fetchJson: async () => null,
  fetchJsonValidated: async () => null,
  wsUrl: (p: string) => p,
}));

mock.module("@bonobo/ui", () => ({
  extractSources: () => [],
  fileToDataUrl: async () => "",
  extractTextContent: () => "",
  notify: () => {},
}));

const { createStreamCallbacks } = await import("../streamCallbacks");
const { useUIStore } = await import("../../stores/uiStore");
const { useChatInstallRunsStore } = await import("../../stores/chatInstallRunsStore");

function makeState() {
  return {
    accumulated: "",
    accumulatedThinking: "",
    contentDirty: false,
    thinkingDirty: false,
    flushTimerId: null,
    pendingToolCalls: new Map<string, string>(),
    toolRound: 0,
  };
}

function makeCb() {
  return createStreamCallbacks({
    conversationId: "conv-1",
    streamStart: 0,
    state: makeState(),
    abortControllers: new Map(),
  });
}

describe("streamCallbacks onInstallProgress navigation", () => {
  beforeEach(() => {
    useChatInstallRunsStore.setState({ runs: new Map() });
    useUIStore.setState({
      activeRightTab: "terminal",
      modelsInstalledFocusSeq: 0,
    });
  });

  it("fires navigation on first transition into downloading", () => {
    const cb = makeCb();
    cb.onInstallProgress!({
      type: "install_progress",
      runId: "r1",
      phase: "resolving",
      bytesDone: null,
      bytesTotal: null,
    });
    expect(useUIStore.getState().activeRightTab).toBe("terminal");
    expect(useUIStore.getState().modelsInstalledFocusSeq).toBe(0);

    cb.onInstallProgress!({
      type: "install_progress",
      runId: "r1",
      phase: "downloading",
      bytesDone: 100,
      bytesTotal: 1000,
    });
    expect(useUIStore.getState().activeRightTab).toBe("models");
    expect(useUIStore.getState().modelsInstalledFocusSeq).toBe(1);
  });

  it("does not re-fire on subsequent downloading ticks", () => {
    const cb = makeCb();
    cb.onInstallProgress!({
      type: "install_progress",
      runId: "r1",
      phase: "downloading",
      bytesDone: 100,
      bytesTotal: 1000,
    });
    expect(useUIStore.getState().modelsInstalledFocusSeq).toBe(1);

    // Multiple progress ticks within the same downloading phase.
    cb.onInstallProgress!({
      type: "install_progress",
      runId: "r1",
      phase: "downloading",
      bytesDone: 200,
      bytesTotal: 1000,
    });
    cb.onInstallProgress!({
      type: "install_progress",
      runId: "r1",
      phase: "downloading",
      bytesDone: 500,
      bytesTotal: 1000,
    });
    expect(useUIStore.getState().modelsInstalledFocusSeq).toBe(1);
  });

  it("does not navigate on non-downloading phases", () => {
    const cb = makeCb();
    for (const phase of ["resolving", "selecting", "benching", "tuning", "activating", "done"] as const) {
      cb.onInstallProgress!({
        type: "install_progress",
        runId: `r-${phase}`,
        phase,
        bytesDone: null,
        bytesTotal: null,
      });
    }
    expect(useUIStore.getState().activeRightTab).toBe("terminal");
    expect(useUIStore.getState().modelsInstalledFocusSeq).toBe(0);
  });

  it("stamps the active conversationId onto the stored run", () => {
    const cb = makeCb();
    cb.onInstallProgress!({
      type: "install_progress",
      runId: "r1",
      phase: "resolving",
      bytesDone: null,
      bytesTotal: null,
    });
    expect(useChatInstallRunsStore.getState().runs.get("r1")?.conversationId).toBe("conv-1");
  });

  it("re-fires for a separate run that enters downloading later", () => {
    const cb = makeCb();
    cb.onInstallProgress!({
      type: "install_progress",
      runId: "r1",
      phase: "downloading",
      bytesDone: 1,
      bytesTotal: 10,
    });
    expect(useUIStore.getState().modelsInstalledFocusSeq).toBe(1);

    cb.onInstallProgress!({
      type: "install_progress",
      runId: "r2",
      phase: "downloading",
      bytesDone: 1,
      bytesTotal: 10,
    });
    expect(useUIStore.getState().modelsInstalledFocusSeq).toBe(2);
  });
});
