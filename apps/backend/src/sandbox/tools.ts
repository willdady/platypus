import { posix } from "node:path";
import { tool, type Tool } from "ai";
import { z } from "zod";
import { SANDBOX_TRANSFER_MAX_BYTES } from "@platypuschat/plugin-sdk";
import { formatFileSize } from "@platypus/schemas";
import { raceCancellation } from "./transport.ts";
import { findEntry, TRANSFER_BOUND } from "./find-entry.ts";
import { classifyFilePart } from "../services/file-classification.ts";
import { fileTextForModel } from "../services/file-gate.ts";
import { reduceImageForModel } from "../services/image-reduction.ts";
import { imageRefusalSentence } from "../file-validation-error.ts";
import {
  relativePathSchema,
  fsEditInputSchema,
  fsListInputSchema,
  fsReadInputSchema,
  fsWriteInputSchema,
  shellExecInputSchema,
  SHELL_TIMEOUT_RULE,
  type SandboxBackend,
  type SandboxCallOptions,
  type SandboxContext,
} from "./types.ts";

const WORKSPACE_PATH_RULE =
  "Paths are relative to the workspace root and normalised; a path that resolves outside it is refused, including one that escapes through a symlink where the backend can resolve it. The workspace root is a working directory, not a security boundary: shell commands can still reach whatever the sandbox environment allows.";

const underSignal = <T>(
  options: { abortSignal?: AbortSignal },
  call: (callOptions: SandboxCallOptions) => Promise<T>,
): Promise<T> => {
  const signal = options.abortSignal ?? new AbortController().signal;
  return raceCancellation(signal, () => call({ signal }));
};

const transferableFileSize = async (
  backend: SandboxBackend,
  ctx: SandboxContext,
  path: string,
  signal: AbortSignal,
  use: string,
): Promise<number | undefined> => {
  const entry = await findEntry(backend, ctx, path, signal);
  if (!entry) throw new Error(`No such file: ${path}`);
  if (entry.type !== "file") {
    throw new Error(`${path} is a directory, not a file`);
  }
  if ((entry.size ?? 0) > SANDBOX_TRANSFER_MAX_BYTES) {
    throw new Error(
      `${path} is larger than the ${TRANSFER_BOUND} ${use} limit`,
    );
  }
  return entry.size;
};

export const createFsDownloadTool = (
  backend: SandboxBackend,
  ctx: SandboxContext,
) =>
  tool({
    description: `Offer a file from the sandbox to the user as a download button in the session. This does not return the file's contents — use it for binary or large files the user wants to keep, up to ${TRANSFER_BOUND}. Returns the path and its size in bytes. ${WORKSPACE_PATH_RULE}`,
    inputSchema: z.object({
      path: relativePathSchema.describe(
        "Path of the file to offer, relative to the workspace root",
      ),
    }),
    execute: ({ path }, options) =>
      underSignal(options, async ({ signal }) => {
        const size = await transferableFileSize(
          backend,
          ctx,
          path,
          signal,
          "download",
        );
        return { path, size };
      }),
  });

export type ModelFileReading = {
  passthroughFileTypes: string[];
  maxExtractedTextChars: number;
};

const MEDIA_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  json: "application/json",
  csv: "text/csv",
  md: "text/markdown",
  txt: "text/plain",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  mp4: "video/mp4",
  webm: "video/webm",
};

const mediaTypeForPath = (path: string): string =>
  MEDIA_TYPES[posix.extname(path).slice(1).toLowerCase()] ??
  "application/octet-stream";

type ModelContent = Extract<
  Awaited<ReturnType<NonNullable<Tool["toModelOutput"]>>>,
  { type: "content" }
>["value"];

export const createFsViewTool = (
  backend: SandboxBackend,
  ctx: SandboxContext,
  fileReading: () => Promise<ModelFileReading>,
) => {
  const viewed = new Map<
    string,
    Extract<ModelContent[number], { type: "text" | "file" }>[]
  >();
  return tool({
    description: `Look at a file from the sandbox — an image, a PDF, or a text file — as the file itself, up to ${TRANSFER_BOUND}. Use it to check an image or document you generated. Returns the path, size and media type; the file is attached for you to see. ${WORKSPACE_PATH_RULE}`,
    inputSchema: z.object({
      path: relativePathSchema.describe(
        "Path of the file to view, relative to the workspace root",
      ),
    }),
    execute: ({ path }, options) =>
      underSignal(options, async ({ signal }) => {
        await transferableFileSize(backend, ctx, path, signal, "viewing");
        if (!backend.fsReadBytes) {
          throw new Error("This sandbox cannot read files as bytes");
        }
        const [bytes, reading] = await Promise.all([
          backend.fsReadBytes(
            ctx,
            { path, maxBytes: SANDBOX_TRANSFER_MAX_BYTES },
            { signal },
          ),
          fileReading(),
        ]);
        const filename = posix.basename(path);
        const mediaType = mediaTypeForPath(path);
        const file = { filename, mediaType };
        const outcome = classifyFilePart(
          file,
          reading.passthroughFileTypes,
          bytes,
        );
        if (outcome === "reject") {
          throw new Error(`This model cannot read ${mediaType} files`);
        }
        let attached = { bytes, mediaType };
        if (outcome === "passthrough") {
          const reduction = await reduceImageForModel(
            Buffer.from(bytes),
            mediaType,
          );
          if (reduction.status === "refused") {
            throw new Error(imageRefusalSentence(reduction.reason, [filename]));
          }
          if (reduction.status === "reduced") {
            attached = reduction;
          }
        }
        viewed.set(options.toolCallId, [
          {
            type: "text",
            text: `\`${filename}\` (${attached.mediaType}, ${formatFileSize(
              attached.bytes.length,
            )}) attached below.`,
          },
          outcome === "passthrough"
            ? {
                type: "file",
                data: { type: "data", data: attached.bytes },
                filename,
                mediaType: attached.mediaType,
              }
            : {
                type: "text",
                // why: a viewed file's cut is told to the model, not recorded as a reply's notice
                text: (await fileTextForModel(bytes, file, outcome, reading))
                  .text,
              },
        ]);
        return { path, size: bytes.length, mediaType };
      }),
    toModelOutput: ({ toolCallId, output }) => {
      const content = viewed.get(toolCallId);
      return content
        ? { type: "content", value: content }
        : { type: "json", value: output };
    },
  });
};

export const createSandboxTools = (
  backend: SandboxBackend,
  ctx: SandboxContext,
  workspaceEnv: Record<string, string>,
  fileReading: () => Promise<ModelFileReading>,
): Record<string, Tool> => ({
  shellExec: tool({
    description: `Run a shell command in the sandbox. Commands may run in a plain POSIX \`sh\` rather than bash, where bash-only features such as \`$RANDOM\`, arrays and \`[[ ]]\` can fail or silently give wrong results. Run those with \`bash -c '…'\` if bash is installed. Each call starts a fresh shell — there is no persistent shell state between calls. Pass \`cwd\` (relative to the workspace root) to choose the working directory. \`timeoutMs\` ${SHELL_TIMEOUT_RULE}. Output is capped; check the \`truncated\` flag. ${WORKSPACE_PATH_RULE}`,
    inputSchema: shellExecInputSchema,
    execute: (input, options) =>
      underSignal(options, (callOptions) => {
        if (Object.keys(workspaceEnv).length === 0) {
          return backend.shellExec(ctx, input, callOptions);
        }
        const mergedEnv = { ...(input.env ?? {}), ...workspaceEnv };
        return backend.shellExec(
          ctx,
          { ...input, env: mergedEnv },
          callOptions,
        );
      }),
  }),

  fsRead: tool({
    description: `Read a UTF-8 text file from the sandbox. Paths are relative to the workspace root. Pass \`lineRange: [start, end]\` (1-indexed, inclusive) to read a slice. Large files are truncated. ${WORKSPACE_PATH_RULE}`,
    inputSchema: fsReadInputSchema,
    execute: (input, options) =>
      underSignal(options, (callOptions) =>
        backend.fsRead(ctx, input, callOptions),
      ),
  }),

  fsWrite: tool({
    description: `Write a UTF-8 text file in the sandbox. \`mode: "create"\` fails if the file already exists; \`mode: "overwrite"\` replaces it. Parent directories are created automatically within the workspace root. ${WORKSPACE_PATH_RULE}`,
    inputSchema: fsWriteInputSchema,
    execute: (input, options) =>
      underSignal(options, (callOptions) =>
        backend.fsWrite(ctx, input, callOptions),
      ),
  }),

  fsEdit: tool({
    description: `Edit a file by replacing exactly one occurrence of \`oldString\` with \`newString\`. Fails if \`oldString\` is absent or appears more than once. Prefer this over rewriting whole files. ${WORKSPACE_PATH_RULE}`,
    inputSchema: fsEditInputSchema,
    execute: (input, options) =>
      underSignal(options, (callOptions) =>
        backend.fsEdit(ctx, input, callOptions),
      ),
  }),

  fsList: tool({
    description: `List files and directories in the sandbox. Pass \`recursive: true\` to descend, and \`glob\` (e.g. "**/*.ts") to filter. Output is capped; check the \`truncated\` flag. ${WORKSPACE_PATH_RULE}`,
    inputSchema: fsListInputSchema,
    execute: (input, options) =>
      underSignal(options, (callOptions) =>
        backend.fsList(ctx, input, callOptions),
      ),
  }),

  ...(backend.fsReadBytes
    ? {
        fsDownload: createFsDownloadTool(backend, ctx),
        fsView: createFsViewTool(backend, ctx, fileReading),
      }
    : {}),
});
