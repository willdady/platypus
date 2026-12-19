import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHECK_WITHIN_ROOT_SCRIPT,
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

  it("resolves relative symlinks with the fallback when realpath is unavailable", () => {
    const base = mkdtempSync(join(tmpdir(), "platypus-sandbox-fallback-"));
    const bin = mkdtempSync(join(tmpdir(), "platypus-sandbox-bin-"));
    try {
      const realReadlink = spawnSync("/bin/sh", ["-c", "command -v readlink"], {
        encoding: "utf8",
      }).stdout.trim();
      // why: a shim that fails `readlink -f` forces the manual POSIX resolver
      writeFileSync(
        join(bin, "readlink"),
        `#!/bin/sh\nif [ "$1" = "-f" ]; then exit 1; fi\nexec ${JSON.stringify(realReadlink)} "$@"\n`,
        { mode: 0o755 },
      );

      const root = join(base, "root");
      const outside = join(base, "outside");
      mkdirSync(join(root, "a"), { recursive: true });
      mkdirSync(join(root, "inside"));
      mkdirSync(join(root, "sub"));
      mkdirSync(join(root, "a", "sibling"));
      mkdirSync(outside);
      symlinkSync("../../outside", join(root, "a", "link"));
      symlinkSync("../inside", join(root, "a", "inner"));
      symlinkSync("sub", join(root, "rel"));

      const env = { ...process.env, PATH: bin };
      const resolve = (path: string) =>
        spawnSync("/bin/sh", ["-c", REALPATH_SCRIPT, "sh", root, path], {
          encoding: "utf8",
          env,
        });
      const check = (path: string) =>
        spawnSync(
          "/bin/sh",
          ["-c", CHECK_WITHIN_ROOT_SCRIPT, "sh", path, root],
          { encoding: "utf8", env },
        );

      const escaping = resolve(join(root, "a", "link", "file.txt"));
      expect(escaping.status).toBe(0);
      const [, escapingResolved] = escaping.stdout.split("\0");
      expect(escapingResolved).toBe(join(realpathSync(outside), "file.txt"));
      expect(check(join(root, "a", "link", "file.txt")).status).not.toBe(0);

      const inside = resolve(join(root, "a", "inner", "file.txt"));
      expect(inside.status).toBe(0);
      const [, insideResolved] = inside.stdout.split("\0");
      expect(insideResolved).toBe(
        join(realpathSync(root), "inside", "file.txt"),
      );
      expect(check(join(root, "a", "inner", "file.txt")).status).toBe(0);

      const sibling = resolve(join(root, "rel", "file.txt"));
      expect(sibling.status).toBe(0);
      const [, siblingResolved] = sibling.stdout.split("\0");
      expect(siblingResolved).toBe(join(realpathSync(root), "sub", "file.txt"));
      expect(check(join(root, "rel", "file.txt")).status).toBe(0);
    } finally {
      rmSync(base, { recursive: true, force: true });
      rmSync(bin, { recursive: true, force: true });
    }
  });

  it("proceeds when symlink resolution fails on every transport script", () => {
    const base = mkdtempSync(join(tmpdir(), "platypus-sandbox-unresolved-"));
    const bin = mkdtempSync(join(tmpdir(), "platypus-sandbox-bin-"));
    try {
      writeFileSync(join(bin, "readlink"), "#!/bin/sh\nexit 1\n", {
        mode: 0o755,
      });
      const realMkdir = spawnSync("/bin/sh", ["-c", "command -v mkdir"], {
        encoding: "utf8",
      }).stdout.trim();
      symlinkSync(realMkdir, join(bin, "mkdir"));
      const root = join(base, "root");
      mkdirSync(root);
      const link = join(base, "link");
      symlinkSync(root, link);
      const env = { ...process.env, PATH: bin };
      const target = join(link, "newdir");

      const check = spawnSync(
        "/bin/sh",
        ["-c", CHECK_WITHIN_ROOT_SCRIPT, "sh", link, root],
        { encoding: "utf8", env },
      );
      expect(check.status).toBe(0);

      const mkdir = spawnSync(
        "/bin/sh",
        ["-c", MKDIR_WITHIN_ROOT_SCRIPT, "sh", target, root],
        { encoding: "utf8", env },
      );
      expect(mkdir.status).toBe(0);
      expect(existsSync(join(root, "newdir"))).toBe(true);
    } finally {
      rmSync(base, { recursive: true, force: true });
      rmSync(bin, { recursive: true, force: true });
    }
  });
});
