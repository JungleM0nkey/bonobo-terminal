import sharp from "sharp";
import { THUMBNAIL_MAX_SIZE } from "./types.js";

/** Generate a PNG thumbnail constrained to THUMBNAIL_MAX_SIZE on the longest edge. */
export async function generateThumbnail(sourceBuffer: Buffer): Promise<Buffer> {
  return await sharp(sourceBuffer)
    .resize(THUMBNAIL_MAX_SIZE, THUMBNAIL_MAX_SIZE, {
      fit: "inside",
      withoutEnlargement: true,
    })
    .png({ quality: 80 })
    .toBuffer();
}

/**
 * Render a filename pattern into a safe basename.
 * Defends against path traversal — pattern comes from limits.json which is
 * user-editable, so a bad config can't write outside SCREENSHOT_DIR.
 */
export function applyPattern(pattern: string, convTitle?: string): string {
  const now = new Date();
  const date = now.toISOString().slice(0, 10);
  const time = now.toISOString().slice(11, 19).replace(/:/g, "-");
  const uuid = crypto.randomUUID().slice(0, 8);
  const title = (convTitle ?? "")
    .replace(/[^a-zA-Z0-9_\-]/g, "_")
    .slice(0, 50);

  let name = pattern
    .replace(/{date}/g, date)
    .replace(/{time}/g, time)
    .replace(/{convTitle}/g, title)
    .replace(/{uuid}/g, uuid);

  // Defence in depth — reject separators and traversal.
  name = name.replace(/[\/\\]/g, "_").replace(/\.\./g, "_");

  if (!name.endsWith(".png")) name += ".png";
  // Final sanity: collapse to basename just in case.
  const basename = name.split(/[\/\\]/).pop() || `screenshot-${uuid}.png`;
  return basename;
}
