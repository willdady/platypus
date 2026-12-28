import type { Tool } from "ai";
import { TIME_TOOL_NAMES } from "./turn-tool-names.ts";

export const withoutTimeTools = (
  tools: Record<string, Tool>,
): Record<string, Tool> =>
  Object.fromEntries(
    Object.entries(tools).filter(([name]) => !TIME_TOOL_NAMES.includes(name)),
  );
