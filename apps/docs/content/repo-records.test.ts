/**
 * Format checks for the repository's decision records: `docs/adr/` and
 * `.out-of-scope/`. Neither is published, but maintainers read both as
 * the record of what was decided, so a malformed one misleads quietly.
 *
 * It lives in the docs package because that package's tests already run in
 * the CI gate and already read repository files. Both directories are declared
 * as inputs in `apps/docs/turbo.json`; a new directory read here must be added
 * there too, or turbo replays a cached pass over stale input.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const REPO_ROOT = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
);

const read = (repoRelativePath: string): string =>
  readFileSync(join(REPO_ROOT, repoRelativePath), "utf8").replace(
    /\r\n/g,
    "\n",
  );

const markdownIn = (dir: string): string[] =>
  readdirSync(join(REPO_ROOT, dir))
    .filter((name) => name.endsWith(".md"))
    .sort();

const expectNoViolations = (violations: string[]) => {
  expect(violations.join("\n\n"), "record format violations").toBe("");
};

// --- docs/adr ----------------------------------------------------------------

const ADR_DIR = "docs/adr";
const ADR_README = `${ADR_DIR}/README.md`;
const ADR_FILENAME = /^(\d{4})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

type Adr = {
  file: string;
  number: number;
  frontmatter: Map<string, string>;
  body: string;
};

const parseAdr = (file: string): Adr => {
  const content = read(`${ADR_DIR}/${file}`);
  const frontmatter = new Map<string, string>();
  let body = content;
  const block = content.match(/^---\n([\s\S]*?)\n---\n/);
  if (block) {
    for (const line of block[1].split("\n")) {
      const pair = line.match(/^([\w-]+):\s*(.*)$/);
      if (pair) frontmatter.set(pair[1], pair[2].trim());
    }
    body = content.slice(block[0].length);
  }
  return { file, number: Number(file.slice(0, 4)), frontmatter, body };
};

/**
 * The status vocabulary, read from the README's table rather than restated, so
 * adding a status is one edit. `NNNN` in a row stands for an ADR number.
 */
const statusPatterns = (): RegExp[] => {
  const section = read(ADR_README)
    .split(/^## Status vocabulary$/m)[1]
    ?.split(/^## /m)[0];
  if (!section)
    throw new Error(`${ADR_README} has no "## Status vocabulary" section.`);
  const statuses = [...section.matchAll(/^\|\s*`([^`]+)`\s*\|/gm)].map(
    (m) => m[1],
  );
  if (statuses.length === 0) {
    throw new Error(
      `${ADR_README} "Status vocabulary" lists no statuses; every check below would fail.`,
    );
  }
  return statuses.map(
    (status) =>
      new RegExp(
        `^${status.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace("NNNN", "(\\d{4})")}$`,
      ),
  );
};

describe("ADRs", () => {
  const files = markdownIn(ADR_DIR).filter((name) => name !== "README.md");
  const adrs = files.filter((file) => ADR_FILENAME.test(file)).map(parseAdr);
  const numbers = new Set(adrs.map((adr) => adr.number));

  it("finds the ADRs", () => {
    expect(adrs.length).toBeGreaterThan(0);
  });

  it("names every file NNNN-kebab-slug.md", () => {
    expectNoViolations(
      files
        .filter((file) => !ADR_FILENAME.test(file))
        .map(
          (file) =>
            `${ADR_DIR}/${file} is not named \`NNNN-kebab-slug.md\`.\nSource of truth: ${ADR_README}.`,
        ),
    );
  });

  it("numbers them uniquely and without gaps", () => {
    const violations: string[] = [];
    const seen = new Map<number, string>();
    for (const adr of adrs) {
      const earlier = seen.get(adr.number);
      if (earlier)
        violations.push(
          `${ADR_DIR}/${adr.file} reuses number ${adr.file.slice(0, 4)} from ${earlier}. Take the highest existing number and increment.`,
        );
      seen.set(adr.number, adr.file);
    }
    for (let n = 1; n <= Math.max(...numbers); n += 1) {
      if (!numbers.has(n))
        violations.push(
          `No ADR is numbered ${String(n).padStart(4, "0")}. ADRs are never deleted: a dropped decision is marked \`deprecated\`.`,
        );
    }
    expectNoViolations(violations);
  });

  it("opens each with a # title", () => {
    expectNoViolations(
      adrs
        .filter((adr) => !/^\s*# \S/.test(adr.body))
        .map(
          (adr) =>
            `${ADR_DIR}/${adr.file} does not open with a \`# Title\` after its frontmatter.`,
        ),
    );
  });

  it("gives each a status from the README vocabulary", () => {
    const patterns = statusPatterns();
    const violations: string[] = [];
    for (const adr of adrs) {
      const where = `${ADR_DIR}/${adr.file}`;
      const status = adr.frontmatter.get("status");
      if (!status) {
        violations.push(
          `${where} has no \`status\` in its frontmatter.\nSource of truth: ${ADR_README} "Status vocabulary".`,
        );
        continue;
      }
      const match = patterns
        .map((pattern) => status.match(pattern))
        .find(Boolean);
      if (!match) {
        violations.push(
          `${where} has status \`${status}\`, which ${ADR_README} "Status vocabulary" does not define.`,
        );
        continue;
      }
      const target = match[1];
      if (
        target !== undefined &&
        (!numbers.has(Number(target)) || Number(target) === adr.number)
      ) {
        violations.push(
          `${where} has status \`${status}\`, but ${target} is not another ADR.`,
        );
      }
      if (
        status === "accepted-pending-implementation" &&
        !adr.frontmatter.get("implemented-by")
      ) {
        violations.push(
          `${where} is \`accepted-pending-implementation\` with no \`implemented-by\` key naming the issue or PR that builds it.\nSource of truth: ${ADR_README}.`,
        );
      }
    }
    expectNoViolations(violations);
  });
});

// --- .out-of-scope -----------------------------------------------------------

const OUT_OF_SCOPE_DIR = ".out-of-scope";
const OUT_OF_SCOPE_FORMAT = `${OUT_OF_SCOPE_DIR}/README.md`;

describe(".out-of-scope records", () => {
  const records = markdownIn(OUT_OF_SCOPE_DIR)
    .filter((name) => name !== "README.md")
    .map((file) => ({
      file: `${OUT_OF_SCOPE_DIR}/${file}`,
      content: read(`${OUT_OF_SCOPE_DIR}/${file}`),
    }));

  it("finds the records", () => {
    expect(records.length).toBeGreaterThan(0);
  });

  it("opens each with a # title", () => {
    expectNoViolations(
      records
        .filter(({ content }) => !/^# \S/.test(content))
        .map(
          ({ file }) =>
            `${file} does not open with a \`# Title\`.\nSource of truth: ${OUT_OF_SCOPE_FORMAT}.`,
        ),
    );
  });

  it("lists the requests each rejection answers", () => {
    // Each new matching request is appended here, so the section must exist
    // and say something, even if only that no request was recorded.
    expectNoViolations(
      records
        .filter(({ content }) => {
          const section = content
            .split(/^## Prior requests$/m)[1]
            ?.split(/^## /m)[0];
          return !section || section.trim() === "";
        })
        .map(
          ({ file }) =>
            `${file} has no non-empty \`## Prior requests\` section.\nSource of truth: ${OUT_OF_SCOPE_FORMAT}.`,
        ),
    );
  });

  it("cites code by symbol, never by line number", () => {
    const violations: string[] = [];
    for (const { file, content } of records) {
      content.split("\n").forEach((line, index) => {
        const match = line.match(/[\w-]+\.(?:[cm]?[jt]sx?|sql|ya?ml|json):\d+/);
        if (match) {
          violations.push(
            `${file}:${index + 1} cites \`${match[0]}\`. Line numbers rot within weeks; name the function, constant or test instead.`,
          );
        }
      });
    }
    expectNoViolations(violations);
  });
});
