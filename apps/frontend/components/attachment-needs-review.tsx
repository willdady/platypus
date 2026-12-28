import type { AttachmentNeed } from "@platypus/schemas";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { AttachmentNeedsList } from "@/components/attachment-needs-list";

export function AttachmentNeedsReview({
  heading,
  needs,
  busy,
  onCancel,
  onConfirm,
}: {
  heading?: string;
  needs: readonly AttachmentNeed[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <>
      <div className="flex flex-col gap-2">
        {heading && <p className="text-sm font-medium">{heading}</p>}
        <AttachmentNeedsList needs={needs} />
      </div>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={onConfirm}>
          {busy ? "Attaching..." : "Attach all"}
        </Button>
      </DialogFooter>
    </>
  );
}
