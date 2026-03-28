/**
 * InferenceTuning — blocky settings panel showing active config flags
 * and override controls. Flags update dynamically when overrides change.
 */
import { useState, useEffect, useCallback } from "react";
import { NumberInput, Select, Switch, Tooltip, Button } from "@mantine/core";
import { useDebouncedValue } from "@mantine/hooks";
import { IconChevronRight, IconRefresh, IconAlertTriangle } from "@tabler/icons-react";
import { apiFetch } from "../../services/api";
import { basename } from "./modelPanelTypes";
import type { LlamaConfig } from "./modelPanelTypes";
import classes from "./ModelPanel.module.css";

/** Tooltip descriptions for common llama-server CLI flags. */
const FLAG_DESCRIPTIONS: Record<string, string> = {
  "--flash-attn": "Flash Attention — reduces VRAM usage and speeds up long-context inference",
  "--jinja": "Jinja template engine — enables chat template rendering from GGUF metadata",
  "-fa": "Flash Attention (short form)",
  "--no-context-shift": "Disables automatic context shifting when the context window fills up",
  "--reasoning-format": "Sets the reasoning/thinking output format (e.g. deepseek)",
  "--cache-type-k": "KV cache quantization for keys (e.g. q8_0) — reduces VRAM usage",
  "--cache-type-v": "KV cache quantization for values (e.g. q8_0) — reduces VRAM usage",
  "-ngl": "Number of layers offloaded to GPU — more layers = faster but more VRAM",
  "--gpu-layers": "Number of layers offloaded to GPU",
  "-c": "Context window size in tokens",
  "--ctx-size": "Context window size in tokens",
  "-np": "Number of parallel inference slots",
  "--parallel": "Number of parallel inference slots",
  "-t": "Number of CPU threads for computation",
  "--threads": "Number of CPU threads for computation",
  "--spec-type": "Speculative decoding type (e.g. ngram-mod) — predicts tokens ahead for speed",
  "--draft-max": "Maximum speculative draft tokens per step",
  "-cb": "Enable continuous batching for parallel requests",
  "--cont-batching": "Enable continuous batching for parallel requests",
  "--batch-size": "Prompt processing batch size — larger = faster prompt eval, more VRAM",
  "--ubatch-size": "Micro-batch size for prompt processing",
  "-cuda": "CUDA-specific flags (e.g. fusion=0 for Blackwell GPU compatibility)",
};

/** Parse extraArgs into [flag, value|null] pairs. */
function parseFlagPairs(args: string[]): [string, string | null][] {
  const pairs: [string, string | null][] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith("-")) {
      if (args[i].includes("=")) {
        pairs.push([args[i], null]);
      } else if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
        pairs.push([args[i], args[i + 1]]);
        i++;
      } else {
        pairs.push([args[i], null]);
      }
    }
  }
  return pairs;
}

interface OverrideValues {
  nativeToolCalling?: boolean;
  cacheRam?: number;
  gpuLayers?: number;
  autoFit?: boolean;
  contextSize?: number;
  thinkingBudget?: number;
  cacheTypeK?: string;
  cacheTypeV?: string;
  threads?: number;
}

interface Props {
  presetId: string | null;
  isRemote: boolean;
  isRunning: boolean;
  onRestartNeeded?: () => void;
  config?: LlamaConfig | null;
}

export function InferenceTuning({ presetId, isRemote, isRunning, onRestartNeeded, config }: Props) {
  const [open, setOpen] = useState(false);
  const [overrides, setOverrides] = useState<OverrideValues>({});
  const [saved, setSaved] = useState<OverrideValues>({});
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
      setDirty(false);
    } catch {
      setOverrides({});
      setSaved({});
    }
  }, [presetId, isRemote]);

  useEffect(() => { fetchOverrides(); }, [fetchOverrides]);

  useEffect(() => {
    setDirty(JSON.stringify(overrides) !== JSON.stringify(saved));
  }, [overrides, saved]);

  const [debouncedOverrides] = useDebouncedValue(overrides, 600);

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
  const flagPairs = config ? parseFlagPairs(config.extraArgs) : [];

  return (
    <div className={classes.tuningSection}>
      {/* ── Header ── */}
      <button
        className={classes.tuningHeader}
        onClick={() => setOpen(!open)}
        type="button"
      >
        <span>Inference</span>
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
          data-open={open || undefined}
        />
      </button>

      {open && (
        <div className={classes.tuningBody}>
          {/* ── Active config (bin, model, flags) ── */}
          {config && (
            <div className={classes.tuningConfig}>
              <div className={classes.tuningConfigRow}>
                <span className={classes.tuningConfigKey}>bin</span>
                <Tooltip label={config.binary} multiline maw={400}>
                  <span className={classes.tuningConfigVal}>{basename(config.binary)}</span>
                </Tooltip>
              </div>
              <div className={classes.tuningConfigRow}>
                <span className={classes.tuningConfigKey}>model</span>
                <Tooltip label={config.model} multiline maw={400}>
                  <span className={classes.tuningConfigVal}>{basename(config.model)}</span>
                </Tooltip>
              </div>
              {flagPairs.length > 0 && (
                <div className={classes.tuningFlags}>
                  {flagPairs.map(([flag, val], i) => {
                    const flagKey = flag.replace(/=.*/, "");
                    const desc = FLAG_DESCRIPTIONS[flagKey] ?? (val ? `${flag} ${val}` : flag);
                    const shortFlag = flag.replace(/^--?/, "");
                    return (
                      <Tooltip key={i} label={desc} multiline maw={300}>
                        <span className={classes.tuningFlagChip}>
                          {shortFlag}{val && <>{" "}<span className={classes.tuningFlagVal}>{val}</span></>}
                        </span>
                      </Tooltip>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ── Override controls ── */}
          <div className={classes.tuningControls}>
            <div className={classes.tuningRow}>
              <span className={classes.tuningLabel}>Tool calling</span>
              <Select
                size="xs"
                w={160}
                radius={0}
                data={[
                  { value: "native", label: "Native (grammar JSON)" },
                  { value: "xml", label: "XML + Speculation" },
                ]}
                value={overrides.nativeToolCalling === false ? "xml" : "native"}
                onChange={(v) => update("nativeToolCalling", v === "native" ? undefined : false)}
                allowDeselect={false}
              />
            </div>

            <div className={classes.tuningRow}>
              <Tooltip label="Host-memory prompt cache size in MiB. Caches pre-computed KV states for instant prefix reuse." multiline maw={280}>
                <span className={classes.tuningLabel}>Prompt cache (MiB)</span>
              </Tooltip>
              <NumberInput
                size="xs"
                w={100}
                radius={0}
                min={0}
                step={1024}
                value={overrides.cacheRam ?? ""}
                onChange={(v) => update("cacheRam", v === "" ? undefined : Number(v))}
                placeholder="16384"
              />
            </div>

            <div className={classes.tuningRow}>
              <Tooltip label="Auto-fit probes available VRAM and places tensors optimally. Replaces manual GPU layer count." multiline maw={280}>
                <span className={classes.tuningLabel}>Auto-fit VRAM</span>
              </Tooltip>
              <Switch
                size="xs"
                checked={overrides.autoFit ?? false}
                onChange={(e) => update("autoFit", e.currentTarget.checked || undefined)}
              />
            </div>

            {!overrides.autoFit && (
              <div className={classes.tuningRow}>
                <span className={classes.tuningLabel}>GPU layers</span>
                <NumberInput
                  size="xs"
                  w={100}
                  radius={0}
                  min={0}
                  max={999}
                  value={overrides.gpuLayers ?? ""}
                  onChange={(v) => update("gpuLayers", v === "" ? undefined : Number(v))}
                  placeholder="40"
                />
              </div>
            )}

            <div className={classes.tuningRow}>
              <span className={classes.tuningLabel}>Context size</span>
              <NumberInput
                size="xs"
                w={100}
                radius={0}
                min={512}
                step={1024}
                value={overrides.contextSize ?? ""}
                onChange={(v) => update("contextSize", v === "" ? undefined : Number(v))}
                placeholder="32768"
              />
            </div>

            <div className={classes.tuningRow}>
              <Tooltip label="Maximum reasoning/thinking tokens per turn. -1 for unlimited." multiline maw={280}>
                <span className={classes.tuningLabel}>Thinking budget</span>
              </Tooltip>
              <NumberInput
                size="xs"
                w={100}
                radius={0}
                min={-1}
                step={1024}
                value={overrides.thinkingBudget ?? ""}
                onChange={(v) => update("thinkingBudget", v === "" ? undefined : Number(v))}
                placeholder="8192"
              />
            </div>

            <div className={classes.tuningRow}>
              <Tooltip label="KV cache quantization type. Lower = less VRAM, slight quality trade-off." multiline maw={280}>
                <span className={classes.tuningLabel}>KV cache type</span>
              </Tooltip>
              <Select
                size="xs"
                w={160}
                radius={0}
                data={["f16", "q8_0", "q4_0"]}
                value={overrides.cacheTypeK ?? null}
                onChange={(v) => {
                  update("cacheTypeK", v || undefined);
                  update("cacheTypeV", v || undefined);
                }}
                placeholder="q8_0"
                clearable
              />
            </div>

            <div className={classes.tuningRow}>
              <span className={classes.tuningLabel}>CPU threads</span>
              <NumberInput
                size="xs"
                w={100}
                radius={0}
                min={1}
                max={128}
                value={overrides.threads ?? ""}
                onChange={(v) => update("threads", v === "" ? undefined : Number(v))}
                placeholder="8"
              />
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
      )}
    </div>
  );
}
