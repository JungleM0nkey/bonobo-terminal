import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ollamaVisionClient } from "../../../../../services/providers/ollama/clients/vision.js";
import type { ServiceHandle } from "../../../../../services/providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let baseUrl: string;
let lastRequest: { path: string; body: unknown } | null = null;
let responseStatus = 200;
let responseContent = "a small red square";
let tmpDir: string;

beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        const body = await req.json();
        lastRequest = { path: url.pathname, body };
        if (responseStatus !== 200) {
          return new Response("upstream error", { status: responseStatus });
        }
        return Response.json({
          choices: [
            { message: { content: responseContent }, finish_reason: "stop" },
          ],
        });
      }
      return new Response("not found", { status: 404 });
    },
  });
  baseUrl = `http://localhost:${server.port}`;
  tmpDir = mkdtempSync(join(tmpdir(), "vision-test-"));
});

afterAll(() => {
  server.stop();
  rmSync(tmpDir, { recursive: true, force: true });
});

beforeEach(() => {
  lastRequest = null;
  responseStatus = 200;
  responseContent = "a small red square";
});

function handle(): ServiceHandle {
  return {
    hostId: "h",
    hostname: "localhost",
    port: server.port ?? 0,
    auth: null,
    baseUrl,
    getHeaders: () => ({}),
  };
}

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
  0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
  0x42, 0x60, 0x82,
]);

describe("ollama vision client", () => {
  it("reads, base64-encodes, posts multimodal message, returns content", async () => {
    const imgPath = join(tmpDir, "tiny.png");
    writeFileSync(imgPath, PNG_BYTES);

    const client = ollamaVisionClient(handle(), { model: "qwen2.5-vl:7b" });
    const result = await client.analyze({
      imagePath: imgPath,
      prompt: "What is this?",
      maxTokens: 256,
    });

    expect(result).toBe("a small red square");
    expect(lastRequest).not.toBeNull();
    expect(lastRequest!.path).toBe("/v1/chat/completions");
    const body = lastRequest!.body as {
      model: string;
      stream: boolean;
      max_tokens: number;
      messages: Array<{
        role: string;
        content: Array<
          | { type: "text"; text: string }
          | { type: "image_url"; image_url: { url: string } }
        >;
      }>;
    };
    expect(body.model).toBe("qwen2.5-vl:7b");
    expect(body.stream).toBe(false);
    expect(body.max_tokens).toBe(256);
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0]!.role).toBe("user");
    expect(body.messages[0]!.content).toHaveLength(2);
    const [textPart, imagePart] = body.messages[0]!.content as [
      { type: "text"; text: string },
      { type: "image_url"; image_url: { url: string } },
    ];
    expect(textPart).toEqual({ type: "text", text: "What is this?" });
    expect(imagePart.type).toBe("image_url");
    const expectedBase64 = PNG_BYTES.toString("base64");
    expect(imagePart.image_url.url).toBe(`data:image/png;base64,${expectedBase64}`);
  });

  it("returns null on non-2xx response", async () => {
    const imgPath = join(tmpDir, "fail.png");
    writeFileSync(imgPath, PNG_BYTES);
    responseStatus = 502;

    const client = ollamaVisionClient(handle(), { model: "qwen2.5-vl:7b" });
    const result = await client.analyze({
      imagePath: imgPath,
      prompt: "What is this?",
    });

    expect(result).toBeNull();
  });

  it("returns null when image file is missing", async () => {
    const client = ollamaVisionClient(handle(), { model: "qwen2.5-vl:7b" });
    const result = await client.analyze({
      imagePath: join(tmpDir, "does-not-exist.png"),
      prompt: "What is this?",
    });

    expect(result).toBeNull();
    expect(lastRequest).toBeNull();
  });
});
