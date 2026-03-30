import { existsSync, statSync, readFileSync, writeFileSync, mkdirSync, createWriteStream, unlinkSync, renameSync } from "fs";
import { resolve, extname } from "path";
import { registerTool } from "../services/toolExecutor.js";
import { ltxService } from "../services/ltxService.js";
import { llamaManager } from "../services/llamaManager.js";
import { getErrorMessage } from "../utils/errorMessage.js";
import { createLogger } from "../utils/logger.js";
import { DOWNLOADS_DIR } from "../config/paths.js";
import { validatePath } from "./pathGuard.js";

const log = createLogger("generate-video");

if (!existsSync(DOWNLOADS_DIR)) mkdirSync(DOWNLOADS_DIR, { recursive: true });

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const VALID_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const GENERATION_TIMEOUT_MS = 600_000;
const POLL_INTERVAL_MS = 3000;

// ---------------------------------------------------------------------------
// Node ID → human-readable stage name (matches buildWorkflow node numbering)
// ---------------------------------------------------------------------------

const NODE_STAGES: Record<string, string> = {
  "1": "Loading image",
  "2": "Loading model (GGUF)",
  "3": "Loading text encoder",
  "4": "Loading VAE",
  "5": "Encoding prompt",
  "6": "Encoding negative prompt",
  "7": "Preparing image-to-video",
  "8": "Conditioning",
  "9": "Building schedule",
  "10": "Generating noise",
  "11": "Building guider",
  "12": "Configuring sampler",
  "13": "Sampling",
  "14": "Decoding video (VAE)",
  "15": "Assembling frames",
  "16": "Saving video",
};

// ---------------------------------------------------------------------------
// Resolution & duration presets
// ---------------------------------------------------------------------------

const RESOLUTION_PRESETS: Record<string, [number, number]> = {
  sd: [512, 288],
  "sd-portrait": [288, 512],
  hd: [960, 544],
  "hd-portrait": [544, 960],
  fullhd: [1280, 720],
  square: [544, 544],
};

const DURATION_PRESETS: Record<string, number> = {
  short: 3,
  medium: 5,
  long: 8,
};

function resolveResolution(input: string): [number, number] {
  const preset = RESOLUTION_PRESETS[input];
  if (preset) return preset;
  // Try WxH format
  const match = input.match(/^(\d+)x(\d+)$/);
  if (match) return [parseInt(match[1], 10), parseInt(match[2], 10)];
  return RESOLUTION_PRESETS.hd; // fallback
}

function resolveDuration(input: string): number {
  const preset = DURATION_PRESETS[input];
  if (preset) return preset;
  const num = parseFloat(input);
  return isNaN(num) ? 5 : Math.max(1, Math.min(10, num));
}

// ---------------------------------------------------------------------------
// ComfyUI workflow builder
// ---------------------------------------------------------------------------

/**
 * Build a ComfyUI API-format workflow for LTX-2.3 distilled image-to-video.
 *
 * Pipeline: LoadImage → UnetLoaderGGUF + LTXAVTextEncoderLoader + VAELoader
 *   → CLIPTextEncode → LTXVImgToVideo → LTXVConditioning → LTXVScheduler
 *   → SamplerCustomAdvanced → VAEDecodeTiled → CreateVideo → SaveVideo
 *
 * Model files (on melmbox /mnt/fast/comfyui/models/):
 *   unet/ltx-2.3-22b-distilled-UD-Q2_K.gguf
 *   text_encoders/gemma_3_12B_it_fp4_mixed.safetensors
 *   text_encoders/ltx-2.3-22b-distilled_embeddings_connectors.safetensors (also in checkpoints/)
 *   vae/LTX23_video_vae_bf16.safetensors
 */
function buildWorkflow(opts: {
  imageFilename: string;
  prompt: string;
  width: number;
  height: number;
  numFrames: number;
  seed: number;
  audio: boolean;
}): Record<string, unknown> {
  return {
    "1": { class_type: "LoadImage", inputs: { image: opts.imageFilename } },
    "2": { class_type: "UnetLoaderGGUF", inputs: { unet_name: "ltx-2.3-22b-distilled-UD-Q2_K.gguf" } },
    "3": {
      class_type: "LTXAVTextEncoderLoader",
      inputs: {
        text_encoder: "gemma_3_12B_it_fp4_mixed.safetensors",
        ckpt_name: "ltx-2.3-22b-distilled_embeddings_connectors.safetensors",
        device: "cpu",
      },
    },
    "4": { class_type: "VAELoader", inputs: { vae_name: "LTX23_video_vae_bf16.safetensors" } },
    "5": { class_type: "CLIPTextEncode", inputs: { text: opts.prompt, clip: ["3", 0] } },
    "6": { class_type: "CLIPTextEncode", inputs: { text: "", clip: ["3", 0] } },
    "7": {
      class_type: "LTXVImgToVideo",
      inputs: {
        positive: ["5", 0], negative: ["6", 0], vae: ["4", 0], image: ["1", 0],
        width: opts.width, height: opts.height, length: opts.numFrames,
        batch_size: 1, strength: 1.0,
      },
    },
    "8": { class_type: "LTXVConditioning", inputs: { positive: ["7", 0], negative: ["7", 1], frame_rate: 24.0 } },
    "9": {
      class_type: "LTXVScheduler",
      inputs: { steps: 8, max_shift: 2.05, base_shift: 0.95, stretch: true, terminal: 0.1, latent: ["7", 2] },
    },
    "10": { class_type: "RandomNoise", inputs: { noise_seed: opts.seed } },
    "11": { class_type: "BasicGuider", inputs: { model: ["2", 0], conditioning: ["8", 0] } },
    "12": { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } },
    "13": {
      class_type: "SamplerCustomAdvanced",
      inputs: { noise: ["10", 0], guider: ["11", 0], sampler: ["12", 0], sigmas: ["9", 0], latent_image: ["7", 2] },
    },
    "14": {
      class_type: "VAEDecodeTiled",
      inputs: { samples: ["13", 0], vae: ["4", 0], tile_size: 512, overlap: 64, temporal_size: 512, temporal_overlap: 64 },
    },
    "15": { class_type: "CreateVideo", inputs: { images: ["14", 0], fps: 24.0 } },
    "16": {
      class_type: "SaveVideo",
      inputs: { video: ["15", 0], filename_prefix: "ltx_video", format: "auto", codec: "auto" },
    },
  };
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

registerTool("generate_video", async (args, context) => {
  const signal = context.signal;

  // Resolve image path — prefer uploaded image from context, then explicit path
  let imagePath = String(args.image_path ?? "");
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

  const prompt = String(args.prompt ?? "");
  if (!prompt) return "Error: prompt is required";

  // Resolve parameters
  const resolutionInput = String(args.resolution ?? "hd");
  const [width, height] = resolveResolution(resolutionInput);
  const durationInput = String(args.duration ?? "medium");
  const durationSec = resolveDuration(durationInput);
  const fps = 24;
  // LTX requires frame count as (N*8 + 1): 9, 17, 25, 33, 41, 49, ...
  const rawFrames = Math.round(durationSec * fps);
  const numFrames = Math.round((rawFrames - 1) / 8) * 8 + 1;
  const seed = typeof args.seed === "number" ? args.seed : Math.floor(Math.random() * 2 ** 32);

  // Ensure container is running
  context.onProgress?.("Starting ComfyUI service...");
  try {
    await ltxService.ensureRunning(signal);
  } catch (err) {
    return `Error: ${getErrorMessage(err)}`;
  }

  const baseUrl = ltxService.baseUrl;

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

  // Build and submit ComfyUI workflow
  context.onProgress?.("Starting generation...");
  const workflow = buildWorkflow({
    imageFilename,
    prompt,
    width,
    height,
    numFrames,
    seed,
    audio: args.audio !== false,
  });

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
    log.info(`ComfyUI prompt submitted: ${promptId}`);
  } catch (err) {
    return `Error: ComfyUI prompt submission failed: ${getErrorMessage(err)}`;
  }

  // Connect ComfyUI WebSocket for real-time per-node progress
  const wsUrl = baseUrl.replace(/^http/, "ws") + `/ws?clientId=${clientId}`;
  let currentStage = "Queued";
  let samplingStep = "";
  let wsError: string | null = null;

  const ws = new WebSocket(wsUrl);

  ws.addEventListener("message", (event) => {
    try {
      const msg = JSON.parse(String(event.data)) as {
        type: string;
        data: Record<string, unknown>;
      };

      if (msg.type === "executing") {
        const nodeId = msg.data.node as string | null;
        if (nodeId !== null) {
          currentStage = NODE_STAGES[nodeId] ?? `Node ${nodeId}`;
          samplingStep = "";
        }
      } else if (msg.type === "progress") {
        const value = msg.data.value as number;
        const max = msg.data.max as number;
        samplingStep = ` (step ${value}/${max})`;
      } else if (msg.type === "execution_error") {
        const errMsg = msg.data.exception_message as string | undefined;
        wsError = errMsg ?? "Workflow execution failed";
      }
    } catch {
      // Ignore unparseable messages
    }
  });

  ws.addEventListener("error", () => {
    log.warn("ComfyUI WebSocket error — falling back to poll-only progress");
  });

  // Poll /history for completion + report WebSocket-driven progress
  const deadline = Date.now() + GENERATION_TIMEOUT_MS;
  const startTime = Date.now();

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      ws.close();
      fetch(`${baseUrl}/interrupt`, { method: "POST" }).catch(() => {});
      ltxService.scheduleShutdown();
      return "Error: Video generation was cancelled";
    }

    if (wsError) {
      ws.close();
      ltxService.scheduleShutdown();
      return `Error: ${wsError}`;
    }

    llamaManager.markChunkReceived();

    // Report progress from WebSocket state
    const elapsed = Math.round((Date.now() - startTime) / 1000);
    context.onProgress?.(`${currentStage}${samplingStep} (${elapsed}s)`);

    // Poll history for output files (WebSocket doesn't provide filenames)
    try {
      const histResp = await fetch(`${baseUrl}/history/${promptId}`, {
        signal: AbortSignal.timeout(10_000),
      });
      if (histResp.ok) {
        const histData = await histResp.json() as Record<string, {
          outputs?: Record<string, {
            images?: Array<{ filename: string; subfolder: string; type: string }>;
            videos?: Array<{ filename: string; subfolder: string; type: string }>;
          }>;
          status?: { completed?: boolean; status_str?: string };
        }>;

        const entry = histData[promptId];
        if (entry) {
          const statusStr = entry.status?.status_str;
          if (statusStr === "error") {
            ws.close();
            ltxService.scheduleShutdown();
            return "Error: ComfyUI workflow execution failed. Check ComfyUI logs on melmbox.";
          }

          const outputs = entry.outputs ?? {};
          let outputFilename: string | null = null;

          for (const nodeOutput of Object.values(outputs)) {
            for (const arr of [nodeOutput.images ?? [], nodeOutput.videos ?? []]) {
              for (const item of arr) {
                if (item.filename.endsWith(".mp4") || item.filename.endsWith(".gif") || item.filename.endsWith(".webm")) {
                  outputFilename = item.filename;
                  break;
                }
              }
              if (outputFilename) break;
            }
            if (outputFilename) break;
          }

          if (outputFilename) {
            ws.close();

            // Download the video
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
              try { unlinkSync(tempPath); } catch {}
              return `Error: Download failed: ${getErrorMessage(err)}`;
            }

            ltxService.scheduleShutdown();

            const genTime = Math.round((Date.now() - startTime) / 1000);
            const fileStat = statSync(destPath);
            const sizeMb = (fileStat.size / 1024 / 1024).toFixed(1);

            return [
              "Video generated successfully.",
              `Path: ${destPath}`,
              `Duration: ${durationSec}s | Resolution: ${width}x${height} | Frames: ${numFrames}`,
              `Size: ${sizeMb} MB | Generation time: ${genTime}s | Seed: ${seed}`,
              `Use seed ${seed} to reproduce this result.`,
            ].join("\n");
          }
        }
      }
    } catch (err) {
      log.warn(`History poll error: ${getErrorMessage(err)}`);
    }

    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  // Timeout
  ws.close();
  ltxService.scheduleShutdown();
  fetch(`${baseUrl}/interrupt`, { method: "POST" }).catch(() => {});
  return "Error: Video generation timed out after 10 minutes";
});
