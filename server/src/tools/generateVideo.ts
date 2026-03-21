import { existsSync, statSync, readFileSync, writeFileSync, mkdirSync, createWriteStream, unlinkSync, renameSync } from "fs";
import { resolve, extname } from "path";
import { registerTool } from "../services/toolExecutor.js";
import { ltxService } from "../services/ltxService.js";
import { llamaManager } from "../services/llamaManager.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("generate-video");

const DOWNLOADS_DIR = process.env.DOWNLOAD_DIR ?? resolve(process.env.HOME ?? "/tmp", "Downloads");
if (!existsSync(DOWNLOADS_DIR)) mkdirSync(DOWNLOADS_DIR, { recursive: true });

const MAX_IMAGE_SIZE = 10 * 1024 * 1024;
const VALID_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const GENERATION_TIMEOUT_MS = 300_000;
const POLL_INTERVAL_MS = 3000;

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
 * Build a ComfyUI workflow JSON for LTX-2.3 image-to-video generation.
 * This produces an API-format workflow (node IDs as keys).
 *
 * The workflow uses the ComfyUI-LTXVideo custom nodes:
 * - LTXVLoader (loads GGUF model + text encoder)
 * - LTXVConditioning (text conditioning)
 * - LTXVScheduler (noise schedule)
 * - LTXVSampler (denoising)
 * - LTXVDecode (VAE decode to video)
 * - VHS_VideoCombine (save video)
 *
 * TODO: This workflow template needs to be validated against actual ComfyUI
 * with LTXVideo nodes installed. Export a working workflow from the ComfyUI UI
 * via "Save (API Format)" and replace this template.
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
  // This is a placeholder workflow structure.
  // After setting up ComfyUI with the LTXVideo nodes, export a real workflow
  // and adapt it here with parameterized values.
  return {
    "1": {
      class_type: "LoadImage",
      inputs: { image: opts.imageFilename },
    },
    "2": {
      class_type: "LTXVLoader",
      inputs: {
        // GGUF model file in models/unet/
        ckpt_name: "ltx-2.3-22b-dev-UD-Q4_K_M.gguf",
        dtype: "auto",
      },
    },
    "3": {
      class_type: "LTXVConditioning",
      inputs: {
        positive_prompt: opts.prompt,
        negative_prompt: "",
        model: ["2", 0],
        clip: ["2", 1],
      },
    },
    "4": {
      class_type: "LTXVScheduler",
      inputs: {
        steps: 20,
        max_shift: 2.36,
        base_shift: 0.95,
        model: ["2", 0],
        latent_image: ["5", 0],
      },
    },
    "5": {
      class_type: "LTXVImageEncode",
      inputs: {
        image: ["1", 0],
        vae: ["2", 2],
        width: opts.width,
        height: opts.height,
        length: opts.numFrames,
      },
    },
    "6": {
      class_type: "LTXVSampler",
      inputs: {
        seed: opts.seed,
        model: ["2", 0],
        positive: ["3", 0],
        negative: ["3", 1],
        sigmas: ["4", 0],
        latent_image: ["5", 0],
      },
    },
    "7": {
      class_type: "LTXVDecode",
      inputs: {
        samples: ["6", 0],
        vae: ["2", 2],
      },
    },
    "8": {
      class_type: "VHS_VideoCombine",
      inputs: {
        images: ["7", 0],
        frame_rate: 24,
        format: "video/h264-mp4",
        filename_prefix: "ltx_video",
      },
    },
  };
}

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

registerTool("generate_video", async (args, context) => {
  const signal = context.signal;

  // Resolve image path — handle base64 data URIs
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
  const numFrames = Math.round(durationSec * fps);
  const seed = typeof args.seed === "number" ? args.seed : Math.floor(Math.random() * 2 ** 32);

  // Ensure container is running
  context.onProgress?.("Starting ComfyUI service...");
  try {
    await ltxService.ensureRunning(signal);
  } catch (err) {
    return `Error: ${(err as Error).message}`;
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
    return `Error: Image upload failed: ${(err as Error).message}`;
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
    return `Error: ComfyUI prompt submission failed: ${(err as Error).message}`;
  }

  // Poll /history/{prompt_id} for completion
  const deadline = Date.now() + GENERATION_TIMEOUT_MS;
  const startTime = Date.now();

  while (Date.now() < deadline) {
    if (signal?.aborted) {
      // Try to cancel via /interrupt
      fetch(`${baseUrl}/interrupt`, { method: "POST" }).catch(() => {});
      ltxService.scheduleShutdown();
      return "Error: Video generation was cancelled";
    }

    llamaManager.markChunkReceived();

    try {
      const histResp = await fetch(`${baseUrl}/history/${promptId}`);
      if (histResp.ok) {
        const histData = await histResp.json() as Record<string, {
          outputs?: Record<string, { images?: Array<{ filename: string; subfolder: string; type: string }> }>;
          status?: { completed?: boolean; status_str?: string };
        }>;

        const entry = histData[promptId];
        if (entry) {
          // Check for output files in the history
          const outputs = entry.outputs ?? {};
          let outputFilename: string | null = null;

          // Find the video output — look for .mp4 or .gif in any output node
          for (const nodeOutput of Object.values(outputs)) {
            const images = nodeOutput.images ?? [];
            for (const img of images) {
              if (img.filename.endsWith(".mp4") || img.filename.endsWith(".gif")) {
                outputFilename = img.filename;
                break;
              }
            }
            if (outputFilename) break;
          }

          if (outputFilename) {
            // Download the video
            context.onProgress?.("Downloading video...");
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
              return `Error: Download failed: ${(err as Error).message}`;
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
      log.warn(`History poll error: ${(err as Error).message}`);
    }

    // Check queue position for progress feedback
    try {
      const queueResp = await fetch(`${baseUrl}/queue`);
      if (queueResp.ok) {
        const queueData = await queueResp.json() as {
          queue_running: unknown[];
          queue_pending: unknown[];
        };
        if (queueData.queue_running.length > 0) {
          const elapsed = Math.round((Date.now() - startTime) / 1000);
          context.onProgress?.(`Generating video... (${elapsed}s elapsed)`);
        }
      }
    } catch {}

    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }

  // Timeout
  ltxService.scheduleShutdown();
  fetch(`${baseUrl}/interrupt`, { method: "POST" }).catch(() => {});
  return "Error: Video generation timed out after 5 minutes";
});
