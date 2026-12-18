import { describe, expect, it } from "vitest";
import ts from "typescript";
import fs from "node:fs";
import path from "node:path";
import { entityUpdateVerb, PATCH_ONLY_ENTITIES } from "./write-verbs";

// why: derive the backend PATCH surface from server.ts and route files so an omitted PATCH-only route cannot silently fall back to PUT and 404
const FRONTEND_ROOT = path.resolve(import.meta.dirname, "..");
const BACKEND_SRC = path.resolve(FRONTEND_ROOT, "../backend/src");
const SERVER_FILE = path.join(BACKEND_SRC, "server.ts");

function parse(file: string, source: string): ts.SourceFile {
  return ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
}

function literal(node: ts.Node | undefined): string | undefined {
  if (!node) return undefined;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  return undefined;
}

// why: map a mounted router variable to its routes source file
function routerFiles(sf: ts.SourceFile): Map<string, string> {
  const map = new Map<string, string>();
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier) {
      const mod = literal(node.moduleSpecifier);
      const clause = node.importClause;
      if (mod && mod.startsWith("./routes/") && clause?.namedBindings) {
        const file = mod.replace(/^\.\//, "").replace(/\.ts$/, "");
        if (ts.isNamedImports(clause.namedBindings)) {
          for (const spec of clause.namedBindings.elements) {
            const imported = spec.propertyName
              ? spec.propertyName.text
              : spec.name.text;
            const local = spec.name.text;
            map.set(local, path.join(BACKEND_SRC, file + ".ts"));
            void imported;
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return map;
}

// why: read app.route(prefix, router) mounts
function mounts(sf: ts.SourceFile): { prefix: string; router: string }[] {
  const out: { prefix: string; router: string }[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      if (callee.endsWith(".route") && node.arguments.length >= 2) {
        const prefix = literal(node.arguments[0]);
        const router = ts.isIdentifier(node.arguments[1])
          ? node.arguments[1].text
          : undefined;
        if (prefix && router) out.push({ prefix, router });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

function patchPaths(file: string): string[] {
  if (!fs.existsSync(file)) return [];
  const sf = parse(file, fs.readFileSync(file, "utf8"));
  const paths: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      if (callee.endsWith(".patch") && node.arguments[0]) {
        const p = literal(node.arguments[0]);
        if (p) paths.push(p);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return paths;
}

// why: strip org/workspace scope and params so the remaining segments match the frontend entity path
function toFrontendPath(mountPrefix: string, subPath: string): string {
  const scopeWords = new Set(["organizations", "workspaces"]);
  const resource = mountPrefix
    .split("/")
    .filter(Boolean)
    .filter((seg) => !scopeWords.has(seg) && !seg.startsWith(":"));
  const tail = subPath
    .split("/")
    .filter(Boolean)
    .map((seg) => (seg.startsWith(":") ? "x" : seg));
  return [...resource, ...tail].join("/");
}

type BackendPatchRoute = { file: string; route: string; frontendPath: string };

function backendPatchRoutes(): BackendPatchRoute[] {
  const serverSource = fs.readFileSync(SERVER_FILE, "utf8");
  const serverSf = parse(SERVER_FILE, serverSource);
  const files = routerFiles(serverSf);
  const routes: BackendPatchRoute[] = [];
  for (const mount of mounts(serverSf)) {
    const file = files.get(mount.router);
    if (!file) continue;
    for (const route of patchPaths(file)) {
      routes.push({
        file: path.relative(BACKEND_SRC, file),
        route: `${mount.prefix}${route}`,
        frontendPath: toFrontendPath(mount.prefix, route),
      });
    }
  }
  return routes;
}

describe("frontend verb table matches registered backend PATCH routes", () => {
  const routes = backendPatchRoutes();

  it("discovers the known PATCH surface", () => {
    // why: fail loudly if the extractor ever silently finds no routes
    expect(routes.length).toBeGreaterThanOrEqual(8);
  });

  it("classifies every backend PATCH route as PATCH", () => {
    const failures = routes
      .filter((r) => entityUpdateVerb(r.frontendPath) !== "PATCH")
      .map(
        (r) =>
          `${r.file} ${r.route} -> frontend "${r.frontendPath}" resolved to ${entityUpdateVerb(r.frontendPath)}`,
      );
    expect(failures).toEqual([]);
  });

  it("has a backend PATCH route for every PATCH-only table entity", () => {
    const resources = new Set(
      routes.map((r) => r.frontendPath.split("/", 1)[0]),
    );
    const missing = Object.keys(PATCH_ONLY_ENTITIES).filter(
      (entity) => !resources.has(entity),
    );
    expect(missing).toEqual([]);
  });
});
