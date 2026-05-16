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
    void probe("localhost")
      .then((results) => {
        dispatch({ type: "PROBE_COMPLETE", hostname: "localhost", requestId, results });
      })
      .catch(() => {});
  }, [probe, dispatch]);

  return (
    <div className={classes.body}>
      <h2>Welcome to Bonobo Terminal</h2>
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
          <strong>Local LLM</strong>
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
          <strong>Remote inference</strong>
          <span>Point at a NAS, workstation, or any LAN host running a provider.</span>
        </button>

        <button
          className={classes.card}
          onClick={() => {
            dispatch({ type: "DISMISS" });
            void apiFetch("/api/onboarding/dismiss", {
              method: "POST",
              body: JSON.stringify({ dismissed: true }),
            }).catch(() => {});
          }}
        >
          <IconCloud size={28} />
          <strong>Cloud provider</strong>
          <span>Synthetic, Anthropic, DeepInfra, or MiniMax. Configure in Settings.</span>
        </button>

        <button
          className={classes.cardSkip}
          onClick={() => dispatch({ type: "DISMISS" })}
        >
          <IconArrowRight size={28} />
          <strong>Skip — I'll set this up later</strong>
          <span>You can re-open this flow from Settings &rarr; Hosts &rarr; Add host.</span>
        </button>
      </div>
    </div>
  );
}
