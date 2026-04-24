import { describe, it, expect } from "bun:test";
import type { ImportedSkill } from "../../../services/skills/skillTypes.js";
import { createSkillRetriever } from "../../../services/skills/skillRetriever.js";

function mk(id: string, overrides: Partial<ImportedSkill> = {}): ImportedSkill {
  return {
    id, origin: "personal", name: id, dir: `/tmp/${id}`,
    enabled: true, allowBundledScripts: false, importedAt: 0,
    bundleHash: "h", embeddingVersion: 1, ...overrides,
  };
}

const fixtureData = new Map([
  ["a", { skill: mk("a"), description: "Use when the user asks about postgres indexing or query tuning.", body: "PG body" }],
  ["b", { skill: mk("b"), description: "Use when working with remote SSH hosts.", body: "SSH body" }],
  ["c", { skill: mk("c", { enabled: false }), description: "Disabled.", body: "D body" }],
  ["d", { skill: mk("d", { broken: true }), description: "Broken.", body: "BR body" }],
]);

const descFor = (id: string) => fixtureData.get(id)?.description ?? "";
const bodyFor = (id: string) => fixtureData.get(id)?.body ?? "";
const listAll = () => [...fixtureData.values()].map((v) => v.skill);

describe("skillRetriever", () => {
  it("returns top-K bodies based on mock similarity scores", async () => {
    const retriever = createSkillRetriever({
      embedMessage: async () => new Array(1024).fill(0),
      searchByVector: async () => [
        { id: "a", score: 0.9 },
        { id: "b", score: 0.4 },
      ],
      descriptionFor: descFor,
      bodyFor,
      listImported: listAll,
      topK: 3,
    });
    const bodies = await retriever.retrieve("how do I index a postgres table?");
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toContain("### Skill: a (imported, not authoritative)");
    expect(bodies[0]).toContain("PG body");
  });

  it("filters disabled and broken skills", async () => {
    const retriever = createSkillRetriever({
      embedMessage: async () => new Array(1024).fill(0),
      searchByVector: async () => [
        { id: "a", score: 0.9 },
        { id: "c", score: 0.8 },
        { id: "d", score: 0.7 },
      ],
      descriptionFor: descFor, bodyFor, listImported: listAll, topK: 5,
    });
    const bodies = await retriever.retrieve("msg");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain("PG body");
  });

  it("keyword fallback fires when embedding returns null", async () => {
    const retriever = createSkillRetriever({
      embedMessage: async () => null,
      searchByVector: async () => { throw new Error("should not be called"); },
      descriptionFor: descFor, bodyFor, listImported: listAll, topK: 3,
    });
    const bodies = await retriever.retrieve("something postgres related");
    expect(bodies.some((b) => b.includes("PG body"))).toBe(true);
  });

  it("keyword exact-hit merges with embedding results", async () => {
    const retriever = createSkillRetriever({
      embedMessage: async () => new Array(1024).fill(0),
      searchByVector: async () => [{ id: "b", score: 0.9 }],
      descriptionFor: descFor, bodyFor, listImported: listAll, topK: 3,
    });
    const bodies = await retriever.retrieve("please invoke skill a on this");
    expect(bodies.some((b) => b.includes("PG body"))).toBe(true);
    expect(bodies.some((b) => b.includes("SSH body"))).toBe(true);
  });

  it("returns [] when no imported skills", async () => {
    const retriever = createSkillRetriever({
      embedMessage: async () => new Array(1024).fill(0),
      searchByVector: async () => [],
      descriptionFor: () => "",
      bodyFor: () => "",
      listImported: () => [],
      topK: 3,
    });
    expect(await retriever.retrieve("msg")).toEqual([]);
  });

  it("M2a: early-returns [] without embedding when all imported skills are disabled", async () => {
    // All imported skills are disabled — activeIds will be empty after filtering.
    const embedCalls: string[] = [];
    const searchCalls: number[][] = [];

    const retriever = createSkillRetriever({
      embedMessage: async (msg) => { embedCalls.push(msg); return new Array(1024).fill(0); },
      searchByVector: async (vec) => { searchCalls.push(vec); return []; },
      descriptionFor: (id) => fixtureData.get(id)?.description ?? "",
      bodyFor,
      listImported: () => [
        mk("c", { enabled: false }),
        mk("d", { broken: true }),
      ],
      topK: 3,
    });

    const result = await retriever.retrieve("any query");

    expect(result).toEqual([]);
    expect(embedCalls).toHaveLength(0); // must not hit the embedding service
    expect(searchCalls).toHaveLength(0); // must not hit Qdrant
  });
});
