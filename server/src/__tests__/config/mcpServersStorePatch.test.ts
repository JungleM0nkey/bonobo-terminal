import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { existsSync, readFileSync, writeFileSync, unlinkSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  upsertServerOverride,
  patchServerOverride,
  removeServerOverride,
  getAllMcpServerEntries,
} from "../../config/mcpServersStore.js";

// Resolve OVERRIDE_DATA_PATH the same way the store does so the suite can
// snapshot + restore the user's real overrides file around its writes.
const __dirname = dirname(fileURLToPath(import.meta.url));
const OVERRIDE_DATA_PATH = join(__dirname, "../../../data/mcp-servers.override.json");

// Unique test entry name. Uses a `stdio` transport so it carries NO `url`
// field — the sibling test in mcpServers.test.ts only validates URLs on
// SSE/streamable-http entries, so this stays invisible to that suite even
// when both files run in parallel against the shared overrides file.
const TEST_NAME = "__patch_null_test_stdio__";

let backup: string | null = null;

function getEntry(name: string) {
  return getAllMcpServerEntries().find((e) => e.name === name);
}

describe("patchServerOverride — null = delete-key semantics", () => {
  beforeAll(() => {
    // Single snapshot at suite start so post-test mutations don't leak
    // into the saved baseline.
    backup = existsSync(OVERRIDE_DATA_PATH)
      ? readFileSync(OVERRIDE_DATA_PATH, "utf-8")
      : null;
  });

  afterAll(() => {
    removeServerOverride(TEST_NAME);
    if (backup !== null) {
      writeFileSync(OVERRIDE_DATA_PATH, backup);
    } else if (existsSync(OVERRIDE_DATA_PATH)) {
      unlinkSync(OVERRIDE_DATA_PATH);
    }
  });

  it("PATCH with trustAnnotations: null DELETES the key (reverts to default)", () => {
    upsertServerOverride({
      name: TEST_NAME,
      transport: "stdio",
      command: "/bin/true",
      trustAnnotations: false,
    });
    expect(getEntry(TEST_NAME)?.trustAnnotations).toBe(false);

    const ok = patchServerOverride(TEST_NAME, { trustAnnotations: null });
    expect(ok).toBe(true);

    const entry = getEntry(TEST_NAME);
    expect(entry).toBeDefined();
    // The key must be ABSENT (not present-as-undefined) so the runtime
    // resolver falls back to defaultTrust(transport).
    expect("trustAnnotations" in (entry as object)).toBe(false);
  });

  it("PATCH with trustAnnotations: true sets an explicit value", () => {
    upsertServerOverride({
      name: TEST_NAME,
      transport: "stdio",
      command: "/bin/true",
    });
    const ok = patchServerOverride(TEST_NAME, { trustAnnotations: true });
    expect(ok).toBe(true);
    expect(getEntry(TEST_NAME)?.trustAnnotations).toBe(true);
  });

  it("PATCH with undefined leaves the existing value alone", () => {
    upsertServerOverride({
      name: TEST_NAME,
      transport: "stdio",
      command: "/bin/true",
      trustAnnotations: true,
    });
    patchServerOverride(TEST_NAME, { autoReconnect: true });
    expect(getEntry(TEST_NAME)?.trustAnnotations).toBe(true);
    expect(getEntry(TEST_NAME)?.autoReconnect).toBe(true);
  });

  it("PATCH on a missing server returns false", () => {
    expect(patchServerOverride("__no_such_server_xyz__", { trustAnnotations: null })).toBe(false);
  });
});
