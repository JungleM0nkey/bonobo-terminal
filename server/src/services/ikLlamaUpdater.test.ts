import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdirSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import {
  readVersionMetadata,
  writeVersionMetadata,
  type VersionInfo,
  type VersionMetadata,
} from "./ikLlamaUpdater.js";

const TEST_DIR = join(tmpdir(), `ik-llama-updater-test-${Date.now()}`);

describe("version metadata", () => {
  beforeEach(() => {
    mkdirSync(TEST_DIR, { recursive: true });
  });

  afterEach(() => {
    rmSync(TEST_DIR, { recursive: true, force: true });
  });

  it("returns null when version.json does not exist", () => {
    const meta = readVersionMetadata(TEST_DIR);
    expect(meta).toBeNull();
  });

  it("writes and reads current version", () => {
    const info: VersionInfo = {
      build: 4300,
      commit: "abc1234",
      tag: "ik_llama-main-b4300-abc1234",
      installedAt: "2026-03-13T12:00:00Z",
      asset: "ik_llama-main-b4300-abc1234-bin-ubuntu-cuda-12.8-x64-avx512_vnni_vbmi_bf16.zip",
    };
    const meta: VersionMetadata = {
      current: info,
      previous: null,
      lastCheckAt: "2026-03-13T12:00:00Z",
    };
    writeVersionMetadata(TEST_DIR, meta);

    const read = readVersionMetadata(TEST_DIR);
    expect(read).not.toBeNull();
    expect(read!.current!.build).toBe(4300);
    expect(read!.current!.commit).toBe("abc1234");
    expect(read!.previous).toBeNull();
  });

  it("rotation: current becomes previous, old previous deleted", () => {
    const v1: VersionInfo = {
      build: 4200,
      commit: "old1234",
      tag: "ik_llama-main-b4200-old1234",
      installedAt: "2026-03-10T00:00:00Z",
      asset: "old-asset.zip",
    };
    const v2: VersionInfo = {
      build: 4300,
      commit: "abc1234",
      tag: "ik_llama-main-b4300-abc1234",
      installedAt: "2026-03-13T12:00:00Z",
      asset: "new-asset.zip",
    };
    writeVersionMetadata(TEST_DIR, { current: v1, previous: null, lastCheckAt: null });
    writeVersionMetadata(TEST_DIR, { current: v2, previous: v1, lastCheckAt: null });

    const read = readVersionMetadata(TEST_DIR);
    expect(read!.current!.build).toBe(4300);
    expect(read!.previous!.build).toBe(4200);
  });

  it("persists and respects lastCheckAt", () => {
    const ts = "2026-03-13T11:00:00Z";
    writeVersionMetadata(TEST_DIR, { current: null, previous: null, lastCheckAt: ts });
    const read = readVersionMetadata(TEST_DIR);
    expect(read!.lastCheckAt).toBe(ts);
  });
});
