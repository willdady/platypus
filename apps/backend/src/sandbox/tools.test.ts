import { describe, it, expect, vi } from "vitest";
import type { Mock } from "vitest";
import type { ToolExecuteFunction } from "ai";
import sharp from "sharp";
import { DEFAULT_MAX_EXTRACTED_TEXT_CHARS } from "@platypus/schemas";
import { createSandboxTools } from "./tools.ts";
import { relativePathSchema } from "./types.ts";
import type { SandboxBackend, SandboxContext } from "./types.ts";
import {
  oversizedAnimatedGif,
  oversizedJpeg,
  tinyPng,
} from "../services/image.test-fixtures.ts";
import { MAX_MODEL_IMAGE_LONG_EDGE } from "../services/image-reduction.ts";

type TypedExecute = ToolExecuteFunction<
  Record<string, unknown>,
  unknown,
  unknown
>;

function callExecute(
  tools: ReturnType<typeof createSandboxTools>,
  name: string,
  input: Record<string, unknown>,
  abortSignal: AbortSignal | null = new AbortController().signal,
): Promise<unknown> {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- a tool the backend does not offer is absent
  const fn = tools[name]?.execute as TypedExecute | undefined;
  if (!fn) throw new Error(`tool "${name}" has no execute function`);
  return Promise.resolve(
    fn(input, {
      toolCallId: "test",
      messages: [],
      context: {},
      abortSignal: abortSignal ?? undefined,
    }),
  );
}

const noFileReading = () =>
  Promise.resolve({
    passthroughFileTypes: [],
    maxExtractedTextChars: DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  });

const ctx: SandboxContext = {
  orgId: "org-1",
  workspaceId: "ws-1",
  userId: "user-1",
};

type BackendMocks = {
  shellExec: Mock;
  fsRead: Mock;
  fsWrite: Mock;
  fsEdit: Mock;
  fsList: Mock;
  destroy: Mock;
};

function makeBackend(): { backend: SandboxBackend; mocks: BackendMocks } {
  const mocks: BackendMocks = {
    shellExec: vi.fn().mockResolvedValue({
      stdout: "ok",
      stderr: "",
      exitCode: 0,
      truncated: false,
      durationMs: 5,
    }),
    fsRead: vi
      .fn()
      .mockResolvedValue({ content: "hello", lineCount: 1, truncated: false }),
    fsWrite: vi.fn().mockResolvedValue({ bytesWritten: 5 }),
    fsEdit: vi.fn().mockResolvedValue({ replacements: 1 }),
    fsList: vi.fn().mockResolvedValue({ entries: [], truncated: false }),
    destroy: vi.fn().mockResolvedValue(undefined),
  };
  const backend = mocks as unknown as SandboxBackend;
  return { backend, mocks };
}

describe("createSandboxTools", () => {
  it("returns the five fixed-core tools", () => {
    const { backend } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    expect(Object.keys(tools).sort()).toEqual([
      "fsEdit",
      "fsList",
      "fsRead",
      "fsWrite",
      "shellExec",
    ]);
  });

  it("delegates shellExec to the backend with the sandbox context", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    const result = await callExecute(tools, "shellExec", { command: "ls" });
    expect(mocks.shellExec).toHaveBeenCalledWith(
      ctx,
      { command: "ls" },
      {
        signal: expect.any(AbortSignal) as unknown,
      },
    );
    expect((result as { stdout: string }).stdout).toBe("ok");
  });

  it("delegates fsRead to the backend with the sandbox context", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    const result = await callExecute(tools, "fsRead", { path: "README.md" });
    expect(mocks.fsRead).toHaveBeenCalledWith(
      ctx,
      { path: "README.md" },
      {
        signal: expect.any(AbortSignal) as unknown,
      },
    );
    expect((result as { content: string }).content).toBe("hello");
  });

  it("delegates fsWrite to the backend with the sandbox context", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    await callExecute(tools, "fsWrite", {
      path: "a.txt",
      content: "hi",
      mode: "create",
    });
    expect(mocks.fsWrite).toHaveBeenCalledWith(
      ctx,
      { path: "a.txt", content: "hi", mode: "create" },
      { signal: expect.any(AbortSignal) as unknown },
    );
  });

  it("delegates fsEdit to the backend with the sandbox context", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    await callExecute(tools, "fsEdit", {
      path: "a.txt",
      oldString: "foo",
      newString: "bar",
    });
    expect(mocks.fsEdit).toHaveBeenCalledWith(
      ctx,
      { path: "a.txt", oldString: "foo", newString: "bar" },
      { signal: expect.any(AbortSignal) as unknown },
    );
  });

  it("delegates fsList to the backend with the sandbox context", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    await callExecute(tools, "fsList", { recursive: true });
    expect(mocks.fsList).toHaveBeenCalledWith(
      ctx,
      { recursive: true },
      {
        signal: expect.any(AbortSignal) as unknown,
      },
    );
  });

  it("does not touch input when workspace env is empty", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    await callExecute(tools, "shellExec", { command: "ls", env: { A: "1" } });
    expect(mocks.shellExec).toHaveBeenCalledWith(
      ctx,
      { command: "ls", env: { A: "1" } },
      { signal: expect.any(AbortSignal) as unknown },
    );
  });

  it("merges workspace env on top of input.env (workspace wins on collision)", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(
      backend,
      ctx,
      {
        OPENAI_API_KEY: "sk-real",
        NODE_ENV: "production",
      },
      noFileReading,
    );
    await callExecute(tools, "shellExec", {
      command: "node script.js",
      env: { OPENAI_API_KEY: "sk-spoof", FOO: "bar" },
    });
    expect(mocks.shellExec).toHaveBeenCalledWith(
      ctx,
      {
        command: "node script.js",
        env: {
          FOO: "bar",
          OPENAI_API_KEY: "sk-real",
          NODE_ENV: "production",
        },
      },
      { signal: expect.any(AbortSignal) as unknown },
    );
  });

  it("injects workspace env when input has no env field", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(
      backend,
      ctx,
      { GITHUB_TOKEN: "ghp-x" },
      noFileReading,
    );
    await callExecute(tools, "shellExec", { command: "gh repo list" });
    expect(mocks.shellExec).toHaveBeenCalledWith(
      ctx,
      { command: "gh repo list", env: { GITHUB_TOKEN: "ghp-x" } },
      { signal: expect.any(AbortSignal) as unknown },
    );
  });
  it("hands the backend the run's signal alongside the context", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    const controller = new AbortController();

    await callExecute(tools, "fsRead", { path: "a.txt" }, controller.signal);

    expect(mocks.fsRead).toHaveBeenCalledWith(
      ctx,
      { path: "a.txt" },
      { signal: controller.signal },
    );
  });

  it("runs a two-argument backend written before the signal existed", async () => {
    const backend = {
      shellExec: (_ctx: SandboxContext, input: { command: string }) =>
        Promise.resolve({
          stdout: input.command,
          stderr: "",
          exitCode: 0,
          truncated: false,
          durationMs: 1,
        }),
    } as unknown as SandboxBackend;

    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    const result = await callExecute(
      tools,
      "shellExec",
      { command: "ls" },
      new AbortController().signal,
    );

    expect((result as { stdout: string }).stdout).toBe("ls");
  });

  it("hands the backend a never-firing signal when the SDK supplies none", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);

    await callExecute(tools, "fsList", { recursive: true }, null);

    expect(mocks.fsList).toHaveBeenCalledWith(
      ctx,
      { recursive: true },
      { signal: expect.any(AbortSignal) as unknown },
    );
    const [, , options] = mocks.fsList.mock.calls[0] as [
      unknown,
      unknown,
      { signal: AbortSignal },
    ];
    expect(options.signal.aborted).toBe(false);
  });

  it("rejects when the run aborts while a backend call is still in flight", async () => {
    const backend = {
      shellExec: () => new Promise<never>(() => {}),
    } as unknown as SandboxBackend;

    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    const controller = new AbortController();
    const inflight = callExecute(
      tools,
      "shellExec",
      { command: "sleep 300" },
      controller.signal,
    );

    controller.abort();

    await expect(inflight).rejects.toThrow(/cancelled/i);
  });

  it("does not call the backend at all when the signal has already aborted", async () => {
    const { backend, mocks } = makeBackend();
    const tools = createSandboxTools(backend, ctx, {}, noFileReading);
    const controller = new AbortController();
    controller.abort();

    await expect(
      callExecute(tools, "fsList", {}, controller.signal),
    ).rejects.toThrow(/cancelled/i);
    expect(mocks.fsList).not.toHaveBeenCalled();
  });
});

describe("fsDownload", () => {
  const withReadBytes = () => {
    const { mocks } = makeBackend();
    const fsReadBytes = vi.fn();
    return {
      backend: { ...mocks, fsReadBytes } as unknown as SandboxBackend,
      mocks,
      fsReadBytes,
    };
  };

  it("is offered only when the backend implements fsReadBytes", () => {
    expect(
      createSandboxTools(makeBackend().backend, ctx, {}, noFileReading),
    ).not.toHaveProperty("fsDownload");
    expect(
      createSandboxTools(withReadBytes().backend, ctx, {}, noFileReading),
    ).toHaveProperty("fsDownload");
  });

  it("returns the path and size, and no URL, without reading the bytes", async () => {
    const { backend, mocks, fsReadBytes } = withReadBytes();
    mocks.fsList.mockResolvedValue({
      entries: [{ path: "report.pdf", type: "file", size: 1234 }],
      truncated: false,
    });
    const result = await callExecute(
      createSandboxTools(backend, ctx, {}, noFileReading),
      "fsDownload",
      { path: "out/report.pdf" },
    );
    expect(result).toEqual({ path: "out/report.pdf", size: 1234 });
    expect(JSON.stringify(result)).not.toMatch(/https?:|\/sandbox\/file/);
    expect(mocks.fsList).toHaveBeenCalledWith(
      ctx,
      { path: "out", glob: "report.pdf" },
      { signal: expect.any(AbortSignal) as unknown },
    );
    expect(fsReadBytes).not.toHaveBeenCalled();
  });

  it("errors on a missing path", async () => {
    const { backend } = withReadBytes();
    await expect(
      callExecute(
        createSandboxTools(backend, ctx, {}, noFileReading),
        "fsDownload",
        {
          path: "nope.txt",
        },
      ),
    ).rejects.toThrow(/no such file.*nope\.txt/i);
  });

  it("errors on a directory", async () => {
    const { backend, mocks } = withReadBytes();
    mocks.fsList.mockResolvedValue({
      entries: [{ path: "out", type: "dir" }],
      truncated: false,
    });
    await expect(
      callExecute(
        createSandboxTools(backend, ctx, {}, noFileReading),
        "fsDownload",
        {
          path: "out",
        },
      ),
    ).rejects.toThrow(/directory/i);
  });

  it("errors on a file over the transfer bound, naming the bound", async () => {
    const { backend, mocks } = withReadBytes();
    mocks.fsList.mockResolvedValue({
      entries: [{ path: "big.bin", type: "file", size: 25 * 1024 * 1024 + 1 }],
      truncated: false,
    });
    await expect(
      callExecute(
        createSandboxTools(backend, ctx, {}, noFileReading),
        "fsDownload",
        {
          path: "big.bin",
        },
      ),
    ).rejects.toThrow(/25 MiB/);
  });
});

describe("fsView", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);

  const viewing = (
    file: { path: string; bytes: Uint8Array },
    fileTypes: string[] = ["image/*", "application/pdf"],
    maxExtractedTextChars = DEFAULT_MAX_EXTRACTED_TEXT_CHARS,
  ) => {
    const { mocks } = makeBackend();
    mocks.fsList.mockResolvedValue({
      entries: [
        {
          path: file.path.split("/").pop(),
          type: "file",
          size: file.bytes.length,
        },
      ],
      truncated: false,
    });
    const fsReadBytes = vi.fn().mockResolvedValue(file.bytes);
    const backend = { ...mocks, fsReadBytes } as unknown as SandboxBackend;
    const tools = createSandboxTools(backend, ctx, {}, () =>
      Promise.resolve({
        passthroughFileTypes: fileTypes,
        maxExtractedTextChars,
      }),
    );
    return { tools, mocks, fsReadBytes };
  };

  const view = async (
    tools: ReturnType<typeof createSandboxTools>,
    path: string,
  ) => {
    const output = await callExecute(tools, "fsView", { path });
    const modelOutput = await tools.fsView.toModelOutput!({
      toolCallId: "test",
      input: { path },
      output,
    });
    return { output, modelOutput };
  };

  const attachedBytes = (modelOutput: unknown): Uint8Array => {
    const content = modelOutput as {
      value: { type: string; data?: { data: Uint8Array } }[];
    };
    const attached = content.value.find((part) => part.type === "file");
    if (!attached?.data) throw new Error("no attached file");
    return attached.data.data;
  };

  it("is offered only when the backend implements fsReadBytes", () => {
    expect(
      createSandboxTools(makeBackend().backend, ctx, {}, noFileReading),
    ).not.toHaveProperty("fsView");
    expect(viewing({ path: "a.png", bytes: PNG }).tools).toHaveProperty(
      "fsView",
    );
  });

  it("returns only the path, size and media type — never the bytes", async () => {
    const { tools, fsReadBytes } = viewing({
      path: "out/chart.png",
      bytes: PNG,
    });
    const { output } = await view(tools, "out/chart.png");
    expect(output).toEqual({
      path: "out/chart.png",
      size: PNG.length,
      mediaType: "image/png",
    });
    expect(fsReadBytes).toHaveBeenCalledWith(
      ctx,
      { path: "out/chart.png", maxBytes: 25 * 1024 * 1024 },
      { signal: expect.any(AbortSignal) as unknown },
    );
  });

  it("sends a native file as a text part naming it, then the file", async () => {
    const { tools } = viewing({ path: "chart.png", bytes: PNG });
    const { modelOutput } = await view(tools, "chart.png");
    expect(modelOutput).toEqual({
      type: "content",
      value: [
        { type: "text", text: "`chart.png` (image/png, 8 B) attached below." },
        {
          type: "file",
          data: { type: "data", data: PNG },
          mediaType: "image/png",
          filename: "chart.png",
        },
      ],
    });
  });

  it("downscales an image over the model's image cap before attaching it", async () => {
    const bytes = await oversizedJpeg();
    const { tools } = viewing({ path: "photo.jpg", bytes });

    const { modelOutput } = await view(tools, "photo.jpg");

    const meta = await sharp(
      Buffer.from(attachedBytes(modelOutput)),
    ).metadata();
    expect(Math.max(meta.width, meta.height)).toBeLessThanOrEqual(
      MAX_MODEL_IMAGE_LONG_EDGE,
    );
  });

  it("sends an image within the cap byte-for-byte", async () => {
    const bytes = await tinyPng();
    const { tools } = viewing({ path: "tiny.png", bytes });

    const { modelOutput } = await view(tools, "tiny.png");

    expect(Buffer.from(attachedBytes(modelOutput)).equals(bytes)).toBe(true);
  });

  it("refuses an oversized animated image rather than flattening it", async () => {
    const { tools } = viewing({
      path: "loop.gif",
      bytes: await oversizedAnimatedGif(),
    });

    await expect(
      callExecute(tools, "fsView", { path: "loop.gif" }),
    ).rejects.toThrow(/animated/i);
  });

  it("sends a native PDF as is, without extracting it", async () => {
    const pdf = new TextEncoder().encode("%PDF-not-really");
    const { tools } = viewing({ path: "doc.pdf", bytes: pdf });
    const { modelOutput } = await view(tools, "doc.pdf");
    expect(modelOutput).toMatchObject({
      type: "content",
      value: [
        { type: "text" },
        { type: "file", mediaType: "application/pdf", data: { data: pdf } },
      ],
    });
  });

  it("inlines a text file the model does not take natively", async () => {
    const { tools } = viewing(
      { path: "notes.md", bytes: new TextEncoder().encode("# hi") },
      [],
    );
    const { modelOutput } = await view(tools, "notes.md");
    expect(modelOutput).toEqual({
      type: "content",
      value: [
        {
          type: "text",
          text: "`notes.md` (text/markdown, 4 B) attached below.",
        },
        { type: "text", text: "[file: notes.md]\n\n```\n# hi\n```" },
      ],
    });
  });

  it("caps a large inlined text file the same way as extracted text", async () => {
    const { tools } = viewing(
      { path: "notes.md", bytes: new TextEncoder().encode("abcdefghij") },
      [],
      4,
    );
    const { modelOutput } = await view(tools, "notes.md");
    expect(modelOutput).toEqual({
      type: "content",
      value: [
        {
          type: "text",
          text: "`notes.md` (text/markdown, 10 B) attached below.",
        },
        {
          type: "text",
          text: "[file: notes.md]\n\n```\nabcd\n```\n\n[file truncated: first 4 of 10 characters]",
        },
      ],
    });
  });

  it("sends extracted text for a PDF the model does not take natively", async () => {
    const { tools } = viewing(
      { path: "scan.pdf", bytes: new TextEncoder().encode("not a real pdf") },
      [],
    );
    const { modelOutput } = await view(tools, "scan.pdf");
    expect(modelOutput).toEqual({
      type: "content",
      value: [
        {
          type: "text",
          text: "`scan.pdf` (application/pdf, 14 B) attached below.",
        },
        {
          type: "text",
          text: "[no readable text could be extracted from scan.pdf — it may be a scanned or image-only document]",
        },
      ],
    });
  });

  it("errors on a file type the model cannot read", async () => {
    const { tools } = viewing({ path: "chart.png", bytes: PNG }, []);
    await expect(
      callExecute(tools, "fsView", { path: "chart.png" }),
    ).rejects.toThrow(/cannot read image\/png/i);
  });

  it("gives an unknown extension a generic media type", async () => {
    const { tools } = viewing({ path: "blob.xyz", bytes: PNG }, [
      "application/octet-stream",
    ]);
    const { output } = await view(tools, "blob.xyz");
    expect(output).toMatchObject({ mediaType: "application/octet-stream" });
  });

  it("errors on a missing path, a directory, or a file over the bound", async () => {
    const { tools, mocks } = viewing({ path: "a.png", bytes: PNG });
    mocks.fsList.mockResolvedValueOnce({ entries: [], truncated: false });
    await expect(
      callExecute(tools, "fsView", { path: "a.png" }),
    ).rejects.toThrow(/no such file/i);
    mocks.fsList.mockResolvedValueOnce({
      entries: [{ path: "out", type: "dir" }],
      truncated: false,
    });
    await expect(callExecute(tools, "fsView", { path: "out" })).rejects.toThrow(
      /directory/i,
    );
    mocks.fsList.mockResolvedValueOnce({
      entries: [{ path: "a.png", type: "file", size: 25 * 1024 * 1024 + 1 }],
      truncated: false,
    });
    await expect(
      callExecute(tools, "fsView", { path: "a.png" }),
    ).rejects.toThrow(/25 MiB/);
  });
});

describe("relativePathSchema", () => {
  it("accepts a path that stays inside the workspace root", () => {
    for (const path of [
      "a.txt",
      "a/b/c.txt",
      "a/./b.txt",
      "a/b/../c.txt",
      "..notes.txt",
      ".",
    ]) {
      expect(relativePathSchema.safeParse(path).success, path).toBe(true);
    }
  });

  it("refuses an absolute path", () => {
    for (const path of ["/etc/passwd", "/"]) {
      expect(relativePathSchema.safeParse(path).success, path).toBe(false);
    }
  });

  it("refuses a path whose segments resolve above the root", () => {
    for (const path of [
      "..",
      "../a.txt",
      "../../etc/passwd",
      "a/../../b",
      "a/../../../b",
    ]) {
      expect(relativePathSchema.safeParse(path).success, path).toBe(false);
    }
  });

  it("tells the model what it refused, so the next call can correct it", () => {
    const result = relativePathSchema.safeParse("../etc/passwd");

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toMatch(
      /inside the workspace root/,
    );
  });
});
