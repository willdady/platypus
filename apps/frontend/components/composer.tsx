"use client";

import type {
  AriaAttributes,
  ChangeEvent,
  KeyboardEvent,
  ReactNode,
  RefObject,
} from "react";
import type { FileUIPart, ChatStatus } from "ai";
import {
  PromptInput,
  PromptInputActionAddAttachments,
  PromptInputActionAddSandboxUploads,
  PromptInputActionMenu,
  PromptInputActionMenuContent,
  PromptInputActionMenuTrigger,
  PromptInputAttachment,
  PromptInputAttachments,
  PromptInputBody,
  PromptInputFooter,
  PromptInputSpeechButton,
  PromptInputTextarea,
  PromptInputTools,
  type PromptInputMessage,
  type PromptInputRestore,
} from "./ai-elements/prompt-input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { FileCompatibilityWarning } from "./file-compatibility-warning";

// why: ARIA travels as one bag, so the picker's set can't drift from a list here
export type ComposerTextareaProps = {
  ref: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (e: ChangeEvent<HTMLTextAreaElement>) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void;
  placeholder?: string;
  status?: ChatStatus;
  replyInFlight?: boolean;
  disabled?: boolean;
  className?: string;
  autoFocus?: boolean;
  role?: string;
} & AriaAttributes;

type ComposerProps = {
  // why: a rejected promise keeps the attachments, so the user can retry
  onSubmit: (message: PromptInputMessage) => void | Promise<void>;
  onQueue?: (message: PromptInputMessage) => void | Promise<void>;
  onSteer?: (message: PromptInputMessage) => void | Promise<void>;
  incomingRestore?: PromptInputRestore | null;
  onAttachmentsChange?: (count: number) => void;
  canUploadToSandbox?: boolean;
  passthroughFileTypes: string[];
  maxExtractedTextChars?: number;
  textarea: ComposerTextareaProps;
  label?: string;
  onTranscriptionChange: (text: string) => void;
  className?: string;
  initialAttachments?: FileUIPart[];
  globalDrop?: boolean;
  tools?: ReactNode;
  notice?: ReactNode;
  footerContent?: ReactNode;
  queue?: ReactNode;
  steer?: ReactNode;
  submit: ReactNode;
};

export function Composer({
  onSubmit,
  onQueue,
  onSteer,
  incomingRestore,
  onAttachmentsChange,
  canUploadToSandbox,
  passthroughFileTypes,
  maxExtractedTextChars,
  textarea,
  label = "Message",
  onTranscriptionChange,
  className,
  initialAttachments,
  globalDrop,
  tools,
  notice,
  footerContent,
  queue,
  steer,
  submit,
}: ComposerProps) {
  const { ref: textareaRef, ...textareaProps } = textarea;

  return (
    <PromptInput
      className={className}
      onSubmit={onSubmit}
      onQueue={onQueue}
      onSteer={onSteer}
      incomingRestore={incomingRestore}
      onAttachmentsChange={onAttachmentsChange}
      initialAttachments={initialAttachments}
      globalDrop={globalDrop}
    >
      <PromptInputAttachments className="w-full">
        {(attachment) => <PromptInputAttachment data={attachment} />}
      </PromptInputAttachments>
      <FileCompatibilityWarning
        passthroughFileTypes={passthroughFileTypes}
        canUploadToSandbox={canUploadToSandbox}
        maxExtractedTextChars={maxExtractedTextChars}
      />
      {notice}
      <PromptInputBody>
        <PromptInputTextarea
          ref={textareaRef}
          {...textareaProps}
          // why: after the spread, so a surface can't take the name
          aria-label={label}
        />
      </PromptInputBody>
      <PromptInputFooter className="flex-wrap">
        <PromptInputTools className="min-w-0 flex-1 sm:flex-none">
          <PromptInputActionMenu>
            <Tooltip delayDuration={1000}>
              <TooltipTrigger asChild>
                <PromptInputActionMenuTrigger aria-label="Add attachments" />
              </TooltipTrigger>
              <TooltipContent>Add attachments</TooltipContent>
            </Tooltip>
            <PromptInputActionMenuContent>
              <PromptInputActionAddAttachments />
              {canUploadToSandbox && <PromptInputActionAddSandboxUploads />}
            </PromptInputActionMenuContent>
          </PromptInputActionMenu>
          <Tooltip delayDuration={1000}>
            <TooltipTrigger asChild>
              <PromptInputSpeechButton
                aria-label="Microphone"
                textareaRef={textareaRef}
                onTranscriptionChange={onTranscriptionChange}
              />
            </TooltipTrigger>
            <TooltipContent>Microphone</TooltipContent>
          </Tooltip>
          {tools}
        </PromptInputTools>
        {footerContent}
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {steer}
          {queue}
          {submit}
        </div>
      </PromptInputFooter>
    </PromptInput>
  );
}
