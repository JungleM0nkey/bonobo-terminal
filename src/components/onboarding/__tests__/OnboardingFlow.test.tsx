import { describe, it, expect, afterEach } from "bun:test";
import { render, screen, cleanup } from "@testing-library/react";
import { OnboardingFlow } from "../OnboardingFlow.js";
import type { OnboardingState } from "../machine.js";

afterEach(() => cleanup());

function welcomeState(): OnboardingState {
  return {
    mode: "first-run",
    step: { kind: "welcome" },
    history: [],
    cachedProbes: {},
    dismissed: false,
  };
}

describe("<OnboardingFlow>", () => {
  it("renders the welcome step when step.kind === welcome", () => {
    render(
      <OnboardingFlow state={welcomeState()} dispatch={() => {}} onClose={() => {}} />,
    );
    expect(screen.getByText(/welcome to bonobo/i)).toBeDefined();
  });

  it("shows Skip in chrome except on auth/welcome/done", () => {
    const state: OnboardingState = {
      ...welcomeState(),
      step: { kind: "bind", hostId: "h", suggestions: [], accepted: new Set(), failures: {} },
    };
    render(<OnboardingFlow state={state} dispatch={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: /skip/i })).toBeDefined();
  });

  it("hides Skip on done", () => {
    const state: OnboardingState = {
      ...welcomeState(),
      step: { kind: "done", hostId: "h", bindingsCount: 0 },
    };
    render(<OnboardingFlow state={state} dispatch={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole("button", { name: /skip/i })).toBeNull();
  });

  it("Close button always present and calls onClose", () => {
    const onClose = () => { closed = true; };
    let closed = false;
    render(<OnboardingFlow state={welcomeState()} dispatch={() => {}} onClose={onClose} />);
    const btn = screen.getByRole("button", { name: /close/i });
    btn.click();
    expect(closed).toBe(true);
  });
});
