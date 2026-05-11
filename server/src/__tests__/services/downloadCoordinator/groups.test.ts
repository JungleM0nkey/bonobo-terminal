/**
 * Tests for DownloadCoordinator group APIs (Task 8).
 *
 * Group lifecycle:
 *   downloading -> verifying -> complete  (when all members complete + processor succeeds)
 *   downloading -> error                  (when any member errors/cancels, processor throws,
 *                                          or cancelGroup is called)
 *
 * Uses the FakeEasyDL DI pattern from waitForCompletion.test.ts so we can drive
 * member transitions deterministically without real I/O.
 */

import { describe, it, expect } from "bun:test";
import { EventEmitter } from "events";
import { DownloadCoordinator } from "../../../services/downloadCoordinator/coordinator.js";
import type {
  DownloadEntry,
  DownloadGroup,
  GroupPostProcessor,
} from "../../../services/downloadCoordinator/types.js";
import type { EasyDLLike } from "../../../services/downloadCoordinator/index.js";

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

/**
 * Build a coordinator whose factory hands out a fresh FakeEasyDL on every
 * `startManagedDownload` call. The latest fake per entry is recorded so tests
 * can drive its events.
 */
function makeCoordinator(): {
  coord: DownloadCoordinator;
  fakes: FakeEasyDL[];
} {
  const fakes: FakeEasyDL[] = [];
  const coord = new DownloadCoordinator({
    persistence: makePersistence(),
    downloadDir: "/tmp/test-downloads",
    easydlFactory: () => {
      const f = new FakeEasyDL();
      fakes.push(f);
      return f;
    },
  });
  return { coord, fakes };
}

function completeMember(fake: FakeEasyDL, entry: DownloadEntry): void {
  fake.emit("metadata", { size: 100, savedFilePath: entry.destPath });
  fake.emit("end");
}

describe("DownloadCoordinator groups — createGroup / read paths", () => {
  it("createGroup returns a group with sensible defaults", () => {
    const { coord } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });
    expect(group.kind).toBe("hf-model");
    expect(group.status).toBe("downloading");
    expect(group.memberIds).toEqual([]);
    expect(group.meta).toEqual({});
    expect(typeof group.id).toBe("string");
    expect(group.id.length).toBeGreaterThan(0);
    expect(typeof group.startedAt).toBe("number");
  });

  it("createGroup preserves provided meta", () => {
    const { coord } = makeCoordinator();
    const group = coord.createGroup({
      kind: "ad-hoc",
      meta: { repoId: "owner/repo", quant: "Q4_K_M" },
    });
    expect(group.meta).toEqual({ repoId: "owner/repo", quant: "Q4_K_M" });
  });

  it("getGroup / listGroups expose stored groups", () => {
    const { coord } = makeCoordinator();
    const a = coord.createGroup({ kind: "hf-model" });
    const b = coord.createGroup({ kind: "yt-dlp-playlist" });
    expect(coord.getGroup(a.id)?.id).toBe(a.id);
    expect(coord.getGroup("nope")).toBeNull();
    const ids = coord.listGroups().map((g) => g.id).sort();
    expect(ids).toEqual([a.id, b.id].sort());
  });

  it("findGroupByMember returns the right group, null on miss", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });
    const entry = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    expect(fakes.length).toBe(1);
    expect(coord.findGroupByMember(entry.id)?.id).toBe(group.id);
    expect(coord.findGroupByMember("not-a-real-id")).toBeNull();
  });
});

describe("DownloadCoordinator groups — membership", () => {
  it("startManagedDownload with a known groupId pushes member id and emits group:update", async () => {
    const { coord } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });
    const events: Array<{ id: string; group: DownloadGroup }> = [];
    coord.on("group:update", (id: string, g: DownloadGroup) => events.push({ id, group: g }));

    const entry = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });

    const stored = coord.getGroup(group.id)!;
    expect(stored.memberIds).toContain(entry.id);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events[0]!.id).toBe(group.id);
    expect(events[0]!.group.memberIds).toContain(entry.id);
  });

  it("startManagedDownload with an unknown groupId throws", async () => {
    const { coord } = makeCoordinator();
    await expect(
      coord.startManagedDownload({
        url: "https://example.com/a.bin",
        groupId: "ghost-group",
      }),
    ).rejects.toThrow(/unknown group/i);
  });
});

describe("DownloadCoordinator groups — completion", () => {
  it("all members complete + processor: emits group:update(verifying), then group:complete", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    const events: Array<{ kind: string; status: string }> = [];
    coord.on("group:update", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "update", status: g.status }),
    );
    coord.on("group:complete", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "complete", status: g.status }),
    );
    coord.on("group:error", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "error", status: g.status }),
    );

    let processorRan = false;
    let processorSawMembersCount = 0;
    const processor: GroupPostProcessor = async (_grp, members) => {
      processorRan = true;
      processorSawMembersCount = members.length;
    };
    coord.registerGroupPostProcessor({ groupId: group.id }, processor);

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    const e2 = await coord.startManagedDownload({
      url: "https://example.com/b.bin",
      groupId: group.id,
    });

    // Reset events captured during membership additions — we only want to
    // assert on the completion-sequence events.
    events.length = 0;

    completeMember(fakes[0]!, e1);
    // First member complete → group still "downloading", no group transition events yet.
    expect(events.find((e) => e.kind !== "update" || e.status !== "downloading")).toBeUndefined();

    completeMember(fakes[1]!, e2);
    // Allow the awaited processor to settle.
    await new Promise((r) => setImmediate(r));

    expect(processorRan).toBe(true);
    expect(processorSawMembersCount).toBe(2);

    // Filter to terminal-related events only.
    const relevant = events.filter(
      (e) => e.kind === "complete" || (e.kind === "update" && e.status === "verifying"),
    );
    expect(relevant.map((e) => `${e.kind}:${e.status}`)).toEqual([
      "update:verifying",
      "complete:complete",
    ]);

    expect(coord.getGroup(group.id)?.status).toBe("complete");
  });

  it("all members complete + no processor registered: skips verifying, emits group:complete", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "ad-hoc" });

    const completeEvents: DownloadGroup[] = [];
    const updateStatuses: string[] = [];
    coord.on("group:update", (_id: string, g: DownloadGroup) => updateStatuses.push(g.status));
    coord.on("group:complete", (_id: string, g: DownloadGroup) => completeEvents.push(g));

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    expect(completeEvents.length).toBe(1);
    expect(completeEvents[0]!.status).toBe("complete");
    // No "verifying" emit since there was no async processor work.
    expect(updateStatuses).not.toContain("verifying");
  });

  it("per-group post-processor takes precedence over per-kind", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    const calls: string[] = [];
    const kindProcessor: GroupPostProcessor = async () => {
      calls.push("kind");
    };
    const groupProcessor: GroupPostProcessor = async () => {
      calls.push("group");
    };
    coord.registerGroupPostProcessor({ kind: "hf-model" }, kindProcessor);
    coord.registerGroupPostProcessor({ groupId: group.id }, groupProcessor);

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    expect(calls).toEqual(["group"]);
  });

  it("processor that throws transitions group to error and emits group:error", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    const processor: GroupPostProcessor = async () => {
      throw new Error("post-processing exploded");
    };
    coord.registerGroupPostProcessor({ groupId: group.id }, processor);

    const errorEvents: DownloadGroup[] = [];
    const completeEvents: DownloadGroup[] = [];
    coord.on("group:error", (_id: string, g: DownloadGroup) => errorEvents.push(g));
    coord.on("group:complete", (_id: string, g: DownloadGroup) => completeEvents.push(g));

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    expect(errorEvents.length).toBe(1);
    expect(errorEvents[0]!.status).toBe("error");
    expect(errorEvents[0]!.error).toContain("post-processing exploded");
    expect(completeEvents.length).toBe(0);
  });
});

describe("DownloadCoordinator groups — failure paths", () => {
  it("a member error transitions group to error and does NOT cancel siblings", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    const errorEvents: DownloadGroup[] = [];
    coord.on("group:error", (_id: string, g: DownloadGroup) => errorEvents.push(g));

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    const e2 = await coord.startManagedDownload({
      url: "https://example.com/b.bin",
      groupId: group.id,
    });

    fakes[0]!.emit("error", new Error("disk full"));
    await new Promise((r) => setImmediate(r));

    expect(errorEvents.length).toBe(1);
    expect(errorEvents[0]!.error).toContain(e1.id);

    // Sibling is still tracked — the group failure does not unilaterally cancel it.
    expect(coord.getDownload(e2.id)).not.toBeNull();
  });

  it("a member cancellation transitions group to error", async () => {
    const { coord } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    const errorEvents: DownloadGroup[] = [];
    coord.on("group:error", (_id: string, g: DownloadGroup) => errorEvents.push(g));

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });

    coord.cancelDownload(e1.id);
    await new Promise((r) => setImmediate(r));

    expect(errorEvents.length).toBe(1);
    expect(errorEvents[0]!.status).toBe("error");
    expect(errorEvents[0]!.error).toContain(e1.id);
    expect(errorEvents[0]!.error?.toLowerCase()).toContain("cancel");
  });
});

describe("DownloadCoordinator groups — cancelGroup", () => {
  it("cancelGroup removes every member, sets group error, emits exactly one group:error", async () => {
    const { coord } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    const errorEvents: DownloadGroup[] = [];
    coord.on("group:error", (_id: string, g: DownloadGroup) => errorEvents.push(g));

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    const e2 = await coord.startManagedDownload({
      url: "https://example.com/b.bin",
      groupId: group.id,
    });

    const result = await coord.cancelGroup(group.id);
    expect(result).toBe(true);

    expect(coord.getDownload(e1.id)).toBeNull();
    expect(coord.getDownload(e2.id)).toBeNull();

    const stored = coord.getGroup(group.id)!;
    expect(stored.status).toBe("error");
    expect(stored.error?.toLowerCase()).toContain("cancel");
    expect(errorEvents.length).toBe(1);
  });

  it("cancelGroup on unknown groupId returns false", async () => {
    const { coord } = makeCoordinator();
    const result = await coord.cancelGroup("ghost-group");
    expect(result).toBe(false);
  });

  it("cancelAll fails any owning groups exactly once (smell 3.10 regression)", async () => {
    const { coord } = makeCoordinator();
    const groupA = coord.createGroup({ kind: "hf-model" });
    const groupB = coord.createGroup({ kind: "yt-dlp-playlist" });

    const errorEvents: { groupId: string; group: DownloadGroup }[] = [];
    coord.on("group:error", (groupId: string, group: DownloadGroup) => {
      errorEvents.push({ groupId, group });
    });

    // Two members in groupA, one in groupB, and one ungrouped download.
    await coord.startManagedDownload({ url: "https://a.example/1.bin", groupId: groupA.id });
    await coord.startManagedDownload({ url: "https://a.example/2.bin", groupId: groupA.id });
    await coord.startManagedDownload({ url: "https://b.example/1.bin", groupId: groupB.id });
    await coord.startManagedDownload({ url: "https://lone.example/1.bin" });

    const removedCount = coord.cancelAll();
    expect(removedCount).toBe(4);

    // Both groups must now be in "error". Before the fix, they silently
    // stayed in "downloading" forever.
    expect(coord.getGroup(groupA.id)?.status).toBe("error");
    expect(coord.getGroup(groupB.id)?.status).toBe("error");

    // Exactly one group:error per owning group, regardless of member count.
    const erroredGroupIds = errorEvents.map((e) => e.groupId).sort();
    expect(erroredGroupIds).toEqual([groupA.id, groupB.id].sort());
  });
});

describe("DownloadCoordinator groups — post-processor race conditions", () => {
  it("cancelGroup mid-processor await emits exactly one group:error, no group:complete", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    let resolveProc!: () => void;
    const procPromise = new Promise<void>((r) => {
      resolveProc = r;
    });
    const processor: GroupPostProcessor = async () => {
      await procPromise;
    };
    coord.registerGroupPostProcessor({ groupId: group.id }, processor);

    const events: Array<{ kind: string; status: string }> = [];
    coord.on("group:update", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "update", status: g.status }),
    );
    coord.on("group:complete", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "complete", status: g.status }),
    );
    coord.on("group:error", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "error", status: g.status }),
    );

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });

    // Drive the member to completion → group transitions to verifying →
    // processor begins awaiting our controlled promise.
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    expect(coord.getGroup(group.id)?.status).toBe("verifying");

    // Cancel mid-await.
    const cancelResult = await coord.cancelGroup(group.id);
    expect(cancelResult).toBe(true);

    const errorEvents = events.filter((e) => e.kind === "error");
    expect(errorEvents.length).toBe(1);
    expect(coord.getGroup(group.id)?.status).toBe("error");

    // Resolve the processor *after* cancellation; the post-await guard must
    // suppress the would-be group:complete emit.
    resolveProc();
    await new Promise((r) => setImmediate(r));

    expect(events.filter((e) => e.kind === "complete").length).toBe(0);
    expect(events.filter((e) => e.kind === "error").length).toBe(1);
    expect(coord.getGroup(group.id)?.status).toBe("error");
  });

  it("cancelDownload of last member during processor await: exactly one group:error, no group:complete", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    let resolveProc!: () => void;
    const procPromise = new Promise<void>((r) => {
      resolveProc = r;
    });
    const processor: GroupPostProcessor = async () => {
      await procPromise;
    };
    coord.registerGroupPostProcessor({ groupId: group.id }, processor);

    const events: Array<{ kind: string; status: string }> = [];
    coord.on("group:complete", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "complete", status: g.status }),
    );
    coord.on("group:error", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "error", status: g.status }),
    );

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });

    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    expect(coord.getGroup(group.id)?.status).toBe("verifying");

    // Cancel the only member while processor is awaiting → _failGroup fires.
    coord.cancelDownload(e1.id);
    await new Promise((r) => setImmediate(r));

    expect(events.filter((e) => e.kind === "error").length).toBe(1);
    expect(coord.getDownload(e1.id)).toBeNull();

    // Resolve processor; no group:complete should ever fire.
    resolveProc();
    await new Promise((r) => setImmediate(r));

    expect(events.filter((e) => e.kind === "complete").length).toBe(0);
    expect(events.filter((e) => e.kind === "error").length).toBe(1);
  });

  it("cancelGroup on already-complete group is a no-op (returns false)", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "ad-hoc" });

    const events: Array<{ kind: string; status: string }> = [];
    coord.on("group:update", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "update", status: g.status }),
    );
    coord.on("group:complete", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "complete", status: g.status }),
    );
    coord.on("group:error", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "error", status: g.status }),
    );

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    expect(coord.getGroup(group.id)?.status).toBe("complete");
    const eventCountBefore = events.length;

    const result = await coord.cancelGroup(group.id);
    expect(result).toBe(false);

    expect(events.length).toBe(eventCountBefore);
    expect(coord.getGroup(group.id)?.status).toBe("complete");
  });

  it("cancelGroup on already-errored group is a no-op (returns false)", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    const processor: GroupPostProcessor = async () => {
      throw new Error("post-processing exploded");
    };
    coord.registerGroupPostProcessor({ groupId: group.id }, processor);

    const errorEvents: DownloadGroup[] = [];
    coord.on("group:error", (_id: string, g: DownloadGroup) => errorEvents.push(g));

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    expect(coord.getGroup(group.id)?.status).toBe("error");
    expect(errorEvents.length).toBe(1);

    const result = await coord.cancelGroup(group.id);
    expect(result).toBe(false);

    // No additional group:error emit.
    expect(errorEvents.length).toBe(1);
    expect(coord.getGroup(group.id)?.status).toBe("error");
  });

  it("cancelAll while group is mid-verifying: group transitions to error, processor resolution is swallowed", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    let resolveProc!: () => void;
    const procPromise = new Promise<void>((r) => {
      resolveProc = r;
    });
    const processor: GroupPostProcessor = async () => {
      await procPromise;
    };
    coord.registerGroupPostProcessor({ groupId: group.id }, processor);

    const events: Array<{ kind: string; status: string }> = [];
    coord.on("group:update", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "update", status: g.status }),
    );
    coord.on("group:complete", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "complete", status: g.status }),
    );
    coord.on("group:error", (_id: string, g: DownloadGroup) =>
      events.push({ kind: "error", status: g.status }),
    );

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });

    // Drive the member to completion → group transitions to verifying →
    // processor begins awaiting our controlled promise.
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));
    expect(coord.getGroup(group.id)?.status).toBe("verifying");

    // cancelAll races the in-flight processor. The legacy invariant: exactly
    // one group:error emit, no group:complete even after the processor settles.
    const removedCount = coord.cancelAll();
    expect(removedCount).toBe(1);

    expect(coord.getGroup(group.id)?.status).toBe("error");
    expect(events.filter((e) => e.kind === "error").length).toBe(1);
    expect(events.filter((e) => e.kind === "complete").length).toBe(0);

    // Resolve the processor *after* the cancel; the stillTracked guard inside
    // evaluate() must swallow the would-be group:complete emit.
    resolveProc();
    await new Promise((r) => setImmediate(r));

    expect(events.filter((e) => e.kind === "complete").length).toBe(0);
    expect(events.filter((e) => e.kind === "error").length).toBe(1);
    expect(coord.getGroup(group.id)?.status).toBe("error");
  });
});

describe("DownloadCoordinator groups — pauseGroup / resumeGroup", () => {
  it("pauseGroup pauses every member; group stays in downloading", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    const e2 = await coord.startManagedDownload({
      url: "https://example.com/b.bin",
      groupId: group.id,
    });
    // Drive each member into "downloading" (transport sends metadata).
    fakes[0]!.emit("metadata", { size: 100, savedFilePath: e1.destPath });
    fakes[1]!.emit("metadata", { size: 100, savedFilePath: e2.destPath });

    const result = coord.pauseGroup(group.id);
    expect(result).toBe(true);
    expect(coord.getDownload(e1.id)?.status).toBe("paused");
    expect(coord.getDownload(e2.id)?.status).toBe("paused");
    // Group itself is not a paused state — pause is a per-member concern.
    expect(coord.getGroup(group.id)?.status).toBe("downloading");
  });

  it("resumeGroup resumes every paused member", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });

    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    fakes[0]!.emit("metadata", { size: 100, savedFilePath: e1.destPath });
    coord.pauseGroup(group.id);
    expect(coord.getDownload(e1.id)?.status).toBe("paused");

    const result = coord.resumeGroup(group.id);
    expect(result).toBe(true);
    // resumeDownload flips the entry to "queued" and restarts the transport.
    expect(coord.getDownload(e1.id)?.status).toBe("queued");
  });

  it("pauseGroup / resumeGroup return false on unknown groupId", () => {
    const { coord } = makeCoordinator();
    expect(coord.pauseGroup("ghost-group")).toBe(false);
    expect(coord.resumeGroup("ghost-group")).toBe(false);
  });

  it("pauseGroup / resumeGroup return false when group is terminal", async () => {
    const { coord, fakes } = makeCoordinator();
    const group = coord.createGroup({ kind: "hf-model" });
    const e1 = await coord.startManagedDownload({
      url: "https://example.com/a.bin",
      groupId: group.id,
    });
    completeMember(fakes[0]!, e1);
    await new Promise((r) => setImmediate(r));

    expect(coord.getGroup(group.id)?.status).toBe("complete");
    expect(coord.pauseGroup(group.id)).toBe(false);
    expect(coord.resumeGroup(group.id)).toBe(false);
  });
});
