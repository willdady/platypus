import { z } from "zod";
import { escapesWorkspaceRoot, normalizeSandboxPath } from "./path.ts";

export const DEFAULT_SHELL_TIMEOUT_MS = 60_000;
export const MAX_SHELL_TIMEOUT_MS = 600_000;

export const SHELL_TIMEOUT_RULE = `defaults to ${DEFAULT_SHELL_TIMEOUT_MS} and accepts at most ${MAX_SHELL_TIMEOUT_MS}; a larger value is rejected`;
import {
  type FsEditInput as SdkFsEditInput,
  type FsEditOutput,
  type FsListInput as SdkFsListInput,
  type FsListEntry,
  type FsListOutput,
  type FsReadBytesInput,
  type FsReadInput as SdkFsReadInput,
  type FsReadOutput,
  type FsWriteBytesInput,
  type FsWriteInput as SdkFsWriteInput,
  type FsWriteOutput,
  type SandboxBackend,
  type SandboxCallOptions,
  type SandboxContext,
  type ShellExecInput as SdkShellExecInput,
  type ShellExecOutput,
} from "@platypuschat/plugin-sdk";

export type {
  FsEditOutput,
  FsListEntry,
  FsListOutput,
  FsReadBytesInput,
  FsReadOutput,
  FsWriteBytesInput,
  FsWriteOutput,
  SandboxBackend,
  SandboxCallOptions,
  SandboxContext,
  ShellExecOutput,
};

export const relativePathSchema = z
  .string()
  .min(1)
  .transform((path) => normalizeSandboxPath(path))
  .refine((path) => !escapesWorkspaceRoot(path), {
    message: "path must resolve inside the workspace root",
  });

export const shellExecInputSchema = z.object({
  command: z.string().min(1).describe("The shell command to run"),
  cwd: relativePathSchema
    .optional()
    .describe("Working directory, relative to the workspace root"),
  timeoutMs: z
    .number()
    .int()
    .positive()
    .max(MAX_SHELL_TIMEOUT_MS)
    .optional()
    .describe(
      `How long the command may run, in milliseconds; ${SHELL_TIMEOUT_RULE}`,
    ),
  env: z
    .record(z.string(), z.string())
    .optional()
    .describe("Extra environment variables for the command"),
});
export type ShellExecInput = z.infer<typeof shellExecInputSchema>;

export const fsReadInputSchema = z.object({
  path: relativePathSchema.describe(
    "File to read, relative to the workspace root",
  ),
  lineRange: z
    .tuple([z.number().int().min(1), z.number().int().min(1)])
    .optional()
    .describe("[start, end] lines to read, 1-indexed and inclusive"),
});
export type FsReadInput = z.infer<typeof fsReadInputSchema>;

export const fsWriteInputSchema = z.object({
  path: relativePathSchema.describe(
    "File to write, relative to the workspace root",
  ),
  content: z.string().describe("The file's full UTF-8 text"),
  mode: z
    .enum(["create", "overwrite"])
    .describe('"create" fails if the file exists; "overwrite" replaces it'),
});
export type FsWriteInput = z.infer<typeof fsWriteInputSchema>;

export const fsEditInputSchema = z.object({
  path: relativePathSchema.describe(
    "File to edit, relative to the workspace root",
  ),
  oldString: z
    .string()
    .min(1)
    .describe("Text to replace; must occur exactly once in the file"),
  newString: z.string().describe("Text to put in its place"),
});
export type FsEditInput = z.infer<typeof fsEditInputSchema>;

export const fsListInputSchema = z.object({
  path: relativePathSchema
    .optional()
    .describe("Directory to list, relative to the workspace root"),
  recursive: z.boolean().optional().describe("Descend into subdirectories"),
  glob: z
    .string()
    .optional()
    .describe('Only list paths matching this glob, e.g. "**/*.ts"'),
});
export type FsListInput = z.infer<typeof fsListInputSchema>;

// why: never referenced; declaring it type-checks the schemas against the SDK inputs
type MutuallyAssignable<A extends B, B extends C, C = A> = true;
type _SandboxInputTypesMatchSdk = [
  MutuallyAssignable<ShellExecInput, SdkShellExecInput>,
  MutuallyAssignable<SdkShellExecInput, ShellExecInput>,
  MutuallyAssignable<FsReadInput, SdkFsReadInput>,
  MutuallyAssignable<SdkFsReadInput, FsReadInput>,
  MutuallyAssignable<FsWriteInput, SdkFsWriteInput>,
  MutuallyAssignable<SdkFsWriteInput, FsWriteInput>,
  MutuallyAssignable<FsEditInput, SdkFsEditInput>,
  MutuallyAssignable<SdkFsEditInput, FsEditInput>,
  MutuallyAssignable<FsListInput, SdkFsListInput>,
  MutuallyAssignable<SdkFsListInput, FsListInput>,
];

export interface SandboxBackendRegistration<
  TConfig = unknown,
  TCredentials = unknown,
> {
  backend: string;
  name: string;
  configSchema: z.ZodType<TConfig>;
  credentialsSchema: z.ZodType<TCredentials>;
  create(config: TConfig, credentials: TCredentials): SandboxBackend;
}
