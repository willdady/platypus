"use client";

import { SparklesIcon } from "lucide-react";
import type { ToolUIPart } from "ai";
import { type CustomUITools } from "@platypus/schemas";
import {
  ClearedResultBadge,
  ToolStatus,
  toolRowClassName,
  toolRowIconSlotClassName,
} from "./ai-elements/tool";

type LoadSkillToolPart = Extract<
  ToolUIPart<CustomUITools>,
  { type: "tool-loadSkill" }
>;

type ReadSkillFileToolPart = Extract<
  ToolUIPart<CustomUITools>,
  { type: "tool-readSkillFile" }
>;

function SkillToolRow({
  toolPart,
  label,
  cleared,
}: {
  toolPart: LoadSkillToolPart | ReadSkillFileToolPart;
  label: string;
  cleared?: boolean;
}) {
  const output: unknown = toolPart.output;
  const errorText =
    toolPart.errorText ||
    (output && typeof output === "object" && "error" in output
      ? String(output.error)
      : null);

  return (
    <div className="w-full min-w-0">
      <div className={toolRowClassName}>
        <span className={toolRowIconSlotClassName}>
          <SparklesIcon className="size-4" />
        </span>
        <span className="min-w-0 truncate">{label}</span>
        {cleared && !errorText && toolPart.state === "output-available" && (
          <ClearedResultBadge />
        )}
        <ToolStatus state={errorText ? "output-error" : toolPart.state} />
      </div>
      {errorText && (
        <div className="mt-1 pl-8 text-destructive text-xs">{errorText}</div>
      )}
    </div>
  );
}

export function LoadSkillTool({
  toolPart,
  cleared,
}: {
  toolPart: LoadSkillToolPart;
  cleared?: boolean;
}) {
  return (
    <SkillToolRow
      toolPart={toolPart}
      cleared={cleared}
      label={`Loading skill${toolPart.input?.name ? `: ${toolPart.input.name}` : ""}`}
    />
  );
}

export function ReadSkillFileTool({
  toolPart,
  cleared,
}: {
  toolPart: ReadSkillFileToolPart;
  cleared?: boolean;
}) {
  return (
    <SkillToolRow
      toolPart={toolPart}
      cleared={cleared}
      label={`Reading skill file${toolPart.input?.name && toolPart.input.path ? `: ${toolPart.input.name}/${toolPart.input.path}` : ""}`}
    />
  );
}
