import { describe, expect, test } from "bun:test";
import {
  selectQuant,
  type QuantCandidate,
  type HardwareSnapshot,
} from "../../../../services/modelPortal/installPipeline/phases/selectQuant.js";

const GB = 1024 ** 3;

function eightBLineup(): QuantCandidate[] {
  return [
    { filename: "m-Q8_0.gguf",   quantTag: "Q8_0",    sizeBytes: 8.5 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q6_K.gguf",   quantTag: "Q6_K",    sizeBytes: 6.6 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q5_K_M.gguf", quantTag: "Q5_K_M",  sizeBytes: 5.7 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q4_K_M.gguf", quantTag: "Q4_K_M",  sizeBytes: 4.9 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q3_K_M.gguf", quantTag: "Q3_K_M",  sizeBytes: 4.0 * GB, layers: 32, contextDefault: 32768 },
    { filename: "m-Q2_K.gguf",   quantTag: "Q2_K",    sizeBytes: 3.2 * GB, layers: 32, contextDefault: 32768 },
  ];
}

const CPU_HOST: HardwareSnapshot = { freeVramBytes: null, totalVramBytes: null, freeRamBytes: 32 * GB };
const HW = (vramGb: number, ramGb = 32): HardwareSnapshot => ({
  freeVramBytes: vramGb * GB, totalVramBytes: vramGb * GB, freeRamBytes: ramGb * GB,
});

describe("selectQuant — quality knob", () => {
  test("max + 24GB → Q8_0", () => {
    const r = selectQuant(eightBLineup(), HW(24), { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error(`expected pick; got ${r.error}`);
    expect(r.chosen.quantTag).toBe("Q8_0");
    expect(r.fitVerdict).toBe("green");
  });

  test("balanced + 24GB → Q5_K_M (skips Q8/Q6)", () => {
    const r = selectQuant(eightBLineup(), HW(24), { quality: "balanced", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.chosen.quantTag).toBe("Q5_K_M");
  });

  test("small + 24GB → Q4_K_S or smaller", () => {
    const lineup = [...eightBLineup(),
      { filename: "m-Q4_K_S.gguf", quantTag: "Q4_K_S", sizeBytes: 4.6 * GB, layers: 32, contextDefault: 32768 }];
    const r = selectQuant(lineup, HW(24), { quality: "small", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(["Q4_K_S", "Q3_K_M", "Q2_K"]).toContain(r.chosen.quantTag);
  });
});

describe("selectQuant — VRAM headroom", () => {
  test("9GB + 8B + 16k → Q5_K_M (KV reserve excludes Q6/Q8)", () => {
    const r = selectQuant(eightBLineup(), HW(9), { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.chosen.quantTag).toBe("Q5_K_M");
    expect(r.reservedKvBytes).toBeGreaterThan(0);
  });

  test("10GB + 8B + 32k → Q4_K_M (KV reserve squeezes Q5)", () => {
    const r = selectQuant(eightBLineup(), HW(10), { quality: "max", ctxTarget: 32768 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.chosen.quantTag).toBe("Q4_K_M");
  });

  test("yellow band: tight fit without 1.15 fudge", () => {
    // Single-quant fixture so we can land in the narrow window between
    // green (size×1.15 + KV ≤ free) and red (size + KV > free).
    const lineup: QuantCandidate[] = [
      { filename: "m-Q4_K_M.gguf", quantTag: "Q4_K_M", sizeBytes: 4.9 * GB, layers: 32, contextDefault: 32768 },
    ];
    const r = selectQuant(lineup, HW(5.5), { quality: "max", ctxTarget: 1024 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.fitVerdict).toBe("yellow");
    expect(r.chosen.quantTag).toBe("Q4_K_M");
  });
});

describe("selectQuant — fallbacks", () => {
  test("CPU-only → CPU fallback if RAM permits", () => {
    const r = selectQuant(eightBLineup(), CPU_HOST, { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.fitVerdict).toBe("red-cpu-fallback");
  });

  test("GPU + RAM both too small → none_fit", () => {
    const r = selectQuant(eightBLineup(), { freeVramBytes: 2 * GB, totalVramBytes: 2 * GB, freeRamBytes: 1 * GB }, { quality: "max", ctxTarget: 16384 });
    expect("error" in r && r.error).toBe("none_fit");
  });

  test("empty list → no_candidates", () => {
    const r = selectQuant([], HW(24), { quality: "max", ctxTarget: 16384 });
    expect("error" in r && r.error).toBe("no_candidates");
  });
});

describe("selectQuant — heuristics + rationale", () => {
  test("layers=null + filename '8B' → uses 32-layer estimate", () => {
    const lineup: QuantCandidate[] = [
      { filename: "model-8B-Q5_K_M.gguf", quantTag: "Q5_K_M", sizeBytes: 5.7 * GB, layers: null, contextDefault: 32768 },
    ];
    const r = selectQuant(lineup, HW(16), { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.reservedKvBytes).toBeGreaterThan(0);
  });

  test("rationale mentions chosen quant + headroom", () => {
    const r = selectQuant(eightBLineup(), HW(24), { quality: "max", ctxTarget: 16384 });
    if ("error" in r) throw new Error("expected pick");
    expect(r.rationale).toContain("Q8_0");
    expect(r.rationale.toLowerCase()).toMatch(/headroom|fits|leaves/);
  });
});
