/**
 * Persistence for imported skills and scan state.
 * - imported-skills.json: source of truth for imported ImportedSkill[]
 * - skill-scan-state.json: tracks lastViewedAt for the new-skill badge
 *
 * Writes are serialized via an internal mutex. Corrupted JSON is renamed
 * to .broken.<ts> on load and the store starts fresh. Spec §6.
 */

import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { createLogger } from "../../utils/logger.js";
import type { ImportedSkill } from "./skillTypes.js";

const log = createLogger("skill-store");

interface ImportedEnvelope {
  version: 1;
  skills: ImportedSkill[];
}

interface ScanState {
  version: 1;
  lastViewedAt: number;
}

export class SkillStore {
  private imported: Map<string, ImportedSkill> = new Map();
  private scanState: ScanState = { version: 1, lastViewedAt: 0 };
  private loaded = false;
  private writeQueue: Promise<void> = Promise.resolve();

  constructor(private dataDir: string) {}

  private get importedPath(): string { return join(this.dataDir, "imported-skills.json"); }
  private get scanStatePath(): string { return join(this.dataDir, "skill-scan-state.json"); }

  async load(): Promise<void> {
    if (!existsSync(this.dataDir)) await mkdir(this.dataDir, { recursive: true });

    if (existsSync(this.importedPath)) {
      try {
        const raw = await readFile(this.importedPath, "utf-8");
        const parsed = JSON.parse(raw) as ImportedEnvelope;
        if (parsed?.version === 1 && Array.isArray(parsed.skills)) {
          for (const s of parsed.skills) this.imported.set(s.id, s);
        } else {
          throw new Error(`invalid envelope`);
        }
      } catch (err) {
        const brokenPath = `${this.importedPath}.broken.${Date.now()}`;
        log.error(`Failed to parse imported-skills.json: ${String(err)}; renamed to ${brokenPath}`);
        try { await rename(this.importedPath, brokenPath); } catch { /* file may be gone */ }
      }
    }

    if (existsSync(this.scanStatePath)) {
      try {
        const raw = await readFile(this.scanStatePath, "utf-8");
        const parsed = JSON.parse(raw) as ScanState;
        if (parsed?.version === 1 && typeof parsed.lastViewedAt === "number") {
          this.scanState = parsed;
        }
      } catch {
        log.warn("Failed to parse skill-scan-state.json; defaulting to lastViewedAt=0");
      }
    }

    this.loaded = true;
  }

  private assertLoaded(): void {
    if (!this.loaded) throw new Error("SkillStore.load() must be called first");
  }

  private async enqueueWrite<T>(fn: () => Promise<T>): Promise<T> {
    let resolve!: (v: T | PromiseLike<T>) => void;
    let reject!: (err: unknown) => void;
    const p = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
    this.writeQueue = this.writeQueue
      .then(fn)
      .then((v) => { resolve(v); })
      .catch((e) => { reject(e); });
    return p;
  }

  private async persistImported(): Promise<void> {
    const envelope: ImportedEnvelope = { version: 1, skills: [...this.imported.values()] };
    await writeFile(this.importedPath, JSON.stringify(envelope, null, 2));
  }

  private async persistScanState(): Promise<void> {
    await writeFile(this.scanStatePath, JSON.stringify(this.scanState, null, 2));
  }

  async listImported(): Promise<ImportedSkill[]> {
    this.assertLoaded();
    return [...this.imported.values()];
  }

  async getImported(id: string): Promise<ImportedSkill | null> {
    this.assertLoaded();
    return this.imported.get(id) ?? null;
  }

  async addImported(skill: ImportedSkill): Promise<void> {
    this.assertLoaded();
    return this.enqueueWrite(async () => {
      if (this.imported.has(skill.id)) return;
      this.imported.set(skill.id, skill);
      await this.persistImported();
    });
  }

  async removeImported(id: string): Promise<boolean> {
    this.assertLoaded();
    return this.enqueueWrite(async () => {
      if (!this.imported.has(id)) return false;
      this.imported.delete(id);
      await this.persistImported();
      return true;
    });
  }

  async updateImported(id: string, patch: Partial<ImportedSkill>): Promise<ImportedSkill> {
    this.assertLoaded();
    return this.enqueueWrite(async () => {
      const existing = this.imported.get(id);
      if (!existing) throw new Error(`skill not imported: ${id}`);
      const updated = { ...existing, ...patch, id: existing.id };
      this.imported.set(id, updated);
      await this.persistImported();
      return updated;
    });
  }

  async getScanState(): Promise<ScanState> {
    this.assertLoaded();
    return this.scanState;
  }

  async setLastViewedAt(ts: number): Promise<void> {
    this.assertLoaded();
    return this.enqueueWrite(async () => {
      this.scanState = { version: 1, lastViewedAt: ts };
      await this.persistScanState();
    });
  }
}
