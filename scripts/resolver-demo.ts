#!/usr/bin/env bun
/**
 * End-to-end demo of the Phase B capability resolver against fixture HTTP
 * backends. Boots an in-process Bun.serve, builds a host store + bindings,
 * resolves clients for vision/summarize/embed/research, and round-trips one
 * call per capability. Used as the Phase B exit criterion.
 *
 * Run: `bun run scripts/resolver-demo.ts`
 */

import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHostStore } from "../server/src/services/hosts/hostStore.js";
import { createBindingStore } from "../server/src/services/hosts/bindingStore.js";
import { createBindingHistory } from "../server/src/services/hosts/bindingHistory.js";
import { createResolver } from "../server/src/services/capabilities/resolver.js";
import { createBreaker } from "../server/src/services/capabilities/breaker.js";
import "../server/src/services/providers/index.js"; // registers ollama + openai-compat

const dir = mkdtempSync(join(tmpdir(), "resolver-demo-"));
const hostsPath = join(dir, "hosts.json");
const bindingsPath = join(dir, "bindings.json");
const historyPath = join(dir, "history.json");
const imgPath = join(dir, "img.png");
writeFileSync(imgPath, Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/api/tags") {
      return Response.json({ models: [{ name: "demo-model" }] });
    }
    if (url.pathname === "/v1/chat/completions") {
      return Response.json({
        choices: [{ message: { content: "demo says: hello" }, finish_reason: "stop" }],
      });
    }
    if (url.pathname === "/v1/embeddings") {
      return Response.json({ data: [{ embedding: [0.1, 0.2, 0.3, 0.4] }] });
    }
    return new Response("not found", { status: 404 });
  },
});

try {
  const hosts = createHostStore(hostsPath);
  const history = createBindingHistory(historyPath);
  const bindings = createBindingStore({ bindingsPath, history });
  hosts.upsert({
    id: "demo-host", label: "Demo", hostname: "localhost", createdAt: "1",
    services: [{ providerId: "ollama", port: server.port, enabled: true, auth: null }],
  });
  for (const cap of ["vision", "summarize", "embed", "research"] as const) {
    bindings.set(cap, { hostId: "demo-host", providerId: "ollama", model: "demo-model" });
  }

  const breaker = createBreaker();
  const resolver = createResolver({ hosts, bindings, breaker });

  const vision = resolver.getClient("vision");
  const visionResult = await vision.analyze({ imagePath: imgPath, prompt: "what is this?" });
  console.log("vision:", visionResult);

  const summarize = resolver.getClient("summarize");
  const summary = await summarize.summarize([{ role: "user", content: "very long text..." }]);
  console.log("summarize:", summary);

  const embed = resolver.getClient("embed");
  const embedding = await embed.embed("hello world");
  console.log(`embed: dim=${embedding.dim} vector[0]=${embedding.vector[0]}`);

  const research = resolver.getClient("research");
  const chat = await research.chat([{ role: "user", content: "hello" }]);
  console.log(`research: content="${chat.content}" finishReason=${chat.finishReason}`);

  console.log("\nresolver-demo OK");
} finally {
  server.stop();
  rmSync(dir, { recursive: true, force: true });
}
