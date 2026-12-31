import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const APP_ROOT = path.dirname(fileURLToPath(import.meta.url));
const TOOLTIP_PRIMITIVE = path.join(
  APP_ROOT,
  "components",
  "ui",
  "tooltip.tsx",
);

function tsxFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry === ".next") continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) found.push(...tsxFiles(full));
    else if (full.endsWith(".tsx") && !full.endsWith(".test.tsx"))
      found.push(full);
  }
  return found;
}

describe("tooltip delay", () => {
  it("is only set by the shared Tooltip primitive", () => {
    const overrides: string[] = [];

    for (const file of [
      ...tsxFiles(path.join(APP_ROOT, "app")),
      ...tsxFiles(path.join(APP_ROOT, "components")),
    ]) {
      if (file === TOOLTIP_PRIMITIVE) continue;
      const source = readFileSync(file, "utf8");
      if (!/delayDuration/.test(source)) continue;
      const sf = ts.createSourceFile(
        file,
        source,
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      const visit = (node: ts.Node) => {
        if (
          (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
          node.attributes.properties.some(
            (p) => ts.isJsxAttribute(p) && p.name.getText() === "delayDuration",
          )
        ) {
          const { line } = sf.getLineAndCharacterOfPosition(node.getStart());
          overrides.push(`${path.relative(APP_ROOT, file)}:${line + 1}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }

    expect(overrides).toEqual([]);
  });
});
