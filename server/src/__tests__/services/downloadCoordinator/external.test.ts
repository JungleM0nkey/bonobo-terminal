/**
 * Tests for the external-source coordinator API (Task 14):
 *   registerExternal / reportExternalProgress / markExternalComplete /
 *   markExternalError.
 *
 * External entries are driven by an external process (yt-dlp, gallery-dl,
 * ...) — no transport handle is used, so the FakeEasyDL DI seam from
 * groups.test.ts is irrelevant here. We instantiate the coordinator with an
 * in-memory persistence stub and never call startManagedDownload.
 */

import { describe, it, expect } from "bun:test";
import { DownloadCoordinator } from "../../../services/downloadCoordinator/coordinator.js";
import type {
  DownloadEntry,
  DownloadGroup,
  GroupPostProcessor,
} from "../../../services/downloadCoordinator/types.js";

function makePersistence() {
  let store: Record<string, unknown>[] = [];
  return {
    load: () => [...store],
    save: (entries: DownloadEntry[]) => {
      store = entries as unknown as Record<string, unknown>[];
    },
  };
}

function makeCoordinator(): DownloadCoordinator {
  return new DownloadCoordinator({
    persistence: makePersistence(),
    downloadDir: "/tmp/test-downloads",
  });
}

describe("DownloadCoordinator external — registerExternal", () => {
  it("returns an entry with sensible defaults and emits update", () => {
    const coord = makeCoordinator();
    const updates: Array<{ id: string; entry: DownloadEntry }> = [];
    coord.on("update", (id: string, entry: DownloadEntry) =>
      updates.push({ id, entry }),
    );

    const entry = coord.registerExternal({
      url: "https://example.com/video",
      filename: "clip.mp4",
      destPath: "/tmp/test-downloads/clip.mp4",
      source: "yt-dlp",
    });

    expect(entry.status).toBe("downloading");
    expect(entry.downloaded).toBe(0);
    expect(entry.total).toBe(0);
    expect(entry.speed).toBe(0);
    expect(entry.percent).toBe(0);
    expect(entry.groupId).toBeNull();
    expect(entry.source).toBe("yt-dlp");
    expect(entry.filename).toBe("clip.mp4");
    expect(typeof entry.id).toBe("string");
    expect(entry.id.length).toBeGreaterThan(0);
    expect(typeof entry.startedAt).toBe("number");

    expect(coord.getDownload(entry.id)?.id).toBe(entry.id);
    expect(updates.length).toBe(1);
    expect(updates[0]!.id).toBe(entry.id);
  });

  it("throws when groupId is unknown", () => {
    const coord = makeCoordinator();
    expect(() =>
      coord.registerExternal({
        url: "https://example.com/x",
        filename: "x.png",
        destPath: "/tmp/x.png",
        groupId: "ghost",
      }),
    ).toThrow(/unknown group/i);
  });

  it("with a known groupId pushes member id and emits group:update", () => {
    const coord = makeCoordinator();
    const group = coord.createGroup({ kind: "ad-hoc" });

    const groupEvents: Array<{ id: string; group: DownloadGroup }> = [];
    coord.on("group:update", (id: string, g: DownloadGroup) =>
      groupEvents.push({ id, group: g }),
    );

    const entry = coord.registerExternal({
      url: "https://example.com/a",
      filename: "a.png",
      destPath: "/tmp/a.png",
      source: "gallery-dl",
      groupId: group.id,
    });

    const stored = coord.getGroup(group.id)!;
    expect(stored.memberIds).toContain(entry.id);
    expect(groupEvents.length).toBeGreaterThanOrEqual(1);
    expect(groupEvents[0]!.id).toBe(group.id);
    expect(groupEvents[0]!.group.memberIds).toContain(entry.id);
  });
});

describe("DownloadCoordinator external — reportExternalProgress", () => {
  it("first call always emits update, subsequent fast calls are throttled", () => {
    const coord = makeCoordinator();
    const entry = coord.registerExternal({
      url: "https://example.com/v",
      filename: "v.mp4",
      destPath: "/tmp/v.mp4",
      source: "yt-dlp",
    });

    const updates: DownloadEntry[] = [];
    coord.on("update", (_id: string, e: DownloadEntry) => updates.push({ ...e }));

    coord.reportExternalProgress(entry.id, {
      downloaded: 100,
      total: 1000,
      speed: 50,
      percent: 10,
    });
    expect(updates.length).toBe(1);
    expect(updates[0]!.downloaded).toBe(100);
    expect(updates[0]!.total).toBe(1000);
    expect(updates[0]!.percent).toBe(10);
    expect(updates[0]!.speed).toBe(50);

    // Fast successive call inside the throttle window is suppressed.
    coord.reportExternalProgress(entry.id, {
      downloaded: 200,
      total: 1000,
      speed: 60,
      percent: 20,
    });
    expect(updates.length).toBe(1);

    // The entry's fields are still updated in place even when no emit fires.
    const live = coord.getDownload(entry.id)!;
    expect(live.downloaded).toBe(200);
    expect(live.percent).toBe(20);
  });

  it("is a silent no-op for unknown ids", () => {
    const coord = makeCoordinator();
    let emits = 0;
    coord.on("update", () => emits++);
    expect(() =>
      coord.reportExternalProgress("nope", {
        downloaded: 1,
        total: 2,
        speed: 0,
        percent: 50,
      }),
    ).not.toThrow();
    expect(emits).toBe(0);
  });
});

describe("DownloadCoordinator external — markExternalComplete", () => {
  it("flips status to complete with percent 100 and emits update", () => {
    const coord = makeCoordinator();
    const entry = coord.registerExternal({
      url: "https://example.com/v",
      filename: "v.mp4",
      destPath: "/tmp/v.mp4",
    });

    const updates: DownloadEntry[] = [];
    coord.on("update", (_id: string, e: DownloadEntry) => updates.push({ ...e }));

    coord.reportExternalProgress(entry.id, {
      downloaded: 500,
      total: 1000,
      speed: 50,
      percent: 50,
    });
    updates.length = 0;

    coord.markExternalComplete(entry.id);

    const live = coord.getDownload(entry.id)!;
    expect(live.status).toBe("complete");
    expect(live.percent).toBe(100);
    expect(live.speed).toBe(0);
    // No totalBytes provided → downloaded snaps to current total.
    expect(live.downloaded).toBe(1000);
    expect(updates.length).toBe(1);
    expect(updates[0]!.status).toBe("complete");
  });

  it("with totalBytes larger than current total updates both fields", () => {
    const coord = makeCoordinator();
    const entry = coord.registerExternal({
      url: "https://example.com/v",
      filename: "v.mp4",
      destPath: "/tmp/v.mp4",
    });

    coord.markExternalComplete(entry.id, { totalBytes: 4242 });

    const live = coord.getDownload(entry.id)!;
    expect(live.status).toBe("complete");
    expect(live.percent).toBe(100);
    expect(live.total).toBe(4242);
    expect(live.downloaded).toBe(4242);
  });

  it("is a silent no-op for unknown ids", () => {
    const coord = makeCoordinator();
    let emits = 0;
    coord.on("update", () => emits++);
    expect(() => coord.markExternalComplete("nope")).not.toThrow();
    expect(emits).toBe(0);
  });

  it("of last group member transitions to verifying and runs the post-processor", async () => {
    const coord = makeCoordinator();
    const group = coord.createGroup({ kind: "ad-hoc" });

    let processorRan = false;
    const processor: GroupPostProcessor = async () => {
      processorRan = true;
    };
    coord.registerGroupPostProcessor({ groupId: group.id }, processor);

    const groupEvents: Array<{ kind: string; status: string }> = [];
    coord.on("group:update", (_id: string, g: DownloadGroup) =>
      groupEvents.push({ kind: "update", status: g.status }),
    );
    coord.on("group:complete", (_id: string, g: DownloadGroup) =>
      groupEvents.push({ kind: "complete", status: g.status }),
    );

    const e1 = coord.registerExternal({
      url: "https://example.com/a",
      filename: "a.png",
      destPath: "/tmp/a.png",
      groupId: group.id,
      source: "gallery-dl",
    });
    const e2 = coord.registerExternal({
      url: "https://example.com/b",
      filename: "b.png",
      destPath: "/tmp/b.png",
      groupId: group.id,
      source: "gallery-dl",
    });

    coord.markExternalComplete(e1.id, { totalBytes: 100 });
    // First member done — group should still be "downloading".
    expect(coord.getGroup(group.id)?.status).toBe("downloading");

    coord.markExternalComplete(e2.id, { totalBytes: 200 });
    // Allow the awaited processor to settle.
    await new Promise((r) => setImmediate(r));

    expect(processorRan).toBe(true);
    const transitions = groupEvents
      .filter(
        (e) =>
          e.kind === "complete" ||
          (e.kind === "update" && e.status === "verifying"),
      )
      .map((e) => `${e.kind}:${e.status}`);
    expect(transitions).toEqual(["update:verifying", "complete:complete"]);
    expect(coord.getGroup(group.id)?.status).toBe("complete");
  });
});

describe("DownloadCoordinator external — markExternalError", () => {
  it("flips status to error, sets error message, emits update", () => {
    const coord = makeCoordinator();
    const entry = coord.registerExternal({
      url: "https://example.com/v",
      filename: "v.mp4",
      destPath: "/tmp/v.mp4",
    });

    const updates: DownloadEntry[] = [];
    coord.on("update", (_id: string, e: DownloadEntry) => updates.push({ ...e }));

    coord.markExternalError(entry.id, "yt-dlp exit 1");

    const live = coord.getDownload(entry.id)!;
    expect(live.status).toBe("error");
    expect(live.error).toBe("yt-dlp exit 1");
    expect(live.speed).toBe(0);
    expect(updates.length).toBe(1);
    expect(updates[0]!.status).toBe("error");
  });

  it("of one group member fails the group via group:error", () => {
    const coord = makeCoordinator();
    const group = coord.createGroup({ kind: "ad-hoc" });

    const errorEvents: DownloadGroup[] = [];
    coord.on("group:error", (_id: string, g: DownloadGroup) =>
      errorEvents.push(g),
    );

    const e1 = coord.registerExternal({
      url: "https://example.com/a",
      filename: "a.png",
      destPath: "/tmp/a.png",
      groupId: group.id,
      source: "gallery-dl",
    });

    coord.markExternalError(e1.id, "disk full");

    expect(errorEvents.length).toBe(1);
    expect(errorEvents[0]!.status).toBe("error");
    expect(errorEvents[0]!.error).toContain(e1.id);
    expect(errorEvents[0]!.error).toContain("disk full");
  });

  it("is a silent no-op for unknown ids", () => {
    const coord = makeCoordinator();
    let emits = 0;
    coord.on("update", () => emits++);
    expect(() => coord.markExternalError("nope", "boom")).not.toThrow();
    expect(emits).toBe(0);
  });
});
