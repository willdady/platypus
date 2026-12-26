"use client";

import { ListPlusIcon, SendIcon } from "lucide-react";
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

export function AgentSessionSaveButton({ kind }: { kind: "queue" | "steer" }) {
  const attachments = usePromptInputAttachments();
  const save = kind === "queue" ? attachments.queue : attachments.steer;
  const pending =
    kind === "queue" ? attachments.queuePending : attachments.steerPending;
  if (!save) return null;
  const label = kind === "queue" ? "Queue" : "Send";

  return (
    <Tooltip delayDuration={1000}>
      <TooltipTrigger asChild>
        <PromptInputButton
          aria-label={label}
          variant="outline"
          size="icon-sm"
          disabled={pending}
          className="size-8 shrink-0 justify-center gap-1.5 p-0 md:w-auto md:px-2.5 md:has-[>svg]:px-2.5"
          onClick={save}
        >
          {kind === "queue" ? (
            <ListPlusIcon className="size-4" />
          ) : (
            <SendIcon className="size-4" />
          )}
          <span className="hidden md:inline">{label}</span>
        </PromptInputButton>
      </TooltipTrigger>
      <TooltipContent>
        {kind === "queue" ? (
          <>
            Queue <Kbd>{queueShortcutLabel()}</Kbd>
          </>
        ) : (
          "Send"
        )}
      </TooltipContent>
    </Tooltip>
  );
}
