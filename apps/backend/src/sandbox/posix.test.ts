import { randomBytes } from "node:crypto";
import { describe, it, expect, vi } from "vitest";
import { SANDBOX_TRANSFER_MAX_BYTES } from "@platypuschat/plugin-sdk";
import {
  DEFAULT_SHELL_TIMEOUT_MS,
  MAX_LIST_ENTRIES,
  MAX_LIST_OUTPUT_BYTES,
  MAX_DIAGNOSTIC_BYTES,
  MAX_READ_BYTES,
  MAX_SHELL_OUTPUT_BYTES,
  MAX_SHELL_TIMEOUT_MS,
  SHELL_OUTPUT_HEAD_BYTES,
  SHELL_OUTPUT_TAIL_BYTES,
} from "./index.ts";
import { buildFindArgs, createPosixSandbox, parseFindOutput } from "./posix.ts";
import {
  SandboxCancelledError,
  SandboxPathExistsError,
  type SandboxExecOptions,
  type SandboxExecResult,
  type SandboxTransport,
} from "./transport.ts";
import type { SandboxContext } from "./types.ts";

const ctx: SandboxContext = {
  orgId: "org-1",
  workspaceId: "ws-abc",
  userId: "user-1",
};
const callOptions = { signal: new AbortController().signal };

const ROOT = "/workspace";

type ExecCall = { argv: string[]; opts: SandboxExecOptions };

const makeTransport = (
  overrides: Partial<{
    rootDir: string;
    exec: (
      argv: string[],
      opts: SandboxExecOptions,
    ) => Partial<SandboxExecResult>;
    resolveRealPath: (root: string, absPath: string) => string | null;
    files: Map<string, Buffer>;
  }> = {},
) => {
  const execCalls: ExecCall[] = [];
  const writes: Array<{
    path: string;
    bytes: Buffer;
    mode: "create" | "overwrite";
  }> = [];
  const files = overrides.files ?? new Map<string, Buffer>();
  const destroyed: SandboxContext[] = [];
  const rootDirCalls: SandboxContext[] = [];

  const transport: SandboxTransport = {
    rootDir: (c) => {
      rootDirCalls.push(c);
      return Promise.resolve(overrides.rootDir ?? ROOT);
    },
    exec: (_c, argv, opts) => {
      if (argv[0] === "sh" && argv[2]?.startsWith("# platypus-realpath")) {
        const root = argv[4];
        const absPath = argv[5];
        const resolved =
          overrides.resolveRealPath?.(root, absPath) ??
          (overrides.resolveRealPath ? null : absPath);
        if (resolved === null) {
          return Promise.resolve({
            stdout: Buffer.alloc(0),
            stderr: Buffer.alloc(0),
            exitCode: 1,
            durationMs: 1,
          });
        }
        return Promise.resolve({
          stdout: Buffer.from(`${root}\0${resolved}\0`),
          stderr: Buffer.alloc(0),
          exitCode: 0,
          durationMs: 1,
        });
      }
      execCalls.push({ argv, opts });
      const result = overrides.exec?.(argv, opts) ?? {};
      return Promise.resolve({
        stdout: Buffer.alloc(0),
        stderr: Buffer.alloc(0),
        exitCode: 0,
        durationMs: 1,
        ...result,
      });
    },
    readFile: (_c, absPath, cap) => {
      const found = files.get(absPath);
      if (!found) {
        return Promise.reject(new Error(`No such file: ${absPath}`));
      }
      return Promise.resolve(found.subarray(0, cap));
    },
    writeFile: (_c, absPath, bytes, mode) => {
      if (mode === "create" && files.has(absPath)) {
        return Promise.reject(new SandboxPathExistsError(absPath));
      }
      writes.push({ path: absPath, bytes, mode });
      files.set(absPath, bytes);
      return Promise.resolve();
    },
    destroy: (c) => {
      destroyed.push(c);
      return Promise.resolve();
    },
  };

  return { transport, execCalls, writes, files, destroyed, rootDirCalls };
};

const findOutput = (
  rows: Array<[type: string, size: string | number, path: string]>,
): Buffer =>
  Buffer.from(rows.map(([t, s, p]) => `${t}\t${s}\t${p}`).join("\n") + "\n");

describe("createPosixSandbox — shell.exec", () => {
  it("runs the command under /bin/sh -c in the workspace root", async () => {
    const { transport, execCalls } = makeTransport();
    await createPosixSandbox(transport).shellExec(
      ctx,
      { command: "ls -la" },
      callOptions,
    );

    expect(execCalls).toHaveLength(1);
    expect(execCalls[0].argv).toEqual(["/bin/sh", "-c", "ls -la"]);
    expect(execCalls[0].opts.cwd).toBe(ROOT);
  });

  it("resolves cwd against the transport's root", async () => {
    const { transport, execCalls } = makeTransport({ rootDir: "/srv/agent" });
    await createPosixSandbox(transport).shellExec(
      ctx,
      {
        command: "ls",
        cwd: "sub/dir",
      },
      callOptions,
    );

    expect(execCalls[0].opts.cwd).toBe("/srv/agent/sub/dir");
  });

  it("passes the caller's env through untouched", async () => {
    const { transport, execCalls } = makeTransport();
    await createPosixSandbox(transport).shellExec(
      ctx,
      {
        command: "env",
        env: { FOO: "bar" },
      },
      callOptions,
    );

    expect(execCalls[0].opts.env).toEqual({ FOO: "bar" });
  });

  it("returns the transport's streams, exit code and duration", async () => {
    const { transport } = makeTransport({
      exec: () => ({
        stdout: Buffer.from("out"),
        stderr: Buffer.from("err"),
        exitCode: 3,
        durationMs: 42,
      }),
    });

    await expect(
      createPosixSandbox(transport).shellExec(
        ctx,
        { command: "x" },
        callOptions,
      ),
    ).resolves.toEqual({
      stdout: "out",
      stderr: "err",
      exitCode: 3,
      truncated: false,
      durationMs: 42,
    });
  });

  it("defaults the timeout and caps output at the Platypus bounds", async () => {
    const { transport, execCalls } = makeTransport();
    await createPosixSandbox(transport).shellExec(
      ctx,
      { command: "x" },
      callOptions,
    );

    expect(execCalls[0].opts).toMatchObject({
      timeoutMs: DEFAULT_SHELL_TIMEOUT_MS,
      stdoutCap: {
        head: SHELL_OUTPUT_HEAD_BYTES,
        tail: SHELL_OUTPUT_TAIL_BYTES,
      },
      stderrCap: {
        head: SHELL_OUTPUT_HEAD_BYTES,
        tail: SHELL_OUTPUT_TAIL_BYTES,
      },
    });
  });

  it("honours a caller timeout below the maximum", async () => {
    const { transport, execCalls } = makeTransport();
    await createPosixSandbox(transport).shellExec(
      ctx,
      {
        command: "x",
        timeoutMs: 5_000,
      },
      callOptions,
    );

    expect(execCalls[0].opts.timeoutMs).toBe(5_000);
  });

  it("clamps a caller timeout above the maximum", async () => {
    const { transport, execCalls } = makeTransport();
    await createPosixSandbox(transport).shellExec(
      ctx,
      {
        command: "x",
        timeoutMs: MAX_SHELL_TIMEOUT_MS + 60_000,
      },
      callOptions,
    );

    expect(execCalls[0].opts.timeoutMs).toBe(MAX_SHELL_TIMEOUT_MS);
  });

  it("flags truncated when stdout sits on the cap", async () => {
    const { transport } = makeTransport({
      exec: () => ({ stdout: Buffer.alloc(MAX_SHELL_OUTPUT_BYTES, 0x61) }),
    });

    const res = await createPosixSandbox(transport).shellExec(
      ctx,
      {
        command: "x",
      },
      callOptions,
    );
    expect(res.stdout).toHaveLength(MAX_SHELL_OUTPUT_BYTES);
    expect(res.truncated).toBe(true);
  });

  it("flags truncated when only stderr sits on the cap", async () => {
    const { transport } = makeTransport({
      exec: () => ({ stderr: Buffer.alloc(MAX_SHELL_OUTPUT_BYTES, 0x61) }),
    });

    await expect(
      createPosixSandbox(transport).shellExec(
        ctx,
        { command: "x" },
        callOptions,
      ),
    ).resolves.toMatchObject({ truncated: true });
  });

  it("reports a timed-out command's exit code rather than throwing", async () => {
    const { transport } = makeTransport({
      exec: () => ({ exitCode: 124 }),
    });

    await expect(
      createPosixSandbox(transport).shellExec(
        ctx,
        { command: "sleep 999" },
        callOptions,
      ),
    ).resolves.toMatchObject({ exitCode: 124 });
  });
});

describe("createPosixSandbox — fs.read", () => {
  const withFile = (content: string, path = `${ROOT}/notes.txt`) =>
    makeTransport({ files: new Map([[path, Buffer.from(content)]]) });

  it("reads a file, counting its lines", async () => {
    const { transport } = withFile("one\ntwo\nthree\n");

    await expect(
      createPosixSandbox(transport).fsRead(
        ctx,
        { path: "notes.txt" },
        callOptions,
      ),
    ).resolves.toEqual({
      content: "one\ntwo\nthree\n",
      lineCount: 3,
      truncated: false,
    });
  });

  it("counts a trailing line with no newline", async () => {
    const { transport } = withFile("a\nb\nc");

    await expect(
      createPosixSandbox(transport).fsRead(
        ctx,
        { path: "notes.txt" },
        callOptions,
      ),
    ).resolves.toMatchObject({ lineCount: 3 });
  });

  it("reads an empty file as zero lines", async () => {
    const { transport } = withFile("");

    await expect(
      createPosixSandbox(transport).fsRead(
        ctx,
        { path: "notes.txt" },
        callOptions,
      ),
    ).resolves.toEqual({ content: "", lineCount: 0, truncated: false });
  });

  it("asks the transport for at most MAX_READ_BYTES", async () => {
    const files = new Map([[`${ROOT}/big.txt`, Buffer.alloc(10, 0x61)]]);
    const { transport } = makeTransport({ files });
    const spy = vi.spyOn(transport, "readFile");

    await createPosixSandbox(transport).fsRead(
      ctx,
      { path: "big.txt" },
      callOptions,
    );

    expect(spy).toHaveBeenCalledWith(
      ctx,
      `${ROOT}/big.txt`,
      MAX_READ_BYTES,
      callOptions.signal,
    );
  });

  it("flags truncated when the read came back filling the cap", async () => {
    const { transport } = makeTransport({
      files: new Map([
        [`${ROOT}/big.txt`, Buffer.alloc(MAX_READ_BYTES + 100, 0x61)],
      ]),
    });

    const res = await createPosixSandbox(transport).fsRead(
      ctx,
      {
        path: "big.txt",
      },
      callOptions,
    );
    expect(res.content).toHaveLength(MAX_READ_BYTES);
    expect(res.truncated).toBe(true);
  });

  it("flags a line window truncated when the file ran past the cap", async () => {
    const { transport } = makeTransport({
      files: new Map([
        [`${ROOT}/big.txt`, Buffer.from("a\n".repeat(MAX_READ_BYTES))],
      ]),
    });

    await expect(
      createPosixSandbox(transport).fsRead(
        ctx,
        { path: "big.txt", lineRange: [1, 1] },
        callOptions,
      ),
    ).resolves.toMatchObject({ lineCount: 1, truncated: true });
  });

  it("does not flag a short read as truncated", async () => {
    const { transport } = makeTransport({
      files: new Map([[`${ROOT}/small.txt`, Buffer.from("abc")]]),
    });

    await expect(
      createPosixSandbox(transport).fsRead(
        ctx,
        { path: "small.txt" },
        callOptions,
      ),
    ).resolves.toMatchObject({ truncated: false });
  });

  it("rejects a file that is not valid UTF-8", async () => {
    const { transport } = makeTransport({
      files: new Map([[`${ROOT}/bin.dat`, Buffer.from([0xff, 0xfe, 0xff])]]),
    });

    await expect(
      createPosixSandbox(transport).fsRead(
        ctx,
        { path: "bin.dat" },
        callOptions,
      ),
    ).rejects.toThrow(/fs\.read: file is not valid UTF-8 \(bin\.dat\)/);
  });

  it("slices the requested line window, re-counting the slice", async () => {
    const { transport } = withFile("one\ntwo\nthree\nfour\nfive\n");

    await expect(
      createPosixSandbox(transport).fsRead(
        ctx,
        {
          path: "notes.txt",
          lineRange: [2, 4],
        },
        callOptions,
      ),
    ).resolves.toEqual({
      content: "two\nthree\nfour\n",
      lineCount: 3,
      truncated: false,
    });
  });

  it("attributes a transport read failure to fs.read", async () => {
    const { transport } = makeTransport();

    await expect(
      createPosixSandbox(transport).fsRead(
        ctx,
        { path: "missing.txt" },
        callOptions,
      ),
    ).rejects.toThrow(/^fs\.read: No such file: \/workspace\/missing\.txt$/);
  });
});

describe("createPosixSandbox — fs.write", () => {
  it("writes UTF-8 bytes at the resolved path and reports the byte count", async () => {
    const { transport, writes } = makeTransport();

    await expect(
      createPosixSandbox(transport).fsWrite(
        ctx,
        {
          path: "a/b.txt",
          content: "hello",
          mode: "create",
        },
        callOptions,
      ),
    ).resolves.toEqual({ bytesWritten: 5 });

    expect(writes[0]).toMatchObject({
      path: `${ROOT}/a/b.txt`,
      mode: "create",
    });
    expect(writes[0].bytes.toString("utf8")).toBe("hello");
  });

  it("counts bytes, not characters", async () => {
    const { transport } = makeTransport();

    await expect(
      createPosixSandbox(transport).fsWrite(
        ctx,
        {
          path: "e.txt",
          content: "héllo 👋",
          mode: "overwrite",
        },
        callOptions,
      ),
    ).resolves.toEqual({ bytesWritten: Buffer.byteLength("héllo 👋", "utf8") });
  });

  it("writes zero-length content", async () => {
    const { transport } = makeTransport();

    await expect(
      createPosixSandbox(transport).fsWrite(
        ctx,
        {
          path: "empty.txt",
          content: "",
          mode: "create",
        },
        callOptions,
      ),
    ).resolves.toEqual({ bytesWritten: 0 });
  });

  it("restates a create-collision in terms of the path the model asked for", async () => {
    const { transport } = makeTransport({
      files: new Map([[`${ROOT}/taken.txt`, Buffer.from("old")]]),
    });

    await expect(
      createPosixSandbox(transport).fsWrite(
        ctx,
        {
          path: "taken.txt",
          content: "new",
          mode: "create",
        },
        callOptions,
      ),
    ).rejects.toThrow("fs.write: path already exists (mode=create): taken.txt");
  });

  it("lets an unrelated write failure through untranslated", async () => {
    const { transport } = makeTransport();
    vi.spyOn(transport, "writeFile").mockRejectedValue(
      new Error("Permission denied"),
    );

    await expect(
      createPosixSandbox(transport).fsWrite(
        ctx,
        {
          path: "x.txt",
          content: "y",
          mode: "overwrite",
        },
        callOptions,
      ),
    ).rejects.toThrow(/^Permission denied$/);
  });

  it("overwrites an existing file without complaint", async () => {
    const { transport, files } = makeTransport({
      files: new Map([[`${ROOT}/taken.txt`, Buffer.from("old")]]),
    });

    await createPosixSandbox(transport).fsWrite(
      ctx,
      {
        path: "taken.txt",
        content: "new",
        mode: "overwrite",
      },
      callOptions,
    );

    expect(files.get(`${ROOT}/taken.txt`)?.toString("utf8")).toBe("new");
  });
});

const binaryPayload = () =>
  Buffer.concat([
    Buffer.from([0x00, 0xff, 0xfe, 0xc3, 0x28]),
    randomBytes(4096),
  ]);

describe("createPosixSandbox — fs.readBytes / fs.writeBytes", () => {
  it("round-trips a binary payload byte-identical", async () => {
    const { transport } = makeTransport();
    const sandbox = createPosixSandbox(transport);
    const payload = binaryPayload();

    await sandbox.fsWriteBytes(
      ctx,
      { path: "bin/blob", bytes: new Uint8Array(payload) },
      callOptions,
    );
    const read = await sandbox.fsReadBytes(
      ctx,
      { path: "bin/blob", maxBytes: SANDBOX_TRANSFER_MAX_BYTES },
      callOptions,
    );

    expect(Buffer.from(read).equals(payload)).toBe(true);
  });

  it("reads a file sitting exactly on maxBytes", async () => {
    const { transport } = makeTransport({
      files: new Map([
        [`${ROOT}/full`, Buffer.alloc(SANDBOX_TRANSFER_MAX_BYTES, 1)],
      ]),
    });

    const read = await createPosixSandbox(transport).fsReadBytes(
      ctx,
      { path: "full", maxBytes: SANDBOX_TRANSFER_MAX_BYTES },
      callOptions,
    );

    expect(read.byteLength).toBe(SANDBOX_TRANSFER_MAX_BYTES);
  });

  it("rejects a file one byte past maxBytes, naming the bound", async () => {
    const { transport } = makeTransport({
      files: new Map([
        [`${ROOT}/over`, Buffer.alloc(SANDBOX_TRANSFER_MAX_BYTES + 1, 1)],
      ]),
    });

    await expect(
      createPosixSandbox(transport).fsReadBytes(
        ctx,
        { path: "over", maxBytes: SANDBOX_TRANSFER_MAX_BYTES },
        callOptions,
      ),
    ).rejects.toThrow(
      `fs.readBytes: file is larger than ${SANDBOX_TRANSFER_MAX_BYTES} bytes: over`,
    );
  });

  it("asks the transport for one byte past maxBytes and no more", async () => {
    const { transport } = makeTransport({
      files: new Map([[`${ROOT}/a`, Buffer.from("abc")]]),
    });
    const readFile = vi.spyOn(transport, "readFile");

    await createPosixSandbox(transport).fsReadBytes(
      ctx,
      { path: "a", maxBytes: 10 },
      callOptions,
    );

    expect(readFile).toHaveBeenCalledWith(
      ctx,
      `${ROOT}/a`,
      11,
      callOptions.signal,
    );
  });

  it("attributes a missing path to fs.readBytes", async () => {
    const { transport } = makeTransport();

    await expect(
      createPosixSandbox(transport).fsReadBytes(
        ctx,
        { path: "nope", maxBytes: 10 },
        callOptions,
      ),
    ).rejects.toThrow(`fs.readBytes: No such file: ${ROOT}/nope`);
  });

  it("always overwrites, at the resolved path", async () => {
    const { transport, files, writes } = makeTransport({
      files: new Map([[`${ROOT}/taken`, Buffer.from("old")]]),
    });

    await createPosixSandbox(transport).fsWriteBytes(
      ctx,
      { path: "taken", bytes: new Uint8Array([1, 2, 3]) },
      callOptions,
    );

    expect(writes[0]).toMatchObject({
      path: `${ROOT}/taken`,
      mode: "overwrite",
    });
    expect(files.get(`${ROOT}/taken`)).toEqual(Buffer.from([1, 2, 3]));
  });

  it("writes only the view it was handed, not the whole backing buffer", async () => {
    const { transport, files } = makeTransport();
    const backing = new Uint8Array([9, 1, 2, 9]);

    await createPosixSandbox(transport).fsWriteBytes(
      ctx,
      { path: "view", bytes: backing.subarray(1, 3) },
      callOptions,
    );

    expect(files.get(`${ROOT}/view`)).toEqual(Buffer.from([1, 2]));
  });
});

describe("createPosixSandbox — fs.edit", () => {
  const withFile = (content: string) =>
    makeTransport({
      files: new Map([[`${ROOT}/code.ts`, Buffer.from(content)]]),
    });

  it("replaces the single occurrence and writes it back", async () => {
    const { transport, files } = withFile("const a = 1;\nconst b = 2;\n");

    await expect(
      createPosixSandbox(transport).fsEdit(
        ctx,
        {
          path: "code.ts",
          oldString: "const b = 2;",
          newString: "const b = 99;",
        },
        callOptions,
      ),
    ).resolves.toEqual({ replacements: 1 });

    expect(files.get(`${ROOT}/code.ts`)?.toString("utf8")).toBe(
      "const a = 1;\nconst b = 99;\n",
    );
  });

  it("writes the edit back as an overwrite", async () => {
    const { transport, writes } = withFile("x");

    await createPosixSandbox(transport).fsEdit(
      ctx,
      {
        path: "code.ts",
        oldString: "x",
        newString: "y",
      },
      callOptions,
    );

    expect(writes[0]).toMatchObject({
      path: `${ROOT}/code.ts`,
      mode: "overwrite",
    });
  });

  it("rejects when oldString is absent, leaving the file alone", async () => {
    const { transport, writes } = withFile("hello");

    await expect(
      createPosixSandbox(transport).fsEdit(
        ctx,
        {
          path: "code.ts",
          oldString: "nope",
          newString: "y",
        },
        callOptions,
      ),
    ).rejects.toThrow("fs.edit: oldString not found in code.ts");
    expect(writes).toHaveLength(0);
  });

  it("rejects when oldString is not unique, leaving the file alone", async () => {
    const { transport, writes } = withFile("abc abc");

    await expect(
      createPosixSandbox(transport).fsEdit(
        ctx,
        {
          path: "code.ts",
          oldString: "abc",
          newString: "z",
        },
        callOptions,
      ),
    ).rejects.toThrow("fs.edit: oldString is not unique in code.ts");
    expect(writes).toHaveLength(0);
  });

  it("allows an empty newString (a deletion)", async () => {
    const { transport, files } = withFile("keep DROP keep");

    await createPosixSandbox(transport).fsEdit(
      ctx,
      {
        path: "code.ts",
        oldString: " DROP",
        newString: "",
      },
      callOptions,
    );

    expect(files.get(`${ROOT}/code.ts`)?.toString("utf8")).toBe("keep keep");
  });

  it("rejects a file that is not valid UTF-8", async () => {
    const { transport } = makeTransport({
      files: new Map([[`${ROOT}/bin.dat`, Buffer.from([0xff, 0xfe])]]),
    });

    await expect(
      createPosixSandbox(transport).fsEdit(
        ctx,
        {
          path: "bin.dat",
          oldString: "a",
          newString: "b",
        },
        callOptions,
      ),
    ).rejects.toThrow(/fs\.edit: file is not valid UTF-8/);
  });

  it("attributes a transport read failure to fs.edit", async () => {
    const { transport } = makeTransport();

    await expect(
      createPosixSandbox(transport).fsEdit(
        ctx,
        {
          path: "missing.txt",
          oldString: "a",
          newString: "b",
        },
        callOptions,
      ),
    ).rejects.toThrow(/^fs\.edit: No such file/);
  });
});

describe("buildFindArgs", () => {
  it("lists one level by default", () => {
    expect(buildFindArgs("/workspace", {})).toEqual([
      "find",
      "/workspace",
      "-maxdepth",
      "1",
      "-mindepth",
      "1",
      "-printf",
      "%y\\t%s\\t%P\\n",
    ]);
  });

  it("drops -maxdepth when recursive", () => {
    expect(buildFindArgs("/workspace", { recursive: true })).not.toContain(
      "-maxdepth",
    );
  });

  it("matches a bare glob with -name", () => {
    const args = buildFindArgs("/workspace", { glob: "*.ts" });
    expect(args[args.indexOf("-name") + 1]).toBe("*.ts");
    expect(args).not.toContain("-path");
  });

  it("matches a slashed glob with -path", () => {
    const args = buildFindArgs("/workspace", { glob: "src/*.ts" });
    expect(args[args.indexOf("-path") + 1]).toBe("*/src/*.ts");
  });

  it("collapses ** to a single * for find(1)", () => {
    const args = buildFindArgs("/workspace", { glob: "**/*.ts" });
    expect(args[args.indexOf("-path") + 1]).toBe("*/*/*.ts");
  });

  it("leaves every element unquoted — quoting is the transport's job", () => {
    const args = buildFindArgs("/workspace/it's", { glob: "*.ts" });
    expect(args).toContain("/workspace/it's");
  });
});

describe("parseFindOutput", () => {
  it("parses type, size and path", () => {
    expect(
      parseFindOutput(
        findOutput([
          ["f", 12, "a.txt"],
          ["d", 4096, "sub"],
        ]).toString("utf8"),
      ),
    ).toEqual({
      entries: [
        { path: "a.txt", type: "file", size: 12 },
        { path: "sub", type: "dir", size: 4096 },
      ],
      truncated: false,
    });
  });

  it("drops entries that are neither file nor dir", () => {
    const { entries } = parseFindOutput(
      findOutput([
        ["f", 1, "real.txt"],
        ["l", 7, "link"],
        ["s", 0, "sock"],
        ["c", 0, "dev"],
      ]).toString("utf8"),
    );
    expect(entries).toEqual([{ path: "real.txt", type: "file", size: 1 }]);
  });

  it("omits size when find printed something unparseable", () => {
    const { entries } = parseFindOutput(
      findOutput([["f", "?", "weird.txt"]]).toString("utf8"),
    );
    expect(entries).toEqual([{ path: "weird.txt", type: "file" }]);
  });

  it("returns nothing for empty output", () => {
    expect(parseFindOutput("")).toEqual({ entries: [], truncated: false });
  });

  it("skips malformed rows rather than failing the listing", () => {
    const { entries } = parseFindOutput("f\t1\tgood.txt\nnot-a-row\n");
    expect(entries).toEqual([{ path: "good.txt", type: "file", size: 1 }]);
  });

  it("keeps a path containing tabs beyond the second separator", () => {
    const { entries } = parseFindOutput("f\t1\thas\ttab.txt\n");
    expect(entries).toEqual([{ path: "has\ttab.txt", type: "file", size: 1 }]);
  });

  it("caps at MAX_LIST_ENTRIES and flags truncated", () => {
    const rows = Array.from(
      { length: MAX_LIST_ENTRIES + 5 },
      (_, i) => ["f", 1, `f${i}.txt`] as [string, number, string],
    );
    const out = parseFindOutput(findOutput(rows).toString("utf8"));

    expect(out.entries).toHaveLength(MAX_LIST_ENTRIES);
    expect(out.truncated).toBe(true);
  });

  it("does not flag truncated at exactly MAX_LIST_ENTRIES", () => {
    const rows = Array.from(
      { length: MAX_LIST_ENTRIES },
      (_, i) => ["f", 1, `f${i}.txt`] as [string, number, string],
    );
    const out = parseFindOutput(findOutput(rows).toString("utf8"));

    expect(out.entries).toHaveLength(MAX_LIST_ENTRIES);
    expect(out.truncated).toBe(false);
  });

  it("does not flag truncated when the only dropped rows were unmodelled types", () => {
    const rows: Array<[string, number, string]> = [
      ...Array.from(
        { length: MAX_LIST_ENTRIES },
        (_, i) => ["f", 1, `f${i}.txt`] as [string, number, string],
      ),
      ["l", 7, "a-symlink"],
    ];
    const out = parseFindOutput(findOutput(rows).toString("utf8"));

    expect(out.entries).toHaveLength(MAX_LIST_ENTRIES);
    expect(out.truncated).toBe(false);
  });
});

describe("createPosixSandbox — fs.list", () => {
  const listing = (
    rows: Array<[string, string | number, string]>,
    exitCode = 0,
    stderr = "",
  ) =>
    makeTransport({
      exec: () => ({
        stdout: findOutput(rows),
        stderr: Buffer.from(stderr),
        exitCode,
      }),
    });

  it("runs find under the workspace root with the list bounds", async () => {
    const { transport, execCalls } = listing([["f", 1, "a.txt"]]);
    await createPosixSandbox(transport).fsList(ctx, {}, callOptions);

    expect(execCalls[0].argv[0]).toBe("find");
    expect(execCalls[0].argv[1]).toBe(ROOT);
    expect(execCalls[0].opts).toMatchObject({
      cwd: ROOT,
      timeoutMs: DEFAULT_SHELL_TIMEOUT_MS,
      stdoutCap: { head: MAX_LIST_OUTPUT_BYTES },
      stderrCap: { head: MAX_DIAGNOSTIC_BYTES },
    });
  });

  it("lists a subpath resolved against the root", async () => {
    const { transport, execCalls } = listing([]);
    await createPosixSandbox(transport).fsList(
      ctx,
      { path: "src" },
      callOptions,
    );

    expect(execCalls[0].argv[1]).toBe(`${ROOT}/src`);
  });

  it("returns parsed entries", async () => {
    const { transport } = listing([
      ["f", 12, "a.txt"],
      ["d", 4096, "sub"],
    ]);

    await expect(
      createPosixSandbox(transport).fsList(ctx, {}, callOptions),
    ).resolves.toEqual({
      entries: [
        { path: "a.txt", type: "file", size: 12 },
        { path: "sub", type: "dir", size: 4096 },
      ],
      truncated: false,
    });
  });

  it("returns an empty listing for an empty directory", async () => {
    const { transport } = makeTransport();

    await expect(
      createPosixSandbox(transport).fsList(ctx, {}, callOptions),
    ).resolves.toEqual({ entries: [], truncated: false });
  });

  it("returns the partial rows find printed before it failed", async () => {
    const { transport } = listing(
      [["f", 1, "reachable.txt"]],
      1,
      "Permission denied",
    );

    await expect(
      createPosixSandbox(transport).fsList(
        ctx,
        { recursive: true },
        callOptions,
      ),
    ).resolves.toMatchObject({
      entries: [{ path: "reachable.txt", type: "file", size: 1 }],
    });
  });

  it("throws with find's stderr when it failed and printed nothing", async () => {
    const { transport } = makeTransport({
      exec: () => ({
        exitCode: 1,
        stderr: Buffer.from(
          "find: '/workspace/nope': No such file or directory\n",
        ),
      }),
    });

    await expect(
      createPosixSandbox(transport).fsList(ctx, { path: "nope" }, callOptions),
    ).rejects.toThrow(/fs\.list: find: .*No such file or directory/);
  });

  it("falls back to a generic message when find failed silently", async () => {
    const { transport } = makeTransport({ exec: () => ({ exitCode: 1 }) });

    await expect(
      createPosixSandbox(transport).fsList(ctx, {}, callOptions),
    ).rejects.toThrow("fs.list: fs.list failed");
  });
});

describe("createPosixSandbox — lifecycle", () => {
  it("delegates destroy to the transport with the context", async () => {
    const { transport, destroyed } = makeTransport();
    await createPosixSandbox(transport).destroy(ctx);

    expect(destroyed).toEqual([ctx]);
  });

  it("resolves the root before every tool call, so a transport can lazily connect", async () => {
    const { transport, rootDirCalls } = makeTransport({
      files: new Map([[`${ROOT}/a.txt`, Buffer.from("x")]]),
    });
    const sandbox = createPosixSandbox(transport);

    await sandbox.shellExec(ctx, { command: "x" }, callOptions);
    await sandbox.fsRead(ctx, { path: "a.txt" }, callOptions);
    await sandbox.fsWrite(
      ctx,
      { path: "b.txt", content: "y", mode: "create" },
      callOptions,
    );
    await sandbox.fsEdit(
      ctx,
      {
        path: "a.txt",
        oldString: "x",
        newString: "z",
      },
      callOptions,
    );
    await sandbox.fsList(ctx, {}, callOptions);

    expect(rootDirCalls).toHaveLength(5);
    expect(rootDirCalls.every((c) => c === ctx)).toBe(true);
  });

  it("stops waiting on a root that never resolves once the turn aborts", async () => {
    const { transport, execCalls } = makeTransport();
    transport.rootDir = () => new Promise<never>(() => {});
    const controller = new AbortController();
    const inflight = createPosixSandbox(transport).shellExec(
      ctx,
      { command: "x" },
      { signal: controller.signal },
    );

    controller.abort();

    await expect(inflight).rejects.toBeInstanceOf(SandboxCancelledError);
    expect(execCalls).toHaveLength(0);
  });

  it("hands the turn's signal to the transport's exec", async () => {
    const { transport, execCalls } = makeTransport();
    await createPosixSandbox(transport).shellExec(
      ctx,
      { command: "x" },
      callOptions,
    );

    expect(execCalls[0].opts.signal).toBe(callOptions.signal);
  });

  it("resolves a path with a leading slash inside the root", async () => {
    const { transport } = makeTransport({
      files: new Map([[`${ROOT}/a.txt`, Buffer.from("x")]]),
    });

    await expect(
      createPosixSandbox(transport).fsRead(
        ctx,
        { path: "/a.txt" },
        callOptions,
      ),
    ).resolves.toMatchObject({ content: "x" });
  });
});

describe("createPosixSandbox — workspace root enforcement", () => {
  const sandbox = createPosixSandbox;
  const cases: Array<
    [
      string,
      (
        backend: ReturnType<typeof createPosixSandbox>,
        path: string,
      ) => Promise<unknown>,
    ]
  > = [
    [
      "shellExec cwd",
      (backend, path) =>
        backend.shellExec(ctx, { command: "ls", cwd: path }, callOptions),
    ],
    ["fsRead", (backend, path) => backend.fsRead(ctx, { path }, callOptions)],
    [
      "fsWrite",
      (backend, path) =>
        backend.fsWrite(
          ctx,
          { path, content: "x", mode: "create" },
          callOptions,
        ),
    ],
    [
      "fsEdit",
      (backend, path) =>
        backend.fsEdit(
          ctx,
          { path, oldString: "a", newString: "b" },
          callOptions,
        ),
    ],
    ["fsList", (backend, path) => backend.fsList(ctx, { path }, callOptions)],
    [
      "fsReadBytes",
      (backend, path) =>
        backend.fsReadBytes(ctx, { path, maxBytes: 10 }, callOptions),
    ],
    [
      "fsWriteBytes",
      (backend, path) =>
        backend.fsWriteBytes(
          ctx,
          { path, bytes: new Uint8Array([1]) },
          callOptions,
        ),
    ],
  ];

  for (const path of ["../../etc/passwd", "a/../../b"]) {
    for (const [name, run] of cases) {
      it(`refuses ${name} escaping to ${path}`, async () => {
        const { transport, execCalls, writes } = makeTransport();
        const readFile = vi.spyOn(transport, "readFile");
        const writeFile = vi.spyOn(transport, "writeFile");

        await expect(run(sandbox(transport), path)).rejects.toThrow(
          /outside the workspace root/,
        );
        expect(readFile).not.toHaveBeenCalled();
        expect(writeFile).not.toHaveBeenCalled();
        expect(writes).toHaveLength(0);
        expect(execCalls).toHaveLength(0);
      });
    }
  }

  for (const [name, run] of cases) {
    it(`refuses ${name} when the resolved path escapes through a symlink`, async () => {
      const { transport, execCalls, writes } = makeTransport({
        resolveRealPath: (root, absPath) =>
          absPath.startsWith(`${root}/link`)
            ? `/outside/${absPath.slice(`${root}/link/`.length)}`
            : absPath,
      });
      const readFile = vi.spyOn(transport, "readFile");
      const writeFile = vi.spyOn(transport, "writeFile");

      await expect(run(sandbox(transport), "link/secret.txt")).rejects.toThrow(
        /outside the workspace root/,
      );
      expect(readFile).not.toHaveBeenCalled();
      expect(writeFile).not.toHaveBeenCalled();
      expect(writes).toHaveLength(0);
      expect(execCalls).toHaveLength(0);
    });
  }

  it("keeps working when the transport cannot resolve symlinks", async () => {
    const { transport } = makeTransport({
      resolveRealPath: () => null,
      files: new Map([[`${ROOT}/notes.txt`, Buffer.from("hello")]]),
    });

    await expect(
      sandbox(transport).fsRead(ctx, { path: "./notes.txt" }, callOptions),
    ).resolves.toMatchObject({ content: "hello" });
  });

  it("accepts a legitimate path containing `.` and a name starting with `..`", async () => {
    const { transport, files } = makeTransport({
      files: new Map([
        [`${ROOT}/notes.txt`, Buffer.from("one")],
        [`${ROOT}/..hidden`, Buffer.from("two")],
      ]),
    });
    const backend = sandbox(transport);

    await expect(
      backend.fsRead(ctx, { path: "./notes.txt" }, callOptions),
    ).resolves.toMatchObject({ content: "one" });
    await expect(
      backend.fsRead(ctx, { path: "..hidden" }, callOptions),
    ).resolves.toMatchObject({ content: "two" });
    await expect(
      backend.fsWrite(
        ctx,
        { path: "./..hidden", content: "three", mode: "overwrite" },
        callOptions,
      ),
    ).resolves.toEqual({ bytesWritten: 5 });
    expect(files.get(`${ROOT}/..hidden`)?.toString("utf8")).toBe("three");
  });
});
