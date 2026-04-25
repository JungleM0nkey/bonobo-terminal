import { describe, it, expect, mock } from "bun:test";
import { backfillTypeField } from "../../../../services/knowledge/clients/qdrantBackfill.js";
import type { QdrantClient } from "@qdrant/js-client-rest";

// ── Fake QdrantClient factory ─────────────────────────────────────────────────
//
// Build a minimal fake via Bun's mock(). No mock.module — parameterised injection only.

function makeFakeClient(overrides: Partial<Record<keyof QdrantClient, unknown>> = {}): QdrantClient & {
  setPayload: ReturnType<typeof mock>;
  scroll: ReturnType<typeof mock>;
} {
  return {
    scroll: mock(async () => ({ points: [], next_page_offset: null })),
    setPayload: mock(async () => ({ operation_id: 1, status: "completed" as const })),
    ...overrides,
  } as unknown as QdrantClient & {
    setPayload: ReturnType<typeof mock>;
    scroll: ReturnType<typeof mock>;
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe("backfillTypeField", () => {
  it("returns zero stats on empty collection (no setPayload calls)", async () => {
    const client = makeFakeClient();
    const stats = await backfillTypeField(client as unknown as QdrantClient, "memories");

    expect(stats).toEqual({ scanned: 0, updated: 0, skipped: 0, failed: 0 });
    expect(client.setPayload).not.toHaveBeenCalled();
  });

  it("derives type=documentChunk for tags including 'knowledge-base'", async () => {
    const setPayloadFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({
      scroll: mock(async () => ({
        points: [{ id: "pt-1", payload: { tags: ["knowledge-base"], text: "chunk" } }],
        next_page_offset: null,
      })),
      setPayload: setPayloadFn,
    });

    const stats = await backfillTypeField(client as unknown as QdrantClient, "memories");

    expect(stats.scanned).toBe(1);
    expect(stats.updated).toBe(1);
    expect(stats.skipped).toBe(0);

    const [, args] = (setPayloadFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect((args.payload as Record<string, unknown>).type).toBe("documentChunk");
    expect((args.payload as Record<string, unknown>).isSummary).toBeUndefined();
  });

  it("derives type=documentChunk with isSummary=true when tags include both 'knowledge-base' and 'document-summary'", async () => {
    const setPayloadFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({
      scroll: mock(async () => ({
        points: [{ id: "pt-2", payload: { tags: ["knowledge-base", "document-summary"], text: "summary" } }],
        next_page_offset: null,
      })),
      setPayload: setPayloadFn,
    });

    const stats = await backfillTypeField(client as unknown as QdrantClient, "memories");

    expect(stats.scanned).toBe(1);
    expect(stats.updated).toBe(1);

    const [, args] = (setPayloadFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect((args.payload as Record<string, unknown>).type).toBe("documentChunk");
    expect((args.payload as Record<string, unknown>).isSummary).toBe(true);
  });

  it("derives type=conversationArchive for tags including 'session-archive'", async () => {
    const setPayloadFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({
      scroll: mock(async () => ({
        points: [{ id: "pt-3", payload: { tags: ["session-archive"], text: "archive" } }],
        next_page_offset: null,
      })),
      setPayload: setPayloadFn,
    });

    const stats = await backfillTypeField(client as unknown as QdrantClient, "memories");

    expect(stats.scanned).toBe(1);
    expect(stats.updated).toBe(1);

    const [, args] = (setPayloadFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect((args.payload as Record<string, unknown>).type).toBe("conversationArchive");
  });

  it("derives type=fact for tags=[] (empty tags array)", async () => {
    const setPayloadFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({
      scroll: mock(async () => ({
        points: [{ id: "pt-4", payload: { tags: [], text: "a fact" } }],
        next_page_offset: null,
      })),
      setPayload: setPayloadFn,
    });

    const stats = await backfillTypeField(client as unknown as QdrantClient, "memories");

    expect(stats.updated).toBe(1);
    const [, args] = (setPayloadFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect((args.payload as Record<string, unknown>).type).toBe("fact");
  });

  it("derives type=fact for points with no tags field", async () => {
    const setPayloadFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({
      scroll: mock(async () => ({
        points: [{ id: "pt-5", payload: { text: "no tags here" } }],
        next_page_offset: null,
      })),
      setPayload: setPayloadFn,
    });

    const stats = await backfillTypeField(client as unknown as QdrantClient, "memories");

    expect(stats.updated).toBe(1);
    const [, args] = (setPayloadFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect((args.payload as Record<string, unknown>).type).toBe("fact");
  });

  it("idempotency: points with type already set are skipped (no setPayload call)", async () => {
    const setPayloadFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({
      scroll: mock(async () => ({
        points: [
          { id: "pt-6", payload: { type: "documentChunk", tags: ["knowledge-base"], text: "chunk" } },
          { id: "pt-7", payload: { type: "fact", text: "a fact" } },
        ],
        next_page_offset: null,
      })),
      setPayload: setPayloadFn,
    });

    const stats = await backfillTypeField(client as unknown as QdrantClient, "memories");

    expect(stats.scanned).toBe(2);
    expect(stats.skipped).toBe(2);
    expect(stats.updated).toBe(0);
    expect(stats.failed).toBe(0);
    expect(setPayloadFn).not.toHaveBeenCalled();
  });

  it("pagination: walks all pages via next_page_offset", async () => {
    const scrollFn = mock()
      .mockImplementationOnce(async () => ({
        points: [{ id: "pg1-pt1", payload: { tags: [], text: "a" } }],
        next_page_offset: "page2-offset",
      }))
      .mockImplementationOnce(async () => ({
        points: [{ id: "pg2-pt1", payload: { tags: [], text: "b" } }],
        next_page_offset: null,
      }));
    const setPayloadFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({ scroll: scrollFn, setPayload: setPayloadFn });

    const stats = await backfillTypeField(client as unknown as QdrantClient, "memories");

    expect(scrollFn).toHaveBeenCalledTimes(2);
    // Second call must pass the offset from first page
    const [, secondArgs] = (scrollFn as ReturnType<typeof mock>).mock.calls[1] as [string, Record<string, unknown>];
    expect(secondArgs.offset).toBe("page2-offset");

    expect(stats.scanned).toBe(2);
    expect(stats.updated).toBe(2);
  });

  it("grouping: 5 facts + 3 documentChunks → 2 setPayload calls (one per payload signature)", async () => {
    const points = [
      ...Array.from({ length: 5 }, (_, i) => ({ id: `fact-${i}`, payload: { tags: [], text: `fact ${i}` } })),
      ...Array.from({ length: 3 }, (_, i) => ({ id: `chunk-${i}`, payload: { tags: ["knowledge-base"], text: `chunk ${i}` } })),
    ];
    const scrollFn = mock(async () => ({ points, next_page_offset: null }));
    const setPayloadFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({ scroll: scrollFn, setPayload: setPayloadFn });

    await backfillTypeField(client as unknown as QdrantClient, "memories");

    // Two groups: {type:"fact"} and {type:"documentChunk"} → 2 calls
    expect(setPayloadFn).toHaveBeenCalledTimes(2);
    const calls = (setPayloadFn as ReturnType<typeof mock>).mock.calls as Array<[string, Record<string, unknown>]>;
    const payloadTypes = calls.map(([, args]) => (args.payload as Record<string, unknown>).type);
    expect(payloadTypes).toContain("fact");
    expect(payloadTypes).toContain("documentChunk");
  });

  it("setPayload failure mid-batch: logs warn but continues (other groups still run)", async () => {
    const points = [
      { id: "fail-pt", payload: { tags: [], text: "fact" } },
      { id: "ok-pt", payload: { tags: ["knowledge-base"], text: "chunk" } },
    ];
    const scrollFn = mock(async () => ({ points, next_page_offset: null }));
    let callCount = 0;
    const setPayloadFn = mock(async () => {
      callCount++;
      if (callCount === 1) throw new Error("Qdrant timeout");
      return { operation_id: 1, status: "completed" as const };
    });
    const client = makeFakeClient({ scroll: scrollFn, setPayload: setPayloadFn });

    // Must not throw despite the first batch failing
    const stats = await backfillTypeField(client as unknown as QdrantClient, "memories");

    expect(stats.scanned).toBe(2);
    // Both groups attempted: first failed, second succeeded
    expect(setPayloadFn).toHaveBeenCalledTimes(2);
    // Only the successful batch is counted as updated; the failed one is in failed
    expect(stats.failed).toBe(1);
    expect(stats.updated).toBe(1);
  });

  it("payloadSignature: same fields in different insertion order produce the same key", async () => {
    // Build two points whose payload objects have the same keys/values but
    // created in opposite insertion order — they must end up in the SAME group.
    const points = [
      // isSummary inserted before type
      { id: "a", payload: { isSummary: true, type: undefined, tags: ["knowledge-base", "document-summary"], text: "x" } },
      // type inserted before isSummary  (normal order)
      { id: "b", payload: { tags: ["knowledge-base", "document-summary"], text: "y" } },
    ];
    const setPayloadFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({
      scroll: mock(async () => ({ points, next_page_offset: null })),
      setPayload: setPayloadFn,
    });

    await backfillTypeField(client as unknown as QdrantClient, "memories");

    // Both points derive {type:"documentChunk", isSummary:true} — same signature
    // → should be batched into a single setPayload call
    expect(setPayloadFn).toHaveBeenCalledTimes(1);
    const [, args] = (setPayloadFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect((args.points as unknown[]).length).toBe(2);
  });
});
