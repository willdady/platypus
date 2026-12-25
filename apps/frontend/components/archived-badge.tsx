import { Badge } from "@/components/ui/badge";

export function ArchivedBadge({
  label = "Archived",
}: {
  label?: "Archived" | "Agent archived";
}) {
  return <Badge variant="secondary">{label}</Badge>;
}
