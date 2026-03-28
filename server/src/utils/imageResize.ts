/**
 * Image resizing utility for remote API requests.
 *
 * Remote LLM APIs often reject or fail on large base64 image payloads.
 * This module resizes images to a max dimension and converts to JPEG
 * to reduce the payload size before sending to remote APIs.
 *
 * Uses ffmpeg (available on the system) for the resize operation.
 */

import { existsSync, readFileSync, unlinkSync } from "fs";
import { getErrorMessage } from "./errorMessage.js";
import { createLogger } from "./logger.js";
import type { ChatMessage, ContentPart } from "../types/index.js";

const log = createLogger("image-resize");

const MAX_DIMENSION = 1024;
const JPEG_QUALITY = 85;

/**
 * Resize an image file to fit within MAX_DIMENSION and return as a JPEG base64 data URL.
 * Returns the original data URL unchanged if resize fails or image is already small.
 */
export async function resizeImageForRemote(
  imagePath: string,
  originalDataUrl: string,
): Promise<string> {
  if (!existsSync(imagePath)) {
    log.warn(`Image not found for resize: ${imagePath}`);
    return originalDataUrl;
  }

  const outPath = `${imagePath}.resized.jpg`;

  try {
    const proc = Bun.spawn(
      [
        "ffmpeg", "-y",
        "-i", imagePath,
        "-vf", `scale='if(gt(iw,ih),min(${MAX_DIMENSION},iw),-2)':'if(gt(ih,iw),min(${MAX_DIMENSION},ih),-2)'`,
        "-q:v", String(Math.round((100 - JPEG_QUALITY) / 3.33 + 1)), // ffmpeg quality: 1=best, 31=worst
        outPath,
      ],
      { stdout: "ignore", stderr: "pipe" },
    );

    const exitCode = await proc.exited;

    if (exitCode !== 0 || !existsSync(outPath)) {
      const stderr = await new Response(proc.stderr).text();
      log.warn(`ffmpeg resize failed (exit ${exitCode}): ${stderr.slice(0, 200)}`);
      return originalDataUrl;
    }

    const resizedBuffer = readFileSync(outPath);
    const resizedBase64 = Buffer.from(resizedBuffer).toString("base64");
    const resizedDataUrl = `data:image/jpeg;base64,${resizedBase64}`;

    const originalSize = Math.round(originalDataUrl.length / 1024);
    const newSize = Math.round(resizedDataUrl.length / 1024);
    log.info(`Image resized for remote API: ${originalSize}KB → ${newSize}KB`);

    return resizedDataUrl;
  } catch (err) {
    log.warn(`Image resize error: ${getErrorMessage(err)}`);
    return originalDataUrl;
  } finally {
    try { unlinkSync(outPath); } catch {}
  }
}

/**
 * Strip image_url content parts from a messages array.
 * Returns a new array with image parts removed (text parts preserved).
 */
export function stripImageContent(messages: ChatMessage[]): ChatMessage[] {
  return messages.map((msg): ChatMessage => {
    if (!Array.isArray(msg.content)) return msg;

    const parts = msg.content as ContentPart[];
    const filtered = parts.filter((part) => part.type !== "image_url");

    // If only text parts remain, flatten to a plain string
    if (filtered.length === 1 && filtered[0].type === "text") {
      return { ...msg, content: filtered[0].text };
    }
    if (filtered.length === 0) {
      return { ...msg, content: "" };
    }

    return { ...msg, content: filtered as ContentPart[] };
  });
}
