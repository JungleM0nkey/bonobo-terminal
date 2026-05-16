import { describe, test, expect } from "bun:test";
import { createLogBuffer } from "../../../services/projectRunner/logBuffer.js";

describe("logBuffer", () => {
  test("append + tail roundtrip in insertion order", () => {
    const b = createLogBuffer({ maxBytes: 1024, subscriberQueue: 16 });
    b.append({ ts: 1, stream: "stdout", line: "a" });
    b.append({ ts: 2, stream: "stderr", line: "b" });
    expect(b.tail().map(e => e.line)).toEqual(["a", "b"]);
  });

  test("evicts head when total bytes exceed maxBytes", () => {
    const b = createLogBuffer({ maxBytes: 8, subscriberQueue: 16 });
    b.append({ ts: 1, stream: "stdout", line: "1234" });   // 4 bytes
    b.append({ ts: 2, stream: "stdout", line: "5678" });   // 4 bytes, still ≤ 8
    b.append({ ts: 3, stream: "stdout", line: "9" });      // overflow → evict head
    expect(b.tail().map(e => e.line)).toEqual(["5678", "9"]);
  });

  test("truncates lines > maxLineBytes with [truncated] marker", () => {
    const b = createLogBuffer({ maxBytes: 1_000_000, subscriberQueue: 16, maxLineBytes: 10 });
    b.append({ ts: 1, stream: "stdout", line: "abcdefghijKL" });
    const out = b.tail()[0].line;
    expect(out.endsWith("[truncated]")).toBe(true);
  });

  test("subscriber receives append events after flush", () => {
    const b = createLogBuffer({ maxBytes: 1024, subscriberQueue: 16 });
    const received: string[] = [];
    b.subscribe(e => { if (e.type === "log") received.push(e.entry.line); });
    b.append({ ts: 1, stream: "stdout", line: "hello" });
    b.flushSubscribers();
    expect(received).toEqual(["hello"]);
  });

  test("slow subscriber: overflow drops frames and emits coalesced drop event", () => {
    const b = createLogBuffer({ maxBytes: 1_000_000, subscriberQueue: 2 });
    let blocked = true;
    const events: any[] = [];
    b.subscribe(e => {
      if (blocked) return;          // simulate slow consumer
      events.push(e);
    });
    for (let i = 0; i < 10; i++) b.append({ ts: i, stream: "stdout", line: `l${i}` });
    blocked = false;
    // flush a bit: log buffer should now drain queued + a coalesced drop frame
    b.flushSubscribers();
    const drops = events.filter(e => e.type === "drop");
    expect(drops.length).toBeGreaterThanOrEqual(1);
    expect(drops[0].count).toBeGreaterThan(0);
  });

  // Regression: bug #5 — `drain()` iterated `subs` by live reference, so a
  // subscriber that called `unsubscribe()` from inside its own callback
  // would `splice()` the array and the NEXT subscriber would be skipped for
  // that flush. Snapshotting `subs` before iteration fixes it.
  test("subscriber unsubscribing itself does not skip the next subscriber", () => {
    const b = createLogBuffer({ maxBytes: 1024, subscriberQueue: 16 });
    const aSeen: string[] = [];
    const bSeen: string[] = [];

    let unsubA: () => void = () => {};
    unsubA = b.subscribe(e => {
      if (e.type === "log") {
        aSeen.push(e.entry.line);
        unsubA();   // unsubscribe self mid-callback — mutates `subs`
      }
    });
    b.subscribe(e => {
      if (e.type === "log") bSeen.push(e.entry.line);
    });

    b.append({ ts: 1, stream: "stdout", line: "hello" });
    b.flushSubscribers();

    // Both must see the same flush.
    expect(aSeen).toEqual(["hello"]);
    expect(bSeen).toEqual(["hello"]);
  });
});
