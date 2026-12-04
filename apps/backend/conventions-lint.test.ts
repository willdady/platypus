import { beforeAll, describe, expect, it } from "vitest";
import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import path from "node:path";

const APP_ROOT = import.meta.dirname;
const ROUTE_FILE = path.join(APP_ROOT, "src", "routes", "probe.ts");
const TEST_FILE = path.join(APP_ROOT, "src", "routes", "probe.test.ts");
const VALIDATE_FILE = path.join(APP_ROOT, "src", "validate.ts");

const PROBES = [
  {
    name: "a `message` key on a 4xx",
    file: ROUTE_FILE,
    source: `
import { Hono } from "hono";
new Hono().get("/", (c) => c.json({ message: "Not found" }, 404));
`,
    rule: "no-restricted-syntax",
    message:
      "A 4xx/5xx body carries `error`, never `message`: c.json({ error }, status).",
  },
  {
    name: "a `success` key in a response",
    file: ROUTE_FILE,
    source: `
import { Hono } from "hono";
new Hono().delete("/", (c) => c.json({ success: true }));
`,
    rule: "no-restricted-syntax",
    message:
      "No `success` key in a response: a 2xx with nothing to return is { message }, a failure is { error }.",
  },
  {
    name: "a bodiless 204",
    file: ROUTE_FILE,
    source: `
import { Hono } from "hono";
new Hono().delete("/", (c) => c.body(null, 204));
`,
    rule: "no-restricted-syntax",
    message:
      "A delete or action with nothing to return answers 200 { message }, not a bodiless 204.",
  },
  {
    name: "sValidator imported outside src/validate.ts",
    file: ROUTE_FILE,
    source: `
import { sValidator } from "@hono/standard-validator";
export const v = sValidator;
`,
    rule: "no-restricted-imports",
    message:
      "'@hono/standard-validator' import is restricted from being used. Use validate(target, schema) from src/validate.ts: sValidator's failure body adds `success` and echoes the request.",
  },
  {
    name: "a focused test",
    file: TEST_FILE,
    source: `
import { it } from "vitest";
it.only("runs alone", () => {});
`,
    rule: "vitest/no-focused-tests",
    message: "Focused tests are not allowed",
  },
  {
    name: "a skipped test",
    file: TEST_FILE,
    source: `
import { it } from "vitest";
it.skip("never runs", () => {});
`,
    rule: "vitest/no-disabled-tests",
    message:
      "Disabled test - if you want to skip a test temporarily, use .todo() instead",
  },
];

describe("backend convention lint rules", () => {
  let eslint: ESLint;

  beforeAll(() => {
    eslint = new ESLint({
      cwd: APP_ROOT,
      overrideConfig: {
        files: ["**/*.ts"],
        ...tseslint.configs.disableTypeChecked,
      },
    });
  });

  async function messages(source: string, filePath: string, rule: string) {
    const [result] = await eslint.lintText(source, { filePath });
    return result.messages
      .filter(({ ruleId }) => ruleId === rule)
      .map(({ message }) => message);
  }

  it.each(PROBES)(
    "fails $name",
    async ({ source, file, rule, message }) => {
      expect(await messages(source, file, rule)).toEqual([message]);
    },
    60_000,
  );

  it("lets src/validate.ts wrap sValidator", async () => {
    const source = `
import { sValidator } from "@hono/standard-validator";
export const v = sValidator;
`;
    expect(
      await messages(source, VALIDATE_FILE, "no-restricted-imports"),
    ).toEqual([]);
  });

  it("allows a 4xx `error` and a 2xx `message`", async () => {
    const source = `
import { Hono } from "hono";
new Hono()
  .get("/", (c) => c.json({ error: "Not found" }, 404))
  .delete("/", (c) => c.json({ message: "Board deleted" }));
`;
    expect(await messages(source, ROUTE_FILE, "no-restricted-syntax")).toEqual(
      [],
    );
  });
});
