"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FieldLabel } from "@/components/ui/field";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { copyToClipboard } from "@/lib/clipboard";

export function CopyRow({
  id,
  label,
  value,
  copiedMessage,
  multiline = false,
}: {
  id: string;
  label: string;
  value: string;
  copiedMessage: string;
  multiline?: boolean;
}) {
  return (
    <Field className="min-w-0">
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div className="flex min-w-0 items-start gap-2">
        {multiline ? (
          <Textarea
            id={id}
            value={value}
            readOnly
            disabled
            rows={value.split("\n").length}
            wrap="off"
            className="min-w-0 font-mono text-xs resize-none"
          />
        ) : (
          <Input
            id={id}
            value={value}
            readOnly
            disabled
            className="font-mono text-xs"
          />
        )}
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="shrink-0"
          aria-label={`Copy ${label.toLowerCase()}`}
          onClick={async () => {
            if (await copyToClipboard(value)) {
              toast.success(copiedMessage);
            } else {
              // why: select on failure so Ctrl+C still gets the value
              const input = document.getElementById(id);
              if (
                input instanceof HTMLInputElement ||
                input instanceof HTMLTextAreaElement
              )
                input.select();
              toast.error("Couldn't copy. Select the text and press Ctrl+C.");
            }
          }}
        >
          <Copy />
        </Button>
      </div>
    </Field>
  );
}
