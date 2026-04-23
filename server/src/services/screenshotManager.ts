/**
 * Screenshot manager — saves PNG screenshots to ~/Screenshots and provides
 * listing, retrieval, deletion, and thumbnail generation.
 */
import { join } from "path";
import { homedir } from "os";
import { mkdir, readdir, stat, unlink, readFile } from "fs/promises";
import sharp from "sharp";
import { LIMITS } from "../config/limits.js";

export interface ScreenshotEntry {
  id: string;
  filename: string;
  path: string;
  size: number;
  createdAt: number;
}

const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ?? join(homedir(), "Screenshots");
const THUMBNAIL_MAX_SIZE = 400;

class ScreenshotManager {
  private dir: string;
  private thumbsDir: string;
  private ready: Promise<void>;
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor() {
    this.dir = SCREENSHOT_DIR;
    this.thumbsDir = join(SCREENSHOT_DIR, ".thumbs");
    this.ready = mkdir(this.dir, { recursive: true })
      .then(() => mkdir(this.thumbsDir, { recursive: true }))
      .then(() => {});
  }

  /** Run retention cleanup: delete old and excess screenshots. Returns count deleted. */
  async cleanup(): Promise<number> {
    const entries = await this.list();
    if (entries.length === 0) return 0;

    const now = Date.now();
    const maxAgeMs = LIMITS.screenshotsMaxAgeDays * 24 * 60 * 60 * 1000;
    const toDelete = new Set<string>();

    for (const e of entries) {
      if (maxAgeMs > 0 && now - e.createdAt > maxAgeMs) {
        toDelete.add(e.filename);
      }
    }

    if (LIMITS.screenshotsMaxCount > 0 && entries.length > LIMITS.screenshotsMaxCount) {
      const keep = entries.slice(0, LIMITS.screenshotsMaxCount);
      const keepIds = new Set(keep.map((e) => e.filename));
      for (const e of entries) {
        if (!keepIds.has(e.filename)) {
          toDelete.add(e.filename);
        }
      }
    }

    let count = 0;
    for (const filename of toDelete) {
      if (await this.delete(filename)) count++;
    }
    return count;
  }

  /** Start periodic cleanup. Runs once on call and then every intervalHours. */
  startCleanupScheduler(intervalHours?: number): void {
    const interval = (intervalHours ?? LIMITS.screenshotsCleanupIntervalHours) * 60 * 60 * 1000;
    this.cleanup().catch((err) => console.error("[screenshots] cleanup failed:", err));
    this.cleanupTimer = setInterval(
      () => { this.cleanup().catch((err) => console.error("[screenshots] cleanup failed:", err)); },
      interval,
    );
    // Don't block process exit on the timer (allow graceful shutdown)
    this.cleanupTimer.unref?.();
  }

  private async generateThumbnail(sourceBuffer: Buffer): Promise<Buffer> {
    return await sharp(sourceBuffer)
      .resize(THUMBNAIL_MAX_SIZE, THUMBNAIL_MAX_SIZE, {
        fit: "inside",
        withoutEnlargement: true,
      })
      .png({ quality: 80 })
      .toBuffer();
  }

  private thumbPath(filename: string): string {
    return join(this.thumbsDir, filename);
  }

  private applyPattern(pattern: string, convTitle?: string): string {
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

    // Defence in depth — pattern comes from limits.json which is user-editable.
    // Reject separators and traversal so a bad config can't write outside SCREENSHOT_DIR.
    name = name.replace(/[\/\\]/g, "_").replace(/\.\./g, "_");

    if (!name.endsWith(".png")) name += ".png";
    // Final sanity: collapse to basename just in case.
    const basename = name.split(/[\/\\]/).pop() || `screenshot-${uuid}.png`;
    return basename;
  }

  /** Save a PNG buffer and return the metadata entry. Generates thumbnail synchronously. */
  async save(buffer: Buffer, filename?: string, convTitle?: string): Promise<ScreenshotEntry> {
    await this.ready;
    const name = filename ?? this.applyPattern(LIMITS.screenshotsFilenamePattern, convTitle);
    const destPath = join(this.dir, name);

    await Bun.write(destPath, buffer);

    // Thumbnail is best-effort — a bad PNG shouldn't reject the whole save
    // and leave an orphan original on disk. `readThumb` regenerates lazily
    // on first GET if missing.
    try {
      const thumbBuffer = await this.generateThumbnail(buffer);
      await Bun.write(this.thumbPath(name), thumbBuffer);
    } catch (err) {
      console.warn(`[screenshots] thumbnail generation failed for ${name}:`, err);
    }

    const info = await stat(destPath);
    return {
      id: name,
      filename: name,
      path: destPath,
      size: info.size,
      createdAt: info.mtimeMs,
    };
  }

  /** List all PNG screenshots in the directory, newest first. */
  async list(): Promise<ScreenshotEntry[]> {
    await this.ready;
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch {
      return [];
    }

    const pngs = files.filter(
      (f) => f.endsWith(".png") && !f.startsWith("."),
    );
    const entries: ScreenshotEntry[] = [];

    for (const f of pngs) {
      const fullPath = join(this.dir, f);
      try {
        const info = await stat(fullPath);
        entries.push({
          id: f,
          filename: f,
          path: fullPath,
          size: info.size,
          createdAt: info.mtimeMs,
        });
      } catch {
        // File may have been deleted between readdir and stat
      }
    }

    entries.sort((a, b) => b.createdAt - a.createdAt);
    return entries;
  }

  /** Read a screenshot file as a Buffer (for thumbnail/download). */
  async read(filename: string): Promise<Buffer | null> {
    await this.ready;
    const safeName = filename.replace(/[/\\]/g, "");
    const fullPath = join(this.dir, safeName);
    try {
      return await readFile(fullPath) as Buffer;
    } catch {
      return null;
    }
  }

  /** Read a thumbnail. Generates from original if missing. Returns null if original missing. */
  async readThumb(filename: string): Promise<Buffer | null> {
    await this.ready;
    const safeName = filename.replace(/[/\\]/g, "");
    const thumbP = this.thumbPath(safeName);

    try {
      return await readFile(thumbP) as Buffer;
    } catch {
      // Thumb missing — generate from original
    }

    const original = await this.read(safeName);
    if (!original) return null;

    const thumbBuffer = await this.generateThumbnail(original);
    await Bun.write(thumbP, thumbBuffer);
    return thumbBuffer;
  }

  /** Delete a screenshot and its thumbnail. */
  async delete(filename: string): Promise<boolean> {
    await this.ready;
    const safeName = filename.replace(/[/\\]/g, "");
    const fullPath = join(this.dir, safeName);
    try {
      await unlink(fullPath);
    } catch {
      return false;
    }
    try {
      await unlink(this.thumbPath(safeName));
    } catch {
      // Thumb may not exist
    }
    return true;
  }

  /** Delete all screenshots and thumbnails. Returns the number of files deleted. */
  async deleteAll(): Promise<number> {
    await this.ready;
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch {
      return 0;
    }
    const pngs = files.filter(
      (f) => f.endsWith(".png") && !f.startsWith("."),
    );
    let count = 0;
    for (const f of pngs) {
      try {
        await unlink(join(this.dir, f));
        count++;
      } catch {
        // File may have already been deleted
      }
    }
    // Clean up thumbnails directory
    let thumbFiles: string[];
    try {
      thumbFiles = await readdir(this.thumbsDir);
    } catch {
      return count;
    }
    for (const tf of thumbFiles) {
      try {
        await unlink(join(this.thumbsDir, tf));
      } catch {
        // Ignore
      }
    }
    return count;
  }

  /** Get the screenshots directory path. */
  getDir(): string {
    return this.dir;
  }

  /** Stop cleanup timer. */
  destroy(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
  }
}

export const screenshotManager = new ScreenshotManager();
