// ---------------------------------------------------------------------------
// ComfyUI workflow builder — extracted from generateVideo.ts
// ---------------------------------------------------------------------------

// Node ID -> human-readable stage name (matches buildWorkflow node numbering)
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

function resolveDuration(input: string, maxSec = 10): number {
  const preset = DURATION_PRESETS[input];
  if (preset) return Math.min(preset, maxSec);
  const num = parseFloat(input);
  return isNaN(num) ? 5 : Math.max(1, Math.min(maxSec, num));
}

// ---------------------------------------------------------------------------
// ComfyUI workflow builder
// ---------------------------------------------------------------------------

export interface WorkflowOptions {
  imageFilename: string;
  prompt: string;
  width: number;
  height: number;
  numFrames: number;
  seed: number;
}

/**
 * Build a ComfyUI API-format workflow for LTX-2.3 distilled image-to-video.
 *
 * Pipeline: LoadImage -> UnetLoaderGGUF + LTXAVTextEncoderLoader + VAELoader
 *   -> CLIPTextEncode -> LTXVImgToVideo -> LTXVConditioning -> LTXVScheduler
 *   -> SamplerCustomAdvanced -> VAEDecodeTiled -> CreateVideo -> SaveVideo
 *
 * Model files (on the configured video-gen host, typically /mnt/fast/comfyui/models/):
 *   unet/ltx-2.3-22b-distilled-UD-Q4_K_M.gguf
 *   text_encoders/gemma_3_12B_it_fp4_mixed.safetensors
 *   text_encoders/ltx-2.3-22b-distilled_embeddings_connectors.safetensors (also in checkpoints/)
 *   vae/LTX23_video_vae_bf16.safetensors
 */
function buildWorkflow(opts: WorkflowOptions): Record<string, unknown> {
  return {
    "1": { class_type: "LoadImage", inputs: { image: opts.imageFilename } },
    "2": { class_type: "UnetLoaderGGUF", inputs: { unet_name: "ltx-2.3-22b-distilled-UD-Q4_K_M.gguf" } },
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
    "6": { class_type: "CLIPTextEncode", inputs: { text: "static image, still photo, no motion, frozen, slideshow, pan and zoom, Ken Burns effect", clip: ["3", 0] } },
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

export { NODE_STAGES, RESOLUTION_PRESETS, DURATION_PRESETS, resolveResolution, resolveDuration, buildWorkflow };
