import { Unlink } from "lucide-react";
import { Badge } from "@/components/ui/badge";

function ArchiveIcon() {
  return (
    <svg
      // why: lucide's Archive blurs at 12px; this one lands on whole pixels
      viewBox="0 0 12 12"
      fill="none"
      stroke="currentColor"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M.5 1.5h11v3H.5zM1.5 4.5v6h9v-6M4.5 7.5h3" />
    </svg>
  );
}

export function ArchivedBadge({
  label = "Archived",
  className,
}: {
  label?: "Archived" | "Agent archived" | "Detached";
  className?: string;
}) {
  return (
    <Badge variant="pill" className={className}>
      {label === "Detached" ? <Unlink /> : <ArchiveIcon />}
      {label}
    </Badge>
  );
}
