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
import { TriangleAlert, Copy, Check } from "lucide-react";
import { useTimeout } from "@/hooks/use-timeout";
import { copyWithToast } from "@/lib/clipboard";
import { fileRefusalOf } from "@/lib/file-refusal";

type ChatErrorDialogProps = {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  error: Error | undefined;
  canUploadToSandbox?: boolean;
};

export function ChatErrorDialog({
  isOpen,
  onOpenChange,
  error,
  canUploadToSandbox = false,
}: ChatErrorDialogProps) {
  const [copied, setCopied] = useState(false);
  const scheduleCopiedReset = useTimeout();
  const message = error?.message || "An unknown error occurred.";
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
          <DialogTitle>Chat error</DialogTitle>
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
              Remove the file and choose{" "}
              <span className="font-medium text-foreground">
                Upload to Sandbox
              </span>{" "}
              beside the input to put it in the Sandbox instead, then ask the
              Agent to read it there.
            </p>
          )}
        </div>
        <DialogFooter className="flex-row justify-end">
          <Button
            variant="outline"
            size="icon"
            aria-label="Copy error details"
            onClick={handleCopy}
          >
            {copied ? <Check /> : <Copy />}
          </Button>
          <Button onClick={() => onOpenChange(false)}>OK</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
