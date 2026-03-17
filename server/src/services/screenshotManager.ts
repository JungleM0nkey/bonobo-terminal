/**
 * Screenshot manager — saves PNG screenshots to ~/Screenshots and provides
 * listing, retrieval, and deletion.
 */
import { join } from "path";
import { homedir } from "os";
import { mkdir, readdir, stat, unlink, readFile } from "fs/promises";

export interface ScreenshotEntry {
  id: string;
  filename: string;
  path: string;
  size: number;
  createdAt: number;
}

const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ?? join(homedir(), "Screenshots");

class ScreenshotManager {
  private dir: string;
  private ready: Promise<void>;

  constructor() {
    this.dir = SCREENSHOT_DIR;
    this.ready = mkdir(this.dir, { recursive: true }).then(() => {});
  }

  /** Save a PNG buffer and return the metadata entry. */
  async save(buffer: Buffer, filename?: string): Promise<ScreenshotEntry> {
    await this.ready;
    const ts = new Date()
      .toISOString()
      .replace(/[:.]/g, "-")
      .slice(0, 19);
    const name = filename ?? `screenshot-${ts}.png`;
    const destPath = join(this.dir, name);

    await Bun.write(destPath, buffer);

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

    const pngs = files.filter((f) => f.endsWith(".png"));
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

  /** Delete a screenshot. */
  async delete(filename: string): Promise<boolean> {
    await this.ready;
    const safeName = filename.replace(/[/\\]/g, "");
    const fullPath = join(this.dir, safeName);
    try {
      await unlink(fullPath);
      return true;
    } catch {
      return false;
    }
  }

  /** Delete all screenshots. Returns the number of files deleted. */
  async deleteAll(): Promise<number> {
    await this.ready;
    let files: string[];
    try {
      files = await readdir(this.dir);
    } catch {
      return 0;
    }
    const pngs = files.filter((f) => f.endsWith(".png"));
    let count = 0;
    for (const f of pngs) {
      try {
        await unlink(join(this.dir, f));
        count++;
      } catch {
        // File may have already been deleted
      }
    }
    return count;
  }

  /** Get the screenshots directory path. */
  getDir(): string {
    return this.dir;
  }

  /** No-op — no persistent resources to release. Present for singleton cleanup consistency. */
  destroy(): void {
    // ScreenshotManager has no persistent handles or timers to clean up.
  }
}

export const screenshotManager = new ScreenshotManager();
