"use client";

import { useEffect, useRef, useState } from "react";
import type { FileUIPart } from "ai";
import { XIcon } from "lucide-react";
import {
  PromptInputSubmit,
  type PromptInputMessage,
} from "./ai-elements/prompt-input";
import { Composer } from "./composer";
import { IconAction } from "./icon-action";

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
      label="Edit message"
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
          <IconAction label="Cancel" onClick={onCancel}>
            <XIcon />
          </IconAction>
          <PromptInputSubmit aria-label="Save" />
        </div>
      }
    />
  );
}
