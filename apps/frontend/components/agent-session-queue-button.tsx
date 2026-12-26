"use client";

import { ListPlusIcon } from "lucide-react";
import {
  PromptInputButton,
  usePromptInputAttachments,
} from "./ai-elements/prompt-input";
import { Kbd } from "@/components/ui/kbd";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { queueShortcutLabel } from "@/lib/agent-session-inbox";

export function AgentSessionQueueButton() {
  const { queue } = usePromptInputAttachments();
  if (!queue) return null;

  return (
    <Tooltip delayDuration={1000}>
      <TooltipTrigger asChild>
        <PromptInputButton
          aria-label="Queue"
          variant="outline"
          className="w-8 justify-center px-0 md:w-auto md:px-2.5"
          onClick={queue}
        >
          <ListPlusIcon className="size-4" />
          <span className="hidden md:inline">Queue</span>
        </PromptInputButton>
      </TooltipTrigger>
      <TooltipContent>
        Queue <Kbd>{queueShortcutLabel()}</Kbd>
      </TooltipContent>
    </Tooltip>
  );
}
