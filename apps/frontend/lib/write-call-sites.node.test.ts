import { describe, expect, it } from "vitest";
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
import { entityUpdateVerb, type UpdateVerb } from "./write-verbs";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");
const SOURCE_DIRS = ["components", "hooks", "lib", "app"];

type Finding = { file: string; line: number; message: string };

function lineOf(node: ts.Node, sf: ts.SourceFile): number {
  return sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
}

function stringValue(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    let out = node.head.text;
    for (const span of node.templateSpans) {
      out += "${" + span.expression.getText() + "}" + span.literal.text;
    }
    return out;
  }
  return undefined;
}

function propName(p: ts.ObjectLiteralElement): string | undefined {
  if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
    return p.name.getText();
  }
  return undefined;
}

function objectProp(
  obj: ts.ObjectLiteralExpression,
  name: string,
): ts.PropertyAssignment | ts.ShorthandPropertyAssignment | undefined {
  return obj.properties.find(
    (p): p is ts.PropertyAssignment | ts.ShorthandPropertyAssignment =>
      propName(p) === name,
  );
}

function hasProp(obj: ts.ObjectLiteralExpression, name: string): boolean {
  return obj.properties.some((p) => propName(p) === name);
}

function propInitializer(
  obj: ts.ObjectLiteralExpression,
  name: string,
): ts.Expression | undefined {
  const prop = objectProp(obj, name);
  return prop && ts.isPropertyAssignment(prop) ? prop.initializer : undefined;
}

function literalMethod(
  obj: ts.ObjectLiteralExpression,
):
  | { verb: UpdateVerb; line: number }
  | { dynamic: true; line: number }
  | undefined {
  const prop = objectProp(obj, "method");
  if (!prop) return undefined;
  if (!ts.isPropertyAssignment(prop)) {
    return { dynamic: true, line: prop.getStart() };
  }
  const value = stringValue(prop.initializer);
  if (
    value === "PUT" ||
    value === "PATCH" ||
    value === "POST" ||
    value === "DELETE"
  ) {
    return { verb: value as UpdateVerb, line: prop.getStart() };
  }
  return { dynamic: true, line: prop.getStart() };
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

  const auditWriteEntityCall = (call: ts.CallExpression) => {
    const entity = stringValue(call.arguments[1]);
    if (!entity) return;
    const options = call.arguments[3];
    if (!options || !ts.isObjectLiteralExpression(options)) return;
    if (!hasProp(options, "id") || !hasProp(options, "data")) return;

    const expected = entityUpdateVerb(entity);
    const method = literalMethod(options);
    if (!method) {
      if (expected === "PATCH") {
        findings.push({
          file: fileName,
          line: lineOf(call, sf),
          message: `PATCH-only entity "${entity}" update omits method; pass method: "PATCH"`,
        });
      }
      return;
    }
    if ("dynamic" in method) {
      findings.push({
        file: fileName,
        line: lineOf(call, sf),
        message: `method for "${entity}" must be a literal "PUT"/"PATCH", got a dynamic value`,
      });
      return;
    }
    if (method.verb !== expected) {
      findings.push({
        file: fileName,
        line: lineOf(call, sf),
        message: `entity "${entity}" route is ${expected} but call uses ${method.verb}`,
      });
    }
  };

  const auditEntityFormCall = (call: ts.CallExpression) => {
    const options = call.arguments[0];
    if (!options || !ts.isObjectLiteralExpression(options)) return;
    const entity = stringValue(propInitializer(options, "entity"));
    if (!entity) return;
    if (!hasProp(options, "id")) return;
    const expected = entityUpdateVerb(entity);
    const method = literalMethod(options);
    if (!method) {
      if (expected === "PATCH") {
        findings.push({
          file: fileName,
          line: lineOf(call, sf),
          message: `useEntityForm for PATCH-only entity "${entity}" must pass method: "PATCH"`,
        });
      }
      return;
    }
    if ("dynamic" in method) return;
    if (method.verb !== expected) {
      findings.push({
        file: fileName,
        line: lineOf(call, sf),
        message: `useEntityForm entity "${entity}" route is ${expected} but method is ${method.verb}`,
      });
    }
  };

  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      if (callee === "writeEntity") auditWriteEntityCall(node);
      if (callee === "useEntityForm") auditEntityFormCall(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

function listSourceFiles(dir: string): string[] {
  const out: string[] = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue;
      out.push(...listSourceFiles(full));
    } else if (
      /\.(ts|tsx)$/.test(entry.name) &&
      !/\.test\.(ts|tsx)$/.test(entry.name)
    ) {
      out.push(full);
    }
  }
  return out;
}

describe("write call sites match the backend route verbs", () => {
  const files = SOURCE_DIRS.flatMap((d) =>
    listSourceFiles(path.join(FRONTEND_ROOT, d)),
  );

  it("finds the production source tree to audit", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it("has no PATCH-only update called with PUT or with a missing verb", () => {
    const findings = files.flatMap((file) =>
      auditWriteSource(
        fs.readFileSync(file, "utf8"),
        path.relative(FRONTEND_ROOT, file),
      ),
    );
    expect(findings).toEqual([]);
  });
});

describe("the call-site auditor catches regressions", () => {
  const badPut = `
    writeEntity(url, "chat", scope, { id: "c1", data: { title: "x" }, method: "PUT" });
  `;
  const omitted = `
    writeEntity(url, "triggers", scope, { id: "t1", data: { name: "T" } });
  `;
  const badForm = `
    useEntityForm({ entity: "webhooks", id, method: "PUT", buildPayload: () => ({}) });
  `;
  const good = `
    writeEntity(url, "chat", scope, { id: "c1", data: { title: "x" }, method: "PATCH" });
    writeEntity(url, "agents", scope, { id: "a1", data: body });
    writeEntity(url, "boards/b1/cards", scope, { id: "c1", data: {}, method: "PATCH" });
  `;

  it("flags PUT on a PATCH-only entity", () => {
    expect(auditWriteSource(badPut, "probe.ts")).toHaveLength(1);
  });
  it("flags an omitted verb on a PATCH-only update", () => {
    expect(auditWriteSource(omitted, "probe.ts")).toHaveLength(1);
  });
  it("flags a useEntityForm PATCH entity set to PUT", () => {
    expect(auditWriteSource(badForm, "probe.tsx")).toHaveLength(1);
  });
  it("accepts correct PATCH/PUT/templated-card calls", () => {
    expect(auditWriteSource(good, "probe.ts")).toEqual([]);
  });
});
