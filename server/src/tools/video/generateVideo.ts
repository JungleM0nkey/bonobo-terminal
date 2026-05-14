import { existsSync, statSync, readFileSync, writeFileSync, mkdirSync, createWriteStream, unlinkSync, renameSync } from "fs";
import { resolve, extname } from "path";
import { registerTool } from "../../services/tools/toolExecutor.js";
import { ltxService } from "../../services/ltx/index.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { DOWNLOADS_DIR } from "../../config/paths.js";
import { validatePath } from "../pathGuard.js";
import { resolveResolution, resolveDuration, buildWorkflow, NODE_STAGES } from "./comfyuiWorkflow.js";
import { buildFramePackWorkflow, FRAMEPACK_NODE_STAGES } from "./framepackWorkflow.js";
import { getActiveVideoModel } from "../../config/videoModels.js";
import { str } from "../../utils/toolArgs.js";
import { monitorComfyUIProgress } from "./comfyuiProgress.js";

const log = createLogger("generate-video");

if (!existsSync(DOWNLOADS_DIR)) mkdirSync(DOWNLOADS_DIR, { recursive: true });

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const VALID_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

registerTool("generate_video", async (args, context) => {
  const signal = context.signal;

  // Resolve image path — prefer uploaded image from context, then explicit path
  let imagePath = str(args, "image_path");
  let isTrustedPath = false;
  if ((!imagePath || imagePath === "uploaded" || imagePath === "attached") && context.uploadedImagePath) {
    imagePath = context.uploadedImagePath;
    isTrustedPath = true; // uploaded via our own /chat/upload — skip sandboxing
  }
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
    isTrustedPath = true;
    log.info(`Decoded base64 image to ${tempPath}`);
  }

  // Validate path sandboxing (skip for images from our upload system or base64 decode)
  if (!isTrustedPath) {
    const pathError = validatePath(context.cwd, imagePath);
    if (pathError) return pathError;
  }

  // Validate image
  if (!existsSync(imagePath)) return `Error: File not found: ${imagePath}`;

  const ext = extname(imagePath).toLowerCase();
  if (!VALID_EXTENSIONS.has(ext)) {
    return `Error: Unsupported image format '${ext}'. Use png, jpg, or webp`;
  }

  const imgStat = statSync(imagePath);
  if (imgStat.size > MAX_IMAGE_SIZE) {
    return `Error: Image exceeds 10MB limit (${(imgStat.size / 1024 / 1024).toFixed(1)}MB)`;
  }

  const prompt = str(args, "prompt");
  if (!prompt) return "Error: prompt is required";

  const videoModel = getActiveVideoModel();
  log.info(`Using video model: ${videoModel.label} (${videoModel.id})`);

  // Resolve parameters
  const resolutionInput = str(args, "resolution", "hd");
  const [width, height] = resolveResolution(resolutionInput);
  const durationInput = str(args, "duration", "medium");
  const durationSec = Math.min(resolveDuration(durationInput, videoModel.maxDuration), videoModel.maxDuration);
  const seed = typeof args.seed === "number" ? args.seed : Math.floor(Math.random() * 2 ** 32);

  // Ensure ComfyUI is running — pass progress callback to keep SSE stream alive
  // during the multi-step startup (container stop, VRAM check, health polling)
  // which can take 90-150s total
  context.onProgress?.(`Starting ComfyUI service (${videoModel.label})...`);
  try {
    await ltxService.ensureRunning(signal, (status) => {
      context.onProgress?.(`${videoModel.label}: ${status}`);
    });
  } catch (err) {
    return `Error: ${getErrorMessage(err)}`;
  }

  const baseUrl = ltxService.baseUrl;
  if (!baseUrl) {
    return "Error: video-gen capability is unbound. Bind a host that runs ComfyUI in Settings → Capabilities, or set COMFYUI_URL.";
  }

  // Upload image to ComfyUI
  context.onProgress?.("Uploading image...");
  const imageBuffer = readFileSync(imagePath);
  const imageFilename = `input_${Date.now()}${ext}`;
  const mimeType = ext === ".jpg" || ext === ".jpeg" ? "image/jpeg" : `image/${ext.slice(1)}`;
  const blob = new Blob([imageBuffer], { type: mimeType });
  const formData = new FormData();
  formData.append("image", blob, imageFilename);
  formData.append("overwrite", "true");

  try {
    const uploadResp = await fetch(`${baseUrl}/upload/image`, {
      method: "POST",
      body: formData,
    });
    if (!uploadResp.ok) {
      const detail = await uploadResp.text();
      return `Error: Image upload failed (${uploadResp.status}): ${detail}`;
    }
  } catch (err) {
    return `Error: Image upload failed: ${getErrorMessage(err)}`;
  }

  // Build workflow based on selected model
  context.onProgress?.(`Starting generation (${videoModel.label})...`);
  let workflow: Record<string, unknown>;
  let nodeStages: Record<string, string>;

  if (videoModel.id === "framepack") {
    workflow = buildFramePackWorkflow({
      imageFilename,
      prompt,
      width,
      height,
      durationSec,
      seed,
    });
    nodeStages = FRAMEPACK_NODE_STAGES;
  } else {
    // LTX-2.3
    const fps = videoModel.fps;
    const rawFrames = Math.round(durationSec * fps);
    // LTX requires frame count as (N*8 + 1)
    const numFrames = Math.round((rawFrames - 1) / 8) * 8 + 1;
    workflow = buildWorkflow({
      imageFilename,
      prompt,
      width,
      height,
      numFrames,
      seed,
    });
    nodeStages = NODE_STAGES;
  }

  const clientId = crypto.randomUUID();
  let promptId: string;

  try {
    const promptResp = await fetch(`${baseUrl}/prompt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    });
    if (!promptResp.ok) {
      const detail = await promptResp.text();
      return `Error: ComfyUI prompt submission failed (${promptResp.status}): ${detail}`;
    }
    const promptData = await promptResp.json() as { prompt_id: string };
    promptId = promptData.prompt_id;
    log.info(`ComfyUI prompt submitted: ${promptId} (${videoModel.label})`);
  } catch (err) {
    return `Error: ComfyUI prompt submission failed: ${getErrorMessage(err)}`;
  }

  // Monitor progress via WebSocket + polling, download result on completion
  const startTime = Date.now();

  try {
    const { outputFilename } = await monitorComfyUIProgress(
      baseUrl,
      clientId,
      promptId,
      (stage) => context.onProgress?.(stage),
      signal,
      undefined,
      nodeStages,
    );

    // Download the video
    const elapsed = Math.round((Date.now() - startTime) / 1000);
    context.onProgress?.(`Downloading video... (${elapsed}s)`);
    const outputUrl = `${baseUrl}/view?filename=${encodeURIComponent(outputFilename)}&type=output`;

    const tempPath = resolve(DOWNLOADS_DIR, `${outputFilename}.partial`);
    const destPath = resolve(DOWNLOADS_DIR, outputFilename);

    try {
      const dlResp = await fetch(outputUrl, { signal });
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
        return `Error: Download incomplete (${bytesWritten}/${contentLength} bytes)`;
      }

      renameSync(tempPath, destPath);
    } catch (err) {
      try { unlinkSync(tempPath); } catch { /* expected: temp file may not exist */ }
      return `Error: Download failed: ${getErrorMessage(err)}`;
    }

    ltxService.scheduleShutdown();

    const genTime = Math.round((Date.now() - startTime) / 1000);
    const fileStat = statSync(destPath);
    const sizeMb = (fileStat.size / 1024 / 1024).toFixed(1);

    return [
      `Video generated successfully (${videoModel.label}).`,
      `Path: ${destPath}`,
      `Duration: ${durationSec}s | Resolution: ${width}x${height}`,
      `Size: ${sizeMb} MB | Generation time: ${genTime}s | Seed: ${seed}`,
      `Use seed ${seed} to reproduce this result.`,
    ].join("\n");
  } catch (err) {
    return `Error: ${getErrorMessage(err)}`;
  }
});
