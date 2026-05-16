import { describe, test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, mkdirSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { detectRunConfigs } from "../../../services/projectRunner/detectRunConfig.js";

function makeProject(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "detect-"));
  for (const [path, content] of Object.entries(files)) {
    const full = join(dir, path);
    mkdirSync(join(full, ".."), { recursive: true });
    writeFileSync(full, content);
  }
  return dir;
}

describe("detectRunConfigs", () => {
  test("bun.lock + package.json.scripts.dev → bun run dev", async () => {
    const dir = makeProject({
      "package.json": JSON.stringify({ scripts: { dev: "vite" } }),
      "bun.lock": "",
    });
    const out = await detectRunConfigs(dir);
    expect(out[0]).toMatchObject({ command: "bun run dev", framework: "bun" });
  });

  test("pnpm-lock + scripts.dev → pnpm dev", async () => {
    const dir = makeProject({
      "package.json": JSON.stringify({ scripts: { dev: "vite" } }),
      "pnpm-lock.yaml": "",
    });
    const out = await detectRunConfigs(dir);
    expect(out[0]).toMatchObject({ command: "pnpm dev", framework: "pnpm" });
  });

  test("scripts.dev with no lockfile → npm run dev", async () => {
    const dir = makeProject({
      "package.json": JSON.stringify({ scripts: { dev: "vite" } }),
    });
    const out = await detectRunConfigs(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      name: "dev",
      command: "npm run dev",
      framework: "npm",
    });
    expect(out[0].reason).toBe("package.json");
  });

  test("scripts.start without scripts.dev → npm start", async () => {
    const dir = makeProject({
      "package.json": JSON.stringify({ scripts: { start: "node server.js" } }),
    });
    const out = await detectRunConfigs(dir);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      name: "start",
      command: "npm start",
      framework: "npm",
    });
  });

  test("scripts.start with bun.lock → bun run start", async () => {
    const dir = makeProject({
      "package.json": JSON.stringify({ scripts: { start: "node server.js" } }),
      "bun.lock": "",
    });
    const out = await detectRunConfigs(dir);
    expect(out[0]).toMatchObject({
      name: "start",
      command: "bun run start",
      framework: "bun",
    });
  });

  test("precedence: bun.lock wins over pnpm-lock.yaml", async () => {
    const dir = makeProject({
      "package.json": JSON.stringify({ scripts: { dev: "vite" } }),
      "bun.lock": "",
      "pnpm-lock.yaml": "",
    });
    const out = await detectRunConfigs(dir);
    expect(out.filter(s => s.framework === "pnpm")).toHaveLength(0);
    expect(out[0].framework).toBe("bun");
  });

  test("requirements.txt + app.py with Flask( → flask", async () => {
    const dir = makeProject({
      "requirements.txt": "flask==3.0.0\n",
      "app.py": "from flask import Flask\napp = Flask(__name__)\n",
    });
    const out = await detectRunConfigs(dir);
    expect(out.find(s => s.framework === "flask")).toBeDefined();
  });

  test("pyproject.toml mentioning fastapi + main.py → uvicorn", async () => {
    const dir = makeProject({
      "pyproject.toml": "[project]\ndependencies = ['fastapi']\n",
      "main.py": "from fastapi import FastAPI\napp = FastAPI()\n",
    });
    const out = await detectRunConfigs(dir);
    expect(out.find(s => s.framework === "fastapi")?.command).toContain("uvicorn main:app");
  });

  test("manage.py + django dep → django runserver", async () => {
    const dir = makeProject({
      "manage.py": "# django manage\n",
      "requirements.txt": "django==5.0\n",
    });
    const out = await detectRunConfigs(dir);
    expect(out.find(s => s.framework === "django")?.command).toContain("manage.py runserver");
  });

  test("empty project → empty array", async () => {
    const dir = makeProject({});
    expect(await detectRunConfigs(dir)).toEqual([]);
  });
});
