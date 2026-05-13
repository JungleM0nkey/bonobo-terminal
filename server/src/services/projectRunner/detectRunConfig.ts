import { existsSync } from "fs";
import { join } from "path";
import type { RunConfig } from "./runnerStore.js";

export type SuggestedRunConfig = Pick<RunConfig, "name" | "command" | "framework"> & {
  suggestedPort?: number;
  reason: string;
};

async function readJson<T>(path: string): Promise<T | null> {
  try { return JSON.parse(await Bun.file(path).text()) as T; } catch { return null; }
}
async function readText(path: string): Promise<string | null> {
  try { return await Bun.file(path).text(); } catch { return null; }
}

export async function detectRunConfigs(cwd: string): Promise<SuggestedRunConfig[]> {
  const out: SuggestedRunConfig[] = [];

  // ---- Node/JS (one suggestion, precedence: bun → pnpm → npm) ----
  const pkg = await readJson<{ scripts?: Record<string, string> }>(join(cwd, "package.json"));
  if (pkg?.scripts) {
    const hasDev = !!pkg.scripts.dev;
    const hasStart = !!pkg.scripts.start;
    if (hasDev || hasStart) {
      const script = hasDev ? "dev" : "start";
      if (existsSync(join(cwd, "bun.lock"))) {
        out.push({ name: hasDev ? "dev" : "start", command: `bun run ${script}`, framework: "bun", reason: "bun.lock + package.json" });
      } else if (existsSync(join(cwd, "pnpm-lock.yaml"))) {
        out.push({ name: hasDev ? "dev" : "start", command: `pnpm ${script}`, framework: "pnpm", reason: "pnpm-lock.yaml + package.json" });
      } else {
        out.push({ name: hasDev ? "dev" : "start", command: hasDev ? "npm run dev" : "npm start", framework: "npm", reason: "package.json" });
      }
    }
  }

  // ---- Python ----
  const requirements = await readText(join(cwd, "requirements.txt"));
  const pyproject = await readText(join(cwd, "pyproject.toml"));
  const appPy = await readText(join(cwd, "app.py"));
  const mainPy = existsSync(join(cwd, "main.py"));

  const flaskInDeps = /\bflask\b/i.test(requirements ?? "") || /\bflask\b/i.test(pyproject ?? "");
  const fastapiInDeps = /\bfastapi\b/i.test(requirements ?? "") || /\bfastapi\b/i.test(pyproject ?? "");
  const djangoInDeps = /\bdjango\b/i.test(requirements ?? "") || /\bdjango\b/i.test(pyproject ?? "");

  if (existsSync(join(cwd, "manage.py")) && djangoInDeps) {
    out.push({
      name: "django",
      command: "python manage.py runserver 0.0.0.0:$PORT",
      framework: "django",
      reason: "manage.py + django dep",
    });
  }

  if (appPy && (flaskInDeps || /from\s+flask\s+import|Flask\(/.test(appPy))) {
    out.push({
      name: "flask",
      command: "flask --app app run --host 0.0.0.0 --port $PORT",
      framework: "flask",
      reason: "app.py + flask",
    });
  }

  if (mainPy && fastapiInDeps) {
    out.push({
      name: "fastapi",
      command: "uvicorn main:app --host 0.0.0.0 --port $PORT",
      framework: "fastapi",
      reason: "main.py + fastapi dep",
    });
  }

  return out;
}
