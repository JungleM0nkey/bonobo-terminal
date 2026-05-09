/**
 * Schema round-trip tests for @bonobo/shared-schemas.
 *
 * Two kinds of coverage:
 *
 *   1. Ingress schemas are parsed against a live HF payload captured with
 *      `curl` and saved to `fixtures/hf/*.json`. The fixture IS the ground
 *      truth — when HF drifts, refreshing the fixture becomes a deliberate
 *      PR-visible action.
 *
 *   2. Egress schemas are parsed against a synthetic valid example and a
 *      synthetic invalid example. Valid → no throw, invalid → Zod error
 *      mentioning the offending field/type.
 *
 * No network in these tests. The fixtures were captured once at commit
 * time; see docs/archive/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md
 * Cluster B.4 for the exact curl commands used.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { z } from "zod";

import {
  // egress
  HFSearchResultSchema,
  HFSearchResponseSchema,
  RepoDetailSchema,
  RepoTreeFileSchema,
  RepoTreeResponseSchema,
  InspectResponseSchema,
  StartDownloadResponseSchema,
  InstalledModelSchema,
  InstalledModelListSchema,
  GGUFMetadataSchema,
  ScanResponseSchema,
  UpdateStatusSchema,
  UpdateStatusListSchema,
  TokenStatusSchema,
  DownloadRequestSchema,
  UpdateRequestSchema,
  HFTokenSetRequestSchema,
  DownloadProgressSchema,
  TokenHintSchema,
} from "../modelPortal.js";
import {
  // ingress
  HFModelListItemSchema,
  HFModelListResponseSchema,
  HFRepoInfoSchema,
  HFTreeRowSchema,
  HFTreeResponseSchema,
} from "../hfIngress.js";

// Resolve fixtures relative to this file so the test works from any cwd.
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const FIXTURES_DIR = join(__dirname, "fixtures", "hf");

function loadFixture(name: string): unknown {
  const raw = readFileSync(join(FIXTURES_DIR, name), "utf8");
  return JSON.parse(raw);
}

// ──────────────────────────────────────────────────────────────────
// Ingress — parse live HF payloads
// ──────────────────────────────────────────────────────────────────

describe("ingress schemas parse live HF fixtures", () => {
  test("HFModelListResponseSchema parses /api/models fixture", () => {
    const fx = loadFixture("modelList.json");
    expect(() => HFModelListResponseSchema.parse(fx)).not.toThrow();
    // Sanity: first item is an object with an id.
    const parsed = HFModelListResponseSchema.parse(fx);
    expect(parsed.length).toBeGreaterThan(0);
    expect(parsed[0]?.id).toBeTypeOf("string");
  });

  test("HFModelListItemSchema parses a single item from the fixture", () => {
    const fx = loadFixture("modelList.json") as unknown[];
    expect(() => HFModelListItemSchema.parse(fx[0])).not.toThrow();
  });

  test("HFRepoInfoSchema parses /api/models/:id fixture", () => {
    const fx = loadFixture("repoInfo.json");
    expect(() => HFRepoInfoSchema.parse(fx)).not.toThrow();
    const parsed = HFRepoInfoSchema.parse(fx);
    expect(parsed.id).toBeTypeOf("string");
  });

  test("HFTreeResponseSchema parses /api/models/:id/tree/:rev fixture", () => {
    const fx = loadFixture("tree.json");
    expect(() => HFTreeResponseSchema.parse(fx)).not.toThrow();
    const parsed = HFTreeResponseSchema.parse(fx);
    // Upstream uses `path`, not `rfilename` — this is the raw HF shape.
    expect(parsed[0]?.path).toBeTypeOf("string");
  });

  test("HFTreeRowSchema parses a single row from the fixture", () => {
    const fx = loadFixture("tree.json") as unknown[];
    expect(() => HFTreeRowSchema.parse(fx[0])).not.toThrow();
  });
});

// ──────────────────────────────────────────────────────────────────
// Egress — synthetic valid + invalid round trips
//
// One `describe` per schema. Valid fixture is hand-authored to the schema;
// invalid fixture deliberately breaks one required field. The Zod error
// path/message is asserted loosely (existence + field name) so the test is
// resilient across zod patch versions.
// ──────────────────────────────────────────────────────────────────

function expectZodError<T extends z.ZodTypeAny>(
  schema: T,
  bad: unknown,
  mustMentionPath: string[] = [],
): void {
  const res = schema.safeParse(bad);
  expect(res.success).toBe(false);
  if (!res.success && mustMentionPath.length > 0) {
    const paths = res.error.issues.map((i) => i.path.join("."));
    const joined = paths.join(",");
    for (const needle of mustMentionPath) {
      expect(joined).toContain(needle);
    }
  }
}

describe("HFSearchResultSchema", () => {
  const valid = {
    id: "Qwen/Qwen3-0.6B-GGUF",
    author: "Qwen",
    downloads: 32152,
    likes: 53,
    tags: ["gguf", "text-generation"],
    lastModified: "2025-05-09T07:15:43.000Z",
    gated: false,
    siblings: [{ rfilename: "Qwen3-0.6B-Q8_0.gguf", size: 639446688 }],
  } as const;

  test("valid round-trips", () => {
    expect(() => HFSearchResultSchema.parse(valid)).not.toThrow();
    const arr = HFSearchResponseSchema.parse([valid]);
    expect(arr[0]?.id).toBe("Qwen/Qwen3-0.6B-GGUF");
  });

  test("invalid: missing id", () => {
    const bad = { ...valid, id: undefined };
    expectZodError(HFSearchResultSchema, bad, ["id"]);
  });

  test("invalid: gated enum value", () => {
    const bad = { ...valid, gated: "always" };
    expectZodError(HFSearchResultSchema, bad, ["gated"]);
  });
});

describe("RepoDetailSchema", () => {
  const valid = {
    id: "Qwen/Qwen3-0.6B-GGUF",
    author: "Qwen",
    downloads: 32152,
    likes: 53,
    tags: ["gguf"],
    lastModified: "2025-05-09T07:15:43.000Z",
    gated: false as const,
    siblings: [{ rfilename: "a.gguf" }],
    sha: "23749fefcc72300e3a2ad315e1317431b06b590a",
    description: "Qwen 3 0.6B GGUF",
  };

  test("valid round-trips (description optional)", () => {
    expect(() => RepoDetailSchema.parse(valid)).not.toThrow();
    const { description: _d, ...withoutDesc } = valid;
    expect(() => RepoDetailSchema.parse(withoutDesc)).not.toThrow();
  });

  test("invalid: missing sha", () => {
    const { sha: _sha, ...bad } = valid;
    expectZodError(RepoDetailSchema, bad, ["sha"]);
  });
});

describe("RepoTreeFileSchema", () => {
  test("valid file with lfs round-trips", () => {
    const v = {
      rfilename: "model.gguf",
      size: 1234,
      oid: "abc",
      lfs: { sha256: "deadbeef", size: 1234, pointerSize: 134 },
    };
    expect(() => RepoTreeFileSchema.parse(v)).not.toThrow();
    expect(() => RepoTreeResponseSchema.parse([v])).not.toThrow();
  });

  test("valid file without lfs round-trips", () => {
    const v = { rfilename: "README.md", size: 100 };
    expect(() => RepoTreeFileSchema.parse(v)).not.toThrow();
  });

  test("invalid: size is string", () => {
    const bad = { rfilename: "a", size: "100" };
    expectZodError(RepoTreeFileSchema, bad, ["size"]);
  });
});

describe("GGUFMetadataSchema", () => {
  const valid = {
    architecture: "qwen2",
    contextLength: 4096,
    parameterCount: 596_000_000,
    chatTemplate: "jinja...",
    quantization: "Q8_0",
    hasVision: false,
  };

  test("valid round-trips", () => {
    expect(() => GGUFMetadataSchema.parse(valid)).not.toThrow();
  });

  test("valid with null fields round-trips", () => {
    expect(() =>
      GGUFMetadataSchema.parse({
        ...valid,
        parameterCount: null,
        chatTemplate: null,
      }),
    ).not.toThrow();
  });

  test("invalid: contextLength is a string", () => {
    expectZodError(
      GGUFMetadataSchema,
      { ...valid, contextLength: "4096" },
      ["contextLength"],
    );
  });
});

describe("InspectResponseSchema", () => {
  const validPreset = {
    id: "qwen3-0.6b",
    label: "Qwen 3 0.6B",
    description: "small",
    modelPath: "/models/qwen3.gguf",
    contextSize: 4096,
    flashAttention: true,
    jinja: true,
    noContextShift: false,
  };
  const validMeta = {
    architecture: "qwen2",
    contextLength: 4096,
    parameterCount: 596_000_000,
    chatTemplate: null,
    quantization: "Q8_0",
    hasVision: false,
  };
  const valid = {
    repoId: "Qwen/Qwen3-0.6B-GGUF",
    filename: "Qwen3-0.6B-Q8_0.gguf",
    metadata: validMeta,
    suggestedPreset: validPreset,
    mmprojCandidates: [],
  };

  test("valid round-trips", () => {
    expect(() => InspectResponseSchema.parse(valid)).not.toThrow();
  });

  test("invalid: metadata missing architecture", () => {
    const bad = { ...valid, metadata: { ...validMeta, architecture: undefined } };
    expectZodError(InspectResponseSchema, bad, ["metadata.architecture"]);
  });
});

describe("StartDownloadResponseSchema", () => {
  test("valid round-trips with optional fields", () => {
    expect(() =>
      StartDownloadResponseSchema.parse({
        bundleId: "bundle-1",
        downloadIds: ["dl-1", "dl-2"],
        mmprojPrompt: false,
      }),
    ).not.toThrow();
  });

  test("valid round-trips without optional fields", () => {
    expect(() =>
      StartDownloadResponseSchema.parse({ bundleId: "bundle-1" }),
    ).not.toThrow();
  });

  test("invalid: missing bundleId", () => {
    expectZodError(StartDownloadResponseSchema, {}, ["bundleId"]);
  });
});

describe("InstalledModelSchema", () => {
  const valid = {
    repoId: "Qwen/Qwen3-0.6B-GGUF",
    filename: "Qwen3-0.6B-Q8_0.gguf",
    commitSha: "abc",
    blobSha256: "def",
    sizeBytes: 639446688,
    modelPath: "/models/qwen.gguf",
    mmprojPath: null,
    splitParts: null,
    ggufMetadata: {
      architecture: "qwen2",
      contextLength: 4096,
      parameterCount: null,
      chatTemplate: null,
      quantization: "Q8_0",
      hasVision: false,
    },
    presetId: "qwen3-0.6b",
    installedAt: 1_700_000_000_000,
    lastCheckedAt: null,
  };

  test("valid round-trips", () => {
    expect(() => InstalledModelSchema.parse(valid)).not.toThrow();
    expect(() => InstalledModelListSchema.parse([valid])).not.toThrow();
  });

  test("invalid: mmprojPath wrong type", () => {
    expectZodError(
      InstalledModelSchema,
      { ...valid, mmprojPath: 123 },
      ["mmprojPath"],
    );
  });
});

describe("ScanResponseSchema", () => {
  test("valid round-trips", () => {
    expect(() =>
      ScanResponseSchema.parse({
        adopted: 3,
        autoRegistered: 1,
        prunedPresets: 0,
        orphans: ["/tmp/a.gguf"],
      }),
    ).not.toThrow();
  });

  test("invalid: orphans wrong element type", () => {
    expectZodError(
      ScanResponseSchema,
      { adopted: 3, autoRegistered: 0, prunedPresets: 0, orphans: [123] },
      ["orphans"],
    );
  });

  test("invalid: missing autoRegistered field", () => {
    expectZodError(
      ScanResponseSchema,
      { adopted: 3, prunedPresets: 0, orphans: [] },
      ["autoRegistered"],
    );
  });
});

describe("UpdateStatusSchema", () => {
  const valid = {
    repoId: "Qwen/Qwen3-0.6B-GGUF",
    filename: "Qwen3-0.6B-Q8_0.gguf",
    currentCommitSha: "old",
    currentBlobSha256: "old-blob",
    latestCommitSha: "new",
    latestBlobSha256: "new-blob",
    hasUpdate: true,
    sizeDelta: 1024,
  };

  test("valid round-trips (incl. null sizeDelta)", () => {
    expect(() => UpdateStatusSchema.parse(valid)).not.toThrow();
    expect(() =>
      UpdateStatusSchema.parse({ ...valid, sizeDelta: null }),
    ).not.toThrow();
    expect(() => UpdateStatusListSchema.parse([valid])).not.toThrow();
  });

  test("invalid: hasUpdate is a string", () => {
    expectZodError(UpdateStatusSchema, { ...valid, hasUpdate: "yes" }, ["hasUpdate"]);
  });
});

describe("TokenStatusSchema", () => {
  test("valid: configured + valid + username set", () => {
    expect(() =>
      TokenStatusSchema.parse({ configured: true, valid: true, username: "ish" }),
    ).not.toThrow();
  });

  test("valid: configured=false and all nulls", () => {
    expect(() =>
      TokenStatusSchema.parse({ configured: false, valid: null, username: null }),
    ).not.toThrow();
  });

  test("invalid: username must be string-or-null, not number", () => {
    expectZodError(
      TokenStatusSchema,
      { configured: true, valid: true, username: 42 },
      ["username"],
    );
  });
});

describe("DownloadRequestSchema / UpdateRequestSchema", () => {
  const valid = {
    repoId: "Qwen/Qwen3-0.6B-GGUF",
    filename: "Qwen3-0.6B-Q8_0.gguf",
    commitSha: "abc",
    includeMmproj: true,
  };

  test("valid round-trips", () => {
    expect(() => DownloadRequestSchema.parse(valid)).not.toThrow();
    expect(() => UpdateRequestSchema.parse(valid)).not.toThrow();
  });

  test("invalid: missing filename", () => {
    const { filename: _f, ...bad } = valid;
    expectZodError(DownloadRequestSchema, bad, ["filename"]);
  });
});

describe("HFTokenSetRequestSchema", () => {
  test("valid round-trips", () => {
    expect(() => HFTokenSetRequestSchema.parse({ token: "hf_xxx" })).not.toThrow();
  });

  test("invalid: empty token rejected", () => {
    expectZodError(HFTokenSetRequestSchema, { token: "" }, ["token"]);
  });

  test("invalid: missing token field", () => {
    expectZodError(HFTokenSetRequestSchema, {}, ["token"]);
  });
});

describe("DownloadProgressSchema", () => {
  const valid = {
    bundleId: "bundle-1",
    downloadId: "dl-1",
    filename: "model.gguf",
    downloaded: 500,
    total: 1000,
    speed: 50,
    percent: 50,
    status: "downloading" as const,
  };

  test("valid round-trips with optional fields", () => {
    expect(() =>
      DownloadProgressSchema.parse({
        ...valid,
        partIndex: 0,
        totalParts: 2,
        error: undefined,
      }),
    ).not.toThrow();
  });

  test("valid status enum value (verifying)", () => {
    expect(() =>
      DownloadProgressSchema.parse({ ...valid, status: "verifying" }),
    ).not.toThrow();
  });

  test("invalid: unknown status value", () => {
    expectZodError(
      DownloadProgressSchema,
      { ...valid, status: "stalled" },
      ["status"],
    );
  });
});

describe("TokenHintSchema", () => {
  test("valid values parse", () => {
    for (const v of ["needs-token", "gated", "ratelimit"] as const) {
      expect(() => TokenHintSchema.parse(v)).not.toThrow();
    }
  });
  test("invalid value rejected", () => {
    expect(() => TokenHintSchema.parse("bad")).toThrow();
  });
});
