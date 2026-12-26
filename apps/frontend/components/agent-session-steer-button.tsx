"use client";

import { SendIcon } from "lucide-react";
import {
  PromptInputButton,
  usePromptInputAttachments,
} from "./ai-elements/prompt-input";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

export function AgentSessionSteerButton() {
  const { steer, steerPending } = usePromptInputAttachments();
  if (!steer) return null;

  return (
    <Tooltip delayDuration={1000}>
      <TooltipTrigger asChild>
        <PromptInputButton
          aria-label="Send"
          variant="outline"
          size="icon-sm"
          disabled={steerPending}
          className="size-8 shrink-0 justify-center gap-1.5 p-0 md:w-auto md:px-2.5 md:has-[>svg]:px-2.5"
          onClick={steer}
        >
          <SendIcon className="size-4" />
          <span className="hidden md:inline">Send</span>
        </PromptInputButton>
      </TooltipTrigger>
      <TooltipContent>Send</TooltipContent>
    </Tooltip>
  );
}
