import * as acorn from "acorn";

export interface ScanResult {
  safe: boolean;
  violations: string[];
}

function normalizeUnicodeEscapes(code: string): string {
  return code.replace(/\\u([0-9a-fA-F]{4})/g, (_match, hex: string) => {
    const cp = parseInt(hex, 16);
    return cp < 0x80 ? String.fromCharCode(cp) : _match;
  });
}

const BANNED: Array<{ label: string; pattern: RegExp }> = [
  { label: "globalThis",      pattern: /\bglobalThis\b/ },
  { label: "process",         pattern: /\bprocess\b/ },
  { label: "require",         pattern: /\brequire\s*\(/ },
  { label: "dynamic import",  pattern: /\bimport\s*\(/ },
  { label: "fetch",           pattern: /\bfetch\s*\(/ },
  { label: "Bun",             pattern: /\bBun\b/ },
  { label: "__proto__",       pattern: /__proto__/ },
  { label: "prototype chain", pattern: /\.constructor\b/ },
  { label: "Function",        pattern: /\bFunction\b/ },
  { label: "eval",            pattern: /\beval\b/ },
  { label: "WebSocket",       pattern: /\bWebSocket\b/ },
  { label: "EventSource",     pattern: /\bEventSource\b/ },
  { label: "XMLHttpRequest",  pattern: /\bXMLHttpRequest\b/ },
  { label: "Generator",       pattern: /\bGenerator\b/ },
  { label: "AsyncGenerator",  pattern: /\bAsyncGenerator\b/ },
];

const BLOCKED_IDENTIFIERS: Set<string> = new Set([
  "eval", "Function", "arguments",
]);

function checkNode(node: acorn.Node, violations: string[]): void {
  switch (node.type) {
    case "WithStatement":
      violations.push("with-statement");
      return;

    case "LabeledStatement":
      violations.push("labeled-statement");
      return;

    case "ThisExpression":
      violations.push("this-expression");
      return;

    case "Super":
      violations.push("super-expression");
      return;

    case "YieldExpression":
    case "YieldGeneratorExpression":
      violations.push("yield-expression");
      return;

    case "AwaitExpression":
      if ((node as acorn.AwaitExpression).argument.type === "ImportExpression") {
        violations.push("await-import");
      }
      return;

    case "ImportExpression":
      violations.push("import-call");
      return;

    case "TaggedTemplateExpression":
      violations.push("tagged-template-literal");
      return;

    case "Literal":
      if ((node as acorn.Literal).regex) {
        violations.push("regex-literal");
      }
      return;

    case "ClassDeclaration":
    case "ClassExpression":
      violations.push("class-declaration");
      return;

    case "ImportDeclaration":
      violations.push("import-statement");
      return;

    case "ExportNamedDeclaration":
    case "ExportDefaultDeclaration":
    case "ExportAllDeclaration":
      violations.push("export-statement");
      return;

    case "RestElement":
      violations.push("rest-element");
      return;

    case "SpreadElement":
      violations.push("spread-element");
      return;

    case "MetaProperty":
      violations.push("metaproperty");
      return;

    case "MemberExpression": {
      const me = node as acorn.MemberExpression;
      if (me.optional) {
        violations.push("optional-chaining");
        return;
      }
      if (me.computed) {
        violations.push("computed-member-expression");
        return;
      }
      if (me.property.type === "Identifier") {
        const propName = (me.property as acorn.Identifier).name;
        if (propName === "__proto__" || propName === "constructor") {
          violations.push(`${propName}-access`);
        }
      }
      return;
    }

    case "CallExpression": {
      const ce = node as acorn.CallExpression;
      if (ce.callee.type === "ImportExpression") {
        violations.push("import-call");
        return;
      }
      if (ce.callee.type === "Identifier") {
        const fnName = (ce.callee as acorn.Identifier).name;
        if (BLOCKED_IDENTIFIERS.has(fnName)) {
          violations.push(`call:${fnName}`);
          return;
        }
      }
      return;
    }

    case "NewExpression": {
      const ne = node as acorn.NewExpression;
      if (ne.callee.type === "Identifier") {
        const calleeName = (ne.callee as acorn.Identifier).name;
        if (BLOCKED_IDENTIFIERS.has(calleeName)) {
          violations.push(`new:${calleeName}`);
          return;
        }
      }
      return;
    }

    case "Property": {
      const prop = node as acorn.Property;
      if (prop.computed) {
        violations.push("computed-property-key");
        return;
      }
      if (prop.kind === "get" || prop.kind === "set") {
        violations.push("accessor-property");
        return;
      }
      return;
    }

    case "MethodDefinition": {
      const md = node as acorn.MethodDefinition;
      if (md.computed) {
        violations.push("computed-method-key");
        return;
      }
      if (md.kind === "get" || md.kind === "set") {
        violations.push("accessor-method");
        return;
      }
      return;
    }

    case "Identifier":
    case "JSXIdentifier": {
      const id = node as acorn.Identifier;
      if (BLOCKED_IDENTIFIERS.has(id.name)) {
        violations.push(`blocked-identifier:${id.name}`);
      }
      return;
    }

    case "AssignmentExpression": {
      const asn = node as acorn.AssignmentExpression;
      if (asn.left.type === "MemberExpression" && (asn.left as acorn.MemberExpression).computed) {
        violations.push("computed-assignment-target");
      }
      return;
    }

    case "UpdateExpression": {
      const ue = node as acorn.UpdateExpression;
      if (ue.argument.type === "MemberExpression" && (ue.argument as acorn.MemberExpression).computed) {
        violations.push("computed-update-target");
      }
      return;
    }

    case "ForInStatement":
    case "ForOfStatement": {
      const f = node as acorn.ForInStatement | acorn.ForOfStatement;
      if (f.left.type === "MemberExpression" && (f.left as acorn.MemberExpression).computed) {
        violations.push("computed-for-in-of-left");
      }
      return;
    }

    default:
      return;
  }
}

function walkAst(node: acorn.Node, violations: string[]): void {
  checkNode(node, violations);

  for (const key of Object.keys(node)) {
    if (key === "type" || key === "loc" || key === "range" || key === "start" || key === "end") continue;
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object" && "type" in item) {
          walkAst(item as acorn.Node, violations);
        }
      }
    } else if (value && typeof value === "object" && "type" in value) {
      walkAst(value as acorn.Node, violations);
    }
  }
}

function astScan(code: string): string[] {
  const violations: string[] = [];

  let ast: acorn.Node;
  try {
    ast = acorn.parse(code, {
      ecmaVersion: 2022,
      sourceType: "script",
      allowReturnOutsideFunction: true,
      allowAwaitOutsideFunction: true,
    });
  } catch {
    violations.push("parse-error");
    return violations;
  }

  walkAst(ast, violations);
  return violations;
}

export function scanCode(rawCode: string): ScanResult {
  const code = normalizeUnicodeEscapes(rawCode);
  const violations: string[] = [];

  for (const { label, pattern } of BANNED) {
    if (pattern.test(code)) {
      violations.push(label);
    }
  }

  const astViolations = astScan(code);
  violations.push(...astViolations);

  return { safe: violations.length === 0, violations };
}
