/**
 * InferenceTuning — blocky settings panel with preset-based controls
 * for llama-server tuning parameters. Auto-saves on change.
 */
import { useState, useEffect, useCallback, type MutableRefObject } from "react";
import { Tooltip, NumberInput, Button, Select } from "@bonobo/ui";
import { SquareToggle } from "@bonobo/ui";
import { useDebouncedValue } from "@bonobo/ui";
import { IconChevronRight, IconRefresh, IconAlertTriangle } from "@tabler/icons-react";
import { apiFetch } from "../../../services/api";
import classes from "./InferenceTuning.module.css";

interface OverrideValues {
  // GPU / offloading
  gpuLayers?: number;
  autoFit?: boolean;
  fitMargin?: number;
  cpuMoe?: boolean;
  // Context / memory
  contextSize?: number;
  batchSize?: number;
  ubatchSize?: number;
  cacheTypeK?: string;
  cacheTypeV?: string;
  cacheRam?: number;
  // Performance
  threads?: number;
  parallelSlots?: number;
  flashAttention?: boolean;
  // Speculative decoding
  specType?: string;
  specNgramSizeN?: number;
  draftMin?: number;
  draftMax?: number;
  // Reasoning / tool calling
  nativeToolCalling?: boolean;
  thinkingBudget?: number;
  // Sampling
  temperature?: number;
  topP?: number;
  minP?: number;
  repeatPenalty?: number;
}

interface Props {
  presetId: string | null;
  isRemote: boolean;
  isRunning: boolean;
  onRestartNeeded?: () => void;
  /** When true, hides the collapsible header and shows controls directly. */
  headless?: boolean;
  /** Fields suggested by auto-tune — highlighted purple in the UI. */
  suggestedChanges?: Record<string, unknown>;
  /** Current config values for suggested fields — used to show before→after diff. */
  suggestedFromConfig?: Record<string, unknown>;
  /** Ref populated with a refresh callback so parent can trigger re-fetch after external saves. */
  onRefreshRef?: MutableRefObject<(() => void) | null>;
}

/** Section header inside the tuning body. */
function SectionLabel({ children }: { children: React.ReactNode }) {
  return <div className={classes.tuningSectionLabel}>{children}</div>;
}

/** Label column with name + inline description (desc also shown as tooltip for compact modes). */
function Label({ name, desc, changed, hint }: { name: string; desc: string; changed?: true; hint?: string | null }) {
  return (
    <Tooltip label={desc} withArrow multiline w={220} fz={10}>
      <div className={classes.tuningLabelCol}>
        <span className={classes.tuningLabel} data-changed={changed}>{name}</span>
        {hint ? (
          <span className={classes.tuningDiffHint}>{hint}</span>
        ) : (
          <span className={classes.tuningDesc}>{desc}</span>
        )}
      </div>
    </Tooltip>
  );
}

/* ── Preset option definitions ───────────────────────────────── */

const CONTEXT_PRESETS = [
  { value: "4096", label: "4K" },
  { value: "8192", label: "8K" },
  { value: "16384", label: "16K" },
  { value: "32768", label: "32K" },
  { value: "65536", label: "64K" },
  { value: "131072", label: "128K" },
];

const BATCH_PRESETS = [
  { value: "512", label: "512" },
  { value: "1024", label: "1024" },
  { value: "2048", label: "2048" },
  { value: "4096", label: "4096" },
];

const UBATCH_PRESETS = [
  { value: "128", label: "128" },
  { value: "256", label: "256" },
  { value: "512", label: "512" },
  { value: "1024", label: "1024" },
];

const CACHE_RAM_PRESETS = [
  { value: "0", label: "Off" },
  { value: "4096", label: "4 GB" },
  { value: "8192", label: "8 GB" },
  { value: "16384", label: "16 GB" },
  { value: "-1", label: "Unlimited" },
];

const THREAD_PRESETS = [
  { value: "4", label: "4" },
  { value: "8", label: "8" },
  { value: "12", label: "12" },
  { value: "16", label: "16" },
];

const THINKING_PRESETS = [
  { value: "0", label: "Disabled" },
  { value: "4096", label: "4K tokens" },
  { value: "8192", label: "8K tokens" },
  { value: "16384", label: "16K tokens" },
  { value: "-1", label: "Unlimited" },
];

const TEMPERATURE_PRESETS = [
  { value: "0", label: "Deterministic (0)" },
  { value: "0.3", label: "Focused (0.3)" },
  { value: "0.6", label: "Balanced (0.6)" },
  { value: "0.8", label: "Creative (0.8)" },
  { value: "1.2", label: "Wild (1.2)" },
];

const REPEAT_PENALTY_PRESETS = [
  { value: "1.0", label: "Off (1.0)" },
  { value: "1.05", label: "Light (1.05)" },
  { value: "1.1", label: "Moderate (1.1)" },
  { value: "1.15", label: "Strong (1.15)" },
];

const FIT_MARGIN_PRESETS = [
  { value: "512", label: "512 MiB" },
  { value: "1024", label: "1024 MiB" },
  { value: "2048", label: "2048 MiB" },
];

/** Convert a numeric override to a Select value string, or null if not set. */
function numToSelect(v: number | undefined): string | null {
  return v !== undefined ? String(v) : null;
}

/** Convert a Select value string to a number override, or undefined to clear. */
function selectToNum(v: string | null | undefined): number | undefined {
  return v ? Number(v) : undefined;
}

export function InferenceTuning({ presetId, isRemote, isRunning, onRestartNeeded, headless, suggestedChanges, suggestedFromConfig, onRefreshRef }: Props) {
  const [open, setOpen] = useState(!!headless);
  const [overrides, setOverrides] = useState<OverrideValues>({});
  const [saved, setSaved] = useState<OverrideValues>({});
  const [base, setBase] = useState<Partial<OverrideValues>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const fetchOverrides = useCallback(async () => {
    if (!presetId || isRemote) return;
    try {
      const res = await apiFetch(`/api/llama/overrides?presetId=${presetId}`);
      const data = await res.json();
      const ov = data.overrides ?? {};
      setOverrides(ov);
      setSaved(ov);
      setBase(data.base ?? {});
      setDirty(false);
    } catch {
      setOverrides({});
      setSaved({});
      setBase({});
    }
  }, [presetId, isRemote]);

  useEffect(() => { fetchOverrides(); }, [fetchOverrides]);

  // Expose refresh to parent (e.g., SpeedTestModal after auto-tune apply)
  useEffect(() => {
    if (onRefreshRef) onRefreshRef.current = fetchOverrides;
    return () => { if (onRefreshRef) onRefreshRef.current = null; };
  }, [onRefreshRef, fetchOverrides]);

  useEffect(() => {
    setDirty(JSON.stringify(overrides) !== JSON.stringify(saved));
  }, [overrides, saved]);

  const debouncedOverrides = useDebouncedValue(overrides, 600);

  useEffect(() => {
    if (!presetId || isRemote) return;
    if (JSON.stringify(debouncedOverrides) === JSON.stringify(saved)) return;

    const save = async () => {
      setSaving(true);
      try {
        const clean: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(debouncedOverrides)) {
          if (v !== undefined) clean[k] = v;
        }
        await apiFetch(`/api/llama/overrides/${presetId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(clean),
        });
        setSaved(debouncedOverrides);
        setDirty(false);
      } catch (err) {
        console.error("Failed to save overrides:", err);
      } finally {
        setSaving(false);
      }
    };
    save();
  }, [debouncedOverrides, presetId, isRemote, saved]);

  const update = (field: keyof OverrideValues, value: unknown) => {
    setOverrides(prev => ({ ...prev, [field]: value }));
  };

  const resetAll = async () => {
    if (!presetId) return;
    try {
      await apiFetch(`/api/llama/overrides/${presetId}`, { method: "DELETE" });
      setOverrides({});
      setSaved({});
      setDirty(false);
    } catch (err) {
      console.error("Failed to clear overrides:", err);
    }
  };

  if (!presetId || isRemote) return null;

  const hasOverrides = Object.keys(saved).length > 0;
  const ch = (field: keyof OverrideValues) => overrides[field] !== undefined || undefined;
  /** True (as data attr) when auto-tune suggests changing this field. */
  const sg = (field: string) => suggestedChanges?.[field] !== undefined || undefined;
  /** Show base preset value as placeholder when no override is set. */
  const bp = (field: keyof OverrideValues) => {
    const v = base[field];
    return v !== undefined ? String(v) : "default";
  };
  /** Format a before→after diff hint for auto-tune suggested fields. */
  const diff = (field: string): string | null => {
    if (!suggestedChanges || suggestedChanges[field] === undefined) return null;
    const from = suggestedFromConfig?.[field];
    const to = suggestedChanges[field];
    if (from === undefined || from === to) return null;
    const fmt = (v: unknown) => v === null ? "off" : v === true ? "on" : v === false ? "off" : String(v);
    return `${fmt(from)} \u2192 ${fmt(to)}`;
  };

  // Effective values: override wins, then base preset, then false
  const effectiveAutoFit = overrides.autoFit ?? (base.autoFit as boolean | undefined) ?? false;
  const effectiveCpuMoe = overrides.cpuMoe ?? (base.cpuMoe as boolean | undefined) ?? false;
  const effectiveNativeTools = overrides.nativeToolCalling ?? (base.nativeToolCalling as boolean | undefined) ?? true;
  const hasMmproj = !!(base as Record<string, unknown>).mmproj;
  const hasUseModelTemplate = !!(base as Record<string, unknown>).useModelTemplate;
  // Spec decoding is incompatible with native tool calling, vision (mmproj), and useModelTemplate+jinja
  const specDisabled = effectiveNativeTools || hasMmproj || hasUseModelTemplate;
  const specDisabledReason = effectiveNativeTools
    ? "Incompatible with native tool calling"
    : hasMmproj
      ? "Incompatible with vision (mmproj)"
      : "Incompatible with model template";

  return (
    <div className={headless ? undefined : classes.tuningSection}>
      {/* ── Header (hidden in headless mode) ── */}
      {!headless && <button
        className={classes.tuningHeader}
        onClick={() => setOpen(!open)}
        type="button"
      >
        <span>Tuning Parameters</span>
        {hasOverrides && <span className={classes.tuningBadge}>{Object.keys(saved).length}</span>}
        {dirty && isRunning && (
          <Tooltip label="Restart to apply changes">
            <IconAlertTriangle size={14} className={classes.tuningDirtyIcon} />
          </Tooltip>
        )}
        {saving && <span className={classes.tuningSaving}>saving...</span>}
        <IconChevronRight
          size={11}
          className={classes.tuningChevron}
          data-open={(headless || open) ? true : undefined}
        />
      </button>}

      <div className={headless ? undefined : classes.tuningBodyWrap} data-open={(headless || open) ? true : undefined}>
        <div className={classes.tuningBody}>
          <div className={classes.tuningControls}>

            {/* ── GPU / Offloading ── */}
            <SectionLabel>GPU / Offloading</SectionLabel>

            <div className={classes.tuningRow} data-changed={ch("autoFit")} data-suggested={sg("autoFit")}>
              <Label name="Auto-fit VRAM" desc="Probe free GPU memory and place tensors optimally. Overrides GPU layers." changed={ch("autoFit")} hint={diff("autoFit")} />
              <SquareToggle
                size="xs"
                checked={effectiveAutoFit}
                onChange={(e) => update("autoFit", e.currentTarget.checked || undefined)}
              />
            </div>

            {!effectiveAutoFit && (
              <div className={classes.tuningRow} data-changed={ch("gpuLayers")} data-suggested={sg("gpuLayers")}>
                <Label name="GPU layers" desc="Layers offloaded to GPU. 999 = all. Lower uses more CPU RAM." changed={ch("gpuLayers")} hint={diff("gpuLayers")} />
                <NumberInput size="xs" w={100} radius={0} min={0} max={999}
                  value={overrides.gpuLayers ?? ""} onChange={(v) => update("gpuLayers", v === "" ? undefined : Number(v))}
                  placeholder={bp("gpuLayers")} />
              </div>
            )}

            {effectiveAutoFit && (
              <div className={classes.tuningRow} data-changed={ch("fitMargin")} data-suggested={sg("fitMargin")}>
                <Label name="Fit margin" desc="VRAM safety margin for KV cache growth during auto-placement." changed={ch("fitMargin")} />
                <Select size="xs" w={120} radius={0}
                  data={FIT_MARGIN_PRESETS}
                  value={numToSelect(overrides.fitMargin)} onChange={(v) => update("fitMargin", selectToNum(v))}
                  placeholder={bp("fitMargin")} clearable />
              </div>
            )}

            {!effectiveAutoFit && (
              <div className={classes.tuningRow} data-changed={ch("cpuMoe")} data-suggested={sg("cpuMoe")}>
                <Label name="CPU MoE experts" desc="Keep MoE expert FFN in CPU, attention on GPU. Faster for MoE models." changed={ch("cpuMoe")} />
                <SquareToggle size="xs" checked={effectiveCpuMoe}
                  onChange={(e) => update("cpuMoe", e.currentTarget.checked || undefined)} />
              </div>
            )}

            {/* ── Context / Memory ── */}
            <SectionLabel>Context / Memory</SectionLabel>

            <div className={classes.tuningRow} data-changed={ch("contextSize")} data-suggested={sg("contextSize")}>
              <Label name="Context size" desc="Context window in tokens. Larger = more memory per slot." changed={ch("contextSize")} hint={diff("contextSize")} />
              <Select size="xs" w={120} radius={0}
                data={CONTEXT_PRESETS}
                value={numToSelect(overrides.contextSize)} onChange={(v) => update("contextSize", selectToNum(v))}
                placeholder={bp("contextSize")} clearable />
            </div>

            <div className={classes.tuningRow} data-changed={ch("batchSize")} data-suggested={sg("batchSize")}>
              <Label name="Batch size" desc="Prompt processing batch. Larger = faster prefill, more VRAM." changed={ch("batchSize")} hint={diff("batchSize")} />
              <Select size="xs" w={120} radius={0}
                data={BATCH_PRESETS}
                value={numToSelect(overrides.batchSize)} onChange={(v) => update("batchSize", selectToNum(v))}
                placeholder={bp("batchSize")} clearable />
            </div>

            <div className={classes.tuningRow} data-changed={ch("ubatchSize")} data-suggested={sg("ubatchSize")}>
              <Label name="Micro-batch" desc="Physical batch size, must be <= batch. Reduces peak GPU during prefill." changed={ch("ubatchSize")} hint={diff("ubatchSize")} />
              <Select size="xs" w={120} radius={0}
                data={UBATCH_PRESETS}
                value={numToSelect(overrides.ubatchSize)} onChange={(v) => update("ubatchSize", selectToNum(v))}
                placeholder={bp("ubatchSize")} clearable />
            </div>

            <div className={classes.tuningRow} data-changed={ch("cacheTypeK")} data-suggested={sg("cacheTypeK")}>
              <Label name="KV cache K" desc="Key quantization. Lower = less VRAM, slight quality trade-off." changed={ch("cacheTypeK")} hint={diff("cacheTypeK")} />
              <Select size="xs" w={120} radius={0}
                data={["f16", "q8_0", "q8_kv", "q5_1", "q5_0", "q4_1", "q4_0", "iq4_nl"]}
                value={overrides.cacheTypeK ?? null} onChange={(v) => update("cacheTypeK", v || undefined)}
                placeholder={bp("cacheTypeK")} clearable />
            </div>

            <div className={classes.tuningRow} data-changed={ch("cacheTypeV")} data-suggested={sg("cacheTypeV")}>
              <Label name="KV cache V" desc="Value quantization. Usually same as K." changed={ch("cacheTypeV")} hint={diff("cacheTypeV")} />
              <Select size="xs" w={120} radius={0}
                data={["f16", "q8_0", "q8_kv", "q5_1", "q5_0", "q4_1", "q4_0", "iq4_nl"]}
                value={overrides.cacheTypeV ?? null} onChange={(v) => update("cacheTypeV", v || undefined)}
                placeholder={bp("cacheTypeV")} clearable />
            </div>

            <div className={classes.tuningRow} data-changed={ch("cacheRam")} data-suggested={sg("cacheRam")}>
              <Label name="Prompt cache" desc="Host-memory KV cache for instant prefix reuse." changed={ch("cacheRam")} hint={diff("cacheRam")} />
              <Select size="xs" w={120} radius={0}
                data={CACHE_RAM_PRESETS}
                value={numToSelect(overrides.cacheRam)} onChange={(v) => update("cacheRam", selectToNum(v))}
                placeholder={bp("cacheRam")} clearable />
            </div>

            {/* ── Performance ── */}
            <SectionLabel>Performance</SectionLabel>

            <div className={classes.tuningRow} data-changed={ch("threads")} data-suggested={sg("threads")}>
              <Label name="CPU threads" desc="Threads for generation. Auto-detected if unset." changed={ch("threads")} hint={diff("threads")} />
              <Select size="xs" w={120} radius={0}
                data={THREAD_PRESETS}
                value={numToSelect(overrides.threads)} onChange={(v) => update("threads", selectToNum(v))}
                placeholder={base.threads ? bp("threads") : "auto"} clearable />
            </div>

            <div className={classes.tuningRow} data-changed={ch("flashAttention")} data-suggested={sg("flashAttention")}>
              <Label name="Flash attention" desc="Reduces VRAM and speeds up long-context. Disable for compat debugging." changed={ch("flashAttention")} hint={diff("flashAttention")} />
              <Select size="xs" w={120} radius={0}
                data={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]}
                value={overrides.flashAttention === true ? "on" : overrides.flashAttention === false ? "off" : null}
                onChange={(v) => update("flashAttention", v === "on" ? true : v === "off" ? false : undefined)}
                placeholder={base.flashAttention === true ? "on" : base.flashAttention === false ? "off" : "auto"} clearable />
            </div>

            {/* ── Speculative Decoding ── */}
            <SectionLabel>Speculative Decoding</SectionLabel>

            <div className={classes.tuningRow} data-changed={ch("specType")} data-suggested={sg("specType")} data-disabled={specDisabled || undefined}>
              <Label name="Spec type" desc={specDisabled ? specDisabledReason : "Predict tokens ahead for speed. Incompatible with native tools."} changed={ch("specType")} hint={diff("specType")} />
              <Tooltip label={specDisabledReason} disabled={!specDisabled}>
                <Select size="xs" w={140} radius={0}
                  data={[
                    { value: "ngram-mod", label: "ngram-mod" },
                    { value: "ngram-simple", label: "ngram-simple" },
                    { value: "ngram-cache", label: "ngram-cache" },
                  ]}
                  value={specDisabled ? null : (overrides.specType ?? null)}
                  onChange={(v) => update("specType", v || undefined)}
                  placeholder={specDisabled ? "disabled" : (bp("specType") || "none")}
                  clearable disabled={specDisabled} />
              </Tooltip>
            </div>

            {overrides.specType && !specDisabled && (
              <>
                <div className={classes.tuningRow} data-changed={ch("draftMax")} data-suggested={sg("draftMax")}>
                  <Label name="Draft max" desc="Max draft tokens per speculation step. Higher = more aggressive." changed={ch("draftMax")} hint={diff("draftMax")} />
                  <NumberInput size="xs" w={100} radius={0} min={1} max={64}
                    value={overrides.draftMax ?? ""} onChange={(v) => update("draftMax", v === "" ? undefined : Number(v))}
                    placeholder={bp("draftMax")} />
                </div>

                <div className={classes.tuningRow} data-changed={ch("draftMin")} data-suggested={sg("draftMin")}>
                  <Label name="Draft min" desc="Min draft tokens per step. 0 = no minimum." changed={ch("draftMin")} hint={diff("draftMin")} />
                  <NumberInput size="xs" w={100} radius={0} min={0} max={32}
                    value={overrides.draftMin ?? ""} onChange={(v) => update("draftMin", v === "" ? undefined : Number(v))}
                    placeholder={bp("draftMin")} />
                </div>
              </>
            )}

            {/* ── Reasoning / Tool Calling ── */}
            <SectionLabel>Reasoning / Tools</SectionLabel>

            <div className={classes.tuningRow} data-changed={ch("nativeToolCalling")} data-suggested={sg("nativeToolCalling")}>
              <Label name="Tool calling" desc="Native = grammar JSON. XML injects tools in prompt, allows spec decoding." changed={ch("nativeToolCalling")} />
              <Select size="xs" w={140} radius={0}
                data={[
                  { value: "native", label: "Native (grammar)" },
                  { value: "xml", label: "XML + Speculation" },
                ]}
                value={overrides.nativeToolCalling === false ? "xml" : "native"}
                onChange={(v) => update("nativeToolCalling", v === "native" ? undefined : false)}
                allowDeselect={false} />
            </div>

            <div className={classes.tuningRow} data-changed={ch("thinkingBudget")} data-suggested={sg("thinkingBudget")}>
              <Label name="Thinking budget" desc="Max reasoning tokens per turn." changed={ch("thinkingBudget")} />
              <Select size="xs" w={140} radius={0}
                data={THINKING_PRESETS}
                value={numToSelect(overrides.thinkingBudget)} onChange={(v) => update("thinkingBudget", selectToNum(v))}
                placeholder={bp("thinkingBudget")} clearable />
            </div>

            {/* ── Sampling ── */}
            <SectionLabel>Sampling</SectionLabel>

            <div className={classes.tuningRow} data-changed={ch("temperature")} data-suggested={sg("temperature")}>
              <Label name="Temperature" desc="Controls randomness. Sent per-request, no restart needed." changed={ch("temperature")} />
              <Select size="xs" w={160} radius={0}
                data={TEMPERATURE_PRESETS}
                value={overrides.temperature !== undefined ? String(overrides.temperature) : null}
                onChange={(v) => update("temperature", v ? Number(v) : undefined)}
                placeholder={bp("temperature")} clearable />
            </div>

            <div className={classes.tuningRow} data-changed={ch("repeatPenalty")} data-suggested={sg("repeatPenalty")}>
              <Label name="Repeat penalty" desc="Discourages repetition in output." changed={ch("repeatPenalty")} />
              <Select size="xs" w={160} radius={0}
                data={REPEAT_PENALTY_PRESETS}
                value={overrides.repeatPenalty !== undefined ? String(overrides.repeatPenalty) : null}
                onChange={(v) => update("repeatPenalty", v ? Number(v) : undefined)}
                placeholder={bp("repeatPenalty")} clearable />
            </div>
          </div>

          {/* ── Actions ── */}
          <div className={classes.tuningActions}>
            {hasOverrides && (
              <Button
                size="compact-xs"
                variant="subtle"
                color="gray"
                radius={0}
                leftSection={<IconRefresh size={12} />}
                onClick={resetAll}
              >
                Reset
              </Button>
            )}
            {dirty && isRunning && onRestartNeeded && (
              <Button
                size="compact-xs"
                variant="light"
                color="yellow"
                radius={0}
                onClick={onRestartNeeded}
              >
                Restart to apply
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
