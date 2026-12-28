"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { Alert, AlertTitle, AlertDescription } from "./ui/alert";
import { Copy, Check, TriangleAlert } from "lucide-react";
import { useTimeout } from "@/hooks/use-timeout";
import { copyWithToast } from "@/lib/clipboard";
import { displayErrorMessage } from "@/lib/error-message";
import { fileRefusalOf } from "@/lib/file-refusal";
import { SandboxHint } from "./sandbox-hint";
import { IconAction } from "./icon-action";

type AgentSessionErrorDialogProps = {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  error: Error | undefined;
  canUploadToSandbox?: boolean;
};

export function AgentSessionErrorDialog({
  isOpen,
  onOpenChange,
  error,
  canUploadToSandbox = false,
}: AgentSessionErrorDialogProps) {
  const [copied, setCopied] = useState(false);
  const scheduleCopiedReset = useTimeout();
  const message = displayErrorMessage(error);
  const isFileRefusal = fileRefusalOf(error) !== undefined;

  const handleCopy = async () => {
    if (!(await copyWithToast(message, false))) return;
    setCopied(true);
    scheduleCopiedReset(() => setCopied(false), 2000);
  };

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton={false}>
        <DialogHeader>
          <DialogTitle>Session error</DialogTitle>
          <DialogDescription>
            An error occurred while processing your request.
          </DialogDescription>
        </DialogHeader>
        <div className="py-4">
          <Alert variant="destructive">
            <TriangleAlert />
            <AlertTitle>Error details</AlertTitle>
            <AlertDescription className="break-all">{message}</AlertDescription>
          </Alert>
          {isFileRefusal && canUploadToSandbox && (
            <p className="mt-3 text-sm text-muted-foreground">
              Remove the file and choose
              <SandboxHint>
                to put it in the Sandbox instead, then ask the Agent to read it
                there.
              </SandboxHint>
            </p>
          )}
        </div>
        <DialogFooter className="flex-row justify-end">
          <IconAction
            label="Copy error details"
            variant="outline"
            onClick={handleCopy}
          >
            {copied ? <Check /> : <Copy />}
          </IconAction>
          <Button onClick={() => onOpenChange(false)}>OK</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
