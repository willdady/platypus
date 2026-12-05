import { defineConfig, globalIgnores } from "eslint/config";
import { baseConfig } from "../../eslint.config.base.mjs";

const DIRECTIVE = /^\s*(eslint-|@ts-|prettier-ignore|global\s)|^\/\s*</;

const noComments = {
  meta: { type: "suggestion", schema: [] },
  create(context) {
    return {
      Program() {
        for (const c of context.sourceCode.getAllComments()) {
          if (DIRECTIVE.test(c.value)) continue;
          if (c.type === "Line" && /^ why: \S/.test(c.value)) continue;
          context.report({
            loc: c.loc,
            message:
              'Comments are banned in apps/backend except directives and a one-line "// why: …".',
          });
        }
      },
    };
  },
};

const eslintConfig = defineConfig([
  globalIgnores(["drizzle/**", ".turbo/**", "dist/**"]),

  ...baseConfig(import.meta.dirname),

  {
    plugins: { local: { rules: { "no-comments": noComments } } },
    rules: {
      "local/no-comments": "error",
    },
  },

  {
    files: ["src/**/*.ts"],
    ignores: ["**/*.test.ts", "**/*.test-fixtures.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='json'][arguments.1.value>=400] > ObjectExpression > Property[key.name='message']",
          message:
            "A 4xx/5xx body carries `error`, never `message`: c.json({ error }, status).",
        },
        {
          selector:
            "CallExpression[callee.property.name='json'] > ObjectExpression > Property[key.name='success']",
          message:
            "No `success` key in a response: a 2xx with nothing to return is { message }, a failure is { error }.",
        },
        {
          selector:
            "CallExpression[callee.property.name='body'][arguments.0.value=null][arguments.1.value=204]",
          message:
            "A delete or action with nothing to return answers 200 { message }, not a bodiless 204.",
        },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@hono/standard-validator",
              message:
                "Use validate(target, schema) from src/validate.ts: sValidator's failure body adds `success` and echoes the request.",
            },
          ],
        },
      ],
    },
  },

  {
    files: ["src/validate.ts"],
    rules: { "no-restricted-imports": "off" },
  },

  {
    files: ["src/routes/**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Identifier[name='mockDb']",
          message:
            "Seed rows with seedDb() instead of stubbing the chainable mockDb.",
        },
        {
          selector: "Identifier[name=/^mock(Resolved|Rejected)ValueOnce$/]",
          message:
            "Seed rows with seedDb() instead of stubbing results in call order; fail a query with onQuery and dbError().",
        },
      ],
    },
  },

  {
    files: [
      "**/*.test.ts",
      "**/*.test-fixtures.ts",
      "src/test-utils.ts",
      "src/test-mocks.ts",
      "src/fake-db.ts",
      "src/test-setup.ts",
      "vitest.config.ts",
      "vitest.pg.config.ts",
    ],
    languageOptions: {
      parserOptions: {
        projectService: false,
        project: "./tsconfig.test.json",
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
]);

export default eslintConfig;
