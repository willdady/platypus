import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  MAX_PLUGIN_NAME_LENGTH,
  MAX_PLUGIN_TOOL_NAME_LENGTH,
  OLDEST_SUPPORTED_API_VERSION,
  PLUGIN_API_VERSION,
} from "@platypuschat/plugin-sdk";

const checker = fileURLToPath(new URL("./cli.js", import.meta.url));
const scaffolder = fileURLToPath(
  new URL("../create-platypus-plugin/cli.js", import.meta.url),
);

function run(cli, cwd, ...args) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 10_000,
  });
  if (result.error) throw result.error;
  return result;
}

test("scaffolds a Plugin package with a published build entry", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "platypus-plugin-create-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));

  const name = "example-plugin";
  const result = run(scaffolder, cwd, name);
  assert.equal(result.status, 0, result.stderr);
  const packageFile = join(cwd, name, "package.json");
  const original = readFileSync(packageFile, "utf8");
  const manifest = JSON.parse(original);
  assert.equal(manifest.name, name);
  assert.equal(manifest.publishConfig.exports["."].import, "./dist/index.js");
  assert.match(manifest.dependencies["@platypuschat/plugin-sdk"], /^\d/);

  assert.equal(run(scaffolder, cwd, name).status, 1);
  assert.equal(readFileSync(packageFile, "utf8"), original);
  assert.equal(run(scaffolder, cwd, "../outside").status, 1);
});

test("checks the shared Plugin API window and third-party names", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "platypus-plugin-check-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const entry = "built plugin.mjs";
  const name = "a".repeat(MAX_PLUGIN_NAME_LENGTH);
  const tool = "b".repeat(MAX_PLUGIN_TOOL_NAME_LENGTH);
  const toolSet = {
    id: "example",
    name: "Example",
    category: "Examples",
    description: "An example Tool set.",
    tools: { [tool]: {} },
  };
  const valid = {
    name,
    version: "0.1.0",
    apiVersion: OLDEST_SUPPORTED_API_VERSION,
    contributes: { toolSets: [toolSet] },
  };
  const check = (source) => {
    writeFileSync(join(cwd, entry), `export const plugin = ${source};`);
    return run(checker, cwd, "check", entry);
  };

  const accepted = check(JSON.stringify(valid));
  assert.equal(accepted.status, 0, accepted.stderr);
  const factory = check(`{
    ...${JSON.stringify(valid)},
    apiVersion: ${PLUGIN_API_VERSION},
    contributes: { toolSets: [{
      ...${JSON.stringify(toolSet)},
      tools() { throw new Error("factory ran"); },
    }] }
  }`);
  assert.equal(factory.status, 0, factory.stderr);
  assert.match(factory.stdout, /checked during Chat turns/);

  const cases = [
    [{ name: "@platypus/example" }, /url-safe slug/],
    [{ name: `${name}a` }, /over the cap/],
    [{ apiVersion: PLUGIN_API_VERSION + 1 }, /needs API/],
    [{ apiVersion: OLDEST_SUPPORTED_API_VERSION - 1 }, /oldest core supports/],
    [
      {
        contributes: {
          toolSets: [{ ...toolSet, tools: { [`${tool}b`]: {} } }],
        },
      },
      /cap for a third-party tool name/,
    ],
    [
      {
        contributes: { toolSets: [{ ...toolSet, tools: { "has.a.dot": {} } }] },
      },
      /not a callable tool name/,
    ],
  ];
  for (const [override, message] of cases) {
    const rejected = check(JSON.stringify({ ...valid, ...override }));
    assert.equal(rejected.status, 1, rejected.stderr);
    assert.match(rejected.stderr, message);
  }
});
