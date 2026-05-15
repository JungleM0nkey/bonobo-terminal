// server/src/__tests__/services/onboarding/onboardingStore.test.ts
import { describe, it, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOnboardingStore,
} from "../../../services/onboarding/onboardingStore.js";

function freshDir(): string {
  return mkdtempSync(join(tmpdir(), "ob-state-"));
}

describe("onboardingStore", () => {
  it("returns null when no file exists", () => {
    const dir = freshDir();
    const store = createOnboardingStore(join(dir, "state.json"));
    expect(store.read().dismissedAt).toBeNull();
  });

  it("writes dismissedAt and reads it back", () => {
    const dir = freshDir();
    const store = createOnboardingStore(join(dir, "state.json"));
    store.dismiss(true);
    expect(store.read().dismissedAt).toMatch(/T.*Z$/);
  });

  it("clears dismissedAt when dismiss(false)", () => {
    const dir = freshDir();
    const store = createOnboardingStore(join(dir, "state.json"));
    store.dismiss(true);
    store.dismiss(false);
    expect(store.read().dismissedAt).toBeNull();
  });

  it("tolerates corrupted file by returning null", () => {
    const dir = freshDir();
    const path = join(dir, "state.json");
    writeFileSync(path, "{ not valid json");
    const store = createOnboardingStore(path);
    expect(store.read().dismissedAt).toBeNull();
  });
});
