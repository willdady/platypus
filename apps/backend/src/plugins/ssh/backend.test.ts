import { describe, it, expect, beforeEach, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { SANDBOX_TRANSFER_MAX_BYTES } from "@platypuschat/plugin-sdk";

type ExecConfig = {
  stdout?: string | Buffer;
  stderr?: string | Buffer;
  exitCode?: number;
  closeDelayMs?: number;
  hangOpen?: boolean;
  noExit?: boolean;
  exitSignal?: string;
  execError?: Error;
  channelError?: Error;
};

type MockState = {
  connectConfigs: Record<string, unknown>[];
  execCommands: string[];
  execQueue: ExecConfig[];
  resolvedRoot: string;
  connectShouldFail: Error | null;
  rootCreateFails: boolean;
  rootExecError: Error | null;
  rootChannelError: Error | null;
  ended: number;
  files: Map<string, Buffer>;
  dirs: Set<string>;
  handles: Map<number, { path: string; flag: string }>;
  nextHandle: number;
  sftpOpens: number;
  sftpShouldFail: Error | null;
  presentedHostKey: Buffer | null;
  connectDelayMs: number;
  sftpReadDelayMs: number;
  resolveRealPath: ((root: string, absPath: string) => string | null) | null;
  clients: import("node:events").EventEmitter[];
};

let mockState: MockState;

// why: vi.mock hoists above imports, so the fakes and EventEmitter must live in the factory
vi.mock("ssh2", () => {
  const { EventEmitter } =
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("node:events") as typeof import("node:events");

  const toBuf = (v: string | Buffer): Buffer =>
    typeof v === "string" ? Buffer.from(v, "utf8") : v;

  class FakeChannel extends EventEmitter {
    stderr = new EventEmitter();
    closed = false;

    close(): void {
      if (this.closed) return;
      this.closed = true;
      this.emit("close");
    }

    destroy(): this {
      this.close();
      return this;
    }
  }

  const encodeHandle = (id: number): Buffer => {
    const h = Buffer.alloc(4);
    h.writeUInt32BE(id, 0);
    return h;
  };
  const handleId = (handle: Buffer): number => handle.readUInt32BE(0);

  class FakeSFTP extends EventEmitter {
    stat(
      path: string,
      cb: (err: Error | undefined, stats?: { size: number }) => void,
    ): void {
      if (mockState.files.has(path)) {
        cb(undefined, { size: mockState.files.get(path)!.length });
      } else if (mockState.dirs.has(path)) {
        cb(undefined, { size: 0 });
      } else {
        cb(new Error("No such file"));
      }
    }

    mkdir(path: string, cb: (err?: Error) => void): void {
      if (mockState.dirs.has(path) || mockState.files.has(path)) {
        cb(new Error("Failure: already exists"));
        return;
      }
      mockState.dirs.add(path);
      cb(undefined);
    }

    open(
      path: string,
      flag: string,
      cb: (err: Error | undefined, handle?: Buffer) => void,
    ): void {
      if (flag === "r") {
        if (!mockState.files.has(path)) {
          cb(new Error("No such file"));
          return;
        }
      } else if (flag === "wx") {
        if (mockState.files.has(path)) {
          cb(new Error("Failure: file already exists"));
          return;
        }
        mockState.files.set(path, Buffer.alloc(0));
      } else {
        mockState.files.set(path, Buffer.alloc(0));
      }
      const id = mockState.nextHandle++;
      mockState.handles.set(id, { path, flag });
      cb(undefined, encodeHandle(id));
    }

    close(handle: Buffer, cb: (err?: Error) => void): void {
      mockState.handles.delete(handleId(handle));
      cb(undefined);
    }

    fstat(
      handle: Buffer,
      cb: (err: Error | undefined, stats?: { size: number }) => void,
    ): void {
      const h = mockState.handles.get(handleId(handle));
      const buf = h ? (mockState.files.get(h.path) ?? Buffer.alloc(0)) : null;
      if (!buf) {
        cb(new Error("Invalid handle"));
        return;
      }
      cb(undefined, { size: buf.length });
    }

    read(
      handle: Buffer,
      buf: Buffer,
      off: number,
      len: number,
      position: number,
      cb: (err: Error | undefined, bytesRead: number, buffer: Buffer) => void,
    ): void {
      const h = mockState.handles.get(handleId(handle))!;
      const content = mockState.files.get(h.path) ?? Buffer.alloc(0);
      const slice = content.subarray(position, position + len);
      slice.copy(buf, off);
      if (mockState.sftpReadDelayMs > 0) {
        setTimeout(
          () => cb(undefined, slice.length, buf),
          mockState.sftpReadDelayMs,
        );
        return;
      }
      cb(undefined, slice.length, buf);
    }

    write(
      handle: Buffer,
      buf: Buffer,
      off: number,
      len: number,
      position: number,
      cb: (err?: Error) => void,
    ): void {
      const h = mockState.handles.get(handleId(handle))!;
      let content = mockState.files.get(h.path) ?? Buffer.alloc(0);
      const end = position + len;
      if (content.length < end) {
        const grown = Buffer.alloc(end);
        content.copy(grown);
        content = grown;
      }
      buf.copy(content, position, off, off + len);
      mockState.files.set(h.path, content);
      cb(undefined);
    }
  }

  class FakeClient extends EventEmitter {
    constructor() {
      super();
      mockState.clients.push(this);
    }

    connect(config: Record<string, unknown>): this {
      mockState.connectConfigs.push(config);
      if (mockState.connectShouldFail) {
        this.emit("error", mockState.connectShouldFail);
        return this;
      }
      const verifier = config.hostVerifier as
        ((key: Buffer) => boolean) | undefined;
      if (typeof verifier === "function") {
        const presented = mockState.presentedHostKey ?? Buffer.alloc(0);
        if (!verifier(presented)) {
          this.emit("error", new Error("Handshake failed: host key rejected"));
          return this;
        }
      }
      if (mockState.connectDelayMs > 0) {
        setTimeout(() => this.emit("ready"), mockState.connectDelayMs);
        return this;
      }
      this.emit("ready");
      return this;
    }

    exec(
      command: string,
      cb: (err: Error | undefined, channel: FakeChannel) => void,
    ): this {
      const isResolver = command.includes("# platypus-realpath resolve");
      const isCheck = command.includes("# platypus-realpath check");
      const isResolve = command.includes('printf %s "$ROOT"');
      const isHidden = isResolver || isCheck;
      if (!isHidden) mockState.execCommands.push(command);
      let cfg: ExecConfig;
      if (isResolver || isCheck) {
        const words = shellWords(command);
        const root = isResolver ? words.at(-2)! : words.at(-1)!;
        const path = isResolver ? words.at(-1)! : words.at(-2)!;
        const resolved = mockState.resolveRealPath
          ? mockState.resolveRealPath(root, path)
          : path;
        if (isResolver) {
          cfg =
            resolved === null
              ? { exitCode: 1 }
              : { stdout: `${root}\0${resolved}\0`, exitCode: 0 };
        } else {
          const inside =
            resolved === null ||
            root === "/" ||
            resolved === root ||
            resolved.startsWith(`${root}/`);
          cfg = { exitCode: inside ? 0 : 1 };
        }
      } else {
        cfg = isResolve
          ? {
              stdout: mockState.resolvedRoot,
              stderr: mockState.rootCreateFails
                ? "permission denied"
                : undefined,
              exitCode: mockState.rootCreateFails ? 1 : 0,
              execError: mockState.rootExecError ?? undefined,
              channelError: mockState.rootChannelError ?? undefined,
            }
          : (mockState.execQueue.shift() ?? { exitCode: 0 });
      }

      if (cfg.hangOpen) return this;

      if (cfg.execError) {
        cb(cfg.execError, undefined as unknown as FakeChannel);
        return this;
      }

      const channel = new FakeChannel();
      cb(undefined, channel);

      if (cfg.channelError) {
        channel.emit("error", cfg.channelError);
        return this;
      }

      const emit = () => {
        if (channel.closed) return;
        if (cfg.stdout) channel.emit("data", toBuf(cfg.stdout));
        if (cfg.stderr) channel.stderr.emit("data", toBuf(cfg.stderr));
        if (cfg.exitSignal) channel.emit("exit", null, cfg.exitSignal);
        else if (!cfg.noExit) channel.emit("exit", cfg.exitCode ?? 0);
        channel.closed = true;
        channel.emit("close");
      };

      if (cfg.closeDelayMs && cfg.closeDelayMs > 0) {
        setTimeout(emit, cfg.closeDelayMs);
      } else {
        emit();
      }
      return this;
    }

    sftp(cb: (err: Error | undefined, sftp?: FakeSFTP) => void): this {
      mockState.sftpOpens += 1;
      if (mockState.sftpShouldFail) {
        cb(mockState.sftpShouldFail);
      } else {
        cb(undefined, new FakeSFTP());
      }
      return this;
    }

    end(): this {
      mockState.ended += 1;
      this.emit("close");
      return this;
    }
  }

  return { Client: FakeClient };
});

import {
  createSshSandboxBackend,
  sshSandboxConfigSchema,
  sshSandboxCredentialsSchema,
} from "./backend.ts";
import { logger } from "../../logger.ts";
import { plugin } from "./index.ts";
import { loadPlugins } from "../loader.ts";
import {
  makeFakePluginLogger,
  shellWords,
  type FakePluginLogger,
} from "../../test-utils.ts";
import {
  MAX_READ_BYTES,
  MAX_SHELL_OUTPUT_BYTES,
  SHELL_OUTPUT_HEAD_BYTES,
  SHELL_OUTPUT_TAIL_BYTES,
} from "../../sandbox/index.ts";
import type {
  SandboxBackendRegistration,
  SandboxContext,
} from "../../sandbox/types.ts";

const ctx: SandboxContext = {
  orgId: "org-1",
  workspaceId: "ws-abc",
  userId: "user-1",
};
const callOptions = { signal: new AbortController().signal };

const CONFIG = {
  host: "ssh.example.com",
  port: 22,
  user: "platypus",
};
const CREDENTIALS = { privateKey: "PRIVATE_KEY_PEM" };

const HOST_KEY_B64 =
  "AAAAC3NzaC1lZDI1NTE5AAAAIExampleHostKeyBlobBytesForTestingAbc123";
const WRONG_HOST_KEY_B64 =
  "AAAAC3NzaC1lZDI1NTE5AAAAIWrongWrongWrongWrongWrongWrongWrong99999";

function resetMockState() {
  mockState = {
    connectConfigs: [],
    execCommands: [],
    execQueue: [],
    resolvedRoot: "/home/platypus/platypus-workspace",
    connectShouldFail: null,
    rootCreateFails: false,
    rootExecError: null,
    rootChannelError: null,
    ended: 0,
    files: new Map(),
    dirs: new Set(),
    handles: new Map(),
    nextHandle: 1,
    sftpOpens: 0,
    sftpShouldFail: null,
    presentedHostKey: null,
    connectDelayMs: 0,
    sftpReadDelayMs: 0,
    resolveRealPath: null,
    clients: [],
  };
}

function queueExec(cfg: ExecConfig = {}) {
  mockState.execQueue.push(cfg);
}

let pluginLogger: FakePluginLogger;

const withPluginLogger = () => ({
  config: {},
  credentials: {},
  logger: pluginLogger,
});

beforeEach(() => {
  resetMockState();
  vi.clearAllMocks();
  pluginLogger = makeFakePluginLogger();
});

describe("sshSandboxConfigSchema / credentialsSchema", () => {
  it("defaults port to 22 and accepts optional rootDir/hostKey", () => {
    const parsed = sshSandboxConfigSchema.parse({
      host: "h",
      user: "u",
    });
    expect(parsed.port).toBe(22);
    expect(parsed.rootDir).toBeUndefined();
    expect(parsed.hostKey).toBeUndefined();
  });

  it("rejects unknown config fields (strict) and missing host/user", () => {
    expect(sshSandboxConfigSchema.safeParse({ user: "u" }).success).toBe(false);
    expect(sshSandboxConfigSchema.safeParse({ host: "h" }).success).toBe(false);
    expect(
      sshSandboxConfigSchema.safeParse({ host: "h", user: "u", extra: 1 })
        .success,
    ).toBe(false);
  });

  it("requires a privateKey and allows an optional passphrase", () => {
    expect(sshSandboxCredentialsSchema.safeParse({}).success).toBe(false);
    expect(
      sshSandboxCredentialsSchema.safeParse({ privateKey: "k" }).success,
    ).toBe(true);
    expect(
      sshSandboxCredentialsSchema.safeParse({
        privateKey: "k",
        passphrase: "p",
      }).success,
    ).toBe(true);
  });
});

describe("SshSandboxTransport — connect", () => {
  it("connects with public-key auth and creates the default workspace root", async () => {
    queueExec({ stdout: "hi", exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "echo hi" }, callOptions);

    expect(mockState.connectConfigs).toHaveLength(1);
    const cc = mockState.connectConfigs[0];
    expect(cc.host).toBe("ssh.example.com");
    expect(cc.port).toBe(22);
    expect(cc.username).toBe("platypus");
    expect(cc.privateKey).toBe("PRIVATE_KEY_PEM");

    expect(mockState.execCommands[0]).toContain(
      'ROOT="$HOME/platypus-workspace"',
    );
    expect(mockState.execCommands[0]).toContain('mkdir -p "$ROOT"');
    expect(mockState.execCommands[0]).toContain('printf %s "$ROOT"');
  });

  it("passes the passphrase through when provided", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      {
        privateKey: "K",
        passphrase: "secret",
      },
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);
    expect(mockState.connectConfigs[0].passphrase).toBe("secret");
  });

  it("uses a custom rootDir when configured", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      { ...CONFIG, rootDir: "/srv/agent" },
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);
    expect(mockState.execCommands[0]).toContain("ROOT='/srv/agent'");
  });

  it("rejects when the SSH connection errors", async () => {
    mockState.connectShouldFail = new Error("auth failed");
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(
      backend.shellExec(ctx, { command: "true" }, callOptions),
    ).rejects.toThrow(/auth failed/);
  });

  it("throws when the workspace root cannot be created and closes the client", async () => {
    mockState.rootCreateFails = true;
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(
      backend.shellExec(ctx, { command: "true" }, callOptions),
    ).rejects.toThrow(/failed to create workspace root/);
    expect(mockState.ended).toBe(1);
  });

  it("closes the client when opening the workspace-root channel is refused", async () => {
    const refused = new Error(
      "SSH channel open failed: administratively prohibited",
    );
    mockState.rootExecError = refused;
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(
      backend.shellExec(ctx, { command: "true" }, callOptions),
    ).rejects.toBe(refused);
    expect(mockState.ended).toBe(1);
  });

  it("closes the client when the workspace-root channel errors after opening", async () => {
    const channelErr = new Error("channel closed by peer before exit");
    mockState.rootChannelError = channelErr;
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(
      backend.shellExec(ctx, { command: "true" }, callOptions),
    ).rejects.toBe(channelErr);
    expect(mockState.ended).toBe(1);
  });

  it("opens a fresh connection and succeeds on the next call after setup fails", async () => {
    mockState.rootExecError = new Error("SSH channel open failed: refused");
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(
      backend.shellExec(ctx, { command: "true" }, callOptions),
    ).rejects.toThrow(/refused/);
    expect(mockState.connectConfigs).toHaveLength(1);
    expect(mockState.ended).toBe(1);

    mockState.rootExecError = null;
    queueExec({ stdout: "ok", exitCode: 0 });
    const result = await backend.shellExec(
      ctx,
      { command: "echo ok" },
      callOptions,
    );
    expect(result.exitCode).toBe(0);
    expect(mockState.connectConfigs).toHaveLength(2);
    expect(mockState.ended).toBe(1);
  });
});

describe("SshSandboxTransport — host-key verification", () => {
  it("connects when the pinned hostKey matches the presented host key", async () => {
    queueExec({ exitCode: 0 });
    mockState.presentedHostKey = Buffer.from(HOST_KEY_B64, "base64");
    const backend = createSshSandboxBackend(
      { ...CONFIG, hostKey: `ssh-ed25519 ${HOST_KEY_B64}` },
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);

    expect(mockState.connectConfigs).toHaveLength(1);
    expect(typeof mockState.connectConfigs[0].hostVerifier).toBe("function");
    expect(mockState.execCommands.length).toBeGreaterThan(0);
    expect(pluginLogger.warn).not.toHaveBeenCalled();
  });

  it("rejects the connection with a clear error when the pin mismatches", async () => {
    mockState.presentedHostKey = Buffer.from(HOST_KEY_B64, "base64");
    const backend = createSshSandboxBackend(
      { ...CONFIG, hostKey: WRONG_HOST_KEY_B64 },
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(
      backend.shellExec(ctx, { command: "true" }, callOptions),
    ).rejects.toThrow(/host-key verification failed/);
    expect(mockState.execCommands).toHaveLength(0);
  });

  it("connects without a hostVerifier and warns exactly once when no hostKey is pinned", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);

    expect(mockState.connectConfigs[0].hostVerifier).toBeUndefined();
    expect(pluginLogger.warn).toHaveBeenCalledTimes(1);
    expect(pluginLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ host: "ssh.example.com" }),
      expect.stringContaining("WITHOUT host-key verification"),
    );
  });

  it.each([
    ["comment-only", "# not a key", /empty or comment-only/],
    [
      "several tokens, none a key blob",
      "ssh-ed25519 notakey",
      /could not find/,
    ],
    ["a sole token that decodes to nothing", "!!!", /did not decode/],
  ])(
    "throws a clear error when the pinned hostKey is %s",
    async (_label, hostKey, expected) => {
      const backend = createSshSandboxBackend(
        { ...CONFIG, hostKey },
        CREDENTIALS,
        withPluginLogger(),
      );
      await expect(
        backend.shellExec(ctx, { command: "true" }, callOptions),
      ).rejects.toThrow(expected);
      expect(mockState.connectConfigs).toHaveLength(0);
    },
  );
});

describe("SshSandboxTransport — shellExec", () => {
  it("prefixes cd <rootDir> and returns stdout/stderr/exitCode/durationMs", async () => {
    queueExec({ stdout: "out", stderr: "err", exitCode: 3 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const res = await backend.shellExec(ctx, { command: "run" }, callOptions);

    const cmd = mockState.execCommands[1];
    expect(cmd).toBe(
      "cd '/home/platypus/platypus-workspace' && '/bin/sh' '-c' 'run'",
    );
    expect(res.stdout).toBe("out");
    expect(res.stderr).toBe("err");
    expect(res.exitCode).toBe(3);
    expect(res.truncated).toBe(false);
    expect(typeof res.durationMs).toBe("number");
  });

  it("resolves cwd relative to the rootDir", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(
      ctx,
      { command: "ls", cwd: "sub/dir" },
      callOptions,
    );
    expect(mockState.execCommands[1]).toBe(
      "cd '/home/platypus/platypus-workspace/sub/dir' && '/bin/sh' '-c' 'ls'",
    );
  });

  it("applies env via export statements (not the ssh2 env option)", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(
      ctx,
      {
        command: "printenv",
        env: { FOO: "bar", TOKEN: "a b'c" },
      },
      callOptions,
    );
    const cmd = mockState.execCommands[1];
    expect(cmd).toContain("export FOO='bar'; ");
    expect(cmd).toContain("export TOKEN='a b'\\''c'; ");
    expect(mockState.connectConfigs[0].env).toBeUndefined();
  });

  it("does not run the command when cd into cwd fails, even with env set", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(
      ctx,
      {
        command: "echo RAN",
        cwd: "does-not-exist",
        env: { A: "1", B: "2" },
      },
      callOptions,
    );
    const res = spawnSync("/bin/sh", ["-c", mockState.execCommands[1]], {
      encoding: "utf8",
    });
    expect(res.stdout).not.toContain("RAN");
    expect(res.status).not.toBe(0);
  });

  it("applies env and runs the command when cd into cwd succeeds", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(
      ctx,
      { command: 'echo "$A$B"', env: { A: "1", B: "2" } },
      callOptions,
    );
    const remoteCd = `cd '${mockState.resolvedRoot}' && `;
    expect(mockState.execCommands[1]).toContain(remoteCd);
    const cmd = mockState.execCommands[1].replace(
      remoteCd,
      `cd '${tmpdir()}' && `,
    );
    const res = spawnSync("/bin/sh", ["-c", cmd], { encoding: "utf8" });
    expect(res.stdout).toBe("12\n");
    expect(res.status).toBe(0);
  });

  it("drops env keys that are not valid POSIX identifiers", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(
      ctx,
      {
        command: "run",
        env: { GOOD: "1", "bad;rm -rf": "x" },
      },
      callOptions,
    );
    const cmd = mockState.execCommands[1];
    expect(cmd).toContain("export GOOD='1'; ");
    expect(cmd).not.toContain("rm -rf");
  });

  it("keeps both ends of the ssh2 stream once the caller's stdout cap is reached", async () => {
    const huge = "a".repeat(MAX_SHELL_OUTPUT_BYTES + 5_000);
    queueExec({ stdout: huge, exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const res = await backend.shellExec(ctx, { command: "yes" }, callOptions);
    expect(res.stdout.startsWith("a".repeat(SHELL_OUTPUT_HEAD_BYTES))).toBe(
      true,
    );
    expect(res.stdout.endsWith("a".repeat(SHELL_OUTPUT_TAIL_BYTES))).toBe(true);
    expect(res.stdout).toContain("bytes omitted");
    expect(res.truncated).toBe(true);
  });

  it("returns exit code 124 when a command exceeds its timeout", async () => {
    queueExec({ closeDelayMs: 200, exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const res = await backend.shellExec(
      ctx,
      {
        command: "sleep 5",
        timeoutMs: 20,
      },
      callOptions,
    );
    expect(res.exitCode).toBe(124);
  });

  it("closes the channel and rejects when the turn is cancelled", async () => {
    queueExec({ closeDelayMs: 5_000, exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const controller = new AbortController();
    const inflight = backend.shellExec(
      ctx,
      { command: "sleep 300" },
      { signal: controller.signal },
    );
    await vi.waitFor(() => expect(mockState.execCommands).toHaveLength(2));
    controller.abort();

    await expect(inflight).rejects.toThrow(/cancelled/i);
  });

  it("stops waiting when the channel never opens", async () => {
    queueExec({ hangOpen: true });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const controller = new AbortController();
    const inflight = backend.shellExec(
      ctx,
      { command: "ls" },
      { signal: controller.signal },
    );
    await vi.waitFor(() => expect(mockState.execCommands).toHaveLength(2));
    controller.abort();

    await expect(inflight).rejects.toThrow(/cancelled/i);
  });
});

describe("SshSandboxTransport — connection lifecycle", () => {
  it("stops one caller waiting on a slow connect without tearing it down for the others", async () => {
    mockState.connectDelayMs = 50;
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const controller = new AbortController();
    const cancelled = backend.shellExec(
      ctx,
      { command: "a" },
      { signal: controller.signal },
    );
    const other = backend.shellExec(ctx, { command: "b" }, callOptions);
    await vi.waitFor(() => expect(mockState.connectConfigs).toHaveLength(1));
    controller.abort();

    await expect(cancelled).rejects.toThrow(/cancelled/i);
    expect(mockState.execCommands).toHaveLength(0);
    await expect(other).resolves.toMatchObject({ exitCode: 0 });
    expect(mockState.ended).toBe(0);
  });

  it("reuses a single connection across tool calls within a turn", async () => {
    queueExec({ exitCode: 0 });
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "a" }, callOptions);
    await backend.shellExec(ctx, { command: "b" }, callOptions);

    expect(mockState.connectConfigs).toHaveLength(1);
    expect(mockState.execCommands).toHaveLength(3);
  });

  it("concurrent first-callers share one connect (inflight promise)", async () => {
    queueExec({ exitCode: 0 });
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await Promise.all([
      backend.shellExec(ctx, { command: "a" }, callOptions),
      backend.shellExec(ctx, { command: "b" }, callOptions),
    ]);
    expect(mockState.connectConfigs).toHaveLength(1);
  });

  it("closes the connection via the idle reaper after inactivity", async () => {
    vi.useFakeTimers();
    try {
      queueExec({ exitCode: 0 });
      const backend = createSshSandboxBackend(
        CONFIG,
        CREDENTIALS,
        withPluginLogger(),
      );
      await backend.shellExec(ctx, { command: "true" }, callOptions);
      expect(mockState.ended).toBe(0);

      await vi.advanceTimersByTimeAsync(60_000);
      expect(mockState.ended).toBe(1);

      queueExec({ exitCode: 0 });
      await backend.shellExec(ctx, { command: "again" }, callOptions);
      expect(mockState.connectConfigs).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("SshSandboxTransport — a connection that drops", () => {
  it("logs an error on the live connection instead of throwing, then reconnects", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);

    expect(() =>
      mockState.clients[0].emit("error", new Error("read ECONNRESET")),
    ).not.toThrow();
    expect(pluginLogger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ host: "ssh.example.com" }),
      expect.stringContaining("connection error"),
    );

    queueExec({ exitCode: 0 });
    await backend.shellExec(ctx, { command: "again" }, callOptions);
    expect(mockState.connectConfigs).toHaveLength(2);
  });

  it("reconnects on the next call after the host closes the connection", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);

    mockState.clients[0].emit("close");

    queueExec({ exitCode: 0 });
    await backend.shellExec(ctx, { command: "again" }, callOptions);
    expect(mockState.connectConfigs).toHaveLength(2);
  });

  it("reports a command whose channel closes without an exit status as failed", async () => {
    queueExec({ stdout: "partial", noExit: true });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const res = await backend.shellExec(ctx, { command: "make" }, callOptions);
    expect(res.stdout).toBe("partial");
    expect(res.exitCode).toBe(255);
  });

  it("reports a signal-killed command as the shell would (128 + signal)", async () => {
    queueExec({ exitSignal: "SIGKILL" });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const res = await backend.shellExec(ctx, { command: "hog" }, callOptions);
    expect(res.exitCode).toBe(137);
  });
});

describe("SshSandboxTransport — the idle reaper waits for work in flight", () => {
  it("does not close the connection under a command that outlasts the idle timeout", async () => {
    vi.useFakeTimers();
    try {
      queueExec({ closeDelayMs: 90_000, stdout: "built", exitCode: 0 });
      const backend = createSshSandboxBackend(
        CONFIG,
        CREDENTIALS,
        withPluginLogger(),
      );
      const running = backend.shellExec(
        ctx,
        { command: "make", timeoutMs: 120_000 },
        callOptions,
      );

      await vi.advanceTimersByTimeAsync(89_000);
      expect(mockState.ended).toBe(0);

      await vi.advanceTimersByTimeAsync(1_000);
      const res = await running;
      expect(res.stdout).toBe("built");
      expect(res.exitCode).toBe(0);

      await vi.advanceTimersByTimeAsync(60_000);
      expect(mockState.ended).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not close the connection under an SFTP transfer that outlasts the idle timeout", async () => {
    vi.useFakeTimers();
    try {
      mockState.files.set(
        "/home/platypus/platypus-workspace/big.txt",
        Buffer.from("contents"),
      );
      mockState.sftpReadDelayMs = 90_000;
      const backend = createSshSandboxBackend(
        CONFIG,
        CREDENTIALS,
        withPluginLogger(),
      );
      const reading = backend.fsRead(ctx, { path: "big.txt" }, callOptions);

      await vi.advanceTimersByTimeAsync(89_000);
      expect(mockState.ended).toBe(0);

      await vi.advanceTimersByTimeAsync(1_000);
      await expect(reading).resolves.toMatchObject({ content: "contents" });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("SshSandboxTransport — close() at turn end", () => {
  it("disconnects the turn's connection", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);

    await backend.close?.();

    expect(mockState.ended).toBe(1);
  });

  it("disconnects a connection that finishes opening after the turn ended", async () => {
    mockState.connectDelayMs = 20;
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const pending = backend
      .shellExec(ctx, { command: "true" }, callOptions)
      .catch((err: unknown) => err);
    await vi.waitFor(() => expect(mockState.connectConfigs).toHaveLength(1));

    await backend.close?.();

    expect(await pending).toBeInstanceOf(Error);
    expect(mockState.ended).toBe(1);
  });

  it("is safe to call when never connected", async () => {
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(backend.close?.()).resolves.toBeUndefined();
    expect(mockState.ended).toBe(0);
  });
});

describe("SshSandboxTransport — destroy() is a no-op", () => {
  it("disconnects without running any remote mutation command", async () => {
    queueExec({ exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);
    const execCountBefore = mockState.execCommands.length;

    await backend.destroy(ctx);

    expect(mockState.execCommands.length).toBe(execCountBefore);
    expect(mockState.ended).toBe(1);
  });

  it("is safe to call when never connected", async () => {
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(backend.destroy(ctx)).resolves.toBeUndefined();
    expect(mockState.connectConfigs).toHaveLength(0);
    expect(mockState.ended).toBe(0);
  });
});

const ROOT = "/home/platypus/platypus-workspace";
const abs = (rel: string) => `${ROOT}/${rel}`;

function seedFile(rel: string, content: string | Buffer) {
  mockState.files.set(
    abs(rel),
    typeof content === "string" ? Buffer.from(content, "utf8") : content,
  );
}

describe("SshSandboxTransport — fs.write (SFTP)", () => {
  it("create mode fails cleanly when the target already exists", async () => {
    seedFile("exists.txt", "old");
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(
      backend.fsWrite(
        ctx,
        {
          path: "exists.txt",
          content: "new",
          mode: "create",
        },
        callOptions,
      ),
    ).rejects.toThrow(/already exists/);
    expect(mockState.files.get(abs("exists.txt"))?.toString("utf8")).toBe(
      "old",
    );
  });

  it("auto-creates parent directories (mkdir -p) before writing", async () => {
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.fsWrite(
      ctx,
      {
        path: "a/b/c/deep.txt",
        content: "x",
        mode: "create",
      },
      callOptions,
    );
    expect(mockState.dirs.has(abs("a"))).toBe(true);
    expect(mockState.dirs.has(abs("a/b"))).toBe(true);
    expect(mockState.dirs.has(abs("a/b/c"))).toBe(true);
    expect(mockState.files.get(abs("a/b/c/deep.txt"))?.toString("utf8")).toBe(
      "x",
    );
  });

  it("refuses to create a parent that resolves outside the root even if core resolution let the path through", async () => {
    mockState.resolveRealPath = (root, absPath) =>
      absPath.endsWith("/file.txt")
        ? absPath
        : absPath === `${root}/link`
          ? "/outside"
          : absPath;
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );

    await expect(
      backend.fsWrite(
        ctx,
        {
          path: "link/file.txt",
          content: "x",
          mode: "overwrite",
        },
        callOptions,
      ),
    ).rejects.toThrow(`failed to create parent directory: ${ROOT}/link`);
    expect(mockState.files.has(abs("link/file.txt"))).toBe(false);
    expect(mockState.dirs.has(abs("link"))).toBe(false);
  });

  it("creates the parent when symlink resolution fails", async () => {
    mockState.resolveRealPath = () => null;
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );

    await backend.fsWrite(
      ctx,
      {
        path: "link/deep/file.txt",
        content: "x",
        mode: "overwrite",
      },
      callOptions,
    );

    expect(
      mockState.files.get(abs("link/deep/file.txt"))?.toString("utf8"),
    ).toBe("x");
  });

  it("refuses a read that resolves outside the root through a symlink", async () => {
    seedFile("link/secret.txt", "secret");
    mockState.resolveRealPath = () => "/outside/secret.txt";
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );

    await expect(
      backend.fsRead(ctx, { path: "link/secret.txt" }, callOptions),
    ).rejects.toThrow(/outside the workspace root/);
  });

  it("writes an empty file", async () => {
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.fsWrite(
      ctx,
      {
        path: "empty.txt",
        content: "",
        mode: "create",
      },
      callOptions,
    );
    expect(mockState.files.get(abs("empty.txt"))).toEqual(Buffer.alloc(0));
  });

  it("writes paths literally over SFTP (no shell quoting/injection)", async () => {
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const weird = `foo";rm -rf /.txt`;
    await backend.fsWrite(
      ctx,
      {
        path: weird,
        content: "safe",
        mode: "create",
      },
      callOptions,
    );
    expect(mockState.files.has(abs(weird))).toBe(true);
    expect(mockState.execCommands.every((c) => !c.includes("rm -rf"))).toBe(
      true,
    );
  });
});

describe("SshSandboxTransport — fs.read (SFTP)", () => {
  it("reads no more than the cap however large the file is", async () => {
    seedFile("big.txt", "a".repeat(MAX_READ_BYTES + 5_000));
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const res = await backend.fsRead(ctx, { path: "big.txt" }, callOptions);
    expect(res.content.length).toBe(MAX_READ_BYTES);
  });

  it("reads a file smaller than the cap whole", async () => {
    seedFile("small.txt", "abc");
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    const res = await backend.fsRead(ctx, { path: "small.txt" }, callOptions);
    expect(res.content).toBe("abc");
  });
});

describe("SshSandboxTransport — byte transfer (SFTP)", () => {
  const maxBytes = SANDBOX_TRANSFER_MAX_BYTES;

  it("round-trips a binary payload byte-identical, creating missing parents", async () => {
    const payload = Buffer.concat([
      Buffer.from([0x00, 0xff, 0xfe, 0xc3, 0x28]),
      randomBytes(4096),
    ]);
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );

    await backend.fsWriteBytes!(
      ctx,
      { path: "a/b/blob", bytes: new Uint8Array(payload) },
      callOptions,
    );
    const read = await backend.fsReadBytes!(
      ctx,
      { path: "a/b/blob", maxBytes },
      callOptions,
    );

    expect(mockState.dirs.has(abs("a/b"))).toBe(true);
    expect(Buffer.from(read).equals(payload)).toBe(true);
  });

  it("replaces an existing file", async () => {
    seedFile("taken", "old contents");
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );

    await backend.fsWriteBytes!(
      ctx,
      { path: "taken", bytes: new Uint8Array([1, 2]) },
      callOptions,
    );

    expect(mockState.files.get(abs("taken"))).toEqual(Buffer.from([1, 2]));
  });

  it("rejects a missing path", async () => {
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );

    await expect(
      backend.fsReadBytes!(ctx, { path: "nope", maxBytes }, callOptions),
    ).rejects.toThrow(/^fs\.readBytes: /);
  });
});

describe("SshSandboxTransport — SFTP session lifecycle", () => {
  it("opens the SFTP subsystem once and reuses it across fs calls in a turn", async () => {
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.fsWrite(
      ctx,
      { path: "a.txt", content: "1", mode: "create" },
      callOptions,
    );
    await backend.fsRead(ctx, { path: "a.txt" }, callOptions);
    await backend.fsEdit(
      ctx,
      {
        path: "a.txt",
        oldString: "1",
        newString: "2",
      },
      callOptions,
    );
    expect(mockState.connectConfigs).toHaveLength(1);
    expect(mockState.sftpOpens).toBe(1);
  });

  it("propagates an SFTP subsystem open failure", async () => {
    mockState.sftpShouldFail = new Error("sftp channel refused");
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await expect(
      backend.fsRead(ctx, { path: "a.txt" }, callOptions),
    ).rejects.toThrow(/sftp channel refused/);
  });
});

const lastFindCommand = () =>
  mockState.execCommands[mockState.execCommands.length - 1];

const PRINTF_ARG = String.raw`'-printf' '%y\t%s\t%P\n'`;

describe("SshSandboxTransport — fs.list (exec find)", () => {
  it("quotes every element of the find argv core handed it", async () => {
    queueExec({ stdout: "", exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.fsList(ctx, {}, callOptions);
    expect(lastFindCommand()).toBe(
      `cd '${ROOT}' && 'find' '${ROOT}' '-maxdepth' '1' '-mindepth' '1' ${PRINTF_ARG}`,
    );
  });

  it("single-quotes the list path so shell metacharacters cannot break out", async () => {
    queueExec({ stdout: "", exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.fsList(ctx, { path: `foo; rm -rf ~` }, callOptions);
    expect(lastFindCommand()).toBe(
      `cd '${ROOT}' && 'find' '${ROOT}/foo; rm -rf ~' '-maxdepth' '1' '-mindepth' '1' ${PRINTF_ARG}`,
    );
  });

  it("escapes an embedded single quote in the path", async () => {
    queueExec({ stdout: "", exitCode: 0 });
    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.fsList(ctx, { path: `it's` }, callOptions);
    expect(lastFindCommand()).toContain(`'find' '${ROOT}/it'\\''s'`);
  });
});

describe("SshSandboxTransport — plugin-injected logger", () => {
  it("writes the unpinned-host-key warning to the injected logger, not core's", async () => {
    queueExec({ exitCode: 0 });

    const backend = createSshSandboxBackend(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);

    expect(pluginLogger.warn).toHaveBeenCalledTimes(1);
    expect(pluginLogger.warn).toHaveBeenCalledWith(
      { host: "ssh.example.com", port: 22 },
      "SSH sandbox connecting WITHOUT host-key verification — session and injected env are exposed to a MITM. Set `hostKey` to pin the host.",
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("reaches the adapter through the manifest's create()", async () => {
    queueExec({ exitCode: 0 });

    const contribution = plugin.contributes.sandboxBackends![0];
    const backend = contribution.create(
      CONFIG,
      CREDENTIALS,
      withPluginLogger(),
    );
    await backend.shellExec(ctx, { command: "true" }, callOptions);

    expect(pluginLogger.warn).toHaveBeenCalledWith(
      { host: "ssh.example.com", port: 22 },
      expect.stringContaining("WITHOUT host-key verification"),
    );
  });

  it("carries the manifest name on the MITM warning when loaded by the real loader", async () => {
    queueExec({ exitCode: 0 });

    const lines: Array<{ bindings: object; fields: object; msg?: string }> = [];
    const baseLogger = {
      child: (bindings: Record<string, unknown>) => {
        const write =
          (level: string) => (objOrMsg: object | string, msg?: string) =>
            lines.push({
              bindings: { ...bindings, level },
              fields: typeof objOrMsg === "string" ? {} : objOrMsg,
              msg: typeof objOrMsg === "string" ? objOrMsg : msg,
            });
        return {
          debug: write("debug"),
          info: write("info"),
          warn: write("warn"),
          error: write("error"),
        };
      },
    };

    const captured: SandboxBackendRegistration<unknown, unknown>[] = [];
    await loadPlugins({
      pluginNames: ["@platypus/ssh"],
      registerSandbox: (c) => captured.push(c),
      baseLogger,
    });

    const backend = captured[0].create(CONFIG, CREDENTIALS);
    await backend.shellExec(ctx, { command: "true" }, callOptions);

    expect(lines).toContainEqual({
      bindings: { plugin: "@platypus/ssh", level: "warn" },
      fields: { host: "ssh.example.com", port: 22 },
      msg: "SSH sandbox connecting WITHOUT host-key verification — session and injected env are exposed to a MITM. Set `hostKey` to pin the host.",
    });
  });
});
