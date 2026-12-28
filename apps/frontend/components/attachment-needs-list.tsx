import type { AttachmentNeed } from "@platypus/schemas";
import { ATTACHMENT_RESOURCE_TITLES } from "@/lib/attachment-resource";

export function AttachmentNeedsList({
  needs,
}: {
  needs: readonly AttachmentNeed[];
}) {
  return (
    <ul className="flex flex-col gap-1.5 text-sm">
      {needs.map((need) => (
        <li
          key={`${need.resourceType}:${need.resourceId}`}
          className="flex items-baseline gap-2"
        >
          <span className="shrink-0 text-muted-foreground">
            {ATTACHMENT_RESOURCE_TITLES[need.resourceType]}
          </span>
          <span className="font-medium break-words">{need.name}</span>
        </li>
      ))}
    </ul>
  );
}
