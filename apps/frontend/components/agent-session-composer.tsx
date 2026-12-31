"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ChatStatus } from "ai";
import type { PromptInputMessage } from "./ai-elements/prompt-input";
import { AgentSessionSaveButton } from "./agent-session-save-button";
import { Composer } from "./composer";
import { SlashCommandPicker } from "./slash-command-picker";
import { useSlashCommands } from "@/hooks/use-slash-commands";
import type { InboxRestore } from "@/lib/agent-session-inbox";
import type { SlashCommand } from "@/lib/slash-commands";

type AgentSessionComposerProps = {
  onSubmit: (message: PromptInputMessage) => void | Promise<void>;
  onQueue?: (message: PromptInputMessage) => void | Promise<void>;
  onSteer?: (message: PromptInputMessage) => void | Promise<void>;
  replyInFlight: boolean;
  restore?: InboxRestore | null;
  onRestoreApplied?: (id: number) => void;
  canUploadToSandbox: boolean;
  commands: SlashCommand[];
  slashEnabled: boolean;
  placeholder: string;
  status: ChatStatus;
  disabled: boolean;
  className?: string;
  passthroughFileTypes: string[];
  maxExtractedTextChars?: number;
  tools?: ReactNode;
  notice?: ReactNode;
  footerContent?: ReactNode;
  submit: ReactNode;
};

// why: a keystroke re-renders only the composer, never the transcript
export function AgentSessionComposer({
  onSubmit,
  onQueue,
  onSteer,
  replyInFlight,
  restore,
  onRestoreApplied,
  canUploadToSandbox,
  commands,
  slashEnabled,
  placeholder,
  status,
  disabled,
  className,
  passthroughFileTypes,
  maxExtractedTextChars,
  tools,
  notice,
  footerContent,
  submit,
}: AgentSessionComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [inputValue, setInputValue] = useState("");
  const [attachmentCount, setAttachmentCount] = useState(0);

  // why: the server's HTML can be typed in before React starts, and the next render would wipe that
  useLayoutEffect(() => {
    const typedEarly = textareaRef.current?.value;
    if (typedEarly) setInputValue(typedEarly);
  }, []);

  // why: on a touch screen focus opens the keyboard over the conversation and the top bar; the autoFocus attribute would fire from the server's HTML, before this check
  useEffect(() => {
    if (!window.matchMedia("(pointer: coarse)").matches)
      textareaRef.current?.focus();
  }, []);
  const [appliedRestoreId, setAppliedRestoreId] = useState<number | null>(null);

  if (restore && appliedRestoreId !== restore.id) {
    setAppliedRestoreId(restore.id);
    if (restore.text.length > 0) {
      setInputValue((current) =>
        current.length > 0 ? `${restore.text}\n\n${current}` : restore.text,
      );
    }
  }

  useEffect(() => {
    if (restore && appliedRestoreId === restore.id) {
      onRestoreApplied?.(restore.id);
    }
  }, [appliedRestoreId, onRestoreApplied, restore]);

  const slash = useSlashCommands({
    commands,
    enabled: slashEnabled,
    value: inputValue,
    onChange: setInputValue,
    textareaRef,
  });

  const hasContent = inputValue.length > 0 || attachmentCount > 0;

  return (
    <>
      <SlashCommandPicker {...slash.picker} />
      <Composer
        onSubmit={async (message) => {
          await onSubmit(message);
          setInputValue("");
        }}
        onQueue={
          onQueue
            ? async (message) => {
                await onQueue(message);
                setInputValue("");
              }
            : undefined
        }
        onSteer={
          onSteer
            ? async (message) => {
                await onSteer(message);
                setInputValue("");
              }
            : undefined
        }
        incomingRestore={restore}
        onAttachmentsChange={setAttachmentCount}
        canUploadToSandbox={canUploadToSandbox}
        globalDrop
        passthroughFileTypes={passthroughFileTypes}
        maxExtractedTextChars={maxExtractedTextChars}
        textarea={{
          ref: textareaRef,
          value: inputValue,
          onChange: (e) => setInputValue(e.target.value),
          // why: runs first so Enter accepts a highlighted command instead of sending
          onKeyDown: slash.onKeyDown,
          ...slash.combobox,
          className,
          placeholder,
          status,
          replyInFlight,
          disabled,
        }}
        onTranscriptionChange={setInputValue}
        tools={tools}
        notice={notice}
        footerContent={footerContent}
        steer={
          replyInFlight && hasContent && onSteer ? (
            <AgentSessionSaveButton kind="steer" />
          ) : null
        }
        queue={
          replyInFlight && hasContent && onQueue ? (
            <AgentSessionSaveButton kind="queue" />
          ) : null
        }
        submit={submit}
      />
    </>
  );
}
