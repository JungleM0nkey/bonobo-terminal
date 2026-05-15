import { describe, it, expect, mock, afterEach } from "bun:test";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { WelcomeStep } from "../steps/WelcomeStep.js";

afterEach(() => cleanup());

const noop = () => {};

describe("<WelcomeStep>", () => {
  it("renders four cards", () => {
    render(
      <WelcomeStep
        state={{ kind: "welcome" }}
        mode="first-run"
        dispatch={noop}
        onClose={noop}
      />,
    );
    expect(screen.getByText(/local llm/i)).toBeDefined();
    expect(screen.getByText(/remote inference/i)).toBeDefined();
    expect(screen.getByText(/cloud provider/i)).toBeDefined();
    expect(screen.getByText(/skip/i)).toBeDefined();
  });

  it("Local card → ENTER_STEP discover with hostname=localhost", () => {
    const dispatch = mock();
    render(
      <WelcomeStep
        state={{ kind: "welcome" }}
        mode="first-run"
        dispatch={dispatch}
        onClose={noop}
      />,
    );
    fireEvent.click(screen.getByText(/local llm/i));
    expect(dispatch).toHaveBeenCalled();
    const call = dispatch.mock.calls[0][0] as { type: string; step?: { kind: string; hostname?: string } };
    expect(call.type).toBe("ENTER_STEP");
    expect(call.step?.kind).toBe("discover");
    expect(call.step?.hostname).toBe("localhost");
  });

  it("Skip card dispatches DISMISS", () => {
    const dispatch = mock();
    render(
      <WelcomeStep
        state={{ kind: "welcome" }}
        mode="first-run"
        dispatch={dispatch}
        onClose={noop}
      />,
    );
    fireEvent.click(screen.getByText(/skip — i'll set this up later/i));
    expect(dispatch).toHaveBeenCalledWith({ type: "DISMISS" });
  });
});
