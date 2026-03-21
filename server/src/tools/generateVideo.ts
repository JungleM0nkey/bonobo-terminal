import { existsSync, statSync, readFileSync, writeFileSync, mkdirSync, createWriteStream, unlinkSync, renameSync } from "fs";
import { resolve, extname } from "path";
import { registerTool } from "../services/toolExecutor.js";
import { ltxService } from "../services/ltxService.js";
import { llamaManager } from "../services/llamaManager.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("generate-video");

const LTX_AUTH_TOKEN = process.env.LTX_AUTH_TOKEN ?? "";
const DOWNLOADS_DIR = process.env.DOWNLOAD_DIR ?? resolve(process.env.HOME ?? "/tmp", "Downloads");
if (!existsSync(DOWNLOADS_DIR)) mkdirSync(DOWNLOADS_DIR, { recursive: true });

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const VALID_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const GENERATION_TIMEOUT_MS = 300_000;
const POLL_INTERVAL_MS = 3000;

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${LTX_AUTH_TOKEN}` };
}

registerTool("generate_video", async (args, context) => {
  if (!LTX_AUTH_TOKEN) {
    return "Error: LTX_AUTH_TOKEN environment variable is not set";
  }

  const signal = context.signal;

  // Resolve image path -- handle base64 data URIs
  let imagePath = String(args.image_path ?? "");
  if (!imagePath) return "Error: image_path is required";

  if (imagePath.startsWith("data:image/")) {
    const match = imagePath.match(/^data:image\/(png|jpeg|webp);base64,(.+)$/);
    if (!match) return "Error: Invalid image data URI";
    const [, format, b64data] = match;
    const imgExt = format === "jpeg" ? ".jpg" : `.${format}`;
    const tempName = `input_${Date.now()}${imgExt}`;
    const tempPath = resolve(DOWNLOADS_DIR, tempName);
    writeFileSync(tempPath, Buffer.from(b64data, "base64"));
    imagePath = tempPath;
    log.info(`Decoded base64 image to ${tempPath}`);
  }

  // Validate image
  if (!existsSync(imagePath)) return `Error: File not found: ${imagePath}`;

  const ext = extname(imagePath).toLowerCase();
  if (!VALID_EXTENSIONS.has(ext)) {
    return `Error: Unsupported image format '${ext}'. Use png, jpg, or webp`;
  }

  const stat = statSync(imagePath);
  if (stat.size > MAX_IMAGE_SIZE) {
    return `Error: Image exceeds 10MB limit (${(stat.size / 1024 / 1024).toFixed(1)}MB)`;
  }

  const prompt = String(args.prompt ?? "");
  if (!prompt) return "Error: prompt is required";

  // Ensure container is running
  context.onProgress?.("Starting video service...");
  try {
    await ltxService.ensureRunning(signal);
  } catch (err) {
    return `Error: ${(err as Error).message}`;
  }

  const baseUrl = ltxService.baseUrl;

  // Upload image
  context.onProgress?.("Uploading image...");
  const imageBuffer = readFileSync(imagePath);
  const mimeType = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : `image/${ext.slice(1)}`;
  const blob = new Blob([imageBuffer], { type: mimeType });
  const formData = new FormData();
  formData.append("file", blob, `input${ext}`);

  let remotePath: string;
  try {
    const uploadResp = await fetch(`${baseUrl}/upload`, {
      method: "POST",
      headers: authHeaders(),
      body: formData,
    });
    if (!uploadResp.ok) {
      const detail = await uploadResp.text();
      return `Error: Image upload failed (${uploadResp.status}): ${detail}`;
    }
    const uploadData = await uploadResp.json() as { path: string };
    remotePath = uploadData.path;
  } catch (err) {
    return `Error: Image upload failed: ${(err as Error).message}`;
  }

  // Submit generation job
  context.onProgress?.("Starting generation...");
  const generateBody: Record<string, unknown> = {
    image_path: remotePath,
    prompt,
    resolution: args.resolution ?? "hd",
    duration: args.duration ?? "medium",
    fps: 24,
    seed: args.seed ?? null,
    audio: args.audio ?? true,
  };

  let jobId: string;
  try {
    const genResp = await fetch(`${baseUrl}/generate`, {
      method: "POST",
      headers: { ...authHeaders(), "Content-Type": "application/json" },
      body: JSON.stringify(generateBody),
    });
    if (genResp.status === 429) {
      return "Error: Video generation already in progress, try again shortly";
    }
    if (!genResp.ok) {
      const detail = await genResp.text();
      return `Error: Generation request failed (${genResp.status}): ${detail}`;
    }
    const genData = await genResp.json() as { job_id: string };
    jobId = genData.job_id;
  } catch (err) {
    return `Error: Generation request failed: ${(err as Error).message}`;
  }

  // Poll for completion
  const deadline = Date.now() + GENERATION_TIMEOUT_MS;
  let lastProgress = 0;

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      fetch(`${baseUrl}/jobs/${jobId}`, { method: "DELETE", headers: authHeaders() }).catch(() => {});
      ltxService.scheduleShutdown();
      return "Error: Video generation was cancelled";
    }

    llamaManager.markChunkReceived();

    try {
      const statusResp = await fetch(`${baseUrl}/status/${jobId}`, {
        headers: authHeaders(),
      });
      if (!statusResp.ok) break;

      const status = await statusResp.json() as {
        status: string;
        progress?: number;
        error?: string;
        output_path?: string;
        seed?: number;
        resolution?: string;
        duration_seconds?: number;
        generation_time_seconds?: number;
        output_size_bytes?: number;
      };

      if (status.status === "completed") {
        const outputFilename = status.output_path?.split("/").pop() ?? `${jobId}.mp4`;
        const outputUrl = `${baseUrl}/outputs/${outputFilename}`;

        context.onProgress?.("Downloading video...");

        const tempPath = resolve(DOWNLOADS_DIR, `${outputFilename}.partial`);
        const destPath = resolve(DOWNLOADS_DIR, outputFilename);

        try {
          const dlResp = await fetch(outputUrl, { headers: authHeaders(), signal });
          if (!dlResp.ok) throw new Error(`HTTP ${dlResp.status}`);

          const contentLength = Number(dlResp.headers.get("content-length") || 0);
          const writer = createWriteStream(tempPath);
          let bytesWritten = 0;

          for await (const chunk of dlResp.body as AsyncIterable<Uint8Array>) {
            writer.write(chunk);
            bytesWritten += chunk.length;
          }
          writer.end();
          await new Promise<void>((res, rej) => {
            writer.on("finish", res);
            writer.on("error", rej);
          });

          if (contentLength > 0 && bytesWritten !== contentLength) {
            unlinkSync(tempPath);
            return `Error: Download incomplete (${bytesWritten}/${contentLength} bytes). Remote URL: ${outputUrl}`;
          }

          renameSync(tempPath, destPath);
        } catch (err) {
          try { unlinkSync(tempPath); } catch {}
          return `Error: Download failed: ${(err as Error).message}. Remote URL: ${outputUrl}`;
        }

        ltxService.scheduleShutdown();

        const sizeMb = ((status.output_size_bytes ?? 0) / 1024 / 1024).toFixed(1);
        const genTime = Math.round(status.generation_time_seconds ?? 0);

        return [
          "Video generated successfully.",
          `Path: ${destPath}`,
          `Duration: ${status.duration_seconds ?? "?"}s | Resolution: ${status.resolution ?? "?"} | Audio: ${generateBody.audio ? "yes" : "no"}`,
          `Size: ${sizeMb} MB | Generation time: ${genTime}s | Seed: ${status.seed ?? "random"}`,
          status.seed != null ? `Use seed ${status.seed} to reproduce this result.` : "",
        ].filter(Boolean).join("\n");
      }

      if (status.status === "failed") {
        ltxService.scheduleShutdown();
        return `Error: Video generation failed: ${status.error ?? "unknown error"}`;
      }

      if (status.progress != null && status.progress !== lastProgress) {
        lastProgress = status.progress;
        context.onProgress?.(`Generating video... ${Math.round(status.progress * 100)}%`);
      }
    } catch (err) {
      log.warn(`Status poll error: ${(err as Error).message}`);
    }

    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  ltxService.scheduleShutdown();
  fetch(`${baseUrl}/jobs/${jobId}`, { method: "DELETE", headers: authHeaders() }).catch(() => {});
  return "Error: Video generation timed out after 5 minutes";
});
