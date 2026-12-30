import { Badge } from "@/components/ui/badge";

export function ArchivedBadge({
  label = "Archived",
}: {
  label?: "Archived" | "Agent archived" | "Detached";
}) {
  return <Badge variant="secondary">{label}</Badge>;
}
