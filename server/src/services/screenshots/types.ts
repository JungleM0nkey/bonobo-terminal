import { join } from "path";
import { homedir } from "os";

export interface ScreenshotEntry {
  id: string;
  filename: string;
  path: string;
  size: number;
  createdAt: number;
}

export const SCREENSHOT_DIR =
  process.env.SCREENSHOT_DIR ?? join(homedir(), "Screenshots");
export const THUMBNAIL_MAX_SIZE = 400;
