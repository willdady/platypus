"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";

import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";

function RevealableInput({
  revealLabel = "password",
  disabled,
  ...props
}: React.ComponentProps<typeof InputGroupInput> & {
  revealLabel?: string;
}) {
  const [revealed, setRevealed] = React.useState(false);
  const toggleLabel = revealed ? `Hide ${revealLabel}` : `Show ${revealLabel}`;

  return (
    <InputGroup>
      <InputGroupInput
        {...props}
        disabled={disabled}
        type={revealed ? "text" : "password"}
      />
      <InputGroupAddon align="inline-end">
        <Tooltip>
          <TooltipTrigger asChild>
            <InputGroupButton
              type="button"
              size="icon-xs"
              onClick={() => setRevealed(!revealed)}
              disabled={disabled}
              aria-label={toggleLabel}
            >
              {revealed ? <EyeOff /> : <Eye />}
            </InputGroupButton>
          </TooltipTrigger>
          <TooltipContent>{toggleLabel}</TooltipContent>
        </Tooltip>
      </InputGroupAddon>
    </InputGroup>
  );
}

export { RevealableInput };
