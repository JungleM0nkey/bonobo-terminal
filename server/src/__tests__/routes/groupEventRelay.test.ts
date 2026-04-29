/**
 * Tests for routes/_shared/groupEventRelay.ts (Task 9).
 *
 * Drives a fresh DownloadCoordinator (FakeEasyDL DI from groups.test.ts) plus
 * an isolated EventEmitter standing in for modelPortalEvents and asserts that
 * group:* events are translated into the SSE payload shapes that
 * routes/models.ts hands to the SSE stream.
 */

import { describe, it, expect } from "bun:test";
import { EventEmitter } from "events";
import { DownloadCoordinator } from "../../services/downloadCoordinator/coordinator.js";
import type {
  DownloadEntry,
  GroupPostProcessor,
} from "../../services/downloadCoordinator/types.js";
import type { EasyDLLike } from "../../services/downloadCoordinator/index.js";
import { wireGroupEventRelay } from "../../routes/_shared/groupEventRelay.js";

class FakeEasyDL extends EventEmitter implements EasyDLLike {
  public started = false;
  public destroyed = false;
  start(): void { this.started = true; }
  destroy(): void { this.destroyed = true; }
}

function makePersistence() {
  let store: Record<string, unknown>[] = [];
  return {
    load: () => [...store],
    save: (entries: DownloadEntry[]) => {
      store = entries as unknown as Record<string, unknown>[];
    },
  };
}

function makeWired(): {
  coord: DownloadCoordinator;
  events: EventEmitter;
  fakes: FakeEasyDL[];
  recorded: Array<{ event: string; payload: unknown }>;
} {
  const fakes: FakeEasyDL[] = [];
  const coord = new DownloadCoordinator({
    persistence: makePersistence(),
    downloadDir: "/tmp/test-downloads-relay",
    easydlFactory: () => {
      const f = new FakeEasyDL();
      fakes.push(f);
      return f;
    },
  });
  const events = new EventEmitter();
  const recorded: Array<{ event: string; payload: unknown }> = [];
  for (const name of [
    "download.verifying",
    "download.error",
    "download.progress",
    "download.complete",
  ] as const) {
    events.on(name, (payload: unknown) => recorded.push({ event: name, payload }));
  }
  wireGroupEventRelay(coord, events);
  return { coord, events, fakes, recorded };
}

function completeMember(fake: FakeEasyDL, entry: DownloadEntry): void {
  fake.emit("metadata", { size: 100, savedFilePath: entry.destPath });
  fake.emit("end");
}

describe("wireGroupEventRelay — verifying transition", () => {
  it("emits download.verifying with bundleId + filename when group enters verifying", async () => {
    const { coord, fakes, recorded } = makeWired();
    const group = coord.createGroup({
      kind: "hf-model",
      meta: { primaryFilename: "model-Q4_K_M.gguf" },
    });
    // A processor is required for the group to pass through "verifying".
    const processor: GroupPostProcessor = async () => {
      // no-op, but holds the group in "verifying" long enough to emit
    };
    coord.registerGroupPostProcessor({ groupId: group.id }, processor);

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    const verifying = recorded.filter((r) => r.event === "download.verifying");
    expect(verifying.length).toBe(1);
    expect(verifying[0]!.payload).toEqual({
      bundleId: group.id,
      filename: "model-Q4_K_M.gguf",
    });
  });

  it("does NOT emit download.verifying on member-add (status === downloading)", async () => {
    const { coord, recorded } = makeWired();
    const group = coord.createGroup({
      kind: "hf-model",
      meta: { primaryFilename: "x.gguf" },
    });

    await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    // group:update fires here for the membership change, but status is
    // "downloading", so the relay must skip it.
    await new Promise((r) => setImmediate(r));

    expect(recorded.filter((r) => r.event === "download.verifying").length).toBe(0);
  });

  it("emits empty filename when meta.primaryFilename is missing", async () => {
    const { coord, fakes, recorded } = makeWired();
    const group = coord.createGroup({ kind: "ad-hoc" }); // no primaryFilename
    const processor: GroupPostProcessor = async () => {};
    coord.registerGroupPostProcessor({ groupId: group.id }, processor);

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    const verifying = recorded.filter((r) => r.event === "download.verifying");
    expect(verifying.length).toBe(1);
    expect(verifying[0]!.payload).toEqual({
      bundleId: group.id,
      filename: "",
    });
  });
});

describe("wireGroupEventRelay — error transitions", () => {
  it("relays member-error group failure as download.error with retriable=true", async () => {
    const { coord, fakes, recorded } = makeWired();
    const group = coord.createGroup({
      kind: "hf-model",
      meta: { primaryFilename: "model.gguf" },
    });

    await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });

    fakes[0]!.emit("error", new Error("disk full"));
    await new Promise((r) => setImmediate(r));

    const errors = recorded.filter((r) => r.event === "download.error");
    expect(errors.length).toBe(1);
    const payload = errors[0]!.payload as Record<string, unknown>;
    expect(payload.bundleId).toBe(group.id);
    // Group-level errors use groupId as the downloadId sentinel.
    expect(payload.downloadId).toBe(group.id);
    expect(payload.filename).toBe("model.gguf");
    expect(typeof payload.error).toBe("string");
    expect(payload.error).not.toBe("Group failed"); // a real cause should be set
    expect(payload.retriable).toBe(true);
  });

  it("emits download.error exactly once on cancelGroup (no member-level duplicates)", async () => {
    const { coord, recorded } = makeWired();
    const group = coord.createGroup({
      kind: "hf-model",
      meta: { primaryFilename: "model.gguf" },
    });

    await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    await coord.startManagedDownload({
      url: "https://example.com/b.bin",
      groupId: group.id,
    });

    await coord.cancelGroup(group.id);
    await new Promise((r) => setImmediate(r));

    const errors = recorded.filter((r) => r.event === "download.error");
    expect(errors.length).toBe(1);
    const payload = errors[0]!.payload as Record<string, unknown>;
    expect(payload.bundleId).toBe(group.id);
    expect(payload.error).toBe("Cancelled");
  });

  it("falls back to 'Group failed' when group.error is unset", async () => {
    // Synthesise the case directly: emit group:error with no error field.
    const { coord, events, recorded } = makeWired();
    const fake = {
      id: "synth",
      kind: "ad-hoc" as const,
      memberIds: [],
      status: "error" as const,
      startedAt: 0,
      meta: {},
      // intentionally no `error` field
    };
    coord.emit("group:error", "synth", fake);
    void events; // already wired

    const errors = recorded.filter((r) => r.event === "download.error");
    expect(errors.length).toBe(1);
    expect((errors[0]!.payload as Record<string, unknown>).error).toBe("Group failed");
  });
});

describe("wireGroupEventRelay — non-relayed events", () => {
  it("does NOT bridge group:complete (post-processor's responsibility)", async () => {
    const { coord, fakes, recorded } = makeWired();
    const group = coord.createGroup({ kind: "ad-hoc" }); // no processor → straight to complete

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    expect(coord.getGroup(group.id)?.status).toBe("complete");
    // The relay must not synthesize download.complete from group:complete.
    expect(recorded.filter((r) => r.event === "download.complete").length).toBe(0);
    // And must not falsely emit verifying when no processor is registered.
    expect(recorded.filter((r) => r.event === "download.verifying").length).toBe(0);
  });
});
