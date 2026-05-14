import { describe, it, expect, mock } from "bun:test";
import { QdrantStore, buildQdrantFilter } from "../../../../services/knowledge/clients/qdrantStore.js";
import type { QdrantClient } from "@qdrant/js-client-rest";

// ── Fake QdrantClient factory ─────────────────────────────────────────────────
//
// Build a minimal fake via Bun's mock(). Each method is a mock function that
// can be overridden per-test. No mock.module — parameterised injection only.

function makeFakeClient(overrides: Partial<Record<keyof QdrantClient, unknown>> = {}): QdrantClient {
  return {
    getCollections: mock(async () => ({ collections: [] })),
    createCollection: mock(async () => true),
    createPayloadIndex: mock(async () => ({ operation_id: 1, status: "completed" as const })),
    upsert: mock(async () => ({ operation_id: 1, status: "completed" as const })),
    search: mock(async () => []),
    retrieve: mock(async () => []),
    scroll: mock(async () => ({ points: [], next_page_offset: null })),
    delete: mock(async () => ({ operation_id: 1, status: "completed" as const })),
    getCollection: mock(async () => ({
      points_count: 42,
      segments_count: 1,
      config: {
        params: {
          vectors: { size: 1024, distance: "Cosine" },
        },
      },
    })),
    ...overrides,
  } as unknown as QdrantClient;
}

// ── buildQdrantFilter (unit tests, no client needed) ─────────────────────────

describe("buildQdrantFilter", () => {
  it("returns undefined for undefined input", () => {
    expect(buildQdrantFilter(undefined)).toBeUndefined();
  });

  it("returns undefined for an empty filter object", () => {
    expect(buildQdrantFilter({})).toBeUndefined();
  });

  it("builds a types-only filter", () => {
    const result = buildQdrantFilter({ types: ["fact"] });
    expect(result).toEqual({
      must: [{ key: "type", match: { any: ["fact"] } }],
    });
  });

  it("builds a tags-only filter", () => {
    const result = buildQdrantFilter({ tags: ["kb", "session"] });
    expect(result).toEqual({
      must: [{ key: "tags", match: { any: ["kb", "session"] } }],
    });
  });

  it("combines types + conversationId into two must entries", () => {
    const result = buildQdrantFilter({ types: ["fact"], conversationId: "conv-1" });
    expect(result).toEqual({
      must: [
        { key: "type", match: { any: ["fact"] } },
        { key: "conversationId", match: { value: "conv-1" } },
      ],
    });
  });

  it("includes documentId filter", () => {
    const result = buildQdrantFilter({ documentId: "doc-abc" });
    expect(result).toEqual({
      must: [{ key: "documentId", match: { value: "doc-abc" } }],
    });
  });
});

// ── QdrantStore constructor ───────────────────────────────────────────────────

describe("QdrantStore (VectorStore impl)", () => {
  it("uses default url and collectionName when no config is passed", () => {
    const client = makeFakeClient();
    const store = new QdrantStore({}, client);
    // Default URL comes from env (QDRANT_URL) → bound `vector-store` capability
    // → empty string. The test runs with neither set, so the URL is empty.
    // Behavioral guarantee: it's always a string (not undefined) so the QdrantClient
    // constructor doesn't throw on type-narrow.
    expect(typeof store.url).toBe("string");
    expect(store.collectionName).toBe("memories");
  });

  it("respects config overrides", () => {
    const client = makeFakeClient();
    const store = new QdrantStore(
      { url: "http://localhost:9999", collectionName: "test_col", vectorSize: 512 },
      client,
    );
    expect(store.url).toBe("http://localhost:9999");
    expect(store.collectionName).toBe("test_col");
  });

  // ── stats ──────────────────────────────────────────────────────────────────

  it("stats() returns CollectionStats on success", async () => {
    const client = makeFakeClient();
    const store = new QdrantStore({}, client);
    const result = await store.stats();
    expect(result).not.toBeNull();
    expect(result?.name).toBe("memories");
    expect(result?.pointCount).toBe(42);
    expect(typeof result?.vectorDimensions).toBe("number");
  });

  it("stats() returns null when client throws", async () => {
    const client = makeFakeClient({
      getCollection: mock(async () => { throw new Error("Qdrant unreachable"); }),
    });
    const store = new QdrantStore({}, client);
    const result = await store.stats();
    expect(result).toBeNull();
  });

  // ── isAvailable ────────────────────────────────────────────────────────────

  it("isAvailable() returns true when client succeeds", async () => {
    const client = makeFakeClient();
    const store = new QdrantStore({}, client);
    expect(await store.isAvailable()).toBe(true);
  });

  it("isAvailable() returns false when client throws", async () => {
    const client = makeFakeClient({
      getCollections: mock(async () => { throw new Error("connection refused"); }),
    });
    const store = new QdrantStore({}, client);
    expect(await store.isAvailable()).toBe(false);
  });

  // ── upsert ─────────────────────────────────────────────────────────────────

  it("upsert() calls qdrant.upsert with correct payload shape", async () => {
    const upsertFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({ upsert: upsertFn });
    const store = new QdrantStore({}, client);

    const record = {
      id: "abc-123",
      text: "hello world",
      timestamp: 1000,
      metadata: { type: "fact" as const, source: "user" as const, extractedAt: 1000 },
    };
    await store.upsert(record, [0.1, 0.2, 0.3]);

    expect(upsertFn).toHaveBeenCalledTimes(1);
    const [collName, args] = (upsertFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect(collName).toBe("memories");
    const points = (args.points as Array<Record<string, unknown>>);
    expect(points[0]?.id).toBe("abc-123");
    expect((points[0]?.payload as Record<string, unknown>)?.text).toBe("hello world");
    expect((points[0]?.payload as Record<string, unknown>)?.timestamp).toBe(1000);
  });

  // ── search ─────────────────────────────────────────────────────────────────

  it("search() translates filter and maps results to SearchHit shape", async () => {
    const searchFn = mock(async () => [
      {
        id: "pt-1",
        score: 0.92,
        payload: { text: "relevant doc", timestamp: 2000, type: "fact", source: "user", extractedAt: 2000 },
      },
    ]);
    const client = makeFakeClient({ search: searchFn });
    const store = new QdrantStore({}, client);

    const hits = await store.search([0.1, 0.2], {
      limit: 5,
      filter: { types: ["fact"] },
    });

    expect(searchFn).toHaveBeenCalledTimes(1);
    const [, args] = (searchFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    // Filter must have been translated
    expect(args.filter).toEqual({ must: [{ key: "type", match: { any: ["fact"] } }] });

    expect(hits).toHaveLength(1);
    expect(hits[0]?.id).toBe("pt-1");
    expect(hits[0]?.score).toBe(0.92);
    expect(hits[0]?.text).toBe("relevant doc");
    expect(hits[0]?.timestamp).toBe(2000);
  });

  // ── getByIds ───────────────────────────────────────────────────────────────

  it("getByIds([]) returns empty array without calling qdrant.retrieve", async () => {
    const retrieveFn = mock(async () => []);
    const client = makeFakeClient({ retrieve: retrieveFn });
    const store = new QdrantStore({}, client);

    const result = await store.getByIds([]);
    expect(result).toEqual([]);
    expect(retrieveFn).not.toHaveBeenCalled();
  });

  it("getByIds maps results to MemoryRecord shape", async () => {
    const retrieveFn = mock(async () => [
      { id: "r-1", payload: { text: "chunk text", timestamp: 500, type: "documentChunk", documentId: "d1", documentName: "doc.txt", chunkIndex: 0, chunkCount: 1 } },
    ]);
    const client = makeFakeClient({ retrieve: retrieveFn });
    const store = new QdrantStore({}, client);

    const records = await store.getByIds(["r-1"]);
    expect(records).toHaveLength(1);
    expect(records[0]?.id).toBe("r-1");
    expect(records[0]?.text).toBe("chunk text");
    expect(records[0]?.timestamp).toBe(500);
  });

  // ── deleteByIds ────────────────────────────────────────────────────────────

  it("deleteByIds is silent when error message contains 'not found'", async () => {
    const deleteFn = mock(async () => { throw new Error("Point not found in collection"); });
    const client = makeFakeClient({ delete: deleteFn });
    const store = new QdrantStore({}, client);

    // Should NOT throw
    await expect(store.deleteByIds(["missing-id"])).resolves.toBeUndefined();
  });

  it("deleteByIds re-throws non-not-found errors", async () => {
    const deleteFn = mock(async () => { throw new Error("transport connection reset"); });
    const client = makeFakeClient({ delete: deleteFn });
    const store = new QdrantStore({}, client);

    await expect(store.deleteByIds(["some-id"])).rejects.toThrow("transport connection reset");
  });

  // ── scroll ─────────────────────────────────────────────────────────────────

  it("scroll() walks next_page_offset across two pages", async () => {
    const scrollFn = mock()
      .mockImplementationOnce(async () => ({
        points: [{ id: "p1", payload: { text: "a", timestamp: 100 } }],
        next_page_offset: "page2",
      }))
      .mockImplementationOnce(async () => ({
        points: [{ id: "p2", payload: { text: "b", timestamp: 200 } }],
        next_page_offset: null,
      }));
    const client = makeFakeClient({ scroll: scrollFn });
    const store = new QdrantStore({}, client);

    const records = await store.scroll({});
    expect(scrollFn).toHaveBeenCalledTimes(2);
    // Second call must propagate the offset
    const [, secondArgs] = (scrollFn as ReturnType<typeof mock>).mock.calls[1] as [string, Record<string, unknown>];
    expect(secondArgs.offset).toBe("page2");
    expect(records).toHaveLength(2);
    expect(records[0]?.id).toBe("p1");
    expect(records[1]?.id).toBe("p2");
  });

  it("scroll() with recentFirst:true sorts by timestamp descending", async () => {
    const scrollFn = mock(async () => ({
      points: [
        { id: "p1", payload: { text: "a", timestamp: 100 } },
        { id: "p2", payload: { text: "b", timestamp: 300 } },
        { id: "p3", payload: { text: "c", timestamp: 200 } },
      ],
      next_page_offset: null,
    }));
    const client = makeFakeClient({ scroll: scrollFn });
    const store = new QdrantStore({}, client);

    const records = await store.scroll({ recentFirst: true });
    expect(records.map((r) => r.timestamp)).toEqual([300, 200, 100]);
  });

  // ── upsertBatch ────────────────────────────────────────────────────────────

  it("upsertBatch() sends all items in the right payload shape and returns their IDs", async () => {
    const upsertFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({ upsert: upsertFn });
    const store = new QdrantStore({}, client);

    const items = [
      {
        record: { id: "id-1", text: "first", timestamp: 10, metadata: { type: "fact" as const, source: "user" as const, extractedAt: 10 } },
        vector: [0.1, 0.2],
      },
      {
        record: { id: "id-2", text: "second", timestamp: 20, metadata: { type: "fact" as const, source: "user" as const, extractedAt: 20 } },
        vector: [0.3, 0.4],
      },
    ];

    const ids = await store.upsertBatch(items);

    expect(upsertFn).toHaveBeenCalledTimes(1);
    const [collName, args] = (upsertFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect(collName).toBe("memories");
    const points = args.points as Array<Record<string, unknown>>;
    expect(points).toHaveLength(2);
    expect(points[0]?.id).toBe("id-1");
    expect((points[0]?.payload as Record<string, unknown>)?.text).toBe("first");
    expect(points[1]?.id).toBe("id-2");
    expect(ids).toEqual(["id-1", "id-2"]);
  });

  // ── deleteByFilter ─────────────────────────────────────────────────────────

  it("deleteByFilter() calls qdrant.delete with filter shape and returns 0", async () => {
    const deleteFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({ delete: deleteFn });
    const store = new QdrantStore({}, client);

    const count = await store.deleteByFilter({ types: ["fact"] });

    expect(deleteFn).toHaveBeenCalledTimes(1);
    const [collName, args] = (deleteFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect(collName).toBe("memories");
    expect(args.filter).toEqual({ must: [{ key: "type", match: { any: ["fact"] } }] });
    expect(count).toBe(0);
  });

  it("deleteByFilter() throws when the transport throws", async () => {
    const deleteFn = mock(async () => { throw new Error("Qdrant write timeout"); });
    const client = makeFakeClient({ delete: deleteFn });
    const store = new QdrantStore({}, client);

    await expect(store.deleteByFilter({ types: ["fact"] })).rejects.toThrow("Qdrant write timeout");
  });

  // ── ensureCollection ───────────────────────────────────────────────────────

  it("ensureCollection creates collection + both indexes when collection is missing", async () => {
    const createCollectionFn = mock(async () => true);
    const createPayloadIndexFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({
      getCollections: mock(async () => ({ collections: [] })), // empty — doesn't exist
      createCollection: createCollectionFn,
      createPayloadIndex: createPayloadIndexFn,
    });
    const store = new QdrantStore({ collectionName: "test_col" }, client);
    await store.ensureCollection();

    expect(createCollectionFn).toHaveBeenCalledTimes(1);
    // Indexes for 'type' AND 'tags' must both be created
    const indexCalls = (createPayloadIndexFn as ReturnType<typeof mock>).mock.calls as Array<[string, Record<string, unknown>]>;
    const fieldNames = indexCalls.map(([, args]) => args.field_name);
    expect(fieldNames).toContain("type");
    expect(fieldNames).toContain("tags");
  });

  it("ensureCollection idempotently creates indexes when collection already exists", async () => {
    const createCollectionFn = mock(async () => true);
    const createPayloadIndexFn = mock(async () => ({ operation_id: 1, status: "completed" as const }));
    const client = makeFakeClient({
      getCollections: mock(async () => ({ collections: [{ name: "memories" }] })),
      createCollection: createCollectionFn,
      createPayloadIndex: createPayloadIndexFn,
    });
    const store = new QdrantStore({}, client);
    await store.ensureCollection();

    // Collection must NOT be re-created
    expect(createCollectionFn).not.toHaveBeenCalled();
    // Indexes still attempted for idempotency
    const indexCalls = (createPayloadIndexFn as ReturnType<typeof mock>).mock.calls as Array<[string, Record<string, unknown>]>;
    const fieldNames = indexCalls.map(([, args]) => args.field_name);
    expect(fieldNames).toContain("type");
    expect(fieldNames).toContain("tags");
  });

  // ── ensureCollection: dimension mismatch ──────────────────────────────────

  it("ensureCollection recreates the collection when existing vector size mismatches AND collection is empty", async () => {
    const createCollectionFn = mock(async () => true);
    const deleteCollectionFn = mock(async () => true);
    const client = makeFakeClient({
      getCollections: mock(async () => ({ collections: [{ name: "memories" }] })),
      getCollection: mock(async () => ({
        points_count: 0,
        segments_count: 1,
        config: { params: { vectors: { size: 768, distance: "Cosine" } } },
      })),
      createCollection: createCollectionFn,
      deleteCollection: deleteCollectionFn,
    });
    const store = new QdrantStore({ vectorSize: 1024 }, client);
    await store.ensureCollection();

    expect(deleteCollectionFn).toHaveBeenCalledTimes(1);
    expect(createCollectionFn).toHaveBeenCalledTimes(1);
    const createArgs = (createCollectionFn as ReturnType<typeof mock>).mock.calls[0] as [string, Record<string, unknown>];
    expect((createArgs[1].vectors as Record<string, unknown>).size).toBe(1024);
  });

  it("ensureCollection throws DimensionMismatchError when existing vector size mismatches AND collection has points", async () => {
    const { DimensionMismatchError } = await import("../../../../services/knowledge/clients/qdrantStore.js");
    const createCollectionFn = mock(async () => true);
    const deleteCollectionFn = mock(async () => true);
    const client = makeFakeClient({
      getCollections: mock(async () => ({ collections: [{ name: "memories" }] })),
      getCollection: mock(async () => ({
        points_count: 5,
        segments_count: 1,
        config: { params: { vectors: { size: 768, distance: "Cosine" } } },
      })),
      createCollection: createCollectionFn,
      deleteCollection: deleteCollectionFn,
    });
    const store = new QdrantStore({ vectorSize: 1024 }, client);

    let caught: unknown = null;
    try {
      await store.ensureCollection();
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(DimensionMismatchError);
    const e = caught as InstanceType<typeof DimensionMismatchError>;
    expect(e.existingVectorSize).toBe(768);
    expect(e.expectedVectorSize).toBe(1024);
    expect(e.pointCount).toBe(5);
    expect(deleteCollectionFn).not.toHaveBeenCalled();
    expect(createCollectionFn).not.toHaveBeenCalled();
  });

  it("ensureCollection no-ops when existing vector size matches", async () => {
    const createCollectionFn = mock(async () => true);
    const deleteCollectionFn = mock(async () => true);
    const client = makeFakeClient({
      getCollections: mock(async () => ({ collections: [{ name: "memories" }] })),
      getCollection: mock(async () => ({
        points_count: 100,
        segments_count: 1,
        config: { params: { vectors: { size: 1024, distance: "Cosine" } } },
      })),
      createCollection: createCollectionFn,
      deleteCollection: deleteCollectionFn,
    });
    const store = new QdrantStore({ vectorSize: 1024 }, client);
    await store.ensureCollection();

    expect(deleteCollectionFn).not.toHaveBeenCalled();
    expect(createCollectionFn).not.toHaveBeenCalled();
  });
});
