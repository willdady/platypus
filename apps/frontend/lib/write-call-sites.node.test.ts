import { describe, expect, it } from "vitest";
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
import { entityUpdateVerb } from "./write-verbs";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");
const SOURCE_DIRS = ["components", "hooks", "lib", "app"];

type Finding = { file: string; line: number; message: string };
type Verb = "PUT" | "PATCH" | "POST" | "DELETE";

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

type MethodValue =
  | { kind: "absent" }
  | { kind: "literal"; verb: Verb }
  | { kind: "conditional"; verbs: Verb[] }
  | { kind: "dynamic" };

const VERBS: Verb[] = ["PUT", "PATCH", "POST", "DELETE"];

function asVerb(value: string | undefined): Verb | undefined {
  return value && (VERBS as string[]).includes(value)
    ? (value as Verb)
    : undefined;
}

// why: resolve an identifier name to a literal/conditional const or a verb-union parameter type
function resolveName(
  name: string,
  sf: ts.SourceFile,
): ts.Expression | ts.TypeNode | undefined {
  let match: ts.Expression | ts.TypeNode | undefined;
  const visit = (n: ts.Node) => {
    if (match) return;
    if (ts.isVariableDeclaration(n) && n.name.getText(sf) === name) {
      if (n.initializer) match = n.initializer;
    } else if (ts.isParameter(n) && n.name.getText(sf) === name && n.type) {
      match = n.type;
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return match;
}

// why: an identifier may alias a literal/conditional const or a verb-union parameter
function resolveMethodExpression(
  init: ts.Expression,
  sf: ts.SourceFile,
): ts.Expression | ts.TypeNode | undefined {
  if (ts.isIdentifier(init)) return resolveName(init.text, sf);
  return init;
}

function methodValue(
  obj: ts.ObjectLiteralExpression,
  sf: ts.SourceFile,
): MethodValue {
  const prop = objectProp(obj, "method");
  if (!prop) return { kind: "absent" };
  let resolved: ts.Expression | ts.TypeNode | undefined;
  if (ts.isPropertyAssignment(prop)) {
    resolved = resolveMethodExpression(prop.initializer, sf);
  } else if (ts.isShorthandPropertyAssignment(prop)) {
    resolved = resolveName(prop.name.text, sf);
  }
  if (!resolved) return { kind: "dynamic" };

  if (ts.isUnionTypeNode(resolved)) {
    const verbs = resolved.types
      .map((t) =>
        ts.isLiteralTypeNode(t) ? stringValue(t.literal) : stringValue(t),
      )
      .filter((v): v is Verb => Boolean(v))
      .map((v) => asVerb(v))
      .filter((v): v is Verb => Boolean(v));
    if (verbs.length === resolved.types.length && verbs.length > 0) {
      return { kind: "literal", verb: verbs[0] };
    }
    return { kind: "dynamic" };
  }

  const literal = asVerb(stringValue(resolved));
  if (literal) return { kind: "literal", verb: literal };
  if (ts.isConditionalExpression(resolved)) {
    const verbs = [
      asVerb(stringValue(resolved.whenTrue)),
      asVerb(stringValue(resolved.whenFalse)),
    ].filter((v): v is Verb => Boolean(v));
    if (verbs.length === 2) return { kind: "conditional", verbs };
  }
  return { kind: "dynamic" };
}

// why: options may be a literal, an aliased identifier, or a conditional of literals (provider-form)
function resolveOptionObjects(
  node: ts.Expression | undefined,
  sf: ts.SourceFile,
): ts.ObjectLiteralExpression[] {
  if (!node) return [];
  const collect = (expr: ts.Expression): ts.ObjectLiteralExpression[] => {
    if (ts.isObjectLiteralExpression(expr)) return [expr];
    if (ts.isConditionalExpression(expr))
      return [...collect(expr.whenTrue), ...collect(expr.whenFalse)];
    return [];
  };
  if (ts.isObjectLiteralExpression(node)) return [node];
  if (ts.isIdentifier(node)) {
    const out: ts.ObjectLiteralExpression[] = [];
    const visit = (n: ts.Node) => {
      if (
        ts.isVariableDeclaration(n) &&
        n.name.getText(sf) === node.text &&
        n.initializer
      ) {
        out.push(...collect(n.initializer));
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return out;
  }
  return collect(node);
}

function auditVerbOptions(args: {
  file: string;
  sf: ts.SourceFile;
  call: ts.CallExpression;
  options: ts.ObjectLiteralExpression;
  entityNode?: ts.Expression;
  explicitUrl?: boolean;
}): Finding[] {
  const { file, sf, call, options, entityNode, explicitUrl } = args;
  const line = lineOf(call, sf);
  const findings: Finding[] = [];
  const method = methodValue(options, sf);

  if (explicitUrl) {
    if (method.kind === "absent") {
      findings.push({
        file,
        line,
        message: "writeAt requires an explicit method",
      });
    } else if (method.kind === "dynamic") {
      findings.push({
        file,
        line,
        message:
          "writeAt method must be a literal verb, all-literal conditional, or verb-union parameter",
      });
    }
    return findings;
  }

  const entityText = stringValue(entityNode);
  const isStaticLiteral =
    Boolean(entityNode) &&
    (ts.isStringLiteral(entityNode as ts.Node) ||
      ts.isNoSubstitutionTemplateLiteral(entityNode as ts.Node));
  const dynamicEntity = !isStaticLiteral;

  if (dynamicEntity) {
    if (method.kind === "absent") {
      findings.push({
        file,
        line,
        message:
          "writeEntity with a dynamic entity must pass an explicit literal method",
      });
    } else if (method.kind === "dynamic") {
      findings.push({
        file,
        line,
        message: "method for a dynamic entity must be a literal verb",
      });
    }
    return findings;
  }

  const expected = entityUpdateVerb(entityText as string);
  if (method.kind === "literal") {
    if (
      (method.verb === "PUT" || method.verb === "PATCH") &&
      method.verb !== expected
    ) {
      findings.push({
        file,
        line,
        message: `entity "${entityText}" route is ${expected} but call uses ${method.verb}`,
      });
    }
  } else if (method.kind === "dynamic") {
    findings.push({
      file,
      line,
      message: `method for "${entityText}" must be a literal "PUT"/"PATCH"`,
    });
  }
  // why: absent method is correct because entityUpdateVerb resolves it at runtime
  return findings;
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
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);

      if (callee === "writeEntity" && node.arguments.length >= 4) {
        for (const options of resolveOptionObjects(node.arguments[3], sf)) {
          // why: id+data is an update; id alone is DELETE and data alone is POST
          if (hasProp(options, "id") && hasProp(options, "data")) {
            findings.push(
              ...auditVerbOptions({
                file: fileName,
                sf,
                call: node,
                options,
                entityNode: node.arguments[1],
              }),
            );
          }
        }
      }

      if (callee === "useEntityForm" && node.arguments.length >= 1) {
        for (const options of resolveOptionObjects(node.arguments[0], sf)) {
          if (hasProp(options, "id")) {
            findings.push(
              ...auditVerbOptions({
                file: fileName,
                sf,
                call: node,
                options,
                entityNode: propInitializer(options, "entity"),
              }),
            );
          }
        }
      }

      if (callee === "writeAt" && node.arguments.length >= 2) {
        for (const options of resolveOptionObjects(node.arguments[1], sf)) {
          findings.push(
            ...auditVerbOptions({
              file: fileName,
              sf,
              call: node,
              options,
              explicitUrl: true,
            }),
          );
        }
      }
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

  it("has no mismatched or unverifiable update verb", () => {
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
  const dynamicEntityNoMethod = `
    writeEntity(url, entity, scope, { id: "t1", data: { enabled: true } });
  `;
  const dynamicEntityWithMethod = `
    writeEntity(url, entity, scope, { id: "t1", data: { enabled: true }, method: "PATCH" });
  `;
  const deleteOnly = `
    writeEntity(url, "chat", scope, { id: "c1" });
  `;
  const badForm = `
    useEntityForm({ entity: "webhooks", id, method: "PUT", buildPayload: () => ({}) });
  `;
  const good = `
    writeEntity(url, "chat", scope, { id: "c1", data: { title: "x" }, method: "PATCH" });
    writeEntity(url, "agents", scope, { id: "a1", data: body });
    writeEntity(url, "boards/b1/cards", scope, { id: "c1", data: {}, method: "PATCH" });
    writeAt(url, { method: "PUT", data });
    writeAt(url, { method: pinned ? "PUT" : "DELETE" });
  `;

  it("flags PUT on a PATCH-only entity", () => {
    expect(auditWriteSource(badPut, "probe.ts")).toHaveLength(1);
  });
  it("accepts an omitted verb on a PATCH-only entity (runtime derives it)", () => {
    expect(auditWriteSource(omitted, "probe.ts")).toEqual([]);
  });
  it("requires an explicit method for a dynamic entity", () => {
    expect(auditWriteSource(dynamicEntityNoMethod, "probe.ts")).toHaveLength(1);
    expect(auditWriteSource(dynamicEntityWithMethod, "probe.ts")).toEqual([]);
  });
  it("does not apply the update verb rule to id-only deletes", () => {
    expect(auditWriteSource(deleteOnly, "probe.ts")).toEqual([]);
  });
  it("flags a useEntityForm PATCH entity set to PUT", () => {
    expect(auditWriteSource(badForm, "probe.tsx")).toHaveLength(1);
  });
  it("accepts correct verbs and writeAt literals/conditionals", () => {
    expect(auditWriteSource(good, "probe.ts")).toEqual([]);
  });
});
