/**
 * Model-related commands: /model, /models
 */

import { useAppStore } from "../../stores/appStore";
import { apiFetch } from "../api";
import { getPresetsOrFetch } from "./cache";
import type { CommandResult, CommandOption } from "./types";

export async function getModelOptions(): Promise<CommandOption[]> {
  const presets = await getPresetsOrFetch();
  const current = useAppStore.getState().model;
  return presets.map((p) => ({
    value: p.id,
    label: p.label,
    description: p.id === current ? "(active)" : p.description,
  }));
}

export async function handleModelCommand(args: string): Promise<CommandResult> {
  if (!args) {
    const current = useAppStore.getState().model;
    const presets = await getPresetsOrFetch();
    const preset = presets.find((p) => p.id === current);
    return {
      systemMessage: preset
        ? `Current model: **${preset.label}** (\`${preset.id}\`)\nUse \`/model <id>\` to switch. Type \`/models\` to list all.`
        : `No model selected. Use \`/model <id>\` to set one.`,
    };
  }

  const presets = await getPresetsOrFetch();
  const target = presets.find(
    (p) => p.id === args || p.id === args.toLowerCase() || p.label.toLowerCase() === args.toLowerCase(),
  );

  if (!target) {
    const suggestions = presets
      .filter((p) => p.id.includes(args.toLowerCase()) || p.label.toLowerCase().includes(args.toLowerCase()))
      .slice(0, 5);
    const hint = suggestions.length > 0
      ? `\n\nDid you mean:\n\n| ID | Label |\n|----|-------|\n${suggestions.map((p) => `| \`${p.id}\` | ${p.label} |`).join("\n")}`
      : `\n\nType \`/models\` to see all available presets.`;
    return { systemMessage: `Unknown model: \`${args}\`${hint}` };
  }

  // Update frontend state
  const store = useAppStore.getState();
  store.setModel(target.id, target.label);
  store.setPresetIsRemote(target.remote === true);
  store.setPresetSupportsVision(target.vision === true);

  // Trigger backend swap (works for both local and remote)
  try {
    await apiFetch("/api/llama/swap", {
      method: "POST",
      body: JSON.stringify({ presetId: target.id }),
    });
  } catch {
    // Best-effort — per-request model param will still route correctly
  }

  const badge = target.remote ? "remote" : "local";
  return { systemMessage: `Switched to **${target.label}** [${badge}]`, toast: true };
}

export async function handleModelsCommand(): Promise<CommandResult> {
  const presets = await getPresetsOrFetch();
  const current = useAppStore.getState().model;

  const rows = presets.map((p) => {
    const status = p.id === current ? "**active**" : "";
    const badge = p.remote ? "remote" : "local";
    return `| \`${p.id}\` | ${p.label} | ${badge} | ${status} |`;
  });

  const table = [
    "| ID | Label | Type | Status |",
    "|----|-------|------|--------|",
    ...rows,
  ].join("\n");

  return { systemMessage: `**Available Models**\n\n${table}` };
}
