/**
 * Phase A tests for GET /api/system/knowledge-map.
 *
 * Asserts:
 * 1. Response parses against the shared KnowledgeMapResponseSchema (egress drift canary).
 * 2. `tools.groups` contains a `core` entry with every CORE_TOOL_DEFINITIONS name.
 * 3. Every tool name emitted in any group is actually registered via registerTool()
 *    — catches new tool files that forgot to import into server/src/tools/index.ts,
 *    or tool-definition JSON rows without a corresponding implementation.
 * 4. The known-missing taxonomy (meta, sub-agent, discoverable) is present.
 */
import { describe, it, expect, beforeAll } from "bun:test";
import { Hono } from "hono";
import "../../tools/index.js"; // side-effect registerTool() calls
import { systemRoutes } from "../../routes/system/system.js";
import { getRegisteredToolNames } from "../../services/tools/toolExecutor.js";
import { CORE_TOOL_DEFINITIONS } from "../../config/toolDefinitions.js";
import { KnowledgeMapResponseSchema } from "@bonobo/shared-schemas";

const app = new Hono().route("/api", systemRoutes);

async function getKnowledgeMap() {
  const res = await app.request("/api/system/knowledge-map");
  const body = await res.json();
  return { status: res.status, body };
}

describe("GET /api/system/knowledge-map — Phase A (accuracy)", () => {
  let body: unknown;

  beforeAll(async () => {
    const r = await getKnowledgeMap();
    expect(r.status).toBe(200);
    body = r.body;
  });

  it("parses against KnowledgeMapResponseSchema", () => {
    const parsed = KnowledgeMapResponseSchema.safeParse(body);
    if (!parsed.success) {
      console.error(JSON.stringify(parsed.error.issues.slice(0, 5), null, 2));
    }
    expect(parsed.success).toBe(true);
  });

  it("tools.groups contains `core` with every CORE_TOOL_DEFINITIONS name", () => {
    const parsed = KnowledgeMapResponseSchema.parse(body);
    const core = parsed.tools.groups.find((g) => g.id === "core");
    expect(core).toBeDefined();
    expect(core!.alwaysOn).toBe(true);
    for (const t of CORE_TOOL_DEFINITIONS) {
      expect(core!.tools).toContain(t.name);
    }
  });

  it("every tool name in any group is actually registered", () => {
    const parsed = KnowledgeMapResponseSchema.parse(body);
    const registered = new Set(getRegisteredToolNames());
    const missing: Array<{ group: string; tool: string }> = [];
    for (const g of parsed.tools.groups) {
      for (const t of g.tools) {
        if (!registered.has(t)) missing.push({ group: g.id, tool: t });
      }
    }
    if (missing.length > 0) {
      console.error("Unregistered tools in knowledge-map groups:", missing);
    }
    expect(missing).toEqual([]);
  });

  it("includes meta, sub-agent, and discoverable groups", () => {
    const parsed = KnowledgeMapResponseSchema.parse(body);
    const ids = new Set(parsed.tools.groups.map((g) => g.id));
    expect(ids.has("meta")).toBe(true);
    expect(ids.has("sub-agent")).toBe(true);
    expect(ids.has("discoverable")).toBe(true);
  });

  it("tools.count equals registered.length", () => {
    const parsed = KnowledgeMapResponseSchema.parse(body);
    expect(parsed.tools.count).toBe(parsed.tools.registered.length);
  });
});
