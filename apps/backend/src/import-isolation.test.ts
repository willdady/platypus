import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const importLoadsNoneOf = (relativePath: string, banned: string[]) => {
  const url = new URL(relativePath, import.meta.url).href;
  const script = `
import { registerHooks } from "node:module";
const loaded = [];
registerHooks({
  resolve(specifier, context, nextResolve) {
    loaded.push(specifier);
    return nextResolve(specifier, context);
  },
});
await import(${JSON.stringify(url)});
const banned = ${JSON.stringify(banned)};
const hit = loaded.find((specifier) =>
  banned.some((name) => specifier === name || specifier.startsWith(name + "/")),
);
if (hit) {
  console.error("loaded banned module: " + hit);
  process.exit(1);
}
process.exit(0);
`;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      cwd: fileURLToPath(new URL("..", import.meta.url)),
      env: {
        ...process.env,
        ALLOWED_ORIGINS: "http://localhost:3000",
        DATABASE_URL: "postgres://postgres:postgres@localhost:5432/platypus",
        BETTER_AUTH_URL: "http://localhost:4001",
        FRONTEND_URL: "http://localhost:3000",
      },
      encoding: "utf8",
    },
  );
  expect(result.status, result.stderr || result.stdout).toBe(0);
};

describe("module import isolation", () => {
  it("importing the errors module does not load Sharp", () => {
    importLoadsNoneOf("./errors.ts", ["sharp"]);
  });

  it("importing the sandbox backends route does not load dockerode", () => {
    importLoadsNoneOf("./routes/sandbox-backends.ts", ["dockerode"]);
  });
});
