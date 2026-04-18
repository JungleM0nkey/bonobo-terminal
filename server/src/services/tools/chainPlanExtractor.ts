import * as acorn from "acorn";
import { getRegisteredToolNames } from "./toolExecutor.js";
import { mcpClient } from "../mcp/mcpClient.js";
import { getRiskTier } from "./commandRisk.js";
import type { RiskTier } from "../../types/index.js";
import * as toolDefs from "../../config/toolDefs/index.js";
import type { ToolDefinition } from "../../types/index.js";

export interface ChainPlanEntry {
  tool: string;
  args: unknown;
  argsStatic: boolean;
  riskTier: RiskTier | "unknown";
  line: number;
  insideLoop: boolean;
  nestedCallTool?: { tool: string; argsStatic: boolean };
}

export interface ChainPlan {
  calls: ChainPlanEntry[];
  dynamicWarning?: string;
}

const LOOP_TYPES = new Set<string>([
  "ForStatement",
  "WhileStatement",
  "ForOfStatement",
  "ForInStatement",
  "DoWhileStatement",
]);

function literalObjectToJson(node: acorn.ObjectExpression): { ok: true; value: Record<string, unknown> } | { ok: false } {
  const out: Record<string, unknown> = {};
  for (const prop of node.properties) {
    if (prop.type !== "Property") return { ok: false };
    if (prop.computed) return { ok: false };
    if (prop.kind !== "init") return { ok: false };

    let key: string;
    if (prop.key.type === "Identifier") key = (prop.key as acorn.Identifier).name;
    else if (prop.key.type === "Literal" && typeof (prop.key as acorn.Literal).value === "string") {
      key = String((prop.key as acorn.Literal).value);
    } else return { ok: false };

    const value = prop.value;
    if (value.type === "Literal") {
      const lv = (value as acorn.Literal).value;
      if (typeof lv === "string" || typeof lv === "number" || typeof lv === "boolean" || lv === null) {
        out[key] = lv;
        continue;
      }
      return { ok: false };
    }
    if (value.type === "ObjectExpression") {
      const nested = literalObjectToJson(value as acorn.ObjectExpression);
      if (!nested.ok) return { ok: false };
      out[key] = nested.value;
      continue;
    }
    if (value.type === "ArrayExpression") {
      const arr: unknown[] = [];
      let ok = true;
      for (const el of (value as acorn.ArrayExpression).elements) {
        if (!el) { arr.push(null); continue; }
        if (el.type === "Literal") {
          arr.push((el as acorn.Literal).value);
        } else {
          ok = false;
          break;
        }
      }
      if (!ok) return { ok: false };
      out[key] = arr;
      continue;
    }
    return { ok: false };
  }
  return { ok: true, value: out };
}

function getKnownToolNames(): Set<string> {
  // Start from static tool definitions — always available, even in test environments
  // where tool modules haven't been imported yet.
  const names = new Set<string>();
  for (const arr of Object.values(toolDefs)) {
    if (Array.isArray(arr)) {
      for (const def of arr as ToolDefinition[]) {
        if (def && typeof def.name === "string") {
          names.add(def.name);
        }
      }
    }
  }
  // Also pick up any runtime-registered tools (covers tools added after startup)
  for (const n of getRegisteredToolNames()) {
    names.add(n);
  }
  // MCP tools registered at runtime
  for (const t of mcpClient.getCachedTools()) {
    names.add("mcp_" + t.qualifiedName.replace(/\./g, "_"));
  }
  names.add("listTools");
  return names;
}

function walk(
  node: acorn.Node,
  loopDepth: number,
  calls: ChainPlanEntry[],
  counters: { dynamicArgs: number; insideLoop: number },
  known: Set<string>,
): void {
  const isLoop = LOOP_TYPES.has(node.type);
  const newDepth = isLoop ? loopDepth + 1 : loopDepth;

  if (node.type === "AwaitExpression") {
    const arg = (node as acorn.AwaitExpression).argument;
    if (arg.type === "CallExpression") {
      const ce = arg as acorn.CallExpression;
      if (ce.callee.type === "Identifier") {
        const name = (ce.callee as acorn.Identifier).name;
        if (known.has(name) && name !== "listTools") {
          let argsStatic = false;
          let argsValue: unknown = null;
          if (ce.arguments.length === 0) {
            argsStatic = true;
            argsValue = {};
          } else if (ce.arguments.length === 1 && ce.arguments[0].type === "ObjectExpression") {
            const parsed = literalObjectToJson(ce.arguments[0] as acorn.ObjectExpression);
            if (parsed.ok) {
              argsStatic = true;
              argsValue = parsed.value;
            }
          }
          if (!argsStatic) counters.dynamicArgs += 1;

          const insideLoop = newDepth > 0;
          if (insideLoop) counters.insideLoop += 1;

          const riskArgs = (argsStatic && argsValue !== null ? (argsValue as Record<string, unknown>) : {}) as Record<string, unknown>;
          const riskTier = getRiskTier(name, riskArgs);

          let nestedCallTool: { tool: string; argsStatic: boolean } | undefined;
          if (name === "call_tool" && argsStatic && argsValue && typeof (argsValue as Record<string, unknown>).tool_name === "string") {
            const innerName = String((argsValue as Record<string, unknown>).tool_name);
            const innerArgsField = (argsValue as Record<string, unknown>).args;
            const innerArgsStatic = innerArgsField !== undefined && innerArgsField !== null && typeof innerArgsField === "object";
            nestedCallTool = { tool: innerName, argsStatic: innerArgsStatic };
          }

          calls.push({
            tool: name,
            args: argsStatic ? argsValue : null,
            argsStatic,
            riskTier,
            line: (node as acorn.Node & { loc?: { start: { line: number } } }).loc?.start.line ?? 0,
            insideLoop,
            nestedCallTool,
          });
        }
      }
    }
  }

  for (const key of Object.keys(node)) {
    if (key === "type" || key === "loc" || key === "range" || key === "start" || key === "end") continue;
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object" && "type" in item) {
          walk(item as acorn.Node, newDepth, calls, counters, known);
        }
      }
    } else if (value && typeof value === "object" && "type" in value) {
      walk(value as acorn.Node, newDepth, calls, counters, known);
    }
  }
}

export function extractChainPlan(code: string): ChainPlan {
  if (!code.trim()) return { calls: [] };

  let ast: acorn.Node;
  try {
    ast = acorn.parse(code, {
      sourceType: "script",
      ecmaVersion: 2022,
      allowAwaitOutsideFunction: true,
      allowReturnOutsideFunction: true,
      locations: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { calls: [], dynamicWarning: `parser error: ${msg}` };
  }

  const calls: ChainPlanEntry[] = [];
  const counters = { dynamicArgs: 0, insideLoop: 0 };
  const known = getKnownToolNames();

  walk(ast, 0, calls, counters, known);

  const warnings: string[] = [];
  if (counters.insideLoop > 0) {
    warnings.push(`${counters.insideLoop} call${counters.insideLoop === 1 ? "" : "s"} inside a loop`);
  }
  if (counters.dynamicArgs > 0) {
    warnings.push(`${counters.dynamicArgs} call${counters.dynamicArgs === 1 ? "" : "s"} with dynamic args`);
  }

  return {
    calls,
    ...(warnings.length > 0 && { dynamicWarning: warnings.join("; ") + ". Read the code carefully." }),
  };
}
