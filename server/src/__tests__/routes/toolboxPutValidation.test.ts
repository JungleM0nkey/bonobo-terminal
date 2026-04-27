import { describe, it, expect } from "bun:test";
import { Hono } from "hono";
import { toolboxRoutes } from "../../routes/tools/toolbox.js";

const app = new Hono().route("/api", toolboxRoutes);

describe("PUT /api/toolbox/builtin-tools — AC-B12 orphan stripping", () => {
  it("unknown tool name is stripped; HTTP 200 returned", async () => {
    const putRes = await app.request("/api/toolbox/builtin-tools", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ builtinTools: ["web_crawl", "old_renamed_tool"] }),
    });
    expect(putRes.status).toBe(200);

    const getRes = await app.request("/api/toolbox/builtin-tools");
    const body = (await getRes.json()) as { builtinTools: string[] };
    expect(body.builtinTools).toEqual(["web_crawl"]);
    expect(body.builtinTools).not.toContain("old_renamed_tool");

    // Restore
    await app.request("/api/toolbox/builtin-tools", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ builtinTools: [] }),
    });
  });
});
