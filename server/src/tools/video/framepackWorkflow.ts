// ---------------------------------------------------------------------------
// FramePack ComfyUI workflow builder
// ---------------------------------------------------------------------------

// Node ID -> human-readable stage name
const FRAMEPACK_NODE_STAGES: Record<string, string> = {
  "1": "Loading image",
  "2": "Loading FramePack model",
  "3": "Loading text encoders",
  "4": "Loading VAE",
  "5": "Loading vision encoder",
  "6": "Encoding prompt",
  "7": "Encoding negative prompt",
  "8": "Encoding image (VAE)",
  "9": "Encoding image (CLIP vision)",
  "10": "Finding nearest bucket",
  "11": "Sampling",
  "12": "Decoding video (VAE)",
  "13": "Saving video",
};

export interface FramePackWorkflowOptions {
  imageFilename: string;
  prompt: string;
  width: number;
  height: number;
  durationSec: number;
  seed: number;
}

/**
 * Build a ComfyUI API-format workflow for FramePack I2V.
 *
 * Pipeline: LoadImage + LoadFramePackModel + DualCLIPLoader + VAELoader + CLIPVisionLoader
 *   -> CLIPTextEncode -> VAEEncode + CLIPVisionEncode
 *   -> FramePackFindNearestBucket -> FramePackSampler -> VAEDecodeTiled -> SaveVideo
 *
 * Model files (on the configured video-gen host, typically /mnt/fast/comfyui/models/):
 *   diffusion_models/FramePackI2V_HY_fp8_e4m3fn.safetensors
 *   text_encoders/clip_l.safetensors
 *   text_encoders/llava_llama3_fp16.safetensors
 *   clip_vision/sigclip_vision_patch14_384.safetensors
 *   vae/hunyuan_video_vae_bf16.safetensors
 */
function buildFramePackWorkflow(opts: FramePackWorkflowOptions): Record<string, unknown> {
  return {
    // Load input image
    "1": { class_type: "LoadImage", inputs: { image: opts.imageFilename } },

    // Load FramePack model (FP8 quantized)
    "2": {
      class_type: "LoadFramePackModel",
      inputs: {
        model: "FramePackI2V_HY_fp8_e4m3fn.safetensors",
        base_precision: "bf16",
        quantization: "fp8_e4m3fn",
        load_device: "main_device",
        attention_mode: "sdpa",
      },
    },

    // Load dual text encoders (CLIP-L + LLaVA-LLaMA3)
    "3": {
      class_type: "DualCLIPLoader",
      inputs: {
        clip_name1: "clip_l.safetensors",
        clip_name2: "llava_llama3_fp16.safetensors",
        type: "hunyuan_video",
      },
    },

    // Load HunyuanVideo VAE
    "4": {
      class_type: "VAELoader",
      inputs: { vae_name: "hunyuan_video_vae_bf16.safetensors" },
    },

    // Load SigCLIP vision encoder
    "5": {
      class_type: "CLIPVisionLoader",
      inputs: { clip_name: "sigclip_vision_patch14_384.safetensors" },
    },

    // Encode positive prompt
    "6": {
      class_type: "CLIPTextEncode",
      inputs: { text: opts.prompt, clip: ["3", 0] },
    },

    // Encode negative prompt (zero out for CFG=1)
    "7": {
      class_type: "ConditioningZeroOut",
      inputs: { conditioning: ["6", 0] },
    },

    // VAE encode start image
    "8": {
      class_type: "VAEEncode",
      inputs: { pixels: ["1", 0], vae: ["4", 0] },
    },

    // CLIP vision encode start image
    "9": {
      class_type: "CLIPVisionEncode",
      inputs: { image: ["1", 0], clip_vision: ["5", 0], crop: "center" },
    },

    // Find nearest resolution bucket
    "10": {
      class_type: "FramePackFindNearestBucket",
      inputs: { image: ["1", 0], max_area: opts.width * opts.height },
    },

    // Main sampling
    "11": {
      class_type: "FramePackSampler",
      inputs: {
        model: ["2", 0],
        positive: ["6", 0],
        negative: ["7", 0],
        start_latent: ["8", 0],
        image_embeds: ["9", 0],
        steps: 25,
        use_teacache: true,
        teacache_rel_l1_thresh: 0.15,
        cfg: 1.0,
        guidance_scale: 10.0,
        shift: 3.0,
        seed: opts.seed,
        latent_window_size: 9,
        total_second_length: opts.durationSec,
        gpu_memory_preservation: 6.0,
        sampler: "unipc_bh1",
      },
    },

    // VAE decode (tiled for memory efficiency)
    "12": {
      class_type: "VAEDecodeTiled",
      inputs: {
        samples: ["11", 0],
        vae: ["4", 0],
        tile_size: 256,
        overlap: 64,
        temporal_size: 64,
        temporal_overlap: 8,
      },
    },

    // Save video
    "13": {
      class_type: "SaveVideo",
      inputs: {
        video: ["12", 0],
        filename_prefix: "fp_video",
        format: "auto",
        codec: "auto",
      },
    },
  };
}

export { FRAMEPACK_NODE_STAGES, buildFramePackWorkflow };
