/**
 * Fetch-spy unit tests for `resolveFile`.
 *
 * Complements the integration tests in `modelPortal.live.ts` by asserting
 * the HEAD-request shape, header parsing, and error behaviour of our
 * code deterministically, without network. Runs on every `bun test`.
 *
 * `resolveFile` is the HEAD-only HF request that feeds the download
 * pipeline — it extracts `X-Repo-Commit`, `X-Linked-Size` (or
 * `Content-Length`), and `X-Linked-Etag` (or `ETag`) headers, and the
 * caller depends on those fields to compute blob identity and update
 * state. A silent drift in this contract would break downloads without
 * any visible error until much later.
 *
 * Pattern cribbed from `modelPortal.hfUrlShape.test.ts` and
 * `modelPortal.searchModels.test.ts`.
 */
import { describe, it, expect, afterEach } from "bun:test";
import { resolveFile } from "../../services/modelPortal.js";

interface CapturedRequest {
  url: string;
  method: string;
  redirect: string | undefined;
}

let originalFetch: typeof fetch;
let captured: CapturedRequest[] = [];

function installFetchSpy(options: {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}): void {
  originalFetch = globalThis.fetch;
  globalThis.fetch = (async (
    url: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    const urlStr = typeof url === "string" ? url : url.toString();
    captured.push({
      url: urlStr,
      method: init?.method ?? "GET",
      redirect: init?.redirect,
    });
    return new Response(options.body ?? "", {
      status: options.status ?? 200,
      headers: options.headers ?? {},
    });
  }) as typeof fetch;
}

function uninstallFetchSpy(): void {
  globalThis.fetch = originalFetch;
  captured = [];
}

const EXAMPLE_COMMIT = "a".repeat(40);
const EXAMPLE_ETAG = "b".repeat(64);
const EXAMPLE_SIZE = "12345";

describe("resolveFile — request shape", () => {
  afterEach(uninstallFetchSpy);

  it("issues a HEAD request (not GET) with redirect: 'manual'", async () => {
    installFetchSpy({
      status: 200,
      headers: {
        "X-Repo-Commit": EXAMPLE_COMMIT,
        "X-Linked-Size": EXAMPLE_SIZE,
        "X-Linked-Etag": `"${EXAMPLE_ETAG}"`,
      },
    });
    await resolveFile("owner/repo", "model-Q4_K_M.gguf");
    expect(captured.length).toBe(1);
    expect(captured[0]!.method).toBe("HEAD");
    // redirect: "manual" is intentional — we parse the 302 Location ourselves
    // rather than letting fetch follow it, so we can capture the final URL.
    expect(captured[0]!.redirect).toBe("manual");
  });

  it("builds a URL containing encoded repoId, validated rev, and URI-encoded filename", async () => {
    installFetchSpy({
      status: 200,
      headers: {
        "X-Repo-Commit": EXAMPLE_COMMIT,
        "X-Linked-Size": EXAMPLE_SIZE,
        "X-Linked-Etag": `"${EXAMPLE_ETAG}"`,
      },
    });
    // sanitizeRfilename rejects subdirs and `..`, so the filename must be
    // flat. We still want to prove URI-encoding happens, so include a `+`
    // and a space — both legal in HF filenames but require encoding in URLs.
    const filename = "weird +chars-Q4_K_M.gguf";
    await resolveFile("Acme-Org/Fancy_Repo", filename, "main");
    const url = captured[0]!.url;
    expect(url).toContain("huggingface.co");
    expect(url).toContain("/Acme-Org/Fancy_Repo/resolve/main/");
    // filename must be URI-encoded — spaces become %20, '+' becomes %2B
    expect(url).toContain(encodeURIComponent(filename));
    // And no raw spaces leak through
    expect(url).not.toMatch(/ /);
  });

  it("accepts a 40-char commit sha as rev and interpolates it into the URL", async () => {
    installFetchSpy({
      status: 200,
      headers: {
        "X-Repo-Commit": EXAMPLE_COMMIT,
        "X-Linked-Size": EXAMPLE_SIZE,
        "X-Linked-Etag": `"${EXAMPLE_ETAG}"`,
      },
    });
    await resolveFile("owner/repo", "m.gguf", EXAMPLE_COMMIT);
    expect(captured[0]!.url).toContain(`/resolve/${EXAMPLE_COMMIT}/`);
  });

  it("rejects invalid rev before making any network call (validateRev guard)", async () => {
    installFetchSpy({ status: 200 });
    await expect(
      resolveFile("owner/repo", "m.gguf", "../../../etc/passwd"),
    ).rejects.toThrow(/invalid revision/);
    // No HEAD call was issued
    expect(captured.length).toBe(0);
  });
});

describe("resolveFile — header parsing", () => {
  afterEach(uninstallFetchSpy);

  it("maps X-Repo-Commit → commitSha, X-Linked-Size → sizeBytes, X-Linked-Etag → blobSha256", async () => {
    installFetchSpy({
      status: 200,
      headers: {
        "X-Repo-Commit": EXAMPLE_COMMIT,
        "X-Linked-Size": EXAMPLE_SIZE,
        "X-Linked-Etag": `"${EXAMPLE_ETAG}"`,
      },
    });
    const got = await resolveFile("owner/repo", "m.gguf");
    expect(got.commitSha).toBe(EXAMPLE_COMMIT);
    expect(got.sizeBytes).toBe(12345);
    expect(got.blobSha256).toBe(EXAMPLE_ETAG);
  });

  it("falls back to Content-Length when X-Linked-Size is absent", async () => {
    installFetchSpy({
      status: 200,
      headers: {
        "X-Repo-Commit": EXAMPLE_COMMIT,
        "Content-Length": "999",
        "X-Linked-Etag": `"${EXAMPLE_ETAG}"`,
      },
    });
    const got = await resolveFile("owner/repo", "m.gguf");
    expect(got.sizeBytes).toBe(999);
  });

  it("falls back to ETag when X-Linked-Etag is absent, stripping surrounding quotes", async () => {
    installFetchSpy({
      status: 200,
      headers: {
        "X-Repo-Commit": EXAMPLE_COMMIT,
        "X-Linked-Size": EXAMPLE_SIZE,
        // No X-Linked-Etag; ETag is what's left.
        ETag: `"${EXAMPLE_ETAG}"`,
      },
    });
    const got = await resolveFile("owner/repo", "m.gguf");
    expect(got.blobSha256).toBe(EXAMPLE_ETAG);
  });

  it("throws a descriptive error when all three required headers are missing", async () => {
    installFetchSpy({ status: 200, headers: {} });
    await expect(resolveFile("owner/repo", "m.gguf")).rejects.toThrow(
      /HF resolve HEAD missing X-Repo-Commit/,
    );
  });
});

describe("resolveFile — upstream errors", () => {
  afterEach(uninstallFetchSpy);

  it("throws 'HF resolve HEAD failed: 404' when upstream returns 404", async () => {
    installFetchSpy({ status: 404 });
    await expect(resolveFile("owner/repo", "missing.gguf")).rejects.toThrow(
      /HF resolve HEAD failed: 404/,
    );
  });

  it("throws HFAuthError with kind 'gated' when upstream returns 403", async () => {
    installFetchSpy({ status: 403 });
    let caught: unknown = null;
    try {
      await resolveFile("owner/repo", "gated.gguf");
    } catch (err) {
      caught = err;
    }
    expect(caught).not.toBeNull();
    // HFAuthError carries a `tokenHint` discriminator; the text check is
    // looser than an instanceof check so we don't have to import the class
    // just for a type assertion (the shape is what routes consume).
    expect((caught as { name?: string }).name).toBe("HFAuthError");
    expect((caught as { tokenHint?: string }).tokenHint).toBe("gated");
  });

  it("throws HFAuthError with kind 'needs-token' when upstream returns 401", async () => {
    installFetchSpy({ status: 401 });
    let caught: unknown = null;
    try {
      await resolveFile("owner/repo", "auth.gguf");
    } catch (err) {
      caught = err;
    }
    expect(caught).not.toBeNull();
    expect((caught as { name?: string }).name).toBe("HFAuthError");
    expect((caught as { tokenHint?: string }).tokenHint).toBe("needs-token");
  });

  it("throws HFAuthError with kind 'ratelimit' when upstream returns 429", async () => {
    installFetchSpy({ status: 429 });
    let caught: unknown = null;
    try {
      await resolveFile("owner/repo", "rate.gguf");
    } catch (err) {
      caught = err;
    }
    expect(caught).not.toBeNull();
    expect((caught as { name?: string }).name).toBe("HFAuthError");
    expect((caught as { tokenHint?: string }).tokenHint).toBe("ratelimit");
  });
});
