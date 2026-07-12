---
id: public.guides.models-and-presets
title: Models and presets
summary: Install, tune, and swap model presets.
description: Install, tune, and swap model presets.
kind: guide
classification: public
status: published
owners:
  - product-docs
  - runtime
authorship: authored
profiles:
  - public
  - engineering
public_path: /docs/guides/models-and-presets/
source_paths:
  - server/src/services/modelPortal/**
  - server/data/model-presets.json
reviewed_at: 2026-07-10
reviewed_by: legitm0nkey
review_after_days: 90
critical: false
nav:
  section: guides
  order: 10
---

Bonobo Terminal doesn't ship a model. Every local option runs through a
**preset**: a named llama-server launch configuration (context size, GPU
layers, sampling defaults, and more) defined in the server's model-presets
data. Remote presets are backed by a provider API key instead (Anthropic,
Synthetic, DeepInfra, MiniMax), set in `.env` as described in
[Configuration](/docs/reference/configuration/).

## Installing a model

Local models are GGUF files pulled from Hugging Face. Ask the agent for a
model by name or description and it resolves the request through a small
pipeline:

1. A fuzzy query is checked against Hugging Face's catalog. It comes back
   as a confident single match, a short list of candidates to choose from,
   or a "no match" for a phantom model name.
2. The install step picks a quantization sized to your free VRAM/RAM before
   downloading the file and registering a new preset for it.

You can preview which quantization it would pick without downloading
anything, and the install always asks for approval once before it starts
moving bytes.

## Swapping and tuning

Switching the active model is a single hot-swap. In router mode it's
non-disruptive; otherwise the running llama-server process stops and
restarts with the new preset.

Each preset's launch flags can be tuned from **Settings → Models** without
touching the underlying preset definition. Overridable flags include:

- context size, GPU layers, batch/ubatch size
- KV cache quantization, thread count, speculative decoding
- sampling: temperature, top-p, min-p, repeat penalty

Overrides are validated against sane bounds before being written to disk
(GPU layers 0–999, context size at least 512, threads 1–128, and so on).
They apply per-preset, with an optional global layer underneath.

An auto-tune option asks a configured remote model to suggest better launch
values for the current preset. Applying a suggestion from **Settings →
Models** saves a rollback snapshot first, so a bad tune can be reverted from
the same panel.

Source: [`modelPresets.ts`](https://github.com/legitm0nkey/bonobo-terminal/blob/main/server/src/config/modelPresets.ts),
[`presetOverrides.ts`](https://github.com/legitm0nkey/bonobo-terminal/blob/main/server/src/config/presetOverrides.ts).
