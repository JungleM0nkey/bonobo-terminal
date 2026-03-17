/**
 * Repomap Service — generates a compact structural outline of the codebase.
 *
 * Phase 1 (v1): ctags-based. Runs universal-ctags to extract definitions,
 * groups by file, ranks by symbol count, renders within a token budget.
 *
 * Phase 2 (v2): tree-sitter + PageRank for importance ranking.
 */

import { createLogger } from "../utils/logger.js";

const log = createLogger("repomap");

interface RepomapSymbol {
  path: string;
  line: number;
  kind: string;
  name: string;
  signature?: string;
}

interface CacheEntry {
  map: string;
  generatedAt: number;
}

class RepomapServiceImpl {
  private cache = new Map<string, CacheEntry>();
  private cacheTTL = 60_000; // 1 minute

  async generate(
    workspaceRoot: string,
    tokenBudget: number = 1500
  ): Promise<string> {
    // Check cache
    const cached = this.cache.get(workspaceRoot);
    if (cached && Date.now() - cached.generatedAt < this.cacheTTL) {
      return cached.map;
    }

    // Check if ctags is available
    const ctagsBin = await this.findCtags();
    if (!ctagsBin) {
      return ""; // No ctags available, return empty repomap
    }

    try {
      const map = await this.buildMap(ctagsBin, workspaceRoot, tokenBudget);
      this.cache.set(workspaceRoot, { map, generatedAt: Date.now() });
      return map;
    } catch (err) {
      log.error(`Repomap generation failed: ${err}`);
      return "";
    }
  }

  private async buildMap(
    ctagsBin: string,
    workspaceRoot: string,
    tokenBudget: number
  ): Promise<string> {
    const ctagsArgs = [
      ctagsBin,
      "-R",
      "--output-format=json",
      "--fields=+neKSt",
      "--kinds-all=f,c,m,t,i",
      "--exclude=node_modules",
      "--exclude=.git",
      "--exclude=dist",
      "--exclude=build",
      "--exclude=*.min.*",
      "-o",
      "-",
      workspaceRoot,
    ];

    const proc = Bun.spawn(ctagsArgs, {
      cwd: workspaceRoot,
      stdout: "pipe",
      stderr: "pipe",
    });

    const stdout = await new Response(proc.stdout).text();
    await proc.exited;

    // Parse symbols
    const parsed = stdout
      .trim()
      .split("\n")
      .filter((l) => l.startsWith("{"))
      .map((l) => {
        try {
          const s = JSON.parse(l);
          return {
            path: (s.path as string).replace(workspaceRoot + "/", ""),
            line: s.line as number,
            kind: s.kind as string,
            name: s.name as string,
            signature: s.signature as string | undefined,
          } as RepomapSymbol;
        } catch {
          return null;
        }
      });
    const symbols = parsed.filter((s): s is RepomapSymbol => s !== null);

    // Group by file
    const fileSymbols = new Map<string, RepomapSymbol[]>();
    for (const sym of symbols) {
      if (!fileSymbols.has(sym.path)) fileSymbols.set(sym.path, []);
      fileSymbols.get(sym.path)!.push(sym);
    }

    // Rank files by symbol count (v1 heuristic; PageRank for v2)
    const ranked = [...fileSymbols.entries()].sort(
      (a, b) => b[1].length - a[1].length
    );

    // Build compact outline within token budget
    let map = "";
    let estimatedTokens = 0;

    for (const [file, syms] of ranked) {
      const kindPrefix = (kind: string) => {
        if (kind === "class") return "class ";
        if (kind === "interface") return "interface ";
        if (kind === "type") return "type ";
        return "";
      };

      const fileBlock =
        `${file}\n` +
        syms
          .map(
            (s) => `│   ${kindPrefix(s.kind)}${s.name}${s.signature ?? ""}`
          )
          .join("\n") +
        "\n\n";

      const blockTokens = Math.ceil(fileBlock.length / 4);
      if (estimatedTokens + blockTokens > tokenBudget) break;
      map += fileBlock;
      estimatedTokens += blockTokens;
    }

    return map;
  }

  private async findCtags(): Promise<string | null> {
    for (const name of ["ctags", "uctags", "exctags", "universal-ctags"]) {
      const proc = Bun.spawn(["which", name], {
        stdout: "pipe",
        stderr: "pipe",
      });
      const path = (await new Response(proc.stdout).text()).trim();
      if ((await proc.exited) === 0 && path) return path;
    }
    return null;
  }

  clearCache(workspaceRoot?: string): void {
    if (workspaceRoot) {
      this.cache.delete(workspaceRoot);
    } else {
      this.cache.clear();
    }
  }

  /** Clear all cached data. Called during graceful shutdown / hot-reload cleanup. */
  destroy(): void {
    this.cache.clear();
  }
}

export const repomapService = new RepomapServiceImpl();
