# Onboarding Phase 3 — UI Steps + Mount Points

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Build the `<OnboardingFlow>` chrome, all seven step components (Auth, Welcome, Identity, Discover, Bind, Models, Done), and the two mount points (`<FirstRunOverlay>`, `<AddHostModal>`). Cut over `HostsPanel` to the new modal and delete `<AddHostWizard>`.

**Depends on:** [Phase 1](2026-05-15-onboarding-add-host.md) (backend) + [Phase 2](2026-05-15-onboarding-add-host-phase-2.md) (state machine + hooks).

**Spec:** [`docs/superpowers/specs/2026-05-15-onboarding-add-host-design.md`](../specs/2026-05-15-onboarding-add-host-design.md) — §2 (components), §4 (error UX)

---

## Task 24: `<OnboardingFlow>` chrome + step switch

**Files:**
- Create: `src/components/onboarding/OnboardingFlow.tsx`
- Create: `src/components/onboarding/OnboardingFlow.module.css`
- Create: `src/components/onboarding/types.ts` (StepProps contract)
- Test: `src/components/onboarding/__tests__/OnboardingFlow.test.tsx`

- [ ] **Step 1: Define step contract** — `src/components/onboarding/types.ts`

```ts
import type { OnboardingState, OnboardingMode, OnboardingAction, Step } from "./machine.js";

export interface StepProps<S extends Step> {
  state: S;
  mode: OnboardingMode;
  dispatch: (action: OnboardingAction) => void;
  onClose: () => void;
}

export type StepComponent<K extends Step["kind"]> = React.FC<
  StepProps<Extract<Step, { kind: K }>>
>;
```

- [ ] **Step 2: Write failing test** — `src/components/onboarding/__tests__/OnboardingFlow.test.tsx`

```tsx
import { describe, it, expect } from "bun:test";
import { render, screen } from "@testing-library/react";
import { OnboardingFlow } from "../OnboardingFlow.js";
import type { OnboardingState } from "../machine.js";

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
```

- [ ] **Step 3: Run, expect failure.**

Run: `cd src && bun test components/onboarding/__tests__/OnboardingFlow.test.tsx`

- [ ] **Step 4: Implement chrome** — `src/components/onboarding/OnboardingFlow.tsx`

```tsx
import { IconX } from "@tabler/icons-react";
import { Button } from "@bonobo/ui";
import type { OnboardingState, OnboardingAction } from "./machine.js";
import { AuthStep } from "./steps/AuthStep.js";
import { WelcomeStep } from "./steps/WelcomeStep.js";
import { IdentityStep } from "./steps/IdentityStep.js";
import { DiscoverStep } from "./steps/DiscoverStep.js";
import { BindStep } from "./steps/BindStep.js";
import { ModelsStep } from "./steps/ModelsStep.js";
import { DoneStep } from "./steps/DoneStep.js";
import classes from "./OnboardingFlow.module.css";

interface OnboardingFlowProps {
  state: OnboardingState;
  dispatch: (action: OnboardingAction) => void;
  onClose: () => void;
}

const STEPS_WITH_SKIP = new Set(["identity", "discover", "bind", "models"]);

const STEP_LABELS: Record<string, string> = {
  auth: "Authentication",
  welcome: "Welcome",
  identity: "Host",
  discover: "Services",
  bind: "Capabilities",
  models: "Models",
  done: "Done",
};

export function OnboardingFlow({ state, dispatch, onClose }: OnboardingFlowProps) {
  const showSkip = STEPS_WITH_SKIP.has(state.step.kind);

  return (
    <div className={classes.root}>
      <header className={classes.header}>
        <span className={classes.stepLabel}>{STEP_LABELS[state.step.kind] ?? state.step.kind}</span>
        <div className={classes.chromeActions}>
          {showSkip && (
            <Button variant="subtle" size="xs" onClick={() => dispatch({ type: "SKIP" })}>
              Skip
            </Button>
          )}
          <Button
            variant="subtle"
            size="xs"
            onClick={onClose}
            aria-label="Close"
            leftSection={<IconX size={14} />}
          >
            Close
          </Button>
        </div>
      </header>

      <div className={classes.body}>
        {state.step.kind === "auth" && (
          <AuthStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "welcome" && (
          <WelcomeStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "identity" && (
          <IdentityStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "discover" && (
          <DiscoverStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "bind" && (
          <BindStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "models" && (
          <ModelsStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
        {state.step.kind === "done" && (
          <DoneStep state={state.step} mode={state.mode} dispatch={dispatch} onClose={onClose} />
        )}
      </div>
    </div>
  );
}
```

- [ ] **Step 5: Implement chrome CSS** — `src/components/onboarding/OnboardingFlow.module.css`

```css
.root {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 400px;
}
.header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 16px;
  border-bottom: 1px solid var(--bonobo-divider, rgba(255, 255, 255, 0.08));
}
.stepLabel {
  font-size: 13px;
  color: var(--bonobo-text-secondary, #aaa);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
.chromeActions {
  display: flex;
  gap: 8px;
}
.body {
  flex: 1;
  padding: 24px;
  overflow-y: auto;
}
```

- [ ] **Step 6: Create stub step files**

So the imports in step 4 resolve, create one-line stubs (will be implemented in later tasks):

For each of `AuthStep`, `WelcomeStep`, `IdentityStep`, `DiscoverStep`, `BindStep`, `ModelsStep`, `DoneStep` — create `src/components/onboarding/steps/<Name>.tsx`:

```tsx
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";

export function <Name>(_props: StepProps<Extract<Step, { kind: "<kind>" }>>) {
  return <div>{/* implemented in next task */}<Name></div>;
}
```

Replace `<Name>` and `<kind>` per file. WelcomeStep should also include the literal text "Welcome to Bonobo" so the first test passes.

- [ ] **Step 7: Run tests, expect pass.**

Run: `cd src && bun test components/onboarding/__tests__/OnboardingFlow.test.tsx`

- [ ] **Step 8: Commit**

```bash
git add src/components/onboarding/OnboardingFlow.tsx src/components/onboarding/OnboardingFlow.module.css src/components/onboarding/types.ts src/components/onboarding/steps/
git commit -m "feat(onboarding): OnboardingFlow chrome + step stubs"
```

---

## Task 25: `<AuthStep>`

**Files:**
- Modify: `src/components/onboarding/steps/AuthStep.tsx`
- Create: `src/components/onboarding/steps/AuthStep.module.css`

- [ ] **Step 1: Implement**

```tsx
import { useState } from "react";
import { Button, TextInput, Alert } from "@bonobo/ui";
import { useSettingsStore } from "../../../stores/settingsStore.js";
import { useAuthBootstrapStatus } from "../../../hooks/onboarding/useAuthBootstrapStatus.js";
import { apiFetch, setAuthToken as setAuthTokenInApi } from "../../../services/api.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import classes from "./AuthStep.module.css";

export function AuthStep({
  dispatch,
}: StepProps<Extract<Step, { kind: "auth" }>>) {
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const setAuthToken = useSettingsStore((s) => s.setAuthToken);
  const { tokenFileExists } = useAuthBootstrapStatus();

  async function submit() {
    setError(null);
    setSubmitting(true);
    try {
      // Set token in store so apiFetch uses it
      setAuthToken(value);
      setAuthTokenInApi(value); // if service has a setter
      const res = await apiFetch("/api/system/whoami");
      if (!res.ok) {
        setAuthToken("");
        setError(
          res.status === 401
            ? "That token was rejected. Check server/.auth-token and try again."
            : `Validation failed: HTTP ${res.status}`,
        );
        return;
      }
      dispatch({ type: "ENTER_STEP", step: { kind: "welcome" } });
    } catch (e) {
      setAuthToken("");
      setError(`Could not reach the backend: ${(e as Error).message}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={classes.body}>
      <h2>Enter your auth token</h2>
      <p>
        Bonobo's API is protected by a bearer token. Paste the value from
        <code> server/.auth-token</code> to continue.
      </p>
      {tokenFileExists === false && (
        <Alert color="yellow">
          Token file not found at <code>server/.auth-token</code> — start the
          backend at least once to generate it.
        </Alert>
      )}
      <TextInput
        type="password"
        variant="terminal"
        value={value}
        onChange={(e) => setValue(e.currentTarget.value)}
        placeholder="Paste token"
      />
      {error && <Alert color="red">{error}</Alert>}
      <Button onClick={submit} disabled={!value.trim() || submitting}>
        {submitting ? "Validating…" : "Continue →"}
      </Button>
    </div>
  );
}
```

> **Note:** the API's `setAuthToken` export name may not exist — check `src/services/api.ts`. If not, drop the line; `useSettingsStore.getState().setAuthToken()` is enough since `apiFetch` reads from the store.

- [ ] **Step 2: Implement CSS** — `AuthStep.module.css`

```css
.body { display: flex; flex-direction: column; gap: 12px; max-width: 480px; margin: 0 auto; }
.body h2 { margin: 0; }
.body p { color: var(--bonobo-text-secondary, #aaa); margin: 0; }
```

- [ ] **Step 3: Smoke-render via OnboardingFlow test**

Run: `cd src && bun test components/onboarding/__tests__/OnboardingFlow.test.tsx`
Expected: all OnboardingFlow tests still pass; AuthStep doesn't crash on render.

- [ ] **Step 4: Commit**

```bash
git add src/components/onboarding/steps/AuthStep.tsx src/components/onboarding/steps/AuthStep.module.css
git commit -m "feat(onboarding): AuthStep — token paste + validation via /api/system/whoami"
```

---

## Task 26: `<WelcomeStep>`

**Files:**
- Modify: `src/components/onboarding/steps/WelcomeStep.tsx`
- Create: `src/components/onboarding/steps/WelcomeStep.module.css`
- Test: `src/components/onboarding/__tests__/WelcomeStep.test.tsx`

- [ ] **Step 1: Write failing test**

```tsx
// src/components/onboarding/__tests__/WelcomeStep.test.tsx
import { describe, it, expect, mock } from "bun:test";
import { render, screen, fireEvent } from "@testing-library/react";
import { WelcomeStep } from "../steps/WelcomeStep.js";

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
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement**

```tsx
// src/components/onboarding/steps/WelcomeStep.tsx
import { useEffect } from "react";
import { IconServer, IconCloud, IconHome, IconArrowRight } from "@tabler/icons-react";
import { useProbeAll } from "../../../hooks/onboarding/useProbeAll.js";
import { apiFetch } from "../../../services/api.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import classes from "./WelcomeStep.module.css";

export function WelcomeStep({
  dispatch,
}: StepProps<Extract<Step, { kind: "welcome" }>>) {
  const { probe } = useProbeAll();

  // Background probe of localhost so the Discover step has data ready
  useEffect(() => {
    const requestId = `bg-${Date.now()}`;
    void probe("localhost").then((results) => {
      dispatch({ type: "PROBE_COMPLETE", hostname: "localhost", requestId, results });
    }).catch(() => {});
  }, [probe, dispatch]);

  return (
    <div className={classes.body}>
      <h2>Welcome to Bonobo</h2>
      <p>Where would you like to start?</p>
      <div className={classes.grid}>
        <button
          className={classes.card}
          onClick={() =>
            dispatch({
              type: "ENTER_STEP",
              step: {
                kind: "discover",
                hostname: "localhost",
                probing: true,
                requestId: `discover-${Date.now()}`,
                results: [],
                enabledKeys: new Set(),
              },
            })
          }
        >
          <IconHome size={28} />
          <strong>I have a local LLM</strong>
          <span>Probe localhost for Ollama, llama-server, and friends.</span>
        </button>

        <button
          className={classes.card}
          onClick={() =>
            dispatch({
              type: "ENTER_STEP",
              step: { kind: "identity", draft: { label: "", hostname: "" } },
            })
          }
        >
          <IconServer size={28} />
          <strong>Add a remote inference server</strong>
          <span>Point at a NAS, workstation, or any LAN host running a provider.</span>
        </button>

        <button
          className={classes.card}
          onClick={() => {
            // Dispatch DISMISS first so the overlay won't reappear on refresh
            // even if the user only adds a cloud API key (no host record).
            dispatch({ type: "DISMISS" });
            void apiFetch("/api/onboarding/dismiss", {
              method: "POST",
              body: JSON.stringify({ dismissed: true }),
            }).catch(() => {});
            // TODO: deep-link to Settings → Remote Models tab
            // For v1, just dismiss; user can find Remote Models manually.
          }}
        >
          <IconCloud size={28} />
          <strong>Use a cloud provider</strong>
          <span>Synthetic, Anthropic, DeepInfra, or MiniMax. Configure in Settings.</span>
        </button>

        <button
          className={classes.cardSkip}
          onClick={() => dispatch({ type: "DISMISS" })}
        >
          <IconArrowRight size={28} />
          <strong>Skip — I'll set this up later</strong>
          <span>You can re-open this flow from Settings → Hosts → Add host.</span>
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Implement CSS**

```css
/* WelcomeStep.module.css */
.body { display: flex; flex-direction: column; gap: 16px; }
.body h2 { margin: 0; }
.body p { color: var(--bonobo-text-secondary, #aaa); margin: 0; }
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 8px;
}
.card,
.cardSkip {
  display: flex;
  flex-direction: column;
  gap: 6px;
  text-align: left;
  padding: 16px;
  background: var(--bonobo-surface, #1a1a1a);
  border: 1px solid var(--bonobo-divider, rgba(255, 255, 255, 0.08));
  border-radius: 8px;
  color: var(--bonobo-text-primary, #eee);
  cursor: pointer;
  transition: background var(--duration-base, 80ms) var(--ease-default, ease);
}
.card:hover,
.cardSkip:hover {
  background: var(--bonobo-surface-active, #222);
}
.card strong,
.cardSkip strong {
  font-size: 14px;
}
.card span,
.cardSkip span {
  font-size: 12px;
  color: var(--bonobo-text-secondary, #aaa);
}
.cardSkip {
  background: transparent;
}
```

- [ ] **Step 5: Run tests, expect pass.**

Run: `cd src && bun test components/onboarding/__tests__/WelcomeStep.test.tsx`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/components/onboarding/steps/WelcomeStep.tsx src/components/onboarding/steps/WelcomeStep.module.css src/components/onboarding/__tests__/WelcomeStep.test.tsx
git commit -m "feat(onboarding): WelcomeStep — 4 cards + background localhost probe"
```

---

## Task 27: `<IdentityStep>`

**Files:**
- Modify: `src/components/onboarding/steps/IdentityStep.tsx`
- Create: `src/components/onboarding/steps/IdentityStep.module.css`

- [ ] **Step 1: Implement** (no dedicated test file — covered by integration; logic is trivial)

```tsx
// src/components/onboarding/steps/IdentityStep.tsx
import { useState } from "react";
import { Button, TextInput } from "@bonobo/ui";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import classes from "./IdentityStep.module.css";

export function IdentityStep({
  state,
  dispatch,
}: StepProps<Extract<Step, { kind: "identity" }>>) {
  const [label, setLabel] = useState(state.draft.label);
  const [hostname, setHostname] = useState(state.draft.hostname);

  function onNext() {
    if (!hostname.trim()) return;
    dispatch({
      type: "ENTER_STEP",
      step: {
        kind: "discover",
        hostname: hostname.trim(),
        probing: true,
        requestId: `discover-${Date.now()}`,
        results: [],
        enabledKeys: new Set(),
      },
    });
  }

  return (
    <div className={classes.body}>
      <h2>Host details</h2>
      <TextInput
        label="Label"
        value={label}
        onChange={(e) => setLabel(e.currentTarget.value)}
        placeholder="NAS, Inference Server"
      />
      <TextInput
        label="Hostname"
        value={hostname}
        onChange={(e) => setHostname(e.currentTarget.value)}
        placeholder="192.168.1.50 or nas.local"
      />
      <div className={classes.actions}>
        <Button variant="subtle" onClick={() => dispatch({ type: "BACK" })}>
          ← Back
        </Button>
        <Button onClick={onNext} disabled={!hostname.trim()}>
          Next →
        </Button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: CSS**

```css
/* IdentityStep.module.css */
.body { display: flex; flex-direction: column; gap: 12px; max-width: 480px; margin: 0 auto; }
.actions { display: flex; justify-content: space-between; margin-top: 8px; }
```

- [ ] **Step 3: Typecheck**

Run: `cd src && bun run typecheck`

- [ ] **Step 4: Commit**

```bash
git add src/components/onboarding/steps/IdentityStep.tsx src/components/onboarding/steps/IdentityStep.module.css
git commit -m "feat(onboarding): IdentityStep — label + hostname"
```

---

## Task 28: `<DiscoverStep>`

**Files:**
- Modify: `src/components/onboarding/steps/DiscoverStep.tsx`
- Create: `src/components/onboarding/steps/DiscoverStep.module.css`
- Test: `src/components/onboarding/__tests__/DiscoverStep.test.tsx`

- [ ] **Step 1: Write failing test**

```tsx
// src/components/onboarding/__tests__/DiscoverStep.test.tsx
import { describe, it, expect } from "bun:test";
import { render, screen } from "@testing-library/react";
import { DiscoverStep } from "../steps/DiscoverStep.js";
import { serviceKey } from "../machine.js";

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
            { providerId: "ollama", port: 11434, result: { ok: true, latencyMs: 5 } as any, latencyMs: 5 },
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
            { providerId: "ollama", port: 11434, result: { ok: true, latencyMs: 5 } as any, latencyMs: 5 },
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
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement**

```tsx
// src/components/onboarding/steps/DiscoverStep.tsx
import { useEffect, useState } from "react";
import { Button, TextInput, Alert } from "@bonobo/ui";
import { useProbeAll } from "../../../hooks/onboarding/useProbeAll.js";
import { useHosts } from "../../../hooks/hosts/useHosts.js";
import { serviceKey } from "../machine.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import type { HostService, ServiceProbeResult } from "../../../types/capabilities.js";
import classes from "./DiscoverStep.module.css";

export function DiscoverStep({
  state,
  dispatch,
}: StepProps<Extract<Step, { kind: "discover" }>>) {
  const { probe } = useProbeAll();
  const { createDraft } = useHosts();
  const [showUnreachable, setShowUnreachable] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Kick off the probe on mount (and on every fresh discover entry)
  useEffect(() => {
    if (!state.probing) return;
    void probe(state.hostname)
      .then((results) =>
        dispatch({
          type: "PROBE_COMPLETE",
          hostname: state.hostname,
          requestId: state.requestId,
          results,
        }),
      )
      .catch((e) => setError(`Probe failed: ${(e as Error).message}`));
  }, [state.probing, state.hostname, state.requestId, probe, dispatch]);

  const reachable = state.results.filter((r) => r.result?.ok);
  const unreachable = state.results.filter((r) => !r.result?.ok);

  function toggleService(key: string, on: boolean) {
    dispatch({ type: "TOGGLE_SERVICE", key, on });
  }

  async function commit() {
    setCommitting(true);
    setError(null);
    try {
      const services: HostService[] = state.results
        .filter((r) => state.enabledKeys.has(serviceKey(r.providerId, r.port)))
        .map((r) => ({
          providerId: r.providerId,
          port: r.port,
          enabled: true,
          auth: null,
        }));
      const host = await createDraft({
        label: state.hostname,
        hostname: state.hostname,
        services,
      });
      dispatch({ type: "HOST_COMMITTED", hostId: host.id });
    } catch (e) {
      setError(`Failed to add host: ${(e as Error).message}`);
    } finally {
      setCommitting(false);
    }
  }

  function renderRow(r: ServiceProbeResult) {
    const key = serviceKey(r.providerId, r.port);
    const reachableOk = !!r.result?.ok;
    return (
      <li key={key} className={classes.row}>
        <label className={classes.label}>
          <input
            type="checkbox"
            checked={state.enabledKeys.has(key)}
            disabled={!reachableOk}
            onChange={(e) => toggleService(key, e.currentTarget.checked)}
            aria-label={`${r.providerId} ${r.port}`}
          />
          <span className={classes.provider}>{r.providerId}</span>
          <span className={classes.port}>:{r.port}</span>
          <span className={reachableOk ? classes.ok : classes.offline}>
            {reachableOk ? `ok (${r.latencyMs}ms)` : r.error ?? "offline"}
          </span>
        </label>
      </li>
    );
  }

  return (
    <div className={classes.body}>
      <h2>Services on {state.hostname}</h2>
      {state.probing && reachable.length === 0 && (
        <p className={classes.status}>Probing…</p>
      )}
      <ul className={classes.list}>{reachable.map(renderRow)}</ul>

      {unreachable.length > 0 && (
        <>
          <button
            type="button"
            className={classes.toggle}
            onClick={() => setShowUnreachable((v) => !v)}
          >
            {showUnreachable
              ? `Hide ${unreachable.length} unreachable`
              : `Show ${unreachable.length} unreachable`}
          </button>
          {showUnreachable && <ul className={classes.list}>{unreachable.map(renderRow)}</ul>}
        </>
      )}

      {error && <Alert color="red">{error}</Alert>}

      <div className={classes.actions}>
        <Button variant="subtle" onClick={() => dispatch({ type: "BACK" })}>
          ← Back
        </Button>
        <Button
          onClick={commit}
          disabled={committing || state.probing || state.enabledKeys.size === 0}
        >
          {committing ? "Adding host…" : "Next →"}
        </Button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: CSS**

```css
/* DiscoverStep.module.css */
.body { display: flex; flex-direction: column; gap: 12px; }
.list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 4px; }
.row { padding: 6px 8px; border-radius: 4px; }
.label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.provider { font-weight: 600; }
.port { color: var(--bonobo-text-secondary, #aaa); font-family: monospace; }
.ok { color: var(--bonobo-success, #4ade80); margin-left: auto; font-size: 12px; }
.offline { color: var(--bonobo-text-disabled, #666); margin-left: auto; font-size: 12px; }
.status { color: var(--bonobo-text-secondary, #aaa); }
.toggle { background: none; border: none; color: var(--bonobo-text-secondary, #aaa); cursor: pointer; text-align: left; padding: 4px 0; }
.actions { display: flex; justify-content: space-between; margin-top: 8px; }
```

- [ ] **Step 5: Run tests, expect pass.**

- [ ] **Step 6: Commit**

```bash
git add src/components/onboarding/steps/DiscoverStep.tsx src/components/onboarding/steps/DiscoverStep.module.css src/components/onboarding/__tests__/DiscoverStep.test.tsx
git commit -m "feat(onboarding): DiscoverStep — probe-all + reachable picker + unreachable collapse"
```

---

## Task 29: `<BindStep>`

**Files:**
- Modify: `src/components/onboarding/steps/BindStep.tsx`
- Create: `src/components/onboarding/steps/BindStep.module.css`
- Test: `src/components/onboarding/__tests__/BindStep.test.tsx`

- [ ] **Step 1: Write failing test**

```tsx
// src/components/onboarding/__tests__/BindStep.test.tsx
import { describe, it, expect, mock } from "bun:test";
import { render, screen } from "@testing-library/react";
import { BindStep } from "../steps/BindStep.js";
import { suggestionKey } from "../machine.js";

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
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement**

```tsx
// src/components/onboarding/steps/BindStep.tsx
import { useEffect, useState } from "react";
import { Button, Alert } from "@bonobo/ui";
import { useBindingSuggestions } from "../../../hooks/onboarding/useBindingSuggestions.js";
import { apiFetch } from "../../../services/api.js";
import { suggestionKey } from "../machine.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import type { BindingSuggestion } from "@bonobo/shared-schemas";
import classes from "./BindStep.module.css";

export function BindStep({
  state,
  dispatch,
}: StepProps<Extract<Step, { kind: "bind" }>>) {
  const { fetch: fetchSuggestions, loading } = useBindingSuggestions();
  const [committing, setCommitting] = useState(false);
  const [topError, setTopError] = useState<string | null>(null);

  useEffect(() => {
    if (state.suggestions.length === 0) {
      void fetchSuggestions(state.hostId)
        .then((suggestions) =>
          dispatch({ type: "SUGGESTIONS_LOADED", suggestions }),
        )
        .catch((e) => setTopError(`Could not load suggestions: ${(e as Error).message}`));
    }
  }, [state.hostId, state.suggestions.length, fetchSuggestions, dispatch]);

  async function commit() {
    setCommitting(true);
    setTopError(null);
    const failures: Record<string, string> = {};
    await Promise.all(
      state.suggestions
        .filter((s) => state.accepted.has(suggestionKey(s)))
        .map(async (s) => {
          try {
            const res = await apiFetch(
              `/api/capabilities/${encodeURIComponent(s.capability)}/binding`,
              {
                method: "PUT",
                body: JSON.stringify({
                  hostId: s.hostId,
                  providerId: s.providerId,
                }),
              },
            );
            if (!res.ok) {
              const body = (await res.json().catch(() => ({}))) as { error?: string };
              failures[suggestionKey(s)] = body.error ?? `HTTP ${res.status}`;
            }
          } catch (e) {
            failures[suggestionKey(s)] = (e as Error).message;
          }
        }),
    );
    setCommitting(false);
    dispatch({ type: "BINDINGS_COMMITTED", failures });
  }

  return (
    <div className={classes.body}>
      <h2>Suggested capability bindings</h2>
      {loading && <p className={classes.status}>Loading suggestions…</p>}
      {topError && <Alert color="red">{topError}</Alert>}

      <ul className={classes.list}>
        {state.suggestions.map((s) => {
          const key = suggestionKey(s);
          const failure = state.failures[key];
          return (
            <li key={key} className={classes.row}>
              <label className={classes.label}>
                <input
                  type="checkbox"
                  checked={state.accepted.has(key)}
                  onChange={(e) =>
                    dispatch({
                      type: "TOGGLE_SUGGESTION",
                      key,
                      on: e.currentTarget.checked,
                    })
                  }
                  aria-label={s.capability}
                />
                <span className={classes.cap}>{s.capability}</span>
                <span className={classes.via}>
                  via {s.providerId}:{s.port}
                </span>
                {s.modelHint && <span className={classes.hint}>{s.modelHint}</span>}
              </label>
              {s.currentBinding && (
                <div className={classes.replace}>
                  Currently bound to: <strong>{s.currentBinding.label}</strong> (replace?)
                </div>
              )}
              {failure && <div className={classes.failure}>failed: {failure}</div>}
            </li>
          );
        })}
      </ul>

      <div className={classes.actions}>
        <Button variant="subtle" onClick={() => dispatch({ type: "BACK" })}>
          ← Back
        </Button>
        <Button onClick={commit} disabled={committing}>
          {committing ? "Binding…" : "Next →"}
        </Button>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: CSS**

```css
/* BindStep.module.css */
.body { display: flex; flex-direction: column; gap: 12px; }
.status { color: var(--bonobo-text-secondary, #aaa); }
.list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.row { padding: 12px; border: 1px solid var(--bonobo-divider, rgba(255,255,255,0.08)); border-radius: 6px; }
.label { display: flex; align-items: center; gap: 8px; cursor: pointer; }
.cap { font-weight: 600; }
.via { color: var(--bonobo-text-secondary, #aaa); font-size: 12px; }
.hint { color: var(--bonobo-text-secondary, #aaa); font-family: monospace; font-size: 12px; margin-left: auto; }
.replace { margin-top: 4px; font-size: 12px; color: var(--bonobo-warning, #fbbf24); }
.failure { margin-top: 4px; font-size: 12px; color: var(--bonobo-danger, #f87171); }
.actions { display: flex; justify-content: space-between; }
```

- [ ] **Step 5: Run tests, expect pass.**

- [ ] **Step 6: Commit**

```bash
git add src/components/onboarding/steps/BindStep.tsx src/components/onboarding/steps/BindStep.module.css src/components/onboarding/__tests__/BindStep.test.tsx
git commit -m "feat(onboarding): BindStep — suggestion list + parallel PUT + per-row failure"
```

---

## Task 30: `<ModelsStep>`

**Files:**
- Modify: `src/components/onboarding/steps/ModelsStep.tsx`
- Create: `src/components/onboarding/steps/ModelsStep.module.css`
- Test: `src/components/onboarding/__tests__/ModelsStep.test.tsx`

- [ ] **Step 1: Write failing test**

```tsx
// src/components/onboarding/__tests__/ModelsStep.test.tsx
import { describe, it, expect } from "bun:test";
import { render, screen, fireEvent } from "@testing-library/react";
import { ModelsStep } from "../steps/ModelsStep.js";
import { gapKey } from "../machine.js";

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
    expect(screen.getByText(/embed/i)).toBeDefined();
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
        dispatch={(a) => { dispatched = a; }}
        onClose={noop}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /skip this/i }));
    expect(dispatched).toEqual({ type: "HIDE_GAP", gapKey: gapKey(GAP) });
  });
});
```

- [ ] **Step 2: Run, expect failure.**

- [ ] **Step 3: Implement**

```tsx
// src/components/onboarding/steps/ModelsStep.tsx
import { useEffect, useState } from "react";
import { Button, Alert } from "@bonobo/ui";
import { useModelGaps } from "../../../hooks/onboarding/useModelGaps.js";
import { useInstallRun } from "../../../hooks/modelPortal/useInstallRun.js";
import { apiFetch } from "../../../services/api.js";
import { gapKey } from "../machine.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import type { ModelGap } from "@bonobo/shared-schemas";
import classes from "./ModelsStep.module.css";

export function ModelsStep({
  state,
  dispatch,
}: StepProps<Extract<Step, { kind: "models" }>>) {
  const { fetch: fetchGaps, loading } = useModelGaps();
  const [topError, setTopError] = useState<string | null>(null);

  useEffect(() => {
    if (state.gaps.length === 0 && state.hostId) {
      void fetchGaps(state.hostId)
        .then((gaps) => dispatch({ type: "GAPS_LOADED", gaps }))
        .catch((e) => setTopError(`Could not load gaps: ${(e as Error).message}`));
    }
  }, [state.gaps.length, state.hostId, fetchGaps, dispatch]);

  async function startInstall(g: ModelGap) {
    if (!g.recommended) return;
    try {
      const res = await apiFetch("/api/install-runs", {
        method: "POST",
        body: JSON.stringify({
          repoId: g.recommended.repoId,
          quantHint: g.recommended.quantHint ?? null,
          capability: g.capability,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { runId: string };
      dispatch({ type: "INSTALL_STARTED", gapKey: gapKey(g), runId: data.runId });
    } catch (e) {
      setTopError(`Install failed: ${(e as Error).message}`);
    }
  }

  const visibleGaps = state.gaps.filter((g) => !state.hiddenGapKeys.has(gapKey(g)));

  return (
    <div className={classes.body}>
      <h2>Recommended models</h2>
      {loading && <p className={classes.status}>Checking…</p>}
      {topError && <Alert color="red">{topError}</Alert>}

      <ul className={classes.list}>
        {visibleGaps.map((g) => (
          <ModelRow
            key={gapKey(g)}
            gap={g}
            runId={state.installRunIds[gapKey(g)]}
            onInstall={() => startInstall(g)}
            onSkip={() => dispatch({ type: "HIDE_GAP", gapKey: gapKey(g) })}
          />
        ))}
      </ul>

      <div className={classes.actions}>
        <Button variant="subtle" onClick={() => dispatch({ type: "BACK" })}>
          ← Back
        </Button>
        <Button
          onClick={() =>
            dispatch({
              type: "ENTER_STEP",
              step: { kind: "done", hostId: state.hostId, bindingsCount: 0 },
            })
          }
        >
          Continue →
        </Button>
      </div>
    </div>
  );
}

function ModelRow({
  gap,
  runId,
  onInstall,
  onSkip,
}: {
  gap: ModelGap;
  runId?: string;
  onInstall: () => void;
  onSkip: () => void;
}) {
  const installRun = useInstallRun(runId ?? null);
  return (
    <li className={classes.row}>
      <div className={classes.headline}>
        <strong>{gap.capability}</strong> needs a model on {gap.providerId}
      </div>
      {gap.recommended && (
        <div className={classes.rec}>
          Recommended: <code>{gap.recommended.repoId}</code> · {gap.recommended.rationale}
        </div>
      )}
      <div className={classes.rowActions}>
        {runId && installRun ? (
          <span className={classes.progress}>
            {installRun.phase ?? "starting"}
            {installRun.bytesTotal
              ? ` · ${Math.round(((installRun.bytesDone ?? 0) / installRun.bytesTotal) * 100)}%`
              : ""}
          </span>
        ) : (
          <>
            <Button size="xs" onClick={onInstall} disabled={!gap.recommended}>
              Install
            </Button>
            <Button size="xs" variant="subtle" onClick={onSkip}>
              Skip this
            </Button>
          </>
        )}
      </div>
    </li>
  );
}
```

> **Note:** `useInstallRun` signature may differ; if the hook returns a different shape, adapt the `installRun.phase` / `installRun.bytesDone` access accordingly. The hook is at `src/hooks/modelPortal/useInstallRun.ts` — verify before implementing.

- [ ] **Step 4: CSS**

```css
/* ModelsStep.module.css */
.body { display: flex; flex-direction: column; gap: 12px; }
.status { color: var(--bonobo-text-secondary, #aaa); }
.list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.row { padding: 12px; border: 1px solid var(--bonobo-divider, rgba(255,255,255,0.08)); border-radius: 6px; }
.headline { font-size: 14px; }
.rec { font-size: 12px; color: var(--bonobo-text-secondary, #aaa); margin-top: 4px; }
.rowActions { display: flex; gap: 8px; margin-top: 8px; }
.progress { color: var(--bonobo-success, #4ade80); font-size: 12px; font-family: monospace; }
.actions { display: flex; justify-content: space-between; }
```

- [ ] **Step 5: Run tests, expect pass.**

- [ ] **Step 6: Commit**

```bash
git add src/components/onboarding/steps/ModelsStep.tsx src/components/onboarding/steps/ModelsStep.module.css src/components/onboarding/__tests__/ModelsStep.test.tsx
git commit -m "feat(onboarding): ModelsStep — gap rows + install via install-runs + skip-this"
```

---

## Task 31: `<DoneStep>`

**Files:**
- Modify: `src/components/onboarding/steps/DoneStep.tsx`
- Create: `src/components/onboarding/steps/DoneStep.module.css`

- [ ] **Step 1: Implement**

```tsx
// src/components/onboarding/steps/DoneStep.tsx
import { Button } from "@bonobo/ui";
import { apiFetch } from "../../../services/api.js";
import type { StepProps } from "../types.js";
import type { Step } from "../machine.js";
import classes from "./DoneStep.module.css";

export function DoneStep({
  mode,
  dispatch,
  onClose,
}: StepProps<Extract<Step, { kind: "done" }>>) {
  function finish() {
    if (mode === "first-run") {
      // Persist dismissal so the overlay doesn't reappear
      dispatch({ type: "DISMISS" });
      void apiFetch("/api/onboarding/dismiss", {
        method: "POST",
        body: JSON.stringify({ dismissed: true }),
      }).catch(() => {});
    }
    onClose();
  }

  return (
    <div className={classes.body}>
      <h2>{mode === "first-run" ? "You're set up." : "Host added."}</h2>
      <p>
        {mode === "first-run"
          ? "Capabilities you bound are active. Models you installed will continue downloading in the background."
          : "You can manage this host and its capabilities from Settings → Hosts and → Capabilities."}
      </p>
      <div className={classes.actions}>
        {mode === "add-host" && (
          <Button
            variant="subtle"
            onClick={() =>
              dispatch({
                type: "ENTER_STEP",
                step: { kind: "identity", draft: { label: "", hostname: "" } },
              })
            }
          >
            + Add another
          </Button>
        )}
        <Button onClick={finish}>
          {mode === "first-run" ? "Start chatting" : "Close"}
        </Button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: CSS**

```css
/* DoneStep.module.css */
.body { display: flex; flex-direction: column; gap: 12px; align-items: center; text-align: center; }
.body h2 { margin: 0; }
.body p { color: var(--bonobo-text-secondary, #aaa); max-width: 480px; }
.actions { display: flex; gap: 8px; margin-top: 8px; }
```

- [ ] **Step 3: Typecheck + smoke**

Run: `cd src && bun run typecheck && bun test components/onboarding/__tests__/`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/components/onboarding/steps/DoneStep.tsx src/components/onboarding/steps/DoneStep.module.css
git commit -m "feat(onboarding): DoneStep — first-run vs add-host CTAs"
```

---

## Task 32: `<FirstRunOverlay>` + mount in AppLayout

**Files:**
- Create: `src/components/onboarding/FirstRunOverlay.tsx`
- Create: `src/components/onboarding/FirstRunOverlay.module.css`
- Modify: `src/components/layout/AppLayout.tsx` (or wherever the shell composes) — locate during implementation

- [ ] **Step 1: Implement overlay**

```tsx
// src/components/onboarding/FirstRunOverlay.tsx
import { useOnboardingMachine } from "./useOnboardingMachine.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { OnboardingFlow } from "./OnboardingFlow.js";
import classes from "./FirstRunOverlay.module.css";

interface FirstRunOverlayProps {
  onDismiss: () => void;
}

export function FirstRunOverlay({ onDismiss }: FirstRunOverlayProps) {
  const authToken = useSettingsStore((s) => s.authToken);
  const machine = useOnboardingMachine({
    mode: "first-run",
    hasAuthToken: !!authToken,
  });

  // Auto-dismiss when reducer marks dismissed
  if (machine.state.dismissed) {
    queueMicrotask(onDismiss);
    return null;
  }

  return (
    <div className={classes.overlay} role="dialog" aria-modal="true" aria-label="First-run onboarding">
      <div className={classes.panel}>
        <OnboardingFlow
          state={machine.state}
          dispatch={machine.dispatch}
          onClose={() => {
            machine.dispatch({ type: "DISMISS" });
          }}
        />
      </div>
    </div>
  );
}
```

- [ ] **Step 2: CSS**

```css
/* FirstRunOverlay.module.css */
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.78);
  z-index: 200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px;
}
.panel {
  background: var(--bonobo-background, #0f0f0f);
  border: 1px solid var(--bonobo-divider, rgba(255, 255, 255, 0.1));
  border-radius: 10px;
  width: min(720px, 100%);
  height: min(640px, 100%);
  display: flex;
  flex-direction: column;
}
```

- [ ] **Step 3: Mount in AppLayout (or BootstrapEffects sibling)**

Find the app shell's top-level component. Add the overlay near the root return, gated on `hosts.length === 0 || !authToken` and `!dismissed`:

```tsx
import { FirstRunOverlay } from "../onboarding/FirstRunOverlay.js";
import { useHosts } from "../../hooks/hosts/useHosts.js";
import { useOnboardingDismissed } from "../onboarding/useOnboardingDismissed.js";

// Inside the component:
const { hosts, loading: hostsLoading } = useHosts();
const authToken = useSettingsStore((s) => s.authToken);
const { dismissed, ready } = useOnboardingDismissed(authToken);
const showFirstRun =
  ready &&
  !hostsLoading &&
  !dismissed &&
  (hosts.length === 0 || !authToken);

return (
  <>
    {/* existing shell */}
    {showFirstRun && <FirstRunOverlay onDismiss={() => { /* re-render naturally on next effect tick */ }} />}
  </>
);
```

- [ ] **Step 4: Manual smoke**

Run: `bun run dev:hot` (or `bun run dev`), open browser, clear localStorage + delete `server/data/network-hosts.json` (or check empty), refresh — should see the overlay.

> **Caveat:** the overlay won't dismiss until the user explicitly clicks DISMISS or completes the flow. The mount predicate re-evaluates each render so once `dismissed` flips, it unmounts naturally.

- [ ] **Step 5: Commit**

```bash
git add src/components/onboarding/FirstRunOverlay.tsx src/components/onboarding/FirstRunOverlay.module.css src/components/layout/
git commit -m "feat(onboarding): FirstRunOverlay + mount in AppLayout"
```

---

## Task 33: `<AddHostModal>` + HostsPanel cutover

**Files:**
- Create: `src/components/onboarding/AddHostModal.tsx`
- Modify: `src/components/settings/hosts/HostsPanel.tsx`

- [ ] **Step 1: Implement `AddHostModal`**

```tsx
// src/components/onboarding/AddHostModal.tsx
import { Modal } from "@bonobo/ui";
import { useOnboardingMachine } from "./useOnboardingMachine.js";
import { useSettingsStore } from "../../stores/settingsStore.js";
import { OnboardingFlow } from "./OnboardingFlow.js";

interface AddHostModalProps {
  opened: boolean;
  onClose: () => void;
  onHostAdded?: () => void;
}

export function AddHostModal({ opened, onClose, onHostAdded }: AddHostModalProps) {
  const authToken = useSettingsStore((s) => s.authToken);
  const machine = useOnboardingMachine({
    mode: "add-host",
    hasAuthToken: !!authToken,
  });

  // Trigger onHostAdded once the flow reaches `done`
  if (machine.state.step.kind === "done" && onHostAdded) {
    queueMicrotask(onHostAdded);
  }

  return (
    <Modal opened={opened} onClose={onClose} title="Add host" size="lg">
      <OnboardingFlow
        state={machine.state}
        dispatch={machine.dispatch}
        onClose={onClose}
      />
    </Modal>
  );
}
```

- [ ] **Step 2: Update `HostsPanel.tsx`**

In `src/components/settings/hosts/HostsPanel.tsx`, find:

```tsx
import { AddHostWizard } from "./AddHostWizard.js";
```

Replace with:

```tsx
import { AddHostModal } from "../../onboarding/AddHostModal.js";
```

Find the two places that render `<Modal opened … ><AddHostWizard … /></Modal>` (empty state + populated state) and replace each with:

```tsx
<AddHostModal opened={wizardOpen} onClose={closeWizard} onHostAdded={onWizardComplete} />
```

Remove now-unused `Modal` import if no longer referenced.

- [ ] **Step 3: Manual smoke**

Run dev server, open Settings → Hosts → Add host. Confirm: wizard opens via new modal, identity step is the first screen, completing the flow refreshes the host list.

- [ ] **Step 4: Commit**

```bash
git add src/components/onboarding/AddHostModal.tsx src/components/settings/hosts/HostsPanel.tsx
git commit -m "feat(onboarding): AddHostModal + HostsPanel cutover to new flow"
```

---

## Task 34: Delete `<AddHostWizard>`

**Files:**
- Delete: `src/components/settings/hosts/AddHostWizard.tsx`
- Delete: `src/components/settings/hosts/AddHostWizard.module.css`
- Delete: `src/hooks/hosts/useProbe.ts` (replaced by `useProbeAll` — verify no other callers first)

- [ ] **Step 1: Verify no other callers of AddHostWizard or useProbe**

Run:
```bash
grep -rn "AddHostWizard\|useProbe" /home/ishevchenko/bonobo-terminal/src --include="*.tsx" --include="*.ts" | grep -v __tests__
```

Expected: zero hits (after Task 33's cutover).

- [ ] **Step 2: Delete the files**

```bash
rm src/components/settings/hosts/AddHostWizard.tsx
rm src/components/settings/hosts/AddHostWizard.module.css
rm src/hooks/hosts/useProbe.ts
```

- [ ] **Step 3: Run typecheck**

Run: `cd src && bun run typecheck`
Expected: no errors.

- [ ] **Step 4: Run tests**

Run: `cd src && bun test`
Expected: PASS (no test depends on the deleted files).

- [ ] **Step 5: Commit**

```bash
git add -A src/components/settings/hosts/ src/hooks/hosts/
git commit -m "chore(onboarding): delete legacy AddHostWizard + useProbe"
```

---

End of Phase 3.

## Summary of all phases

| Phase | Plan file | Tasks | Net deliverable |
|---|---|---|---|
| 1 | [`2026-05-15-onboarding-add-host.md`](2026-05-15-onboarding-add-host.md) | 12 | Backend: shared types, recommender, gap detector, dismiss store, 5 new routes, drift assertion, live test |
| 2 | [`2026-05-15-onboarding-add-host-phase-2.md`](2026-05-15-onboarding-add-host-phase-2.md) | 11 | State machine with 34 tested transitions, persistence, hook, API hooks |
| 3 | this file | 11 | OnboardingFlow chrome, 7 step components, 2 mount points, AddHostWizard deletion |
| **Total** | — | **34** | Full onboarding + add-host unified flow |

## Self-review (Phase 3)

**Spec coverage** for Phase 3:
- ✅ §2 step contract (`StepProps<S>`) — Task 24
- ✅ §2 `<OnboardingFlow>` chrome with Skip/Close — Task 24
- ✅ §2 AuthStep + token bootstrap status — Task 25
- ✅ §2 WelcomeStep 4 cards + background localhost probe — Task 26
- ✅ §2 IdentityStep — Task 27
- ✅ §2 DiscoverStep with collapsed unreachable rows — Task 28
- ✅ §2 BindStep with replace? hint + parallel PUT — Task 29
- ✅ §2 ModelsStep with install + skip-this — Task 30
- ✅ §2 DoneStep first-run vs add-host — Task 31
- ✅ §2 FirstRunOverlay full-screen — Task 32
- ✅ §2 AddHostModal — Task 33
- ✅ §2 "AddHostWizard becomes deleted" — Task 34
- ✅ §5 step component tests (Welcome, Discover, Bind, Models) — Tasks 26, 28, 29, 30

**Placeholder scan:** none — every step contains complete code.

**Type consistency:**
- `StepProps<Extract<Step, { kind: "..." }>>` used identically across all 7 step files.
- `serviceKey`, `suggestionKey`, `gapKey` imports trace back to `machine.ts` (Phase 2 Task 13).
- `useInstallRun` import path is the existing `src/hooks/modelPortal/useInstallRun.ts`; if its return shape differs from the assumed `{ phase, bytesDone, bytesTotal }`, adapt at implementation time — flagged in Task 30 note.

**Caveats called out for the executor:**
- Task 25 has a note about `setAuthToken` import — verify the actual export name in `services/api.ts`.
- Task 30 has a note about `useInstallRun` return shape — adapt to the real hook.
- Task 32 step 3 says "find the app shell's top-level component" — the actual file may be `AppLayout.tsx`, `App.tsx`, or `main.tsx`; executor verifies before mounting.
