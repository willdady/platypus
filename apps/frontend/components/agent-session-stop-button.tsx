"use client";

import { Button } from "@/components/ui/button";

export function AgentSessionStopButton({
  onClick,
  disabled,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={disabled}
      onClick={onClick}
    >
      Stop
    </Button>
  );
}
