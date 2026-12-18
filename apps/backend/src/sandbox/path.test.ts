import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MKDIR_WITHIN_ROOT_SCRIPT,
  REALPATH_SCRIPT,
  resolveSandboxPath,
} from "./path.ts";
import { resolveWithinWorkspaceRoot } from "./transport.ts";

describe("workspace path helpers", () => {
  it("resolves an inside path and normalises dot segments", () => {
    expect(resolveSandboxPath("/workspace", "a/../b.txt")).toBe(
      "/workspace/b.txt",
    );
    expect(resolveSandboxPath("/workspace", "./..hidden")).toBe(
      "/workspace/..hidden",
    );
  });

  it.each(["../etc/passwd", "a/../../b", "../../etc/passwd"])(
    "refuses %j because it escapes the root",
    (path) => {
      expect(() => resolveSandboxPath("/workspace", path)).toThrow(
        /outside the workspace root/,
      );
    },
  );

  it("refuses an absolute path that escapes the root in the transport guard", () => {
    expect(() =>
      resolveWithinWorkspaceRoot("/workspace", "/workspace/../etc/passwd"),
    ).toThrow(/outside the workspace root/);
    expect(resolveWithinWorkspaceRoot("/workspace", "/workspace/a/../b")).toBe(
      "/workspace/b",
    );
  });
});

describe("sandbox path shell scripts", () => {
  it("resolves symlink escapes, including a symlink to a file, and refuses to create parents outside the root", () => {
    const base = mkdtempSync(join(tmpdir(), "platypus-sandbox-path-"));
    try {
      const root = join(base, "root");
      const outside = join(base, "outside");
      mkdirSync(root);
      mkdirSync(outside);
      symlinkSync(outside, join(root, "link"));
      symlinkSync(join(outside, "file.txt"), join(root, "file-link"));

      const resolve = spawnSync(
        "/bin/sh",
        ["-c", REALPATH_SCRIPT, "sh", root, join(root, "link", "file.txt")],
        { encoding: "utf8" },
      );
      expect(resolve.status).toBe(0);
      const [resolvedRoot, resolvedPath] = resolve.stdout.split("\0");
      expect(resolvedRoot).toBe(realpathSync(root));
      expect(resolvedPath).toBe(join(realpathSync(outside), "file.txt"));

      const resolveFile = spawnSync(
        "/bin/sh",
        ["-c", REALPATH_SCRIPT, "sh", root, join(root, "file-link")],
        { encoding: "utf8" },
      );
      expect(resolveFile.status).toBe(0);
      const [, resolvedFile] = resolveFile.stdout.split("\0");
      expect(resolvedFile).toBe(join(realpathSync(outside), "file.txt"));

      const escaped = spawnSync(
        "/bin/sh",
        [
          "-c",
          MKDIR_WITHIN_ROOT_SCRIPT,
          "sh",
          join(root, "link", "newdir"),
          root,
        ],
        { encoding: "utf8" },
      );
      expect(escaped.status).not.toBe(0);
      expect(existsSync(join(outside, "newdir"))).toBe(false);

      const inside = spawnSync(
        "/bin/sh",
        [
          "-c",
          MKDIR_WITHIN_ROOT_SCRIPT,
          "sh",
          join(root, "sub", "newdir"),
          root,
        ],
        { encoding: "utf8" },
      );
      expect(inside.status).toBe(0);
      expect(existsSync(join(root, "sub", "newdir"))).toBe(true);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});
