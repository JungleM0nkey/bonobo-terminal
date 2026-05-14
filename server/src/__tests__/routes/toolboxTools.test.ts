import { describe, it, expect } from "bun:test";
import { Hono } from "hono";
import { toolboxRoutes } from "../../routes/tools/toolbox.js";
import type { ToolCatalogResponse } from "../../types/toolDisplay.js";

const app = new Hono().route("/api", toolboxRoutes);

async function getCatalog(): Promise<{ status: number; body: ToolCatalogResponse; raw: string }> {
  const res = await app.request("/api/toolbox/tools");
  const raw = await res.text();
  return { status: res.status, body: JSON.parse(raw) as ToolCatalogResponse, raw };
}

describe("GET /api/toolbox/tools — AC-B2 / AC-B3 / AC-B4 / AC-B5 / AC-B10", () => {
  it("AC-B2: returns HTTP 200 with tools.length === 60", async () => {
    // 57 → 59 by 2026-05-11 (write_files + update_progress); → 60 by 2026-05-13 (resolve_model_query).
    const { status, body } = await getCatalog();
    expect(status).toBe(200);
    expect(body.tools.length).toBe(60);
  });

  it("AC-B3: every tool has required fields non-empty", async () => {
    const { body } = await getCatalog();
    for (const t of body.tools) {
      expect(t.name).toBeTruthy();
      expect(t.description).toBeTruthy();
      expect(["read", "write", "execute", "destructive"]).toContain(t.riskTier);
      expect(t.category).toBeTruthy();
      expect(t.categoryLabel).toBeTruthy();
      expect(t.inputSchema).toBeDefined();
      expect(t.estimatedTokens).toBeGreaterThan(0);
      expect(typeof t.enabled).toBe("boolean");
      expect(typeof t.toggleable).toBe("boolean");
    }
  });

  it("AC-B4: exec_command has category=shell, availability=always, toggleable=false", async () => {
    const { body } = await getCatalog();
    const t = body.tools.find((x) => x.name === "exec_command");
    expect(t).toBeDefined();
    expect(t!.category).toBe("shell");
    expect(t!.availability).toBe("always");
    expect(t!.toggleable).toBe(false);
  });

  it("AC-B5: generate_video is discoverable, analyze_image is conditional", async () => {
    const { body } = await getCatalog();
    const v = body.tools.find((x) => x.name === "generate_video");
    const a = body.tools.find((x) => x.name === "analyze_image");
    expect(v).toBeDefined();
    expect(a).toBeDefined();
    expect(v!.availability).toBe("discoverable");
    expect(a!.availability).toBe("conditional");
  });

  it("AC-B10: response body uncompressed ≤ 100 KB", async () => {
    const { raw } = await getCatalog();
    expect(Buffer.byteLength(raw, "utf-8")).toBeLessThanOrEqual(100_000);
  });
});

describe("toolbox round-trip — AC-B13", () => {
  it("AC-B13: PUT then GET /api/toolbox/builtin-tools preserves the array", async () => {
    try {
      const putRes = await app.request("/api/toolbox/builtin-tools", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ builtinTools: ["web_crawl"] }),
      });
      expect(putRes.status).toBe(200);

      const getRes = await app.request("/api/toolbox/builtin-tools");
      const body = (await getRes.json()) as { builtinTools: string[] };
      expect(body.builtinTools).toEqual(["web_crawl"]);
    } finally {
      await app.request("/api/toolbox/builtin-tools", {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ builtinTools: [] }),
      });
    }
  });
});
