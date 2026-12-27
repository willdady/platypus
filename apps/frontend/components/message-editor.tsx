"use client";

import { useEffect, useRef, useState } from "react";
import type { FileUIPart } from "ai";
import { XIcon } from "lucide-react";
import {
  PromptInputButton,
  PromptInputSubmit,
  type PromptInputMessage,
} from "./ai-elements/prompt-input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Composer } from "./composer";

type MessageEditorProps = {
  initialText: string;
  initialAttachments: FileUIPart[];
  passthroughFileTypes: string[];
  maxExtractedTextChars?: number;
  onSubmit: (message: PromptInputMessage) => void;
  onCancel: () => void;
};

export function MessageEditor({
  initialText,
  initialAttachments,
  passthroughFileTypes,
  maxExtractedTextChars,
  onSubmit,
  onCancel,
}: MessageEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(initialText);

  useEffect(() => {
    textareaRef.current?.select();
  }, []);

  return (
    <Composer
      className="w-full"
      onSubmit={onSubmit}
      initialAttachments={initialAttachments}
      passthroughFileTypes={passthroughFileTypes}
      maxExtractedTextChars={maxExtractedTextChars}
      textarea={{
        ref: textareaRef,
        value: text,
        onChange: (e) => setText(e.target.value),
        onKeyDown: (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            onCancel();
          }
        },
        autoFocus: true,
      }}
      onTranscriptionChange={setText}
      submit={
        <div className="flex items-center gap-1">
          <Tooltip delayDuration={1000}>
            <TooltipTrigger asChild>
              <PromptInputButton aria-label="Cancel" onClick={onCancel}>
                <XIcon className="size-4" />
              </PromptInputButton>
            </TooltipTrigger>
            <TooltipContent>Cancel</TooltipContent>
          </Tooltip>
          <Tooltip delayDuration={1000}>
            <TooltipTrigger asChild>
              <PromptInputSubmit aria-label="Save" />
            </TooltipTrigger>
            <TooltipContent>Save</TooltipContent>
          </Tooltip>
        </div>
      }
    />
  );
}
