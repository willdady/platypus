import { describe, expect, it } from "vitest";
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";

// why: writeEntity has no method option, so writeAt is the only verb bypass; it may hit sub-resources (pin, move, active-leaf) but not an entity collection or item built with scopedUrl

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");
const SOURCE_DIRS = ["components", "hooks", "lib", "app"];
const UPDATE_VERBS = new Set(["PUT", "PATCH"]);

type Finding = { file: string; line: number; message: string };

function text(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    return (
      node.head.text +
      node.templateSpans.map((s) => "${x}" + s.literal.text).join("")
    );
  }
  return undefined;
}

function initializerOf(
  name: string,
  sf: ts.SourceFile,
): ts.Expression | undefined {
  let found: ts.Expression | undefined;
  const visit = (n: ts.Node) => {
    if (found) return;
    if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === name
    ) {
      found = n.initializer;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

function resolve(node: ts.Expression, sf: ts.SourceFile): ts.Expression {
  return ts.isIdentifier(node) ? (initializerOf(node.text, sf) ?? node) : node;
}

// why: an entity collection is one segment ("sessions"), an item is "sessions/${id}"
function entityPath(url: ts.Expression, sf: ts.SourceFile): string | undefined {
  const call = resolve(url, sf);
  if (!ts.isCallExpression(call) || call.expression.getText(sf) !== "scopedUrl")
    return undefined;
  const p = text(call.arguments[1]);
  return p && /^[^/$]+(\/\$\{x\})?$/.test(p) ? p : undefined;
}

function updateVerbs(options: ts.Expression, sf: ts.SourceFile): string[] {
  const obj = resolve(options, sf);
  if (!ts.isObjectLiteralExpression(obj)) return [];
  const prop = obj.properties.find(
    (p): p is ts.PropertyAssignment =>
      ts.isPropertyAssignment(p) && p.name.getText(sf) === "method",
  );
  if (!prop) return [];
  const value = prop.initializer;
  const branches = ts.isConditionalExpression(value)
    ? [value.whenTrue, value.whenFalse]
    : [value];
  return branches
    .map((b) => text(b))
    .filter((v): v is string => v !== undefined && UPDATE_VERBS.has(v));
}

export function auditWriteSource(source: string, fileName: string): Finding[] {
  const sf = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const findings: Finding[] = [];
  const visit = (node: ts.Node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(sf) === "writeAt" &&
      node.arguments.length >= 2
    ) {
      const entity = entityPath(node.arguments[0], sf);
      const verbs = updateVerbs(node.arguments[1], sf);
      if (entity && verbs.length > 0) {
        findings.push({
          file: fileName,
          line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
          message: `writeAt ${verbs.join("/")} to entity URL "${entity}": use writeEntity so the verb comes from the route table`,
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

function listSourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "node_modules" ? [] : listSourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name)
      ? [full]
      : [];
  });
}

describe("writeAt does not bypass the route verb table", () => {
  const files = SOURCE_DIRS.flatMap((d) =>
    listSourceFiles(path.join(FRONTEND_ROOT, d)),
  );

  it("finds the production source tree to audit", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("has no writeAt update to an entity URL", () => {
    const findings = files.flatMap((file) =>
      auditWriteSource(
        fs.readFileSync(file, "utf8"),
        path.relative(FRONTEND_ROOT, file),
      ),
    );
    expect(findings).toEqual([]);
  });
});

describe("the writeAt auditor catches regressions", () => {
  it.each([
    [
      "item PUT",
      'writeAt(scopedUrl(url, `sessions/${id}`, scope), { method: "PUT", data });',
    ],
    [
      "item PATCH via const URL",
      'const u = scopedUrl(url, `triggers/${id}`, scope); writeAt(u, { method: "PATCH", data });',
    ],
    [
      "collection PUT via conditional",
      'writeAt(scopedUrl(url, "agents", scope), { method: x ? "PUT" : "DELETE" });',
    ],
  ])("flags %s", (_name, src) => {
    expect(auditWriteSource(src, "probe.ts")).toHaveLength(1);
  });

  it.each([
    [
      "a sub-resource",
      'writeAt(scopedUrl(url, `agents/${id}/pin`, scope), { method: pinned ? "PUT" : "DELETE" });',
    ],
    [
      "an item DELETE",
      'writeAt(scopedUrl(url, `sessions/${id}`, scope), { method: "DELETE" });',
    ],
    [
      "a non-scoped URL",
      'writeAt(`${agentSessionUrl}/active-leaf`, { method: "PUT", data });',
    ],
  ])("allows %s", (_name, src) => {
    expect(auditWriteSource(src, "probe.ts")).toEqual([]);
  });
});
